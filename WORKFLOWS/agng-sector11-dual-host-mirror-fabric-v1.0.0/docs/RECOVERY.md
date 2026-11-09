# Recovery and rollback

## Link loss

Leave the signed envelope in the outbox. Do not create a new message ID merely
because SSH timed out. Re-send the exact canonical bytes. An exact replay is
acknowledged idempotently; a divergent replay with the same ID is quarantined.

## Air unavailable

Mark the Air pair unavailable and continue the task on Mini only if the existing
custody owner explicitly reassigns it. Absence is not implicit reassignment.

## Mini unavailable

Air stops canonical forwarding and preserves results locally. It never promotes
itself, publishes, approves, or points external systems at the replica.

## Stale Agentastic session

Stop the watcher for that host. Re-run live instance/session proof and create a
successor host binding/topology. Never edit a terminal UUID inside an admitted
topology. A new topology requires new endpoint keys or an explicit key rollover
binding, trust registry, and activation.

## Stale base commit

Do not apply the Air patch automatically. Rebase/recompute in a new task capsule
or have Mini perform a three-way review in an isolated worktree. Record the
original result unchanged under WRITE_FORWARD.

## Compromised endpoint or SSH key

Suspend activation, disable the SSH key, stop launchd watchers, retain spools,
rotate the affected endpoint key, publish a successor trust registry through
AEN, and only then reactivate. Deleting receipts is forbidden.

## Full rollback

Unload the two Sector 11 launch agents, disable the dedicated relay SSH key, and
set the activation record aside as superseded. This returns execution to the
independent-host state. It does not alter source history, AEN publications,
Sector 9, Sector 10, or preserved capsules.
