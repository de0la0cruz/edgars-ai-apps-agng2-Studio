"""Advertise only what can run. DEAD is a fact, not a paste ritual.

Help documents the interface without live probes. can probes current capability.
Probe = import + one dry look where cheap. Static lambdas are not enough.
"""
from __future__ import annotations

from typing import Any, Callable

Probe = Callable[[], dict[str, Any]]

FACE_PEERS = (
    "play",
    "chase",
    "lean",
    "efficiency",
    "supervisor",
    "ir",
    "can",
    "land",
    "pin",
    "triad-status",
    "receipt-gap",
    "may-act",
    "tty-inject",
    "write-inject",
    "lane-send",
    "triad-fire",
    "mcp-pane-reload",
    "look",
    "p2",
)

BURIED = (
    "summon",
    "measure",
    "route-debt",
    "incoming",
    "update",
    "sequence",
    "routine",
    "route-send",
    "ingest-lane-report",
    "watch-card",
    "receipt-join",
    "classify",
    "wave-track",
    "stamp-binding",
    "hold-lift",
    "capp0-courier",
    "cursor",
)


def _ok(reason: str) -> dict[str, Any]:
    return {"runnable": True, "reason": reason}


def _dead(exc: BaseException) -> dict[str, Any]:
    return {"runnable": False, "reason": f"{type(exc).__name__}: {exc}"}


def _import_ok(fn: Callable[[], Any], reason: str) -> dict[str, Any]:
    try:
        fn()
        return _ok(reason)
    except Exception as exc:
        return _dead(exc)


def probe_write_inject() -> dict[str, Any]:
    def _go() -> None:
        from router.write_inject import fire_write, write_inject  # noqa: F401

    return _import_ok(_go, "type WRITE_RECEIPT. Lane writes the ER. Mini does not.")


def probe_tty_inject() -> dict[str, Any]:
    def _go() -> None:
        from router.tty_inject import tty_inject  # noqa: F401

    return _import_ok(_go, "type the existing outbox TTY. Same message_id.")


def probe_land() -> dict[str, Any]:
    try:
        from router.land import land

        rec = land("")
        if rec.get("stop_reason") != "NAME_AN_ID":
            return {"runnable": False, "reason": "land dry look did not STOP NAME_AN_ID"}
        return _ok("LOOK close for one message_id. No mint.")
    except Exception as exc:
        return _dead(exc)


def probe_pin() -> dict[str, Any]:
    def _go() -> None:
        from router.pin import pin  # noqa: F401

    return _import_ok(_go, "LOOK hash/assert/list. Exit non-zero on miss.")


def probe_open_body() -> dict[str, Any]:
    def _go() -> None:
        from router.open_body import open_body  # noqa: F401

    return _import_ok(_go, "LOOK pin + open commission body. Cite hash is not the program.")


def probe_lane_send() -> dict[str, Any]:
    def _go() -> None:
        from router.lane_send import lane_send  # noqa: F401

    return _import_ok(_go, "name a card → spool. Not a type door.")


def probe_triad_status() -> dict[str, Any]:
    def _go() -> None:
        from router.mini_green import pane_bind_check, same_pane  # noqa: F401
        from router.triad_fire import triad_status  # noqa: F401

    return _import_ok(_go, "Pane bind first. Fail closed before GREEN.")


def probe_receipt_gap() -> dict[str, Any]:
    def _go() -> None:
        from router.look import receipt_gap  # noqa: F401

    return _import_ok(_go, "exact missing proof for one id.")


def probe_may_act() -> dict[str, Any]:
    def _go() -> None:
        from measure.may_act import may_act  # noqa: F401

    try:
        return _import_ok(_go, "ALLOW | HOLD | BLOCK. may-act tty-inject --lane G0. --list")
    except Exception:
        def _alt() -> None:
            import importlib

            importlib.import_module("may_act")

        return _import_ok(_alt, "ALLOW | HOLD | BLOCK. may-act tty-inject --lane G0. --list")


def probe_route_debt() -> dict[str, Any]:
    try:
        from measure.chase import ACK_TYPED_RE, route_debt  # noqa: F401

        return _ok("one live owed row. Aged UNRECORDED behind --archive.")
    except Exception:
        try:
            import sys
            from pathlib import Path

            measure = Path(__file__).resolve().parents[1] / "measure"
            if str(measure) not in sys.path:
                sys.path.insert(0, str(measure))
            from chase import ACK_TYPED_RE, route_debt  # type: ignore  # noqa: F401

            return _ok("one live owed row. Aged UNRECORDED behind --archive.")
        except Exception as exc:
            return _dead(exc)


