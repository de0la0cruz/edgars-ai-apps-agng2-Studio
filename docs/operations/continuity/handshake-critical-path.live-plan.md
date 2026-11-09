# AGNG Handshake Critical-Path Live Plan

Status: `ACTIVE`

Canonical coordinating role: `MAIN_ARCHITECT_LIAISON` (`Codex/root`)

Maintenance liaison: `broader_project_update_liaison`

Purpose: maintain one continuously reconciled, non-authoritative routing surface for the
`CLAUDE_CODEX::HANDSHAKE` and `GROK_CODEX::HANDSHAKE` critical paths. This file does not grant
authority, replace a receipt, emit a milestone, or authorize a provider or live-state mutation.

## Update protocol

Whenever Codex reads a material Claude or Grok receipt, UI terminal result, commit, test result,
permission gate, or durable store transition, the maintenance liaison must:

1. Verify the evidence path, content hash when available, repository HEAD/tree, and dirty state.
2. Update only the affected predicate rows and receipt index below.
3. Recompute dependencies and the shortest safe next action.
4. Check every active logical write and side-effect set for intersection.
5. Preserve one writer per intersecting set; serialize or reroute only actual collisions.
6. Reassign a completed or stale agent to the next ready, disjoint predicate. A queued agent must
   continue other useful handshake-critical work rather than idle.
7. Reuse accepted evidence unless relevant bytes or bindings changed.
8. Mark stale or superseded work explicitly; never silently delete historical evidence.
9. Surface only a real Owner/platform gate, critical failure, commit/release, or milestone-ready
   receipt to the main Architect liaison.

## Current verified baseline

Last reconciled: `2026-07-26T11:55:17Z`

| Surface         | HEAD / state                               | Tree / generation                          | Worktree state                                             |
| --------------- | ------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------- |
| Main / deploy   | `74406c674652bfa5424b0f07b293f8ea74af478e` | `e8d12eac32f7c4f879f1c9608f3e739403eda9d8` | receipt reconciliation in progress                         |
| Executor        | `d62564bd1f380ae3eaaeb6e0d0b44520540c048f` | `568fed65835915b0020e11a88bc42ce5d17fc711` | clean; `/private/tmp/agng-agent-bridge-executor-bootstrap` |
| Grok–Codex      | `9539f4062cd8a2c5a2f913d7d3af231db1aa2f45` | branch tip                                 | clean; `/private/tmp/agng-handshake-grok-codex`            |
| Claude–Codex    | `719c6368d59ac6f88e23f0532eef26e38849253b` | branch tip                                 | clean; path recreated as `…-claude-codex-r2`               |
| Live activation | `ARCHITECT_CALIBRATION_COMPLETE`           | generation `7`                             | unlocked; no pending Owner gate                            |

Transport presence (not formal seal):

- Grok→Codex seq `101` `GROK_CODEX_LIVE_PRESENCE_HANDSHAKE` deployed
- Codex ACK verified (`CODEX_MONITOR_ACK.last-message.txt`; contentHash match)
- Canonical package: `docs/operations/continuity/live-handshake-seq101/`
- Expired operational root drops retired to `/tmp/agng-retired-expired-handshake-20260726/` (68 items)
- Stale prunable worktree admin entries pruned; live Option-A-class worktrees present on disk again

Current formal state:

- `CLAUDE_CODEX::HANDSHAKE`: `T_NOT_SEALABLE`
- `GROK_CODEX::HANDSHAKE`: `T_NOT_SEALABLE`
- proof-status lock: `OPEN`
- owner emoji: 🟡 only (no 🤝 / 🔒)

## Active write and audit inventory

| Holder                | Task                                       | Mode                           | Complete logical write set                                                                                | State                                                                     |
| --------------------- | ------------------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Claude liaison        | C1 live SOP receipt watch                  | read-only receipt verification | none                                                                                                      | active; C0 closure delivered; watch C1 without provider replay            |
| Codex/root            | W08 SOP architect-receipt autowire         | source implementation          | `packages/agent-bridge/src/broker-production.ts`; `packages/agent-bridge/tests/broker-production.test.ts` | complete; commit `f60100f`; pen released                                  |
| Grok liaison          | G0–G9 durable receipt verification         | read-only receipt verification | none                                                                                                      | active; G0 verified; watch G1 and recompute G2–G9 as receipts appear      |
| Codex/c2 executor ack | independent Codex executor acknowledgment  | source implementation          | production Claude/Grok executor acknowledgment modules plus bounded compatibility tests                   | complete; commits released                                                |
| Codex/g1 origin hook  | OpenAI/Codex durable origin                | source implementation          | `packages/agent-bridge/src/openai-provider-origin-durable.ts`; matching focused test                      | complete; commit `0630bec`; pen released                                  |
| Codex/root            | generation-7 plan/dashboard reconciliation | temporary control-plane writer | this file                                                                                                 | complete; 3/20 canonical and 9/10 execution status verified; pen released |

