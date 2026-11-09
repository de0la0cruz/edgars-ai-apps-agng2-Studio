"""Careful Agentastic triad MCP reload (C0 procedure generalized).

Roots only: A0/C0/G0. Discover pane from LANE_PANES / registry — never invent.
Relaunch command ONLY from live argv or agent.list last_command. Fail closed.
Kill agent child only; never pane zsh; never other panes. Serial one lane.
Default dry-run. --act mutates. INJECTED ≠ DONE. Relay does not attest.
Never set AEN_ROOT_ID=M-*. Shared Codex keeps launch wrapper. Do not restart Agentastic.
"""
from __future__ import annotations

import hashlib
import shlex
import json
import os
import re
import signal
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import HOME
from .decision import attach, decision
from .mini_green import TRIAD
from .panes import normalize_vocal
from .registry import get_lane, load_registry
from .tty_inject import resolve_socket, rpc

LANE_PANES = HOME / "state/router/LANE_PANES.json"
RECEIPTS = HOME / "receipts"
MCP_RELOAD_LAST = HOME / "state/router/MCP_PANE_RELOAD_LAST.json"
SCHEMA = "gbotar0.mcp-pane-reload/1.0"
UUID_RE = re.compile(
    r"[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
)
AGENT_BASENAMES = frozenset({"claude", "codex", "grok", "node"})
ZSH_MARKERS = ("/bin/zsh", "/bin/bash", "/bin/sh", "login")
MCP_MARK = "aen-triad-mcp-workflow"
LAW = (
    "roots only · discover pane · recover argv · kill agent only · "
    "INJECTED≠DONE · Relay does not attest · never AEN_ROOT_ID=M-*"
)

RpcFn = Callable[[str, dict[str, Any]], dict[str, Any]]


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_root_lanes(raw: Any) -> list[str]:
    """A0/C0/G0 or M-A0/…. Refuse children and unknowns."""
    if raw is None:
        return list(TRIAD)
    if isinstance(raw, str):
        items = [x.strip() for x in raw.replace(" ", ",").split(",") if x.strip()]
    elif isinstance(raw, (list, tuple)):
        items = [str(x).strip() for x in raw if str(x).strip()]
    else:
        raise ValueError("mcp-pane-reload lanes must be A0|C0|G0 (or M-A0|…)")
    if not items:
        raise ValueError("mcp-pane-reload --lanes empty")
    out: list[str] = []
    bad: list[str] = []
    for item in items:
        lid = normalize_vocal(item)
        if lid in TRIAD:
            if lid not in out:
                out.append(lid)
        else:
            bad.append(item)
    if bad:
        raise ValueError(
            "mcp-pane-reload roots only A0|C0|G0 — refused " + ",".join(bad)
        )
    return [lid for lid in TRIAD if lid in out]


