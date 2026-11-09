# runners/ — Optional Lightweight Helpers

These Python helpers are **optional**. Pure text/CLI agents can fully operate by reading `map/` and `protocol/` files and inspecting terminal / PEACH state. The runners exist only for convenience when a Python environment is available.

## query_map.py
Query the current CRITICAL_MAP.v1.json for a node’s status, join_cardinality, first_blocked_actor, verifier_seat, partial_prework_allowed, and next expected action.

Usage (example):
```
python runners/query_map.py --node T-SUCCESSOR
python runners/query_map.py --blocker
python runners/query_map.py --seat C0-G0
```

## emit_correlated.py
Produce a ready-last packet skeleton with a stable correlation_id, content digest, non-empty .ready line, and attempt metadata. Does **not** perform network/PEACH emission itself; it only prepares the local files for the agent to place into the correct incoming/ route.

## evidence_check.py
Scan a local evidence directory or PEACH incoming/ for presence of ACTION_STARTED / JOIN_READY / CONSUMER_ACTED evidence matching a given correlation_id. Returns the highest proven stage.

## Design Note
Runners must themselves obey fail-closed rules: never invent evidence, never write empty .ready, never claim a stage without re-computable proof. They are assistants, not authorities. The map and protocol remain the source of truth.
