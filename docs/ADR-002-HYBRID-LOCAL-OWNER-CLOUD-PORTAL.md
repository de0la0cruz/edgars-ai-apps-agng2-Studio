# ADR-002 — Hybrid Local Owner Station and Cloud Member Portal

- **Status:** Accepted for implementation; live activation not yet accepted
- **Date:** 2026-07-16
- **Decision owners:** Repository owner and AG:NG Corpus Architect maintainers
- **Scope:** Phase 6B only

## Context

The completed application is a private, local-first owner system with local PostgreSQL,
Redis/BullMQ, private normalized storage, Dropbox/OpenAI adapters, source-bounded retrieval,
ontology composition, citation validation, provenance, and owner-approved output writes. Members
need a globally reachable interface, but publishing the owner backend or moving its authority into
serverless infrastructure would collapse the trust boundary already established by Phases 1–7.

The owner selected a hosted private extension with the fewest moving parts and imposed two hard
economic constraints: no more than `$5/month` recurring cloud infrastructure and no more than
`$20` one-time external spend without a separate exact-charge approval.

## Decision

Preserve the Local Owner Station as the authoritative application and add three deliberately
limited components:

1. a separate reduced Next.js member portal on Netlify;
2. a separate Supabase cloud control-plane schema and private staging/result storage;
3. a separately supervised, outbound-only local bridge that speaks a versioned signed protocol.

The bridge claims bounded cloud envelopes and imports them through the existing local service/queue
boundary. Existing local services perform parsing, normalization, regex matching, retrieval,
synthesis, citation validation, provider calls, persistence, and provenance. The bridge delivers a
sanitized private cloud projection only after the canonical local result exists.

Cloud support is optional. `CLOUD_BRIDGE_ENABLED=false` is the default, and local readiness does not
depend on Netlify, Supabase, or the bridge.

## Authority matrix

| Capability/data    | Browser/portal                            | Netlify BFF                                  | Supabase control plane                                     | Local bridge                      | Local owner system                                   |
| ------------------ | ----------------------------------------- | -------------------------------------------- | ---------------------------------------------------------- | --------------------------------- | ---------------------------------------------------- |
| Identity session   | Uses member session                       | Verifies Netlify subject and current status  | Stores immutable subject mapping, not a Supabase Auth user | None                              | Separate local owner session                         |
| Profile/settings   | Own records only                          | Validates and authorizes                     | Immediate cloud authority                                  | Projects bounded changes          | Retains canonical processing-relevant mapping        |
| Upload bytes       | Exact signed create-only ingress          | Reserves quota and exact opaque path         | Transient private staging                                  | Downloads and validates           | Canonical imported tenant copy                       |
| Job request/status | Creates own request, reads safe events    | Admission/idempotency/status API             | Durable mailbox and lease authority                        | Claims and acknowledges           | Canonical execution/run authority                    |
| Corpus/retrieval   | No private owner access                   | No corpus code                               | Opaque approved profile metadata only                      | Imports frozen envelope           | Sole retrieval/ontology authority                    |
| OpenAI/Dropbox     | No capability                             | No credential or call path                   | No credential or call path                                 | Does not copy provider secrets    | Sole initiation and credential boundary              |
| Result             | Reads bounded private projection          | Rechecks ownership/status and streams        | Temporary/retained cloud copy                              | Delivers checksum-bound copy      | Canonical result/provenance                          |
| Publication        | Reads active aliases/profile              | Enforces frozen public version               | Stores opaque projection                                   | Projects signed owner command     | Owner-only approval and source authority             |
| Administration     | None; pairing page only during enrollment | Narrow Identity/device administration        | Audited control records                                    | Signed exact operations           | Owner-only Cloud Control                             |
| Deletion           | Requests/observes phases                  | Blocks access and runs cloud/Identity phases | Visible saga/tombstone                                     | Relays pseudonymous local command | Deletes local tenant/provider state and acknowledges |

## Required trust-boundary decisions

- Netlify Identity is authoritative only for cloud members. It neither replaces nor shares cookies
  with local owner authentication.
- Supabase Auth is not used for members. A Netlify JWT is never treated as a Supabase JWT.
- Browsers never access custom cloud tables directly. The same-origin Netlify BFF is the control and
  data API. The only intentional cross-origin browser operation is an exact-path signed private
  Storage ingress.
