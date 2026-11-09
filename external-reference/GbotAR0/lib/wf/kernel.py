"""WRITE_FORWARD kernel — the application on the Mac.

Grok Bot is the face. Agentastic is the executor.
Ready ≠ critical path. drain never pivots onto slack work.
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from pathlib import Path
from typing import Any

from db import (
    DB_PATH,
    OWNER,
    cas_claim,
    connect,
    get_cp,
    get_wo,
    iso,
    latest_receipt,
    put_receipt,
    put_wo,
    release_claim,
    set_cp,
    set_state,
    steal,
)
from lockfile import acquire_kernel_lock, classify_lock, read_wo_lock, release_kernel_lock, write_wo_lock
from packet import atomic_write_wf, read_capsule, read_receipt, render, write_receipt
from unpark import preflight, unpark as do_unpark

DEFAULT_WORKTREE = Path(
    os.environ.get(
        "GBOTAR0_WORKTREE",
        "/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2",
    )
)


def result(
    action: str,
    *,
    code: str | None = None,
    wo: str | None = None,
    cp: str | None = None,
    session: str | None = None,
    receipt: str | None = None,
    blockers: list[str] | None = None,
    escalate: bool = False,
    ok: bool = True,
    note: str | None = None,
    incoming_cite: dict[str, Any] | None = None,
) -> dict[str, Any]:
    rec = {
        "ok": ok and not escalate and action not in {"refuse", "escalate"},
        "action": action,
        "code": code,
        "wo": wo,
        "cp": cp,
        "session": session,
        "receipt": receipt,
        "blockers": blockers or [],
        "escalate": escalate,
        "note": note,
    }
    if incoming_cite is not None:
        rec["incoming_cite"] = incoming_cite
    return rec


def _fan_wf_cite(wo: dict[str, Any], receipt: str, wt: Path) -> dict[str, Any] | None:
    """Glance pointer only. Never unpark. Never fail inject."""
    try:
        lib = Path(__file__).resolve().parents[1]
        if str(lib) not in sys.path:
            sys.path.insert(0, str(lib))
        from router.incoming import fan_wf_cite, normalize_addressee

        lane = normalize_addressee(str(wo.get("session_id") or ""))
        if not lane and wo.get("cp"):
            lane = "C0"
        if not lane:
            return None
        return fan_wf_cite(lane=lane, wo_id=str(wo.get("id") or ""), receipt=receipt, worktree=wt)
    except Exception as exc:
        return {"ok": False, "error": str(exc), "wrote": False}


def preds_done(conn, wo: dict[str, Any]) -> bool:
    for pid in wo.get("preds") or []:
        pred = get_wo(conn, pid)
        if not pred or pred["state"] != "done" or not pred.get("evidence"):
            return False
    return True


def writable(conn, wo: dict[str, Any]) -> tuple[bool, str | None]:
    if wo["state"] not in {"parked", "ready"}:
        return False, wo["state"]
    if not wo.get("worktree") or not Path(wo["worktree"]).is_dir():
        return False, "no_worktree"
    if not preds_done(conn, wo):
        return False, "not_done"
    if wo.get("gate"):
        return False, f"gate_{wo['gate']}"
    return True, None


def ingest_running(conn) -> list[str]:
    changed = []
    rows = conn.execute("SELECT id, worktree FROM work_orders WHERE state='running'").fetchall()
    for row in rows:
        wt = Path(row["worktree"] or "")
        cap = read_capsule(wt) if wt.is_dir() else None
        if not cap:
            continue
        status = cap.get("status")
        ev = cap.get("evidence") or []
        if status == "success" and ev:
            set_state(conn, row["id"], "done", evidence=ev, session_id=cap.get("session_id"))
            # Same spine rule as unpark: close → set_cp(wo) always. Repairs lagged CP
            # (live: capsule already success+evidence while sqlite CP still predecessor).
            set_cp(conn, row["id"])
            conn.commit()
            changed.append(row["id"])
        elif status == "fail":
            set_state(conn, row["id"], "failed", evidence=ev)
            set_cp(conn, row["id"])
            conn.commit()
            changed.append(row["id"])
    return changed


def chase_stale(conn) -> None:
    """running --ttl exceeded--> stale. Expired claims are steal territory, not stale."""
    now = iso()
    conn.execute(
        """
        UPDATE work_orders
        SET state='stale', updated_at=?
        WHERE state='running' AND claim_exp IS NOT NULL AND claim_exp<=?
        """,
        (now, now),
    )
    conn.commit()


def inject(wo_id: str, *, do_unpark_live: bool = True, conn=None) -> dict[str, Any]:
    own = conn is None
    conn = conn or connect()
    try:
        wo = get_wo(conn, wo_id)
        if wo is None:
            return result("escalate", code="cas_missing", wo=wo_id, escalate=True, ok=False)
        if wo.get("gate"):
            return result("noop_gated", code=f"gate_{wo['gate']}", wo=wo_id, cp=get_cp(conn))
        ok_w, why = writable(conn, wo)
        if not ok_w and wo["state"] not in {"claimed"}:
            return result("refuse", code=why, wo=wo_id, ok=False)

        wt_path = Path(wo["worktree"]) if wo.get("worktree") else None
        existing_lock = read_wo_lock(wt_path / ".wf") if wt_path and (wt_path / ".wf").is_dir() else None
        code, claimed = cas_claim(conn, wo_id, seen_version=int(wo.get("row_version") or 0))
        if code == "cas_expired":
            code, claimed = steal(conn, wo_id, lock=existing_lock)
        if code == "cas_same_attempt":
            return _resume(conn, claimed, do_unpark_live=do_unpark_live)
        if code != "cas_won":
            esc = code in {"cas_split", "cas_missing", "cas_io"}
            return result(
                "escalate" if esc else "refuse",
                code=code,
                wo=wo_id,
                escalate=esc,
                ok=False,
            )
        assert claimed is not None
        token = claimed["claim"]["token"]
        wt = Path(claimed["worktree"])
        lock = read_wo_lock(wt / ".wf") if (wt / ".wf").is_dir() else None
        lock_verdict = classify_lock(lock, owner=OWNER, token=token)
        if lock_verdict == "split":
            release_claim(conn, wo_id, token)
            return result("escalate", code="cas_split", wo=wo_id, escalate=True, ok=False)
        if lock_verdict == "self_stale":
            return result("refuse", code="cas_self_stale", wo=wo_id, ok=False)

        preds = [get_wo(conn, p) for p in (claimed.get("preds") or [])]
        pred_caps = []
        for p in preds:
            if p and p.get("worktree"):
                cap = read_capsule(Path(p["worktree"]))
                if cap:
                    pred_caps.append(cap)
        try:
            body = render(claimed, pred_caps)
        except ValueError:
            release_claim(conn, wo_id, token)
            return result("escalate", code="incomplete_template", wo=wo_id, escalate=True, ok=False)

        wf = atomic_write_wf(wt, wo=claimed, body=body, pred=pred_caps[0] if pred_caps else None)
        try:
            write_wo_lock(
                wf,
                owner=OWNER,
                token=token,
                exp=claimed["claim"]["exp"],
                wo_id=wo_id,
            )
        except OSError:
            release_claim(conn, wo_id, token)
            return result("escalate", code="cas_io", wo=wo_id, escalate=True, ok=False)

        msg_id = f"WF.{wo_id}.{uuid.uuid4().hex[:8]}"
        put_receipt(conn, {"msg_id": msg_id, "wo_id": wo_id, "state": "stored", "path": str(wf)})
        conn.commit()
        cite = _fan_wf_cite(claimed, "stored", wt)

        if not do_unpark_live:
            return result(
                "stored",
                wo=wo_id,
                cp=get_cp(conn),
                receipt="stored",
                note="packet on disk; not a live CLI prompt — WF stored ≠ injected",
                incoming_cite=cite,
            )

        pf = preflight(wt, session_id=claimed.get("session_id"))
        if pf:
            if pf.startswith("gate_"):
                set_state(conn, wo_id, "gated", gate=pf.split("_", 1)[1])
                return result("noop_gated", code=pf, wo=wo_id)
            return result("retry_unpark", code=pf, wo=wo_id, receipt="queued")

        status, session = do_unpark(wt, session_id=claimed.get("session_id"))
        if status != "delivered":
            write_receipt(wt, "queued")
            put_receipt(conn, {"msg_id": msg_id + ".q", "wo_id": wo_id, "state": "queued", "path": str(wf)})
            conn.commit()
            return result("retry_unpark", code="retry_unpark", wo=wo_id, receipt="queued", note=session)

        # Owner contract: unpark success → running → RECEIPT=delivered → set_cp(wo)
        set_state(conn, wo_id, "running", session_id=session)
        write_receipt(wt, "delivered")
        set_cp(conn, wo_id)
        put_receipt(
            conn,
            {
                "msg_id": msg_id + ".d",
                "wo_id": wo_id,
                "state": "delivered",
                "path": str(wf),
                "session_id": session,
            },
        )
        conn.commit()
        return result(
            "injected",
            wo=wo_id,
            cp=get_cp(conn),
            session=session,
            receipt="delivered",
            note="WF unpark delivered ≠ CLI prompt — INJECTED ≠ DONE",
            incoming_cite=cite,
        )
    finally:
        if own:
            conn.close()


def _resume(conn, wo: dict[str, Any], *, do_unpark_live: bool) -> dict[str, Any]:
    wt = Path(wo["worktree"] or "")
    rec_file = read_receipt(wt) if wt.is_dir() else None
    rec = latest_receipt(conn, wo["id"])
    state = rec_file or (rec or {}).get("state")
    if state == "delivered":
        # Repair: delivered file can precede set_cp; always align spine.
        if wo.get("state") != "running":
            set_state(conn, wo["id"], "running", session_id=wo.get("session_id"))
        if get_cp(conn) != wo["id"]:
            set_cp(conn, wo["id"])
            conn.commit()
        return result("noop_running", wo=wo["id"], receipt="delivered", cp=get_cp(conn))
    if state in {"stored", "queued"} and (wt / ".wf" / "WORK_ORDER.md").is_file():
        if not do_unpark_live:
            return result(
                "stored",
                wo=wo["id"],
                receipt=state,
                note="resume: packet on disk; not a live CLI prompt — WF stored ≠ injected",
            )
        pf = preflight(wt, session_id=wo.get("session_id"))
        if pf:
            return result("retry_unpark", code=pf, wo=wo["id"], receipt=state)
        status, session = do_unpark(wt, session_id=wo.get("session_id"))
        if status != "delivered":
            return result("retry_unpark", wo=wo["id"], receipt="queued")
        # Owner contract: running → RECEIPT=delivered → set_cp(wo)
        set_state(conn, wo["id"], "running", session_id=session)
        write_receipt(wt, "delivered")
        set_cp(conn, wo["id"])
        put_receipt(
            conn,
            {
                "msg_id": f"WF.{wo['id']}.{uuid.uuid4().hex[:8]}.d",
                "wo_id": wo["id"],
                "state": "delivered",
                "path": str(wt / ".wf"),
                "session_id": session,
            },
        )
        conn.commit()
        return result("injected", wo=wo["id"], session=session, receipt="delivered", cp=get_cp(conn))
    return result("escalate", code="cas_split", wo=wo["id"], escalate=True, ok=False)


def write_forward(done_id: str, *, do_unpark_live: bool = True, conn=None) -> dict[str, Any]:
    own = conn is None
    conn = conn or connect()
    try:
        done = get_wo(conn, done_id)
        if not done or done["state"] != "done":
            return result("refuse", code="not_done", wo=done_id, ok=False)
        if not done.get("evidence"):
            return result("refuse", code="no_evidence", wo=done_id, ok=False)
        children = [get_wo(conn, s) for s in (done.get("succs") or [])]
        children = [c for c in children if c]
        cp_kids = [c for c in children if c.get("cp")]
        if len(cp_kids) > 1:
            return result("escalate", code="cp_fork", wo=done_id, escalate=True, ok=False)
        nxt = cp_kids[0] if cp_kids else None
        if nxt is None:
            # walk marked spine
            marked = conn.execute(
                "SELECT id FROM work_orders WHERE cp=1 AND state IN ('parked','ready') ORDER BY id"
            ).fetchall()
            if not marked:
                # Done CP, empty succs, no parked|ready child: spine ended.
                # Silence — steer must reach lane-pulse. Owner marks the next WO.
                return result(
                    "cp_idle",
                    code="cp_idle",
                    wo=done_id,
                    cp=done_id,
                    note="spine ended · Owner mark next",
                )
            nxt = get_wo(conn, marked[0]["id"])
        assert nxt is not None
        ok_w, why = writable(conn, nxt)
        if not ok_w:
            if why and why.startswith("gate_"):
                return result("noop_gated", code=why, wo=nxt["id"])
            # Owner stale-retry / stored packet: claimed + .wf stored|queued → resume unpark
            # (not a second inject). drain --unpark must wake the same packet.
            if nxt.get("state") == "claimed" and do_unpark_live:
                return _resume(conn, nxt, do_unpark_live=True)
            return result("blocked", code=why, wo=nxt["id"], blockers=[why or "blocked"])
        return inject(nxt["id"], do_unpark_live=do_unpark_live, conn=conn)
    finally:
        if own:
            conn.close()


def _write_release_receipt(payload: dict[str, Any]) -> Path:
    from db import STATE

    STATE.mkdir(parents=True, exist_ok=True)
    dest = STATE / "RELEASE_EXPIRED.json"
    dest.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    if not os.environ.get("WF_DB"):
        receipts = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2])) / "receipts"
        receipts.mkdir(parents=True, exist_ok=True)
        stamp = iso().replace(":", "").replace("-", "")
        (receipts / f"WF_RELEASE_EXPIRED.{stamp}.v1.json").write_text(dest.read_text(encoding="utf-8"), encoding="utf-8")
    return dest


def release_expired_claims(conn=None) -> dict[str, Any]:
    """wf-kernel claimed + claim_exp past + LOCK missing/expired → ready.

    Foreign live LOCK → cas_split. Does not steal. Does not drain.
    """
    own = conn is None
    conn = conn or connect()
    released: list[str] = []
    skipped: list[dict[str, Any]] = []
    split: list[str] = []
    now = iso()
    try:
        rows = conn.execute(
            """
            SELECT id, worktree, claim_owner, claim_token, claim_exp
            FROM work_orders
            WHERE state='claimed'
              AND claim_owner=?
              AND claim_exp IS NOT NULL
              AND claim_exp<=?
            """,
            (OWNER, now),
        ).fetchall()
        for row in rows:
            wo_id = row["id"]
            wt = Path(row["worktree"] or "")
            lock = read_wo_lock(wt / ".wf") if wt.is_dir() and (wt / ".wf").is_dir() else None
            verdict = classify_lock(lock, owner=OWNER, token=row["claim_token"])
            if verdict == "split":
                split.append(wo_id)
                skipped.append({"wo": wo_id, "reason": "cas_split", "lock_owner": (lock or {}).get("owner")})
                continue
            token = row["claim_token"]
            if not token:
                skipped.append({"wo": wo_id, "reason": "no_token"})
                continue
            code = release_claim(conn, wo_id, token)
            if code == "released":
                released.append(wo_id)
            else:
                skipped.append({"wo": wo_id, "reason": code})
        rec = {
            "schema": "gbotar0.wf.release_expired/1.0",
            "at": now,
            "owner": OWNER,
            "released": released,
            "skipped": skipped,
            "split": split,
            "note": "expired wf-kernel claim → ready. not a decide. one drain after.",
        }
        path = _write_release_receipt(rec)
        rec["path"] = str(path)
        rec["ok"] = not split
        rec["escalate"] = bool(split)
        rec["code"] = "cas_split" if split else ("released" if released else "noop")
        return rec
    finally:
        if own:
            conn.close()



def retry_stale(wo_id: str, conn=None) -> dict[str, Any]:
    """Owner stale retry: stale → claimed via steal. No raw SQL. No second tab.

    Packet: `<wo> stale. Owner retry or kill.` Uses existing steal() which already
    admits state IN (parked, ready, claimed, stale). Does not unpark. Does not invent evidence.
    """
    own = conn is None
    conn = conn or connect()
    try:
        wo = get_wo(conn, wo_id)
        if wo is None:
            return result("escalate", code="cas_missing", wo=wo_id, escalate=True, ok=False)
        st = wo["state"]
        if st != "stale":
            return result("refuse", code="cas_state", wo=wo_id, ok=False, note=f"retry_stale only from stale (have {st})")
        wt = Path(wo["worktree"]) if wo.get("worktree") else None
        lock = read_wo_lock(wt / ".wf") if wt and wt.is_dir() and (wt / ".wf").is_dir() else None
        code, claimed = steal(conn, wo_id, lock=lock)
        if code == "cas_split":
            return result(
                "escalate",
                code="cas_split",
                wo=wo_id,
                escalate=True,
                ok=False,
                note="foreign live LOCK — do not steal",
            )
        if code != "cas_won" or not claimed:
            return result("refuse", code=code, wo=wo_id, ok=False)
        return result(
            "claimed",
            code="stale_retry",
            wo=wo_id,
            cp=get_cp(conn),
            receipt="claimed",
            note="stale → claimed via steal. Next: wf inject <wo> [--unpark]. Capsule needs success+evidence.",
        )
    finally:
        if own:
            conn.close()


def drain(*, do_unpark_live: bool = True, release_expired: bool = False) -> dict[str, Any]:
    if not acquire_kernel_lock():
        return result("refuse", code="kernel_busy", ok=False)
    conn = connect()
    try:
        released = None
        if release_expired:
            released = release_expired_claims(conn)
            if released.get("split"):
                return result(
                    "escalate",
                    code="cas_split",
                    wo=(released.get("split") or [None])[0],
                    cp=get_cp(conn),
                    escalate=True,
                    ok=False,
                    note="foreign live LOCK — do not steal",
                )
        chase_stale(conn)
        ingest_running(conn)
        cp_id = get_cp(conn)
        if not cp_id:
            out = result("cp_idle", code="cp_idle", escalate=True, note="no CP row")
            if released:
                out["released_expired"] = released
            return out
        wo = get_wo(conn, cp_id)
        if wo is None:
            return result("escalate", code="cas_missing", wo=cp_id, escalate=True, ok=False)
        st = wo["state"]
        if st == "running":
            out = result("noop_running", wo=cp_id, cp=cp_id)
        elif st == "gated":
            out = result("noop_gated", wo=cp_id, cp=cp_id)
        elif st == "failed":
            out = result("escalate", code="failed", wo=cp_id, escalate=True, ok=False)
        elif st == "stale":
            out = result("escalate", code="stale", wo=cp_id, escalate=True, ok=False)
        elif st == "done":
            out = write_forward(cp_id, do_unpark_live=do_unpark_live, conn=conn)
        else:
            ok_w, why = writable(conn, wo)
            if ok_w:
                out = inject(cp_id, do_unpark_live=do_unpark_live, conn=conn)
            else:
                out = result("noop_blocked", code=why, wo=cp_id, cp=cp_id, blockers=[why or "blocked"])
        if released:
            out["released_expired"] = released
        return out
    finally:
        conn.close()
        release_kernel_lock()


def approve(wo_id: str) -> dict[str, Any]:
    conn = connect()
    try:
        wo = get_wo(conn, wo_id)
        if wo is None:
            return result("escalate", code="cas_missing", wo=wo_id, escalate=True, ok=False)
        if wo["state"] != "gated":
            return result("refuse", code="cas_state", wo=wo_id, ok=False)
        set_state(conn, wo_id, "ready", gate=None)
        return result("injected", code="approved", wo=wo_id, note="gated → ready; drain to write")
    finally:
        conn.close()


def status() -> dict[str, Any]:
    conn = connect()
    try:
        cp_id = get_cp(conn)
        wo = get_wo(conn, cp_id) if cp_id else None
        counts: dict[str, int] = {}
        for row in conn.execute("SELECT state, COUNT(*) n FROM work_orders GROUP BY state"):
            counts[row["state"]] = row["n"]
        ready = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM work_orders WHERE state IN ('parked','ready') ORDER BY id"
            )
        ]
        return {
            "ok": True,
            "cp": cp_id,
            "cp_row": wo,
            "counts": counts,
            "ready": ready,
            "db": str(DB_PATH),
        }
    finally:
        conn.close()


def seed_pickup(worktree: Path | None = None) -> dict[str, Any]:
    """Step 1–4 of the build order: pickup + one CP edge."""
    wt = str(worktree or DEFAULT_WORKTREE)
    conn = connect()
    try:
        pickup = {
            "id": "WO-PICKUP",
            "sector": "S25",
            "title": "Pickup contract — Agentastic takes work from .wf/WORK_ORDER.md",
            "state": "done",
            "cp": True,
            "worktree": wt,
            "lane": 1,
            "preds": [],
            "succs": ["WO-NEXT"],
            "evidence": [{"type": "contract", "ref": "WRITE_FORWARD.KERNEL pickup"}],
            "acceptance": "Packet on disk. Capsule success + evidence advances WO-NEXT.",
        }
        nxt = {
            "id": "WO-NEXT",
            "sector": "S25",
            "title": "First WRITE_FORWARD hop — execute .wf/WORK_ORDER.md",
            "state": "ready",
            "cp": True,
            "worktree": wt,
            "lane": 1,
            "preds": ["WO-PICKUP"],
            "succs": [],
            "evidence": [],
            "acceptance": "Write .wf/capsule.json status=success with evidence. Do not invent GREEN.",
        }
        put_wo(conn, pickup)
        put_wo(conn, nxt)
        set_cp(conn, "WO-PICKUP")
        conn.commit()
        return {"ok": True, "cp": "WO-PICKUP", "seeded": ["WO-PICKUP", "WO-NEXT"], "worktree": wt}
    finally:
        conn.close()
