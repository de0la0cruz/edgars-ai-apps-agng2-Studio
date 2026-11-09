#!/usr/bin/env python3
"""GbotAR0 measure plane. Computes sector status from disk. Does not attest, remint, or start Path-1."""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))


def _now_et() -> datetime:
    return datetime.now(ET)


def _iso(dt: datetime | None = None) -> str:
    return (dt or _now_et()).isoformat(timespec="seconds")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _find_s13_live_stamp(bind: dict) -> Path | None:
    """A0 stamp only. Tower does not stamp LIVE. Latest matching documentClass wins."""
    d = Path(bind["worktree"]) / ".agng/state/a0/s13"
    if not d.is_dir():
        return None
    best: Path | None = None
    for p in sorted(d.iterdir()):
        if not p.is_file() or p.suffix != ".json" or p.name.endswith(".sha256"):
            continue
        if not p.name.startswith("LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE."):
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if data.get("documentClass") != "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE":
            continue
        if (data.get("STAMP") or {}).get("token") != "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE":
            continue
        best = p
    return best


def _find_path1_live_stamp(bind: dict) -> Path | None:
    """A0 Path-1 value LIVE stamp. Tower does not stamp LIVE."""
    d = Path(bind["worktree"]) / ".agng/state/a0/path1"
    if not d.is_dir():
        return None
    best: Path | None = None
    for p in sorted(d.iterdir()):
        if not p.is_file() or p.suffix != ".json" or p.name.endswith(".sha256"):
            continue
        if not p.name.startswith("PATH1_VALUE_THREE_DOMAIN_LIVE_AND_GREEN."):
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if data.get("documentClass") != "PATH1_VALUE_THREE_DOMAIN_LIVE_AND_GREEN":
            continue
        best = p
    return best


def load_bind() -> dict:
    return json.loads((HOME / "config/worktree.bind.json").read_text())


def load_probes() -> dict:
    return json.loads((HOME / "config/probes/SECTORS_20.PROBES.json").read_text())


def load_holds() -> list[str]:
    """Effective HOLD ids from state/HOLDS.json (markdown is a render)."""
    from holds import holds_owner_authored_summary, load_holds_registry

    return holds_owner_authored_summary(load_holds_registry())


def resolve_path(spec: dict, bind: dict) -> Path:
    kind = spec.get("in", "worktree")
    rel = spec["rel"]
    if kind == "absolute" or Path(rel).is_absolute():
        return Path(rel)
    if kind == "tower":
        return HOME / rel
    if kind == "sealed":
        return Path(bind["sealed_node_home"]) / rel
    return Path(bind["worktree"]) / rel


def probe_file(spec: dict, bind: dict, measured_at: str) -> dict:
    path = resolve_path(spec, bind)
    scope = spec.get("search_scope") or [str(path.parent), f"in={spec.get('in')}"]
    control_path = Path(bind["worktree"]) / "AGENTS.md"
    if not control_path.exists():
        control_path = HOME / "INDEX.md"
    control = {
        "path": str(control_path),
        "present": control_path.exists(),
        "note": "same host; method=Path.exists on a known file",
    }
    is_dir = bool(spec.get("dir"))
    present = path.is_dir() if is_dir else path.is_file()
    sha = None
    nbytes = None
    value = "ABSENT"
    if present:
        if is_dir:
            nbytes = sum(1 for _ in path.iterdir()) if path.exists() else 0
            value = "PRESENT"
        else:
            nbytes = path.stat().st_size
            sha = _sha256_file(path)
            value = "PRESENT"
            expect = spec.get("expect_sha256")
            prefix = spec.get("expect_sha256_prefix")
            if expect and sha != expect:
                value = "SHA_MISMATCH"
            elif prefix and not sha.startswith(prefix):
                value = "SHA_PREFIX_MISMATCH"
    pred = {
        "name": spec["name"],
        "value": value,
        "path": str(path),
        "sha256": sha,
        "bytes": nbytes,
        "measured_at": measured_at,
        "present": present,
        "search_scope": scope,
        "positive_control": control,
        "required": bool(spec.get("required")),
    }
    if value == "ABSENT" and not pred["search_scope"]:
        pred["search_scope"] = [str(path.parent), "UNSTATED_SCOPE_FORBIDDEN"]
    return pred


MINI_ROOTS = ("M-A0", "M-C0", "M-G0")
MINI_PRED = {"M-A0": "m_a0_current", "M-C0": "m_c0_current", "M-G0": "m_g0_current"}
# route-live role keys → Mini ids (Owner/Agentastic surface)
_ROLE_TO_MINI = {"A0": "M-A0", "C0": "M-C0", "G0": "M-G0"}


