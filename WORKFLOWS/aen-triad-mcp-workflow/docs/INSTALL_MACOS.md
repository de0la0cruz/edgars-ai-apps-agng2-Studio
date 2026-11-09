# macOS installation and verification

The package does not claim to be installed merely because its files exist. Canonical activation has five evidence levels:

1. source/tests valid;
2. additive provider configuration present;
3. provider health checks pass;
4. each concrete root completes a live challenge; and
5. current pair seals plus W5–W8 evidence establish triad `GREEN`.

## 1. Preconditions

- macOS 14 or newer for the current Agentastic application.
- Node.js 22.13 or newer (`node:sqlite` is used; no native database package is compiled).
- Current, authenticated `codex`, `claude`, and `grok` CLIs.
- Agentastic shell integration if you want the automatic owner pane (`dev ping` should succeed).
- A reviewed copy of this package in a stable path. Do not install from a temporary download directory you plan to delete.

No Supabase, Netlify, Cosmos RPC, signer, provider token, or general shell-executor credential is required for the local bridge.

## 2. Verify source before configuration

```bash
cd /absolute/path/to/aen-triad-mcp-workflow
npm ci --ignore-scripts
npm test
node src/cli.js manifest > /tmp/aen-triad-manifest.json
node src/cli.js audit > /tmp/aen-triad-host-audit.json
node src/cli.js plan > /tmp/aen-triad-install-plan.json
```

Inspect the three JSON files. `audit` is read-only: it records binary versions, hashes standard config files without copying their contents into the report, runs provider MCP listing/inspection commands, and checks Agentastic context.

The plan should show these current provider interfaces:

- Codex: `codex mcp add …`, stored in `~/.codex/config.toml`.
- Claude Code: `claude mcp add --scope user --transport stdio …`; health via `claude mcp list`.
- Grok Build: `grok mcp add …`; user config at `~/.grok/config.toml`; health via `grok mcp doctor` and discovery via `grok inspect`.

If a same-name server is already discovered, installation stops. That is a reconciliation point, not an error to “fix” by deleting history. Audit the existing command, database, source digest, and root IDs. Either adopt its valid ledger with `--db`, or choose a new reviewed name with `--name`.

## 3. Apply additive provider registration

The wrapper performs steps 1–2 automatically and still asks for the confirmation phrase:

```bash
scripts/bootstrap-macos.sh --apply
```

Or invoke the owner action directly after review:

```bash
node src/cli.js install --apply --confirm INSTALL_AEN_TRIAD
```

Before calling any provider CLI, the installer copies known existing config files to a timestamped directory under `~/.aen-mesh/backups/`. It never removes or replaces a same-name MCP server. A partial provider failure is reported with the backup path; the installer does not blindly delete or restore unrelated configuration.

## 4. Confirm provider health

Run the provider-native checks yourself:

```bash
codex mcp list
claude mcp list
grok mcp doctor aen-triad --json
grok inspect --json
```

Expected outcome: the server is present and connected for all three. Claude project-scoped entries can still be pending workspace trust/approval; current Claude Code intentionally does not let an untrusted repository approve its own project MCP server. This package uses user scope for that reason, while still preserving normal tool approvals.

Provider health is necessary but insufficient. It proves client/server initialization and tool discovery, not distinct root identity or protocol GREEN.

## 5. Open Agentastic owner and root surfaces

Open the repository in Agentastic and create three provider terminals with the native provider picker. In a fourth, owner-only terminal:

```bash
node /absolute/path/to/aen-triad-mcp-workflow/src/cli.js agentastic owner-pane
```

The command uses Agentastic’s injected `dev session split` and `dev session run` interfaces. If shell integration is unavailable, run the TUI in any dedicated local terminal:

```bash
node src/cli.js tui
```

The owner pane can approve/reject requests and explicitly open, pause, or mark dead a workflow, lane, or task. Every confirmed change is owner-signed and appended to the continuity ledger; marking a boundary dead revokes its active custody without deleting history.

The server supplies the universal prompt as its MCP initialization instructions and at `aen://protocol/instructions`. Copy it manually as a visible cross-check if a provider does not surface server instructions:

```bash
node src/cli.js prompt --copy
```

Paste the identical bytes into C0, A0, and G0. Do not add model-specific permanent roles.

## 6. Live root attestation

Each root chooses a concrete, unique subject. Inside Agentastic, a useful form is:

```text
agentastic://<AGENTASTIC_APP_INSTANCE_ID>/<AGENTASTIC_TERMINAL_ID>/<ROOT_ID>
```

For each root:

1. call `aen_status`;
2. call `aen_attest` with the subject and no response;
3. call it again with the exact issued challenge and identical subject; and
4. call `aen_status` again.

The TUI must show C0, A0, and G0 as current. A root will become non-current after the configured attestation TTL; re-attest instead of pretending the previous process is still live.

## 7. Pair and readiness ceremonies

For each pair, use a compact payload containing current epoch, fence intent, both subject expectations, source manifest digest, and ledger head. Complete propose → peer ACK → both readbacks → third-root validation.

Then each root publishes W5, W6, W7, and W8 evidence, with a different root validating each item. This yields 12 independently validated readiness records.

Only when status computes `triad.state = GREEN` is the local triad coherent. External surfaces remain parked until their independent E1–E7 gates are also green.

## 8. Existing ledger migration

This release contains schema version 1. It does not ingest an arbitrary earlier SQLite schema through raw SQL. For an existing bridge:

1. take a byte-for-byte backup;
2. run the old bridge’s integrity check;
3. export admissible events/capsules with full digests;
4. verify the export independently;
5. submit the import as an owner-approved migration work package; and
6. append import events—never rewrite genesis or fabricate missing full hashes from abbreviations.

## 9. Owner-key boundary

The first owner mutation creates an Ed25519 keypair under `~/.aen-mesh/owner/`; the private key is mode `0600`. Roots receive neither the key nor an owner-approval MCP tool. Configure each provider sandbox/permission policy so root terminals cannot read that directory or directly alter `~/.aen-mesh/state/`. Keep owner actions in the dedicated pane.

For an adversarial same-user threat model, move the owner signer/control process to a separate macOS account or hardware-backed signing service. File modes alone cannot defend against every process running as the same unrestricted user.

## 10. Supabase and Netlify remain parked

Do not add their MCP servers as part of this local installation. A later surface-specific work package should use development/project-scoped, least-privilege connections and preserve manual approvals. Supabase’s current guidance says not to connect its MCP server to production data. Netlify production publishing is a separate `--prod`/production-context effect and should remain behind its own owner and rollback gates.