def load_lane_panes() -> dict[str, Any]:
    if not LANE_PANES.is_file():
        return {}
    try:
        data = json.loads(LANE_PANES.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def discover_pane(lane: str, *, registry: dict[str, Any] | None = None) -> str | None:
    """LANE_PANES.json and/or registry agentastic_pane. Never invent.

    Prefer pane_key (terminal / 2nd UUID). A workspace-only agentastic:// URI is None.
    """
    from .mini_green import pane_key

    lid = (lane or "").strip().upper()
    panes = load_lane_panes()
    rows = panes.get("lanes") if isinstance(panes.get("lanes"), dict) else {}
    row = rows.get(lid) if isinstance(rows.get(lid), dict) else {}
    keyed = pane_key(row) if row else None
    if keyed:
        return keyed
    pane = str(row.get("pane") or row.get("terminal_id") or "").strip().upper() or None
    if pane and UUID_RE.fullmatch(pane):
        return pane
    try:
        reg = registry if registry is not None else load_registry()
    except Exception:
        reg = {}
    lane_row = get_lane(reg, lid) or {}
    keyed2 = pane_key(lane_row) if lane_row else None
    if keyed2:
        return keyed2
    pane2 = str(lane_row.get("agentastic_pane") or lane_row.get("terminal_id") or "").strip().upper() or None
    if pane2 and UUID_RE.fullmatch(pane2):
        return pane2
    return None


def _ps_table() -> list[tuple[int, int, str]]:
    out = subprocess.check_output(["ps", "axww", "-o", "pid=,ppid=,command="], text=True)
    rows: list[tuple[int, int, str]] = []
    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = line.split(None, 2)
        if len(parts) < 3:
            continue
        try:
            rows.append((int(parts[0]), int(parts[1]), parts[2]))
        except ValueError:
            continue
    return rows


def _pid_env(pid: int) -> dict[str, str]:
    try:
        blob = subprocess.check_output(
            ["ps", "eww", "-p", str(pid)],
            text=True,
            stderr=subprocess.DEVNULL,
        )
    except (OSError, subprocess.CalledProcessError):
        return {}
    env: dict[str, str] = {}
    # ps eww: first line is COMMAND + env KEY=VAL…
    # Skip leading pid/command tokens carefully — split on spaces keeping KEY=VAL
    for token in blob.replace("\x00", " ").split():
        if "=" in token and not token.startswith("-"):
            k, _, v = token.partition("=")
            if k and k[0].isalpha() and k.replace("_", "").isalnum():
                env[k] = v
    return env


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _is_zsh(cmd: str) -> bool:
    low = (cmd or "").lower()
    return any(m in low for m in ZSH_MARKERS) and "claude" not in low and "codex" not in low and "grok" not in low


def _agent_kind(cmd: str) -> str | None:
    low = (cmd or "").lower()
    base = Path(cmd.split()[0]).name.lower() if cmd.strip() else ""
    if "claude" in low or base == "claude":
        return "claude"
    if "grok" in low or base == "grok":
        return "grok"
    if "codex" in low or base == "codex":
        return "codex"
    # node …/codex resume
    if base == "node" and "codex" in low and "resume" in low:
        return "codex"
    return None


def find_agent_on_pane(pane: str) -> dict[str, Any] | None:
    """Direct agent child for this pane only. Never the pane zsh."""
    want = (pane or "").strip().upper()
    if not want:
        return None
    table = _ps_table()
    by_pid = {pid: (ppid, cmd) for pid, ppid, cmd in table}
    candidates: list[dict[str, Any]] = []
    for pid, ppid, cmd in table:
        if _is_zsh(cmd):
            continue
        kind = _agent_kind(cmd)
        if not kind:
            continue
        env = _pid_env(pid)
        tid = str(env.get("AGENTASTIC_TERMINAL_ID") or "").strip().upper()
        if tid != want:
            continue
        parent_cmd = by_pid.get(ppid, ("", ""))[1] if ppid in by_pid else ""
        # Prefer agent whose parent is zsh/login (pane shell)
        score = 2 if _is_zsh(parent_cmd) else 1
        # Prefer outer node wrapper over inner codex binary when both match
        if kind == "codex" and Path(cmd.split()[0]).name == "node":
            score += 1
        candidates.append(
            {
                "pid": pid,
                "ppid": ppid,
                "cmd": cmd,
                "kind": kind,
                "env": env,
                "score": score,
                "parent_cmd": parent_cmd,
            }
        )
    if not candidates:
        return None
    candidates.sort(key=lambda r: (-r["score"], r["pid"]))
    return candidates[0]


def list_mcp_on_pane(pane: str, *, root: str | None = None) -> list[dict[str, Any]]:
    want = (pane or "").strip().upper()
    root_u = (root or "").strip().upper() or None
    out: list[dict[str, Any]] = []
    for pid, ppid, cmd in _ps_table():
        if MCP_MARK not in cmd:
            continue
        env = _pid_env(pid)
        tid = str(env.get("AGENTASTIC_TERMINAL_ID") or "").strip().upper()
        if tid != want:
            continue
        rid = str(env.get("AEN_ROOT_ID") or "").strip().upper() or None
        cid = str(env.get("AEN_CHILD_ID") or "").strip().upper() or None
        # Children launch with AEN_CHILD_ID only (see aen-triad-codex-launch.mjs).
        # Roots use AEN_ROOT_ID. Match either so write-inject can see child MCP.
        if root_u and rid != root_u and cid != root_u:
            continue
        out.append(
            {
                "pid": pid,
                "ppid": ppid,
                "cmd": cmd,
                "AEN_ROOT_ID": rid,
                "AEN_CHILD_ID": cid,
                "AGENTASTIC_TERMINAL_ID": tid,
                "AEN_ENDPOINT_SUBJECT": env.get("AEN_ENDPOINT_SUBJECT"),
            }
        )
    return out


_MCP_UP_CACHE: tuple[float, str, str, dict[str, Any]] | None = None
_MCP_UP_TTL_S = 2.0


def mcp_up(pane: str, lane: str, *, fresh: bool = False) -> dict[str, Any]:
    """Success: aen-triad-mcp-workflow with AEN_ROOT_ID=lane AND AGENTASTIC_TERMINAL_ID=pane.

    Cache only ok=True for 2s so land then write-inject in one beat do not walk ps twice.
    Misses are not cached. wait_mcp_up / post-kill must pass fresh=True — a cached up
    after kill would license WRITE into a dead MCP.
    """
    global _MCP_UP_CACHE
    want_pane = (pane or "").strip().upper()
    want_lane = (lane or "").strip().upper()
    now = time.time()
    cached = _MCP_UP_CACHE
    if (
        not fresh
        and cached
        and cached[1] == want_pane
        and cached[2] == want_lane
        and now - cached[0] < _MCP_UP_TTL_S
        and cached[3].get("ok")
    ):
        return cached[3]
    hits = list_mcp_on_pane(want_pane, root=want_lane)
    # Prefer also seeing endpoint subject containing pane+root
    preferred = []
    for h in hits:
        subj = str(h.get("AEN_ENDPOINT_SUBJECT") or "")
        if want_pane in subj.upper() and want_lane in subj.upper():
            preferred.append(h)
    chosen = preferred[0] if preferred else (hits[0] if hits else None)
    rec = {
        "ok": bool(hits),
        "n": len(hits),
        "preferred_endpoint": bool(preferred),
        "proc": chosen,
        "all": hits,
    }
    if rec["ok"]:
        _MCP_UP_CACHE = (now, want_pane, want_lane, rec)
    elif cached and cached[1] == want_pane and cached[2] == want_lane:
        _MCP_UP_CACHE = None
    return rec


def _agent_list(rpc_fn: RpcFn) -> list[dict[str, Any]]:
    reply = rpc_fn("agent.list", {})
    if not isinstance(reply, dict):
        return []
    body = reply.get("result")
    # framing: {ok, result: {agents: [...]}} or {result: [...]}
    if isinstance(body, dict):
        agents = body.get("agents") or body.get("items") or body.get("result")
    elif isinstance(body, list):
        agents = body
    else:
        agents = reply.get("agents")
    if not isinstance(agents, list):
        return []
    return [a for a in agents if isinstance(a, dict)]



def save_cmd_capture(lane: str, pane: str, recovered: dict[str, Any]) -> None:
    """Persist live-argv recovery before kill so a same-beat retry is not inventing."""
    if not recovered.get("ok") or not recovered.get("command"):
        return
    MCP_RELOAD_LAST.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema": "gbotar0.mcp-pane-reload-last/1.0",
        "at": _now_iso(),
        "lane": lane,
        "pane": str(pane).upper(),
        "command": _shell_quote_path_args(str(recovered.get("command") or "")),
        "kind": recovered.get("kind"),
        "session": recovered.get("session"),
        "settings": recovered.get("settings"),
        "workspace": recovered.get("workspace"),
        "endpoint": recovered.get("endpoint"),
        "source": recovered.get("source"),
    }
    try:
        prior = json.loads(MCP_RELOAD_LAST.read_text(encoding="utf-8")) if MCP_RELOAD_LAST.is_file() else {}
    except (OSError, json.JSONDecodeError):
        prior = {}
    lanes = prior.get("lanes") if isinstance(prior.get("lanes"), dict) else {}
    lanes[str(lane).upper()] = payload
    prior = {"schema": "gbotar0.mcp-pane-reload-last/1.0", "at": _now_iso(), "lanes": lanes}
    MCP_RELOAD_LAST.write_text(json.dumps(prior, indent=2) + "\n", encoding="utf-8")