def _route_live_path(bind: dict | None = None) -> Path:
    b = bind or load_bind()
    return Path(b["worktree"]) / ".agentastic/.state/route-live-LATEST.json"


def _load_route_live(bind: dict | None = None) -> dict | None:
    p = _route_live_path(bind)
    if not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def _mini_panes_live(bind: dict | None = None) -> list[str]:
    """Current exact-pane liveness on the bound worktree, not saved LIVE flags.

    Route metadata selects an instance; it never proves that instance or pane is
    alive. No title-only/root substitution and no automatic route repair.
    """
    b = bind or load_bind()
    live = _load_route_live(b)
    if not isinstance(live, dict):
        return []
    root = live.get("root")
    instance = str(live.get("instance") or "")
    workspace = live.get("workspace_id")
    roles = live.get("roles")
    if not root or not instance.isdigit() or not workspace or not isinstance(roles, dict):
        return []
    try:
        from router.panes import probe_terminals, resolve_vocal

        wt = Path(b["worktree"]).resolve()
        if Path(root).resolve() != wt:
            return []
        # One fresh, explicit-instance inventory shared by all root checks.
        rows = probe_terminals(live)
        out: list[str] = []
        for role_key, mini in _ROLE_TO_MINI.items():
            role = roles.get(role_key)
            if not isinstance(role, dict) or not role.get("terminal_id"):
                continue
            if role.get("present") is False:
                continue
            resolved = resolve_vocal(role_key, live=live, terminals=rows)
            if not resolved.get("ok") or not resolved.get("live_verified"):
                continue
            matches = [r for r in rows if r.get("terminal_id") == resolved.get("pane")]
            if len(matches) != 1:
                continue
            observed = matches[0].get("raw") or matches[0]
            if observed.get("workspace_id") != workspace:
                continue
            observed_wt = observed.get("worktree_path")
            if not observed_wt or Path(observed_wt).resolve() != wt:
                continue
            out.append(mini)
        return out if _load_route_live(b) == live else []
    except Exception:
        # Failed/denied/ambiguous probe is not live. Never fall back to booleans.
        return []


def _parse_json_blob(raw: str) -> dict | None:
    i = (raw or "").find("{")
    if i < 0:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(raw[i:])
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _root_map(blob: dict | None) -> dict:
    if not blob:
        return {}
    roots = blob.get("roots")
    if not roots:
        triad = blob.get("triad") or {}
        roots = triad.get("roots")
    out = {}
    for r in roots or []:
        if isinstance(r, dict) and r.get("root_id"):
            out[r["root_id"]] = r
    return out


def triad_preds(bind: dict, measured_at: str) -> list[dict]:
    cli = Path(bind["worktree"]) / "WORKFLOWS/aen-triad-mcp-workflow/src/cli.js"
    raw = ""
    blob = None
    aen_state = "UNMEASURED"
    if not cli.is_file():
        aen_state = "ABSENT"
    else:
        try:
            r = subprocess.run(
                ["env", "-u", "AEN_ROOT_ID", "node", str(cli), "status"],
                cwd=bind["worktree"],
                capture_output=True,
                text=True,
                timeout=20,
            )
            raw = ((r.stdout or "") + "\n" + (r.stderr or "")).strip()
            blob = _parse_json_blob(raw)
            if blob:
                aen_state = str(((blob.get("triad") or {}).get("state")) or "READ")
            else:
                u = raw.upper()
                if "NOT_GREEN" in u or "NOT GREEN" in u or "NOT ALL ROOTS" in u:
                    aen_state = "NOT_GREEN"
                elif "GREEN" in u:
                    aen_state = "GREEN_UNPARSED"
                else:
                    aen_state = "READ"
        except Exception as e:
            raw = f"STATUS_FAIL {e}"
            aen_state = "UNMEASURED"
    roots = _root_map(blob)
    root_list = []
    if blob:
        raw_roots = blob.get("roots") or (blob.get("triad") or {}).get("roots") or []
        root_list = [r for r in raw_roots if isinstance(r, dict)]
    parsed_mini = None
    if root_list:
        lib = Path(__file__).resolve().parents[1]
        if str(lib) not in sys.path:
            sys.path.insert(0, str(lib))
        from router.mini_green import parse_mini_roots  # type: ignore

        parsed_mini = parse_mini_roots(root_list)
    mini_current = {}
    for rid in MINI_ROOTS:
        if parsed_mini and isinstance(parsed_mini.get("mini"), dict):
            mini_current[rid] = bool((parsed_mini["mini"].get(rid) or {}).get("current"))
        else:
            rec = roots.get(rid) or {}
            mini_current[rid] = bool(rec.get("current_at_audit_time"))
    mini_ok = all(mini_current.values()) if (parsed_mini or roots) else False
    if mini_ok:
        law = "GREEN"
    elif aen_state == "ABSENT":
        law = "ABSENT"
    elif not blob:
        law = aen_state
    else:
        law = "NOT_GREEN"
    base = {
        "path": str(cli),
        "sha256": None,
        "bytes": None,
        "measured_at": measured_at,
        "present": cli.is_file(),
        "search_scope": [str(cli.parent)],
        "positive_control": {"path": str(cli), "present": cli.is_file()},
        "required": True,
    }
    preds = [
        {
            **base,
            "name": "triad_status",
            "value": law,
            "detail": raw[:800],
            "note": "Mini seats. AEN-legal A0/C0/G0 rule on the same pane. JSON parsed when possible.",
        },
        {
            **base,
            "name": "triad_state",
            "value": law,
            "detail": aen_state,
            "note": f"AEN triad.state={aen_state}; measure GREEN law is Mini current only.",
        },
    ]
    for rid in MINI_ROOTS:
        rec = roots.get(rid) or {}
        seat = (parsed_mini or {}).get("mini", {}).get(rid) if parsed_mini else {}
        cur = seat.get("current") if seat else rec.get("current_at_audit_time")
        last_at = seat.get("last_attested_at") if seat else rec.get("last_attested_at")
        last_seq = (seat.get("seq") if seat else None) or rec.get("last_seq") or rec.get("seq") or rec.get("attested_seq")
        ruling = (seat or {}).get("ruling") or rid
        preds.append({
            **base,
            "name": MINI_PRED[rid],
            "value": "true" if cur else "false",
            "detail": json.dumps({
                "root_id": rid,
                "ruling": ruling,
                "aen_root": (seat or {}).get("aen_root"),
                "status": rec.get("status") or (seat or {}).get("status"),
                "current_at_audit_time": cur,
                "last_attested_at": last_at,
                "last_seq": last_seq,
            }, default=str) if (rec or seat) else "ABSENT_FROM_STATUS",
            "note": f"{rid} ruling={ruling} last_attested_at={last_at} seq={last_seq}",
            "present": bool(rec or seat),
        })
    return preds