def probe_triad_fire() -> dict[str, Any]:
    def _go() -> None:
        from router.triad_fire import triad_fire  # noqa: F401

    return _import_ok(_go, "Rouse Mini holdout. Mini GREEN ≠ product GREEN.")


def probe_mcp_pane_reload() -> dict[str, Any]:
    try:
        from router.mcp_pane_reload import mcp_pane_reload

        rec = mcp_pane_reload(lanes="A1", act=False)
        if rec.get("stop_reason") != "BAD_LANES":
            return {"runnable": False, "reason": "mcp-pane-reload dry look did not STOP BAD_LANES"}
        return _ok("Reload triad MCP on existing pane. Dry-run default. INJECTED≠DONE.")
    except Exception as exc:
        return _dead(exc)


def probe_can() -> dict[str, Any]:
    return _ok("capability matrix. DEAD does not invent paste.")


def probe_look() -> dict[str, Any]:
    return _ok("buried forensics. Not a peer door.")


def probe_summon() -> dict[str, Any]:
    def _go() -> None:
        from measure.surface import project_slim  # noqa: F401

    try:
        return _import_ok(_go, "one card. Sample ≠ now. Buried under look.")
    except Exception:
        def _alt() -> None:
            import importlib

            importlib.import_module("surface")

        return _import_ok(_alt, "one card. Sample ≠ now. Buried under look.")


def probe_measure() -> dict[str, Any]:
    def _go() -> None:
        from measure.engine import measure  # noqa: F401

    try:
        return _import_ok(_go, "re-sample. Not a product remint.")
    except Exception:
        def _alt() -> None:
            import importlib

            importlib.import_module("engine")

        return _import_ok(_alt, "re-sample. Not a product remint.")


def probe_incoming() -> dict[str, Any]:
    def _go() -> None:
        from router.incoming import look_incoming  # noqa: F401

    return _import_ok(_go, "addressee look. Buried.")


def probe_chase() -> dict[str, Any]:
    def _go() -> None:
        import throughput.chase  # noqa: F401

    return _import_ok(_go, "Observation default; explicit act retains authority gates.")


def probe_update() -> dict[str, Any]:
    def _go() -> None:
        from update.card import card  # noqa: F401

    return _import_ok(_go, "Mini→box shard. Buried.")


def probe_sequence() -> dict[str, Any]:
    def _go() -> None:
        from sequences.catalog import show  # noqa: F401

    return _import_ok(_go, "named inspect chain. Buried.")


def probe_routine() -> dict[str, Any]:
    return _ok("eight day-cycle names. Buried.")


def probe_play() -> dict[str, Any]:
    return _ok("one next move + bytes; local cards only. jump ≠ act.")


def probe_p2() -> dict[str, Any]:
    def _go() -> None:
        import sys
        from pathlib import Path

        lib = Path(__file__).resolve().parents[1]
        if str(lib) not in sys.path:
            sys.path.insert(0, str(lib))
        from p2.play import manifest_ok  # noqa: F401

        if not manifest_ok():
            raise RuntimeError("P2 blueprint manifest mismatch")

    return _import_ok(_go, "P2 spine look. tunnel, domain, app. Does not pass P2.")


def probe_lean() -> dict[str, Any]:
    return _import_ok(lambda: __import__("lean.chase"), "deterministic receipt watch; provider brief is not launch")


def probe_efficiency() -> dict[str, Any]:
    return _import_ok(lambda: __import__("tower.efficiency"), "local evidence import/report; no workflow effects")


def probe_supervisor() -> dict[str, Any]:
    return _import_ok(lambda: __import__("supervisor.cli"), "supported controls available; host authority and stage proofs required for act")


def probe_ir() -> dict[str, Any]:
    return _import_ok(lambda: __import__("ir_capsule.core"), "deterministic scoped reference capsules; build never sends")


def probe_route_send() -> dict[str, Any]:
    return _ok("machinery. Face: tty-inject or write-inject. Not a clipboard dump.")


