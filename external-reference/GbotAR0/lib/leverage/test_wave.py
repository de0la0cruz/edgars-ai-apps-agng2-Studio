"""Stale OPEN wave must not drown a fresh Owner Gate4 successor."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from successor import (  # noqa: E402
    discover_gate4_successor,
    successor_overlays_wave,
    successor_play_card,
    wave_is_stale,
)


class StaleWave(unittest.TestCase):
    def test_sep3_is_stale_on_sep11(self):
        w = {"status": "OPEN", "opened_at": "2026-09-03T22:57:51Z"}
        now = datetime(2026, 9, 11, 20, 0, tzinfo=timezone.utc)
        self.assertTrue(wave_is_stale(w, now=now))
        fresh = {"status": "OPEN", "opened_at": "2026-09-11T19:00:00Z"}
        self.assertFalse(wave_is_stale(fresh, now=now))


class SuccessorOverlay(unittest.TestCase):
    def test_newer_commission_overlays_stale_wave(self):
        w = {"id": "OWNER_IMMEDIATE_20260903T1258ET", "status": "OPEN", "opened_at": "2026-09-03T22:57:51Z"}
        succ = {
            "issuedAtUtc": "2026-09-11T19:35:36Z",
            "auth_sha256": "aa" * 32,
            "commission_sha256": "bb" * 32,
            "package_sha256": "cc" * 32,
            "document": "OWNER_GATE4_HEADER",
        }
        self.assertTrue(successor_overlays_wave(w, succ))
        play = successor_play_card(succ, w)
        self.assertEqual(play["source"], "owner_gate4_successor")
        self.assertFalse(play["green"])
        blob = " ".join(play["do"])
        self.assertIn("auth", blob)
        self.assertNotIn("S16", blob)

    def test_discover_from_tmp_tree(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-succ-"))
        owner = tmp / ".agng/state/owner/s13"
        owner.mkdir(parents=True)
        auth = {
            "documentClass": "OWNER_GATE4_READONLY_GATEWAY_HEADER_ALLOWLIST_AUTH",
            "issuedAtUtc": "2026-09-11T19:35:36Z",
            "packageSuccessor": {"gatewayMjsSha256": "5678661f" + "ab" * 28},
        }
        comm = {
            "documentClass": "OWNER_GATE4_READONLY_GATEWAY_HEADER_ALLOWLIST_DEPLOY_COMMISSION",
            "issuedAtUtc": "2026-09-11T19:35:36Z",
            "package": {"gatewayMjsSha256": "5678661f" + "ab" * 28},
        }
        (owner / "OWNER_GATE4_READONLY_GATEWAY_HEADER_ALLOWLIST_AUTH.20260911T193536Z.v1.json").write_text(
            json.dumps(auth), encoding="utf-8"
        )
        (owner / "OWNER_GATE4_READONLY_GATEWAY_HEADER_ALLOWLIST_DEPLOY_COMMISSION.20260911T193536Z.v1.json").write_text(
            json.dumps(comm), encoding="utf-8"
        )
        rec = discover_gate4_successor(tmp)
        self.assertIsNotNone(rec)
        assert rec is not None
        self.assertEqual(rec["package_sha256"], "5678661f" + "ab" * 28)
        self.assertTrue(rec["auth_sha256"])
        self.assertTrue(rec["commission_sha256"])
        self.assertFalse(rec["green"])


if __name__ == "__main__":
    unittest.main()
