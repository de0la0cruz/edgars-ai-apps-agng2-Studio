"""Four classes. Do not collapse. attest and wave keep their split names."""

KINDS = {
    "command": "one atomic tool. one bounded operation. not a day-cycle. not a pipe.",
    "sequence": "conditional composition. inspect, then decide. not a routine. not a shell pipe.",
    "routine": "named day-cycle fire. there are eight. not extra commands. not a sequence.",
    "coupling": "ad hoc grouping by arity. does not imply routine semantics.",
}

ATTEST = {
    "sequence": "inspect-then-decide. triad_fire only when --act and due.",
    "routine": "named day-cycle fire. no --act gate.",
}

WAVE = {
    "gbotar0 wave": "assignment table. not the 9-lane fire.",
    "routine wave": "9-lane automation day-cycle.",
    "lane-wave": "command / MCP lane_wave. the 9-lane fire.",
}

ROUTINES = ("morning", "steer", "decide", "wave", "pulse", "join", "attest", "close")
SEQUENCES = (
    "orient",
    "recover",
    "repair",
    "gate-check",
    "attest",
    "dispatch",
    "slack",
    "gap",
    "complete",
    "ir-tty",
    "spine-verify",
    "lane-close",
    "write-chase",
    "front-run",
    "spine-advance",
)
COMPACT = ("gap", "complete", "attest")
ARROW = "inspect the preceding result, then decide whether to continue or stop"
