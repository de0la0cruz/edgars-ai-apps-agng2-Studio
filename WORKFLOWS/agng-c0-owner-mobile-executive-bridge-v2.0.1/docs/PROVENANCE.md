# Provenance

This v2 package is a successor, not an in-place rewrite, of the immutable v1.1 notification/predicate candidate.

The decisive change is constitutional and executable:

```text
v1.1: phone APPROVED -> evidence/routing only -> separate desktop E4 required
v2.0: once-ratified delegation + phone APPROVED -> exact E4 -> automatic one-shot dispatch
```

The successor preserves v1.1 transport hardening: dedicated gateway UID, root-owned runtime, ordinary OpenSSH over Tailscale, split spools, strict response grammar, signed decisions, no secret payloads, no A1 external authority, and fail-closed unknown outcomes.

It adds:

- Owner-signed standing delegation;
- additive AEN migration 003;
- exact per-request E4 permit CAS;
- root-sealed effect registry;
- automatic LaunchAgent broker;
- external execution/readback receipts;
- tests for one-shot dispatch, 32-worker contention, gate drift, deny, known noncommit, and unknown quarantine.

`MANIFEST.sha256` freezes every package file except itself. The ZIP digest is recorded separately. A package hash proves bytes, not adoption or host facts.