def triad_status(bind: dict, measured_at: str) -> dict:
    return triad_preds(bind, measured_at)[0]


def s12_binding(bind: dict, measured_at: str) -> list[dict]:
    p = Path(bind["worktree"]) / ".sector12/registries/active-binding.json"
    preds = []
    if not p.is_file():
        return [probe_file({"name": "active_binding", "in": "worktree", "rel": ".sector12/registries/active-binding.json", "required": True}, bind, measured_at)]
    data = json.loads(p.read_text())
    preds.append({
        "name": "bindingState",
        "value": str(data.get("bindingState") or "UNMEASURED"),
        "path": str(p),
        "sha256": _sha256_file(p),
        "bytes": p.stat().st_size,
        "measured_at": measured_at,
        "present": True,
        "search_scope": [str(p.parent)],
        "positive_control": {"path": str(p), "present": True},
    })
    audit = (data.get("openIndependentDifferential") or {}).get("auditResult")
    if audit:
        preds.append({
            "name": "auditResult",
            "value": str(audit),
            "path": str(p),
            "sha256": None,
            "bytes": None,
            "measured_at": measured_at,
            "present": True,
            "search_scope": [str(p)],
            "positive_control": {"path": str(p), "present": True},
        })
    canary = ((data.get("openIndependentDifferential") or {}).get("separatelyOpen") or {})
    if canary.get("state"):
        preds.append({
            "name": "real_world_canary",
            "value": str(canary.get("state")),
            "path": (canary.get("executedReceipt") or {}).get("path"),
            "sha256": (canary.get("executedReceipt") or {}).get("sha256"),
            "bytes": None,
            "measured_at": measured_at,
            "present": True,
            "search_scope": [str(p), str(Path(bind["worktree"]) / ".context/g0")],
            "positive_control": {"path": str(p), "present": True},
        })
    preds.append({
        "name": "sector_green",
        "value": "NOT_GREEN",
        "path": str(p),
        "sha256": None,
        "bytes": None,
        "measured_at": measured_at,
        "present": True,
        "search_scope": [str(p)],
        "positive_control": {"path": str(p), "present": True},
        "note": "Binding and canary are not Sector 12 GREEN. Tower does not claim GREEN.",
    })
    verify_dir = Path(bind["worktree"]) / ".agng/state/a0/s12"
    verify_hits = sorted(verify_dir.glob("A0_S12_PACKAGE_VERIFIED_*.json")) if verify_dir.is_dir() else []
    if verify_hits:
        vp = verify_hits[-1]
        try:
            vdata = json.loads(vp.read_text(encoding="utf-8"))
        except Exception:
            vdata = {}
        preds.append({
            "name": "package_verify",
            "value": str(vdata.get("state") or vdata.get("terminal") or "UNMEASURED"),
            "path": str(vp),
            "sha256": _sha256_file(vp),
            "bytes": vp.stat().st_size,
            "measured_at": measured_at,
            "present": True,
            "search_scope": [str(verify_dir)],
            "positive_control": {"path": str(vp), "present": True},
            "note": "Candidate-not-active ≠ GREEN. Do not stamp APPROVED_ACTIVE.",
        })
    return preds


