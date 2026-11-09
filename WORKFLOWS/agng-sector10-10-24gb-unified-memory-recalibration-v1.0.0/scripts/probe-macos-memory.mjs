#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const EXPECTED_BYTES = 25_769_803_776;

function parseArgs(argv) {
  const args = { out: null, includeDocker: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--include-docker') args.includeDocker = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function run(name, command, commandArgs = []) {
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    timeout: 8_000,
    shell: false,
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' }
  });
  return {
    name,
    ok: result.status === 0 && !result.error,
    exit_code: Number.isInteger(result.status) ? result.status : null,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? result.error?.message ?? '').trim()
  };
}

function parseVmStat(raw) {
  const pageSize = Number(raw.match(/page size of\s+(\d+)\s+bytes/i)?.[1] ?? 0);
  const counters = {};
  for (const line of raw.split(/\r?\n/).slice(1)) {
    const match = line.match(/^([^:]+):\s+([0-9.]+)\.?$/);
    if (match) counters[match[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')] = Number(match[2]);
  }
  return { pageSize, counters };
}

function hashText(value) {
  return createHash('sha256').update(value).digest('hex');
}

const args = parseArgs(process.argv.slice(2));
const commands = [];
const collect = (name, command, commandArgs = []) => {
  const result = run(name, command, commandArgs);
  commands.push({ name: result.name, ok: result.ok, exit_code: result.exit_code });
  return result;
};

const unameS = collect('uname_system', '/usr/bin/uname', ['-s']);
const unameM = collect('uname_architecture', '/usr/bin/uname', ['-m']);
const mem = collect('sysctl_hw_memsize', '/usr/sbin/sysctl', ['-n', 'hw.memsize']);
const model = collect('sysctl_hw_model', '/usr/sbin/sysctl', ['-n', 'hw.model']);
const brand = collect('sysctl_chip_brand', '/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string']);
const systemProfile = collect('system_profiler_hardware', '/usr/sbin/system_profiler', ['SPHardwareDataType']);
const boot = collect('sysctl_boot_time', '/usr/sbin/sysctl', ['-n', 'kern.boottime']);
const os = collect('sw_vers_product_version', '/usr/bin/sw_vers', ['-productVersion']);
const vm = collect('vm_stat', '/usr/bin/vm_stat');
const swap = collect('sysctl_swapusage', '/usr/sbin/sysctl', ['-n', 'vm.swapusage']);
const pressure = collect('memory_pressure', '/usr/bin/memory_pressure', ['-Q']);
const vmParsed = parseVmStat(vm.stdout);
const physicalBytes = Number(mem.stdout);
const chipBrand = brand.stdout || systemProfile.stdout.match(/^\s*Chip:\s*(.+)$/im)?.[1]?.trim() || null;

let profileStatus = 'VERIFIED_APPLE_M4_24GIB';
if (!unameS.ok || unameS.stdout !== 'Darwin') profileStatus = 'BLOCKED_NOT_DARWIN';
else if (!unameM.ok || unameM.stdout !== 'arm64') profileStatus = 'BLOCKED_NOT_ARM64';
else if (!chipBrand || !/Apple M4/i.test(chipBrand)) profileStatus = 'BLOCKED_NOT_APPLE_M4';
else if (!mem.ok || physicalBytes !== EXPECTED_BYTES) profileStatus = 'BLOCKED_MEMORY_MISMATCH';
else if (![model, os, vm, swap, pressure].every((item) => item.ok)) profileStatus = 'BLOCKED_PROBE_FAILURE';

let docker = null;
if (args.includeDocker) {
  const dockerProbe = collect('docker_server_version', '/usr/bin/env', ['docker', 'version', '--format', '{{.Server.Version}}']);
  docker = { available: dockerProbe.ok, server_version: dockerProbe.ok ? dockerProbe.stdout : null };
}

const profile = {
  schema: 'agng.sector10.10.host-profile.v1',
  captured_at: new Date().toISOString(),
  host: {
    architecture: unameM.stdout || 'UNKNOWN',
    hardware_model: model.stdout || 'UNKNOWN',
    chip_brand: chipBrand,
    os_version: os.stdout || 'UNKNOWN',
    boot_id: boot.ok ? hashText(boot.stdout) : 'UNKNOWN'
  },
  memory: {
    physical_bytes: Number.isFinite(physicalBytes) ? physicalBytes : 0,
    expected_bytes: EXPECTED_BYTES,
    page_size_bytes: vmParsed.pageSize || 0,
    vm_stat: vmParsed.counters,
    swap_usage: swap.stdout || swap.stderr,
    memory_pressure: pressure.stdout || pressure.stderr
  },
  docker,
  commands,
  profile_status: profileStatus
};

const rendered = `${JSON.stringify(profile, null, 2)}\n`;
if (args.out) writeFileSync(args.out, rendered, { encoding: 'utf8', flag: 'wx' });
else process.stdout.write(rendered);
process.exitCode = profileStatus === 'VERIFIED_APPLE_M4_24GIB' ? 0 : 2;
