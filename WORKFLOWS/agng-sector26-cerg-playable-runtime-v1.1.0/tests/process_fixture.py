"""OFFLINE test subprocess. No model, network, or provider. Not a runtime option."""
import json
import os
import sys
import time

mode = sys.argv[1]
if mode == "no-ready":
    sys.exit(2)
if mode == "timeout":
    time.sleep(20)
print('{"state":"READY"}', flush=True)
packet = json.loads(sys.stdin.buffer.readline())
if mode == "partial":
    print("partial response", flush=True)
    time.sleep(20)
elif mode == "overflow":
    print("x" * 9000, flush=True)
elif mode == "stderr":
    sys.stderr.write("s" * 70000)
elif mode == "environment":
    print(json.dumps(dict(os.environ)))
elif mode == "nonzero":
    print(json.dumps(packet), flush=True)
    sys.exit(2)
else:
    print(json.dumps(packet), flush=True)
