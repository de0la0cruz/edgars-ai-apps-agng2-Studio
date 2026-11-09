"""§17 tests that define WRITE_FORWARD done.

Isolated via WF_DB / WF_STATE. Never touches the live graph.
"""
from __future__ import annotations

import importlib
import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


def _iso_past() -> str:
    return "2000-01-01T00:00:00Z"


def _iso_future() -> str:
    return "2099-01-01T00:00:00Z"


class WFTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="wf-test-"))
        os.environ["WF_DB"] = str(self.tmp / "graph.sqlite")
        os.environ["WF_STATE"] = str(self.tmp)
        os.environ["GBOTAR0_WORKTREE"] = str(self.tmp / "wt")
        (self.tmp / "wt").mkdir(parents=True, exist_ok=True)
        (self.tmp / "wt" / ".git").mkdir(exist_ok=True)
        self.db = importlib.reload(importlib.import_module("db"))
        self.lockfile = importlib.reload(importlib.import_module("lockfile"))
        self.packet = importlib.reload(importlib.import_module("packet"))
        self.unpark = importlib.reload(importlib.import_module("unpark"))
        self.kernel = importlib.reload(importlib.import_module("kernel"))

    def _conn(self):
        return self.db.connect()

    def _seed(self) -> None:
        self.kernel.seed_pickup(self.tmp / "wt")

    def test_01_two_claimers_one_won(self) -> None:
        """Two claim attempts, one WO → one cas_won, one cas_held|cas_version."""
        self._seed()
        c1 = self._conn()
        c2 = self._conn()
        try:
            wo = self.db.get_wo(c1, "WO-NEXT")
            assert wo is not None
            r1, _ = self.db.cas_claim(
                c1, "WO-NEXT", seen_version=wo["row_version"], owner="k1", token="tok-a"
            )
            r2, _ = self.db.cas_claim(
                c2, "WO-NEXT", seen_version=wo["row_version"], owner="k2", token="tok-b"
            )
        finally:
            c1.close()
            c2.close()
        codes = {r1, r2}
        self.assertIn("cas_won", codes)
        self.assertTrue(codes & {"cas_held", "cas_version"})

    def test_02_kill_after_db_before_lock_same_attempt(self) -> None:
        """DB claimed, no LOCK → same owner resumes as cas_same_attempt. Token not reminted."""
        self._seed()
        conn = self._conn()
        try:
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            r1, claimed = self.db.cas_claim(conn, "WO-NEXT", seen_version=wo["row_version"])
            self.assertEqual(r1, "cas_won")
            assert claimed is not None
            token = claimed["claim"]["token"]
            r2, again = self.db.cas_claim(
                conn, "WO-NEXT", seen_version=int(claimed["row_version"])
            )
            self.assertEqual(r2, "cas_same_attempt")
            assert again is not None
            self.assertEqual(again["claim"]["token"], token)
        finally:
            conn.close()

    def test_03_receipt_stored_resume_unpark_only(self) -> None:
        """LOCK + RECEIPT stored → inject resumes, does not remint a second packet owner."""
        self._seed()
        r = self.kernel.inject("WO-NEXT", do_unpark_live=False)
        self.assertTrue(r.get("ok"), r)
        self.assertEqual(r.get("receipt"), "stored")
        self.assertTrue((self.tmp / "wt" / ".wf" / "WORK_ORDER.md").is_file())
        self.assertEqual((self.tmp / "wt" / ".wf" / "RECEIPT").read_text().strip(), "stored")
        cites = list((self.tmp / "wt" / ".agng" / "inbox" / "c0" / "incoming").glob("GBOTAR0_WF_*_CITE.v1.json"))
        self.assertEqual(len(cites), 1, cites)
        cite_body = json.loads(cites[0].read_text(encoding="utf-8"))
        self.assertEqual(cite_body["documentClass"], "WF_PACKET_CITE")
        self.assertEqual(cite_body["receipt"], "stored")
        self.assertFalse(cite_body.get("unpark"))
        lock1 = json.loads((self.tmp / "wt" / ".wf" / "LOCK").read_text())
        r2 = self.kernel.inject("WO-NEXT", do_unpark_live=False)
        self.assertIn(r2.get("action"), ("stored", "injected", "retry_unpark"))
        lock2 = json.loads((self.tmp / "wt" / ".wf" / "LOCK").read_text())
        self.assertEqual(lock1["token"], lock2["token"])

    def test_04_expired_db_live_foreign_lock_is_split(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            conn.execute(
                "UPDATE work_orders SET claim_owner='other', claim_token='them', "
                "claim_exp=?, claim_at=?, state='claimed' WHERE id='WO-NEXT'",
                (_iso_past(), _iso_past()),
            )
            conn.commit()
        finally:
            conn.close()
        wf = self.tmp / "wt" / ".wf"
        wf.mkdir(parents=True, exist_ok=True)
        (wf / "LOCK").write_text(
            json.dumps(
                {
                    "owner": "other",
                    "token": "them",
                    "exp": _iso_future(),
                    "wo_id": "WO-NEXT",
                }
            )
        )
        r = self.kernel.inject("WO-NEXT", do_unpark_live=False)
        self.assertEqual(r.get("code"), "cas_split")
        self.assertTrue(r.get("escalate"))
        lock = json.loads((wf / "LOCK").read_text())
        self.assertEqual(lock["owner"], "other")

    def test_05_expired_db_expired_lock_steals(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            conn.execute(
                "UPDATE work_orders SET claim_owner='other', claim_token='them', "
                "claim_exp=?, claim_at=?, state='claimed' WHERE id='WO-NEXT'",
                (_iso_past(), _iso_past()),
            )
            conn.commit()
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            wf = self.tmp / "wt" / ".wf"
            wf.mkdir(parents=True, exist_ok=True)
            (wf / "LOCK").write_text(
                json.dumps(
                    {
                        "owner": "other",
                        "token": "them",
                        "exp": _iso_past(),
                        "wo_id": "WO-NEXT",
                    }
                )
            )
            lock = self.lockfile.read_wo_lock(wf)
            code, stolen = self.db.steal(conn, "WO-NEXT", owner="k1", token="us", lock=lock)
            self.assertEqual(code, "cas_won")
            assert stolen is not None
            self.assertEqual(stolen["claim_owner"], "k1")
            self.assertEqual(stolen["claim_token"], "us")
        finally:
            conn.close()

    def test_06_wrong_token_release_stops(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            code, _ = self.db.cas_claim(
                conn, "WO-NEXT", seen_version=wo["row_version"], owner="k1", token="tok-a"
            )
            self.assertEqual(code, "cas_won")
            self.assertEqual(self.db.release_claim(conn, "WO-NEXT", "wrong"), "cas_self_stale")
            row = self.db.get_wo(conn, "WO-NEXT")
            assert row is not None
            self.assertEqual(row["claim_token"], "tok-a")
        finally:
            conn.close()

    def test_07_sqlite_busy_no_steal(self) -> None:
        self._seed()
        held: list[str] = []

        def locker() -> None:
            c = sqlite3.connect(str(self.db.DB_PATH), timeout=0.05)
            c.execute("BEGIN IMMEDIATE")
            held.append("held")
            time.sleep(2.0)
            c.rollback()
            c.close()

        t = threading.Thread(target=locker)
        t.start()
        while not held:
            time.sleep(0.01)
        conn = sqlite3.connect(str(self.db.DB_PATH), timeout=0.05)
        conn.row_factory = sqlite3.Row
        try:
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            code, claimed = self.db.cas_claim(
                conn, "WO-NEXT", seen_version=wo["row_version"], owner="k1", token="tok-a"
            )
        finally:
            conn.close()
            t.join()
        self.assertIn(code, ("cas_io", "cas_won", "cas_held"))
        if code == "cas_io":
            check = self._conn()
            try:
                row = self.db.get_wo(check, "WO-NEXT")
                assert row is not None
                self.assertIsNone(row["claim_owner"])
            finally:
                check.close()

    def test_08_handwritten_work_order_on_disk(self) -> None:
        wf = self.tmp / "wt" / ".wf"
        wf.mkdir(parents=True, exist_ok=True)
        (wf / "WORK_ORDER.md").write_text(
            "# WORK_ORDER\n\n## Goal\nPickup.\n\n## Constraints\nNone.\n\n"
            "## Acceptance\nDone.\n\n## Artifact refs\n-\n\n## Capsule path\n.wf/capsule.json\n"
        )
        self.assertTrue((wf / "WORK_ORDER.md").is_file())
        self.assertIn("Execute .wf/WORK_ORDER.md", self.unpark.POINTER)

    def test_unpark_success_sets_cp(self) -> None:
        """Owner: unpark success → running + RECEIPT=delivered + set_cp(wo)."""
        self._seed()
        # store packet without unpark
        r0 = self.kernel.inject("WO-NEXT", do_unpark_live=False)
        self.assertEqual(r0.get("action"), "stored", r0)
        conn = self._conn()
        try:
            self.assertEqual(self.db.get_cp(conn), "WO-PICKUP")
        finally:
            conn.close()

        def fake_unpark(wt, *, session_id=None):
            return "delivered", "sess-test"

        self.unpark.unpark = fake_unpark  # type: ignore[method-assign]
        # kernel imported do_unpark at load; patch kernel.do_unpark
        self.kernel.do_unpark = fake_unpark  # type: ignore[attr-defined]
        r = self.kernel.inject("WO-NEXT", do_unpark_live=True)
        self.assertEqual(r.get("action"), "injected", r)
        self.assertEqual(r.get("receipt"), "delivered", r)
        self.assertEqual(r.get("cp"), "WO-NEXT", r)
        conn = self._conn()
        try:
            self.assertEqual(self.db.get_cp(conn), "WO-NEXT")
            self.assertEqual(self.db.get_wo(conn, "WO-NEXT")["state"], "running")
        finally:
            conn.close()
        self.assertEqual((self.tmp / "wt" / ".wf" / "RECEIPT").read_text().strip(), "delivered")

    def test_ingest_success_repairs_lagged_cp(self) -> None:
        """Live Mini: success+evidence capsule closes running WO while sqlite CP still predecessor."""
        self._seed()
        wf = self.tmp / "wt" / ".wf"
        wf.mkdir(parents=True, exist_ok=True)
        (wf / "capsule.json").write_text(
            json.dumps(
                {
                    "wo_id": "WO-NEXT",
                    "status": "success",
                    "evidence": [{"type": "file", "path": ".wf/RECEIPT", "ref": "delivered"}],
                }
            )
            + "\n",
            encoding="utf-8",
        )
        conn = self._conn()
        try:
            self.db.set_state(conn, "WO-NEXT", "running")
            self.db.set_cp(conn, "WO-PICKUP")
            conn.commit()
            self.assertEqual(self.db.get_cp(conn), "WO-PICKUP")
            changed = self.kernel.ingest_running(conn)
            self.assertEqual(changed, ["WO-NEXT"])
            self.assertEqual(self.db.get_wo(conn, "WO-NEXT")["state"], "done")
            self.assertEqual(self.db.get_cp(conn), "WO-NEXT")
        finally:
            conn.close()
        r = self.kernel.drain(do_unpark_live=False)
        self.assertEqual(r.get("action"), "cp_idle", r)
        self.assertFalse(r.get("escalate"), r)
        self.assertTrue(r.get("ok"), r)
        conn = self._conn()
        try:
            self.assertEqual(self.db.get_cp(conn), "WO-NEXT")
        finally:
            conn.close()

    def test_drain_empty_kernel_still_escalates(self) -> None:
        """No CP row is empty-spine, not a done terminal. Speak once."""
        r = self.kernel.drain(do_unpark_live=False)
        self.assertEqual(r.get("action"), "cp_idle", r)
        self.assertTrue(r.get("escalate"), r)
        self.assertFalse(r.get("ok"), r)

    def test_09_capsule_success_writes_next_cp_packet(self) -> None:
        self._seed()
        r = self.kernel.write_forward("WO-PICKUP", do_unpark_live=False)
        self.assertTrue(r.get("ok"), r)
        self.assertEqual(r.get("action"), "stored")
        self.assertTrue((self.tmp / "wt" / ".wf" / "WORK_ORDER.md").is_file())
        self.assertEqual((self.tmp / "wt" / ".wf" / "CRITICAL_PATH").read_text().strip(), "WO-NEXT")
        self.assertEqual((self.tmp / "wt" / ".wf" / "RECEIPT").read_text().strip(), "stored")

    def test_10_must_missing_no_unpark(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            conn.execute("UPDATE work_orders SET title='{{must:title}}' WHERE id='WO-NEXT'")
            conn.commit()
        finally:
            conn.close()
        r = self.kernel.inject("WO-NEXT", do_unpark_live=False)
        self.assertEqual(r.get("code"), "incomplete_template")
        self.assertTrue(r.get("escalate"))
        self.assertFalse((self.tmp / "wt" / ".wf" / "WORK_ORDER.md").is_file())

    def test_drain_serial_one_cp(self) -> None:
        self._seed()
        r = self.kernel.drain(do_unpark_live=False)
        self.assertIn(r.get("action"), ("stored", "injected", "retry_unpark", "noop_blocked", "blocked"))
        r2 = self.kernel.drain(do_unpark_live=False)
        self.assertIn(
            r2.get("action") or r2.get("code"),
            (
                "stored",
                "injected",
                "retry_unpark",
                "noop_running",
                "noop_blocked",
                "cas_held",
                "cas_same_attempt",
                "blocked",
            ),
        )

    def test_release_expired_wf_kernel_becomes_ready(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            conn.execute(
                "UPDATE work_orders SET claim_owner='wf-kernel', claim_token='dead', "
                "claim_exp=?, claim_at=?, state='claimed' WHERE id='WO-NEXT'",
                (_iso_past(), _iso_past()),
            )
            conn.commit()
        finally:
            conn.close()
        rec = self.kernel.release_expired_claims()
        self.assertIn("WO-NEXT", rec.get("released") or [])
        self.assertFalse(rec.get("split"))
        conn = self._conn()
        try:
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            self.assertEqual(wo["state"], "ready")
            self.assertIsNone(wo.get("claim_owner") or (wo.get("claim") or {}).get("owner"))
        finally:
            conn.close()

    def test_release_expired_foreign_live_lock_is_split(self) -> None:
        self._seed()
        conn = self._conn()
        try:
            conn.execute(
                "UPDATE work_orders SET claim_owner='wf-kernel', claim_token='dead', "
                "claim_exp=?, claim_at=?, state='claimed' WHERE id='WO-NEXT'",
                (_iso_past(), _iso_past()),
            )
            conn.commit()
        finally:
            conn.close()
        wf = self.tmp / "wt" / ".wf"
        wf.mkdir(parents=True, exist_ok=True)
        (wf / "LOCK").write_text(
            json.dumps(
                {
                    "owner": "other",
                    "token": "them",
                    "exp": _iso_future(),
                    "wo_id": "WO-NEXT",
                }
            )
        )
        r = self.kernel.drain(do_unpark_live=False, release_expired=True)
        self.assertEqual(r.get("code"), "cas_split")
        self.assertTrue(r.get("escalate"))
        conn = self._conn()
        try:
            wo = self.db.get_wo(conn, "WO-NEXT")
            assert wo is not None
            self.assertEqual(wo["state"], "claimed")
        finally:
            conn.close()

    def test_atomic_write_keeps_nonempty_evidence(self) -> None:
        wt = self.tmp / "wt"
        wf = wt / ".wf"
        wf.mkdir(parents=True, exist_ok=True)
        prior = {
            "wo_id": "WO-NEXT",
            "status": "success",
            "artifacts": [{"path": ".wf/WORK_ORDER.md"}],
            "evidence": [{"type": "file", "path": ".wf/RECEIPT", "ref": "delivered"}],
        }
        (wf / "capsule.json").write_text(json.dumps(prior) + "\n", encoding="utf-8")
        wo = {
            "id": "WO-NEXT",
            "title": "next",
            "succs": [],
            "acceptance": "Write capsule with evidence.",
        }
        body = self.packet.render(wo, [])
        self.assertIn("non-empty", body)
        self.assertIn("evidence:[]` is not success", body)
        dest = self.packet.atomic_write_wf(wt, wo=wo, body=body, pred=None)
        cap = json.loads((dest / "capsule.json").read_text(encoding="utf-8"))
        self.assertEqual(cap["status"], "success")
        self.assertEqual(cap["evidence"], prior["evidence"])
        self.assertEqual(cap["artifacts"], prior["artifacts"])


if __name__ == "__main__":
    unittest.main()
