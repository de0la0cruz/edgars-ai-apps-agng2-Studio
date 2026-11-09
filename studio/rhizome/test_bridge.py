import asyncio
from contextlib import AsyncExitStack
from concurrent.futures import ProcessPoolExecutor
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

from server import SEATS, Store


def concurrent_writer(root, seat):
    store = Store(Path(root))
    for n in range(15):
        store.publish(seat, "all", "concurrency test", str(n), f"parallel-{n}")


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.store = Store(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def test_idempotency_restart_and_recipient_ack(self):
        a = self.store.publish("S-C0", "S-A0", "test", "reference only", "same")
        self.assertEqual(a["id"], Store(self.root).publish("S-C0", "S-A0", "test", "reference only", "same")["id"])
        with self.assertRaises(ValueError):
            self.store.publish("S-C0", "S-A0", "test", "changed", "same")
        with self.assertRaises(ValueError):
            self.store.ack("S-G0", a["id"])
        self.store.ack("S-A0", a["id"])
        self.assertTrue(self.store.ack("S-A0", a["id"])["duplicate"])
        self.assertEqual(self.store.verify()["events"], 2)
        self.assertEqual(self.store.read(after=1)["next_cursor"], 2)

    def test_file_conflicts_case_and_escape(self):
        self.store.claim("S-C0", ["apps/web"], "test")
        for path in ["apps", "apps/web/file.ts", "APPS/WEB"]:
            with self.assertRaises(ValueError):
                self.store.claim("S-A0", [path], "conflict")
        self.store.claim("S-A0", ["apps/worker"], "independent")
        with self.assertRaises(ValueError):
            self.store.release("S-A0", ["apps/web"])
        self.store.release("S-C0", ["apps/web"])
        self.store.claim("S-G0", ["apps/web/file.ts"], "handoff")
        (self.root / "outside").symlink_to(self.root.parent, target_is_directory=True)
        for path in ["../escape", "/etc/passwd", ".", ".git/config", "runtime/file", "outside/x"]:
            with self.assertRaises(ValueError):
                self.store.claim("S-M0", [path], "invalid")

    def test_atomic_claims_and_stale_reservations(self):
        self.store.claim("S-C0", ["a"], "test")
        with self.store.connect(True) as db:
            db.execute("UPDATE claims SET expires_at=0")
        with self.assertRaises(ValueError):
            self.store.claim("S-A0", ["b", "a"], "cannot partially reserve")
        self.assertEqual([c["path"] for c in self.store.status("S-A0")["claims"]], ["a"])

    def test_append_only_and_credential_rejection(self):
        self.store.publish("S-C0", "all", "safe", "path: studio/rhizome/README.md", "a")
        with self.assertRaises(sqlite3.IntegrityError):
            with self.store.connect(True) as db:
                db.execute("DELETE FROM events")
        for body in ["Bearer " + "x" * 30, "sk-proj-" + "x" * 30, "x" * 12001, "bad\x00body"]:
            with self.assertRaises(ValueError):
                self.store.publish("S-C0", "all", "reject", body, "b")
        self.assertTrue(self.store.verify()["ok"])

    def test_concurrent_processes_preserve_chain(self):
        with ProcessPoolExecutor(max_workers=4) as pool:
            list(pool.map(concurrent_writer, [str(self.root)] * 4, list(SEATS)))
        self.assertEqual(self.store.verify()["events"], 60)
        self.assertTrue(self.store.verify()["ok"])


class MCPTests(unittest.IsolatedAsyncioTestCase):
    async def test_all_directed_peer_routes_over_real_stdio(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
        from mcp.types import Implementation
        with tempfile.TemporaryDirectory() as temporary:
            async with AsyncExitStack() as stack:
                clients = {}
                for seat in SEATS:
                    params = StdioServerParameters(command=sys.executable, args=[str(Path(__file__).with_name("server.py")), "--root", temporary, "--seat", seat])
                    read, write = await stack.enter_async_context(stdio_client(params))
                    client = await stack.enter_async_context(ClientSession(read, write, client_info=Implementation(name="rhizome-transport-test", version="1")))
                    initialized = await client.initialize()
                    self.assertEqual(initialized.server_info.name, "studio-rhizome")
                    listed = await client.list_tools()
                    self.assertEqual(len(listed.tools), 7)
                    clients[seat] = client

                async def call(seat, tool, args=None):
                    result = await clients[seat].call_tool(tool, args or {})
                    self.assertFalse(result.is_error, str(result.content))
                    return json.loads(result.content[0].text)

                for sender in SEATS:
                    status = await call(sender, "rhizome_status")
                    self.assertEqual(status["caller"], sender)
                    self.assertEqual(Path(status["root"]), Path(temporary).resolve())
                    for recipient in SEATS:
                        if recipient == sender:
                            continue
                        sent = await call(sender, "rhizome_publish", {"recipient": recipient, "subject": "transport test", "body": f"{sender} to {recipient}", "request_key": f"{sender}-{recipient}"})
                        received = await call(recipient, "rhizome_read", {"after": sent["id"] - 1, "limit": 1})
                        self.assertEqual(received["events"][0]["sha256"], sent["sha256"])
                        await call(recipient, "rhizome_ack", {"event_id": sent["id"]})
                verified = await call("S-C0", "rhizome_verify")
                self.assertTrue(verified["ok"])
                self.assertEqual(verified["events"], 24)
                await call("S-C0", "rhizome_claim", {"paths": ["one/file"], "purpose": "mcp conflict"})
                denied = await clients["S-A0"].call_tool("rhizome_claim", {"paths": ["one"], "purpose": "overlap"})
                self.assertTrue(denied.is_error)
                await call("S-C0", "rhizome_release", {"paths": ["one/file"]})
                await call("S-A0", "rhizome_claim", {"paths": ["one"], "purpose": "released"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