def derive_state(sec: dict, preds: list[dict], holds_apply: list[str]) -> tuple[str, str | None]:
    sid = sec["id"]
    by = {p["name"]: p for p in preds}
    if sec.get("parked") or sec.get("measure") is False:
        return "PARKED_NO_PROBE", None
    if sid == "S12A":
        md = by.get("machine_def")
        if md and md.get("value") == "PRESENT" and (md.get("sha256") or "").startswith("50cce1f3"):
            return "GREEN_HELD_NO_REMINT", "hold; no remint; no unblocked successor invented"
        if md and md.get("value") == "ABSENT":
            return "MACHINE_DEF_ABSENT", "file machine definition; do not remint terminals"
        return f"MACHINE_DEF_{md.get('value') if md else 'UNMEASURED'}", "re-measure machine-def"
    if sid == "S12":
        audit = (by.get("auditResult") or {}).get("value")
        canary = (by.get("real_world_canary") or {}).get("value")
        verify = (by.get("package_verify") or {}).get("value")
        bits = ["NOT_GREEN"]
        if audit:
            bits.append(f"audit={audit}")
        if verify:
            bits.append(f"package_verify={verify}")
        elif canary:
            bits.append(f"canary={canary}")
        nxt = (
            "package verify CANDIDATE_NOT_ACTIVE; sector_green=false; do not stamp APPROVED_ACTIVE"
            if verify
            else "REAL_WORLD_CANARY / package-verify residual owned by M-G0"
        )
        return "; ".join(bits), nxt
    if sid == "S13":
        wt = (by.get("worktree_pubkey") or {}).get("value")
        se = (by.get("sealed_pubkey") or {}).get("value")
        prov = (by.get("provision_scope") or {}).get("value")
        live = (by.get("live") or {}).get("value") or "NOT_LIVE"
        if live == "LIVE":
            return (
                f"LIVE; worktree_signer={wt}; sealed_signer={se}; provision={prov}",
                "G0 may run P9; S13B CERG decoupled; do not restart Path-1",
            )
        return (
            f"{live}; worktree_signer={wt}; sealed_signer={se}; provision={prov}",
            "existing-root provision ABSENT; Gate 4 remains BLOCKED; do not claim LIVE",
        )
    if sid == "S13B":
        # Zip PRESENT is predicate 01 only. Capsules are not assets.
        # 07 BLOCKED is the honest prefix; 08 is not implied.
        prefix = (by.get("s13b_prefix") or {}).get("value")
        nxt = (by.get("s13b_next_act") or {}).get("value")
        if prefix:
            return str(prefix), str(nxt) if nxt else None
        z = by.get("archive_zip") or {}
        arch = z.get("value")
        if arch == "PRESENT" or (z.get("sha256") or "").startswith("fd83c55d"):
            return "STAGED_01", "next: S13B-02"
        if arch == "ABSENT":
            return "ABSENT_ARCHIVE", "stage/verify"
        return "ABSENT_ARCHIVE", "stage/verify"
    if sid == "S13A":
        live = (by.get("s13a_live") or {}).get("value") or "NOT_LIVE"
        pkg_present = (by.get("s13a_package") or {}).get("value") == "PRESENT" or (
            by.get("package_dir") or {}
        ).get("present")
        if pkg_present:
            return (
                f"ROUTING_PACKAGE_PRESENT; {live}; admitted=false",
                "admitted=false; SWAP_FENCE_HOLDS; dest may exist; do not admit; Gate4 not lifted",
            )
        return "S13A_PACKAGE_ABSENT", "restore agng-sector13a package; do not invent LIVE"
    if sid == "S16":
        if (by.get("package_dir") or {}).get("present"):
            return (
                "PACKAGE_PRESENT_NOT_104_OF_104",
                "do not claim ALL_104_TERMINAL_GREEN from package presence",
            )
        return "S16_PACKAGE_ABSENT", "restore sector16 package"
    if sid == "S17":
        if (by.get("package_dir") or {}).get("present"):
            return (
                "PACKAGE_PRESENT_INFERENCE_CLASS_NOT_GREEN",
                "7B pin / swap fence still bind; do not invent green",
            )
        return "S17_PACKAGE_ABSENT", "restore sector17 package"
    if sid == "S13C":
        if (by.get("package_dir") or {}).get("present"):
            return (
                "CONTROLS_SOT_PRESENT_HOLDOUT_BINDS",
                "seven controls + mutex + 24GB host SoT; do not invent evidence_class; S13B-07 binds",
            )
        return "S13C_PACKAGE_ABSENT", "restore S13C controls/mutex/host package"
    if sid == "S25":
        if not (by.get("package_dir") or {}).get("present"):
            return "S25_PACKAGE_ABSENT", "restore S25 Incoming package"
        # Owner GREENLIGHT adopts SoT LOOK process; package.green stays false (not actuator).
        unparked = False
        try:
            import json as _json
            from pathlib import Path as _P
            cpath = _P(str((by.get("package_dir") or {}).get("path") or "")) / "config/incoming.v1.json"
            if cpath.is_file():
                cc = _json.loads(cpath.read_text(encoding="utf-8"))
                unparked = cc.get("unparked") is True and cc.get("admitted") is True and cc.get("green") is False
        except Exception:
            unparked = False
        if unparked:
            return (
                "INCOMING_GREENLIT_LOOK_ONLY",
                "Owner-GREENLIT; look first; inbox historical; package.green stays false",
            )
        return (
            "INCOMING_PACKAGE_PRESENT_NOT_GREEN",
            "incoming is present; inbox is historical; do not invent green",
        )
    if sid == "S14.2":
        rd = by.get("package_readme") or by.get("s142_adopt")
        if (by.get("s142_adopt") or {}).get("value") == "CANDIDATE_NOT_ADOPTED":
            return "PACKAGE_VERIFIED_CANDIDATE_NOT_ADOPTED", "Owner wave lane M-G4; do not treat RASe literary aporias as this sector"
        if (by.get("package_readme") or {}).get("present"):
            return "PACKAGE_ON_DISK_NOT_ADOPTED", "adoption is Owner/M-G4; tower does not adopt"
        return "PACKAGE_UNMEASURED", "measure WORKFLOWS charter"
    if sid == "S02":
        t = (by.get("triad_state") or by.get("triad_status") or {}).get("value")
        mini_ok = all(
            (by.get(n) or {}).get("value") == "true"
            for n in ("m_a0_current", "m_c0_current", "m_g0_current")
        )
        if mini_ok:
            return "TRIAD_GREEN", None
        panes_live = _mini_panes_live()
        if panes_live:
            return (
                f"TRIAD_{t}",
                f"attest on live panes only ({','.join(panes_live)}); rouse Mini until M-A0/M-C0/M-G0 current",
            )
        return (
            f"TRIAD_{t}",
            "Mini panes ABSENT on bound worktree — do not invent attest targets; fix Agentastic WT/panes first",
        )
    if sid == "S03":
        live = (by.get("path1_live") or {}).get("value") or "NOT_LIVE"
        if live == "LIVE":
            return (
                "PATH1_LIVE; A0 stamp present",
                "do not restart aen-path1d; do not spend another one-shot; HOLDs still bind",
            )
        return "PERMIT_FILES_SEE_PREDICATES; Path-1 not started", "HOLDs bind; do not spend one-shot on red P2 without Owner"
    if sid == "S04":
        return "HOLD_BINDS", "Owner HOLD"
    if holds_apply:
        return "HOLD_OR_UNMEASURED_PACKAGE", None
    pkg = next((p for p in preds if p["name"] in ("package_dir", "package_readme", "topology_hosts") and p.get("present")), None)
    if pkg:
        return "PACKAGE_OR_SOURCE_PRESENT_NOT_GREEN", None
    if not (sec.get("files") or []) and not (sec.get("special") or []):
        return "PARKED_NO_PROBE", "add probes or park sector"
    return "UNMEASURED_OR_NO_PACKAGE", None


