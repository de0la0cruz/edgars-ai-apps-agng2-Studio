# Sector 12.5 constitutional addendum

This document supersedes only the enumerated Air/AEN-publication prohibitions.
Every unmentioned Sector 9–12 and AEN rule remains in force.

## Narrow successor rules

1. Air is a legitimate author of an AEN chain publication proposal.
2. Air may broadcast only exact Mini-signed `TxRaw` bytes under an unexpired,
   one-shot, transaction-digest-bound release.
3. Air is never the approver or signer. It receives no AEN signer key and no
   authority to edit the approved transaction.
4. `MINI/A0`, `MINI/C0`, and `MINI/G0` are the only approving roots. Approval
   follows the proposal's A/C/G domain, not whichever root is idle.
5. The exact Mini counterpart verifies the Air author's bytes before the domain
   root approves.
6. For allowlisted AEN publication messages only, the Owner-ratified standing
   policy lets an exact Mini root approval replace a new per-transaction Owner
   prompt. The root approval materializes both the exact signing admission and
   one exact post-sign broadcast permit.
7. Signing and broadcast remain distinct effect attempts and receipts even
   though no second interactive approval is required between them.
8. All other Cosmos operations retain their prior Owner and external-effect
   gates.
9. A chain commitment may make an AEN event canonical on chain; it does not
   mutate or replace the Mini's local source worktree.
10. Finality is established by consensus/readback evidence, never by the Air,
    Mini, relay, or root merely declaring success.

## Exact supersession map

| Predecessor statement | Successor interpretation |
|---|---|
| Sector 11 `airMayPublish=false` | False for approval/signing/canonical local writes; true only for authored proposals and post-approval exact-byte broadcast |
| Sector 11 “Air never ... publishes ... broadcasts” | Superseded only by rules 1–3 above |
| Sector 11 authority plane “blockchain on Mini only” | Local keys/approval remain Mini-only; the public AEN chain and RPC read surface are reachable from Air |
| Sector 12 “Air never ... approves” | Unchanged |
| Sector 12 “Air never mutates canonical registry” | Unchanged; an AEN commitment is not a registry file mutation |
| Separate Owner SIGN and BROADCAST prompts | Combined into one root-approved, digest-bound publication release only under the adopted standing policy |

## Standing policy boundary

The standing policy must whitelist exact AEN publication type URLs and constrain
their fields, payload size, public-data class, gas, fee, timeout, signer
partition, expected poststate query, and expiry. The default-deny list includes
bank, staking, governance, validator/consensus, distribution, evidence,
slashing, mint, upgrade, authz, feegrant, group, IBC, and contract
administration. A new type URL is not “similar”; it requires a WRITE_FORWARD
policy successor.

Generic `x/authz` is deliberately excluded because its generic authorization is
unrestricted for the selected message type. A custom on-chain authorization
may be evaluated later only if it enforces the same field-level limits and does
not remove Mini per-transaction root approval.
