# Arm topology and fork contract

## 1. Shared trunk, bounded arms

The trunk contains the C0/A0/G0 constitution, the local MCP bridge, the local
continuity ledger, content-addressed artifacts, and the eventual AEN Cosmos
event contract. An arm is a separately ratified product/runtime topology.

```text
                         AEN constitutional trunk
                MCP + custody + evidence + local ledger
                              /      |      \
                    Arm A cloud   Arm B desktop   Arm C+ explicit
```

Shared constitutional law does not imply shared runtime credentials or active
pens. Every arm has a namespace, surface registry, terminal profiles, secret
classes, and effect adapters.

## 2. Arm A — Regular Exchange

Purpose: accept a regular exchange, generate one parable through a selected
Codex/Claude/Grok provider adapter, preserve the exact output and provenance,
and prepare a future cryptographic AEN Cosmos event.

### Required separation

1. The browser may use a Supabase **publishable** key under Auth, explicit
   grants, and RLS. It must never receive a Supabase secret key, legacy
   `service_role`, or a model-provider secret.
2. Model-provider keys remain server-side. The provider call is an external,
   potentially billable effect. It receives only a one-shot
   `GENERATE_CANDIDATE` runtime capability for one invocation resource,
   provider, idempotency key, bounded input/output, and cost/rate policy.
3. The provider result is frozen as an immutable candidate. Provider identity
   is provenance, not architectural office.
4. A separate verifier/gate determines admissibility. A separate application
   data capability persists the admitted result under the ratified RLS policy.
5. Netlify production publication, Supabase control-plane changes, and Cosmos
   writes are separate external effect classes and never implied by generation.

### Runtime audit requirement

The actual Arm A runtime must be derived from source, Netlify configuration,
Supabase state, and any worker/queue service. This addendum intentionally does
not choose between an inline/serverless flow and a persistent queue worker.

If the source uses BullMQ or another long-lived consumer, Netlify Functions
and Supabase Postgres alone are not a persistent worker. Netlify background
functions are bounded asynchronous invocations, not a daemon. The adoption
audit must either prove an existing persistent worker plus queue backend or
deform the design to a supported bounded execution model without changing the
terminal meaning.

### Arm A data capability

Routine user data writes do not require the Owner to approve every row. The
Owner ratifies an exact product-policy digest. The application may then mint a
one-shot, idempotent capability whose maximum authority is the intersection of:

```text
authenticated user claims
AND RLS policy
AND explicit table/function grants
AND operation schema
AND quota/rate policy
AND exact request idempotency key
```

Agents and maintenance tools are not end users. Their production mutations use
explicit effect claims and permits.

The same liveness rule applies to normal parable generation. The Owner ratifies
an exact runtime capability policy containing provider allowlists, schemas,
limits, and concurrency. The application may mint one one-shot effect claim,
pen, and permit per authenticated exchange under that policy. An `UNKNOWN`
provider outcome quarantines that invocation's idempotency key; it does not
grant a blind retry and never promotes the provider to architect.

## 3. Arm B — Personal Agent Desktop

Purpose: fork the constitutional trunk into a local personal-agent desktop
while preserving root equality, Owner control, custody, PEACH, and evidence.

Arm B may use Agentastic as the host, local terminal panes, the installed MCP
bridge, and the local continuity ledger. It must define its own filesystem and
process surfaces. It does not inherit Arm A provider, Supabase, Netlify, or
Cosmos credentials. Any connector is separately admitted.

Arm B is not active merely because its design exists. Activation requires an
exact specification digest, factual capability audit, fresh Owner ratification,
new arm namespace, and triad readback.

## 4. Arm C and later arms

An unregistered arm has no identity and no authority. The fork ceremony is:

1. propose arm specification and parent relationship;
2. freeze exact bytes and produce a digest;
3. enumerate surfaces, credentials, effect classes, terminal profiles, and
   forbidden inheritance;
4. prove terminal reachability and recovery;
5. obtain fresh Owner ratification of the exact digest;
6. allocate an arm namespace and successor epoch;
7. complete triad readback and independent validation;
8. activate only the admitted surfaces.

No active token crosses the fork. Content artifacts may be referenced by
digest; authority and secrets must be reissued.

## 5. Cross-arm ledger envelope

Every trunk or future Cosmos event includes at least:

```json
{
  "arm_id": "A",
  "event_id": "arm:A:event:<uuid>",
  "workflow_id": "...",
  "artifact_digest": "<sha256>",
  "idempotency_key": "...",
  "prior_arm_event_digest": "<sha256-or-null>",
  "effect_class": "...",
  "terminal_receipt_digest": "<sha256>"
}
```

This envelope can be prepared locally. It is not a Cosmos commitment until the
chain ladder in `EFFECT_PROTOCOL.md` closes.
