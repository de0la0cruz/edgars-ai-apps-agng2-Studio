"""Aggressive interview. Make implicit desktop assumptions explicit."""

QUESTIONS: list[dict[str, str]] = [
    {
        "id": "goal",
        "ask": "What exact automation are you adding or changing? Name the routine, sequence, or one command — not a vibe.",
    },
    {
        "id": "desktop_delta",
        "ask": "What just changed on the desktop (host, pane, worktree dirt, Relay bind, Bot plugin, unlock)? What would be a wrong assumption if we ignored that change?",
    },
    {
        "id": "host",
        "ask": "Which host decides? Mini-only GREEN is M-A0/M-C0/M-G0. Air and bare A0/C0/G0 never decide. Confirm you are not waiting on Air.",
    },
    {
        "id": "path",
        "ask": "Is this critical-path spine or slack? ready[] is not CP. If slack, say so — do not promote it.",
    },
    {
        "id": "permanence",
        "ask": "Which hops are permanent (wave/triad-fire/approve/inject), which are reversible LOOK, which only historically mark a receipt? List them.",
    },
    {
        "id": "who_fires",
        "ask": "Who may fire each hop — Owner/Mac, Bot face, or Relay MCP? Name any hop Bot must not name (inject, --unpark, forward, seed, route inject).",
    },
    {
        "id": "class",
        "ask": "Is the name a command, a sequence, a routine, or a coupling? Do not collapse. If attest or wave, which of the split names?",
    },
    {
        "id": "stop",
        "ask": "What is the STOP line? What must not happen (same-text, nine terminals, invent GREEN, treat Mini GREEN as product GREEN, one handoff → lane_wave)?",
    },
    {
        "id": "dirty",
        "ask": "Is the worktree dirty-unrelated? Dirty packages a wave and forbids --unpark. It does not block triad-fire. Confirm.",
    },
    {
        "id": "implicit",
        "ask": "What are you tempted to assume without evidence (pane still LIVE, Bot loaded because doctor passed, last measure = GREEN, INJECTED = DONE)? Say the assumption and kill it.",
    },
]

PROMPT = """GRILL-ME. Explicit context before you write or execute a routine.

You will aggressively interview the Owner. Do not write a new routine, do not fire a named day-cycle, and do not invent hops until the answers are saved as a session in GbotAR0.

Rules:
- One question at a time is allowed, but you must cover every id in the bank.
- Desktop change is the primary failure mode. Make the change explicit.
- Mini-only GREEN. Air never decides.
- ready[] is slack. INJECTED ≠ DONE. MEASURED ≠ GREEN.
- After the brain dump, save the session into the app (`gbotar0 grill-me save` / MCP grill_me).
- Then emit an execution-plan awareness capsule. Highlight permanent hops.
- The capsule is NOT a gate. Do not wait for Owner okay. Do not invent a decide.
- Speak only stall | gate | green-claim | auth | holdout | land-fail | the STOP line when moving. Grill-me itself is LOOK.

"""
