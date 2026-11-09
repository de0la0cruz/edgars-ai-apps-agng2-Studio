"""Speak only these. Silence if moving."""

SPEAK = ("stall", "gate", "green-claim", "auth", "holdout", "expired", "land-fail", "spooled", "write-due", "STOP")
SILENCE_STATES = ("moving", "green", "land-rollup", "look-complete", "skipped")
OWNER_STOPS = ("owner-gate", "owner-mark", "owner-handoff", "owner-yes-no")


def addressed_tail(detail: str = "") -> str:
    """LOOK annotation only. Never an escalate word."""
    raw = (detail or "").strip()
    return f"addressed {raw}" if raw else ""


def line(state: str, *, detail: str = "") -> str:
    """One speak line, or silence."""
    key = (state or "").strip().lower()
    if key in SILENCE_STATES or key in {"silence", "moving"}:
        return ""
    if key in OWNER_STOPS:
        return f"STOP {key}" + (f" {detail}" if detail else "")
    if key == "stop":
        return "STOP" + (f" {detail}" if detail else "")
    if key == "spooled":
        return "spooled → tty-inject --act" + (f" {detail}" if detail else "")
    if key == "write-due":
        return "typed → write-inject --act" + (f" {detail}" if detail else "")
    if key == "expired":
        return "EXPIRED" + (f" {detail}" if detail else "") + " · not in-flight · triad-fire --act"
    if key in SPEAK:
        return key + (f" {detail}" if detail else "")
    if key in {"dirty", "dirty-unrelated"}:
        return "STOP dirty-unrelated"
    if key == "triad-land-fail":
        return "land-fail"
    return "STOP" + (f" {key}" if key else "") + (f" {detail}" if detail else "")
