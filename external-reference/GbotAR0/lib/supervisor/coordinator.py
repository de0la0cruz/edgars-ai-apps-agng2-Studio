"""Subscribe to existing lean snapshots. No timer, lane effect, model or cursor ack."""
import socket
import uuid
from pathlib import Path

from supervisor.store import Store
from tower.storage import digest, read_json


def collect_lean(chase):
    # Include already-consumed watches: a lost notification remains recoverable.
    ids = chase.watch_ids(include_done=True)
    if len(ids) > 256:
        raise ValueError("WATCH_LIMIT")
    return [chase.poll_once(cid, persist=False) for cid in ids]


def capture(store, observations, *, domain="blueprint-gate1", recipient="Face", owner=None):
    if not isinstance(observations, list) or len(observations) > 256:
        raise ValueError("OBSERVATION_LIMIT")
    lease = store.acquire(domain, owner or ("observer-" + uuid.uuid4().hex))
    try:
        rows = [store.enqueue(lease, item, recipient=recipient) for item in observations if item.get("eventDigest")]
        return {"schema": "gbotar0.supervisor.capture/1.0", "ok": True, "mode": "OBSERVE_ONLY",
                "enqueued": sum(row["inserted"] for row in rows), "events": rows,
                "pending": len(store.pending(recipient)), "dispatches": 0, "modelCalls": 0,
                "productPass": False, "green": False}
    finally:
        store.release(lease)


def front_run_subscription(home, chase):
    """Opt-in through exact local subscription bind; called by existing front-run."""
    root = Path(home).resolve()
    binding = root / "state/supervisor/OBSERVER_BIND.json"
    if not binding.exists():
        return {"status": "NOT_SUBSCRIBED", "dispatches": 0}
    config = read_json(binding)
    expected = {"schema": "gbotar0.supervisor.observer-bind/1.0", "root": str(root),
                "host": socket.gethostname(), "mode": "OBSERVE_ONLY", "clock": "EXISTING_LEAN_FRONT_RUN"}
    if any(config.get(k) != v for k, v in expected.items()) or config.get("domain") not in {"blueprint-gate1", "capp0-courier", "box-mirror"}:
        raise ValueError("OBSERVER_BIND_MISMATCH")
    head = read_json(root / "state/supervisor/ROLLOUT_HEAD.json")
    blueprint = head.get("blueprint") or {}
    if (head.get("id") != "CAPP0-GBOTAR0-SUPERVISOR-ROLLOUT-HEAD" or head.get("currentStage", 0) < 2
            or digest(root / blueprint.get("path", "")) != blueprint.get("sha256")
            or config.get("blueprintSha256") != blueprint.get("sha256")):
        raise ValueError("ROLLOUT_SCOPE_NOT_BOUND")
    store = Store(root / "state/supervisor/observer", role=config.get("role", "mini"))
    try:
        if head.get("currentStage", 0) >= 5:
            from supervisor.availability import Availability
            from supervisor.execution import exact_json, safe_path
            inventory = config.get("availabilityInventory") or {}
            if not inventory.get("sha256"):
                raise ValueError("AVAILABILITY_INVENTORY_REQUIRED")
            measured, _ = exact_json(safe_path(root, inventory.get("path", "")), inventory["sha256"])
            if (measured.get("host") != socket.gethostname() or measured.get("root") != str(root)
                    or measured.get("newClockAllowed") is not False):
                raise ValueError("AVAILABILITY_INVENTORY_SCOPE")
            return Availability(store).tick(lambda: collect_lean(chase), domain=config["domain"])
        return capture(store, collect_lean(chase), domain=config["domain"])
    finally:
        store.close()
