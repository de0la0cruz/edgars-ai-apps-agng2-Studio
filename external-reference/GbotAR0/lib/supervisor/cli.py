"""Deterministic supervisor controls. Nothing here launches a model or lane."""
import argparse
import json
import sqlite3
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HOME = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(HOME / "lib"))
from supervisor.execution import Disposable, exact_json, safe_path, sequence_admission
from supervisor.progress import Progress
from supervisor.store import Store
from tower.storage import identifier


def task_snapshot(home, task):
    identifier(task)
    db = safe_path(home, "state/supervisor/observer/supervisor.sqlite3")
    con = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
    try:
        row = con.execute("SELECT id,domain,contract,data FROM tasks WHERE id=?", (task,)).fetchone()
        if not row:
            raise ValueError("TASK_ABSENT")
        return {"id": row[0], "domain": row[1], "contract": json.loads(row[2]), **json.loads(row[3])}
    finally:
        con.close()


def status(home=HOME):
    head, _ = exact_json(safe_path(home, "state/supervisor/ROLLOUT_HEAD.json"))
    db = safe_path(home, "state/supervisor/observer/supervisor.sqlite3")
    tasks, pending, observers = [], 0, []
    if db.exists():
        con = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
        try:
            names = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "tasks" in names:
                tasks = [{"taskId": r[0], **{k: json.loads(r[1]).get(k) for k in ("state", "operationId", "attemptCount", "productCorrectness")}}
                         for r in con.execute("SELECT id,data FROM tasks LIMIT 256")]
            if "outbox" in names:
                pending = con.execute("SELECT COUNT(*) FROM outbox WHERE acknowledged IS NULL").fetchone()[0]
            if "observer_control" in names:
                observers = [{"domain": r[0], **json.loads(r[1])} for r in con.execute("SELECT domain,data FROM observer_control")]
        finally:
            con.close()
    return {"status": head.get("status"), "currentStage": head.get("currentStage"), "tasks": tasks,
            "pendingNotifications": pending, "observers": observers, "automaticGrokReview": False, "green": False, "look": True}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="verb", required=True)
    sub.add_parser("status")
    observer = sub.add_parser("observer")
    observer.add_argument("command", choices=["tick", "pause", "resume", "cancel"])
    observer.add_argument("--domain", choices=["blueprint-gate1", "capp0-courier"], default="blueprint-gate1")
    observer.add_argument("--act", action="store_true")
    learn = sub.add_parser("learn")
    learn.add_argument("--task", required=True); learn.add_argument("--expect", required=True)
    learn.add_argument("--act", action="store_true")
    run = sub.add_parser("run"); run.add_argument("--plan", required=True); run.add_argument("--expect", required=True); run.add_argument("--act", action="store_true")
    try:
        args = parser.parse_args(argv)
        if args.verb == "status":
            result = status()
        elif args.verb == "run":
            result = Disposable(HOME).run(args.plan, args.expect, act=args.act)
        else:
            import socket
            sequence_admission(HOME, socket.gethostname())
            head, _ = exact_json(HOME / "state/supervisor/ROLLOUT_HEAD.json")
            required_stage = 6 if args.verb == "learn" else 5
            refs = [r for r in head.get("receipts", []) if r.get("stage") == required_stage]
            if len(refs) != 1:
                raise ValueError("PRIOR_STAGE_RECEIPT_REQUIRED")
            pred, _ = exact_json(safe_path(HOME, refs[0]["path"]), refs[0]["sha256"])
            if pred.get("status") != "PASS" or pred.get("missList") != []:
                raise ValueError("PRIOR_STAGE_NOT_PASS")
            if args.verb == "learn":
                from supervisor.learning import Learning
                auth, _ = exact_json(safe_path(HOME, head["deterministicAuthorization"]["path"]), head["deterministicAuthorization"]["sha256"])
                if auth.get("learning") != "PROPOSALS_ONLY":
                    raise ValueError("LEARNING_NOT_ADMITTED")
                from supervisor.store import digest
                from supervisor.progress import loop_detected
                task = task_snapshot(HOME, args.task)
                if digest(task) != args.expect:
                    raise ValueError("LEARNING_EXACT_TASK_SNAPSHOT_REQUIRED")
                if not args.act:
                    result = {"status": "PREVIEW", "eligible": task["state"] == "REVIEW_NEEDED" and loop_detected(task["failures"]), "written": False, "green": False}
                else:
                    store = Store(HOME / "state/supervisor/observer")
                    try:
                        lease = store.acquire(task["domain"], "proposal-only")
                        try:
                            result = Learning(store, HOME).propose(lease, args.task, args.expect, act=True)
                        finally:
                            store.release(lease)
                    finally:
                        store.close()
            elif not args.act:
                result = {"status": "PREVIEW", "command": args.command, "domain": args.domain, "green": False}
            elif args.command == "tick":
                from lean import chase
                from supervisor.coordinator import front_run_subscription
                binding, _ = exact_json(HOME / "state/supervisor/OBSERVER_BIND.json")
                if binding.get("domain") != args.domain:
                    raise ValueError("TICK_DOMAIN_MUST_MATCH_SUBSCRIPTION")
                result = front_run_subscription(HOME, chase)
            else:
                from supervisor.availability import Availability
                store = Store(HOME / "state/supervisor/observer")
                try:
                    lease = store.acquire(args.domain, "owner-control")
                    try:
                        result = Availability(store).control(lease, args.command.upper())
                    finally:
                        store.release(lease)
                finally:
                    store.close()
        print(json.dumps(result, sort_keys=True))
        return 0
    except (ValueError, OSError, sqlite3.Error, TypeError, KeyError) as exc:
        print(json.dumps({"status": "BLOCKED", "reason": str(exc), "green": False}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
