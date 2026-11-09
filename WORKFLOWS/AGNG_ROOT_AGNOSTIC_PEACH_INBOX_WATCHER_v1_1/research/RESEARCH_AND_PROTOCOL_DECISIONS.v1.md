# Research basis and protocol decisions

Research checked 2026-08-11. Primary standards/vendor sources control.

## Event envelope

CloudEvents defines a vendor-neutral event context and requires `id`, `source`, `specversion`, and `type`; it treats `source + id` as the duplicate identity and provides `subject`, `time`, and schema metadata for routing/interoperability.

Source: https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md

Decision: PEACH is CloudEvents-inspired but not claimed CloudEvents-conformant. It retains unique ID/source/type/subject/time fields and adds AGNG-specific recipient, epoch, path/digest, authority, priority, dependency, idempotency, and effect fences.

## Strict schema and canonical hashing

JSON Schema Draft 2020-12 supplies the portable contract vocabulary. RFC 8785 defines a JSON Canonicalization Scheme for repeatable hashing/signing.

Sources:

- https://json-schema.org/draft/2020-12
- https://www.rfc-editor.org/rfc/rfc8785.html

Decision: durable records use closed Draft 2020-12 schemas and duplicate-key rejection. File identity remains SHA-256 over exact bytes; semantic idempotency keys are derived from an explicitly versioned canonical object. The package's compact canonicalizer is limited to its own integer/string/boolean/null/array/object envelope domain and does not claim full RFC 8785 floating-point conformance.

## Filesystem watcher limitations

Node documents that `fs.watch()` behavior varies by platform, network filesystems may be unreliable, watched inodes can be replaced, filenames may be absent, and watch APIs do not protect against malicious file substitution.

Source: https://nodejs.org/api/fs.html#fswatchfilename-options-listener

Decision: native notifications are optional wake hints only. The authoritative mechanism is a nonrecursive cursor scan for a ready marker, sidecar verification, regular-file/no-symlink checks, stability delay, and two matching observations. This specifically addresses iCloud/Mobile Documents and temporary-directory races.

## Create-once and publication

Node's filesystem API exposes exclusive-create flags and same-filesystem rename. The package uses create-once staging names and publishes a ready marker last; it does not assume cross-volume or cloud synchronization is atomic.

Source: https://nodejs.org/api/fs.html

## Flat mixed inbox migration

The observed installed topology used `.agng/inbox/<root>/` both as a historical artifact dump and as an informal delivery location, while the safe watcher consumed only `.agng/inbox/<root>/incoming/*.ready`. Expanding semantic execution to every flat file would replay historical messages, confuse receipts with commands, and negate the ready-last publication rule.

Decision: keep `incoming/` as the sole semantic ingress. Enforce that peer routes terminate there. Before upgrade, seal a digest baseline of the mixed flat backlog and assign it zero automatic replay. Integrate a bounded compatibility publisher into the existing watcher process so only new, stable, sidecar-verified, exact referential PEACH envelopes addressed to the current root/epoch can be copied to `incoming/`; publish `.ready` last and retain the source. This turns legacy flat placement into transport normalization without turning it into authority or execution.

The baseline-first/new-only pattern follows the same idempotency and transactional-inbox principles used elsewhere in the package: old state is acknowledged explicitly, new state has a cursor, incomplete writes are not interpreted, and ambiguous inputs fail closed.

## Background service

Apple describes LaunchAgents as processes running for the logged-in user and managed by `launchd`; its guidance recommends on-demand design where possible and defines explicit program arguments/labels. Linux uses an equivalent user-service adapter.

Sources:

- https://developer.apple.com/documentation/servicemanagement/
- https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html

Decision: the installer produces a user-level service, never a root daemon, and stores no secrets in service definitions. Supervision restarts the thin watcher, not an AI model per poll.

## Idempotency

The IETF HTTPAPI idempotency-key draft describes a client-supplied unique value used to recognize retries and forbids reuse with a different payload.

Source: https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/

Decision: the watcher applies the same principle independent of HTTP: identical semantic-key/subject redelivery is safe; the same key with different bytes/scope/effect is quarantined.

## Audit logging

NIST SP 800-92 provides guidance for log-management infrastructure and robust processes for generating, transmitting, storing, accessing, and retaining event records.

Source: https://csrc.nist.gov/pubs/sp/800/92/final

Decision: public-only dispositions form an immutable local hash chain and a separately tracked chain-anchor backlog. The protocol never claims that a local backlog entry is already on-chain.

## AGNG-specific dual-end authority consequence

The external standards do not define AGNG custody. This package therefore carries forward the system's established fail-closed distinction: transport is not handshake, handshake is not merely a local counter, and one current pair does not prove another pair. Each configured sender/recipient route must be present in a frozen root proof bundle and must bind its own eligible nonparty verifier-attestation file, exact handshake subject, exact custody-allocation subject, endpoint readbacks, epoch/fence, and expiry. A root-wide Boolean or one verifier digest reused across counterparties is rejected.