def special_preds(sec: dict, bind: dict, measured_at: str) -> list[dict]:
    out = []
    for sp in sec.get("special") or []:
        if sp == "triad_status":
            out.extend(triad_preds(bind, measured_at))
        elif sp == "s12_binding":
            out.extend(s12_binding(bind, measured_at))
        elif sp == "generate_hold":
            from holds import generate_hold_pred

            out.append(generate_hold_pred(measured_at))
        elif sp == "s12a_hold":
            out.append({
                "name": "no_remint",
                "value": "HOLD_BINDS",
                "path": str(HOME / "state/HOLDS.json"),
                "sha256": None,
                "bytes": None,
                "measured_at": measured_at,
                "present": True,
                "search_scope": [str(HOME / "state/HOLDS.json")],
                "positive_control": {"path": str(HOME / "state/HOLDS.json"), "present": True},
            })
        elif sp == "provision_scope":
            rec = HOME / "receipts/GBOTAR0_EXISTING_ROOT_PROVISION_ABSENT.20260901T2017ET.v1.md"
            stamp = _find_s13_live_stamp(bind)
            if stamp is not None:
                prov_val = "EXISTING_ROOT_D1A_ONLY_NOT_S13_STOP"
                prov_note = "D1A-only; superseded as S13 Gate-4 stop by A0 admit + LIVE_SECTOR13 stamp"
            else:
                prov_val = "EXISTING_ROOT_MIGRATE_ABSENT" if rec.is_file() else "UNMEASURED"
                prov_note = "ErrRootExists; Gate 4 remains BLOCKED. Not LIVE."
            out.append({
                "name": "provision_scope",
                "value": prov_val,
                "path": str(rec),
                "sha256": _sha256_file(rec) if rec.is_file() else None,
                "bytes": rec.stat().st_size if rec.is_file() else None,
                "measured_at": measured_at,
                "present": rec.is_file(),
                "search_scope": [str(HOME / "receipts")],
                "positive_control": {"path": str(HOME / "INDEX.md"), "present": True},
                "note": prov_note,
            })
        elif sp == "s13a_routing":
            pkg = Path(bind["worktree"]) / (
                "WORKFLOWS/agng-sector13a-rldlomlan-generation-routing-v1.0.0"
            )
            bind_host = pkg / "scripts/bind-host.mjs"
            seated = pkg / "SEATED_AS_ROW_24.md"
            out.append({
                "name": "s13a_package",
                "value": "PRESENT" if pkg.is_dir() else "ABSENT",
                "path": str(pkg),
                "sha256": None,
                "bytes": None,
                "measured_at": measured_at,
                "present": pkg.is_dir(),
                "search_scope": [str(pkg.parent)],
                "positive_control": {"path": str(pkg), "present": pkg.is_dir()},
                "note": "S13A Routing Contract package — not LIVE",
            })
            out.append({
                "name": "s13a_bind_host",
                "value": "PRESENT_DIAGNOSTIC" if bind_host.is_file() else "ABSENT",
                "path": str(bind_host),
                "sha256": _sha256_file(bind_host) if bind_host.is_file() else None,
                "bytes": bind_host.stat().st_size if bind_host.is_file() else None,
                "measured_at": measured_at,
                "present": bind_host.is_file(),
                "search_scope": [str(bind_host.parent)],
                "positive_control": {"path": str(bind_host), "present": bind_host.is_file()},
                "note": "admitted stays false / token null until Owner admits — do not invent LIVE",
            })
            out.append({
                "name": "s13a_live",
                "value": "NOT_LIVE",
                "path": str(seated),
                "sha256": None,
                "bytes": None,
                "measured_at": measured_at,
                "present": seated.is_file(),
                "search_scope": [str(pkg)],
                "positive_control": {"path": str(seated), "present": seated.is_file()},
                "note": "Seated row 24 ≠ LIVE stamp",
            })
        elif sp == "s13_live":
            stamp = _find_s13_live_stamp(bind)
            if stamp is not None:
                out.append({
                    "name": "live",
                    "value": "LIVE",
                    "path": str(stamp),
                    "sha256": _sha256_file(stamp),
                    "bytes": stamp.stat().st_size,
                    "measured_at": measured_at,
                    "present": True,
                    "search_scope": [str(stamp.parent), "A0 stamp; tower does not stamp LIVE"],
                    "positive_control": {"path": str(stamp), "present": True},
                    "note": "A0 LIVE_SECTOR13 stamp present. Tower did not stamp.",
                })
            else:
                out.append({
                    "name": "live",
                    "value": "NOT_LIVE",
                    "path": None,
                    "sha256": None,
                    "bytes": None,
                    "measured_at": measured_at,
                    "present": True,
                    "search_scope": ["tower does not stamp LIVE"],
                    "positive_control": {"path": str(HOME / "state/HOLDS.md"), "present": True},
                })
        elif sp == "s142_adopt":
            readme = Path(bind["worktree"]) / "WORKFLOWS/agng-sector14-2-aporia-resolution-charter-v1.0.0/README.md"
            val = "UNMEASURED"
            if readme.is_file():
                t = readme.read_text(encoding="utf-8", errors="replace")
                if "CANDIDATE_NOT_ADOPTED" in t:
                    val = "CANDIDATE_NOT_ADOPTED"
                else:
                    val = "README_PRESENT_STATUS_UNPARSED"
            out.append({
                "name": "s142_adopt",
                "value": val,
                "path": str(readme),
                "sha256": _sha256_file(readme) if readme.is_file() else None,
                "bytes": readme.stat().st_size if readme.is_file() else None,
                "measured_at": measured_at,
                "present": readme.is_file(),
                "search_scope": [str(readme.parent)],
                "positive_control": {"path": str(readme.parent), "present": readme.parent.is_dir()},
                "note": "RASe literary aporias under .context/aphorism-14-run are a different object.",
            })
        elif sp == "path1_live":
            stamp = _find_path1_live_stamp(bind)
            if stamp is not None:
                out.append({
                    "name": "path1_live",
                    "value": "LIVE",
                    "path": str(stamp),
                    "sha256": _sha256_file(stamp),
                    "bytes": stamp.stat().st_size,
                    "measured_at": measured_at,
                    "present": True,
                    "search_scope": [str(stamp.parent), "A0 stamp; tower does not stamp LIVE"],
                    "positive_control": {"path": str(stamp), "present": True},
                    "note": "A0 PATH1_VALUE_THREE_DOMAIN_LIVE_AND_GREEN present. Tower did not stamp.",
                })
            else:
                out.append({
                    "name": "path1_live",
                    "value": "NOT_LIVE",
                    "path": None,
                    "sha256": None,
                    "bytes": None,
                    "measured_at": measured_at,
                    "present": True,
                    "search_scope": ["tower does not stamp LIVE"],
                    "positive_control": {"path": str(HOME / "state/HOLDS.md"), "present": True},
                })
        elif sp == "s13b_parent":
            stamp = _find_s13_live_stamp(bind)
            out.append({
                "name": "cerg_s13_coupling",
                "value": "DECOUPLED",
                "path": None,
                "sha256": None,
                "bytes": None,
                "measured_at": measured_at,
                "present": True,
                "search_scope": ["Owner ruling: CERG WRITE_FORWARD ≠ S13 LIVE gate"],
                "positive_control": {"path": str(HOME / "config/probes/SECTORS_20.PROBES.json"), "present": True},
                "note": (
                    "S13 LIVE is A0-stamped; CERG remains decoupled."
                    if stamp is not None
                    else "S13 LIVE remains NOT_LIVE; CERG prep/verify is not blocked by that fact."
                ),
            })
        elif sp == "s13b_ladder":
            from assets import measure_s13b_ladder  # type: ignore

            wt = Path(bind.get("worktree") or "")
            ladder = measure_s13b_ladder(HOME, wt)
            ladder_path = HOME / "state/assets/S13B.json"
            for name, val in (
                ("s13b_prefix", ladder.get("prefix")),
                ("s13b_blocker", ladder.get("blocker") or "none"),
                ("s13b_next_act", ladder.get("next_act")),
                ("s13b_digest", ladder.get("digest")),
            ):
                out.append({
                    "name": name,
                    "value": val,
                    "path": str(ladder_path) if ladder_path.is_file() else None,
                    "sha256": ladder.get("digest") if name == "s13b_digest" else None,
                    "bytes": None,
                    "measured_at": measured_at,
                    "present": True,
                    "search_scope": [".agng/state/{a0,c0,g0,owner}/s13b", "receipts", "inbox-outbox"],
                    "positive_control": {"path": str(ladder_path), "present": ladder_path.is_file()},
                    "note": "WF_CAPSULE ignored · 07 BLOCKED is honest prefix",
                })
    return out


