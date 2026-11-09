import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const registerPath = resolve(root, 'config/closure-register.v1.json');
const registerBytes = await readFile(registerPath);
const register = JSON.parse(registerBytes);
const registerDigest = createHash('sha256').update(registerBytes).digest('hex');
const zeroDigest = '0'.repeat(64);

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const statusFor = {
  CLOSED_BY_RULE: 'CLOSED_RULE_APPLIED',
  CLOSED_BY_DISTINCTION: 'CLOSED_DISTINCTION_PRESERVED',
  CLOSED_BY_NEGATIVE_DECISION: 'CLOSED_NEGATIVE_DECISION',
  CLOSED_BY_OWNER_RATIFICATION: 'CLOSED_OWNER_RATIFIED',
  CLOSED_BY_LIVE_EVIDENCE: 'CLOSED_EVIDENCE_ABSENT',
  CLOSED_WITH_CAPABILITY_FENCE: 'CLOSED_CAPABILITY_FENCED',
  CLOSED_AS_PERMANENT_APORIA: 'CLOSED_PERMANENT_APORIA_PRESERVED',
  CLOSED_AS_DUPLICATE_SCOPE: 'CLOSED_DUPLICATE_SCOPE',
  CLOSED_AS_HISTORICAL: 'CLOSED_HISTORICAL_ONLY'
};

function recordFor(row, overrides = {}) {
  const record = {
    schema: 'agng.sector16.row-result.v1',
    protocol: register.protocol,
    row_id: row.id,
    cluster: row.cluster,
    terminal_status: statusFor[row.target],
    determination: row.determination,
    evidence: [{ evidence_class: 'PARENT_CONTRACT', artifact: 'test-fixture', sha256: zeroDigest, locator: 'fixture:1' }],
    lineage: {
      inventory_sha256: register.inventory_sha256,
      closure_register_sha256: registerDigest,
      source_snapshot_id: 'TEST-SNAPSHOT',
      predecessor_result_sha256: null
    },
    authority: { producer: 'MINI/C0', verifier: 'MINI/A0', approver: 'MINI/G0' },
    mutation_effect: 'NONE',
    created_at: '2026-09-02T00:00:00Z',
    ...overrides
  };
  const payload = structuredClone(record);
  delete payload.content_sha256;
  record.content_sha256 = digest(canonical(payload));
  return record;
}

async function fixture(modify) {
  const base = await mkdtemp(resolve(tmpdir(), 'sector16-test-'));
  const results = resolve(base, 'rows');
  const out = resolve(base, 'summary.json');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(results));
  const records = register.rows.map((row) => recordFor(row));
  await modify?.({ base, results, records });
  for (const record of records) await writeFile(resolve(results, `${record.row_id}.json`), `${JSON.stringify(record, null, 2)}\n`);
  return { base, results, out };
}

function compile(results, out) {
  return spawnSync(process.execPath, [resolve(root, 'scripts/closure-compiler.mjs'), '--register', registerPath, '--results', results, '--out', out], {
    cwd: root, encoding: 'utf8', shell: false
  });
}

test('compiler accepts exactly 104 valid terminal row results', async () => {
  const item = await fixture();
  try {
    const run = compile(item.results, item.out);
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /inventory=104 terminal=104 open=0 deferred=0 conflicts=0 failures=0/);
    const summary = JSON.parse(await readFile(item.out, 'utf8'));
    assert.equal(summary.status, 'ALL_104_TERMINAL_VALIDATED');
  } finally { await rm(item.base, { recursive: true, force: true }); }
});

test('compiler rejects a missing row instead of partial green', async () => {
  const item = await fixture(({ records }) => { records.pop(); });
  try {
    const run = compile(item.results, item.out);
    assert.notEqual(run.status, 0);
    const summary = JSON.parse(await readFile(item.out, 'utf8'));
    assert.equal(summary.counts.open, 1);
    assert.equal(summary.status, 'CLOSEOUT_INCOMPLETE');
  } finally { await rm(item.base, { recursive: true, force: true }); }
});

test('compiler rejects a nonterminal status even with a valid content hash', async () => {
  const item = await fixture(({ records }) => { records[0] = recordFor(register.rows[0], { terminal_status: 'OPEN' }); });
  try {
    const run = compile(item.results, item.out);
    assert.notEqual(run.status, 0);
    const summary = JSON.parse(await readFile(item.out, 'utf8'));
    assert.ok(summary.errors.some((error) => /incompatible/.test(error)));
  } finally { await rm(item.base, { recursive: true, force: true }); }
});

test('compiler rejects self-verification', async () => {
  const item = await fixture(({ records }) => {
    records[1] = recordFor(register.rows[1], { authority: { producer: 'MINI/C0', verifier: 'MINI/C0', approver: 'MINI/G0' } });
  });
  try {
    const run = compile(item.results, item.out);
    assert.notEqual(run.status, 0);
    const summary = JSON.parse(await readFile(item.out, 'utf8'));
    assert.ok(summary.errors.some((error) => /sole verifier/.test(error)));
  } finally { await rm(item.base, { recursive: true, force: true }); }
});

test('compiler rejects duplicate row identities', async () => {
  const item = await fixture(async ({ results, records }) => {
    await writeFile(resolve(results, 'duplicate.json'), `${JSON.stringify(records[0], null, 2)}\n`);
  });
  try {
    const run = compile(item.results, item.out);
    assert.notEqual(run.status, 0);
    const summary = JSON.parse(await readFile(item.out, 'utf8'));
    assert.equal(summary.counts.conflicts, 1);
  } finally { await rm(item.base, { recursive: true, force: true }); }
});

test('live receipt validator rejects incomplete finality and active M-GX', async () => {
  const base = await mkdtemp(resolve(tmpdir(), 'sector16-receipt-test-'));
  const path = resolve(base, 'receipt.json');
  try {
    await writeFile(path, JSON.stringify({
      schema: 'agng.sector16.live-closure-receipt.v1',
      protocol: register.protocol,
      status: 'LIVE_SECTOR16_ALL_104_TERMINAL_GREEN',
      counts: { inventory: 104, terminal: 104, open: 0, deferred: 0, conflicts: 0, failures: 0 },
      source_immutability: { unchanged: true, before_sha256: zeroDigest, after_sha256: zeroDigest },
      registry_immutability: { unchanged: true, before_sha256: zeroDigest, after_sha256: zeroDigest },
      authority_status: { approval_roots: ['MINI/A0', 'MINI/C0', 'MINI/G0'], air_approval: false, child_approval: false, writer_collisions: 0 },
      aporia_status: 'TERMINAL_PRESERVED_NOT_ACTIONABLE_OPEN_WORK',
      aen_finality: { status: 'UNKNOWN', code: 0, height: 0 },
      session_adoption: { required_count: 6, acknowledged_count: 5 },
      mgx_retirement: { status: 'ACTIVE' }
    }));
    const run = spawnSync(process.execPath, [resolve(root, 'scripts/validate-live-receipt.mjs'), path], { encoding: 'utf8', shell: false });
    assert.notEqual(run.status, 0);
    const result = JSON.parse(run.stdout);
    assert.ok(result.errors.includes('AEN finality unproved'));
    assert.ok(result.errors.includes('session adoption incomplete'));
    assert.ok(result.errors.includes('M-GX not retired'));
  } finally { await rm(base, { recursive: true, force: true }); }
});

