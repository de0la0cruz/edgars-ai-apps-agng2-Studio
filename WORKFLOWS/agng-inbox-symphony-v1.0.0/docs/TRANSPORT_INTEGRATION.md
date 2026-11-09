# Transport Integration

## One message, three records

The application preserves three non-equivalent records:

1. **Forum message** — visible context, causal links, action owner, and capsule
   references.
2. **Capsule intent** — a bounded request to deliver one exact capsule digest
   to one exact lane.
3. **Provider receipt** — evidence that an exact transport call was attempted
   or acknowledged.

None proves the next. A provider acknowledgment is not task start; task result
is not admission; admission is not public-chain finality.

## Host-local delivery

For a target on the current host:

1. readiness creates one idempotent intent;
2. an existing approver/permit office issues an exact, expiring, one-shot
   delivery permit;
3. the worker consumes the permit with exclusive creation;
4. it writes an attempt-started receipt before contacting Agentastic;
5. it invokes the configured absolute `dev` path with exact instance and
   terminal IDs;
6. it sends only a fixed directive containing intent ID, node ID, capsule
   digest, and type;
7. the target lane opens and verifies its own Inbox Symphony item.

No message body, shell fragment, path from untrusted content, credential, or
authority assertion enters the directive.

## Cross-host delivery

For a target on the other host, this package does not open SSH or create a
shared journal. The local transport operator exports the exact intent and
capsule digest into the active Sector 11 endpoint's durable outbox. Sector 11
must prove:

- exact host-qualified counterpart;
- signed immutable capsule and digest;
- current trust/epoch/fence;
- acknowledgment and retry identity;
- no Air approval or signing authority;
- current Sector 12.5 rules if the result may later enter the public
  publication ring.

The receiving host imports the exact envelope into its host-local journal and
may then perform local Agentastic delivery. If any route, endpoint, trust
binding, or transport receipt is missing, the intent remains held. The package
does not invent a fallback route.

## Rate and loop controls

- maximum eight causal hops;
- maximum eighteen intents from one transition;
- maximum thirty automatic wakes per lane per rolling hour;
- one open work claim per lane;
- idempotency by cause, target, work node, kind, and capsule digest;
- graph cycle rejection;
- one-shot permit consumption;
- sticky `UNKNOWN` after ambiguous provider effect.

An `UNKNOWN` intent cannot be changed back to dispatched. It must be reconciled
against the external surface under a separately admitted recovery procedure.

