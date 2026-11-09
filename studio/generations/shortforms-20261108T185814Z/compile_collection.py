#!/usr/bin/env python3
"""Validate and compile the three owner-requested Astra Ultra sections."""
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib, json, re, sys, unicodedata

ROOT = Path(__file__).resolve().parent
SPECS = [
    ("maxims", "astra-maxims.txt", "M", "M", 101, "I. 101 MAXIMS"),
    ("apothegms", "astra-apothegms.txt", "C", "A", 666, "II. 666 APOTHEGMS"),
    ("paradoxes", "astra-paradoxes.txt", "P", "P", 999, "III. 999 PARADOXES"),
]

def sha(data):
    return hashlib.sha256(data).hexdigest()

def normalized(text):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text).casefold())

def inspect_sections():
    sections = []
    errors = []
    seen = defaultdict(list)
    for kind, name, prefix, outprefix, expected, title in SPECS:
        path = ROOT / name
        if not path.is_file():
            errors.append({"section": kind, "error": "missing file"})
            continue
        raw = path.read_bytes()
        lines = raw.decode("utf-8").splitlines()
        entries = []
        for line_no, line in enumerate(lines, 1):
            if not line.strip():
                continue
            match = re.fullmatch(re.escape(prefix) + r"(\d{4})\. (.+)", line)
            if not match:
                errors.append({"section": kind, "line": line_no, "error": "invalid format"})
                continue
            ordinal, body = int(match[1]), match[2].strip()
            if not body or any(ord(c) < 32 for c in body):
                errors.append({"section": kind, "id": ordinal, "error": "empty/control text"})
            entries.append((ordinal, body))
            seen[normalized(body)].append(kind + ":" + str(ordinal))
        ordinals = [x[0] for x in entries]
        if ordinals != list(range(1, expected + 1)):
            errors.append({"section": kind, "error": "count or sequence mismatch", "actual": len(entries), "expected": expected})
        words = [len(re.findall(r"\b[\w]+(?:['’][\w]+)?\b", x[1])) for x in entries]
        first_three = Counter(" ".join(re.findall(r"\w+", body.casefold())[:3]) for _, body in entries)
        sections.append({
            "kind": kind, "filename": name, "source_prefix": prefix, "output_prefix": outprefix,
            "expected": expected, "title": title, "entries": entries, "source_sha256": sha(raw),
            "word_count": sum(words), "min_words": min(words, default=0), "max_words": max(words, default=0),
            "repeated_openings": first_three.most_common(8),
        })
    duplicates = [ids for ids in seen.values() if len(ids) > 1]
    if duplicates:
        errors.append({"error": "normalized duplicate bodies", "groups": duplicates})
    return sections, errors

def write_identical_or_new(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        if path.is_symlink() or path.read_bytes() != data:
            raise RuntimeError("Output conflict: " + str(path))
        return
    with path.open("xb") as handle:
        handle.write(data)
    if path.read_bytes() != data:
        raise RuntimeError("Readback mismatch: " + str(path))

def main():
    sections, errors = inspect_sections()
    summary = [{k: v for k, v in s.items() if k != "entries"} for s in sections]
    if errors:
        print(json.dumps({"status": "NOT_READY", "sections": summary, "errors": errors}, indent=2))
        raise SystemExit(2)
    if sum(len(s["entries"]) for s in sections) != 1766:
        raise RuntimeError("Wrong total")
    if "--check-only" in sys.argv:
        print(json.dumps({"status": "COUNT_AND_DUPLICATE_CHECK_PASS", "total": 1766, "sections": summary, "normalized_duplicate_bodies": 0}, indent=2))
        return
    title = "AGNG - 1766 Short Forms - Astra Ultra - " + ROOT.name.removeprefix("shortforms-") + ".txt"
    parts = [
        "• AntiGod_:_NotGod •",
        "AG:NG — 1,766 SHORT FORMS",
        "101 maxims · 666 apothegms · 999 paradoxes",
        "",
        "Written with OpenAI Astra at ultra reasoning.",
        "8 November 2026",
        "",
        "Maxims offer principles of conduct; apothegms condense observations;",
        "paradoxes explore tensions that resist a simple resolution.",
        "A collection of newly composed literary reflections.",
    ]
    for section in sections:
        parts.extend(["", "=" * 64, section["title"], "=" * 64, ""])
        parts.extend(f'{section["output_prefix"]}{number:04d}. {body}' for number, body in section["entries"])
    data = ("\n".join(parts) + "\n").encode("utf-8")
    local = ROOT / title
    desktop = Path("/Users/edgardelacruz/Desktop/agng2/Generations") / title
    icloud = Path("/Users/edgardelacruz/Library/Mobile Documents/com~apple~CloudDocs/AGNG2/Generations") / title
    for destination in (local, desktop, icloud):
        write_identical_or_new(destination, data)
    receipt = {
        "schema": "agng.astra-shortforms.delivery.v1",
        "observed_at_utc": datetime.now(timezone.utc).isoformat(),
        "authoring_model": "gpt-6-astra",
        "reasoning_effort": "ultra",
        "owner_selection": "Use Astra Ultra for all 1,766 items",
        "total": 1766, "normalized_duplicate_bodies": 0, "sections": summary,
        "provider_roles": {"maxims": "OpenAI Astra", "apothegms": "OpenAI Astra", "paradoxes": "OpenAI Astra"},
        "registry_derived": False, "million_essay_run_output": False,
        "utf8_bytes": len(data), "sha256": sha(data),
        "local_path": str(local), "desktop_path": str(desktop), "icloud_path": str(icloud),
        "destination_byte_readbacks": "PASS",
        "icloud_upload": "NOT_YET_OBSERVED",
    }
    receipt_path = ROOT / "collection-receipt.json"
    if receipt_path.exists():
        previous = json.loads(receipt_path.read_text())
        if previous["sha256"] != receipt["sha256"]:
            raise RuntimeError("Receipt conflict")
    else:
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": "SAVED", "total": 1766, "bytes": len(data), "sha256": sha(data), "icloud_path": str(icloud), "desktop_path": str(desktop)}, indent=2))

if __name__ == "__main__":
    main()

