# Record schemas

All durable JSON records use schema version `2.0`, strict key sets, canonical JSON for hashing/signing, UTF-8, and SHA-256 lowercase hex. Parsers reject duplicate keys.

## Request plane

- `open-spec.schema.json`: human/root request candidate. External variants require target scope, gate bundle, execution plan, and existing AEN request ID.
- `operation-context.schema.json`: C0’s claimed context projection. It is not standalone AEN authority.
- `committed-request.schema.json` and `request-commit.schema.json`: gateway-readable exact request snapshot.
- `push-receipt.schema.json`: queued, rejected, rate-limited, unknown, or dry-run transport state.

## Decision plane

- `response-envelope.schema.json`: strict phone response.
- `signed-decision.schema.json`: gateway Ed25519 decision. External APPROVED records have all executive flags true and bind the standing delegation ID.
- `restricted-ssh-probe-evidence.schema.json`: pre-trust probe only; never an effect authority.

## Executive plane

- `effect-registry.schema.json`: Owner/root-sealed adapter registry.
- `gate-bundle.schema.json`: exact E1-E7 evidence snapshot with E4 pending mobile.
- `execution-plan.schema.json`: exact command/readback/target/custody plan.
- `mobile-delegation.schema.json`: Owner-signed standing delegation candidate.
- `mobile-delegation-revocation.schema.json`: Owner-signed immediate closure of that standing delegation.
- `effect-execution-receipt.schema.json`: committed, known-noncommit, or unknown-quarantined result.
- `executive-broker-install-receipt.schema.json`: automatic LaunchAgent binding.

## Host trust plane

- `root-stage-plan.schema.json`
- `root-stage-receipt.schema.json`
- `install-checklist.schema.json`
- `root-trust.schema.json`
- `local-install-receipt.schema.json`

Root trust binds the package, host and policy configs, Node runtime, gateway key, decision key, Tailscale/SSH evidence, split spools, effect registry, AEN source provenance, AEN database path, migration, Owner key directory, and mobile delegation ID.

## Local handoff plane

Admission/handoff schemas apply only to local/A1 routing. External decisions are structurally rejected from this path and consumed only by the executive broker. Handoff flags remain nonauthority and custody-transfer false.

## Schema authority

JSON Schema validates shape, not signature, file ownership, ledger lineage, current gates, task state, custody, or provider readback. Source validators and cryptographic/ledger checks remain mandatory.
