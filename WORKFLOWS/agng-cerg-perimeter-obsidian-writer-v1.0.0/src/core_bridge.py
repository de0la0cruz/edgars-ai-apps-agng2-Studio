"""Read-only bridge to the existing verified core, never to its run/resume paths."""
import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product/src"))


def main():
    from agng_grag_op.product import verify_activation, verify_state_root
    from agng_grag_op.operator_surface import result_projection
    raw = sys.stdin.buffer.read(1048577)
    if len(raw) > 1048576:
        raise ValueError("bounded input")
    request = json.loads(raw)
    activation = request["activation"]
    verify_activation(Path(activation["path"]), activation["sha256"])
    checkpoint, state = verify_state_root(Path(request["stateRoot"]), Path(request["generationRoot"]))
    expected = request["checkpoint"]
    before = checkpoint.read_bytes()
    if (str(checkpoint.resolve()) != expected["path"] or len(before) != expected["bytes"]
            or hashlib.sha256(before).hexdigest() != expected["sha256"] or state["run_id"] != request["runId"]):
        raise ValueError("checkpoint drift")
    result = result_projection(checkpoint)
    after, _ = verify_state_root(Path(request["stateRoot"]), Path(request["generationRoot"]))
    if after != checkpoint or checkpoint.read_bytes() != before:
        raise ValueError("checkpoint advanced")
    sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # No corpus, candidate, keys or detailed subprocess output in diagnostics.
        sys.stdout.write('{"code":"CORE_RESULT_UNAVAILABLE","green":false,"live":false}')
        sys.exit(3)
