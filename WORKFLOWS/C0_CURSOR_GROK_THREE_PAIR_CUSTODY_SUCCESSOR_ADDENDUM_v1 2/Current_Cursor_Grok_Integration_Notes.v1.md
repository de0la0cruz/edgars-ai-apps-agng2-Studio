# Current Cursor–Grok integration notes

**Verified:** 2026-08-10. These are current product facts, not live account or authority receipts.

## Preferred route

Cursor's official Grok page states that Grok 4.5 is available in Cursor across desktop, web, iOS, CLI, and SDK. The canonical v2 path therefore prefers:

```text
CURSOR_HOSTED_GROK_4_5
manual model selection
Auto disabled
actual model/run/session captured
```

Sources: [Cursor Grok](https://cursor.com/grok), [Cursor models](https://docs.cursor.com/models/).

Cursor documents that `Auto` may select or switch models based on task and availability. That behavior is useful generally but unsuitable for an identity-sensitive handshake. The live binding must prove the actual selected model and route, not merely the requested label.

## Optional Grok Build route

The workspace contains a prior Grok Build onboarding order, content-addressed as:

```text
OpenAI_Codex_Steering_Prompt_AGNG_Grok_Build_Green_Book_Key_Pen_Bootstrap.v1.md
20cf81dfb56ec84c7e7e407f32f0bf571000b4888c4d138f71a0bf3d2baab67f
```

That order says it is not automatically live. If the v2 Owner bootstrap ratifies Grok Build, preflight must verify the actual installed executable/version, OAuth state, model, native session/channel, privacy controls, working directory, and no-write sandbox. Browser visibility and CLI execution remain separate predicates.

## Optional direct xAI route

xAI's current documentation supports:

- Bearer-authenticated inference routes;
- Grok 4.5 with function calling and structured outputs;
- custom function calls whose requested action is executed by the caller's code.

Sources: [xAI Inference API](https://docs.x.ai/developers/rest-api-reference/inference), [xAI Grok 4.5](https://docs.x.ai/developers/models/grok-4.5), [xAI function calling](https://docs.x.ai/developers/tools/function-calling).

The workspace credential-broker addendum is:

```text
OpenAI_Codex_Cojoint_Addendum_AGNG_xAI_API_Credential_Broker.v1.md
c3e2fcff2aeb9c4f6af93a557aeb50b8eddfbb2a688c88a1cc1c4b31ae6ecb59
```

It also states that it is not automatically in flight. Direct API routing is optional and must not replace a working Cursor-hosted or OAuth route without a separately admitted reason. The raw provider credential stays inside the secret broker and never appears in a model context, repository, transcript, log, receipt, screenshot, shell history, or ordinary `.env` file.

## Live facts still required

Before Grok can be admitted, the control plane must receive current evidence of:

1. actual account/organization and permitted route;
2. actual pinned model ID/snapshot and `Auto=false`;
3. actual Cursor conversation/session/agent-run or Grok Build native session;
4. actual quota/capacity and bounded handshake budget;
5. actual privacy, retention, training, telemetry, and excluded-data posture;
6. exact runtime source/worktree/profile/rules/hooks/plugins/MCP tuple;
7. fresh nonce challenge and broker-captured response;
8. one active Grok generation, lease/fence, and two-slot roster;
9. complete read-only calibration, independent audit, Owner acceptance, and `📗`;
10. participant-scoped operational `🔑` followed by a separate task-specific `🖊️`.

Until those are committed receipts, the route is available in principle but not live in this protocol.

## Route-neutral receipt law

All three usable routes and the fail-closed disposition share one `GROK_EXECUTION_RUNTIME_PREFLIGHT_RECEIPT` class. Its selected-route enum is exactly:

```text
CURSOR_HOSTED_GROK_4_5
GROK_BUILD_OAUTH_CLI
XAI_API_BROKER
BLOCKED
```

Exactly one branch is applicable. Downstream provider readiness, capacity, calibration, Green Book, operational authority, and runtime activation must repeat the same selected route, execution surface, actual model, runtime identity, and authenticated predecessor chain. The `BLOCKED` branch is representable but cannot produce operational authority or activation.

If fresh direct-Owner-selected route evidence later becomes favorable before any downstream authority or runtime exists, the v2 schema permits only the bounded same-head `RESTORE_FROM_BLOCKED_PREACTIVATION` sequence—preflight first, provider route second—with strict generation/fence advancement and full UNKNOWN reservation. A blocked sentinel is never relabeled through ordinary renewal.
