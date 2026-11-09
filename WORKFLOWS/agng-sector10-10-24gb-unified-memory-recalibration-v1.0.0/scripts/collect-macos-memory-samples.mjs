#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const args = { seconds: 60, intervalMs: 1_000, label: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--seconds') args.seconds = Number(argv[++i]);
    else if (argv[i] === '--interval-ms') args.intervalMs = Number(argv[++i]);
    else if (argv[i] === '--label') args.label = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.label || !args.out) throw new Error('Usage: collect-macos-memory-samples.mjs --label <phase> --out <new-file> [--seconds 60] [--interval-ms 1000]');
  if (!Number.isFinite(args.seconds) || args.seconds <= 0 || !Number.isInteger(args.intervalMs) || args.intervalMs < 250) throw new Error('Invalid sampling duration or interval.');
  return args;
}

function command(path, argv = []) {
  const result = spawnSync(path, argv, { encoding: 'utf8', timeout: 5_000, shell: false, env: { ...process.env, LC_ALL: 'C', LANG: 'C' } });
  return { ok: result.status === 0 && !result.error, stdout: (result.stdout ?? '').trim(), error: (result.stderr ?? result.error?.message ?? '').trim() };
}

function parseVmStat(raw) {
  const pageSize = Number(raw.match(/page size of\s+(\d+)\s+bytes/i)?.[1] ?? 0);
  const counters = {};
  for (const line of raw.split(/\r?\n/).slice(1)) {
    const match = line.match(/^([^:]+):\s+([0-9.]+)\.?$/);
    if (match) counters[match[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')] = Number(match[2]);
  }
  const freePages = (counters.pages_free ?? 0) + (counters.pages_speculative ?? 0);
  return {
    page_size_bytes: pageSize,
    free_plus_speculative_bytes: freePages * pageSize,
    compressor_bytes: (counters.pages_occupied_by_compressor ?? 0) * pageSize,
    counters
  };
}

function parseUnitBytes(value, unit) {
  const multiplier = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[unit.toUpperCase()] ?? 1;
  return Math.round(Number(value) * multiplier);
}

function percentile(values, p) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.min(ordered.length - 1, Math.ceil((p / 100) * ordered.length) - 1)];
}

function sha(value) { return createHash('sha256').update(value).digest('hex'); }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const args = parseArgs(process.argv.slice(2));
const uname = command('/usr/bin/uname', ['-s']);
const arch = command('/usr/bin/uname', ['-m']);
const mem = command('/usr/sbin/sysctl', ['-n', 'hw.memsize']);
if (!uname.ok || uname.stdout !== 'Darwin' || !arch.ok || arch.stdout !== 'arm64' || Number(mem.stdout) !== 25_769_803_776) {
  process.stderr.write('BLOCKED_S10_10_SAMPLER_REQUIRES_VERIFIED_PHYSICAL_M4_24GIB_HOST\n');
  process.exit(2);
}

const samples = [];
const count = Math.max(1, Math.ceil((args.seconds * 1_000) / args.intervalMs));
for (let index = 0; index < count; index += 1) {
  const vm = command('/usr/bin/vm_stat');
  const swap = command('/usr/sbin/sysctl', ['-n', 'vm.swapusage']);
  const pressure = command('/usr/bin/memory_pressure', ['-Q']);
  const ps = command('/bin/ps', ['-axo', 'rss=']);
  const swapMatch = swap.stdout.match(/used\s*=\s*([0-9.]+)([KMGT]?)/i);
  const pressureText = pressure.stdout || pressure.error;
  const pressureMatch = pressureText.match(/free percentage:\s*([0-9.]+)%/i);
  const rssKiB = ps.stdout.split(/\s+/).filter(Boolean).reduce((sum, value) => sum + (Number(value) || 0), 0);
  samples.push({
    ordinal: index + 1,
    captured_at: new Date().toISOString(),
    vm: vm.ok ? parseVmStat(vm.stdout) : null,
    swap_used_bytes: swapMatch ? parseUnitBytes(swapMatch[1], swapMatch[2]) : null,
    memory_free_percent: pressureMatch ? Number(pressureMatch[1]) : null,
    process_rss_sum_bytes_approximate: ps.ok ? rssKiB * 1024 : null,
    raw_evidence_sha256: sha(`${vm.stdout}\n${swap.stdout}\n${pressureText}\n${ps.stdout}`),
    command_health: { vm_stat: vm.ok, swap: swap.ok, memory_pressure: pressure.ok, ps: ps.ok }
  });
  if (index + 1 < count) await wait(args.intervalMs);
}

const numeric = (selector) => samples.map(selector).filter(Number.isFinite);
const result = {
  schema: 'agng.sector10.10.memory-sample-series.v1',
  label: args.label,
  started_at: samples[0].captured_at,
  ended_at: samples.at(-1).captured_at,
  interval_ms: args.intervalMs,
  sample_count: samples.length,
  physical_bytes: 25_769_803_776,
  summary: {
    free_plus_speculative_bytes_p01: percentile(numeric((item) => item.vm?.free_plus_speculative_bytes), 1),
    free_plus_speculative_bytes_p50: percentile(numeric((item) => item.vm?.free_plus_speculative_bytes), 50),
    compressor_bytes_p50: percentile(numeric((item) => item.vm?.compressor_bytes), 50),
    compressor_bytes_p99: percentile(numeric((item) => item.vm?.compressor_bytes), 99),
    swap_used_bytes_first: samples[0].swap_used_bytes,
    swap_used_bytes_last: samples.at(-1).swap_used_bytes,
    swap_delta_bytes: Number.isFinite(samples[0].swap_used_bytes) && Number.isFinite(samples.at(-1).swap_used_bytes) ? samples.at(-1).swap_used_bytes - samples[0].swap_used_bytes : null,
    memory_free_percent_p01: percentile(numeric((item) => item.memory_free_percent), 1),
    process_rss_sum_bytes_approximate_p99: percentile(numeric((item) => item.process_rss_sum_bytes_approximate), 99)
  },
  interpretation_limits: [
    'Process RSS sum can double-count shared pages and is not an admitted-working-set calculation.',
    'Free plus speculative pages do not represent all reclaimable memory.',
    'Compression and swap trends must be interpreted with workload, cooldown, and service-health evidence.',
    'This sampler records host evidence; it does not authorize or execute a workload.'
  ],
  samples,
  status: samples.every((sample) => Object.values(sample.command_health).every(Boolean)) ? 'SAMPLE_SERIES_COMPLETE_NOT_ADMITTED' : 'SAMPLE_SERIES_INCOMPLETE_BLOCKED'
};
writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
process.stdout.write(`${result.status} ${result.sample_count} samples\n`);
process.exitCode = result.status === 'SAMPLE_SERIES_COMPLETE_NOT_ADMITTED' ? 0 : 2;
