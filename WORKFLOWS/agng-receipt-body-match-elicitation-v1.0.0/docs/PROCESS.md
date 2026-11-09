# Process — LOOK funnel only

```text
new claim  --(5)-->  BODY_MATCH_REQUIRED + pins
       --(1)-->  LOOK match-receipt (not self)
       --(3)-->  body_match bool + digests
       --(6)-->  write-class → seat path (if mismatch needs write)
       --(2)-->  may-act documented only; not live in this package
       --(4)-->  no auto-unpark; Owner/kernel inject only
```

## Play

```sh
node scripts/look-match.mjs <claim.json>
```

Optional create-once write (LOOK artifact, not WORKFLOW):

```sh
node scripts/look-match.mjs <claim.json> --write
```

`--write` lands under `.agng/state/body-match/` only. Refuse if the file exists. Refuse WORKFLOWS/ and GENERATIONS/.

Every match-receipt plays the six-hop `funnel` object: elicitation → LOOK match (not self) → `body_match`+digests → write-class seat named (not written) → `mayAct: DOCUMENTED_ONLY` → `autoUnpark: false`. `openBody` is `REUSED_CITE_TO_BYTES` or `CITE_HASH_NOT_OPEN_BODY`. No second opener.

## Outcomes

| outcomeTag | body_match | next |
|---|---|---|
| CORRESPONDS | true | LOOK_ONLY |
| MISMATCH_MISTAKE | false | OWNER_WRITE_CLASS |
| MISMATCH_PARENT_ABSENT | false | STOP |
| MISMATCH_WRONG_PLANE | false | STOP |
| STOP_NO_PIN | false | STOP |
| STOP_SELF_CORRESPONDS | false | STOP |
| REFUSE_LINEAGE_ONLY | false | NONE |
| REFUSE_NO_ELICITATION | false | NONE |
| STOP_MAIL_NOT_ASSET | false | STOP |

`MISMATCH_STALE_MAP` / `MISMATCH_BARRIER` / `MISMATCH_PERMIT_FORBIDS` are reserved for a LOOK issuer that has opened a live permit/map; this runner emits MISTAKE or PARENT_ABSENT when those are the honest facts from bytes on disk.

## Holds

- No GREEN
- No inject / unpark
- No NEXT_VERBS expansion
- No Incoming write
- No REGEX SOURCE write
- No S13 LIVE-as-runtime
- G1 never-auto
- Capsules remain mail
