"""LOOK act-gate: ALLOW | HOLD | BLOCK. Does not Jump. Does not inject."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
_LIB = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
if str(_LIB) not in sys.path:
    sys.path.insert(0, str(_LIB))

from engine import HOME  # noqa: E402

LOOK_INTENTS = {
    "look",
    "land",
    "pin",
    "can",
    "open-body",
    "ingest-lane-report",
    "watch-card",
    "receipt-join",
    "classify",
    "wave-track",
    "cursor",
    "front-run",
}
_LANE_TOKEN = re.compile(r"^(?:m-)?([acg]\d)$", re.I)
CITE_HASH_NOT_OPEN_BODY_INTENTS = {
    "bind-hunt",
    "search",
    "paste-64hex",
    "paste_64hex",
    "<paste_64hex>",
    "export-rase",
    "neo4j-export",
    "gragctl-run",
    "gragctl_run",
}
ACT_INTENTS = {
    "receipt-reconcile-notice",
    "inject",
    "lane-send",
    "tty-inject",
    "write-inject",
    "unpark",
    "wf-inject",
    "wf-drain",
    "triad-fire",
    "mcp-pane-reload",
    "attest",
    "stamp",
    "path1",
    "remint",
    "stamp-binding",
    "hold-lift",
}
INJECT_CLASS = {"inject", "lane-send", "tty-inject"}
WF_CLASS = {"unpark", "wf-inject", "wf-drain"}
OWNER_HOP = {"stamp", "path1", "remint", "stamp-binding", "hold-lift"}
INJECT_LIVE = INJECT_CLASS | {"write-inject", "receipt-reconcile-notice"}
MIRROR_FLAP = {"CU_FLAPPING", "MACHINES_OK", "COPY_FAIL"}


def _load_slim(lane: str | None = None, *, fresh: bool = False) -> dict[str, Any]:
    from surface import SUMMON_SLIM_JSON, build_summon, project_slim, write_summon  # type: ignore

    if fresh:
        # A saved display can neither authorize nor permanently block a new act.
        return project_slim(build_summon(), lane=lane)
    if SUMMON_SLIM_JSON.is_file():
        try:
            data = json.loads(SUMMON_SLIM_JSON.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("schema"):
                if lane and data.get("lane") != lane:
                    return project_slim(build_summon(), lane=lane)
                return data
        except Exception:
            pass
    card = write_summon(lane=lane)
    return project_slim(card, lane=lane)


def _write_tty_unconfirmed() -> bool:
    last = HOME / "state/router/LAST_SEND.json"
    if not last.is_file():
        return False
    try:
        data = json.loads(last.read_text(encoding="utf-8"))
    except Exception:
        return False
    if not isinstance(data, dict):
        return False
    mode = str(data.get("mode") or data.get("kind") or "").lower()
    is_write = "write" in mode or bool(data.get("write_typed") is False or data.get("write_follow"))
    if not is_write and not data.get("write_typed") is False:
        # Only block resend when a write hop already ran and was unconfirmed.
        if data.get("write_typed") is False:
            return True
        return False
    confirmed = data.get("cli_confirmed") or data.get("write_typed") or data.get("tty_typed")
    return confirmed is False


def _dirty_unrelated() -> bool:
    try:
        from engine import load_bind  # type: ignore
        from wf.unpark import dirty_unrelated  # type: ignore

        bind = load_bind()
        wt = Path(str(bind.get("worktree") or "")).expanduser()
        if not wt.is_dir():
            return False
        return bool(dirty_unrelated(wt))
    except Exception:
        return False


def _referent(path: str | None) -> dict[str, Any] | None:
    if not path:
        return None
    p = Path(path)
    if not p.is_file():
        return {"path": path, "sha256": None}
    import hashlib

    return {"path": path, "sha256": hashlib.sha256(p.read_bytes()).hexdigest()}


def list_intents() -> dict[str, Any]:
    """Closed set Face can print. Do not make Face open the source."""
    return {
        "schema": "gbotar0.may-act.intents/1.0",
        "ok": True,
        "look": sorted(LOOK_INTENTS),
        "act": sorted(ACT_INTENTS),
        "example": "gbotar0 may-act tty-inject --lane G0",
        "do": "name one token from the closed set; --lane is first-class",
    }


def parse_intent(intent: str, *, lane: str | None = None) -> tuple[str, str | None]:
    """First token is the intent. A prose tail is not a new verb."""
    parts = (intent or "").strip().split()
    if not parts:
        return "", lane
    first = parts[0].strip().lower()
    known = LOOK_INTENTS | ACT_INTENTS | CITE_HASH_NOT_OPEN_BODY_INTENTS
    if first in known:
        inferred = lane
        if inferred is None:
            for tok in parts[1:]:
                m = _LANE_TOKEN.match(tok)
                if m:
                    inferred = m.group(1).upper()
                    break
        return first, inferred
    return (intent or "").strip().lower(), lane


def _inject_liveness(slim: dict[str, Any]) -> bool:
    """Panes live + a recent inject path. Aged CopyToBox is not Mini-dead."""
    host = slim.get("host") or {}
    n = host.get("live_panes") or 0
    if isinstance(n, list):
        n = len(n)
    try:
        n = int(n or 0)
    except (TypeError, ValueError):
        n = 0
    last = (slim.get("inbox_now") or {}).get("last_send") if isinstance(slim.get("inbox_now"), dict) else {}
    last = last if isinstance(last, dict) else {}
    delivery = str(last.get("delivery") or "")
    confirmed = bool(last.get("cli_confirmed") or last.get("tty_typed") or delivery in {"OK", "RELAY_PACKET"})
    return n > 0 and confirmed


def may_act(intent: str, *, lane: str | None = None, target: str | None = None,
            reconciliation: dict[str, str] | None = None,
            continuation_join: dict[str, Any] | None = None,
            courier_binding: dict[str, Any] | None = None) -> dict[str, Any]:
    """LOOK card. One verdict. look always ALLOW."""
    raw, lane = parse_intent(intent, lane=lane)
    slim = _load_slim(lane, fresh=raw in ACT_INTENTS)
    cite = slim.get("cite") or {}
    digest = slim.get("digest") or cite.get("digest")
    continuation_scope = None
    courier_scope = None
    deferred_debt = []

    def card(verdict: str, reason: str, *, referent: dict[str, Any] | None = None, do: str | None = None) -> dict[str, Any]:
        rec = {
            "ok": True,
            "schema": "gbotar0.may-act/1.0",
            "look": True,
            "intent": raw,
            "lane": lane,
            "target": target,
            "verdict": verdict,
            "reason": reason,
            "referent": referent,
            "do": do or raw,
            "summon_digest": digest,
            "identity": raw or None,
            "provenance": "may-act",
            "lifecycle": verdict,
            "next_verb": "STOP",
            "stop_reason": None if verdict == "ALLOW" else verdict,
        }
        rec["sentence"] = f"{verdict} · {reason} · next=STOP"
        rec["evidence"] = {"schema": "gbotar0.may-act/1.0"}
        if continuation_scope is not None:
            rec['continuation_scope'] = continuation_scope
            rec['unrelated_receipt_debt_not_waived'] = deferred_debt
        if courier_scope is not None:
            rec['courier_scope'] = courier_scope
            rec['gate4_remains_unsatisfied'] = True
        return rec

    if raw in LOOK_INTENTS or raw == "look":
        return card("ALLOW", "look always ALLOW", do="look")

    if raw in CITE_HASH_NOT_OPEN_BODY_INTENTS:
        return card(
            "BLOCK",
            "CITE_HASH_NOT_OPEN_BODY — gap next/act is not the standing work order. Open fe05c673 / 82df7821 body first.",
            do="gbotar0 open-body S13B",
        )

    if raw not in ACT_INTENTS:
        listed = list_intents()
        look = " ".join(listed["look"])
        act = " ".join(listed["act"])
        rec = card(
            "HOLD",
            f"unknown intent {raw} · closed set LOOK=[{look}] ACT=[{act}]",
            do="gbotar0 may-act --list",
        )
        rec["intents"] = listed
        rec["example"] = listed["example"]
        rec["sentence"] = (
            f"HOLD · unknown intent {raw} · next=STOP · {listed['example']}"
        )
        return rec

    if raw == "receipt-reconcile-notice":
        from router.exact_ir_reconcile import notice_admitted
        if not notice_admitted(reconciliation, lane, target, home=HOME):
            return card("BLOCK", "EXACT_OWNER_PINNED_RECONCILIATION_REQUIRED")

    if continuation_join is not None:
        if raw != 'tty-inject':
            return card('BLOCK', 'CONTINUATION_SCOPE_IS_TTY_ONLY')
        try:
            from router.correction_delivery_dispatch import validate
            try:
                continuation_scope = validate(continuation_join,lane,target,home=HOME)
            except Exception:
                from router.renewed_remaining_delivery_dispatch import validate as validate_remaining
                continuation_scope = validate_remaining(continuation_join,lane,target,home=HOME)
        except Exception as exc:
            return card('BLOCK', 'CONTINUATION_JOIN_REJECTED:' + str(exc))

    if courier_binding is not None:
        if raw != 'tty-inject' or continuation_join is not None:
            return card('BLOCK', 'COURIER_SCOPE_TTY_ONLY_NO_COMBINED_EXCEPTION')
        try:
            from measure.situationship_courier_scope import validate
            courier_scope = validate(courier_binding, lane, target, home=HOME)
        except (OSError, ValueError, KeyError, TypeError, StopIteration) as exc:
            return card('BLOCK', 'COURIER_SCOPE_REJECTED:' + str(exc))

    try:
        from andon import andon_blocks  # type: ignore

        frozen = andon_blocks(raw, HOME)
        if frozen and raw not in {"triad-fire", "mcp-pane-reload", "attest"}:
            return card(
                "BLOCK",
                frozen.get("reason") or "ANDON freeze",
                do=frozen.get("do") or "do not auto MOVE",
            )
    except Exception:
        pass

    if raw in OWNER_HOP:
        return card(
            "BLOCK",
            "Owner HOLD required for stamp / path1 / remint / stamp-binding / hold-lift",
            do="do not stamp, path1, remint, or lift without Owner word",
        )

    host = slim.get("host") or {}
    pulse = host.get("pulse")
    raw_state = str(host.get("raw_state") or "")
    if pulse == "OFFLINE":
        return card(
            "BLOCK",
            f"host OFFLINE raw={raw_state}",
            referent=_referent(str(HOME / "state/minilink/FLAP.json")),
            do="restore Mini / ListMachines; do not inject",
        )
    if pulse == "FLAPPING":
        mirror = raw_state in MIRROR_FLAP and _inject_liveness(slim)
        if mirror and raw in INJECT_LIVE:
            pass
        elif mirror:
            return card(
                "HOLD",
                f"mirror-flap {raw_state} — CopyToBox aged; inject-liveness holds",
                referent=_referent(str(HOME / "state/minilink/FLAP.json")),
                do="gbotar0 update ship · CopyToBox — do not freeze Mini type",
            )
        else:
            return card(
                "BLOCK",
                f"host FLAPPING raw={raw_state}",
                referent=_referent(str(HOME / "state/minilink/FLAP.json")),
                do="restore Mini / CopyToBox; do not inject",
            )

    if raw == "write-inject" and _write_tty_unconfirmed():
        last = (slim.get("inbox_now") or {}).get("last_send") or {}
        return card(
            "BLOCK",
            "WRITE TTY unconfirmed — do not tight-resend",
            referent=_referent(last.get("path") if isinstance(last, dict) else str(HOME / "state/router/LAST_SEND.json")),
            do="do not resend write-inject",
        )

    if raw == "unpark" and _dirty_unrelated():
        return card(
            "BLOCK",
            "dirty-unrelated worktree blocks unpark",
            do="do not --unpark",
        )

    inbox = slim.get("inbox_now") or {}
    last = inbox.get("last_send") if isinstance(inbox.get("last_send"), dict) else {}
    delivery = last.get("delivery")
    if delivery in ("FAILED", "BLOCKED") and raw in INJECT_CLASS:
        return card(
            "BLOCK",
            f"LAST_SEND={delivery}",
            referent=_referent(last.get("path")),
            do="do not resend until Owner",
        )

    for a in slim.get("alerts") or []:
        if not isinstance(a, dict) or not a.get("blocks_act"):
            continue
        code = str(a.get("code") or "")
        detail = str(a.get("detail") or code)
        if code in ("WF_CP_LAG", "CAPSULE_EMPTY_EVIDENCE") and raw in WF_CLASS:
            return card("BLOCK", f"{code}: {detail}", do="repair WF spine; do not invent evidence")
        if code == "CAPSULE_EMPTY_EVIDENCE" and raw == "wf-drain":
            return card("BLOCK", f"{code}: {detail}", do="do not close on empty evidence")
        if code in ("WHO_OWES_ER", "ER_STALE") and raw in ("inject", "lane-send", "tty-inject"):
            if continuation_scope is not None:
                # A specifically authorized successor is not a resend of the
                # global wave's debt. The exact join also rejects any same-card
                # intent/receipt. Keep the debt visible; never mark it paid.
                deferred_debt.append({'code':code,'detail':detail})
                continue
            return card(
                "HOLD",
                f"{code}: {detail} — do not tight-resend; write-inject is the owed hop",
                do="gbotar0 write-inject --due",
            )
        if code == "READY_NOT_INJECTABLE" and raw in INJECT_CLASS | {"write-inject"}:
            return card(
                "HOLD",
                "addressed_fresh>0 but inject_ready=0",
                do="gbotar0 incoming --archive",
            )
        if code in ("MEASURE_STALE", "TRIAD_CLOCK_SPLIT"):
            if raw in {"triad-fire", "mcp-pane-reload", "attest", "write-inject", "unpark", "receipt-reconcile-notice"} | INJECT_CLASS:
                return card(
                    "HOLD",
                    f"{code}: {detail}",
                    do="gbotar0 measure (LOOK re-sample) then triad-status — do not fire from the sample",
                )
        if code in ("TRIAD_HOLDOUT", "TRIAD_LIVE", "SECTOR_REALITY_UNCHANGED", "GATE4_BLOCKED"):
            if raw in ("triad-fire", "mcp-pane-reload", "attest"):
                return card("HOLD", f"{code}: {detail}", do="do not invent GREEN")
            if raw in INJECT_CLASS and code == "GATE4_BLOCKED":
                if courier_scope is not None and detail == 'tool ≠ GREEN':
                    # Owner authorized these two exact coordination cards only.
                    # No ER debt, ANDON, runtime or custody predicate is waived.
                    continue
                if continuation_scope is not None and detail == 'tool ≠ GREEN':
                    # This is surface.py's aggregate sector-reality advisory,
                    # not a named B6 barrier or ANDON. The verified Owner scope
                    # permits only source-local work while Path-1 stays held.
                    deferred_debt.append({'code':code,'detail':detail,'satisfied':False})
                    continue
                return card("HOLD", f"{code}: {detail}", do="do not invent GREEN")

    return card("ALLOW", "no act-blocker", do=raw)


__all__ = [
    "may_act",
    "list_intents",
    "parse_intent",
    "LOOK_INTENTS",
    "ACT_INTENTS",
    "CITE_HASH_NOT_OPEN_BODY_INTENTS",
]
