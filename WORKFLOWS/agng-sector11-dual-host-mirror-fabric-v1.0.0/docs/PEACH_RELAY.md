# Cross-host PEACH relay

## Is a PEACH injection across the two computers possible?

Yes, as a two-stage ceremony. The existing local PEACH implementation is not a
network protocol and must not be made one by copying its database. Sector 11
adds a signed exact-byte relay around it:

```mermaid
sequenceDiagram
  participant M as Exact Mini counterpart
  participant ML as Mini AEN/PEACH ledger
  participant R as Sector 11 SSH relay
  participant A as Exact Air mirror

  M->>ML: publish adoption/task bytes under current AEN
  ML-->>M: publication ID + digest
  M->>R: PEACH_EXACT_BYTES_PROPOSAL
  R->>A: durable signed envelope
  A-->>R: signed durable-delivery receipt
  A->>A: inject fixed adoption/task directive into existing session
  A->>R: signed result or Air receipt
  R->>M: exact counterpart only
  M->>ML: local aen_peach_receive / aen_peach_verify
  ML-->>M: canonical local PEACH receipt
  M->>R: PEACH_LOCAL_RECEIPT back to Air
```

The launch capsule should be the content-addressed Sector 11 adoption record.
It is first sent to `AIR/A0`, `AIR/C0`, and `AIR/G0`; the corresponding Air
sessions retain their existing worktree/session continuity but adopt their new
host-qualified mirror identity. No child is woken in this phase.

## Four distinct receipts

1. **SSH success**: bytes crossed an authenticated transport.
2. **Durable delivery receipt**: exact envelope bytes are stored on the peer.
3. **Agentastic wake receipt**: a fixed pointer was sent to the exact session.
4. **AEN PEACH receipt**: the Mini ledger verified exact publication bytes.

None of the first three is a substitute for the fourth, and the fourth still
does not prove semantic outcome. A separate result/custody record closes work.

## Why not share PEACH SQLite

SQLite/WAL files are host-local mutable state. Sharing or synchronizing them
over SMB, iCloud, Dropbox, Syncthing, or a capsule mover risks split-brain and
does not make Air an authenticated AEN root. Air receives projections and
receipts only.
