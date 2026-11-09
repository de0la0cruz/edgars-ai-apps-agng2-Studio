"""Concrete Anthropic Messages transport. Import/construction has no effects."""
import os
import selectors
import signal
import subprocess
import time
from pathlib import Path
from cerg_s26.evidence import canonical, verify_large_ref
from cerg_s26.membrane.contracts import MembraneHold

class ClaudeMessages:
    evidence_class = 'CLAUDE_MESSAGES_HTTPS'

    def __init__(self, executable, worker, timeout, limit, preflight):
        self.executable, self.worker = executable, worker
        self.timeout, self.limit, self.preflight = timeout, limit, preflight
        self.raw = b''
        self.observed_gone = False
        self.pid = None

    def invoke(self, body):
        self.preflight()
        verify_large_ref(self.executable)
        verify_large_ref(self.worker)
        key = os.environ.get('ANTHROPIC_API_KEY')
        if not key:
            raise MembraneHold('CREDENTIAL_UNAVAILABLE', 'provider credential not configured')
        packet = canonical({'body': body.decode(), 'timeout': self.timeout, 'limit': self.limit})
        proc = subprocess.Popen([self.executable['path'], '-I', '-B', self.worker['path']],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            cwd=str(Path(self.worker['path']).parent), start_new_session=True,
            env={'ANTHROPIC_API_KEY': key, 'PATH': '/usr/bin:/bin', 'LANG': 'C',
                 'PYTHONDONTWRITEBYTECODE': '1'})
        deadline = time.monotonic() + self.timeout
        self.pid = proc.pid
        pending, output = memoryview(packet), bytearray()
        try:
            with selectors.DefaultSelector() as sel:
                for stream, events in ((proc.stdin, selectors.EVENT_WRITE), (proc.stdout, selectors.EVENT_READ)):
                    os.set_blocking(stream.fileno(), False)
                    sel.register(stream, events)
                next_probe = 0
                while sel.get_map():
                    now = time.monotonic()
                    if now >= deadline:
                        raise MembraneHold('UNKNOWN_EFFECT', 'provider deadline exceeded; no retry')
                    if now >= next_probe:
                        self.preflight()
                        next_probe = now + 1
                    for item, _ in sel.select(min(.1, deadline - now)):
                        if item.fileobj is proc.stdin:
                            n = os.write(proc.stdin.fileno(), pending[:65536])
                            pending = pending[n:]
                            if not pending:
                                sel.unregister(proc.stdin)
                                proc.stdin.close()
                        else:
                            chunk = os.read(proc.stdout.fileno(), 65536)
                            if not chunk:
                                sel.unregister(proc.stdout)
                            output.extend(chunk)
                            self.raw = bytes(output[:self.limit + 4])
                            if len(output) > self.limit + 4:
                                raise MembraneHold('UNKNOWN_EFFECT', 'bounded response exceeded')
                code = proc.wait(timeout=max(.001, deadline - time.monotonic()))
                if code != 0:
                    raise MembraneHold('UNKNOWN_EFFECT', 'transport did not complete; no retry')
                return bytes(output)
        finally:
            # Kill only this owned process group, never a shared engine or host process.
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait(timeout=5)
            for stream in (proc.stdin, proc.stdout):
                if not stream.closed:
                    stream.close()
            try:
                os.killpg(proc.pid, 0)
            except ProcessLookupError:
                self.observed_gone = True