def measure(force: bool = True, *, read_only: bool = False) -> dict:
    bind = load_bind()
    probespec = load_probes()
    from holds import applied_labels, load_holds_registry, write_holds_md

    registry = load_holds_registry()
    if not read_only:
        write_holds_md(registry)
    holds = load_holds()
    measured_at = _iso()
    rows = []
    for sec in probespec["sectors"]:
        preds = []
        seen = set()
        if not (sec.get("parked") or sec.get("measure") is False):
            for fs in sec.get("files") or []:
                pred = probe_file(fs, bind, measured_at)
                preds.append(pred)
                seen.add(pred["name"])
            for pred in special_preds(sec, bind, measured_at):
                if pred["name"] in seen and pred["name"] == "active_binding":
                    continue
                preds.append(pred)
                seen.add(pred["name"])
        hold_hit = applied_labels(sec, registry)
        state, nxt = derive_state(sec, preds, hold_hit)
        row = {
            "id": sec["id"],
            "name": sec["name"],
            "lane_10map": sec.get("lane_10map"),
            "package": sec.get("package_relpath"),
            "package_relpath": sec.get("package_relpath"),
            "map_b_folder": sec.get("map_b_folder"),
            "parked": bool(sec.get("parked") or sec.get("measure") is False),
            "state": state,
            "measured_at": measured_at,
            "holds": sec.get("holds") or [],
            "holds_applied": hold_hit,
            "next_act": nxt,
            "next_act_owner": sec.get("next_act_owner"),
            "predicates": preds,
            "source_measure_digest": "",  # filled after
        }
        if sec["id"] == "S13B":
            byp = {p["name"]: p for p in preds}
            row["ladder_prefix"] = (byp.get("s13b_prefix") or {}).get("value")
            row["ladder_blocker"] = (byp.get("s13b_blocker") or {}).get("value")
            row["ladder_digest"] = (byp.get("s13b_digest") or {}).get("value")
            try:
                from reconcile import persist_reconcile_digest  # type: ignore

                if not read_only:
                    persist_reconcile_digest(
                        HOME,
                        "S13B",
                        prefix=row.get("ladder_prefix") or state,
                        blocker=row.get("ladder_blocker") or "",
                        digest=row.get("ladder_digest") or "",
                        next_act=nxt,
                    )
            except Exception:
                pass
        rows.append(row)
    payload = {
        "schema": "gbotar0.measure/1.1",
        "measured_at": measured_at,
        "timezone": bind.get("timezone"),
        "worktree": bind["worktree"],
        "sealed_node_home": bind["sealed_node_home"],
        "extra_roots": bind.get("extra_roots") or [],
        "ttl_seconds": bind.get("measure_ttl_seconds", 900),
        "reuse": False,
        "holds_owner_authored": holds,
        "holds_sot": "state/HOLDS.json",
        "conveysNoNewAuthority": True,
        "notActivation": True,
        "notProductGreen": True,
        "rows": rows,
    }
    try:
        from inboxes import measure_inboxes, write_inboxes

        inbox = measure_inboxes(bind["worktree"], measured_at)
        if not read_only:
            write_inboxes(inbox, HOME)
        payload["inbox"] = {
            "ready_total": inbox.get("ready_total"),
            "owner_inject_ready_total": inbox.get("owner_inject_ready_total"),
            "morn_ready_total": inbox.get("morn_ready_total"),
            "incoming_total": inbox.get("incoming_total"),
            "incoming_fresh_24h_total": inbox.get("incoming_fresh_24h_total"),
            "addressed_fresh_24h_total": inbox.get("addressed_fresh_24h_total"),
            "addressed_lanes": inbox.get("addressed_lanes"),
            "ready_lanes": inbox.get("ready_lanes"),
            "inject_ready_lanes": inbox.get("inject_ready_lanes"),
            "do_now_pin_law": inbox.get("do_now_pin_law"),
            "path": "state/inbox/LATEST.json",
        }
    except Exception as e:
        payload["inbox"] = {"error": str(e)}
    from measure.semantic import finalize_measure

    return finalize_measure(payload)


