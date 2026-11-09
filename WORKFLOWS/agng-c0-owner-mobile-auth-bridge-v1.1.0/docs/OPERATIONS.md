# Operations

These commands are lawful only after final root trust, C0 local install, authenticated C0 invocation, and exact AEN task custody. Examples do not create that state.

The packaged C0 binding remains `CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK`. The relay structurally validates an operation-context projection but does not authenticate its underlying MCP call. The human/operator and accountable roots must preserve the exact fresh `aen_status` evidence outside this package and independently reread it at admission and receipt.

## Preflight

1. call `aen_status`, preserve the exact authenticated MCP readback separately, and create a fresh operation-context projection that binds its digest;
2. run the root-installed sealed runtime and CLI with `doctor --context <context.json>`;
3. verify root trust, installed-source/runtime digests, split-spool permissions, local install receipt, and current task/fence;
4. ensure the request is necessary: read-only operations and auto-loop `WORK_PACKAGE`/`CUSTODY_ALLOCATION` do not use this relay.

## Open

Create an open specification validated by `schemas/open-spec.schema.json`. External classes require exact subject and scope digests, exact target, a named route, and the appropriate authorized operation in the C0 context.

```sh
/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/src/cli.mjs open --spec /abs/request.json --context /abs/fresh-context.json
```

Use `--no-push` only for an explicit dry run; its receipt proves no device delivery. The output `MOBILE_REQUEST_OPENED` proves a committed request and push state only.

`OTHER` is zero-effect. Use it only for classification or a referential A0 audit that causes no filesystem, process, provider, financial, production, database, or chain mutation. Live provider generation is parked and has no admitted class; never label it `OTHER`.

## Inspect and submit

The Owner Shortcut reaches the gateway through the restricted SSH key:

```text
inspect <requestId>
submit <requestId> <strict-base64url-envelope>
```

These are protocol strings, not local shell instructions. Only the root-installed forced command may handle them. A direct library/test call without the gateway capability produces `TEST_ONLY_NOT_ADMISSIBLE`.

## Wait and status

```sh
/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/src/cli.mjs status <requestId>
/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/src/cli.mjs wait <requestId> --timeout 60
```

Wait timeout changes no state. Server expiry is a typed terminal and never becomes approval.

`status.v1.txt`, CLI `status`, and the `status` field returned by `inspect` are nonauthoritative projections. `status.v1.txt` may remain `PENDING_NONAUTHORITATIVE`; do not poll or parse it as the decision record. The JSON status views carry `statusProjectionAuthoritative=false`. A decision exists only when the gateway-owned signed decision and matching `.ready` verify under current root trust.

## Admit

Obtain a second fresh `aen_status` and admission context; do not reuse the opening context blindly.

```sh
/usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/runtime/node /usr/local/libexec/agng-owner-mobile-auth-bridge-v1.1.0/src/cli.mjs admit <requestId> --context /abs/fresh-admission-context.json
```

Admission verifies the root-pinned signed decision, checks current task/operations/custody, archives the request, and may publish target-specific immutable handoffs. Every admission receipt keeps routed-work, external-effect, E4, custody, and semantic-outcome flags false.

`MODIFIED` external/provider bytes require a successor request. `NEED_INFO` requires a new request ID. `DENIED`, `EXPIRED`, and `QUARANTINED` never route executable work.

## Recipient duties

- A0 independently audits exact referenced bytes and cannot self-promote a result.
- G0 verifies all current task/effect gates and obtains any required separate AEN Owner seal before an external action.
- A1 accepts only exact UI paths under a separately committed UI pen.
- all recipients treat Agentastic inbox text as a pointer to immutable bytes, not authority.

## Logs and notifications

Log IDs, digests, typed terminals, and redacted reason codes. Do not log raw quarantined responses or secrets. Pushover metadata and transport receipts do not establish human receipt. Alerts should identify the next human action without exposing subject bytes.

`AGNG_PUSHOVER_TOKEN` and `AGNG_PUSHOVER_USER` are present in the C0 notifier process environment for a live push. Treat that process boundary as secret-bearing: do not dump its environment, pass it through `sudo`/SSH, attach a debugger, include it in crash reports, or expose it to `_agngmobile`, Agentastic, tests, or receipts.

## Health review

Periodically verify installed-source and root-trust digests, gateway/C0 identities and spool modes, decision-key age/compromise indicators, SSH restrictions, host-key pin, tailnet policy, pending/expired requests, unknown effects, archive continuity, and current AEN protocol compatibility. Drift closes the bridge; it never silently downgrades a control.

Periodic review does not rotate trust. Any key/trust replacement is manual, closes admission, and requires a fresh Owner-reviewed root-sealed successor ceremony plus renewed probes.
