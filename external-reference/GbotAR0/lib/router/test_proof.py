"""spool ≠ CLI. RECEIVED default is not in flight."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router.proof import (  # noqa: E402
    DEFAULT_IN_FLIGHT_NOTE,
    execution_in_flight,
    execution_proven,
    is_spool_delivery,
    landed_instruction,
)


class SpoolTests(unittest.TestCase):
    def test_inbox_ok_is_spool(self) -> None:
        self.assertTrue(
            is_spool_delivery(
                {
                    "lifecycle": "SPOOL_ONLY",
                    "stdout": '{\n  "inbox_path": "/tmp/in.md",\n  "ok": true\n}\n',
                }
            )
        )
        self.assertTrue(is_spool_delivery({"lifecycle": "INJECTED"}))

    def test_failed_is_not_spool(self) -> None:
        self.assertFalse(is_spool_delivery({"lifecycle": "TERMINAL_FAIL", "delivery": "FAILED"}))

    def test_cli_confirmed_is_not_spool(self) -> None:
        self.assertFalse(is_spool_delivery({"lifecycle": "INJECTED", "cli_confirmed": True, "tty_typed": True, "rc": 0}))


class ExecutionTests(unittest.TestCase):
    def test_default_received_not_proven(self) -> None:
        exe = {"lifecycle": "RECEIVED", "note": DEFAULT_IN_FLIGHT_NOTE}
        self.assertFalse(execution_proven(exe))
        self.assertFalse(execution_in_flight(exe))

    def test_executing_is_in_flight(self) -> None:
        self.assertTrue(execution_in_flight({"lifecycle": "EXECUTING"}))

    def test_waiting_is_in_flight(self) -> None:
        self.assertTrue(execution_in_flight({"lifecycle": "WAITING", "note": "STALL/GATE"}))


class LandedCardTests(unittest.TestCase):
    def test_instruction_line_beats_standing(self) -> None:
        self.assertEqual(
            landed_instruction(
                {
                    "instruction": "BUILD",
                    "argv": ["dev", "send", "P", "WAVE TRIAD\nINSTRUCTION ATTEST\nlane=C0\n"],
                }
            ),
            "ATTEST",
        )


if __name__ == "__main__":
    unittest.main()
