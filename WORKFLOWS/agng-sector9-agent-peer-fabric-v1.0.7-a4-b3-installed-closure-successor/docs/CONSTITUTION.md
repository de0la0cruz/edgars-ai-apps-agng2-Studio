# Sector 9 constitution

## Governing purpose

Sector 9 improves how admitted work moves among C0, A0, and G0. It does not
change what work is authorized.

The governing equation is:

```text
automatic local delivery
= current AEN task and custody reference
+ exact signed peer envelope
+ policy-admitted risk class
+ live Agentastic endpoint readback
+ idempotent durable delivery
```

## Non-equivalences

```text
A2A task             != AEN work allocation
Agent Card signature != root attestation or custody
Redis entry          != durable constitutional receipt
dev send success     != task started or completed
OTel span            != authority or control signal
context digest       != semantic correctness
parallelizable       != safe without disjoint scopes
provider label       != root identity
Sector 9 green       != Cosmos/Supabase/Netlify green
```

## Invariants

1. C0, A0, and G0 are peer roots. G0 is installer only for this exact work
   package.
2. Every operational task binds an existing AEN task, current epoch/fence,
   resource revisions, and accepted-custody digest. Sector 9 validates shape
   and freshness but cannot establish those AEN facts itself.
3. The recipient rereads `aen_status` before mutation. A stale, absent, or
   mismatched authority capsule stops the task.
4. A2A carries lifecycle and digest references. Large context remains in the
   local content-addressed store and is fetched only when needed.
5. Redis Streams accelerates delivery. The content-addressed spool is the
   replay source; the AEN ledger remains the authority source.
6. Queue delivery is at least once; Agentastic task and result wake-ups are
   idempotent and each consume a durable one-shot invocation permit before the
   supported `dev send` call begins.
7. An existing live Agentastic terminal may receive a bounded automatic local
   task. Sector 9 never launches a new provider session and never selects
   auto-approve mode in v1.
8. `LOCAL_HIGH` and `EXTERNAL` tasks may be represented but are held. Their
   existing AEN/Owner gates remain decisive.
9. No message body is executed as shell. The only injected text is a fixed,
   locally generated `consume` directive containing validated identifiers.
10. Redis, Agentastic, or OTel failure degrades to the prior AEN/PEACH path; it
    does not falsify work state or unpark an effect.
11. A1 and Cursor are outside the Sector 9 v1 root denominator.
12. Activation follows test, six-edge smoke, restart recovery, benchmark, and
    three-root receipt closure. Before that, the package is not status quo.
13. Automatic provider wake-up requires a current per-root runtime lease issued
    from the Owner-approved AEN Sector 9 operation task. The lease lasts no more
    than six hours and never authorizes an external product surface.
14. Task completion is genuinely two-way: the signed result must match the
    original outbound task, a named recipient, and an admitted terminal before
    the originating root is awakened.

## Standing local runtime authorization

The identical Owner prompt authorizes, after the AEN install work package is
approved, bounded automatic delivery of already-admitted `READ_ONLY` and
`LOCAL_LOW` tasks to the three named live terminals. This is an executing
local predicate: it causes `dev send` and therefore can cause a subscribed
provider CLI to process the task.

That standing authorization is deliberately narrower than an external-effect
permit. It excludes new provider sessions, auto-approve mode, secrets,
production changes, deploys, database mutations, signing, and broadcast.
It is materialized as a finite list of one-shot invocation permit IDs. A permit
is durably consumed before each task or result wake-up; timeout or ambiguous
delivery never restores it.
