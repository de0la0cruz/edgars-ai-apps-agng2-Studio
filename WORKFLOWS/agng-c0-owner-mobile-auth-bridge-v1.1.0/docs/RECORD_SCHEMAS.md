# Operational record schemas

Every JSON record written or consumed by this candidate has a closed object shape. The schemas in `schemas/` describe those byte-level shapes; the source validators additionally enforce cross-record digests, canonical JSON, file ownership and modes, path ancestry, time windows, no-clobber behavior, Ed25519 signatures, and current host bindings.

Schema validity alone is never authority. Every file in `examples/` is a synthetic shape fixture. Placeholder hashes and signatures are intentionally not valid proofs and must never be copied into a trust record, checklist, request, decision, handoff, admission, or archive.

## Installation and trust records

| Record | Schema | Minimal fixture | Producer | Authoritative consumer |
|---|---|---|---|---|
| package verification | `schemas/package-verification.schema.json` | `examples/package-verification.example.json` | `scripts/package-lib.mjs` | bootstrap/install ceremony |
| root stage receipt | `schemas/root-stage-receipt.schema.json` | `examples/root-stage-receipt.example.json` | `scripts/root-stage-gateway.mjs` | `src/bootstrap-probe.mjs`, `scripts/root-seal-gateway.mjs` |
| restricted-SSH probe evidence | `schemas/restricted-ssh-probe-evidence.schema.json` | `examples/restricted-ssh-probe-evidence.example.json` | root-staged forced gateway probe | `scripts/root-seal-gateway.mjs` |
| tailnet TCP/22 grant evidence | `schemas/tailnet-grant-evidence.schema.json` | `examples/tailnet-grant-evidence.example.json` | Owner-reviewed evidence capture | `scripts/root-seal-gateway.mjs` |
| root trust | `schemas/root-trust.schema.json` | `examples/root-trust.example.json` | `scripts/root-seal-gateway.mjs` | `src/trust.mjs` and every operational command |
| host doctor projection | `schemas/host-doctor.schema.json` | `examples/host-doctor.example.json` | `src/doctor.mjs` | operator and local installer |
| local install receipt | `schemas/local-install-receipt.schema.json` | `examples/local-install-receipt.example.json` | `src/install.mjs` | every operational C0 command |

The raw `sshd -T` evidence, installed `authorized_keys`, SSH host/public-key material, manifest sidecars, `.ready` files, and status text are exact-byte inputs or projections rather than JSON records. Their digests are bound into the checklist/root trust where applicable. A root-stage receipt remains `ROOT_GATEWAY_STAGED_NOT_TRUSTED`; only the final root trust seal admits the installed gateway.

## Request, transport, decision, and admission records

| Record | Schema | Minimal fixture | Producer | Authoritative consumer |
|---|---|---|---|---|
| committed request | `schemas/committed-request.schema.json` | `examples/committed-request.example.json` | `src/request.mjs` / `src/state.mjs` | forced gateway and C0 admission |
| request commit | `schemas/request-commit.schema.json` | `examples/request-commit.example.json` | `src/state.mjs` | forced gateway and archive verifier |
| push receipt | `schemas/push-receipt.schema.json` | `examples/push-receipt.example.json` | `src/pushover.mjs` or dry-run branch in `src/request.mjs` | source archive verifier/operator only |
| signed decision | `schemas/signed-decision.schema.json` | `examples/signed-decision.example.json` | `_agngmobile` gateway | `src/trust.mjs`, C0 admission, handoff verifier |
| referential handoff | `schemas/handoff.schema.json` | `examples/handoff.example.json` | `src/handoff.mjs` | recipient root/endpoint via `src/verify-handoff.mjs` |
| admission receipt | `schemas/admission-receipt.schema.json` | `examples/admission-receipt.example.json` | `src/admit.mjs` | C0 archive/operator |
| admission commit | `schemas/admit-commit.schema.json` | `examples/admit-commit.example.json` | `src/admit.mjs` | C0 replay verification/operator |
| handoff completion | `schemas/handoff-completion.schema.json` | `examples/handoff-completion.example.json` | `src/admit.mjs` | C0 replay verification/operator |
| source archive commit | `schemas/source-archive-commit.schema.json` | `examples/source-archive-commit.example.json` | `src/state.mjs` | `src/state.mjs` archive verifier |

The push receipt proves neither device delivery, human receipt, nor approval. `PUSH_QUEUED` proves only that Pushover accepted a transport request. `NOTIFICATION_DELIVERY_UNKNOWN` remains unknown. The `receiptSha256` on live transport receipts is the digest of the record before that digest field is appended; the dry-run receipt intentionally has no self-digest.

The signed-decision wrapper is the only mobile response admitted across the principal boundary. Its signature covers canonical `payload` bytes and must bind the exact committed request snapshot, request digest/nonce, policy digest, deadline, response envelope, and root-pinned decision public key. A structurally valid example signature does not verify cryptographically.

Handoffs are closed records (`additionalProperties=false`) and carry the complete signed-decision proof, request/response/trust/context digests, exact recipient identity, and explicit false authority flags. They remain referential candidates:

```text
completionCanSatisfyTriadGate=false
custodyEffectAllowed=false
deliveryRequiredForProgress=false
semanticOutcomeEstablished=false
custodyTransferred=false
```

## Input schemas

| Input | Schema | Schema-valid synthetic fixture | Fillable template or examples |
|---|---|---|---|
| open specification | `schemas/open-spec.schema.json` | `examples/open-local-dangerous.json` | `examples/open-*.json` |
| C0 operation-context projection | `schemas/operation-context.schema.json` | `examples/operation-context.example.json` | `examples/c0-operation-context.template.json`, `examples/c0-admission-context-a0.template.json` |
| mobile response envelope | `schemas/response-envelope.schema.json` | `examples/response-envelope.example.json` | Shortcut builds this record after `inspect` |
| root-stage plan | `schemas/root-stage-plan.schema.json` | `examples/root-stage-plan.example.json` | `examples/root-stage-plan.template.json` |
| Owner install checklist | `schemas/install-checklist.schema.json` | `examples/owner-install-checklist.example.json` | `examples/owner-install-checklist.template.json` |

Validate input shape before invoking source validators. Files ending in `.example.json` contain deliberately synthetic, non-current values; files ending in `.template.json` contain explicit replacement markers and are not schema-valid until completed. Source validation is still mandatory because JSON Schema cannot prove current AEN custody, hash equality between separate files, Unix ownership, a network route, or a cryptographic signature.

No record in this catalog establishes E4, transfers custody, authorizes an external effect, reports a deployed surface, or unparks AEN Cosmos, Supabase, Netlify, or provider generation.