def probe_spine() -> dict[str, Any]:
    def _go() -> None:
        import sys
        from pathlib import Path

        lib = Path(__file__).resolve().parents[1]
        if str(lib) not in sys.path:
            sys.path.insert(0, str(lib))
        from spine.cursor import measure_cursor  # noqa: F401
        from spine.grammar import classify_utterance  # noqa: F401

    return _import_ok(_go, "spine looks. Cursor + utterance. Not a ninth routine.")


VERBS: dict[str, dict[str, Any]] = {
    "can": {"kind": "look", "probe": probe_can, "face": True},
    "land": {"kind": "look", "probe": probe_land, "face": True},
    "pin": {"kind": "look", "probe": probe_pin, "face": True},
    "open-body": {"kind": "look", "probe": probe_open_body, "face": False},
    "triad-status": {"kind": "look", "probe": probe_triad_status, "face": True},
    "receipt-gap": {"kind": "look", "probe": probe_receipt_gap, "face": True},
    "may-act": {"kind": "look", "probe": probe_may_act, "face": True},
    "tty-inject": {"kind": "act", "probe": probe_tty_inject, "face": True},
    "write-inject": {"kind": "act", "probe": probe_write_inject, "face": True},
    "lane-send": {"kind": "act", "probe": probe_lane_send, "face": True},
    "triad-fire": {"kind": "act", "probe": probe_triad_fire, "face": True},
    "mcp-pane-reload": {"kind": "act", "probe": probe_mcp_pane_reload, "face": True},
    "look": {"kind": "look", "probe": probe_look, "face": True},
    "summon": {"kind": "buried", "probe": probe_summon, "face": False},
    "measure": {"kind": "buried", "probe": probe_measure, "face": False},
    "route-debt": {"kind": "buried", "probe": probe_route_debt, "face": False},
    "debt": {"kind": "buried", "probe": probe_route_debt, "face": False, "alias_of": "route-debt"},
    "incoming": {"kind": "buried", "probe": probe_incoming, "face": False},
    "chase": {"kind": "look", "probe": probe_chase, "face": True},
    "lean": {"kind": "local-state", "probe": probe_lean, "face": True},
    "efficiency": {"kind": "local-state", "probe": probe_efficiency, "face": True},
    "supervisor": {"kind": "local-state", "probe": probe_supervisor, "face": True},
    "ir": {"kind": "local-state", "probe": probe_ir, "face": True},
    "update": {"kind": "buried", "probe": probe_update, "face": False},
    "sequence": {"kind": "buried", "probe": probe_sequence, "face": False},
    "routine": {"kind": "buried", "probe": probe_routine, "face": False},
    "play": {"kind": "look", "probe": probe_play, "face": True},
    "p2": {"kind": "look", "probe": probe_p2, "face": True},
    "route-send": {"kind": "buried", "probe": probe_route_send, "face": False},
    "ingest-lane-report": {"kind": "buried", "probe": probe_spine, "face": False},
    "watch-card": {"kind": "buried", "probe": probe_spine, "face": False},
    "receipt-join": {"kind": "buried", "probe": probe_spine, "face": False},
    "classify": {"kind": "buried", "probe": probe_spine, "face": False},
    "wave-track": {"kind": "buried", "probe": probe_spine, "face": False},
    "stamp-binding": {"kind": "buried", "probe": probe_spine, "face": False},
    "hold-lift": {"kind": "buried", "probe": probe_spine, "face": False},
    "capp0-courier": {"kind": "buried", "probe": probe_spine, "face": False},
    "cursor": {"kind": "buried", "probe": probe_spine, "face": False},
}


def _norm(verb: str) -> str:
    key = (verb or "").strip().lower().replace("_", "-")
    if key in {"route", "router"}:
        return "route-debt"
    if key in {"debt"}:
        return "debt"
    return key


def can(verb: str) -> dict[str, Any]:
    key = _norm(verb)
    spec = VERBS.get(key)
    if not spec:
        return {
            "ok": True,
            "schema": "gbotar0.can/1.0",
            "verb": key or "—",
            "runnable": False,
            "state": "UNKNOWN",
            "reason": "not a face or buried verb",
        }
    rec = spec["probe"]()
    runnable = bool(rec.get("runnable"))
    return {
        "ok": True,
        "schema": "gbotar0.can/1.0",
        "verb": spec.get("alias_of") or key,
        "kind": spec["kind"],
        "face": bool(spec.get("face")),
        "runnable": runnable,
        "state": "RUNNABLE" if runnable else "DEAD",
        "reason": rec.get("reason"),
        "never": ["invent paste", "pbcopy as SOP", "bare dev send", "clipboard sha as proof"],
    }


