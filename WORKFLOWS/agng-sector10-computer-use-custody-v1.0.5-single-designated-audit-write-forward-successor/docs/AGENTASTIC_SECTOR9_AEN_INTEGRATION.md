# AEN, Sector 9, and Agentastic integration

## Responsibility matrix

| Plane | Establishes | Does not establish |
|---|---|---|
| AEN MCP + continuity ledger | root identity, current epoch/fence, work order, task custody, Owner/effect predicates | host mutex or GUI focus |
| Sector 9 | digest-bound peer task/result transport and bounded existing-session wake | AEN authority or computer-use custody |
| Agentastic `dev` system interface | terminal discovery and supported delivery to a named terminal | root identity, task admission, custody, semantic completion |
| Sector 10 | local resource admission, ordering, fencing, readback, quarantine | AEN task/effect authority or Owner approval |

All four predicates are conjunctive for an automatic computer-use operation.

## Inbound work sequence

1. Sector 9 may deliver a compact task pointer and wake an exact existing
   terminal under its current one-shot invocation permit.
2. The recipient resolves its identity from authenticated AEN and exact
   Agentastic endpoint; it never trusts the model label or task text.
3. The recipient rereads `aen_status` and verifies task, accepted custody,
   AEN epoch/fence, resource revisions, effect class, and expiry.
4. It resolves all exact Sector 10 resources. In CANDIDATE, typed instances may
   be registered for shadow comparison. In ACTIVE v1, an exact FILESET must
   already have been compiled from the Owner-signed
   `authorizedDynamicResources` set; ambient registration is denied and
   PROCESS_GROUP/EXTERNAL_EFFECT instances are not live Sector 10 resources.
5. It sends one signed claim to `custodyd`. Delivery does not reserve anything.
6. A committed `CLAIM_COMMITTED` response yields only an `OFFERED` lease and
   actual Sector 10 fences. The exact holder must separately submit signed
   ACCEPT and verify the returned lease is `ACTIVE` before starting.
7. The operation proceeds through the broker/actuator path appropriate to its
   enforcement level and emits fresh readback.
8. The root seals the Sector 10 receipt, the AEN task result offer, and the
   compact Sector 9 result pointer. The origin must independently consume and
   verify it.

If Sector 9 is absent or not cut over, the existing AEN/PEACH path remains a
valid transport. The same Sector 10 custody claim is still required for shared
host mutation once Sector 10 has been adopted for that resource.

## Agentastic integration

W0 must use Agentastic's supported system `dev` JSON interface to rediscover:

- live app/instance identity;
- the exact C0/A0/G0 terminal UUIDs;
- each terminal's worktree and process/session state; and
- whether a target terminal is currently addressable.

Agentastic documents agent-specific terminals and a system CLI that exchanges
JSON-RPC with its local service. This package treats the system CLI as the
supported surface. It does not open or write the raw Unix socket, synthesize a
terminal record, scrape undocumented app storage, or infer a current terminal
from a stale role-map pointer.

A `dev send` is a terminal-input mutation and potentially a billable provider
invocation. It therefore requires all of:

- the existing AEN task and target-root receive binding;
- a current Sector 9 runtime lease and unconsumed invocation permit;
- current Sector 10 custody for the exact `TERMINAL` resource (v1 has no
  separate `AGENTASTIC_SESSION` resource type); and
- a fixed locally generated instruction that contains validated identifiers,
  never peer-supplied shell text.

The terminal UUID, not the model brand, selects the target. Successful send is
delivery evidence only.

## A1 and UI delegation

A1 terminal `612102C2-CF69-4FF1-9047-79B3168E6129` is extra-triad and not part
of the C0/A0/G0 root denominator. An A1 operation requires:

- a current A0-accountable A1 work order, lease, and exact UI/fileset scope;
- G0 dispatch/admission where the existing topology requires it;
- exact Sector 10 resources and fence held by the accountable/dispatching root;
  A1 is not a configured Sector 10 signing root; and
- the same focus/poststate proofs as a root operation.

A1 cannot register or claim an external-effect resource, self-expand its
fileset, operate Netlify/Supabase/Cosmos, validate a triad pair, or receive a
root signing key. A1 silence does not block triad progress.

## External effects

For Cosmos, Supabase, Netlify, model-provider, account, or other external
effects, existing surface law still requires the E1–E7 bundle and exact Owner
authorization. CANDIDATE may shadow-model one:

`EXTERNAL_EFFECT:<SURFACE>:<req_32hex>`

The exact candidate instance demonstrates the intended duplicate-executor and
recovery boundary. It does not make the request approved or mediated: ACTIVE
v1 does not compile EXTERNAL_EFFECT resources. Sign and broadcast remain
separate AEN resources/permits; preview and production remain separate. On
timeout or ambiguous transport, existing AEN quarantine remains until
independent provider/chain readback.

## Status propagation

Sector 10 receipts are content-addressed result offers. AEN decides whether and
how they enter constitutional continuity. Sector 9 may broadcast their digest.
Neither Redis, A2A, Agentastic, filesystem arrival, PEACH ACK, nor a Sector 10
signature may assert `triad.state=GREEN`, E4, effect completion, or product
green.
