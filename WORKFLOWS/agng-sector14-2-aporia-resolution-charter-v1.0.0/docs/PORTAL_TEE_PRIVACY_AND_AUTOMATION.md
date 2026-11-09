# Portal, Local TEE assurance, public privacy, and automation

## Portal capability boundary

The portal may order work, display ready/leased/blocked state, present bounded
approvals, enforce user-visible quotas, and project receipts. It may not parse
the corpus, run synthesis, sign, approve, hold G0 credentials, mutate canon,
declare finality, or manufacture completion.

The portal is an eventually consistent view. Its durable job state must retain
the local authoritative receipt locator and projection time. If Mini is
unreachable, the portal says `AWAITING_LOCAL` or `UNKNOWN`, not `COMPLETED`.

## Local TEE assurance

Every display of “Local TEE” includes the machine-resolvable assurance profile:

`HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE`.

Apple's Secure Enclave can protect non-exportable cryptographic keys, but
Sector 14's application payload and agent memory remain host-assisted. Managed
Device Attestation is a separate Apple/MDM attestation service and is not
silently claimed by a local Secure Enclave signature.

The three Mini offices share one host trust boundary. Their organizational
recusal does not become physical fault-domain independence.

## Monotonic gaps

Same-boot continuous monotonic observations may establish cadence across sleep.
Shutdown and boot transitions produce a typed unobserved gap. A reanchor binds
the last trusted record, current boot identity, first new monotonic sample, and
current wall-clock evidence without claiming what happened while powered off.

## Commitment privacy

The public projection is an allowlisted commitment envelope, not a hash of a
predictable private state:

```text
commitment = SHA-256(
  domain_separator
  || schema_version
  || random_256_bit_salt
  || private_event_digest
)
```

The public envelope omits private locators, roles, root details, exact cadence,
raw source/graph/vector/candidate content, and low-entropy state. A private
opening package retains the salt and typed event. Selective disclosure requires
separate authorization. Reusing salts or stable correlators is forbidden.

## Purpose-exact automation

The automated hourly path is admitted only for:

1. the exact Sector 14 attestation request schema;
2. the dedicated hardware-bound key identifier and algorithm;
3. the current policy/host/runtime/writer digests;
4. the finite cadence and use budget;
5. the public-safe commitment schema;
6. revocation, expiry, gap, and quarantine handling.

It cannot become a general signing oracle or a general AEN publication permit.

