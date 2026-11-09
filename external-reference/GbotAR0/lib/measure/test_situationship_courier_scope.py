"""Disposable fixtures: no lane sends, admission, runtime, or external effects."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "lib"), str(ROOT / "lib/measure")]
from measure import may_act as gate, situationship_courier_scope as scope
from ir_capsule import core, transport


class ExactCourier(unittest.TestCase):
    def consent_fixture(self, messages, issued, expires):
        # Test the contract without loading or shipping Mini's real Owner
        # consent. validate() sees only this temporary root and a patched hash.
        return {"hostId": "fixture-host", "towerRoot": str(self.home),
                "worktreeRoot": str(self.home / "wt"), "bindSha256": "1" * 64,
                "issuedAtUtc": issued, "expiresAtUtc": expires,
                "messages": [{"messageId": mid, "lane": lane,
                              "capsuleSha256": core.sha(mid.encode()),
                              "cardSha256": "2" * 64}
                             for mid, lane in messages.items()]}

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="situationship-courier-fixture-")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.mid, self.lane = next(iter(scope.MIDS.items()))
        self.consent = self.consent_fixture(scope.MIDS, "2026-10-11T15:40:38Z", "2026-10-11T19:45:00Z")
        self.consent.update(towerRoot=str(self.home), worktreeRoot=str(self.home / "wt"))
        self.item = self.consent["messages"][0]
        self.text = "FIXTURE CARD ONLY\n"
        self.item["cardSha256"] = core.sha(self.text.encode())
        self.origin = {k: self.consent[k] for k in ("hostId", "towerRoot", "worktreeRoot", "bindSha256")}
        self.binding = {"path": str(self.home / "state/ir/capsules" / (self.item["capsuleSha256"] + ".json")),
                        "sha256": self.item["capsuleSha256"], "context": None, "fanWindow": None,
                        "outgoingSha256": self.item["cardSha256"],
                        "ttyPath": str(self.home / "state/router/outbox" / (self.mid + ".tty.txt"))}
        raw = core.canonical(self.consent)
        self.write(scope.CONSENT, raw)
        self.start_patch(scope, "CONSENT_SHA", core.sha(raw))
        self.start_patch(core, "bindings", self.origin, return_value=True)
        self.prepared = {"binding": self.binding, "messageId": self.mid, "lane": self.lane, "text": self.text}
        self.start_patch(transport, "prepare", self.prepared, return_value=True)
        self.now = core.utc("2026-10-11T16:00:00Z")

    def start_patch(self, obj, name, value, return_value=False):
        p = patch.object(obj, name, return_value=value) if return_value else patch.object(obj, name, value)
        p.start(); self.addCleanup(p.stop)

    def write(self, rel, obj):
        path = self.home / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(obj if isinstance(obj, bytes) else core.canonical(obj))

    def validate(self, **kw):
        return scope.validate(kw.get("binding", self.binding), kw.get("lane", self.lane),
                              kw.get("mid", self.mid), home=self.home, now=kw.get("now", self.now))

    def test_exact_scope_neither_gate4_nor_execution(self):
        out = self.validate()
        self.assertFalse(out["gate4Satisfied"])
        self.assertFalse(out["receiptDebtWaived"])
        self.assertFalse(out["executionProven"])

    def test_only_two_exact_targets(self):
        self.assertEqual(len(scope.MIDS), 2)
        for mid, lane in scope.MIDS.items():
            self.assertTrue(scope.applies(lane, mid))
            self.assertFalse(scope.applies("C0", mid))
            self.assertFalse(scope.applies(lane, mid + ".retry"))

    def select_followup(self):
        self.mid, self.lane = next(iter(scope.FOLLOWUP_MIDS.items()))
        consent = self.consent_fixture(scope.FOLLOWUP_MIDS, "2026-10-11T17:17:06Z", "2026-10-11T21:30:00Z")
        consent.update(towerRoot=str(self.home), worktreeRoot=str(self.home / "wt"))
        item = next(x for x in consent["messages"] if x["messageId"] == self.mid)
        item["cardSha256"] = core.sha(self.text.encode())
        self.binding = dict(self.binding,
                            path=str(self.home / "state/ir/capsules" / (item["capsuleSha256"] + ".json")),
                            sha256=item["capsuleSha256"], outgoingSha256=item["cardSha256"],
                            ttyPath=str(self.home / "state/router/outbox" / (self.mid + ".tty.txt")))
        raw = core.canonical(consent)
        self.write(scope.FOLLOWUP_CONSENT, raw)
        self.start_patch(scope, "FOLLOWUP_CONSENT_SHA", core.sha(raw))
        self.start_patch(transport, "prepare", {"binding": self.binding, "messageId": self.mid,
                                                "lane": self.lane, "text": self.text}, return_value=True)
        self.now = core.utc("2026-10-11T18:00:00Z")

    def test_followup_is_separately_pinned_no_wildcard(self):
        self.assertEqual(len(scope.FOLLOWUP_MIDS), 2)
        self.assertFalse(set(scope.MIDS) & set(scope.FOLLOWUP_MIDS))
        for mid, lane in scope.FOLLOWUP_MIDS.items():
            self.assertTrue(scope.applies(lane, mid))
            self.assertFalse(scope.applies("C0", mid))
            self.assertFalse(scope.applies(lane, mid + ".retry"))
        self.select_followup()
        result = self.validate()
        self.assertEqual(result["consentPath"], str(self.home / scope.FOLLOWUP_CONSENT))
        self.assertEqual(result["consentSha256"], scope.FOLLOWUP_CONSENT_SHA)
        self.assertFalse(result["gate4Satisfied"])

    def test_followup_cannot_borrow_original_consent(self):
        self.select_followup()
        self.write(scope.FOLLOWUP_CONSENT, core.read_file(self.home / scope.CONSENT))
        with self.assertRaisesRegex(ValueError, "CONSENT_DRIFT"):
            self.validate()

    def test_followup_expiry_and_replay_denied(self):
        self.select_followup()
        for when in ("2026-10-11T17:17:05Z", "2026-10-11T21:30:00Z"):
            with self.assertRaisesRegex(ValueError, "OUTSIDE_WINDOW"):
                self.validate(now=core.utc(when))
        self.write(f"state/router/receipts/{self.mid}.execution.json", {})
        with self.assertRaisesRegex(ValueError, "PRIOR_EFFECT_NO_REPLAY"):
            self.validate()

    def test_followup_checks_all_reference_bytes(self):
        self.select_followup()
        with patch.object(transport, "prepare", side_effect=ValueError("REFERENCE_SHA_MISMATCH")):
            with self.assertRaisesRegex(ValueError, "REFERENCE_SHA_MISMATCH"):
                self.validate()

    def test_changed_identity_or_card_rejected(self):
        for kw in ({"lane": "A0"}, {"mid": "IR.G0.other"},
                   *({"binding": dict(self.binding, **{k: v})} for k, v in
                     (("sha256", "0" * 64), ("outgoingSha256", "0" * 64),
                      ("context", {"path": "extra"}), ("ttyPath", "/standing/latest"),
                      ("fanWindow", {}), ("path", "/other/capsule")))):
            with self.subTest(kw=kw), self.assertRaises(ValueError):
                self.validate(**kw)

    def test_consent_drift_rejected(self):
        self.write(scope.CONSENT, b"{}")
        with self.assertRaisesRegex(ValueError, "CONSENT_DRIFT"):
            self.validate()

    def test_host_and_bind_drift(self):
        for key in self.origin:
            with patch.object(core, "bindings", return_value=dict(self.origin, **{key: "WRONG"})):
                with self.assertRaisesRegex(ValueError, "HOST_OR_BIND_DRIFT"):
                    self.validate()

    def test_future_and_expiry(self):
        for now in ("2026-10-11T15:40:37Z", "2026-10-11T19:45:00Z"):
            with self.assertRaisesRegex(ValueError, "OUTSIDE_WINDOW"):
                self.validate(now=core.utc(now))

    def test_ref_or_card_drift(self):
        with patch.object(transport, "prepare", side_effect=ValueError("REFERENCE_SHA_MISMATCH")):
            with self.assertRaisesRegex(ValueError, "REFERENCE_SHA_MISMATCH"):
                self.validate()
        with patch.object(transport, "prepare", return_value=dict(self.prepared, text="different")):
            with self.assertRaisesRegex(ValueError, "CARD_OR_REFERENCE_DRIFT"):
                self.validate()

    def test_prior_tty_and_execution_never_replayed(self):
        self.write(f"state/ir/sends/{self.mid}.tty-claim.json", {})
        with self.assertRaisesRegex(ValueError, "PRIOR_EFFECT_NO_REPLAY"):
            self.validate()

    def test_execution_receipt_never_replayed(self):
        self.write(f"state/router/receipts/{self.mid}.execution.json", {})
        with self.assertRaisesRegex(ValueError, "PRIOR_EFFECT_NO_REPLAY"):
            self.validate()

    def test_exact_spool_can_progress_once_but_unknown_cannot(self):
        self.write(f"state/ir/sends/{self.mid}.claim.json", {"messageId": self.mid, "capsule": self.binding})
        row = {"message_id": self.mid, "irCapsule": self.binding, "lifecycle": "SPOOL_ONLY"}
        self.write(f"state/router/receipts/{self.mid}.delivery.json", row)
        self.validate()
        for change in ({"lifecycle": "EFFECT_UNKNOWN"}, {"cli_confirmed": True},
                       {"tty_typed": True}, {"message_id": "other"}):
            self.write(f"state/router/receipts/{self.mid}.delivery.json", dict(row, **change))
            with self.assertRaisesRegex(ValueError, "RECONCILIATION"):
                self.validate()

    def test_unbound_spool_cannot_progress(self):
        self.write(f"state/router/receipts/{self.mid}.delivery.json",
                   {"message_id": self.mid, "irCapsule": self.binding, "lifecycle": "SPOOL_ONLY"})
        with self.assertRaisesRegex(ValueError, "RECONCILIATION"):
            self.validate()

    def test_gate_integration_preserves_all_other_blockers(self):
        advisory = {"code": "GATE4_BLOCKED", "detail": "tool ≠ GREEN", "blocks_act": True}
        def check(*, alerts=(), host=None, last=None, andon=None, intent="tty-inject", supplied=True):
            slim = {"host": host or {"pulse": "CU_READY"}, "alerts": [advisory, *alerts],
                    "inbox_now": {"last_send": last or {}}}
            with patch.object(gate, "_load_slim", return_value=slim), \
                 patch("andon.andon_blocks", return_value=andon), \
                 patch.object(scope, "validate", return_value={"gate4Satisfied": False}):
                return gate.may_act(intent, lane=self.lane, target=self.mid,
                                    courier_binding=self.binding if supplied else None)
        self.assertEqual(check()["verdict"], "ALLOW")
        self.assertTrue(check()["gate4_remains_unsatisfied"])
        self.assertEqual(check(supplied=False)["verdict"], "HOLD")
        for code in ("WHO_OWES_ER", "ER_STALE", "MEASURE_STALE", "TRIAD_CLOCK_SPLIT", "READY_NOT_INJECTABLE", "GATE4_BLOCKED"):
            self.assertEqual(check(alerts=[{"code": code, "detail": "explicit", "blocks_act": True}])["verdict"], "HOLD")
        self.assertEqual(check(andon={"reason": "EXPLICIT_FREEZE"})["verdict"], "BLOCK")
        self.assertEqual(check(host={"pulse": "OFFLINE"})["verdict"], "BLOCK")
        self.assertEqual(check(last={"delivery": "FAILED"})["verdict"], "BLOCK")
        for intent in ("path1", "stamp", "lane-send", "inject", "attest"):
            self.assertEqual(check(intent=intent)["verdict"], "BLOCK")

    def test_invalid_scope_not_treated_as_allow(self):
        with patch.object(gate, "_load_slim", return_value={}), \
             patch.object(scope, "validate", side_effect=ValueError("DRIFT")):
            self.assertEqual(gate.may_act("tty-inject", lane=self.lane, target=self.mid,
                                         courier_binding=self.binding)["verdict"], "BLOCK")

    def test_no_spool_on_denied_preflight_and_no_gate_on_preview(self):
        argv = [self.lane, "--capsule", self.binding["path"], "--expect", self.binding["sha256"]]
        with patch.object(transport, "type_admission", side_effect=ValueError("DENIED")) as adm:
            preview = transport.route(argv, home=self.home)
            self.assertFalse(preview["sent"]); adm.assert_not_called()
            result = transport.route(argv + ["--act"], home=self.home,
                                     send_fn=lambda *a, **k: self.fail("must not spool"))
            self.assertFalse(result["ok"])
            self.assertEqual(result["reason"], "DENIED")

    def test_type_passes_exact_binding_to_gate(self):
        with patch("measure.may_act.may_act", return_value={"verdict": "ALLOW"}) as policy:
            transport.type_admission(self.binding, self.lane, self.mid)
            policy.assert_called_once_with("tty-inject", lane=self.lane, target=self.mid, courier_binding=self.binding)

    def test_scoped_route_one_send_then_tail_only(self):
        argv = [self.lane, "--capsule", self.binding["path"], "--expect", self.binding["sha256"], "--act"]
        with patch.object(transport, "type_admission", return_value={"verdict": "ALLOW"}), \
             patch("router.send.send_raw", return_value={"ok": True}) as send, \
             patch("router.tty_inject.tty_inject", return_value={"cli_confirmed": False}) as tail:
            result = transport.route(argv, home=self.home)
            self.assertEqual(send.call_count, 1)
            tail.assert_called_once_with(self.lane, commit=False, confirm_only=True, message_id=self.mid)
            self.assertFalse(result["executionProven"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
