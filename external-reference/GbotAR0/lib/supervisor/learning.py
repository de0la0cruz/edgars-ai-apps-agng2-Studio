"""Turn repeated exact failures into proposed evaluations, never self-rewrite."""
import hashlib

from supervisor.execution import exact_json, publish_once, safe_path
from supervisor.progress import Progress, loop_detected
from supervisor.store import canonical, digest
from tower.storage import full_sha


class Learning:
    def __init__(self, store, home):
        self.store, self.home = store, home

    def propose(self, lease, task, expected, *, act=False):
        progress = Progress(self.store)
        with self.store.transaction():
            row = progress._owned(lease, task)
            if not full_sha(expected) or digest(row) != expected:
                raise ValueError("LEARNING_EXACT_TASK_SNAPSHOT_REQUIRED")
            history = row["failures"]
            if row["state"] != "REVIEW_NEEDED" or not loop_detected(history):
                return {"status": "NOT_ELIGIBLE", "reason": "NO_REPEATED_FAILURE", "written": False, "green": False}
            proposal = {
                "schema": "gbotar0.supervisor.learning-proposal/1.0", "status": "PROPOSED_NOT_EXECUTED",
                "taskId": task, "workOrderId": row["contract"]["workOrderId"],
                "taskSnapshotSha256": expected, "inputSha256": row["contract"]["inputSha256"],
                "authoritySha256": row["contract"]["authoritySha256"], "failureFingerprints": history,
                "proposal": {"kind": "EVALUATION_GUARDRAIL", "next": "Review exact failed assumption; add a frozen regression and fresh disjoint holdouts through the normal release path.",
                             "acceptance": ["same failure stops retry", "changed message id cannot evade unresolved effect", "unknown budget denies effect", "no live policy rewrite"]},
                "requiresHumanReview": True, "freshHoldoutsRequired": True,
                "codeExecuted": False, "policyModified": False, "trainingStarted": False,
                "modelCalls": 0, "green": False}
            raw = canonical(proposal).encode(); sha = hashlib.sha256(raw).hexdigest()
            path = safe_path(self.home, "state/supervisor/proposals/LEARNING." + sha + ".json")
            written = False
            if act:
                self.store.check(lease)
                path.parent.mkdir(parents=True, exist_ok=True)
                if path.exists():
                    exact_json(path, sha)
                else:
                    publish_once(path, raw); written = True
            return {"status": "PROPOSED_NOT_EXECUTED" if act else "PREVIEW", "path": str(path),
                    "sha256": sha, "written": written, "modelCalls": 0, "policyModified": False, "green": False}
