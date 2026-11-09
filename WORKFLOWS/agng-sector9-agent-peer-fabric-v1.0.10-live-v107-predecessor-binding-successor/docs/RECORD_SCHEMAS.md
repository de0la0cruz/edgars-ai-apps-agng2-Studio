# Machine record schemas

## V1.0.7 install receipt binding

`SECTOR9_INSTALL_RECEIPT.peerRegistrySha256` is required and equals SHA-256
over the exact canonical JSON bytes of `registry/peers.v1.json`. Validation
uses strict duplicate-key rejection and regular non-symlink single-link reads,
then matches each C0/A0/G0 registry card digest, public-key digest/bytes, and
loopback peer endpoint. Card digests or peer ports alone never establish A4.

All records use closed JSON objects, canonical UTF-8 serialization, SHA-256,
UTC timestamps, and strict identifiers. Schemas are in `schemas/` and executable
validators are in `src/envelope.mjs` and `src/config.mjs`.

Core records:

- `host-configuration.schema.json`: exact Edgars-Air/worktree/terminal binding;
- `runtime-policy.schema.json`: closed automatic-delivery and authority limits;
- `agent-card.schema.json`: discoverable peer identity/capabilities;
- `context-capsule.schema.json`: one L0–L4 canonical context object;
- `task-envelope.schema.json`: signed, AEN-bound peer task;
- `task-draft.schema.json`: unsigned input accepted by `sign-task`;
- `aen-binding.schema.json`: exact current AEN task/custody reference;
- `result-envelope.schema.json`: compact terminal/result reference;
- `result-pointer.schema.json`: verified return route to the originating root;
- `install-authorization.schema.json`: current AEN install-task readback;
- `install-receipt.schema.json`: exact installed files/process configuration;
- `runtime-lease.schema.json`: bounded batch of one-shot provider permits;
- `invocation-permit-consumption.schema.json`: durable one-shot provider slot;
- `cancellation-request.schema.json`: signed origin request to hold pending AEN
  cancellation readback;
- `runtime-status.schema.json`: compiled local health without AEN overclaim;
- `preferred-transport.schema.json`: three-root/Owner-gated cutover pointer;
- `benchmark-receipt.schema.json`: baseline/candidate evidence and cutover
  decision.
- `root-verification-receipt.schema.json`: one root's post-benchmark,
  six-edge, recovery, permit, memory, and mismatch-zero closure.

Examples are data, never authority. A schema-valid record may still lack
current custody, host reachability, or semantic correctness.
