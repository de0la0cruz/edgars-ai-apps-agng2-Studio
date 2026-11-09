#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const path = process.argv[2];
if (!path) {
  process.stderr.write('usage: validate-live-receipt.mjs <LIVE.RECEIPT.json>\n');
  process.exit(2);
}

const errors = [];
let receipt;
try { receipt = JSON.parse(await readFile(path, 'utf8')); }
catch (error) {
  process.stderr.write(`cannot read receipt: ${error.message}\n`);
  process.exit(2);
}

if (receipt.schema !== 'agng.sector16.live-closure-receipt.v1') errors.push('wrong schema');
if (receipt.protocol !== 'AGNG-SECTOR16-EXHAUSTIVE-OPEN-EDGE-CLOSURE/1.0.0') errors.push('wrong protocol');
if (receipt.status !== 'LIVE_SECTOR16_ALL_104_TERMINAL_GREEN') errors.push('wrong status');
const wanted = { inventory: 104, terminal: 104, open: 0, deferred: 0, conflicts: 0, failures: 0 };
for (const [key, value] of Object.entries(wanted)) {
  if (receipt.counts?.[key] !== value) errors.push(`counts.${key} must be ${value}`);
}
if (receipt.source_immutability?.unchanged !== true || receipt.source_immutability?.before_sha256 !== receipt.source_immutability?.after_sha256) errors.push('source immutability unproved');
if (receipt.registry_immutability?.unchanged !== true || receipt.registry_immutability?.before_sha256 !== receipt.registry_immutability?.after_sha256) errors.push('registry immutability unproved');
if (JSON.stringify(receipt.authority_status?.approval_roots) !== JSON.stringify(['MINI/A0', 'MINI/C0', 'MINI/G0'])) errors.push('approval roots mismatch');
if (receipt.authority_status?.air_approval !== false || receipt.authority_status?.child_approval !== false) errors.push('non-Mini approval present');
if (receipt.authority_status?.writer_collisions !== 0) errors.push('writer collision');
if (receipt.aporia_status !== 'TERMINAL_PRESERVED_NOT_ACTIONABLE_OPEN_WORK') errors.push('aporia status mismatch');
if (receipt.aen_finality?.status !== 'COMMITTED_VERIFIED' || receipt.aen_finality?.code !== 0 || !(receipt.aen_finality?.height > 0)) errors.push('AEN finality unproved');
if (!(receipt.session_adoption?.acknowledged_count >= receipt.session_adoption?.required_count)) errors.push('session adoption incomplete');
if (receipt.mgx_retirement?.status !== 'RETIRED') errors.push('M-GX not retired');

process.stdout.write(`${JSON.stringify({
  schema: 'agng.sector16.live-receipt-validation.v1',
  ok: errors.length === 0,
  status: errors.length === 0 ? 'LIVE_RECEIPT_VALID' : 'LIVE_RECEIPT_INVALID',
  errors
})}\n`);
if (errors.length) process.exitCode = 1;

