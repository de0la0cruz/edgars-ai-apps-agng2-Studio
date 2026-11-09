"""Update card + shard pack apply. No chat tarball."""
from __future__ import annotations

import json
import tarfile
import tempfile
import unittest
from pathlib import Path

from update.apply import apply_pack
from update.index import diff
from update.ship import pack_files


class Diff(unittest.TestCase):
    def test_changed_and_added(self):
        rec = diff({"a": "1", "b": "2"})
        self.assertIn("same_n", rec)
        self.assertIn("changed", rec)
        self.assertIn("added", rec)


class CardShape(unittest.TestCase):
    def test_look_not_corpus(self):
        from update.card import card

        rec = card(refresh=False)
        self.assertTrue(rec["look"])
        self.assertIn("do not paste", rec["do"])
        self.assertIn("update apply", rec["do"] + rec.get("box", ""))
        self.assertIn("needs_ship", rec)
        self.assertTrue(any("silence because Mini already wrote" in x for x in rec["never"]))
        self.assertNotIn("Mac already has Mini writes", rec["do"])
        self.assertIn("box version", rec["bot"])


class ApplyRejects(unittest.TestCase):
    def test_apply_rejects_missing(self):
        rec = apply_pack(Path("/tmp/no-such-gbotar0-delta.tgz"), Path("/tmp/gbotar0-apply-dest"))
        self.assertFalse(rec["ok"])


class ShardRoundtrip(unittest.TestCase):
    def test_pack_apply_roundtrip(self):
        src = Path(tempfile.mkdtemp(prefix="gbotar0-src-"))
        dest = Path(tempfile.mkdtemp(prefix="gbotar0-dst-"))
        out = Path(tempfile.mkdtemp(prefix="gbotar0-shards-"))
        (src / "app.json").write_text('{"version":"test-shard"}\n', encoding="utf-8")
        (src / "lib").mkdir()
        (src / "lib" / "a.py").write_text("x = 1\n", encoding="utf-8")
        man = pack_files(
            src,
            ["app.json", "lib/a.py"],
            out,
            version="test-shard",
            prior=None,
            kind="full-refer",
            max_bytes=64,
        )
        self.assertGreaterEqual(len(man["shards"]), 1)
        self.assertTrue((out / "APPLY.py").is_file())
        self.assertTrue((out / "PULL.sh").is_file())
        rec = apply_pack(out, dest)
        self.assertTrue(rec["ok"], rec)
        self.assertEqual((dest / "lib" / "a.py").read_text(encoding="utf-8"), "x = 1\n")
        self.assertEqual(json.loads((dest / "app.json").read_text(encoding="utf-8"))["version"], "test-shard")
        self.assertTrue((dest / "state" / "mirror" / "PULL_RECEIPT.json").is_file())

    def test_wrapper_tgz_apply(self):
        src = Path(tempfile.mkdtemp(prefix="gbotar0-src-"))
        dest = Path(tempfile.mkdtemp(prefix="gbotar0-dst-"))
        out = Path(tempfile.mkdtemp(prefix="gbotar0-shards-"))
        (src / "bin").mkdir()
        (src / "bin" / "gbotar0").write_text("#!/bin/sh\necho ok\n", encoding="utf-8")
        pack_files(src, ["bin/gbotar0"], out, version="w", prior=None, kind="delta")
        wrapper = Path(tempfile.mkdtemp(prefix="gbotar0-wrap-")) / "GbotAR0-shard.tgz"
        with tarfile.open(wrapper, "w:gz") as tar:
            for path in out.iterdir():
                tar.add(path, arcname=path.name)
        rec = apply_pack(wrapper, dest)
        self.assertTrue(rec["ok"], rec)
        self.assertTrue((dest / "bin" / "gbotar0").is_file())

    def test_dest_predicate_box_rejects_mini(self):
        from update.apply import _is_mini_users_path
        from update.cli import _usable_dest

        mini = Path("/Users/edgardelacruz/Desktop/GbotAR0")
        box = Path("/home/box/GbotAR0")
        self.assertTrue(_is_mini_users_path(mini))
        self.assertFalse(_is_mini_users_path(box))
        self.assertFalse(_usable_dest(mini, box))
        self.assertTrue(_usable_dest(box, box))

    def test_apply_refuses_foreign_mini_dest(self):
        dest = Path("/Users/edgardelacruz/Desktop/GbotAR0")
        if dest.is_dir() and "/Users/" in str(Path(__file__).resolve()):
            self.skipTest("running on Mini; foreign-dest refuse is a box check")
        rec = apply_pack(Path("/tmp/no-such-gbotar0-delta.tgz"), dest)
        self.assertFalse(rec["ok"])
        self.assertIn("Mini /Users", rec.get("block_reason", ""))

    def test_cli_dest_skips_mini_env_on_box(self):
        from update.cli import _dest, _usable_dest
        from update.index import HOME

        mini = Path("/Users/edgardelacruz/Desktop/GbotAR0")
        if _usable_dest(mini, HOME):
            self.skipTest("running on Mini; dest skip is a box check")
        chosen = _dest(["apply", "/workspace/mirrors/gbotar0-shard.tgz"])
        self.assertFalse(str(chosen).startswith("/Users/"))

    def test_unsafe_path_rejected(self):
        dest = Path(tempfile.mkdtemp(prefix="gbotar0-dst-"))
        out = Path(tempfile.mkdtemp(prefix="gbotar0-bad-"))
        (out / "MANIFEST.json").write_text(
            json.dumps(
                {
                    "schema": "gbotar0.update.shard/1.0",
                    "files": [{"path": "../etc/passwd", "sha256": "x", "bytes": 1}],
                    "shards": [],
                }
            )
            + "\n",
            encoding="utf-8",
        )
        rec = apply_pack(out, dest)
        self.assertFalse(rec["ok"])
        self.assertIn("unsafe", rec.get("block_reason", ""))


