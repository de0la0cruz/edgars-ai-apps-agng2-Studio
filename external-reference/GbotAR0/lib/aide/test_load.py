"""Aide load receipt + elicit gate. Create-once. green false."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from aide.elicit import elicit_body_match
from aide.load import digest_of, prove_load
from update.version_surface import check


class Elicit(unittest.TestCase):
    def test_idle_without_tag(self):
        rec = elicit_body_match({"tags": ["SUCCESSOR"], "pins": {"bodyClass": "X"}})
        self.assertFalse(rec["elicit"])
        self.assertEqual(rec["else"], "IDLE")

    def test_fires_with_pins(self):
        rec = elicit_body_match(
            {
                "tags": ["BODY_MATCH_REQUIRED"],
                "pins": {
                    "bodyClass": "WORKFLOW_PKG",
                    "workflowPackageId": "x",
                    "workflowManifestSha256": "a" * 64,
                    "successorClaim": {"kind": "P9", "id": "P9"},
                },
            }
        )
        self.assertTrue(rec["elicit"])


class Load(unittest.TestCase):
    def test_create_once(self):
        first = prove_load("Relay", slim=True)
        second = prove_load("Relay", slim=True)
        self.assertEqual(first["aideDigest"], second["aideDigest"])
        self.assertTrue(second.get("reused"))
        self.assertFalse(first["green"])
        self.assertTrue((Path(first["path"])).is_file())
        self.assertEqual(first["aideDigest"], digest_of(first["files"]))


class VersionSurface(unittest.TestCase):
    def test_live_synced_or_reports(self):
        rec = check()
        self.assertIn("ok", rec)
        self.assertEqual(rec["schema"], "gbotar0.version-surface/1.0")

    def test_mismatch_blocks(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-vs-"))
        (tmp / "app.json").write_text(
            '{"version":"9.9.9-x","refreshed":"2026-09-11 4:00 PM EDT"}\n',
            encoding="utf-8",
        )
        (tmp / "INDEX.md").write_text("# x\n**1.0.0-old**\n", encoding="utf-8")
        (tmp / "PACKAGE.md").write_text("**Version:** 1.0.0-old\n", encoding="utf-8")
        rec = check(tmp)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["block_reason"], "VERSION_SURFACE_STALE")

    def test_stale_refreshed_blocks(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo

        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-vs-"))
        (tmp / "app.json").write_text(
            '{"version":"1.0.0-x","refreshed":"2026-09-01 1:00 PM EDT"}\n',
            encoding="utf-8",
        )
        (tmp / "INDEX.md").write_text("# x\n**1.0.0-x**\n", encoding="utf-8")
        (tmp / "PACKAGE.md").write_text("**Version:** 1.0.0-x\n", encoding="utf-8")
        rec = check(tmp, now=datetime(2026, 9, 11, 16, 0, tzinfo=ZoneInfo("America/Detroit")))
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["block_reason"], "REFRESHED_STALE")
        self.assertFalse(rec["refreshed_ok"])


if __name__ == "__main__":
    unittest.main()
