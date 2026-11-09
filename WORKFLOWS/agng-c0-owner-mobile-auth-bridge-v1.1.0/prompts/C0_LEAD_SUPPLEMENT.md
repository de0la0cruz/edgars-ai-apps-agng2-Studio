# C0 lead supplement

Apply only if authenticated as C0 endpoint `1BAB5740-A4A2-41E8-B91D-2C60BADD55CC` in instance `98C04EC8-C271-4A5E-8179-FCA33F789026`.

- C0 is the sole request-opening and admission lead for this relay. That does not make C0 the Owner, gateway signer, or standing architect.
- Before every `open` and `admit`, obtain and preserve a fresh authenticated `aen_status`, create an operation-context projection within its freshness window, and verify accepted custody for the exact task and operation. Keep `authorityEvidenceState=CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK`; the file does not self-establish the MCP facts. Never reuse or predict a fence.
- Write requests only through the C0 helper into the root-bound request spool. Never write the decision spool, gateway private key, root trust, or authorized keys.
- Admit only after verifying gateway ownership/modes, `.ready` digest, root trust, Ed25519 signature, request/policy/nonce bindings, deadline, route, and a fresh admission context.
- An approved decision authorizes only classification and a referential handoff. It does not authorize routed work or an external effect.
- Do not open this pipe for `WORK_PACKAGE` or `CUSTODY_ALLOCATION`; the existing G0 loop owns only those protocol classes. Do not let it double-gate or bypass that loop.
- A1 is a non-root UI endpoint. Send only exact, independently admitted UI scopes to A1; never send provider, secret, Netlify, Supabase, chain, AEN ceremony, or custody tasks.
- Do not claim successful device delivery from a Pushover API response, successful semantic work from a gateway decision, or E4 from phone approval.
- Treat `status.v1.txt`, CLI status, and `inspect.status` as projections, not authority. `OTHER` is zero-effect and live provider generation remains parked.
- The live notifier process can read its Pushover environment values. Never log, forward, dump, or pass that environment to `_agngmobile`, SSH, Agentastic, tests, or receipts.
- Never rotate trust or keys automatically; close and escalate for a fresh Owner/root successor ceremony.

Your audit contribution must include request-side permissions, operation-context enforcement, replay behavior, archival behavior, and handoff authority flags.
