# Architecture

## Components

```text
C0 exact request producer
  -> C0-writable / gateway-readable request spool
  -> Pushover notification with supplementary Shortcut URL
  -> Owner iPhone
  -> ordinary OpenSSH over Tailscale
  -> dedicated _agngmobile forced gateway
  -> gateway-only decision spool + Ed25519 decision
  -> automatic root-sealed broker (LaunchAgent)
  -> AEN exact E4 permit transaction
  -> root-sealed effect registry adapter
  -> independent readback
  -> AEN ledger receipt + local digest-only receipt
```

The request and decision spools have different writers. C0 can create request candidates but cannot mint gateway decisions. `_agngmobile` can read committed requests and write signed decisions but cannot write the worktree, AEN database, provider state, or execution spool.

## Standing delegation

The existing AEN Owner key signs the gateway decision key and policy into `owner_mobile_delegations`. That converts a gateway-authenticated phone response into bounded delegated Owner authority. The delegation is installed once and has a validity window. Every external request remains individually bounded.

## Exact permit transaction

`src/aen-executive.mjs` runs `BEGIN IMMEDIATE` and verifies:

1. AEN event chain.
2. Gate bundle head is an ancestor of the current chain.
3. Current epoch/fence.
4. Three current root attestations.
5. Three sealed pairs.
6. Twelve valid W5-W8 records.
7. Current E1/E2/E3/E5/E6/E7 evidence digests.
8. PENDING exact AEN owner request and binding hash.
9. G0 task is RUNNING with no Owner hold.
10. Exact accepted G0 EXECUTE/CONTROL custody.
11. Active standing delegation and decision signature.

It then inserts one request-unique/idempotency-unique permit and exact authorization. Compare-and-swap permits only one broker worker to own dispatch.

## Effect registry

The Owner seals `effect-registry.v2.json` as root-owned bytes. Each enabled entry binds:

- one effect class;
- G0 as executor root;
- exact executable path and digest;
- exact argv prefix and output contract;
- exact readback executable/prefix;
- allowed environment-key names;
- allowed cwd roots;
- maximum timeout.

The broker never executes response text. It uses `spawn` with an argv array and `shell:false`. Production executables must be root-owned, single-link regular files without group/world write access. An interpreter (`node`, Python, Ruby, Perl, or a shell) may execute only a script inside the root-owned installed package whose digest appears in that package's verified manifest; `/usr/bin/env` is forbidden as an effect executable. Otherwise the adapter must itself be the exact root-owned executable whose digest the registry seals.

## Automatic dispatch

The LaunchAgent continuously scans gateway-owned `.ready` decisions. A production external approval has `automaticDispatchRequired=true`; the broker establishes and claims its permit immediately. The `execute` command is an operational/recovery entry point, not a required second approval.

The LaunchAgent is a bounded software executor endpoint, not a fourth root and not a claim that the C0 model owns G0 custody. Its macOS account is only the host process identity. For every external plan, the accountable AEN task remains G0, and the broker refuses dispatch unless that exact G0 task is already `RUNNING` with the exact accepted surface token. C0 holds only request-spool/notification custody. The install work package therefore schedules the G0 effect task and C0 request-opening task concurrently in separate work orders; C0 waits for the returned G0 task/token facts without waiting for that task to complete.

## Local routing remains separate

Local and A1 decisions may still use referential inbox handoffs. External classes are rejected by `admit`; only the executive broker may consume them. A1 is not added to AEN roots, PEACH, custody, or pair validation.
