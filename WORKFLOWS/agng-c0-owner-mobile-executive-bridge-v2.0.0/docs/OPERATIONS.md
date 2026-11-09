# Operations

## External request preparation

1. C0 calls installed `aen_status` and `aen_verify_ledger`.
2. A0 verifies the relevant E-gate evidence and recuses from self-validation.
3. G0 has a RUNNING EXTERNAL task and exact accepted custody.
4. C0 freezes subject bytes, target scope, gate bundle, and execution plan.
5. C0 creates `aen_request_external_action` with the exact binding hash.
6. C0 opens the mobile request with the returned AEN request ID.

The operation context used to stage the request is a claimed projection. The broker independently rereads the AEN database before changing authority or dispatching.

## Phone decision behavior

- `APPROVED` external: signed, exact E4 established, one-shot permit created, automatic dispatch required.
- `DENIED`: no permit, no dispatch, AEN request stays pending until separately cancelled/superseded.
- `MODIFIED`: candidate text only; no dispatch; changed bytes require a new AEN/mobile request.
- `NEED_INFO`: no dispatch; create a successor request ID.
- expired or quarantined: no dispatch.

## Broker commands

Normal operation uses the LaunchAgent. Diagnostic commands from the root-owned installation are:

```sh
agng-owner-mobile broker-run-once
agng-owner-mobile execute <requestId>
agng-owner-mobile status <requestId>
```

`execute` does not add authority. It can only consume an already signed, active, exact permit candidate.

## Surface sequencing

### AEN Cosmos

Use generic `AEN_EXTERNAL_REQUEST` only for local/staging preparation or canaries. Production uses separate requests for SIGN and BROADCAST. A signed transaction is an immutable candidate, not a broadcast. Broadcast closes only after inclusion/readback and the required header-bound proof. Unknown broadcast outcome is quarantined.

### Supabase

Staging and production are distinct targets. Bind project ref, migration digest, grants/RLS evidence, CLI/hosted mode, restore evidence, and expected schema head. Production apply needs its own exact phone permit.

### Netlify

Preview and production are distinct effect classes. Bind site ID, deploy context, candidate digest, environment names, prior deploy rollback ID, and expected live release digest. A preview approval cannot execute production.

### Model provider

Bind provider, model, bounded input/output, cost/concurrency policy, invocation resource, and idempotency key. The adapter may produce only `PARABLE_CANDIDATE_SEALED`; admission remains separate.

## Independent closure

The broker’s provider readback is the facticity check. A0 then independently audits the execution receipt, provider reference, observed poststate digest, and joined product relation. A0 verification does not repeat the effect.

## Monitoring

Monitor:

- LaunchAgent health;
- signed decisions waiting without permits;
- permits in CLAIMED or DISPATCHED;
- `UNKNOWN_QUARANTINED` rows;
- delegation expiry;
- root trust/registry digest drift;
- request and execution spool capacity;
- Pushover delivery-unknown receipts.

Do not infer success from stale `status.v2.txt`; it is nonauthoritative.
