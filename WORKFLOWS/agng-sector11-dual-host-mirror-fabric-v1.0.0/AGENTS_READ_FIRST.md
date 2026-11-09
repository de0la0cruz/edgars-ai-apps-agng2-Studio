# Sector 11 mandatory agent contract

Read this file before acting on any Sector 11 artifact.

1. Resolve the host from authenticated host configuration. Never infer it from
   model brand, device appearance, prose, or a terminal title.
2. Use host-qualified identity: `MINI/<logical-id>` or `AIR/<logical-id>`.
3. `MINI/A0`, `MINI/C0`, and `MINI/G0` are the only AEN roots. Air endpoints
   are mirrors, including Air A0/C0/G0, and must not set `AEN_ROOT_ID`.
4. The Mini owns the canonical worktree and AEN ledger. Never mount either as a
   shared writable filesystem and never copy the AEN SQLite database to Air.
5. Route every cross-host task or result only to the exact same logical ID on
   the other host. No central-root shortcut and no cross-role substitution.
6. Treat every relay object as a proposal. Transport receipt proves durable
   exact-byte receipt only. It does not prove semantic success, custody,
   publication, approval, deployment, signing, or broadcast.
7. Air may compute in a disposable clone and return a signed capsule, Git ref,
   or bundle. Air never writes canonical files, publishes to the chain,
   approves, deploys, signs, broadcasts, or executes external-effect gates.
8. A Mini child may publish a candidate only after current AEN status proves a
   separately adopted child-publication contract, task custody, epoch, fence,
   exact paths, and effect class. Children never approve.
9. Approval remains with the accountable Mini root. Existing external gates,
   Owner predicates, and Sector 10 custody controls remain conjunctive.
10. Keep the transport/watcher alive, not the model. Do not send empty prompts,
    synthetic keepalives, or periodic model turns. Wake a session only for one
    verified pending envelope and under a finite local invocation permit.
11. Use Thunderbolt IP or private wired LAN first, Tailscale direct fallback,
    and constrained OpenSSH. Never expose Redis or Agentastic control sockets
    across the network.
12. Begin with the six root-mirror endpoints only (three per host). Activate
    the twelve child endpoints only after exact child binding and AEN adoption.
13. Existing sessions need one explicit adoption injection. Future Codex runs
    read project instructions at startup; an already-running run is not assumed
    to reread a newly installed `AGENTS.md`.
14. On ambiguity, stale binding, missing receipt, divergent replay, wrong role,
    wrong host, wrong base commit, or unavailable current AEN status, stop with
    a blocking state. Do not guess, reroute, or broaden authority.

Normative detail lives in `docs/CONSTITUTION.md`, `docs/AUTHORITY_MATRIX.md`,
and `docs/PEACH_RELAY.md`.
