"""Render last-state tree, jump map, bridges. Markdown is a render."""
from __future__ import annotations

import json
from pathlib import Path

from leverage.instruct import play_from_jump, render_play
from leverage.jumps import build_jump, critical_jumps, first_move
from leverage.mirror import HOME


def render_tree(snap: dict) -> str:
    git = snap.get("git") or {}
    lines = [
        "# Worktree last-state (mirror)",
        "",
        f"**RENDERED** digest `{snap.get('digest', '')[:16]}…` at {snap.get('measured_at')}",
        "",
        "This is **not** the worktree and **not** canon. Inventory of last observed topology.",
        "",
        f"- Worktree: `{snap.get('worktree')}` present={snap.get('worktree_present')}",
        f"- Sealed: `{snap.get('sealed_node_home')}` present={snap.get('sealed_present')}",
        f"- Git: `{git.get('branch')}` `{str(git.get('head') or '')[:12]}` {git.get('committed_at')}",
        f"- Last commit: {git.get('subject')}",
        f"- Dirty files (count only): **{git.get('dirty_count')}**",
        f"- MCP servers: {', '.join(snap.get('mcp_servers') or []) or '—'}",
        f"- WORKFLOWS packages: **{snap.get('workflow_count')}**",
        "",
        "## Folder classes",
        "",
        "| Name | Class | Children | Mtime |",
        "|---|---|---|---|",
    ]
    for t in snap.get("top") or []:
        if t.get("class") == "other" and not t.get("dir"):
            continue
        lines.append(
            f"| `{t['name']}` | {t['class']} | {t.get('children') if t.get('children') is not None else '—'} | {t.get('mtime') or '—'} |"
        )
    kf = snap.get("key_files") or {}
    lines += ["", "## Key files", ""]
    for name, rec in kf.items():
        mark = "PRESENT" if rec.get("present") else "ABSENT"
        lines.append(f"- `{name}` **{mark}** `{rec.get('path')}`")
    drift = snap.get("binding_drift") or []
    lines += ["", "## Probe vs disk (binding drift)", ""]
    if drift:
        for d in drift:
            newer = d.get("newer_than_bind") or []
            extra = f" · **newer:** {', '.join(f'`{x}`' for x in newer)}" if newer else ""
            lines.append(
                f"- **{d['id']}** probe binds `{d['probe_binds']}`{extra}"
            )
    else:
        lines.append("- (none flagged)")
    lines += [
        "",
        "## Law",
        "Mirror ≠ canon. Do not copy WORKFLOWS into GbotAR0. Jump with `gbotar0 go <id>`.",
        "",
    ]
    return "\n".join(lines)


def render_jumps(jumps: list[dict], nxt: dict | None) -> str:
    lines = [
        "# Critical-path jumps",
        "",
        "Jump is not act. HOLDs bind. Tower does not stamp LIVE / remint / start Path-1.",
        "",
    ]
    if nxt:
        lines += [
            render_play(play_from_jump(nxt), heading="DO NOW").rstrip(),
            "",
            f"**NEXT:** `{nxt.get('id')}` — {nxt.get('name')} · `{nxt.get('state')}`",
            f"- Go: `{nxt.get('primary_path')}`",
            f"- Next act: {nxt.get('next_act')} ({nxt.get('next_act_owner')})",
            "",
        ]
    lines += [
        "| Id | State | Primary path | Next |",
        "|---|---|---|---|",
    ]
    for j in jumps:
        nxt_s = (j.get("next_act") or "—").replace("|", "/")
        lines.append(
            f"| {j['id']} | {(j.get('state') or '')[:48]} | `{j.get('primary_path') or '—'}` | {nxt_s[:60]} |"
        )
    lines.append("")
    return "\n".join(lines)


def render_jump_card(j: dict) -> str:
    play = play_from_jump(j)
    lines = [
        f"# JUMP {j.get('id')} — {j.get('name')}",
        "",
        "Jump is **not** act. Mixed register: instruct, then refer.",
        "",
        render_play(play, heading="DO NOW").rstrip(),
        "",
        f"- State: `{j.get('state')}`",
        f"- Next: {j.get('next_act')} ({j.get('next_act_owner')})",
        f"- Lane: `{j.get('lane')}`",
        f"- HOLDs: {j.get('holds')}",
        f"- Package: `{j.get('package_relpath')}`",
        f"- **Go here:** `{j.get('primary_path')}`",
        "",
        "## Locations",
    ]
    for loc in j.get("locations") or []:
        mark = "PRESENT" if loc.get("present") else "ABSENT"
        lines.append(f"- `{loc.get('name')}` **{mark}** `{loc.get('path')}`")
    if j.get("binding_drift"):
        lines += ["", "## Binding drift"]
        for d in j["binding_drift"]:
            lines.append(f"- probe `{d.get('probe_binds')}` · also `{d.get('also_on_disk')}`")
    lines += [
        "",
        "## Graphify hint",
        f"`gbotar0 graphify {j.get('graphify_hint')}`",
        "",
        f"Reveal: `gbotar0 open {j.get('id')}`",
        "",
    ]
    return "\n".join(lines)


def render_bridges(inv: dict) -> str:
    g = inv.get("graphify") or {}
    t = inv.get("triad") or {}
    lines = [
        "# Bridges (MCP / graphify / triad)",
        "",
        f"measured_at: {inv.get('measured_at')}",
        "",
        f"- MCP servers: {', '.join(inv.get('mcp_servers') or []) or '—'}",
        f"- Graphify bin: `{g.get('bin')}` present={g.get('present')}",
        f"- Graph: `{((g.get('graph') or {}).get('path'))}` present={(g.get('graph') or {}).get('present')}",
        f"- Triad CLI: {(t.get('cli') or {}).get('present')} · MCP server: {(t.get('mcp_server') or {}).get('present')}",
        f"- Capp0: {(inv.get('capp0') or {}).get('role')}",
        "",
        "Listing ≠ starting. Query ≠ rebuild.",
        "",
    ]
    return "\n".join(lines)


def render_all(snap: dict, measure: dict | None = None) -> dict:
    jumps = critical_jumps(measure, snap)
    nxt = first_move(jumps)
    dest = HOME / "state/mirror"
    dest.mkdir(parents=True, exist_ok=True)
    (HOME / "state/jumps").mkdir(parents=True, exist_ok=True)
    written = {}

    def dump(rel: str, text: str) -> None:
        p = HOME / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text if text.endswith("\n") else text + "\n", encoding="utf-8")
        written[rel] = str(p)

    dump("state/mirror/TREE.md", render_tree(snap))
    dump("state/jumps/CRITICAL.md", render_jumps(jumps, nxt))
    if nxt:
        dump("state/jumps/NEXT.md", render_jump_card(nxt))
        (HOME / "state/jumps/NEXT.json").write_text(json.dumps(nxt, indent=2) + "\n", encoding="utf-8")
    for j in jumps:
        dump(f"state/jumps/{j['id']}.md", render_jump_card(j))
        (HOME / "state/jumps" / f"{j['id']}.json").write_text(json.dumps(j, indent=2) + "\n", encoding="utf-8")
    return {"mirror_digest": snap.get("digest"), "next": (nxt or {}).get("id"), "jumps": [j["id"] for j in jumps]}