def write_measure(payload: dict) -> Path:
    dest = HOME / "state/measure"
    dest.mkdir(parents=True, exist_ok=True)
    (HOME / "state/sectors/rows").mkdir(parents=True, exist_ok=True)
    (HOME / "state/blockers").mkdir(parents=True, exist_ok=True)
    latest = dest / "LATEST.json"
    latest.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    ts = datetime.fromisoformat(payload["measured_at"]).astimezone(ET).strftime("%Y%m%dT%H%MET")
    runp = dest / "runs" / f"{ts}.json"
    runp.parent.mkdir(parents=True, exist_ok=True)
    runp.write_text(latest.read_text(), encoding="utf-8")
    for r in payload["rows"]:
        (HOME / "state/sectors/rows" / f"{r['id']}.json").write_text(json.dumps(r, indent=2) + "\n", encoding="utf-8")
    return latest


def latest_age_seconds() -> float | None:
    p = HOME / "state/measure/LATEST.json"
    if not p.exists():
        return None
    d = json.loads(p.read_text())
    try:
        t = datetime.fromisoformat(d["measured_at"])
        if t.tzinfo is None:
            t = t.replace(tzinfo=ET)
        return (_now_et() - t.astimezone(ET)).total_seconds()
    except Exception:
        return None


def load_latest() -> dict | None:
    p = HOME / "state/measure/LATEST.json"
    if not p.exists():
        return None
    return json.loads(p.read_text())


def annotate_reuse(payload: dict | None, reused: bool, age: float | None, ttl: int) -> dict | None:
    if not payload:
        return payload
    payload = dict(payload)
    payload["reuse"] = reused
    payload["age_s"] = None if age is None else round(age, 1)
    payload["ttl_seconds"] = ttl
    return payload


def ensure_fresh(ttl: int | None = None) -> dict:
    """Cheap render path. May reuse LATEST within TTL. Bare `measure` does not use this."""
    bind = load_bind()
    ttl = ttl if ttl is not None else int(bind.get("measure_ttl_seconds", 900))
    age = latest_age_seconds()
    if age is None or age > ttl:
        payload = measure()
        write_measure(payload)
        return annotate_reuse(payload, False, 0.0, ttl)
    return annotate_reuse(load_latest(), True, age, ttl)
