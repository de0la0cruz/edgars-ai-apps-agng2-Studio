"""P2 face looks. Measure the tip. Do not contact, buy, deploy, or claim GREEN."""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
PKG = HOME / "p2" / "agng-p2-chain-w8-pass-blueprint-v1.0.0"
MANIFEST = PKG / "MANIFEST.sha256"
BLUEPRINT = PKG / "machine" / "p2-pass-blueprint.v1.json"
TIP_PATH = HOME / "state" / "p2" / "TIP.json"
MANIFEST_SHA = "688465fde4c144ac34af74e1955fd27c800acf5feea6aae2b14564fde4a3c7f6"

DOCS = {
    "owner": "docs/OWNER_MANUAL.md",
    "blueprint": "docs/P2_PASS_BLUEPRINT.md",
    "words": "templates/OWNER_DECISION_WORDS.md",
    "rfi": "templates/OPERATOR_RFI.md",
    "evidence": "templates/OPERATOR_EVIDENCE_PACKET.md",
    "roster": "templates/FOUR_OPERATOR_ROSTER.md",
    "machine": "machine/p2-pass-blueprint.v1.json",
}
EXECUTE = HOME / "docs" / "operations" / "P2_EXECUTE.MANUAL.md"

ACTIONS = (
    {
        "n": 1,
        "gate": "O1_RFI_ONLY",
        "do": "Authorize RFI-only contact",
        "word": "OWNER_AUTHORIZE_P2_FOUR_OPERATOR_RFI_ONLY_NO_PURCHASE_NO_DEPLOY",
        "ref": "words",
    },
    {
        "n": 2,
        "gate": "E1_OPERATOR_RESPONSES",
        "do": "Send the exact RFI to at least four candidates",
        "word": "FOUR_COMPLETE_OPERATOR_EVIDENCE_PACKETS",
        "ref": "rfi",
    },
    {
        "n": 3,
        "gate": "O2_OPERATOR_SELECTION",
        "do": "Select three independent external operators for D2–D4",
        "word": "OWNER_SELECTED_P2_FOUR_OPERATOR_CANDIDATES_NO_PURCHASE",
        "ref": "roster",
    },
    {
        "n": 4,
        "gate": "O3_PROVIDER_ONBOARDING",
        "do": "Approve each operator’s cost and contract separately",
        "word": "FOUR_OPERATOR_ONBOARDINGS_EVIDENCE_COMPLETE",
        "ref": "evidence",
    },
    {
        "n": 5,
        "gate": "P0_PATH1_DOMAIN_EVIDENCE",
        "do": "Preserve exclusive operator administration and signer custody",
        "word": "FOUR_VALIDATOR_ROSTER_CANDIDATE_COMPLETE",
        "ref": "evidence",
    },
    {
        "n": 6,
        "gate": "P1_OWNER_VALIDATOR_ROSTER_SEALED",
        "do": "Read and seal the exact P1 roster",
        "word": "OWNER_VALIDATOR_ROSTER_SEALED",
        "ref": "roster",
    },
    {
        "n": 7,
        "gate": "P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN",
        "do": "Request independent P2 verification",
        "word": "CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN",
        "ref": "blueprint",
    },
)


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha(path: Path) -> str | None:
    if not path.is_file():
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_blueprint() -> dict[str, Any]:
    data = json.loads(BLUEPRINT.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def manifest_ok() -> bool:
    return _sha(MANIFEST) == MANIFEST_SHA and BLUEPRINT.is_file()


def _worktree() -> Path | None:
    raw = os.environ.get("GBOTAR0_WORKTREE") or "/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2"
    path = Path(raw)
    return path if path.is_dir() else None


def _receipt_roots() -> list[Path]:
    roots = [HOME / "state" / "p2"]
    wt = _worktree()
    if wt:
        roots.extend(
            [
                wt / ".agng" / "state" / "owner" / "s13",
                wt / ".agng" / "state" / "G0" / "s13",
                wt / ".agng" / "state" / "g0" / "s13",
                wt / ".agng" / "state" / "C0" / "s13",
                wt / ".agng" / "state" / "c0" / "s13",
            ]
        )
    return [p for p in roots if p.is_dir()]


def _closed_terminals() -> dict[str, dict[str, Any]]:
    """A gate closes only when a receipt's own terminal matches and it is not a miss."""
    want = {a["word"] for a in ACTIONS}
    found: dict[str, dict[str, Any]] = {}
    seen = 0
    for root in _receipt_roots():
        for path in root.rglob("*.json"):
            if PKG in path.parents or path == TIP_PATH:
                continue
            seen += 1
            if seen > 4000 or path.stat().st_size > 200_000:
                continue
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError, UnicodeError):
                continue
            if not isinstance(data, dict):
                continue
            terminal = str(data.get("terminal") or "")
            if terminal not in want or terminal in found:
                continue
            if data.get("p2Pass") is False and terminal.startswith("CHAIN_W8"):
                continue
            misses = data.get("missList")
            if isinstance(misses, list) and misses and terminal.startswith("CHAIN_W8"):
                continue
            found[terminal] = {"path": str(path), "sha256": _sha(path)}
    return found


