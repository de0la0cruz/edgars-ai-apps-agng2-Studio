# PROCESS — S25 Incoming (not up for grabs)

This is the operational system. Same steps every time. No local variant.

## 0. Law

Incoming = present. Inbox = historical.  
Look ≠ act. Addressed ≠ in flight. Cite ≠ running. RECEIVED ≠ DONE.  
Hunt ≠ act. Incoming cite ≠ inject.

## 1. Look (every session, before work)

```
gbotar0 incoming {OWN_LANE}
```

Owner sentence you must be able to read:

```
C0: N fresh addressed · issuedBy … · kinds … · cards … · none BUILD
    newest {name} ({kind}) @ {when}
```

If GbotAR0 is not on PATH:

```
node WORKFLOWS/agng-sector25-incoming-v1.0.0/scripts/incoming-look.mjs [LANE]
```

Optional: `.agng/bin/inbox query --to M-{LANE}` when that binary exists. Failure of that tool is not a process fail.

**Search own incoming for the mechanism before filing a new rule.** Re-deriving unread mail is a protocol miss.

## 2. Classify (own slot only)

For each fresh addressed item:

| Tag | When |
|---|---|
| SUCCESSOR | Continues a thread you own |
| DEPENDENT | Waits on something you owe or are owed |
| PREDICATE | States a condition |
| GATE | Owner / root hold |
| CORRELATED | Same facts, already filed |
| ATTEST | Asks you to attest |
| UNRELATED | No citation. First-class. Do not invent topology. |

Foreign incoming: observe top only. You may emit a READ-RECEIPT to the owner. You must not mark their item processed.

## 3. Process own slot

Process means: read, tag, cite, file your receipt if the graph actually changed.

Process does **not** mean: drain, rewrite, move to inbox, ack-all as a clock, or empty the directory.

State: `unseen → peeked → processing (own lease) → cited → acked (owner only)`.

Work-tree action without `message_id` or explicit `UNRELATED` is a protocol violation.

## 4. Convey (when you send to another seated lane)

1. File the body / TTY / packet where it already belongs (outbox, `.wf/`, `.context/{you}/`).
2. Write **one** present pointer into **their** `.agng/inbox/{sink}/incoming/` — the dest, not your own sink.
3. `to[]` = that seated dest. `office` / `lane_id` is issuer, not dest. Without seated `to[]` the write is refused. Sidecar sha256. No body copy. Use `gbotar0` `fan_lane_mail` / `npm run write`.
4. Prefer existing writers: `gbotar0 lane-send` (IR pointer) or `wf inject` (WF cite).
5. Never write the live alert to their lane-root inbox.
6. Never fan the six (or nine) unless Owner names a wave — and S25 still does not invent that wave.

## 5. After look / after process

| Command | Next |
|---|---|
| `gbotar0 incoming` | STOP |
| `lane-send` (spooled) | `tty-inject` same id — not another incoming write |
| addressed only | STOP |
| G1 | STOP unless Owner |

`receipt_gap.next` must never become `lane_send` because incoming has mail.

## 6. Close of day

Close-day may ack **GbotAR0 tower incoming** (`gbotar0 incoming --ack-all` if that hop exists). It does not drain worktree `.agng/inbox/*/incoming/` and it does not rewrite historical inbox.

Aged incoming is LOOK (`gbotar0 incoming --archive`). Auto-archive later must not bury an open owed-ER card.

## 7. Refuse (hard)

- Live alert → inbox / lane-root
- Incoming as actuator (send, unpark, approve, wave, fifth injector)
- Treat `incoming_total` as DO NOW
- Process a foreign incoming
- Nine-lane fan from this package
- G1 auto
- Invent GREEN / LIVE / Path-1 / remint
- Expand `NEXT_VERBS`
- Load `WORKFLOWS/S25 Inbox` as SoT
- Reuse protocol `AGNG-COSMOS-IL-INBOX-LENS/1.0.0`
- Port `inbox_index.py` onto Mini
- Second present file (`.wf/INCOMING.md`) as a competing writer