class SinceVersion(unittest.TestCase):
    def test_files_since_1_20_4(self):
        from update.ship import files_since

        rec = files_since("1.20.4-clock-honesty")
        self.assertTrue(rec["ok"], rec)
        self.assertIn("app.json", rec["files"])
        self.assertIn("lib/measure/surface.py", rec["files"])
        self.assertIn("lib/measure/chase.py", rec["files"])
        self.assertIn("lib/measure/render.py", rec["files"])
        self.assertIn("daycycle/SOP_CLOSE.md", rec["files"])
        self.assertIn("daycycle/run/close-day.sh", rec["files"])
        self.assertGreaterEqual(rec["n"], 6)


class DaycycleRefer(unittest.TestCase):
    def test_close_only_in_refer_not_ledger(self):
        from update.index import HOME, files

        rels = {str(p.relative_to(HOME)) for p in files()}
        for must in (
            "daycycle/README.md",
            "daycycle/SOP_CLOSE.md",
            "daycycle/SOP_RESUME.md",
            "daycycle/SOP_WAKE.md",
            "daycycle/SOP_DAYCYCLE.md",
            "daycycle/run/close-day.sh",
            "daycycle/run/close_day_build.py",
            "daycycle/run/wake-check.sh",
        ):
            self.assertIn(must, rels)
        self.assertFalse(any(r.startswith("daycycle/archive/") for r in rels))
        self.assertFalse(any(r.startswith("daycycle/capsules/") for r in rels))
        self.assertFalse(any(r.startswith("daycycle/handoff/") for r in rels))
        self.assertFalse(any(r.startswith("daycycle/state/") for r in rels))


class SnapshotWrite(unittest.TestCase):
    def test_snapshot_has_app_json(self):
        from update.index import snapshot

        rec = snapshot()
        self.assertTrue(rec["ok"])
        self.assertIn("app.json", rec.get("by_path") or {})
        self.assertGreater(rec["n"], 10)


if __name__ == "__main__":
    unittest.main()