def _stops() -> list[dict[str, Any]]:
    out = []
    try:
        import sys

        measure = HOME / "lib" / "measure"
        if str(measure) not in sys.path:
            sys.path.insert(0, str(measure))
        from may_act import may_act  # type: ignore

        for intent, lane in (("lane-send", "A0"), ("triad-fire", None)):
            rec = may_act(intent, lane=lane)
            out.append(
                {
                    "action": intent,
                    "lane": lane,
                    "state": rec.get("verdict"),
                    "next": rec.get("next_verb") or "STOP",
                    "reason": rec.get("reason"),
                }
            )
    except Exception as exc:
        out.append({"action": "may-act", "state": "UNMEASURED", "next": "STOP", "reason": str(exc)})
    return out


def measure_tip() -> dict[str, Any]:
    bp = load_blueprint()
    closed = _closed_terminals()
    done = []
    head = None
    for action in ACTIONS:
        if action["word"] in closed:
            done.append(action["n"])
            continue
        head = action
        break
    b0 = manifest_ok()
    p2_closed = "CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN" in closed
    rec = {
        "schema": "gbotar0.p2.tip/1.0",
        "measured_at": _iso(),
        "look": True,
        "b0": "P2_BLUEPRINT_FROZEN_NO_EXTERNAL_EFFECT" if b0 else "PACKAGE_HASH_MISS",
        "manifest_sha256": MANIFEST_SHA if b0 else _sha(MANIFEST),
        "done": done,
        "head": None if head is None else head["n"],
        "next": (bp.get("nextOwnerAction") if head and head["n"] == 1 else (head or {}).get("word")),
        "ref": None if head is None else DOCS[head["ref"]],
        "closed": closed,
        "p2Pass": False if not p2_closed else True,
        "productGreen": False,
        "productLive": False,
        "path1Lifted": False,
        "stops": _stops(),
    }
    if head is None and p2_closed:
        rec["next"] = "P2_TERMINAL_MEASURED"
        rec["ref"] = DOCS["blueprint"]
    TIP_PATH.parent.mkdir(parents=True, exist_ok=True)
    TIP_PATH.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return rec


def _doc_path(name: str) -> Path | None:
    if name == "execute":
        return EXECUTE
    rel = DOCS.get(name)
    return None if rel is None else PKG / rel


def _ref_line(name: str) -> str:
    path = _doc_path(name)
    if path is None:
        return name
    try:
        shown = str(path.relative_to(HOME))
    except ValueError:
        shown = str(path)
    return f"{shown} {_sha(path)}"


def render_tunnel() -> str:
    lines = [
        f"p2 tunnel · manifest {MANIFEST_SHA}",
        "cite only · open one with: gbotar0 p2 open <name>",
    ]
    for name in (*DOCS, "execute"):
        lines.append(f"  {name:10} {_ref_line(name)}")
    lines.append("p2Pass=false · no contact · no purchase · no deploy")
    return "\n".join(lines)


def render_domain() -> str:
    topo = load_blueprint().get("recommendedTopology") or {}
    return "\n".join(
        [
            "p2 domain · uncontested PASS route",
            "D1 Owner-operated local validator · Owner controls only this domain",
            "D2 independent operator A · own account, admins, monitoring, signer",
            "D3 independent operator B · no credential, KMS, staff, or plane shared with D2",
            "D4 independent operator C · same isolation from D1–D3",
            f"owners={topo.get('commissioningOwners')} domains={topo.get('validatorDomains')} "
            f"ownerOperatedMaximum={topo.get('ownerOperatedMaximum')} "
            f"externalMinimum={topo.get('independentExternalOperatorsMinimum')}",
            "same-operator multicloud/multiregion does not qualify",
            "common-Owner isolated accounts are not this route",
            f"ref {_ref_line('machine')}",
        ]
    )


def render_app(tip: dict[str, Any] | None = None) -> str:
    tip = tip or measure_tip()
    head = tip.get("head")
    lines = [
        f"p2 app · head={head} · next={tip.get('next')}",
        f"b0={tip.get('b0')} · manifest {tip.get('manifest_sha256')}",
        f"ref {tip.get('ref')}",
    ]
    for action in ACTIONS:
        if action["n"] in (tip.get("done") or []):
            mark = "DONE"
        elif action["n"] == head:
            mark = "NOW"
        else:
            mark = "LATER"
        lines.append(f"  {action['n']} {mark:5} {action['do']}")
    lines.append(f"open: gbotar0 p2 open {next((a['ref'] for a in ACTIONS if a['n'] == head), 'words')}")
    lines.append("hold: Face sends no RFI until O1. how: gbotar0 p2 open execute")
    for stop in tip.get("stops") or []:
        lines.append(
            f"STOP {stop.get('action')} {stop.get('lane') or ''} {stop.get('state')} → {stop.get('next')}"
        )
    lines.append("p2Pass=false until an independent verify receipt has an empty miss list")
    lines.append("Jump ≠ act. This card does not send, buy, deploy, or lift Path-1.")
    return "\n".join(lines)


def open_doc(name: str) -> tuple[int, str]:
    key = (name or "").strip().lower()
    path = _doc_path(key)
    if path is None:
        return 2, "usage: gbotar0 p2 open execute|owner|blueprint|words|rfi|evidence|roster|machine"
    if not path.is_file():
        return 2, f"MISSING {path}"
    return 0, path.read_text(encoding="utf-8")
