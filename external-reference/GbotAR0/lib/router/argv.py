"""Hard argv parse for `gbotar0 route inject` — flags never become predicates."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Sequence


KNOWN_FLAGS = frozenset(
    {
        "--commit",
        "-c",
        "--body",
        "-b",
        "--help",
        "-h",
        "help",
        "--json",
        "--tty",
        "--update",
        "--no-screen",
        "--dry-run",
    }
)


@dataclass(frozen=True)
class InjectArgv:
    predicate_id: str | None
    commit: bool
    body_path: Path | None
    help_requested: bool
    errors: tuple[str, ...]

    @property
    def ok(self) -> bool:
        return not self.errors and bool(self.predicate_id) and not self.help_requested


def parse_inject_argv(argv: Sequence[str]) -> InjectArgv:
    """Accept PRED [--commit] [--body FILE] in any flag/position order.

    Rejects flag-looking predicates and unknown flags. Does not invent a send.
    """
    errors: list[str] = []
    commit = False
    body_path: Path | None = None
    pred: str | None = None
    help_requested = False
    i = 0
    args = list(argv)
    while i < len(args):
        a = args[i]
        if a in ("-h", "--help", "help"):
            help_requested = True
            i += 1
            continue
        if a in ("--commit", "-c"):
            commit = True
            i += 1
            continue
        if a in ("--body", "-b"):
            if i + 1 >= len(args):
                errors.append("--body requires a FILE path")
                i += 1
                continue
            body_path = Path(args[i + 1])
            i += 2
            continue
        if a == "--":
            # Remainder are positional only
            for b in args[i + 1 :]:
                if b.startswith("-"):
                    errors.append(f"flag after -- not allowed: {b!r}")
                elif pred is None:
                    pred = b
                else:
                    errors.append(f"unexpected extra positional: {b!r}")
            break
        if a.startswith("-"):
            errors.append(f"unknown flag: {a!r}")
            i += 1
            continue
        if pred is None:
            pred = a
        else:
            errors.append(f"unexpected extra positional: {a!r}")
        i += 1

    if help_requested:
        return InjectArgv(None, commit, body_path, True, tuple(errors))
    if pred is None:
        errors.append("predicate_id required")
    elif pred.startswith("-"):
        errors.append(f"predicate_id looks like a flag: {pred!r}")
        pred = None
    return InjectArgv(pred, commit, body_path, False, tuple(errors))


def inject_script_argv(script: Path, role: str, tty_path: Path) -> list[str]:
    """Allowlisted Agentastic inject argv only. Never forwards user flags.

    Script uses --role/--file; underlying `dev send` stays positional (no --).
    """
    return [
        str(script),
        "--role",
        str(role),
        "--file",
        str(tty_path),
        "--no-screen",
    ]


__all__ = [
    "InjectArgv",
    "KNOWN_FLAGS",
    "inject_script_argv",
    "parse_inject_argv",
]
