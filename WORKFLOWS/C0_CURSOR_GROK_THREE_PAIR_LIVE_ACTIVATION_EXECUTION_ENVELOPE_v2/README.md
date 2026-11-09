# Three-Pair Live Activation Execution Envelope v2

This package replaces the failed `C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1` delivery as an activation vehicle.

The prior package is retained only as an embedded schema source. Its status, `SCHEMA_SOURCE_PASS_NOT_LIVE_AUTHORITY`, did not establish a handshake, a custody transfer, a live authority guard, or a committed runtime state. Its completion claim is withdrawn for activation purposes.

## What is different

This envelope is a Direct-Owner-authorized execution order. It is not analysis-only and it does not direct the receiving Main Operative Root to stop after producing templates.

It carries both formerly external archives and their checksum sidecars inside `dependencies/`, so the verification gate has no sibling-file dependency. After verification, the receiving root must inspect the target computer, create or wire any missing registries, CAS stores, runtime adapters, provider routes, and receipt emitters, and execute the full three-pair program against actual configured runtimes.

No prior two-pair live state is imported. All three pairs are freshly established in this order:

1. Claude–Cursor
2. Cursor–Codex
3. Cursor–Grok

Only committed authoritative readbacks may establish live state. Documents, archive presence, hashes, planned operations, or an AI statement cannot substitute for those readbacks.

## Owner authorization

Read [OWNER_DIRECT_THREE_PAIR_LIVE_ACTIVATION_AUTHORIZATION.v2.md](OWNER_DIRECT_THREE_PAIR_LIVE_ACTIVATION_AUTHORIZATION.v2.md) first. It records the Owner's instruction that AI is the Owner's execution facility for this bounded activation and is authorized to create and operate the missing local machinery needed to complete it.

This authorization does not reveal credentials, weaken provider controls, forge another principal's signature, or treat a simulated effect as a live effect. Existing authenticated Owner sessions and configured provider credentials may be used in scope; missing credentials must be reported as an exact external-access blocker after all local implementation work is complete.

## Execute

On the computer that contains the live target repository and configured AI runtimes:

```sh
node bin/verify-execution-envelope.mjs --write-receipt
node bin/activate.mjs --target /absolute/path/to/live/repository
```

The first command verifies the self-contained envelope and writes `verification/VERIFICATION_GATE_PASS.v2.json`. The second command creates a durable activation run under the target repository and emits the exact Main Operative Root prompt and machine work order into that run. It does not falsely mark live custody complete.

The receiving Main Operative Root then follows `execution/PASTE_THIS_TO_MAIN_OPERATIVE_ROOT.v2.md` and `execution/THREE_PAIR_LIVE_ACTIVATION_MACHINE_ORDER.v2.json` until either:

- `LIVE_ACTIVATION_COMPLETE` is backed by the required committed readbacks; or
- `BLOCKED_EXTERNAL_ACCESS` identifies one precise credential, provider, hardware, or authenticated-principal action that cannot be synthesized locally.

Missing code, missing local state, missing registries, missing adapters, missing receipts, or absence of historical handshakes are implementation work, not external-access blockers.

Once the receiving AI has bound the target to `contracts/LIVE_ACTIVATION_ADAPTER.v2.schema.json`, the same bootstrap can immediately run the live DAG:

```sh
node bin/activate.mjs \
  --target /absolute/path/to/live/repository \
  --adapter /absolute/path/to/live-adapter.json \
  --execute
```

`bin/run-live-dag.mjs` persists intent before every effect, invokes the target adapter, independently calls its authoritative readback command, records COMMITTED/NOT_COMMITTED/UNKNOWN, and creates a completion receipt only after every required DAG operation has committed.

## Completion boundary

The package itself grants and conveys the Owner execution order, clears its own source verification gate, and bootstraps a live activation run. It does not claim that archive bytes have already caused provider handshakes or custody transfers.

Live completion requires all of the following in the target environment:

- exact current Direct Owner authority binding;
- admitted schema/policy/role-plan state;
- committed control-plane and dependency heads;
- current runtime generations for Cursor, Claude, Codex, and Grok;
- fresh committed Claude–Cursor, Cursor–Codex, and Cursor–Grok pair chains;
- all three full-current readiness rows at initial terminal admission;
- committed terminal gate opening under its selected expiry mode;
- current Cursor–Grok custody share;
- authoritative final readbacks and a completion receipt.

Anything less is not `LIVE_ACTIVATION_COMPLETE`.
