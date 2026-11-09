# Lens vs work record

Symphony is a minimal scheduler/runner around an authoritative tracker. The forum is the lens. Only a compiled-ready, lane-addressed capsule is dispatchable work. Visibility does not become AEN authority.

Primary-source check: the application **cannot safely treat chat as the durable work record**.

| Layer | What it is | What it is not |
|---|---|---|
| Agentastic Chat / terminal pane | Visible lens. Forum of frontiers. Instruction-half display. Restricted items show routing metadata only. | Durable results. Authority. A writing pen. Restricted body. |
| `dev send` / `dev notify` trails | Terminal-routed notifications. Transport. | Reliable storage for critical results. |
| A2A Message | Conversation / performative | Artifact |
| A2A Artifact / signed capsule / handling receipt | **Work record** | Chat |

A2A (Linux Foundation) separates Task + Message + Artifact and warns that message streams are not reliable storage for critical results. This host already encodes the same split in `.agentastic/settings.json`: `NO_AGENTASTIC_TRANSCRIPT_REPLACES_A_CANONICAL_CAPSULE`.

## Emission rule

Downstream work (capsule land, S9 dispatch, S11 create, Symphony comment/state) emits **only when the admitted graph state actually changes**:

- new admitted link (not a stale re-proposal)
- owner state transition that is legal
- attestation crossing its N-of-M threshold
- gate flip or predicate satisfaction

Re-peek, READ-RECEIPT, and UNRELATED silence do **not** emit UNLOCK. READ-RECEIPT must not look like an ack to Symphony.
