"""SQLite work-order graph + CAS. One kernel process. BEGIN IMMEDIATE."""
from __future__ import annotations

import json
import os
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = Path(os.environ.get("WF_STATE", str(HOME / "state" / "wf")))
DB_PATH = Path(os.environ.get("WF_DB", str(STATE / "graph.sqlite")))
LOCK_PATH = STATE / "wf.lock"

SCHEMA = """
CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  sector TEXT,
  title TEXT,
  state TEXT NOT NULL,
  cp INTEGER NOT NULL DEFAULT 0,
  worktree TEXT,
  lane INTEGER,
  preds TEXT NOT NULL DEFAULT '[]',
  succs TEXT NOT NULL DEFAULT '[]',
  claim_owner TEXT,
  claim_token TEXT,
  claim_at TEXT,
  claim_exp TEXT,
  row_version INTEGER NOT NULL DEFAULT 0,
  evidence TEXT NOT NULL DEFAULT '[]',
  session_id TEXT,
  forwarder TEXT NOT NULL DEFAULT 'default',
  gate TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS receipts (
  msg_id TEXT PRIMARY KEY,
  wo_id TEXT NOT NULL,
  state TEXT NOT NULL,
  path TEXT,
  session_id TEXT,
  at TEXT
);
CREATE TABLE IF NOT EXISTS cp (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  wo_id TEXT
);
"""

OWNER = "wf-kernel"
TTL_SEC = 15 * 60


def _now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime | None = None) -> str:
    return (dt or _now()).strftime("%Y-%m-%dT%H:%M:%SZ")


