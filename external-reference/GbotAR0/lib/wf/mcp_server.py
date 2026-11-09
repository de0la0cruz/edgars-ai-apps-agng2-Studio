"""Optional Remote MCP wrap. Same kernel. Not on the hot path.

Allowed: look + approve_gate + lane_send + lane_wave + triad_fire. Relay does not attest.
Forbidden: inject, write_forward, run_shell, file bodies.

Live path: `mcp_http.py` behind Tailscale Funnel.
`https://edgars-mac-mini.tail9ff217.ts.net/mcp` — Bearer in `state/wf/mcp.bearer`.
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

ALLOWED = (
    "cp_status",
    "measure_tree",
    "list_ready",
    "approve_gate",
    "wf_status",
    "lane_send",
    "lane_receipt",
    "lane_wave",
    "lane_pulse",
    "lane_join",
    "triad_status",
    "triad_fire",
    "incoming",
)
FORBIDDEN = ("inject", "write_forward", "run_shell", "read_file")


def dispatch(tool: str, **kwargs: Any) -> dict[str, Any]:
    if tool in FORBIDDEN:
        return {"ok": False, "action": "refuse", "code": "bot_on_hot_path", "escalate": True}
    if tool not in ALLOWED:
        return {"ok": False, "action": "refuse", "code": "unknown_tool", "escalate": False}
    if tool in {
        "lane_send",
        "lane_receipt",
        "lane_wave",
        "lane_pulse",
        "lane_join",
        "triad_status",
        "triad_fire",
        "incoming",
    }:
        lib = Path(__file__).resolve().parents[1]
        if str(lib) not in sys.path:
            sys.path.insert(0, str(lib))
        from router.lane_send import lane_receipt, lane_send
        from router.lane_wave import fire_wave, join_wave, pulse_wave
        from router.triad_fire import triad_fire, triad_status

        if tool == "lane_receipt":
            return lane_receipt(str(kwargs.get("key") or kwargs.get("lane") or ""))
        if tool == "lane_wave":
            return fire_wave(commit=bool(kwargs.get("commit", True)))
        if tool == "lane_pulse":
            return pulse_wave(repair=False)
        if tool == "lane_join":
            return join_wave()
        if tool == "triad_status":
            return triad_status()
        if tool == "triad_fire":
            lanes = kwargs.get("lanes")
            if isinstance(lanes, str):
                lanes = [x.strip() for x in lanes.split(",") if x.strip()] or None
            return triad_fire(
                commit=bool(kwargs.get("commit", True)),
                hourly=bool(kwargs.get("hourly", False)),
                lanes=lanes or None,
                force=bool(kwargs.get("force") or kwargs.get("all")),
            )
        if tool == "incoming":
            from router.incoming import look_incoming

            return look_incoming(str(kwargs.get("lane") or kwargs.get("key") or ""))
        return lane_send(
            str(kwargs.get("instruction") or kwargs.get("name") or ""),
            commit=bool(kwargs.get("commit", True)),
            lane=str(kwargs.get("lane") or "") or None,
        )

    from kernel import status

    if tool in {"cp_status", "wf_status"}:
        st = status()
        if tool == "cp_status":
            return {"ok": True, "cp": st.get("cp"), "row": st.get("cp_row")}
        return st
    if tool == "list_ready":
        return {"ok": True, "ready": status().get("ready") or []}
    if tool == "approve_gate":
        return {
            "ok": False,
            "action": "refuse",
            "code": "owner_on_mac",
            "wo": str(kwargs.get("wo_id") or ""),
            "note": "Bot MCP must not wf approve. Owner: gbotar0 wf approve",
        }
    if tool == "measure_tree":
        return {"ok": True, "note": "measure_tree is LOOK only — run gbotar0 measure on the Mac"}
    return {"ok": False, "action": "refuse", "code": "unknown_tool"}


if __name__ == "__main__":
    print("wf MCP wrap is optional. FastMCP not installed. Tools:", ", ".join(ALLOWED))
    print("Forbidden:", ", ".join(FORBIDDEN))