def load_cmd_capture(lane: str, pane: str, *, max_age_s: float = 3600.0) -> dict[str, Any] | None:
    if not MCP_RELOAD_LAST.is_file():
        return None
    try:
        data = json.loads(MCP_RELOAD_LAST.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    row = (data.get("lanes") or {}).get(str(lane).upper()) if isinstance(data.get("lanes"), dict) else None
    if not isinstance(row, dict):
        return None
    if str(row.get("pane") or "").upper() != str(pane).upper():
        return None
    if not row.get("command"):
        return None
    # age check
    try:
        at = datetime.strptime(str(row.get("at") or ""), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        age = (datetime.now(timezone.utc) - at).total_seconds()
        if age > max_age_s:
            return None
    except ValueError:
        return None
    return {
        "ok": True,
        "command": _shell_quote_path_args(str(row["command"])),
        "kind": row.get("kind"),
        "session": row.get("session"),
        "settings": row.get("settings"),
        "workspace": row.get("workspace"),
        "endpoint": row.get("endpoint"),
        "source": "live_argv_capture",
    }

def recover_relaunch_command(
    pane: str,
    *,
    lane: str | None = None,
    agent: dict[str, Any] | None = None,
    rpc_fn: RpcFn | None = None,
) -> dict[str, Any]:
    """ONLY live argv or agent.list last_command. Fail closed — do not guess session/settings."""
    agent = agent if agent is not None else find_agent_on_pane(pane)
    live_cmd = str((agent or {}).get("cmd") or "").strip()
    kind = (agent or {}).get("kind")
    if live_cmd and kind:
        recovered = _normalize_provider_cmd(live_cmd, kind)
        if recovered.get("ok"):
            recovered["command"] = _shell_quote_path_args(str(recovered.get("command") or ""))
            recovered["source"] = "live_argv"
            recovered["live_cmd"] = live_cmd
            recovered["kind"] = kind
            recovered["workspace"] = str((agent or {}).get("env", {}).get("AGENTASTIC_WORKSPACE_ID") or "") or None
            recovered["endpoint"] = (agent or {}).get("env", {}).get("AEN_ENDPOINT_SUBJECT")
            return recovered

    if lane:
        captured = load_cmd_capture(lane, pane)
        if captured and captured.get("ok"):
            return captured

    if rpc_fn is None:
        return {
            "ok": False,
            "reason": "no live agent argv and no rpc for agent.list — fail closed",
            "lifecycle": "STOP",
        }
    agents = _agent_list(rpc_fn)
    want = pane.upper()
    row = next(
        (
            a
            for a in agents
            if str(a.get("terminal_id") or a.get("pane") or "").upper() == want
        ),
        None,
    )
    if not row:
        return {
            "ok": False,
            "reason": f"agent.list has no terminal_id={pane} — fail closed",
            "lifecycle": "STOP",
        }
    last = str(row.get("last_command") or row.get("command") or "").strip()
    if not last:
        return {
            "ok": False,
            "reason": "agent.list last_command empty — fail closed",
            "lifecycle": "STOP",
        }
    # Infer kind from last_command
    low = last.lower().replace("·", " ").replace("  ", " ")
    if "claude" in low:
        kind2 = "claude"
    elif "codex" in low:
        kind2 = "codex"
    elif "grok" in low:
        kind2 = "grok"
    else:
        return {
            "ok": False,
            "reason": f"unrecognized last_command {last!r} — fail closed",
            "lifecycle": "STOP",
            "last_command": last,
        }
    recovered = _normalize_provider_cmd(last, kind2)
    recovered["source"] = "agent.list"
    recovered["last_command"] = last
    recovered["kind"] = kind2
    if recovered.get("ok"):
        recovered["command"] = _shell_quote_path_args(str(recovered.get("command") or ""))
        return recovered
    if lane:
        captured = load_cmd_capture(lane, pane)
        if captured and captured.get("ok"):
            captured["command"] = _shell_quote_path_args(str(captured.get("command") or ""))
            return captured
    return {
        "ok": False,
        "reason": recovered.get("reason") or f"agent.list last_command incomplete: {last!r}",
        "lifecycle": "STOP",
        "last_command": last,
    }



def _shell_quote_path_args(command: str) -> str:
    """Ensure --settings paths survive zsh (spaces in Application Support)."""
    if not command or "--settings" not in command:
        return command
    head, _, rest = command.partition("--settings")
    rest = rest.lstrip()
    if not rest:
        return command
    if rest[0] in ("'", '"'):
        try:
            tokens = shlex.split(rest, posix=True)
        except ValueError:
            tokens = [rest.strip("'").strip('"')]
        if not tokens:
            return command
        path = tokens[0]
        trailing = (" " + shlex.join(tokens[1:])) if len(tokens) > 1 else ""
        return f"{head}--settings {shlex.quote(path)}{trailing}"
    # Unquoted path with spaces: take entire remainder (provider puts --settings last).
    # If a later --flag appears without spaces-in-path ambiguity, split once.
    later = re.search(r"\s+--[A-Za-z]", rest)
    if later and " " not in rest[: later.start()]:
        path, trailing = rest[: later.start()], rest[later.start() :]
    else:
        path, trailing = rest, ""
    return f"{head}--settings {shlex.quote(path.strip())}{trailing}"


def _normalize_provider_cmd(raw: str, kind: str) -> dict[str, Any]:
    """Provider shapes. Missing session/settings → STOP."""
    text = (raw or "").strip()
    # Agentastic sometimes shows "claude · resume"
    text_norm = text.replace("·", " ")
    text_norm = re.sub(r"\s+", " ", text_norm).strip()
    if kind == "grok":
        # Exact live argv preferred; bare "grok" / "grok --continue" ok
        if text_norm == "grok" or text_norm.endswith(" grok") and "--" not in text_norm:
            return {"ok": True, "command": "grok --continue", "normalized": True}
        if "grok" in text_norm.lower():
            # Prefer exact if it already has --continue or other flags we saw live
            if text_norm.lower().startswith("grok"):
                return {"ok": True, "command": text_norm, "normalized": False}
            # path/to/grok --continue
            idx = text_norm.lower().rfind("grok")
            return {"ok": True, "command": text_norm[idx:], "normalized": False}
        return {"ok": False, "reason": "grok command not recoverable", "lifecycle": "STOP"}

    if kind == "codex":
        # Preserve -c / config flags that sit between codex and resume (Owner t2067u / t2088u).
        # e.g. "codex -c check_for_update_on_startup=false resume <uuid>"
        m_cfg = re.search(
            r"(?:^|\s)(codex(?:\s+-c\s+\S+)*\s+(?:resume|--resume)\s+"
            + UUID_RE.pattern
            + r")",
            text_norm,
            re.I,
        )
        if m_cfg:
            cmd = m_cfg.group(1)
            cmd = re.sub(r"(?i)codex((?:\s+-c\s+\S+)*)\s+--resume\s+", r"codex\1 resume ", cmd)
            sess = UUID_RE.search(cmd)
            if sess:
                return {"ok": True, "command": cmd.strip(), "session": sess.group(0), "normalized": True}
        m = re.search(
            r"(?:^|\s)(codex(?:\s+resume|\s+--resume)\s+" + UUID_RE.pattern + r")",
            text_norm,
            re.I,
        )
        if m:
            cmd = m.group(1)
            cmd = re.sub(r"(?i)codex\s+--resume\s+", "codex resume ", cmd)
            return {"ok": True, "command": cmd.strip(), "session": UUID_RE.search(cmd).group(0)}
        # node …/codex resume <uuid> (flags may precede resume)
        m2 = re.search(
            r"codex(?:\s+-c\s+\S+)*\s+(?:resume|--resume)\s+(" + UUID_RE.pattern + r")",
            text_norm,
            re.I,
        )
        if m2:
            # rebuild with any -c flags found
            flags = re.findall(r"\s-c\s+(\S+)", text_norm)
            mid = "".join(f" -c {f}" for f in flags)
            return {
                "ok": True,
                "command": f"codex{mid} resume {m2.group(1)}".strip(),
                "session": m2.group(1),
            }
        return {
            "ok": False,
            "reason": "codex session id not recoverable — fail closed",
            "lifecycle": "STOP",
            "raw": text[:200],
        }

    if kind == "claude":
        # claude --resume <uuid> --settings <path>
        m = re.search(
            r"claude\s+--resume\s+(" + UUID_RE.pattern + r")\s+--settings\s+(\S.+)$",
            text_norm,
            re.I,
        )
        if m:
            sess, settings = m.group(1), m.group(2).strip()
            # strip trailing env leakage if any
            settings = settings.split(" AGENTASTIC_")[0].split(" AEN_")[0].strip()
            if not settings or not Path(settings).expanduser().exists():
                # path may contain spaces — already captured to end; verify exists
                if not Path(settings).exists():
                    return {
                        "ok": False,
                        "reason": f"claude --settings path missing: {settings!r}",
                        "lifecycle": "STOP",
                    }
            return {
                "ok": True,
                "command": f"claude --resume {sess} --settings {shlex.quote(settings)}",
                "session": sess,
                "settings": settings,
            }
        # Try to pull from full live argv with spaced settings path
        m2 = re.search(r"claude\s+--resume\s+(" + UUID_RE.pattern + r")", text_norm, re.I)
        if m2:
            # settings required
            sm = re.search(r"--settings\s+(.+?)(?:\s+--|\s+[A-Z0-9_]+=|$)", text_norm)
            # For live argv, settings path often has spaces — take from --settings to end
            if "--settings" in text_norm:
                settings = text_norm.split("--settings", 1)[1].strip()
                # If command was truncated by ps env join, stop
                if not settings or settings.lower().startswith("claude"):
                    return {
                        "ok": False,
                        "reason": "claude --settings path not recoverable — fail closed",
                        "lifecycle": "STOP",
                    }
                # live argv from ps -ww is clean; from agent.list "claude · resume" has no settings
                if not Path(settings).exists() and " " in settings:
                    # already full path with spaces
                    pass
                if not Path(settings).exists():
                    return {
                        "ok": False,
                        "reason": f"claude settings path does not exist: {settings!r}",
                        "lifecycle": "STOP",
                    }
                return {
                    "ok": True,
                    "command": f"claude --resume {m2.group(1)} --settings {shlex.quote(settings)}",
                    "session": m2.group(1),
                    "settings": settings,
                }
            return {
                "ok": False,
                "reason": "claude session without --settings — fail closed",
                "lifecycle": "STOP",
            }
        return {
            "ok": False,
            "reason": "claude --resume <uuid> --settings <path> not recoverable — fail closed",
            "lifecycle": "STOP",
            "raw": text[:200],
        }

    return {"ok": False, "reason": f"unknown kind {kind}", "lifecycle": "STOP"}


def _descendants(root_pid: int, table: list[tuple[int, int, str]] | None = None) -> list[int]:
    table = table or _ps_table()
    children: dict[int, list[int]] = {}
    for pid, ppid, _cmd in table:
        children.setdefault(ppid, []).append(pid)
    out: list[int] = []
    stack = list(children.get(root_pid, []))
    while stack:
        pid = stack.pop()
        out.append(pid)
        stack.extend(children.get(pid, []))
    return out


def kill_agent_only(agent: dict[str, Any], *, timeout_s: float = 25.0) -> dict[str, Any]:
    """Kill ONLY the agent process. Wait for its aen mcp children to die. Never zsh."""
    pid = int(agent["pid"])
    cmd = str(agent.get("cmd") or "")
    if _is_zsh(cmd):
        return {"ok": False, "reason": "refusing to kill zsh/login", "pid": pid}
    table = _ps_table()
    mcp_before = [
        d
        for d in _descendants(pid, table)
        if any(p == d and MCP_MARK in c for p, _pp, c in table)
    ]
    # Also track mcp with same terminal that are children
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return {"ok": True, "already_dead": True, "pid": pid, "mcp_waited": []}
    deadline = time.time() + timeout_s
    mcp_left = list(mcp_before)
    while time.time() < deadline:
        alive_agent = _pid_alive(pid)
        table2 = _ps_table()
        mcp_left = [
            d
            for d in mcp_before
            if any(p == d and MCP_MARK in c for p, _pp, c in table2)
        ]
        # Also any remaining descendant with mcp mark
        desc = set(_descendants(pid, table2)) if alive_agent else set()
        mcp_left = [m for m in mcp_left if m in desc or _pid_alive(m)]
        if not alive_agent and not mcp_left:
            return {
                "ok": True,
                "pid": pid,
                "killed": True,
                "mcp_waited": mcp_before,
                "mcp_left": [],
            }
        time.sleep(0.35)
    # Last resort SIGKILL on agent only (not zsh, not unrelated)
    if _pid_alive(pid):
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        time.sleep(0.5)
    mcp_left = [m for m in mcp_before if _pid_alive(m)]
    return {
        "ok": not _pid_alive(pid) and not mcp_left,
        "pid": pid,
        "killed": not _pid_alive(pid),
        "mcp_waited": mcp_before,
        "mcp_left": mcp_left,
        "reason": None if not _pid_alive(pid) and not mcp_left else "agent/mcp still alive after timeout",
    }


def relaunch_via_send(
    pane: str,
    command: str,
    *,
    rpc_fn: RpcFn,
) -> dict[str, Any]:
    command = _shell_quote_path_args(command)
    focus = rpc_fn("terminal.focus", {"terminal_id": pane})
    send = rpc_fn(
        "agent.send",
        {
            "terminal_id": pane,
            "text": command,
            "newline": True,
            "also_inbox": False,
        },
    )
    err = send.get("error") if isinstance(send, dict) else None
    nested = send.get("result") if isinstance(send.get("result"), dict) else {}
    send_ok = (not err) and bool(send.get("ok", True)) and nested.get("ok", True) is not False
    return {
        "ok": send_ok,
        "focus": focus,
        "focus_ok": bool((focus or {}).get("ok", True)) and not (focus or {}).get("error"),
        "send": send,
        "also_inbox": False,
        "newline": True,
        "command": command,
        "note": "INJECTED ≠ DONE · focus optional",
    }


def attest_ask(lane: str, pane: str, *, workspace: str | None = None, endpoint: str | None = None) -> str:
    """Short ask for two-call aen_attest on that root/endpoint only. Relay does not attest."""
    from .aen_endpoint import attest_do, derive_endpoint_subject, legal_root

    lid = legal_root(lane) or str(lane or "").strip().upper()
    ep = derive_endpoint_subject(lid, endpoint=endpoint, workspace=workspace, pane=pane)
    if ep:
        return attest_do(lid, endpoint=ep)
    ws = (workspace or "").strip().upper() or None
    raw = (endpoint or "").strip()
    if not raw and ws and pane:
        raw = f"agentastic://{ws}/{pane}/{lid}"
    if not raw:
        raw = f"(recover endpoint with pane {pane} root {lid})"
    return (
        f"AEN_ROOT_ID={lid} (legal root; never M-*). "
        f"Two-call aen_attest this pane only. endpoint={raw}. "
        f"Challenge then echo same endpoint then aen_status. "
        f"Host AEN_ROOT_ID unset. Relay does not attest. Do not wait on Air."
    )


def wait_mcp_up(pane: str, lane: str, *, timeout_s: float = 90.0, sleep: Callable[[float], None] | None = None) -> dict[str, Any]:
    global _MCP_UP_CACHE
    _MCP_UP_CACHE = None
    wait = sleep or time.sleep
    deadline = time.time() + timeout_s
    last = mcp_up(pane, lane, fresh=True)
    if last.get("ok"):
        last["waited_s"] = 0.0
        return last
    while time.time() < deadline:
        wait(1.0)
        last = mcp_up(pane, lane, fresh=True)
        if last.get("ok"):
            last["waited_s"] = round(timeout_s - (deadline - time.time()), 2)
            return last
    last["waited_s"] = timeout_s
    last["reason"] = "MCP up timeout"
    return last


def plan_lane(
    lane: str,
    *,
    rpc_fn: RpcFn | None = None,
    registry: dict[str, Any] | None = None,
) -> dict[str, Any]:
    pane = discover_pane(lane, registry=registry)
    if not pane:
        return {
            "ok": False,
            "lane": lane,
            "lifecycle": "STOP",
            "stop_reason": "PANE_UNKNOWN",
            "reason": f"no pane for {lane} in LANE_PANES/registry — refuse invent",
        }
    agent = find_agent_on_pane(pane)
    recovered = recover_relaunch_command(pane, lane=lane, agent=agent, rpc_fn=rpc_fn)
    mcp = mcp_up(pane, lane)
    from .aen_endpoint import derive_endpoint_subject

    ws = recovered.get("workspace") or ((agent or {}).get("env") or {}).get("AGENTASTIC_WORKSPACE_ID")
    endpoint = recovered.get("endpoint") or ((mcp.get("proc") or {}) if mcp else {}).get("AEN_ENDPOINT_SUBJECT")
    endpoint = derive_endpoint_subject(lane, endpoint=endpoint, workspace=ws, pane=pane) or endpoint
    if not endpoint and ws:
        endpoint = derive_endpoint_subject(lane, workspace=ws, pane=pane)
    return {
        "ok": bool(recovered.get("ok")) and bool(pane),
        "lane": lane,
        "pane": pane,
        "agent": {
            "pid": (agent or {}).get("pid"),
            "ppid": (agent or {}).get("ppid"),
            "kind": (agent or {}).get("kind"),
            "cmd": (agent or {}).get("cmd"),
        }
        if agent
        else None,
        "relaunch": recovered,
        "mcp_now": mcp,
        "workspace": ws,
        "endpoint": endpoint,
        "attest_text": attest_ask(lane, pane, workspace=ws, endpoint=endpoint) if recovered.get("ok") else None,
        "will_kill_pid": (agent or {}).get("pid"),
        "never": ["kill zsh", "touch other panes", "AEN_ROOT_ID=M-*", "restart Agentastic", "mint pane"],
    }


def run_lane(
    lane: str,
    *,
    act: bool,
    attest: bool = False,
    rpc_fn: RpcFn | None = None,
    registry: dict[str, Any] | None = None,
    sleep: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    plan = plan_lane(lane, rpc_fn=rpc_fn, registry=registry)
    if not plan.get("ok"):
        plan["acted"] = False
        plan["lifecycle"] = plan.get("lifecycle") or "STOP"
        return plan
    if not act:
        plan["acted"] = False
        plan["dry_run"] = True
        plan["lifecycle"] = "PLANNED"
        plan["reason"] = "dry-run — no kill/type; pass --act to mutate"
        return plan

    agent = find_agent_on_pane(plan["pane"])
    if not agent:
        # Might already be dead — use live_argv_capture / agent.list
        recovered = recover_relaunch_command(plan["pane"], lane=lane, agent=None, rpc_fn=rpc_fn)
        plan["relaunch"] = recovered
        if not recovered.get("ok"):
            return {
                **plan,
                "acted": False,
                "ok": False,
                "lifecycle": "STOP",
                "stop_reason": "NO_AGENT_NO_CMD",
                "reason": recovered.get("reason") or "no live agent and relaunch not recovered",
            }
    else:
        # Re-recover from live right before kill
        recovered = recover_relaunch_command(plan["pane"], lane=lane, agent=agent, rpc_fn=rpc_fn)
        save_cmd_capture(lane, plan["pane"], recovered)
        if not recovered.get("ok"):
            return {
                **plan,
                "relaunch": recovered,
                "acted": False,
                "ok": False,
                "lifecycle": "STOP",
                "stop_reason": "CMD_UNRECOVERABLE",
                "reason": recovered.get("reason"),
            }
        plan["relaunch"] = recovered
        kill_rec = kill_agent_only(agent)
        plan["kill"] = kill_rec
        if not kill_rec.get("ok"):
            return {
                **plan,
                "acted": True,
                "ok": False,
                "lifecycle": "STOP",
                "stop_reason": "KILL_FAIL",
                "reason": kill_rec.get("reason") or "kill failed",
            }

    if rpc_fn is None:
        return {
            **plan,
            "acted": True,
            "ok": False,
            "lifecycle": "STOP",
            "stop_reason": "NO_RPC",
            "reason": "Agentastic rpc missing after kill",
        }

    cmd = str(plan["relaunch"]["command"])
    send_rec = relaunch_via_send(plan["pane"], cmd, rpc_fn=rpc_fn)
    plan["relaunch_send"] = send_rec
    plan["lifecycle"] = "INJECTED"
    plan["note"] = "INJECTED ≠ DONE"
    if not send_rec.get("ok"):
        return {
            **plan,
            "acted": True,
            "ok": False,
            "lifecycle": "TERMINAL_FAIL",
            "stop_reason": "SEND_FAIL",
            "reason": "agent.send failed",
        }

    up = wait_mcp_up(plan["pane"], lane, sleep=sleep)
    plan["mcp_after"] = up
    if not up.get("ok"):
        return {
            **plan,
            "acted": True,
            "ok": False,
            "lifecycle": "INJECTED",
            "stop_reason": "MCP_NOT_UP",
            "reason": "relaunch typed but MCP not up — do not invent",
        }

    # Refresh endpoint from live MCP if present
    proc = up.get("proc") or {}
    if proc.get("AEN_ENDPOINT_SUBJECT"):
        plan["endpoint"] = proc["AEN_ENDPOINT_SUBJECT"]
        plan["attest_text"] = attest_ask(
            lane, plan["pane"], workspace=plan.get("workspace"), endpoint=plan["endpoint"]
        )

    plan["mcp_ok"] = True
    if attest:
        text = plan.get("attest_text") or attest_ask(lane, plan["pane"], workspace=plan.get("workspace"), endpoint=plan.get("endpoint"))
        att = relaunch_via_send(plan["pane"], text, rpc_fn=rpc_fn)
        plan["attest_send"] = att
        plan["attest_typed"] = bool(att.get("ok"))
        plan["note"] = "INJECTED ≠ DONE · attest typed ≠ attested · Relay does not attest"
        if not att.get("ok"):
            return {
                **plan,
                "acted": True,
                "ok": False,
                "lifecycle": "INJECTED",
                "stop_reason": "ATTEST_SEND_FAIL",
                "reason": "MCP up but attest ask failed to type",
            }

    plan["acted"] = True
    plan["ok"] = True
    plan["lifecycle"] = "MCP_UP" if not attest else "ATTEST_ASKED"
    plan["reason"] = "MCP up" + (" · attest ask typed" if attest else "")
    return plan


def write_receipt(rec: dict[str, Any]) -> Path:
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lanes = "-".join(rec.get("lanes_requested") or []) or "triad"
    path = RECEIPTS / f"MCP_PANE_RELOAD.{stamp}.{lanes}.v1.json"
    body = json.dumps(rec, indent=2) + "\n"
    path.write_text(body, encoding="utf-8")
    sha = hashlib.sha256(body.encode()).hexdigest()
    path.with_suffix(path.suffix + ".sha256").write_text(sha + "\n", encoding="utf-8")
    return path


def mcp_pane_reload(
    *,
    lanes: Any = None,
    act: bool = False,
    attest: bool = False,
    rpc_fn: RpcFn | None = None,
    socket_path: Path | str | None = None,
    sleep: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    """Default dry-run. Serial one lane at a time. Decision-shaped return."""
    try:
        want = parse_root_lanes(lanes if lanes is not None else ["A0", "C0", "G0"])
    except ValueError as exc:
        card = decision(
            identity="mcp-pane-reload",
            provenance="mcp-pane-reload",
            lifecycle="STOP",
            next_verb="STOP",
            stop_reason="BAD_LANES",
            ok=False,
            reason=str(exc),
            schema=SCHEMA,
        )
        return attach(card)

    sock = Path(socket_path) if socket_path else resolve_socket()
    call: RpcFn | None = rpc_fn
    if call is None and sock and Path(sock).exists():
        call = lambda method, params, _s=str(sock): rpc(_s, method, params)  # noqa: E731

    results: list[dict[str, Any]] = []
    for lid in want:
        # Fresh rpc each lane; serial
        rec = run_lane(lid, act=act, attest=attest, rpc_fn=call, sleep=sleep)
        results.append(rec)

    ok = all(r.get("ok") for r in results) if results else False
    any_act = any(r.get("acted") for r in results)
    stop = next((r.get("stop_reason") or r.get("reason") for r in results if not r.get("ok")), None)
    life = "MCP_UP" if ok and act else ("PLANNED" if not act else "STOP")
    if ok and act and attest:
        life = "ATTEST_ASKED"
    if not ok:
        life = results[-1].get("lifecycle") if results else "STOP"

    card = decision(
        identity="mcp-pane-reload",
        provenance="mcp-pane-reload",
        lifecycle=life,
        next_verb="STOP",
        stop_reason=None if ok else (stop or "FAIL"),
        ok=ok,
        schema=SCHEMA,
        look=not act,
        act=act,
        attest=attest,
        lanes_requested=want,
        lanes=results,
        law=LAW,
        note="INJECTED ≠ DONE · typed ≠ attested · Relay does not attest",
        dry_run=not act,
        socket=str(sock) if sock else None,
        at=_now_iso(),
    )
    attach(card)
    if not card.get("sentence"):
        card["sentence"] = (
            f"mcp-pane-reload · lifecycle={life} · lanes={','.join(want)} · "
            f"{'act' if act else 'dry-run'}"
            + (f" · stop={stop}" if stop and not ok else "")
        )
    else:
        card["sentence"] = (
            f"{card['sentence']} · lanes={','.join(want)} · "
            f"{'--act' if act else 'dry-run'}"
            + (" · --attest" if attest else "")
        )

    if act:
        path = write_receipt(card)
        card["receipt"] = str(path)
        card["receipt_sha256"] = path.with_suffix(path.suffix + ".sha256").read_text().strip()

    card["ok"] = ok
    return card


__all__ = [
    "mcp_pane_reload",
    "parse_root_lanes",
    "discover_pane",
    "recover_relaunch_command",
    "plan_lane",
    "mcp_up",
    "LAW",
]