def connect(path: Path | None = None) -> sqlite3.Connection:
    STATE.mkdir(parents=True, exist_ok=True)
    db = path or DB_PATH
    conn = sqlite3.connect(str(db), timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    conn.execute("INSERT OR IGNORE INTO cp (id, wo_id) VALUES (1, NULL)")
    conn.commit()
    return conn


def row_to_wo(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    for k in ("preds", "succs", "evidence"):
        raw = d.get(k) or "[]"
        d[k] = json.loads(raw) if isinstance(raw, str) else (raw or [])
    d["cp"] = bool(d.get("cp"))
    d["claim"] = None
    if d.get("claim_owner"):
        d["claim"] = {
            "owner": d["claim_owner"],
            "token": d["claim_token"],
            "at": d["claim_at"],
            "exp": d["claim_exp"],
        }
    return d


def get_wo(conn: sqlite3.Connection, wo_id: str) -> dict[str, Any] | None:
    return row_to_wo(conn.execute("SELECT * FROM work_orders WHERE id=?", (wo_id,)).fetchone())


def put_wo(conn: sqlite3.Connection, wo: dict[str, Any]) -> None:
    now = iso()
    conn.execute(
        """
        INSERT INTO work_orders (
          id, sector, title, state, cp, worktree, lane, preds, succs,
          claim_owner, claim_token, claim_at, claim_exp, row_version,
          evidence, session_id, forwarder, gate, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
          sector=excluded.sector, title=excluded.title, state=excluded.state,
          cp=excluded.cp, worktree=excluded.worktree, lane=excluded.lane,
          preds=excluded.preds, succs=excluded.succs, evidence=excluded.evidence,
          session_id=excluded.session_id, forwarder=excluded.forwarder,
          gate=excluded.gate, updated_at=excluded.updated_at
        """,
        (
            wo["id"],
            wo.get("sector"),
            wo.get("title"),
            wo["state"],
            1 if wo.get("cp") else 0,
            wo.get("worktree"),
            wo.get("lane"),
            json.dumps(wo.get("preds") or []),
            json.dumps(wo.get("succs") or []),
            (wo.get("claim") or {}).get("owner"),
            (wo.get("claim") or {}).get("token"),
            (wo.get("claim") or {}).get("at"),
            (wo.get("claim") or {}).get("exp"),
            int(wo.get("row_version") or 0),
            json.dumps(wo.get("evidence") or []),
            wo.get("session_id"),
            wo.get("forwarder") or "default",
            wo.get("gate"),
            wo.get("created_at") or now,
            now,
        ),
    )


def get_cp(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("SELECT wo_id FROM cp WHERE id=1").fetchone()
    return row["wo_id"] if row else None


def set_cp(conn: sqlite3.Connection, wo_id: str | None) -> None:
    conn.execute("UPDATE cp SET wo_id=? WHERE id=1", (wo_id,))


def put_receipt(conn: sqlite3.Connection, rec: dict[str, Any]) -> None:
    conn.execute(
        """
        INSERT OR REPLACE INTO receipts (msg_id, wo_id, state, path, session_id, at)
        VALUES (?,?,?,?,?,?)
        """,
        (
            rec["msg_id"],
            rec["wo_id"],
            rec["state"],
            rec.get("path"),
            rec.get("session_id"),
            rec.get("at") or iso(),
        ),
    )


def latest_receipt(conn: sqlite3.Connection, wo_id: str) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT * FROM receipts WHERE wo_id=? ORDER BY at DESC LIMIT 1", (wo_id,)
    ).fetchone()
    return dict(row) if row else None


def cas_claim(
    conn: sqlite3.Connection,
    wo_id: str,
    *,
    seen_version: int,
    owner: str = OWNER,
    token: str | None = None,
    ttl: int = TTL_SEC,
) -> tuple[str, dict[str, Any] | None]:
    """CAS claim. Zero rows → re-read and classify. Do not guess."""
    minted = token is None
    token = token or uuid.uuid4().hex
    now = _now()
    now_s = iso(now)
    exp_s = iso(now + timedelta(seconds=ttl))
    busy_tries = 0
    while True:
        try:
            conn.execute("BEGIN IMMEDIATE")
            existing = get_wo(conn, wo_id)
            if existing is None:
                conn.rollback()
                return "cas_missing", None
            claim = existing.get("claim") or {}
            if claim.get("owner") == owner and claim.get("token"):
                exp = claim.get("exp") or ""
                if exp and exp > now_s:
                    if minted or token == claim["token"]:
                        conn.rollback()
                        return "cas_same_attempt", existing
                    conn.rollback()
                    return "cas_self_stale", existing
            cur = conn.execute(
                """
                UPDATE work_orders
                SET state='claimed',
                    claim_owner=:owner,
                    claim_at=:now,
                    claim_exp=:exp,
                    claim_token=:token,
                    row_version=row_version+1,
                    updated_at=:now
                WHERE id=:wo_id
                  AND row_version=:seen
                  AND (
                        claim_owner IS NULL
                     OR (claim_owner=:owner AND claim_token=:token)
                  )
                  AND state IN ('parked','ready','claimed')
                """,
                {
                    "owner": owner,
                    "now": now_s,
                    "exp": exp_s,
                    "token": token,
                    "wo_id": wo_id,
                    "seen": seen_version,
                },
            )
            if cur.rowcount == 1:
                conn.commit()
                wo = get_wo(conn, wo_id)
                return "cas_won", wo
            conn.rollback()
            return _classify_miss(conn, wo_id, owner, token, now_s)
        except sqlite3.OperationalError as exc:
            if "locked" in str(exc).lower() or "busy" in str(exc).lower():
                busy_tries += 1
                if busy_tries > 5:
                    return "cas_io", get_wo(conn, wo_id)
                time.sleep(0.05 * (2 ** (busy_tries - 1)))
                continue
            raise


def _classify_miss(
    conn: sqlite3.Connection, wo_id: str, owner: str, token: str, now_s: str
) -> tuple[str, dict[str, Any] | None]:
    wo = get_wo(conn, wo_id)
    if wo is None:
        return "cas_missing", None
    st = wo["state"]
    if st in {"running", "done", "failed", "gated", "stale"}:
        return "cas_state", wo
    claim = wo.get("claim") or {}
    if claim.get("owner") == owner and claim.get("token") == token:
        return "cas_same_attempt", wo
    if claim.get("owner") == owner and claim.get("token") and claim.get("token") != token:
        exp = claim.get("exp") or ""
        if exp and exp > now_s:
            return "cas_self_stale", wo
    exp = claim.get("exp") or ""
    if claim.get("owner") and claim.get("owner") != owner and exp and exp > now_s:
        return "cas_held", wo
    if exp and exp <= now_s:
        return "cas_expired", wo
    return "cas_version", wo


def steal(
    conn: sqlite3.Connection,
    wo_id: str,
    *,
    owner: str = OWNER,
    token: str | None = None,
    ttl: int = TTL_SEC,
    lock: dict[str, Any] | None = None,
) -> tuple[str, dict[str, Any] | None]:
    """Steal once, new token. LOCK must be missing/expired/ours. Live foreign LOCK = cas_split."""
    from lockfile import classify_lock

    verdict = classify_lock(lock, owner=owner, token=token)
    if verdict == "split":
        return "cas_split", get_wo(conn, wo_id)
    token = token or uuid.uuid4().hex
    now = _now()
    now_s = iso(now)
    exp_s = iso(now + timedelta(seconds=ttl))
    busy_tries = 0
    while True:
        try:
            conn.execute("BEGIN IMMEDIATE")
            wo = get_wo(conn, wo_id)
            if wo is None:
                conn.rollback()
                return "cas_missing", None
            claim = wo.get("claim") or {}
            exp = claim.get("exp") or ""
            if claim.get("owner") and exp and exp > now_s:
                conn.rollback()
                return "cas_held", wo
            cur = conn.execute(
                """
                UPDATE work_orders
                SET state='claimed',
                    claim_owner=:owner,
                    claim_at=:now,
                    claim_exp=:exp,
                    claim_token=:token,
                    row_version=row_version+1,
                    updated_at=:now
                WHERE id=:wo_id
                  AND (
                        claim_owner IS NULL
                     OR claim_exp <= :now
                  )
                  AND state IN ('parked','ready','claimed','stale')
                """,
                {
                    "owner": owner,
                    "now": now_s,
                    "exp": exp_s,
                    "token": token,
                    "wo_id": wo_id,
                },
            )
            if cur.rowcount == 1:
                conn.commit()
                return "cas_won", get_wo(conn, wo_id)
            conn.rollback()
            return _classify_miss(conn, wo_id, owner, token, now_s)
        except sqlite3.OperationalError as exc:
            if "locked" in str(exc).lower() or "busy" in str(exc).lower():
                busy_tries += 1
                if busy_tries > 5:
                    return "cas_io", get_wo(conn, wo_id)
                time.sleep(0.05 * (2 ** (busy_tries - 1)))
                continue
            raise


def release_claim(conn: sqlite3.Connection, wo_id: str, token: str) -> str:
    conn.execute("BEGIN IMMEDIATE")
    cur = conn.execute(
        """
        UPDATE work_orders
        SET claim_owner=NULL, claim_token=NULL, claim_exp=NULL, claim_at=NULL,
            state=CASE WHEN state='claimed' THEN 'ready' ELSE state END,
            row_version=row_version+1,
            updated_at=?
        WHERE id=? AND claim_token=?
        """,
        (iso(), wo_id, token),
    )
    if cur.rowcount == 0:
        conn.rollback()
        return "cas_self_stale"
    conn.commit()
    return "released"


def set_state(conn: sqlite3.Connection, wo_id: str, state: str, **fields: Any) -> None:
    sets = ["state=?", "updated_at=?"]
    args: list[Any] = [state, iso()]
    for k, v in fields.items():
        if k == "evidence":
            sets.append("evidence=?")
            args.append(json.dumps(v))
        else:
            sets.append(f"{k}=?")
            args.append(v)
    args.append(wo_id)
    conn.execute(f"UPDATE work_orders SET {', '.join(sets)} WHERE id=?", args)
    conn.commit()
