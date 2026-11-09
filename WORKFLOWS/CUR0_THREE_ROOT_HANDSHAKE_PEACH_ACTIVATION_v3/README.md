# CUR0 Three Root Handshake PEACH Activation v3

This package supersedes v2 only for accountable-root ownership, canonical pair terminology, PEACH orchestration, root-to-child inheritance, and atomic handshake-plus-custody activation. The v2 archive remains embedded as sealed execution/schema law.

The package is self-contained for its declared source law. It embeds both required archives and their canonical detached sidecars:

- the verified v2 live-activation envelope (which itself embeds the sealed two-pair base and three-pair successor schema package); and
- the PEACH coverage-to-closure protocol.

No external archive or sidecar is needed to clear this package’s verification gate.

Current live counters are inputs, not claims:

```text
live_handshake_count = 0
live_custody_transfer_count = 0
formal_dag_transition_commit_count = 0
program_epoch = NOT_INITIALIZED
```

## Execute on the live Cursor computer

```sh
node bin/verify-package.mjs
node bin/bootstrap-cur0-run.mjs --target /absolute/path/to/live/repository
```

Then provide the generated `NEXT_CUR0_PROMPT.md` to the authenticated CUR0 session. CUR0 owns all waves. G0 performs only exact external operations CUR0 delegates.

After CUR0 implements/binds a live adapter:

```sh
node bin/run-cur0-peach-waves.mjs --run <absolute-run-directory> --adapter <absolute-live-adapter.json>
```

CUR0 can generate the complete 30-operation adapter command map after it creates a target-specific bridge:

```sh
node bin/create-live-adapter-skeleton.mjs \
  --output /absolute/path/CUR0_LIVE_ADAPTER.v3.json \
  --bridge /absolute/path/cur0-live-bridge.mjs
```

The bridge receives `execute|read-back|reconcile-unknown` plus the exact action ID, and receives the run, intent, target, effect-mode, and expected-output paths through `AGNG_*` environment variables. Missing local bridge logic is authorized implementation work. It is not an external blocker.

## What counts as success

The package archive, manifest, PEACH receipts, closed pair candidates, and engine self-test all have zero live handshake/custody effect. Success exists only when the LIVE adapter produces authoritative, non-simulated readbacks proving the single atomic transition and the runner seals:

```text
CUR0_THREE_ROOT_HANDSHAKES_LIVE
live_handshake_count = 3
live_custody_transfer_count = 3
formal_dag_transition_commit_count = 1
```

Package verification and adapter conformance create zero live handshakes. Only the live runner’s authoritative final readback may produce `CUR0_THREE_ROOT_HANDSHAKES_LIVE`.