- Custom cloud schemas are excluded from the Supabase Data API. Public application tables are not
  created.
- The device gateway authenticates Ed25519 request envelopes; it never simulates a member session.
- Device private keys remain in macOS Keychain. The cloud stores only public key material and
  revocation/enrollment state.
- Local PostgreSQL and cloud PostgreSQL are separate migration tracks. There is no general database
  replication.
- Public processing profiles are explicit versioned publications. Local Corpus-18 activation is
  never public authorization.
- Distributed execution is at-least-once with idempotent local effects and a durable local outbox;
  no exactly-once claim is made.

## Rejected alternatives

| Alternative                                   | Decision and reason                                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy the existing owner `apps/web` publicly | Rejected. It would expose owner routes, auth, corpus administration, provider configuration, and local assumptions that the member portal does not need. |
| Reverse proxy/tunnel/router port to the Mac   | Rejected. It creates an inbound attack path and makes the owner station an internet service.                                                             |
| Run BullMQ in an ordinary Netlify Function    | Rejected. Functions are request-scoped; the existing worker is persistent and Redis-backed.                                                              |
| Add a hosted Redis/worker/VM/Railway          | Rejected for v1. It adds cost and creates a second processing plane without necessity.                                                                   |
| Move the local database into Supabase         | Rejected. It breaks local authority, offline owner use, and historical provider/path contracts.                                                          |
| General bidirectional database replication    | Rejected. It creates ambiguous authority and cross-tenant/conflict risk. Explicit versioned messages and projections are sufficient.                     |
| Supabase Auth for portal members              | Rejected. Netlify Identity is the selected portal authority; dual users/JWT semantics add risk and complexity.                                           |
| Browser-to-Supabase table access              | Rejected. Netlify subjects cannot be safely interpreted as Supabase Auth users, and immediate suspension requires a current BFF check.                   |
| Public/private signed download URLs           | Rejected for egress. A copied URL can outlive immediate account status changes; downloads go through the member gateway.                                 |
| Token streaming from the Mac                  | Rejected. Durable bounded events and polling survive sleep, restart, and network loss with less state ambiguity.                                         |
| One shared vector store for all members       | Rejected. It violates tenant/source isolation and deletion guarantees.                                                                                   |
| Publish all active Corpus-18 sources          | Rejected by default. Publication requires per-source, per-revision, per-capability owner approval.                                                       |

## Consequences

### Positive

- The completed local application remains usable when the cloud is absent, paused, or broken.
- No inbound local service, public database, public Redis, or cloud copy of owner provider secrets is
  needed.
- The cloud portal can remain reachable while the Mac is asleep and can queue bounded work honestly.
- Identity, quotas, leases, retention, and deletion remain durable without pretending cloud
  serverless functions perform AI work.
- The architecture fits the current `$0/month` Free-tier plan if conservative watermarks and closed
  beta limits hold.

### Costs and limitations

- Processing stops while the owner station is offline; the portal must say so.
- A result is available from another device only because a disclosed private cloud projection
  exists. It is not end-to-end encrypted from the owner.
- Free Supabase may pause for inactivity, and Free Netlify credits are finite.
- Multi-system deletion is a visible saga, not an atomic transaction.
- An issued signed ingress token is a bounded bearer capability until its provider expiry.
- The owner operates and secures the local bridge and keeps the Mac awake for timely processing.
- Live acceptance requires real provider projects and two controlled identities; mocks cannot
  complete Phase 6B.

## Economic decision

**Dated platform fact (2026-07-16):** Netlify Personal (`$9/month`), Netlify Pro (starting
`$20/month`), and Supabase Pro (`$25/month`) each exceed the owner’s `$5/month` recurring ceiling.
The compliant topology therefore uses Netlify Free plus one Supabase Free project, no custom domain,
and no hosted worker/Redis/VM. See [Cloud Cost Model](CLOUD_COST_MODEL.md).

## Status and review trigger

This decision is implemented first through provider-free code and tests. It must be reviewed before
any of these changes: inbound local networking, cloud processing/provider calls, Supabase Auth,
direct browser table access, paid infrastructure, public owner routes, a second worker, a second
cloud project, shared member retrieval resources, or a recurring cost above the current ceiling.
