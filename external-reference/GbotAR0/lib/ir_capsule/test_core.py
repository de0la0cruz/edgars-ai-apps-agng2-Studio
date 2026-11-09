import copy
import io
import json
import os
import socket
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from ir_capsule import core, transport, cli


class Capsule(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="ir-capsule-")
        self.root = Path(self.tmp.name).resolve()
        self.home = self.root / "tower"; self.home.mkdir()
        self.wt = self.root / "agng"; self.wt.mkdir()
        (self.home / "config").mkdir()
        self.bind = self.home / "config/worktree.bind.json"
        self.bind.write_text(json.dumps({"worktree": str(self.wt), "notASecondWorktree": True}))
        (self.wt / "proof.json").write_text('{"scope":"fixture","status":"RECEIVED"}')
        (self.wt / "authority.json").write_text('{"fixtureOnly":true}')
        self.spec = self.home / "plan.json"
        self.plan = {"schema": "gbotar0.ir.spec/1.0", "runId": "fixture-run", "snapshotSha256": "a" * 64,
                     "objective": "Verify one disposable receipt, not product completion",
                     "authorityRefs": [], "references": [self.ref("proof", "proof.json", "evidence")],
                     "tasks": [self.task("read", "C0")]}
        self.save()

    def tearDown(self):
        self.tmp.cleanup()

    def ref(self, key, path, role):
        return {"id": key, "root": "worktree", "path": path, "sha256": core.sha((self.wt / path).read_bytes()), "role": role}

    def task(self, key, lane="C0", dependencies=()):
        return {"id": key, "messageId": f"IR.{lane}.fixture.{key}", "lane": lane,
                "hostId": socket.gethostname(), "mode": "STATUS_ONLY", "action": "Read the exact receipt",
                "dependsOn": list(dependencies), "references": ["proof"],
                "stopWhen": ["Identity, scope or digest mismatch"],
                "returnContract": "Return exact path and SHA; do not claim completion from a transport receipt"}

    def save(self):
        self.spec.write_text(json.dumps(self.plan))

    def build(self, key="read", act=True):
        self.save()
        return core.build(self.spec, key, act=act, home=self.home)

    def verified(self, result):
        return core.verify(result["capsule"]["path"], result["capsule"]["sha256"], home=self.home)

    def prepare(self, result, context=None):
        return transport.prepare(result["capsule"]["path"], result["capsule"]["sha256"], "C0", context=context, home=self.home)

    def test_preview_has_no_writes(self):
        got = self.build(act=False)
        self.assertEqual(got["status"], "PREVIEW_NOT_WRITTEN")
        self.assertFalse((self.home / "state").exists())
        self.assertEqual(got["modelCalls"], 0)
        self.assertIsNone(got["tokenSavings"])

    def test_deterministic_reuse_and_private_modes(self):
        first = self.build(); second = self.build()
        self.assertEqual(first["capsule"], second["capsule"])
        self.assertEqual(second["reused"], {"graph": True, "capsule": True})
        self.assertEqual(os.stat(first["capsule"]["path"]).st_mode & 0o777, 0o600)
        cap = self.verified(first)
        self.assertFalse(cap["lens"]["authorityVerified"])
        self.assertNotIn('"scope":"fixture"', first["card"])

    def test_dependency_closure_and_sibling_omission(self):
        self.plan["tasks"] += [self.task("parent", "G0"), self.task("sibling", "A0")]
        self.plan["tasks"][0]["dependsOn"] = ["parent"]
        cap = self.verified(self.build())
        self.assertEqual([r["id"] for r in cap["lens"]["dependencies"]], ["parent"])
        self.assertFalse(cap["lens"]["dependencies"][0]["dispatch"])
        self.assertNotIn("sibling", core.canonical(cap).decode())

    def test_reference_subset_does_not_read_unrelated_source(self):
        self.plan["references"].append({"id": "unrelated", "root": "worktree", "path": "missing.txt", "sha256": "b" * 64, "role": "source"})
        self.plan["tasks"].append({**self.task("sibling", "A0"), "references": ["unrelated"]})
        self.verified(self.build())
        with self.assertRaises(OSError):
            self.build("sibling")

    def test_cycle_refused(self):
        self.plan["tasks"][0]["dependsOn"] = ["read"]
        with self.assertRaisesRegex(ValueError, "CYCLE"):
            self.build()

    def test_dangling_dependency_refused(self):
        self.plan["tasks"][0]["dependsOn"] = ["missing"]
        with self.assertRaisesRegex(ValueError, "DANGLING_DEPENDENCY"):
            self.build()

    def test_dangling_reference_refused(self):
        self.plan["tasks"][0]["references"] = ["missing"]
        with self.assertRaisesRegex(ValueError, "DANGLING_REFERENCE"):
            self.build()

    def test_unknown_fields_refused(self):
        self.plan["execute"] = "shell command"
        with self.assertRaisesRegex(ValueError, "SCHEMA_FIELDS"):
            self.build()

    def test_duplicate_task_and_message_ids_refused(self):
        self.plan["tasks"].append(copy.deepcopy(self.plan["tasks"][0]))
        with self.assertRaisesRegex(ValueError, "DUPLICATE_ID"):
            self.build()

    def test_duplicate_json_keys_refused(self):
        with self.assertRaisesRegex(ValueError, "DUPLICATE_JSON_KEY"):
            core.decode(b'{"x":1,"x":2}')

    def test_nonfinite_json_refused(self):
        with self.assertRaisesRegex(ValueError, "NONFINITE"):
            core.decode(b'{"x":NaN}')

    def test_exec_needs_authority_pin(self):
        self.plan["tasks"][0]["mode"] = "EXECUTE_EXACTLY"
        with self.assertRaisesRegex(ValueError, "AUTHORITY_REFERENCE_REQUIRED"):
            self.build()
        self.plan["references"].append(self.ref("owner", "authority.json", "authority"))
        self.plan["authorityRefs"] = ["owner"]
        self.assertFalse(self.verified(self.build())["lens"]["authorityVerified"])

    def test_changed_reference_refused(self):
        result = self.build()
        (self.wt / "proof.json").write_text("changed")
        with self.assertRaisesRegex(ValueError, "REFERENCE_SHA_MISMATCH"):
            self.verified(result)

    def test_changed_bind_refused(self):
        result = self.build()
        self.bind.write_text(self.bind.read_text() + " ")
        with self.assertRaisesRegex(ValueError, "HOST_OR_BIND_CHANGED"):
            self.verified(result)

    def test_changed_host_refused_even_same_paths(self):
        result = self.build()
        with patch.object(core.socket, "gethostname", return_value="different-host"):
            with self.assertRaisesRegex(ValueError, "HOST_OR_BIND_CHANGED"):
                self.verified(result)

    def test_unbound_recipient_host_refused(self):
        self.plan["tasks"][0]["hostId"] = "other-host"
        with self.assertRaisesRegex(ValueError, "RECIPIENT_HOST_UNBOUND"):
            self.build()

    def test_changed_capsule_refused(self):
        result = self.build(); Path(result["capsule"]["path"]).write_text("{}")
        with self.assertRaisesRegex(ValueError, "CAPSULE_SHA_MISMATCH"):
            self.verified(result)

    def test_changed_graph_refused(self):
        result = self.build(); Path(result["graph"]["path"]).write_text("{}")
        with self.assertRaisesRegex(ValueError, "GRAPH_SHA_MISMATCH"):
            self.verified(result)

    def test_crafted_lens_even_rehashed_refused(self):
        result = self.build(); cap = self.verified(result)
        cap["lens"]["task"]["action"] = "invent an action"
        raw = core.canonical(cap); digest = core.sha(raw)
        path = core.object_path(self.home, "capsules", digest); core.write_once(path, raw)
        with self.assertRaisesRegex(ValueError, "LENS_PROJECTION_MISMATCH"):
            core.verify(path, digest, home=self.home)

    def test_secret_and_bulk_paths_refused_before_read(self):
        for path in (".env", ".env.production", "owner-private.pem", ".ssh/id_ed25519", "node_key.json", "graphify-out/graph.json", "node_modules/a.js"):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "SENSITIVE_OR_BULK"):
                core.public_path(path)
        core.public_path("graphify-out/REGEX_REGISTRY_PATH.md")

    def test_symlink_reference_refused(self):
        (self.wt / "link").symlink_to(self.wt / "proof.json")
        self.plan["references"][0]["path"] = "link"
        with self.assertRaisesRegex(ValueError, "SYMLINK"):
            self.build()

    def test_symlink_output_parent_refused(self):
        (self.home / "state").symlink_to(self.wt)
        with self.assertRaisesRegex(ValueError, "SYMLINK"):
            self.build()

    def test_path_escape_refused(self):
        for path in ("../proof.json", "/etc/passwd", "a/../proof.json", "a\\b", "./proof.json"):
            self.plan["references"][0]["path"] = path
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "PATH_ESCAPE"):
                self.build()

    def test_dependency_limit_no_truncation(self):
        self.plan["tasks"] = [self.task("n" + str(n), dependencies=["n" + str(n-1)] if n else []) for n in range(34)]
        with self.assertRaisesRegex(ValueError, "LENS_DEPENDENCY_LIMIT"):
            self.build("n33")

    def test_file_limit(self):
        with patch.object(core, "MAX_FILE", 2), self.assertRaisesRegex(ValueError, "FILE_SIZE"):
            self.build()

    def test_immutable_conflict_preserved(self):
        result = self.build(); path = Path(result["graph"]["path"]); path.write_text("preserve")
        with self.assertRaisesRegex(ValueError, "IMMUTABLE_OBJECT_CONFLICT"):
            self.build()
        self.assertEqual(path.read_text(), "preserve")

    def test_changed_plan_creates_successor(self):
        first = self.build(); self.plan["objective"] = "A different scope"
        self.plan["tasks"][0]["messageId"] += ".successor"
        second = self.build()
        self.assertNotEqual(first["capsule"], second["capsule"])
        self.assertTrue(Path(first["capsule"]["path"]).is_file())

    def test_lane_mismatch_and_full_hash_required(self):
        result = self.build()
        with self.assertRaisesRegex(ValueError, "CAPSULE_LANE_MISMATCH"):
            transport.prepare(result["capsule"]["path"], result["capsule"]["sha256"], "G0", home=self.home)
        with self.assertRaisesRegex(ValueError, "FULL_SHA"):
            core.verify(result["capsule"]["path"], "deadbeef", home=self.home)

    def test_context_bytes_preserved_but_changed_context_blocks(self):
        result = self.build(); context = self.home / "context.txt"
        context.write_text("Keep existing context.\nDo not broaden scope.\n")
        pre = self.prepare(result, context)
        self.assertTrue(pre["text"].startswith(context.read_text() + "\n\n"))
        transport.guard(pre["binding"], pre["text"], "C0", pre["messageId"], home=self.home)
        context.write_text("different")
        with self.assertRaisesRegex(ValueError, "CONTEXT_CHANGED"):
            transport.guard(pre["binding"], pre["text"], "C0", pre["messageId"], home=self.home)

    def test_context_outside_roots_refused(self):
        outside = self.root / "outside.txt"; outside.write_text("not allowed")
        with self.assertRaisesRegex(ValueError, "CONTEXT_ROOT_UNBOUND"):
            self.prepare(self.build(), outside)

    def test_unknown_effect_no_replay_and_no_new_id(self):
        pre = self.prepare(self.build())
        transport.claim(pre["binding"], pre["messageId"], home=self.home)
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"):
            transport.claim(pre["binding"], pre["messageId"], home=self.home)

    def test_concurrent_claim_exactly_one(self):
        pre = self.prepare(self.build())
        def attempt(_):
            try:
                transport.claim(pre["binding"], pre["messageId"], home=self.home)
                return True
            except ValueError:
                return False
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(attempt, range(8))), 1)

    def test_route_preview_does_not_call_sender(self):
        result = self.build()
        with patch("router.send.send_raw", side_effect=AssertionError("unexpected send")):
            got = transport.route(["C0", "--capsule", result["capsule"]["path"], "--expect", result["capsule"]["sha256"]], home=self.home)
        self.assertEqual(got["status"], "PREVIEW_NOT_SENT")
        self.assertFalse((self.home / "state/ir/sends").exists())

    def test_existing_send_preflight_and_delivery_preserve_capsule(self):
        from router import send, delivery, send_health
        pre = self.prepare(self.build())
        live = {"pane": "fixture-pane", "role": "C0", "instance": "fixture", "dev": "fixture-dev"}
        receipts = self.home / "state/router/receipts"
        with patch.object(send, "HOME", self.home), patch.object(send_health, "preflight", return_value=live), \
             patch.object(send, "_dev_bin", return_value="fixture-dev"), \
             patch.object(delivery, "RECEIPTS", receipts), patch.object(delivery, "BY_TARGET", receipts / "by_target"), \
             patch.object(delivery, "OUTBOX", self.home / "state/router/outbox"), patch.object(delivery, "LAST_SEND", self.home / "state/router/LAST_SEND.json"), \
             patch.object(send.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "queued", "")) as run:
            got = send.send_raw("C0", pre["text"], message_id=pre["messageId"], ir_capsule=pre["binding"])
            again = send.send_raw("C0", pre["text"], message_id=pre["messageId"], ir_capsule=pre["binding"])
        self.assertTrue(got["ok"]); self.assertEqual(got["lifecycle"], "SPOOL_ONLY")
        self.assertFalse(again["ok"]); self.assertEqual(run.call_count, 1)
        body = json.loads(Path(got["delivery_path"]).read_text())
        self.assertEqual(body["irCapsule"], pre["binding"])

    def test_stale_capsule_blocks_tty_before_rpc(self):
        from router import tty_inject as ti
        pre = self.prepare(self.build()); (self.wt / "proof.json").write_text("changed")
        rec = {"message_id": pre["messageId"], "irCapsule": pre["binding"]}
        with patch.object(ti, "HOME", self.home), patch.object(ti, "resolve_vocal", return_value={"lane": "C0", "pane": "fixture"}), \
             patch.object(ti, "_latest", return_value=rec), patch.object(ti, "load_delivery", return_value=rec), \
             patch.object(ti, "_load_tty", return_value=(pre["text"], None)):
            got = ti.tty_inject("C0", rpc_fn=lambda *_: self.fail("RPC must not run"))
        self.assertEqual(got["stop_reason"], "IR_CAPSULE_INVALID")

    def test_cli_view_is_bounded_and_verified(self):
        result = self.build(); buf = io.StringIO()
        original = core.verify
        with patch.object(core, "verify", side_effect=lambda p, s: original(p, s, home=self.home)), redirect_stdout(buf):
            rc = cli.main(["view", "--capsule", result["capsule"]["path"], "--expect", result["capsule"]["sha256"], "--section", "task"])
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(buf.getvalue())["data"]["id"], "read")
        self.assertLess(len(buf.getvalue()), core.MAX_LENS)

    def test_byte_measurement_not_token_claim(self):
        self.plan["tasks"] += [self.task("sibling" + str(n), "G0") for n in range(30)]
        result = self.build()
        self.assertLess(result["bytes"]["card"], result["bytes"]["graph"])
        self.assertIsNone(result["tokens"])
        self.assertEqual(result["modelCalls"], 0)


    def test_reference_and_total_byte_caps(self):
        for n in range(65):
            self.plan["references"].append({**self.plan["references"][0], "id": "ref" + str(n)})
        self.plan["tasks"][0]["references"] = ["ref" + str(n) for n in range(64)]
        self.plan["tasks"].append({**self.task("parent", "G0"), "references": ["ref64"]})
        self.plan["tasks"][0]["dependsOn"] = ["parent"]
        with self.assertRaisesRegex(ValueError, "LENS_REFERENCE_LIMIT"):
            self.build()
        self.plan["tasks"][0]["references"] = ["proof"]
        with patch.object(core, "MAX_TOTAL", 2), self.assertRaisesRegex(ValueError, "FILE_SIZE"):
            self.build()

    def test_context_limit(self):
        context = self.home / "context.txt"; context.write_text("x" * 8193)
        with self.assertRaisesRegex(ValueError, "FILE_SIZE"):
            self.prepare(self.build(), context)

    def test_spec_limit_and_mode_validation(self):
        self.spec.write_bytes(b" " * (core.MAX_SPEC + 1))
        with self.assertRaisesRegex(ValueError, "FILE_SIZE"):
            core.build(self.spec, "read", home=self.home)
        self.plan["tasks"][0]["mode"] = "AUTO_APPROVE"
        with self.assertRaisesRegex(ValueError, "MODE_UNKNOWN"):
            self.build()

    def test_tty_claim_stops_uncertain_second_attempt(self):
        pre = self.prepare(self.build())
        transport.claim_tty(pre["binding"], pre["messageId"], home=self.home)
        with self.assertRaisesRegex(ValueError, "TTY_EFFECT_UNKNOWN"):
            transport.claim_tty(pre["binding"], pre["messageId"], home=self.home)

    def test_saved_send_claim_survives_delivery_metadata_loss(self):
        pre = self.prepare(self.build())
        transport.claim(pre["binding"], pre["messageId"], home=self.home)
        self.assertEqual(transport.saved_binding(pre["messageId"], home=self.home), pre["binding"])

    def test_missing_legacy_claim_does_not_change_legacy_ids(self):
        self.assertIsNone(transport.saved_binding("old:id", home=self.home))

    def test_tty_commit_preserves_capsule(self):
        from router import tty_inject as ti
        pre = self.prepare(self.build()); captured = []
        def record(row):
            captured.append(row)
            return {"delivery_path": "fixture"}
        with patch.object(ti, "record_delivery", side_effect=record):
            ti._commit_receipt(lane="C0", pane="fixture", message_id=pre["messageId"], tty=pre["text"],
                               tty_path=None, needles=[], hits=[], confirmed=False, already=False,
                               send_result={"ok": False}, prior={"irCapsule": pre["binding"]})
        self.assertEqual(captured[0]["irCapsule"], pre["binding"])

    def test_capsule_route_act_preserves_same_message_two_hops(self):
        result = self.build(); calls = []
        def sender(target, body, **kw):
            calls.append((target, body, kw))
            return {"ok": True, "message_id": kw["message_id"], "lifecycle": "SPOOL_ONLY"}
        def tty(target, **kw):
            calls.append((target, kw))
            return {"cli_confirmed": True}
        got = transport.route(["C0", "--capsule", result["capsule"]["path"], "--expect", result["capsule"]["sha256"], "--act"],
                              home=self.home, send_fn=sender, tty_fn=tty)
        self.assertEqual(got["lifecycle"], "TYPED_ON_TAIL")
        self.assertEqual(calls[0][2]["message_id"], calls[1][1]["message_id"])
        self.assertFalse(got["green"])

    def test_verbatim_task_is_program_not_reference_summary(self):
        self.plan["tasks"][0]["action"] = "Exactly this bounded action, with original punctuation."
        result = self.build()
        for prefix, value in (("ACTION: ", self.plan["tasks"][0]["action"]),
                              ("RETURN: ", self.plan["tasks"][0]["returnContract"]),
                              ("STOP: ", self.plan["tasks"][0]["stopWhen"][0])):
            self.assertIn(prefix + value + "\n", result["card"])
        self.assertIn("cite != program", result["card"])

    def test_same_mid_cannot_bind_a_sibling_capsule(self):
        self.build(); self.plan["tasks"][0]["action"] = "Different body"
        with self.assertRaisesRegex(ValueError, "IMMUTABLE_OBJECT_CONFLICT"):
            self.build()

    def test_preparation_ignores_may_act_and_er_debt(self):
        with patch("measure.may_act.may_act", side_effect=AssertionError("no gate at preparation")):
            result = self.build()
            self.prepare(result)
        self.assertFalse((self.home / "state/ir/sends").exists())

    def window(self):
        (self.wt / "join.json").write_text('{"expires":"2026-09-20T15:00:00Z","floor":610}')
        self.plan["references"].append(self.ref("join", "join.json", "contract"))
        self.plan["tasks"][0].update(kind="admit-join", admissionWindow={
            "contractRef": "join", "expires_at": "2026-09-20T15:00:00Z",
            "min_secs_remaining": 610, "expiresPointer": "/expires", "floorPointer": "/floor"})
        self.plan["tasks"][0]["references"].append("join")

    def test_window_math_and_exact_type_floor(self):
        self.window(); result = self.build()
        pre = transport.prepare(result["capsule"]["path"], result["capsule"]["sha256"], "C0",
                                home=self.home, fan_at="2026-09-20T14:49:50Z")
        self.assertEqual(pre["binding"]["fanWindow"]["secs_remaining_at_fan"], 610)
        self.assertIn('"secs_remaining_at_fan":610', pre["text"])
        transport.guard(pre["binding"], pre["text"], "C0", pre["messageId"], home=self.home)
        allow = lambda *a, **k: {"verdict": "ALLOW"}
        got = transport.type_admission(pre["binding"], "C0", pre["messageId"],
                now=core.utc("2026-09-20T14:49:50Z"), gate=allow)
        self.assertEqual(got["secs_remaining_at_type"], 610)
        with self.assertRaisesRegex(ValueError, "ADMISSION_WINDOW_HOLD:609<610"):
            transport.type_admission(pre["binding"], "C0", pre["messageId"],
                now=core.utc("2026-09-20T14:49:51Z"), gate=allow)

    def test_window_requires_actual_contract_and_values(self):
        self.plan["tasks"][0]["kind"] = "admit-join"
        with self.assertRaisesRegex(ValueError, "ADMIT_JOIN_WINDOW_REQUIRED"):
            self.build()
        self.window()
        self.plan["tasks"][0]["admissionWindow"]["min_secs_remaining"] = 1
        with self.assertRaisesRegex(ValueError, "WINDOW_CONTRACT_VALUE_MISMATCH"):
            self.build()

    def test_window_pointer_miss_and_wrong_type(self):
        self.window()
        self.plan["tasks"][0]["admissionWindow"]["floorPointer"] = "/missing"
        with self.assertRaisesRegex(ValueError, "POINTER_MISSING"):
            self.build()
        self.plan["tasks"][0]["admissionWindow"]["min_secs_remaining"] = True
        with self.assertRaisesRegex(ValueError, "WINDOW_FLOOR_REQUIRED"):
            self.build()

    def test_window_time_requires_full_utc_instant(self):
        for bad in ("2026-09-20Z", "2026-09-20T15:00:00+01:00", "tomorrow"):
            with self.assertRaisesRegex(ValueError, "UTC_Z_REQUIRED"):
                core.utc(bad)

    def test_expired_preparation_is_allowed_but_type_is_held(self):
        self.window(); result = self.build()
        pre = transport.prepare(result["capsule"]["path"], result["capsule"]["sha256"], "C0",
                                home=self.home, fan_at="2026-09-21T15:00:00Z")
        self.assertLess(pre["binding"]["fanWindow"]["secs_remaining_at_fan"], 0)
        with self.assertRaisesRegex(ValueError, "ADMISSION_WINDOW_HOLD"):
            transport.type_admission(pre["binding"], "C0", pre["messageId"],
                now=core.utc("2026-09-21T15:00:01Z"), gate=lambda *a, **k: self.fail("must stop first"))

    def test_clock_reversal_is_not_window_renewal(self):
        self.window(); result = self.build()
        pre = transport.prepare(result["capsule"]["path"], result["capsule"]["sha256"], "C0",
                                home=self.home, fan_at="2026-09-20T14:00:00Z")
        with self.assertRaisesRegex(ValueError, "CLOCK_BEFORE_FAN_HOLD"):
            transport.type_admission(pre["binding"], "C0", pre["messageId"], now=core.utc("2026-09-20T13:59:59Z"))

    def test_may_act_hold_applies_at_type(self):
        pre = self.prepare(self.build())
        with self.assertRaisesRegex(ValueError, "TYPE_MAY_ACT_HOLD:WHO_OWES_ER"):
            transport.type_admission(pre["binding"], "C0", pre["messageId"],
                gate=lambda *a, **k: {"verdict": "HOLD", "reason": "WHO_OWES_ER"})
        self.assertFalse((self.home / "state/ir/sends").exists())

    def test_floor_is_rechecked_after_gate_work(self):
        pre = self.prepare(self.build())
        with patch.object(transport, "window_admission", side_effect=[610, ValueError("ADMISSION_WINDOW_HOLD")]):
            with self.assertRaisesRegex(ValueError, "ADMISSION_WINDOW_HOLD"):
                transport.type_admission(pre["binding"], "C0", pre["messageId"], gate=lambda *a, **k: {"verdict": "ALLOW"})

    def test_prior_yes_remains_read_only_and_changed_bytes_block(self):
        original = (self.wt / "authority.json").read_bytes()
        self.plan["references"].append(self.ref("prior-yes", "authority.json", "authority"))
        self.plan["authorityRefs"] = ["prior-yes"]
        self.plan["tasks"][0]["predecessorOwnerRefs"] = ["prior-yes"]
        result = self.build()
        self.assertEqual((self.wt / "authority.json").read_bytes(), original)
        (self.wt / "authority.json").write_text("changed YES")
        with self.assertRaisesRegex(ValueError, "REFERENCE_SHA_MISMATCH"):
            self.verified(result)

    def test_owner_rewrite_field_refused(self):
        self.plan["tasks"][0]["rewriteOwnerDecision"] = True
        with self.assertRaisesRegex(ValueError, "SCHEMA_FIELDS"):
            self.build()

    def test_predecessor_must_be_owner_pin(self):
        self.plan["tasks"][0]["predecessorOwnerRefs"] = ["proof"]
        with self.assertRaisesRegex(ValueError, "PREDECESSOR_OWNER_AUTHORITY_PIN_REQUIRED"):
            self.build()

    def test_exact_tail_not_digest_or_mid_or_summary(self):
        pre = self.prepare(self.build())
        for tail in (pre["messageId"], pre["binding"]["sha256"], "send_ok", pre["text"][:-30]):
            self.assertFalse(transport.exact_tail(tail, pre["text"]))
        self.assertTrue(transport.exact_tail("prompt\n" + pre["text"].replace("\n", "\r\n"), pre["text"]))

    def test_named_tty_never_reads_standing_path(self):
        from router import tty_inject as ti
        pre = self.prepare(self.build())
        core.write_once(Path(pre["binding"]["ttyPath"]), pre["text"].encode())
        wrong = self.home / "old-slack.txt"; wrong.write_text("OLD SLACK FAN")
        with patch.object(ti, "HOME", self.home):
            text, path = ti._load_tty(pre["messageId"], {"tty_path": str(wrong)}, strict_named=True)
            absent, _ = ti._load_tty("IR.C0.missing", {"tty_path": str(wrong)}, strict_named=True)
        self.assertEqual(text, pre["text"]); self.assertEqual(str(path), pre["binding"]["ttyPath"])
        self.assertEqual(absent, "")

    def type_fixture(self, pre, *, tail="", gate="ALLOW", drift=False):
        from router import tty_inject as ti
        pane = "5EEDAC42-9329-4519-9F89-38E3A21134BD"
        sock = self.home / "fake.sock"; sock.touch()
        live = {"pane": pane, "instance": "69689", "socket": str(sock)}
        core.write_once(Path(pre["binding"]["ttyPath"]), pre["text"].encode())
        rec = {"message_id": pre["messageId"], "irCapsule": pre["binding"]}
        calls, saved = [], []
        def rpc(method, params):
            calls.append((method, params))
            return {"ok": True, "text": tail if method == "terminal.tail" and len(calls) > 1 else ""}
        with patch.object(ti, "HOME", self.home), \
             patch.object(ti, "resolve_vocal", return_value={"lane": "C0", "pane": pane}), \
             patch.object(ti, "_latest", side_effect=AssertionError("named must not read latest")), \
             patch.object(ti, "load_delivery", return_value=rec), \
             patch.object(ti, "capsule_live_route", side_effect=[live, {**live, "instance": "different"}] if drift else None, return_value=live), \
             patch.object(ti, "record_delivery", side_effect=lambda row: saved.append(row) or {}), \
             patch("measure.may_act.may_act", return_value={"verdict": gate, "reason": "WHO_OWES_ER"}):
            result = ti.tty_inject("C0", message_id=pre["messageId"], rpc_fn=rpc, sleep=lambda _: None)
        return result, calls, saved

    def test_long_legacy_mid_named_path_retains_router_grammar(self):
        from router import tty_inject as ti
        mid = "IR.C0." + "legacy" * 30
        path = self.home / "state/router/outbox" / (mid + ".tty.txt")
        path.parent.mkdir(parents=True); path.write_text("named legacy body")
        with patch.object(ti, "HOME", self.home):
            self.assertEqual(ti._load_tty(mid, {}, strict_named=True)[0], "named legacy body")

    def test_type_rechecks_may_act_without_new_send(self):
        pre = self.prepare(self.build())
        got, calls, _ = self.type_fixture(pre, gate="HOLD")
        self.assertIn("TYPE_MAY_ACT_HOLD", got["reason"])
        self.assertEqual([c[0] for c in calls], ["terminal.tail"])
        self.assertFalse((self.home / "state/ir/sends").exists())

    def test_type_instance_drift_blocks_before_agent_send(self):
        got, calls, _ = self.type_fixture(self.prepare(self.build()), drift=True)
        self.assertIn("E3_INSTANCE_REBOUND", got["reason"])
        self.assertEqual([c[0] for c in calls], ["terminal.tail"])

    def test_send_ok_mid_only_is_unknown_not_typed(self):
        pre = self.prepare(self.build())
        got, calls, saved = self.type_fixture(pre, tail=pre["messageId"] + pre["binding"]["sha256"])
        self.assertEqual(got["lifecycle"], "EFFECT_UNKNOWN"); self.assertFalse(got["cli_confirmed"])
        self.assertEqual(saved[-1]["irDeliveryState"], "EFFECT_UNKNOWN")
        self.assertFalse(saved[-1]["executionProven"])
        self.assertEqual([c[0] for c in calls].count("agent.send"), 1)

    def test_whole_tail_is_typed_not_execution(self):
        pre = self.prepare(self.build())
        got, _, saved = self.type_fixture(pre, tail=pre["text"])
        self.assertEqual(got["lifecycle"], "TYPED_ON_TAIL"); self.assertTrue(got["cli_confirmed"])
        self.assertFalse(got["executionProven"])
        self.assertEqual(saved[-1]["message_id"], pre["messageId"])

    def test_primary_inventory_overrides_stale_instance_not_lane_identity(self):
        from router import send_health as health
        pane = "5EEDAC42-9329-4519-9F89-38E3A21134BD"
        live = {"instance": "4554", "roles": {"C0": {"terminal_id": pane}}}
        responses = [subprocess.CompletedProcess([], 0, '[{"pid":69689}]', ""),
                     subprocess.CompletedProcess([], 0, json.dumps([{"id": pane, "title": "M-C0"}]), "")]
        with patch.object(health, "load_route_live", return_value=live), \
             patch.object(health, "primary_instance", return_value="69689"), \
             patch.object(health, "resolve_vocal", return_value={"ok": True, "live_verified": True, "pane": pane}), \
             patch.object(health.subprocess, "run", side_effect=responses) as run:
            got = health.preflight("C0", "fixture-dev", primary_required=True)
        self.assertEqual(got["instance"], "69689")
        self.assertEqual(run.call_args_list[1].args[0][2], "69689")

    def test_primary_unknown_has_no_cached_fallback(self):
        from router import send_health as health
        with patch.object(health, "load_route_live", return_value={"instance": "4554"}), \
             patch.object(health, "primary_instance", return_value=None), \
             patch.object(health.subprocess, "run", side_effect=AssertionError("no guessed instance")):
            self.assertEqual(health.preflight("C0", "fixture-dev", primary_required=True)["code"], "E3_INSTANCE_REBOUND")


if __name__ == "__main__":
    unittest.main()