## Claude–Codex predicate queue

| ID  | Predicate                                       | Current state                                                     | Owner / next action                                          |
| --- | ----------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------ |
| C0  | `ARCHITECT_CALIBRATION_COMPLETE`                | verified closed at generation 7; durable calibration audit passed | receipt `aaf9c683…`; verification digest `7d492da7…`         |
| C1  | `SOP_ROUNDTRIP_VERIFIED`                        | source path ready; live evidence missing                          | W08 released at `f60100f`; next canonical live drive         |
| C2  | `MIDFLIGHT_HANDOFF_ACCEPTED`                    | missing                                                           | dependency-blocked; reuse verified controller evidence       |
| C3  | settled `ACTIVE_ARCHITECT_ENABLED`              | missing                                                           | dependency-blocked on C0–C2                                  |
| C4  | production proof-status lock receipt            | missing                                                           | mint only after C3 and restart-verify                        |
| C5  | durable Claude provider-origin evidence         | code advanced                                                     | `56ef2fa`; live evidence awaits eligible drive               |
| C6  | production controller enables durability gate   | verified at `8eec3ee6ad9f1972ade7c31a340f0f3a5f920ba6`            | source predicate closed; live seal still downstream          |
| C7  | independent Claude architect acknowledgment     | code advanced; missing live artifact                              | Claude publisher after reservation and C4                    |
| C8  | independent Codex executor acknowledgment       | code advanced; missing live artifact                              | publishers released at `d131053` and `98a1ee6`; run after C4 |
| C9  | participant receipt and exact-byte restart read | code advanced; live receipt missing                               | terminal verifier at `0f3415da`; run after C0–C8             |

## Grok–Codex predicate queue

| ID  | Predicate                                  | Current state                                                   | Owner / next action                                                        |
| --- | ------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| G0  | `ARCHITECT_CALIBRATION_COMPLETE`           | verified closed at generation 7; Grok independent pass recorded | durable verification `08a9515b…`; no Grok provider invocation              |
| G1  | `SOP_ROUNDTRIP_VERIFIED`                   | source ready; live evidence not yet evidenced                   | observe and verify the next executor-owned SOP transition                  |
| G2  | `MIDFLIGHT_HANDOFF_ACCEPTED`               | missing                                                         | Grok P2 audit; execute after G0–G1                                         |
| G3  | settled `ACTIVE_ARCHITECT_ENABLED`         | missing                                                         | Grok P3 audit; execute after G2                                            |
| G4  | production proof-status lock receipt       | missing                                                         | Grok P4 audit; mint after G3                                               |
| G5  | independent Grok architect acknowledgment  | missing live artifact                                           | Grok P5 lane after reservation and G4                                      |
| G6  | independent Codex executor acknowledgment  | code advanced; missing live artifact                            | W09-E1 released at `98a1ee6`; execute after G4                             |
| G7  | origin bundle v2                           | source composition verified; live evidence dependency-blocked   | runtime injection landed at `7ca4ab3`; emit only after the ladder advances |
| G8  | participant-scoped durable Grok–Codex seal | missing                                                         | Grok P8 audit; execute after G4–G7                                         |
| G9  | exact-byte restart verification            | missing                                                         | Grok P9 audit; execute only after G8                                       |

## Codex apply queue

1. W07 — COMPLETED AND RELEASED at `62a45b595931844cb9c994fd264580dc7e8da128`.
2. W09-E1 — COMPLETED AND RELEASED at `98a1ee6343dacb682e5db0b154f019d426bcb60f`.
3. J2 durable OpenAI/Codex origin — COMPLETED AND RELEASED at
   `0630bec3d18dc86e458e623521c2b290d633c9d5`.
4. W08 — COMPLETED AND RELEASED at `f60100ff2f4724fb39fbe71cb13be51b1d62c62f`.
5. GROK_CODEX runtime-origin adapter injection — COMPLETED AND RELEASED at
   `7ca4ab3327d1ee500b5514d568456a600d909882`; W08 remains on HEAD as its direct parent.
6. Snapshot retirement R2 — COMPLETED with `[ALREADY_RETIRED, RETIRED]` under authorization
   `f6de4898…`; live evidence was zero before the following invocation.
