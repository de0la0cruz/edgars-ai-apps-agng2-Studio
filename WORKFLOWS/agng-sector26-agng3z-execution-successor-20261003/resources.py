"""Live M06 checks. The same effective uid must not disguise another engine."""
from datetime import datetime, timezone
from pathlib import Path
import os
from cerg_s26.execution import DarwinProbe
from cerg_s26.evidence import strict_json, verify_ref
from contract import RUN, closed, require, utc

class ResourceGuard:
    def __init__(self, reference, manifest_sha, request_sha, phase, root, timeout, *, probe=None, clock=None):
        self.r = closed(strict_json(verify_ref(reference)), 'schema issued_by decision run_id phase runtime_manifest_sha256 request_sha256 observed_at expires_at last_start_at boot_uuid chip pressure reserve_bytes min_reserve_bytes swap_used_bytes max_swap_delta_bytes disk_reserve_bytes exclusive_phase spark_pid')
        r = self.r
        require((r['schema'], r['issued_by'], r['decision'], r['run_id'], r['phase'], r['runtime_manifest_sha256'], r['request_sha256']) ==
                ('agng.s26.agng3z-m06.v1', 'G0', 'ADMIT', RUN, phase, manifest_sha, request_sha), 'M06_EXACT_BIND_REQUIRED')
        require(phase in ('SPARK_CATALYSIS', 'CLAUDE_REMOTE_GENERATION') and r['exclusive_phase'] is True and r['pressure'] == 1, 'RESOURCE_HOLD')
        for key in ('reserve_bytes', 'min_reserve_bytes', 'swap_used_bytes', 'max_swap_delta_bytes', 'disk_reserve_bytes', 'spark_pid'):
            require(type(r[key]) is int and r[key] >= 0, 'RESOURCE_INTEGER_REQUIRED')
        require(r['reserve_bytes'] >= r['min_reserve_bytes'] >= 6*1024**3 and r['max_swap_delta_bytes'] <= 512*1024**2 and r['disk_reserve_bytes'] > 0, 'RESOURCE_MINIMUM_WEAKENED')
        require(type(timeout) is int and 1 <= timeout <= 600, 'TIMEOUT_INVALID')
        self.phase, self.timeout = phase, timeout
        self.probe = probe or DarwinProbe(root)
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.owned_pgid = None

    def check(self, starting=False):
        r, now = self.r, self.clock()
        require(utc(r['observed_at']) <= now < utc(r['expires_at']), 'M06_STALE')
        if starting:
            require(now < utc(r['last_start_at']) and (utc(r['expires_at'])-now).total_seconds() >= self.timeout, 'FULL_WINDOW_ABSENT')
        h = self.probe.snapshot()
        require((h['boot_uuid'], h['chip'], h['pressure']) == (r['boot_uuid'], r['chip'], 1), 'HOST_BOOT_CHIP_PRESSURE_MISMATCH')
        require(h['reserve_bytes'] >= r['min_reserve_bytes'] and h['free_disk_bytes'] >= r['disk_reserve_bytes'] and h['swap_used_bytes']-r['swap_used_bytes'] <= r['max_swap_delta_bytes'], 'RESOURCE_HOLD')
        for pid in h['engine_pids']:
            try:
                owned = self.owned_pgid is not None and os.getpgid(pid) == self.owned_pgid
            except ProcessLookupError:
                owned = False
            require(owned, 'UNIDENTIFIED_ENGINE_RESIDENT')
        if self.phase == 'CLAUDE_REMOTE_GENERATION':
            require(r['spark_pid'] > 0 and r['spark_pid'] not in h['pids'], 'SPARK_NOT_OBSERVED_GONE')
        return h
