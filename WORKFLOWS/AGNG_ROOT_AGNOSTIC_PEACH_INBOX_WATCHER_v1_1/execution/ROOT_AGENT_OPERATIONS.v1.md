# Root-agent operations

These commands are invoked by the already-authenticated resident root agent. The watcher itself never invokes them from message content.

## Verify and drain

```text
node <package>/bin/verify-package.mjs --package-root <package>
node <package>/bin/manage-flat-inbox-ingress.mjs --config <root-config> --baseline
node <package>/bin/peach-watcher.mjs --config <root-config> --once
```

The baseline is create-once and records existing flat JSON files without replay. Run it only after briefly stopping the prior watcher and freezing legacy flat publishers. To inspect the compatibility bridge without starting the service:

```text
node <package>/bin/manage-flat-inbox-ingress.mjs \
  --config <root-config> \
  --bridge-once
```

Normal senders use the emitter below. Do not manually copy a full work order into either inbox. A still-needed historical flat item is reissued by its authorized sender; it is not promoted in place.

## Claim the highest-priority ready item

```text
node <package>/bin/claim-ready-item.mjs \
  --config <root-config> \
  --execution-id <new-root-agent-execution-id> \
  --lease-seconds 3600
```

The output supplies exact entrypoint and authority paths. Claim is not execution. Reread the exact files and confirm current scope before acting.

## Complete or quarantine the claim

Create a typed `PEACH_EXECUTION_RESULT_REFERENCE` from the template, then:

```text
node <package>/bin/complete-ready-item.mjs \
  --config <root-config> \
  --message-sha256 <claimed-message-sha256> \
  --result-reference <result-reference.json>
```

If an external outcome cannot be proven committed or not committed, use `UNKNOWN_QUARANTINED` with a nonzero unknown-effect reservation. Never retry overlapping work from an expired claim merely because the process restarted.

## Admit an independently verified reply as a dependency

```text
node <package>/bin/admit-result-reference.mjs \
  --config <root-config> \
  --result-reference <peer-result-reference.json> \
  --admission-execution-id <new-verification-execution-id>
```

Only `COMMITTED_TERMINAL` and `NOT_COMMITTED` are dependency-admissible. Waiting, blocked, and unknown results do not unblock successors.

## Emit a PEACH reference

Create the envelope from the draft template, recompute its derived semantic idempotency key, and run:

```text
node <package>/bin/emit-peach-reference.mjs \
  --config <root-config> \
  --envelope <message.json>
```

The destination comes only from the configured peer route. The emitter records the exact bytes in the sender outbox and publishes the recipient ready marker last.

Every `peerInboxRoutes[].incomingAbsolutePath` must end in `/incoming`. A flat route is a configuration failure, not a compatibility mode.

## Render a per-user supervisor

```text
node <package>/bin/render-supervisor.mjs \
  --config <root-config> \
  --node <absolute-node-binary> \
  --watcher <absolute-package>/bin/peach-watcher.mjs \
  --platform <darwin-or-linux> \
  --output-directory <root-local-staging-directory>
```

Rendering is not installation. Verify the rendered bytes before installing them in the root's per-user supervisor domain.
