from __future__ import annotations

import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from agng_grag_op.membrane import (
    BoundedWindowReader,
    CatalogAdapter,
    CatalogEntry,
    CreateOnceStager,
    FrozenCatalog,
    MembraneHold,
)


HEX_A = "a" * 64
HEX_B = "b" * 64


def entry_for(path: Path, root: Path, *, witness_id: str = "work-1", status: str = "SUPPORTED") -> CatalogEntry:
    value = path.stat()
    return CatalogEntry(
        witness_id=witness_id,
        archive_relative_path=path.relative_to(root).as_posix(),
        source_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        bytes=value.st_size,
        media_type="text/plain" if status == "SUPPORTED" else "application/octet-stream",
        admission_status=status,
        device=value.st_dev,
        inode=value.st_ino,
        mtime_ns=value.st_mtime_ns,
    )


def adapter(*entries: CatalogEntry) -> CatalogAdapter:
    return CatalogAdapter(FrozenCatalog(HEX_A, HEX_B, tuple(entries)))


class H1CapabilityTests(unittest.TestCase):
    def test_constructors_have_zero_filesystem_writes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            missing_source = root / "missing-source"
            missing_stage = root / "missing-stage"
            item = CatalogEntry("w", "x.txt", HEX_A, 1, "text/plain", "SUPPORTED", 1, 2, 3)
            BoundedWindowReader(missing_source, adapter(item), max_window_bytes=32)
            CreateOnceStager(missing_stage)
            self.assertFalse(missing_source.exists())
            self.assertFalse(missing_stage.exists())

    def test_empty_catalog_fails_closed(self) -> None:
        with self.assertRaises(ValueError):
            FrozenCatalog(HEX_A, HEX_B, ())

    def test_unsupported_item_is_retained_and_read_is_typed_hold(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            path = root / "archive.bin"
            path.write_bytes(b"opaque")
            item = entry_for(path, root, status="PENDING_UNSUPPORTED")
            catalog = adapter(item)
            self.assertEqual(catalog.list_page()["entries"], (item,))
            with self.assertRaises(MembraneHold) as caught:
                BoundedWindowReader(root, catalog, max_window_bytes=8).read(
                    item.witness_id, start_byte=0, length=1, offset_unit="UTF8_BYTE"
                )
            self.assertEqual(caught.exception.terminal, "UNSUPPORTED_FORMAT")

    def test_traversal_catalog_path_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            CatalogEntry("w", "../escape.txt", HEX_A, 1, "text/plain", "SUPPORTED", 1, 2, 3)

    def test_symlink_source_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            outside = root / "outside.txt"
            outside.write_bytes(b"secret")
            link = root / "link.txt"
            link.symlink_to(outside)
            value = outside.stat()
            item = CatalogEntry(
                "w", "link.txt", hashlib.sha256(outside.read_bytes()).hexdigest(), value.st_size,
                "text/plain", "SUPPORTED", value.st_dev, value.st_ino, value.st_mtime_ns,
            )
            with self.assertRaises(MembraneHold) as caught:
                BoundedWindowReader(root, adapter(item), max_window_bytes=8).read(
                    "w", start_byte=0, length=1, offset_unit="UTF8_BYTE"
                )
            self.assertEqual(caught.exception.terminal, "BOUNDARY_RISK")

    def test_large_file_uses_one_bounded_pread(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            path = root / "large.txt"
            with path.open("wb") as handle:
                handle.truncate(20 * 1024 * 1024)
            item = entry_for(path, root)
            reader = BoundedWindowReader(root, adapter(item), max_window_bytes=200)
            original = os.pread
            calls = []

            def recorded(fd: int, length: int, offset: int) -> bytes:
                calls.append((length, offset))
                return original(fd, length, offset)

            with mock.patch("os.pread", side_effect=recorded):
                result = reader.read("work-1", start_byte=1000, length=200, offset_unit="UTF8_BYTE")
            self.assertEqual(calls, [(200, 1000)])
            self.assertEqual(len(result.raw_bytes), 200)

    def test_negative_and_oversized_windows_reject(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            path = root / "work.txt"
            path.write_bytes(b"abcdef")
            reader = BoundedWindowReader(root, adapter(entry_for(path, root)), max_window_bytes=4)
            for start, length, terminal in ((-1, 1, "BOUNDARY_RISK"), (0, 0, "BOUNDARY_RISK"), (0, 5, "RESOURCE_HOLD")):
                with self.assertRaises(MembraneHold) as caught:
                    reader.read("work-1", start_byte=start, length=length, offset_unit="UTF8_BYTE")
                self.assertEqual(caught.exception.terminal, terminal)

    def test_path_replacement_race_fails_stale(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            path = root / "work.txt"
            path.write_bytes(b"original")
            item = entry_for(path, root)
            original_pread = os.pread

            def replace_then_read(fd: int, length: int, offset: int) -> bytes:
                replacement = root / "replacement.txt"
                replacement.write_bytes(b"changed!")
                replacement.replace(path)
                return original_pread(fd, length, offset)

            with mock.patch("os.pread", side_effect=replace_then_read):
                with self.assertRaises(MembraneHold) as caught:
                    BoundedWindowReader(root, adapter(item), max_window_bytes=8).read(
                        "work-1", start_byte=0, length=8, offset_unit="UTF8_BYTE"
                    )
            self.assertEqual(caught.exception.terminal, "STALE_SNAPSHOT")

    def test_create_once_replay_and_conflict(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            payload = b'{"candidate":1}\n'
            digest = hashlib.sha256(payload).hexdigest()
            key = "c" * 64
            stager = CreateOnceStager(root)
            first = stager.stage(idempotency_key=key, payload=payload, expected_sha256=digest)
            second = stager.stage(idempotency_key=key, payload=payload, expected_sha256=digest)
            self.assertFalse(first.replayed)
            self.assertTrue(second.replayed)
            other = b'{"candidate":2}\n'
            with self.assertRaises(MembraneHold) as caught:
                stager.stage(
                    idempotency_key=key,
                    payload=other,
                    expected_sha256=hashlib.sha256(other).hexdigest(),
                )
            self.assertEqual(caught.exception.terminal, "CONFLICT")
            self.assertEqual(Path(first.path).read_bytes(), payload)

    def test_staging_symlink_root_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            real = base / "real"
            real.mkdir()
            alias = base / "alias"
            alias.symlink_to(real, target_is_directory=True)
            payload = b"{}\n"
            with self.assertRaises(MembraneHold) as caught:
                CreateOnceStager(alias).stage(
                    idempotency_key="d" * 64,
                    payload=payload,
                    expected_sha256=hashlib.sha256(payload).hexdigest(),
                )
            self.assertEqual(caught.exception.terminal, "CUSTODY_HOLD")
            self.assertEqual(list(real.iterdir()), [])

    def test_successor_source_contains_no_prototype_import_or_unsafe_jail(self) -> None:
        source_root = Path(__file__).resolve().parents[1] / "src"
        body = "\n".join(path.read_text(encoding="utf-8") for path in source_root.rglob("*.py"))
        self.assertNotIn("build_" + "catalog_stub", body)
        self.assertNotIn("start" + "swith(", body)
        self.assertNotIn("import membrane" + ".py", body)


if __name__ == "__main__":
    unittest.main()