def matrix() -> dict[str, Any]:
    seen: set[str] = set()
    rows = []
    for v, spec in VERBS.items():
        name = spec.get("alias_of") or v
        if name in seen:
            continue
        seen.add(name)
        rows.append(can(v))
    return {
        "ok": True,
        "schema": "gbotar0.can.matrix/1.1",
        "rows": rows,
        "dead": [r["verb"] for r in rows if r.get("state") == "DEAD"],
        "face": [r["verb"] for r in rows if r.get("face")],
    }


def require_runnable(verb: str) -> dict[str, Any] | None:
    """None if RUNNABLE. Else a decision refusing the act."""
    from .decision import decision, sentence_of

    rec = can(verb)
    if rec.get("runnable"):
        return None
    card = decision(
        identity=None,
        provenance="can",
        lifecycle="DEAD",
        next_verb="STOP",
        stop_reason="DEAD_VERB",
        verb=rec.get("verb"),
        reason=rec.get("reason"),
        law="DEAD does not invent pbcopy / bare dev send",
    )
    card["ok"] = False
    card["sentence"] = sentence_of(card)
    return card


_HELP_LINE = {
    "play": "gbotar0 play                    one next-action card; local observation writes",
    "chase": "gbotar0 chase [--act]           observation default; act retains gates",
    "lean": "gbotar0 lean --help             deterministic exact-receipt watch",
    "efficiency": "gbotar0 efficiency --help       cross-participant token/time evidence",
    "supervisor": "gbotar0 supervisor --help       scoped observer, disposable run, proposed learning",
    "ir": "gbotar0 ir --help               compile/reuse scoped reference lenses; no model calls",
    "can": "gbotar0 can [VERB]              RUNNABLE | DEAD + one-line reason",
    "land": "gbotar0 land <message_id>       close look. ER present → STOP",
    "pin": "gbotar0 pin <path> --expect SHA MATCH | miss",
    "triad-status": "gbotar0 triad-status            pane bind first. Fail closed before GREEN",
    "receipt-gap": "gbotar0 receipt-gap <message_id>",
    "may-act": "gbotar0 may-act tty-inject --lane G0   ALLOW | HOLD | BLOCK. --list",
    "p2": "gbotar0 p2                       P2 spine. tunnel | domain | app. no send",
    "tty-inject": "gbotar0 tty-inject <LANE>       type the existing work TTY",
    "write-inject": "gbotar0 write-inject <LANE>     type WRITE_RECEIPT. Lane writes the ER",
    "lane-send": "gbotar0 lane-send <CARD>        spool. Not a type door",
    "triad-fire": "gbotar0 triad-fire              rouse Mini holdout",
    "mcp-pane-reload": "gbotar0 mcp-pane-reload [--act]  restore triad MCP. Dry-run default",
    "look": "gbotar0 look <cmd>              buried: " + " ".join(BURIED),
    "open-body": "gbotar0 open-body [S13B]         pin + print commission body. cite ≠ open",
}


def face_help() -> str:
    lines = ["GbotAR0 — one task, exact evidence, one next act.", ""]
    for verb in ("play", "land", "pin", "chase", "lean", "efficiency", "supervisor", "ir", "can", "may-act", "p2"):
        lines.append("  " + _HELP_LINE[verb])
    lines.extend(["Help performs no capability probes. Use can VERB when needed.",
                  "Legacy routing/couriers: operating catalog. Scope and holds remain binding.",
                  "Guide: docs/operations/OWNER.MANUAL.md. Direct tools return exact receipts."])
    return "\n".join(lines) + "\n"


def buried_list() -> str:
    return (
        "buried (gbotar0 look <cmd>):\n"
        "  summon · measure · debt · incoming · update\n"
        "  sequence · routine · now · status · tree · go · burnin\n"
        "  ingest-lane-report · watch-card · receipt-join · classify · cursor\n"
        "  wave-track · stamp-binding · hold-lift · capp0-courier · every-end\n"
        "  open-body (pin + commission body; cite hash is not the program)\n"
    )


def help_verbs() -> list[str]:
    return list(FACE_PEERS)


__all__ = [
    "BURIED",
    "FACE_PEERS",
    "VERBS",
    "buried_list",
    "can",
    "face_help",
    "help_verbs",
    "matrix",
    "require_runnable",
]
