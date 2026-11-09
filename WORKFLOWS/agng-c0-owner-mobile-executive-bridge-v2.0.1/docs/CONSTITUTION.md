# Constitution

## Governing sentence

After the Owner has ratified the bounded standing mobile delegation, an authenticated iPhone `APPROVED` decision is the executing predicate for one exact external request: it establishes that request’s E4, authorizes one one-shot permit, and requires automatic broker dispatch without another per-effect desktop approval.

## What the standing delegation is

The once-only desktop ceremony is an Owner Ed25519 authorization over:

- protocol and package digest;
- gateway decision public key;
- mobile SSH public key and host binding;
- effect policy and root-sealed registry digest;
- allowed external effect classes;
- maximum request TTL;
- validity interval;
- explicit automatic-dispatch semantics.

The delegation may be revoked or superseded. It is never inferred from installation, phone possession, Pushover delivery, or silence.

## What each phone approval is

The gateway signs the canonical request and response. For an approved external request, the signed payload asserts:

```text
executingPredicate=true
e4Established=true
oneShotExecutionAuthorized=true
automaticDispatchRequired=true
externalEffectAuthorized=true
custodyTransferred=false
```

Those booleans are valid only with the signature, current delegation, exact AEN request binding, current gates, current task/custody, and root-sealed registry. Copying them into another file creates no authority.

## Non-equivalences

- Pushover queued is not device delivery.
- Device delivery is not human review.
- Human review is not approval.
- Approval without the gateway signature is not an executing predicate.
- A local approval is not an external permit.
- E4 for one request is not E4 for a surface globally.
- Standing delegation is not ambient provider authority.
- One-shot permit is not custody transfer.
- Sign is not broadcast.
- Preview is not production.
- Provider generation is not candidate admission.
- Process exit, timeout, or silence is not known noncommit.
- A transaction hash is not committed/read-back state.

## Effect preconditions

Before a phone can approve an external effect, the request must bind:

- current triad and ledger lineage;
- E1, E2, E3, E5, E6, and E7 GREEN evidence digests;
- E4 exactly `PENDING_OWNER_MOBILE`;
- one existing PENDING AEN external request;
- one subject digest and target-scope digest;
- one environment, idempotency key, and resource revision;
- one G0 task and exact `custodyResource`;
- one root-sealed adapter plan and independent readback plan;
- one expected poststate and rollback-evidence digest.

The broker rereads these facts after approval. Gate drift closes the edge before dispatch.

## Terminals

Pre-dispatch rejection leaves the external AEN request pending and creates no permit. After dispatch, only three terminals are lawful:

- `COMMITTED`: readback matches the expected poststate digest.
- `KNOWN_NONCOMMIT`: readback affirmatively establishes no commit.
- `UNKNOWN_QUARANTINED`: all other outcomes, including ambiguous errors.

Every terminal consumes the one-shot idempotency key. `UNKNOWN_QUARANTINED` is not retried.

## Roles

- Owner: standing delegation, phone decisions, funding/account purchases, revocation.
- C0: prepares exact bytes and requests; cannot self-approve.
- G0: owns the registered external execution task and exact custody resource.
- A0: independently verifies gates and poststate; does not self-certify G0 execution.
- A1: local UI pen only; never external.
- MCP: requests and reports; never executes the provider command.
- Executive broker: consumes only signed delegated decisions and exact registered plans.

## Candidate status

This package is not active merely because it encodes executive authority. Activation requires root trust, standing Owner delegation, automatic broker installation, Shortcut installation, and a live two-way non-production smoke. Until then its terminal is `EXECUTIVE_PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE`.
