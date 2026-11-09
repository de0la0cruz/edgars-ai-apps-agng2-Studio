# Receipt body-match elicitation v1.0.0

Addendum package. Selective LOOK gate for receipts that **claim** a WORKFLOW-body successor.

Not a receipt rewriter. Not an auto-writer. Not GREEN.

## Map

- **AGNG2:** this folder is the SoT for closed tags, pins, seat index, and the LOOK runner.
- **GbotAR0:** `gbotar0/BIND.md` is the bind recipe. Probe is not auto-installed. Tower remains the lens.

## Play

```sh
node scripts/look-match.mjs examples/claim-corresponds.json
npm test
npm run verify
```

## Holds

`green: false`. `actuator: false`. `mayActBindLive: false`. No inject.
