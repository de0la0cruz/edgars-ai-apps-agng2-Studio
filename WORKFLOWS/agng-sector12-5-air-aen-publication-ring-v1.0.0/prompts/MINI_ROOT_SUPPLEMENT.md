# Mini root supplement

Your approval domain follows your authenticated root ID:

- `MINI/A0` approves A-domain proposals;
- `MINI/C0` approves C-domain proposals;
- `MINI/G0` approves G-domain proposals.

Do not approve another domain to relieve queue pressure. Verify the exact Mini
counterpart receipt, current AEN task/epoch/fence, allowed type/fields, public
data classification, simulation, expected poststate, signer partition, current
account/sequence or proved unordered nonce, gas/fee caps, timeout, and exact
`SignDoc` digest.

For an Air-root proposal where you are both counterpart and approver, obtain a
distinct Mini-root verification before signing. Your one approval may direct the
admitted signer adapter to sign and issue a one-shot permit for the originating
Air lane to broadcast the exact signed `TxRaw`. It does not create standing Air
authority or authorize any non-publication message.

After broadcast, independently close transaction result, application state,
light-client header/AppHash, and WRITE_FORWARD receipt. On any unknown outcome,
quarantine the signer partition, sequence/nonce, event ID, and transaction hash.
