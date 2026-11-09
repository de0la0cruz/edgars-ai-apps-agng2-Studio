"""Bounded, no-shell local generation process; constructors perform no effects.

The pinned worker speaks READY followed by one JSON response. No credentials,
provider URL, user site packages or ambient PYTHONPATH reach that worker.
"""
from __future__ import annotations

import json
import os
import selectors
import signal
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

from .evidence import canonical, physical, verify_ref, verify_large_ref, strict_json
from .membrane.contracts import MembraneHold


class ProcessBackend:
    evidence_class = "LOCAL_PROCESS_EXECUTION"

    def __init__(self, *, argv, executable_ref, worker_ref, cwd, timeout_seconds,
                 preflight, residents, packet, output_limit=2 * 1024 * 1024):
        if not argv or argv[0] != executable_ref["path"] or worker_ref["path"] not in argv:
            raise ValueError("argv must bind the executable and worker")
        if type(timeout_seconds) is not int or type(output_limit) is not int or not 1 <= timeout_seconds <= 600 or not 1024 <= output_limit <= 2 * 1024 * 1024:
            raise ValueError("bounded process limits required")
        self.argv = tuple(argv)
        self.executable_ref, self.worker_ref = executable_ref, worker_ref
        self.cwd, self.timeout = Path(cwd), timeout_seconds
        self.preflight, self.residents, self.packet = preflight, residents, packet
        self.limit = output_limit
        self.process = None
        self.raw = b""
        self.stderr_bytes = 0
        self.returncode = None
        self.calls = 0
        self._deadline = None
        self.observations = []

    def observe(self, event, **values):
        self.observations.append({"at": datetime.now(timezone.utc).isoformat(), "event": event, **values})

    def probe(self):
        host = self.preflight()
        if isinstance(host, dict):
            self.observe("RESOURCE_REMEASURE", **{k: host[k] for k in (
                "boot_uuid", "chip", "pressure", "reserve_bytes", "swap_used_bytes", "free_disk_bytes", "engine_pids") if k in host})

    def _read(self, *, ready=False, send=None):
        process = self.process
        selector = selectors.DefaultSelector()
        result = bytearray()
        pending = memoryview(send or b"")
        try:
            for stream in (process.stdout, process.stderr):
                os.set_blocking(stream.fileno(), False)
                selector.register(stream, selectors.EVENT_READ)
            if send is not None:
                os.set_blocking(process.stdin.fileno(), False)
                selector.register(process.stdin, selectors.EVENT_WRITE)
            next_probe = 0.0
            while selector.get_map():
                now = time.monotonic()
                if now >= self._deadline:
                    raise MembraneHold("UNKNOWN_EFFECT", "bounded process deadline exceeded; no retry")
                if now >= next_probe:
                    self.probe()
                    next_probe = now + 1
                for key, _ in selector.select(min(.1, self._deadline - now)):
                    if key.fileobj is process.stdin:
                        written = os.write(process.stdin.fileno(), pending[:65536])
                        pending = pending[written:]
                        if not pending:
                            selector.unregister(process.stdin)
                            process.stdin.close()
                        continue
                    chunk = os.read(key.fd, 65536)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    if key.fileobj is process.stderr:
                        self.stderr_bytes += len(chunk)
                        if self.stderr_bytes > 65536:
                            raise MembraneHold("UNKNOWN_EFFECT", "stderr limit exceeded")
                    else:
                        result.extend(chunk)
                        if not ready:
                            self.raw = bytes(result[:self.limit])
                        if len(result) > (4096 if ready else self.limit):
                            raise MembraneHold("UNKNOWN_EFFECT", "stdout limit exceeded")
                        if ready and b"\n" in result:
                            if bytes(result) != b'{"state":"READY"}\n':
                                raise MembraneHold("BACKEND_UNBOUND", "worker readiness protocol mismatch")
                            return bytes(result)
            if ready:
                raise MembraneHold("BACKEND_UNBOUND", "worker exited before model readiness")
            self.returncode = process.wait(timeout=max(.001, self._deadline-time.monotonic()))
            return bytes(result)
        finally:
            selector.close()

    def start(self):
        if self.process is not None:
            raise MembraneHold("UNKNOWN_EFFECT", "process backend is single use")
        self.probe()
        verify_large_ref(self.executable_ref)
        verify_ref(self.worker_ref)
        physical(self.cwd)
        self._deadline = time.monotonic() + self.timeout
        self.process = subprocess.Popen(self.argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, cwd=self.cwd, start_new_session=True, close_fds=True,
            env={"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "HOME": str(self.cwd),
                 "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
                 "HF_HUB_DISABLE_TELEMETRY": "1", "TOKENIZERS_PARALLELISM": "false"})
        self.observe("PROCESS_STARTED", process_id=str(self.process.pid), executable=self.executable_ref,
                     worker=self.worker_ref, timeout_seconds=self.timeout)
        try:
            self._read(ready=True)
        except BaseException:
            self.stop(str(self.process.pid))
            self.observed_gone(str(self.process.pid))
            raise
        self.observe("MODEL_READY", process_id=str(self.process.pid))
        return str(self.process.pid)

    def resident_llms(self):
        values = tuple(self.residents(self.process.pid))
        self.observe("RESIDENT_LLMS", process_ids=values)
        return values

    def generate_raw(self, request):
        if self.calls:
            raise MembraneHold("UNKNOWN_EFFECT", "one generation only")
        self.probe()
        payload = canonical(self.packet) + b"\n"
        if len(payload) > 1024 * 1024:
            raise MembraneHold("RESOURCE_HOLD", "bounded prompt exceeded")
        self.calls += 1
        self.observe("GENERATION_REQUEST_SENT", invocation=self.calls)
        return self._read(send=payload)

    def validate_transport(self):
        if self.returncode != 0:
            raise MembraneHold("UNKNOWN_EFFECT", "worker exit was not successful")

    def stop(self, process_id):
        if self.process is None or process_id != str(self.process.pid):
            raise MembraneHold("UNKNOWN_EFFECT", "stop identity mismatch")
        self.process.poll()  # reap an already-exited leader before group signalling
        # Kill the owned group, including descendants even if leader already exited.
        try:
            os.killpg(self.process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            self.process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            os.killpg(self.process.pid, signal.SIGKILL)
            self.process.wait(timeout=2)
        # A descendant can outlive an exited leader. Never leave it running.
        try:
            os.killpg(self.process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        for stream in (self.process.stdin, self.process.stdout, self.process.stderr):
            if stream and not stream.closed:
                stream.close()
        self.observe("PROCESS_REAPED", process_id=process_id, returncode=self.process.returncode,
                     stderr_bytes=self.stderr_bytes)

    def observed_gone(self, process_id):
        if self.process is None or process_id != str(self.process.pid) or self.process.poll() is None:
            return False
        try:
            os.killpg(self.process.pid, 0)
            return False
        except ProcessLookupError:
            residents = tuple(self.residents(None))
            self.observe("UNLOAD_OBSERVED", process_id=process_id, process_group_gone=True,
                         resident_llms=residents, observed_gone=not residents)
            return not residents
        except PermissionError:
            return False

    def decode(self, raw):
        # Called by continuation only AFTER private raw evidence has been fsynced.
        from .continuation import decode_attempt
        self.validate_transport()
        wire = strict_json(raw)
        if not isinstance(wire, dict):
            raise ValueError("worker response object required")
        if set(wire) != {"completion", "output_tokens", "finish_reason"} or wire["finish_reason"] != "stop":
            raise MembraneHold("INSUFFICIENT_EVIDENCE", "generation did not finish cleanly")
        attempt = strict_json(wire["completion"])
        attempt["output_tokens"] = wire["output_tokens"]
        return decode_attempt(canonical(attempt))
