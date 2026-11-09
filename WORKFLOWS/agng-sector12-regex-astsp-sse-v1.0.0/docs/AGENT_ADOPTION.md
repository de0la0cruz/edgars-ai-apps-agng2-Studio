# Codex, Claude, Grok, and Agentastic adoption

## Shared method

All three agents consume the same on-disk contract, CLI schemas, query receipts,
and candidate format. They should pass receipt IDs and bounded citations through
Sector 9/11 rather than repeatedly pasting full corpus context.

| Domain | Lead responsibility | Prohibited shortcut |
|---|---|---|
| C0 / Codex | additive implementation, migration, tests, integration | self-activating or replacing ontology engine |
| G0 / Grok | registrar, one writer, index schedule, operational receipts | concurrent registry writes or unpinned model pull |
| A0 / Claude | independent parity, epistemic, citation, evaluation audit | treating prose/embedding as proof |

Children receive bounded tasks and return evidence. Mini roots approve. Air
counterparts remain ancillary under Sector 11.

## Instruction loading

- Codex reads an `AGENTS.md` instruction chain when a run starts. Root-to-CWD
  guidance is bounded by its project-doc byte budget; keep the Sector 12 snippet
  short and point to this package.
- Claude Code supports project `CLAUDE.md` and imports. Add one reviewed import
  to the package contract rather than copying all documents into the file.
- Grok Build is currently evolving. Do not assume an undocumented canonical
  filename. Use the explicit current-session adoption prompt or the verified
  Agentastic injection mechanism, and record the session receipt.

Existing live sessions need an adoption injection. A newly written instruction
file is not evidence that an already-running agent read it.