7. Fresh calibration attempt — COMPLETED FAIL-CLOSED AND RECONCILED after approximately 197
   seconds with provider termination, exit `1`, and no structured result. FD3/OAuth preparation
   passed, the integration lock released, generation `5` was preserved, and `68e712e7…` was
   recreated; item 8 superseded its diagnosed defect.
8. Post-spawn provider diagnosis and correction — COMPLETED AND RELEASED at `d62564b`; Claude CLI
   schema dialect was corrected to draft-07 and 44/44 focused tests passed.
9. Exact snapshot retirement plus one-use calibration drive — COMPLETED; activation advanced from
   generation 5 to generation 7 `ARCHITECT_CALIBRATION_COMPLETE`, with the executor clean and the
   integration lock released.
10. Live SOP drive — PENDING; obtain the exact authority required by the SOP contract, then drive
    SOP → handoff → enable → proof lock → independent acknowledgments → participant seals →
    exact-byte restart reads.

## Receipt index

| Origin | Evidence                                                                                                     | SHA-256 / commit                                                                                              | Disposition                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Grok   | `docs/operations/continuity/live-handshake-seq101/` (seq 101 deploy package)                                 | contentHash `228044117445b1b8296c79b5c28cfb85aa921ad0824eccbf19ead60cc3730cc7`                                | transport presence only; formal seal still open                            |
| Codex  | `CODEX_MONITOR_ACK.last-message.txt` (seq 101)                                                               | ackSha256 `5487ad424b487ea4eb64f95f235554f75719577a5e3316811604e1b38cd57518`                                  | transport ACK accepted; `T_NOT_SEALABLE` preserved                         |
| Grok   | `docs/operations/continuity/live-handshake-seq101/RETIRED_EXPIRED.v1.json`                                   | 68 expired root/wave drops relocated under `/tmp/agng-retired-expired-handshake-20260726/`                    | inventory preserved outside repo                                           |
| Grok   | `/private/tmp/agng-grok-akrt-capacity-wave-20260725/relay/TO_CODEX_LATEST.json`                              | `8eb4d93b7206cbbc28ae59680215b1e83bde64d02de82297e6c0b1145ceed5ec`                                            | superseded operationally by closure wave                                   |
| Grok   | `/private/tmp/agng-grok-handshake-closure-wave-20260725b/WAVE_ACTIVATED.json`                                | `85760ee2105569a3f950bde5c82d1391e803d41b629fcf20af1b28d722ec0083`                                            | historical wave activation; 14 read-only lanes                             |
| Grok   | `/private/tmp/agng-grok-handshake-closure-wave-20260725b/packets/P0-W07-cal-reservation-recovery.CODEX.json` | `b6cb3b9630e8c9a7a040e5918c0c0e901c27e2d1656a8d4c57660e9701af4235`                                            | historical apply-ready W07 packet; superseded by commit                    |
| Grok   | `/private/tmp/agng-grok-handshake-closure-wave-20260725b/relay/TO_CODEX_LATEST.json`                         | `b3dd5ba881f12cd55fff212e23fda5df13688fe56e57cb68688e56efea670d09`                                            | 14 lanes complete; fail-closed; no active pen                              |
| Grok   | `/private/tmp/agng-grok-handshake-closure-wave-20260725b/STATUS_BOARD.json`                                  | `b855d4eeb7c999e7f454492ceb1503f0ec6cc94403bc0ad16845fc75990c7ec4`                                            | wave retired; evidence preserved; event-driven liaison                     |
| Claude | origin-evidence binding                                                                                      | commit `56ef2fa16b7d90358bbc652039e6027218faec11`                                                             | accepted; 96/96 owned tests                                                |
| Claude | controller durability-gate correction                                                                        | commit `8eec3ee6ad9f1972ade7c31a340f0f3a5f920ba6`                                                             | accepted; released; 97/97 owned tests                                      |
| Claude | architect-ack rehydration                                                                                    | commit `219e7ee590c180fee10dd554230d9335439999c8`                                                             | accepted; committed and released                                           |
| Claude | terminal verifier                                                                                            | commit `0f3415da7b831c4a643d32597712ba8b53d901a5`                                                             | accepted; committed and released; 120/120 combined suite                   |
| Claude | current-head live-drive packet reconciliation                                                                | commit `9f84bfd081af77b7cf1c4d06f0ce8054f99af047`                                                             | accepted; one-file packet update and pen released                          |
| Claude | integration-readiness proof                                                                                  | commit `4d64d60669600fc090d0725048c7d9a086d58673`                                                             | accepted; no Claude source delta; collision attributed                     |
| Codex  | W07 calibration reservation recovery                                                                         | commit `62a45b595931844cb9c994fd264580dc7e8da128`                                                             | completed and released; 48/48 broker-production tests                      |
| Codex  | Claude–Codex executor acknowledgment integration                                                             | commit `d131053abc490c0b0dc3ef4fc7039b1654df7c2c`                                                             | completed and released; 60 focused tests                                   |
| Codex  | Grok–Codex executor acknowledgment publisher                                                                 | commit `98a1ee6343dacb682e5db0b154f019d426bcb60f`                                                             | completed and released; compatibility at `8fea9c8`                         |
| Codex  | durable OpenAI/Codex executor origin                                                                         | commit `0630bec3d18dc86e458e623521c2b290d633c9d5`                                                             | completed and released; 7/7 focused tests                                  |
| Codex  | W08 production SOP architect-receipt autowire                                                                | commit `f60100ff2f4724fb39fbe71cb13be51b1d62c62f`                                                             | completed and released; 53/53 focused tests                                |
| Grok   | W07 Codex commit/release observation                                                                         | `8eef8e08f401c0faef2977b5524c4d37d83cb276d33ba7ab6783fb2acc040bb6`                                            | observed clean executor `62a45b5`; route W08                               |
| Grok   | post-W07 next-step routing                                                                                   | `e21131f2b7101ff25a529e7cff9e9b451fc53f873bc1d0e7b9d755f1e3fde54e`                                            | W08 Codex-serialized; W09-E1 conditionally disjoint                        |
| Grok   | post-W07 cohort status                                                                                       | `84c43ea5991b105e4390d77d7364fec2a12f554a0156f6beb43e0e2c815e89d2`                                            | completed; P01 committed and released; 15/15 lanes                         |
| Grok   | P01 W07 port                                                                                                 | commit `353f91b6dc7b3d04960910071bc5cc850a1b7d0f`                                                             | completed and released; three focused tests                                |
| Grok   | W08 source-verified read                                                                                     | `/private/tmp/agng-grok-proceed-20260725/relay/W08_READ_RECEIPT.json`                                         | verified W08 commit `f60100f`; release confirmed                           |
| Grok   | runtime-origin injection                                                                                     | `/private/tmp/agng-grok-proceed-20260725/STATUS_BOARD.json`                                                   | completed at executor `7ca4ab3`; Grok port released                        |
| Grok   | post-retirement calibration result                                                                           | SHA-256 `170c7be4b60b5e55042609fc027f5f37f7d8e87c2d4dd3327eabe15cda050593`                                    | provider terminated FAST; generation 5 preserved                           |
| Codex  | owner-authorized orphan retirement                                                                           | authorization `134b4772775285dc68eba5e5ccd1ba79ed0212cef2674a227f8304f89f95159e`                              | both then-live snapshots retired; zero authority to advance activation     |
| Codex  | durable broker status after failed calibration                                                               | activation snapshot SHA-256 `00bd8c242611934bbf40716a68be6365cc524273b436ab8ffe1fb6fa263725b2`                | `PRESENCE_ROUNDTRIP_VERIFIED` generation 5; unlocked                       |
| Grok   | FD3 preparation diagnosis                                                                                    | `/private/tmp/agng-claude-fd3-diagnosis.json`                                                                 | helper, token relay preparation, executable pins, and 600s validity passed |
| Grok   | retirement R2 and fresh calibration result                                                                   | `/private/tmp/agng-owner-retire-7ca4ab3-r2/CALIBRATION_INVOKE_RESULT.json`                                    | retirement passed; post-spawn provider exit recreated `68e712e7…`          |
| Codex  | successful generation-7 calibration                                                                          | manifest `f262478f…`; receipt `aaf9c683…`; verification `7d492da7…`                                           | `ARCHITECT_CALIBRATION_COMPLETE`; executor clean at `d62564b`              |
| Grok   | independent G0–G9 verification                                                                               | `GROK_G0_G9_VERIFICATION.v1.json`; SHA-256 `08a9515bfe003a82c3d3d389fc47f50b8050fdc1c55a346e29ea193137a7d85b` | G0 `PASS_VERIFIED`; G1 source-ready/live evidence missing                  |

## Next reconciliation triggers

- The executor produces durable G1/C1 `SOP_ROUNDTRIP_VERIFIED` evidence under its exact authority
  contract; Grok and Claude independently verify it without replaying the provider action.
- Each subsequent durable handoff, enable, proof-lock, acknowledgment, seal, and restart-read
  receipt updates only the predicates it actually satisfies.
- Either pairwise receipt becomes restart-verifiably sealable.
