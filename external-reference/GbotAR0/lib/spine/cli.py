"""gbotar0 look <spine-verb>. Looks default. Owner-hops need --word and --act."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
HOME = HERE.parents[1]
sys.path.insert(0, str(HOME / "lib"))

from spine.cursor import load_cursor, measure_cursor, pin_next_exact  # noqa: E402
from spine.grammar import classify_utterance  # noqa: E402
from spine.hold_lift import hold_lift  # noqa: E402
from spine.ingest import ingest_lane_report  # noqa: E402
from spine.playables import run_capp0_courier, run_every_end, run_wave_track  # noqa: E402
from spine.receipt_join import receipt_join  # noqa: E402
from spine.stamp_binding import stamp_binding  # noqa: E402
from spine.watch_card import watch_card  # noqa: E402


def _print(obj: object) -> None:
    print(json.dumps(obj, indent=2, default=str))


def _flag(argv: list[str], name: str) -> bool:
    return name in argv


def _opt(argv: list[str], name: str) -> str:
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            return argv[i + 1]
    return ""


def _rest_text(argv: list[str]) -> str:
    skip = {"--file", "--path", "--word", "--end", "--ics-ic", "--expect", "--key", "--spine"}
    out: list[str] = []
    i = 0
    while i < len(argv):
        if argv[i] in skip:
            i += 2
            continue
        if argv[i] in {"--act", "--standing", "--list"}:
            i += 1
            continue
        out.append(argv[i])
        i += 1
    return " ".join(out)


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] in {"-h", "--help"}:
        print(
            "look ingest-lane-report|watch-card|receipt-join|classify|wave-track|"
            "stamp-binding|hold-lift|capp0-courier|every-end|cursor"
        )
        return 0 if argv else 2
    cmd = argv[0].strip().lower().replace("_", "-")
    rest = argv[1:]
    act = _flag(rest, "--act")
    rec: dict[str, Any]
    if cmd in {"ingest-lane-report", "ingest"}:
        rec = ingest_lane_report(
            _rest_text(rest),
            path=_opt(rest, "--file") or None,
            pin_path=_opt(rest, "--path") or None,
        )
    elif cmd in {"watch-card", "watchcard"}:
        rec = watch_card(_opt(rest, "--key") or (rest[0] if rest and not rest[0].startswith("-") else ""))
    elif cmd in {"receipt-join", "receiptjoin"}:
        paths = [a for a in rest if not a.startswith("-") and a != _opt(rest, "--expect")]
        expects = _opt(rest, "--expect").split(",") if _opt(rest, "--expect") else []
        rec = receipt_join(paths, expects=expects)
    elif cmd in {"classify", "utterance"}:
        rec = classify_utterance(_rest_text(rest) or _opt(rest, "--word"))
    elif cmd in {"wave-track", "wavetrack"}:
        rec = run_wave_track()
    elif cmd in {"stamp-binding", "stampbinding"}:
        rec = stamp_binding(
            word=_opt(rest, "--word") or _rest_text(rest),
            end_id=_opt(rest, "--end"),
            path=_opt(rest, "--file") or None,
            ics_ic=_opt(rest, "--ics-ic") or "Owner",
            standing=_flag(rest, "--standing"),
            act=act,
        )
    elif cmd in {"hold-lift", "holdlift"}:
        rec = hold_lift(word=_opt(rest, "--word") or _rest_text(rest), hold_id=_opt(rest, "--end"), act=act)
    elif cmd in {"capp0-courier", "capp0courier"}:
        rec = run_capp0_courier(act=act, key=_opt(rest, "--key") or _opt(rest, "--file") or (rest[0] if rest else ""))
    elif cmd in {"every-end", "everyend"}:
        rec = run_every_end(key=_opt(rest, "--key"))
    elif cmd in {"cursor", "spine-cursor"}:
        if _opt(rest, "--next"):
            rec = pin_next_exact(_opt(rest, "--next")) or {"ok": False, "sentence": "no cursor"}
        else:
            rec = measure_cursor() or load_cursor() or {"ok": False, "sentence": "no spine cursor"}
    else:
        print(f"unknown spine look: {cmd}", file=sys.stderr)
        return 2
    _print(rec)
    sentence = rec.get("sentence")
    if sentence:
        print(sentence, file=sys.stderr)
    return 0 if rec.get("ok") is not False else 1


if __name__ == "__main__":
    raise SystemExit(main())
