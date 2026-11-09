# Security and Failure Model

## Trust statement

Inbox Symphony is a host-local coordination application for trusted Agentastic
lanes. On one macOS account, terminal IDs and app-instance IDs provide
accountability and routing, not malicious same-user isolation. The package never
claims a TEE, confidential memory, or independent physical roots.

## Threats and controls

| Threat | Control | Residual truth |
|---|---|---|
| Prompt injection in inbox text | treat all bodies as data; fixed digest-only wake directive; no arbitrary shell | a model may still reason badly; authority gates bound effects |
| Foreign lane drains inbox | claim/result require exact action owner and bound session | same-UID hostile spoofing needs stronger OS isolation |
| Fan-out storm or echo loop | idempotency, 18-intent transition cap, eight hops, cycle rejection, rate budget | a bad admitted graph can still create useless work and must be audited |
| Duplicate delivery | immutable idempotency key and one-shot permit consumption | provider ambiguity becomes `UNKNOWN`, never blind retry |
| Message mistaken for result | artifacts and receipts are distinct; A2A message is attention/context | critical results require durable capsule and receipt |
| Graph inference becomes truth | typed edge status; proposed edges are non-effectful | G0/A0/Owner admission remains external |
| Worktree escape | absolute containment, sanitized keys in Symphony, symlink rejection | each live worktree still needs current Git readback |
| Secret leakage into forum | header/body scanner; restricted bodies become digest-only | secrets may require domain-specific detectors at installation |
| Cross-host split brain | separate local journals, Sector 11 relay, causal partial order | no false global order; unresolved divergence is quarantined |
| HTTP mutation | HTTP is loopback and GET-only; mutation uses mode-`0600` Unix socket | privileged host process can still access local surfaces |
| Stale critical map | every message and node-state import binds the exact map digest | changed map creates a successor binding |
| External-effect timeout | sticky `UNKNOWN` and reservation | external readback/finality is required to close |

## Negative gates

The release verifier and activation canaries must prove:

- foreign observation does not alter target read/claim state;
- foreign claim/result is rejected;
- proposed edge cannot unlock work;
- incomplete readiness predicate cannot dispatch;
- effectful intent is held;
- one-shot permit cannot be reused;
- hop nine is never produced;
- message body never enters a wake directive;
- journal tampering is detected;
- HTTP POST returns `405`;
- source, canon, registries, AEN database, and existing package bytes remain
  unchanged.

## Failure policy

| Failure | State | Recovery |
|---|---|---|
| invalid/malformed message | rejected | producer creates a corrected successor |
| missing session binding | held | locate and bind exact terminal; do not guess |
| missing route | held | locate existing route or canonize a new bounded route |
| provider call fails before attempt | retryable only with unconsumed permit | retain same intent identity |
| provider outcome ambiguous | `UNKNOWN` + quarantine | reconcile Agentastic/transport readback |
| expired local lease, no external effect | retryable | create typed successor attempt |
| external-effect ambiguity | `UNKNOWN` | preserve reservation until readback/finality |
| Mini unavailable | queued/awaiting local | never claim local completion from Air/UI |
| host reboot/torn journal | fail closed | replay verified prefix; preserve torn bytes for audit |

## Non-goals

The package does not expose a public web service, replace Redis, replicate the
AEN database, grant Air approval, edit canonical source, perform blockchain
signing, or create an unbounded agent social network.
