"""Concrete bounded process lifecycle, no injected producer exposed by CLI."""
import os
from pathlib import Path
import selectors
import signal
import subprocess
import time
from cerg_s26.evidence import canonical, ref, verify_large_ref
from cerg_s26.execution import verify_inventory
from contract import RUN, closed, require

class SparkProcess:
    def __init__(self, spec, guard):
        self.spec = closed(spec, 'executable worker dependencies java_inventory java_home timeout_seconds max_output_bytes')
        self.guard, self.raw, self.observed_gone, self.pid = guard, b'', False, None
        require(type(spec['max_output_bytes']) is int and 1024 <= spec['max_output_bytes'] <= 2*1024*1024, 'RESPONSE_BOUND_INVALID')
        require(spec['timeout_seconds'] == guard.timeout, 'TIMEOUT_BIND_MISMATCH')

    def invoke(self, body):
        p = closed(__import__('json').loads(body), 'run_id rows local_dir')
        require(p['run_id'] == RUN and 1 <= len(p['rows']) <= 20000, 'SPARK_INPUT_INVALID')
        seen = set()
        for row in p['rows']:
            closed(row, 'span_id lens rank evidence_class')
            require(row['lens'] in ('REGISTRY', 'EXCHANGE', 'ASTSP', 'SSE') and type(row['rank']) is int and row['rank'] > 0, 'SPARK_LENS_ROW_INVALID')
            seen.add(row['lens'])
        require(seen == {'REGISTRY', 'EXCHANGE', 'ASTSP', 'SSE'}, 'FOUR_PRECURSOR_LENSES_REQUIRED')
        s = self.spec
        require(s['worker'] == ref(Path(__file__).with_name('spark_worker.py')), 'WORKER_SUBSTITUTION')
        verify_large_ref(s['executable'])
        # G0 admits the complete Python environment and Java distribution, not a tag.
        verify_inventory(s['dependencies'])
        require(str(verify_inventory(s['java_inventory'])) == s['java_home'], 'JAVA_INVENTORY_MISMATCH')
        self.guard.check(starting=True)
        proc = subprocess.Popen([s['executable']['path'], '-I', '-B', s['worker']['path']], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True,
            env={'PATH': s['java_home']+'/bin:/usr/bin:/bin', 'JAVA_HOME': s['java_home'],
                 'SPARK_LOCAL_IP': '127.0.0.1', 'PYSPARK_PYTHON': s['executable']['path'],
                 'PYTHONDONTWRITEBYTECODE': '1', 'LANG': 'en_US.UTF-8'})
        self.pid, self.guard.owned_pgid = proc.pid, proc.pid
        deadline, pending, output = time.monotonic()+s['timeout_seconds'], memoryview(body), bytearray()
        try:
            with selectors.DefaultSelector() as selector:
                for stream, events in ((proc.stdin, selectors.EVENT_WRITE), (proc.stdout, selectors.EVENT_READ)):
                    os.set_blocking(stream.fileno(), False)
                    selector.register(stream, events)
                next_probe = 0
                while selector.get_map():
                    now = time.monotonic()
                    require(now < deadline, 'SPARK_TIMEOUT_NO_RETRY')
                    if now >= next_probe:
                        self.guard.check()
                        next_probe = now + 1
                    for key, _ in selector.select(.1):
                        if key.fileobj is proc.stdin:
                            n = os.write(proc.stdin.fileno(), pending[:65536]); pending = pending[n:]
                            if not pending:
                                selector.unregister(proc.stdin); proc.stdin.close()
                        else:
                            chunk = os.read(proc.stdout.fileno(), 65536)
                            if not chunk:
                                selector.unregister(proc.stdout)
                            output.extend(chunk); self.raw = bytes(output[:s['max_output_bytes']+1])
                            require(len(output) <= s['max_output_bytes'], 'SPARK_OUTPUT_BOUND')
                require(proc.wait(timeout=max(.001, deadline-time.monotonic())) == 0, 'SPARK_NONZERO_NO_RETRY')
                return bytes(output)
        finally:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait(timeout=5)
            for stream in (proc.stdin, proc.stdout):
                if not stream.closed: stream.close()
            for _ in range(50):
                try: os.killpg(proc.pid, 0)
                except ProcessLookupError:
                    self.observed_gone = True
                    break
                time.sleep(.1)
            self.guard.owned_pgid = None
