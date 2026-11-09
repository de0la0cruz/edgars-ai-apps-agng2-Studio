# Sector 14 authority matrix

| Effect | Owner | Mini C0 | Mini A0 | Mini G0 | Coordinator/native signer | Docker verifier | Mini Cosmos signer | Air lane |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Read package/live facts | yes | yes | yes | yes | bound subset | bound subset | bound subset | released subset |
| Lead implementation | directs | yes | no | records | no | no | no | no |
| Independently audit | may review | no | yes | no | no | verifier-only | no | no |
| Bind physical host | adopts | verifies | audits | writes | reads | reads projection | reads digest | no |
| Enroll/rotate SEP key | authorizes | implements | audits | records | invokes API | no | no | no |
| Supply hourly root liveness evidence | no | C0 endpoint/session/runner facts | A0 endpoint/session/runner facts | G0 endpoint/session/runner facts | collects and host-signs logical records only | pre/postchecks each | no | no |
| Bind due-time slot execution state | no | no | audits protocol | selects current AEN/finality and signs exact receipt under measured G0 custody | validates and consumes receipt; cannot invent current state | no | no | no |
| Sign hardware envelope | no | no | no | no | SEP operation only | no | no | no |
| Admit AEN event | no | no | no | yes | proposes | no | no | no |
| Change policy/cutover | adopts | proposes | audits | records | no | no | no | no |
| Sign Cosmos transaction | adopts standing policy | custody role retained; no hourly SEP label substitutes | independently audits custody; no hourly SEP label substitutes | admits exact aggregate and custody join | no | no | yes, exact object only | no |
| Broadcast exact TxRaw | no | no | no | no | no | no | allowed path | Sector 12.5 one-shot only |
| Accept finality into Sector 14 | no | integrates adapter | independently audits custody evidence | records validated join | no | no | no | no |
| Validate final activation record | no | integrates measured surface | independently recomputes | supplies read-only evidence | side-effect-free validator | no | no | no |
| Register validated final activation | no | verifies integration | audits receipt | sole atomic writer | invokes measured G0 authority only | no | no | no |
| Compute current LIVE | accepts policy | reads | audits computation | supplies atomic read | read-only evaluator | no | no | no |

“Yes” never bypasses the custody scopes, AEN epoch/fence, root-domain limits,
standing authorization, or Owner gates defined elsewhere. The table allocates
roles; it does not manufacture authorization.

The same Mini SEP key performs all three root-labeled hourly signatures. Those
labels bind endpoint/session/runner evidence; they are not independent root
keys or approvals. Package adoption, cutover, exception, and Sector 12.5
custody artifacts remain separate authority records.

The G0 Ed25519 execution-binding receipt is current-state custody evidence, not
an autonomous hourly root approval or a fourth SEP envelope. Its authority is
limited to the exact admitted schedule directive, AEN/finality selection, and
authorization joins. Direct database, G0 adapter, or receipt-key compromise is
not neutralized by the receipt.

SEP hardware envelopes use P-256. Owner and AEN/G0 authority receipts use
exact-PEM Ed25519, and the Sector 12.5 validator has a separately bound P-256
key. Cryptographic purpose separation is part of authority separation.

The bound Sector 12.5 finality adapter—not any actor's assertion in this
table—validates the full chain artifact set. Sector 14 accepts only its exact
typed/digest-bound result, and G0 records the join.
