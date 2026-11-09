"""Local transactional supervisor metadata; never a workflow or AEN authority."""
import hashlib
import json
import math
import socket
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

from tower.storage import full_sha, identifier

DOMAINS = {"blueprint-gate1", "capp0-courier", "box-mirror"}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


class Store:
    def __init__(self, root, *, host=None, role="mini", clock=time.time):
        self.root = Path(root).absolute()
        if self.root != self.root.resolve() or role not in {"mini", "box"}:
            raise ValueError("LOCAL_REAL_STATE_ROOT_REQUIRED")
        self.host = host or socket.gethostname()
        self.role, self.clock = role, clock
        self.root.mkdir(parents=True, exist_ok=True)
        db = self.root / "supervisor.sqlite3"
        if db.is_symlink():
            raise ValueError("STATE_SYMLINK_DENIED")
        self.db = sqlite3.connect(str(db), isolation_level=None, timeout=3)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.execute("PRAGMA journal_mode=DELETE")
        self.db.executescript("""
          CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS leases (domain TEXT PRIMARY KEY, owner TEXT NOT NULL,
            token TEXT NOT NULL, epoch INTEGER NOT NULL, expires REAL NOT NULL);
          CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, domain TEXT NOT NULL,
            payload TEXT NOT NULL, created REAL NOT NULL);
          CREATE TABLE IF NOT EXISTS outbox (event_id TEXT NOT NULL, recipient TEXT NOT NULL,
            acknowledged REAL, receipt_sha TEXT, PRIMARY KEY(event_id,recipient));
        """)
        binding = canonical({"root": str(self.root), "host": self.host, "role": role})
        try:
            with self.transaction():
                previous = self.db.execute("SELECT value FROM meta WHERE key='binding'").fetchone()
                if previous and previous[0] != binding:
                    raise ValueError("HOST_ROLE_BINDING_MISMATCH")
                self.db.execute("INSERT OR IGNORE INTO meta VALUES ('binding',?)", (binding,))
        except BaseException:
            self.db.close()
            raise

    def close(self):
        self.db.close()

    @contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            if self.db.in_transaction:
                self.db.execute("ROLLBACK")
            raise

    def acquire(self, domain, owner, *, ttl=30):
        if domain not in DOMAINS or not finite(ttl) or not 1 <= ttl <= 300:
            raise ValueError("LEASE_SCOPE_OR_TTL_INVALID")
        identifier(owner)
        if self.role == "box" and domain != "box-mirror":
            raise ValueError("BOX_PARTITION_OBSERVE_ONLY_NO_MINI_LEASE")
        with self.transaction():
            now = self.clock()
            old = self.db.execute("SELECT * FROM leases WHERE domain=?", (domain,)).fetchone()
            if old and old["expires"] > now:
                raise ValueError("COORDINATOR_LEASE_BUSY")
            token = uuid.uuid4().hex
            epoch = old["epoch"] + 1 if old else 1
            self.db.execute("INSERT OR REPLACE INTO leases VALUES (?,?,?,?,?)",
                            (domain, owner, token, epoch, now + ttl))
            return {"domain": domain, "owner": owner, "token": token,
                    "epoch": epoch, "expires": now + ttl, "host": self.host,
                    "scope": "SUPERVISOR_METADATA_ONLY"}

    def check(self, lease):
        row = self.db.execute("SELECT * FROM leases WHERE domain=?", (lease.get("domain"),)).fetchone()
        if (not row or any(row[k] != lease.get(k) for k in ("token", "owner", "epoch"))
                or lease.get("host") != self.host or row["expires"] <= self.clock()):
            raise ValueError("LEASE_STALE_OR_WRONG_SCOPE")

    def release(self, lease):
        with self.transaction():
            self.check(lease)
            self.db.execute("UPDATE leases SET expires=? WHERE domain=?", (self.clock(), lease["domain"]))

    def enqueue(self, lease, event, *, recipient="Face"):
        identifier(recipient)
        identifier(event.get("chaseId"))
        if not full_sha(event.get("eventDigest")) or event.get("schema") != "gbotar0.lean.poll/2.0":
            raise ValueError("BOUND_LEAN_EVENT_REQUIRED")
        # Preserve only bounded observation fields, never source text or commands.
        payload = {k: event.get(k) for k in ("chaseId", "eventDigest", "status", "receipt", "evidenceClass")}
        encoded = canonical(payload)
        if len(encoded) > 16384:
            raise ValueError("EVENT_SIZE_LIMIT")
        event_id = digest({"domain": lease["domain"], "chaseId": event["chaseId"], "eventDigest": event["eventDigest"]})
        with self.transaction():
            self.check(lease)
            inserted = self.db.execute("INSERT OR IGNORE INTO events VALUES (?,?,?,?)",
                                       (event_id, lease["domain"], encoded, self.clock())).rowcount
            self.db.execute("INSERT OR IGNORE INTO outbox VALUES (?,?,NULL,NULL)", (event_id, recipient))
        return {"eventId": event_id, "inserted": bool(inserted), "productPass": False}

    def pending(self, recipient="Face", *, limit=256):
        identifier(recipient)
        if type(limit) is not int or not 1 <= limit <= 256:
            raise ValueError("OUTBOX_LIMIT_INVALID")
        return [{"eventId": r["id"], "domain": r["domain"], "event": json.loads(r["payload"])}
                for r in self.db.execute("SELECT e.* FROM events e JOIN outbox o ON e.id=o.event_id "
                                         "WHERE o.recipient=? AND o.acknowledged IS NULL ORDER BY e.created,e.id LIMIT ?",
                                         (recipient, limit))]

    def acknowledge(self, lease, event_id, recipient, receipt_sha):
        if not full_sha(event_id) or not full_sha(receipt_sha):
            raise ValueError("ACK_EXACT_SHA_REQUIRED")
        identifier(recipient)
        with self.transaction():
            self.check(lease)
            row = self.db.execute("SELECT e.domain,o.receipt_sha FROM events e JOIN outbox o "
                                  "ON e.id=o.event_id WHERE e.id=? AND o.recipient=?", (event_id, recipient)).fetchone()
            if not row or row["domain"] != lease["domain"]:
                raise ValueError("ACK_SCOPE_MISMATCH")
            if row["receipt_sha"] and row["receipt_sha"] != receipt_sha:
                raise ValueError("ACK_RECEIPT_CONFLICT")
            self.db.execute("UPDATE outbox SET acknowledged=?,receipt_sha=? WHERE event_id=? AND recipient=?",
                            (self.clock(), receipt_sha, event_id, recipient))
