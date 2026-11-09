"""One allowlisted disposable adapter. No model, shell, network or wf mutation."""
import hashlib
import json
import os
import shutil
import socket
import tempfile
import time
from pathlib import Path

from supervisor.progress import Progress
from supervisor.store import Store, canonical, finite
from tower.storage import full_sha, identifier

ADAPTER = "disposable-metadata-v1"


def safe_path(root, rel):
    root = Path(root).absolute()
    part = Path(rel)
    if (root != root.resolve() or part.is_absolute() or ".." in part.parts
            or part.as_posix() != rel or not rel):
        raise ValueError("DISPOSABLE_PATH_INVALID")
    result = root / part
    if result != result.resolve():
        raise ValueError("DISPOSABLE_SYMLINK_DENIED")
    return result


def exact_json(path, expected=None, limit=16384):
    path = Path(path)
    if path != path.resolve() or not path.is_file():
        raise ValueError("REGULAR_LOCAL_FILE_REQUIRED")
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit or (expected is not None and
                            (not full_sha(expected) or hashlib.sha256(raw).hexdigest() != expected)):
        raise ValueError("EXACT_FILE_PIN_OR_SIZE_MISMATCH")
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("JSON_OBJECT_REQUIRED")
    return obj, raw


def sequence_admission(home, host):
    head, _ = exact_json(safe_path(home, "state/supervisor/ROLLOUT_HEAD.json"))
    pin = head.get("deterministicAuthorization", {})
    if not isinstance(pin, dict) or not full_sha(pin.get("sha256")):
        raise ValueError("ACTIVE_OWNER_SEQUENCE_REQUIRED")
    auth, _ = exact_json(safe_path(home, pin.get("path", "")), pin.get("sha256"))
    expected = {"schema": "gbotar0.supervisor.owner-sequence-record/1.0", "root": str(home),
                "host": host, "sequence": [5, 6, 7], "automaticGrokReview": False,
                "allowedAdapter": ADAPTER, "allowedOutputPrefix": "state/supervisor/disposable",
                "agng2Effects": False, "observerOnlyAvailability": True}
    if any(auth.get(k) != v for k, v in expected.items()):
        raise ValueError("OWNER_SEQUENCE_SCOPE_MISMATCH")
    if head.get("root") != str(home) or head.get("host") != host or head.get("currentStage", 0) < 4:
        raise ValueError("ROLLOUT_HOST_OR_STAGE_MISMATCH")
    found = [r for r in head.get("receipts", []) if r.get("stage") == 3]
    if len(found) != 1:
        raise ValueError("STAGE3_PREDECESSOR_REQUIRED")
    pred, _ = exact_json(safe_path(home, found[0]["path"]), found[0]["sha256"])
    if pred.get("status") != "PASS" or pred.get("missList") != []:
        raise ValueError("STAGE3_NOT_PASS")
    stage4 = auth.get("stage4", {})
    if not full_sha(stage4.get("sha256")) or stage4.get("acceptance") != "OWNER_DEST_READ":
        raise ValueError("STAGE4_OWNER_ACCEPTANCE_REQUIRED")
    accepted, _ = exact_json(safe_path(home, stage4.get("path", "")), stage4["sha256"])
    if accepted.get("stage") != 4 or accepted.get("status") != "PASS":
        raise ValueError("STAGE4_NOT_PASS")
    return pin


def sample_resources(root, now):
    # Actual tiny local-sandbox capacity, not invented global lane error metrics.
    return {"schema": "gbotar0.supervisor.sandbox-resources/1.0", "at": now,
            "freeBytes": shutil.disk_usage(root).free, "scope": "DISPOSABLE_ONLY"}


def admit_resources(snapshot, now):
    if (not isinstance(snapshot, dict) or snapshot.get("schema") != "gbotar0.supervisor.sandbox-resources/1.0"
            or snapshot.get("scope") != "DISPOSABLE_ONLY" or not finite(snapshot.get("at"))
            or not 0 <= now - snapshot["at"] <= 30 or type(snapshot.get("freeBytes")) is not int
            or snapshot["freeBytes"] < 1024 * 1024):
        raise ValueError("RESOURCE_UNKNOWN_STALE_OR_BREACHED")


def publish_once(path, raw):
    """Publish complete bytes without replacing an existing result; private temp only."""
    if path != path.resolve():
        raise ValueError("DISPOSABLE_SYMLINK_DENIED")
    fd, name = tempfile.mkstemp(prefix=".unpublished-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.link(name, path)  # EEXIST is a conflict, never overwrite.
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        os.unlink(name)  # Only this call's unpublished temporary inode link.


class Disposable:
    def __init__(self, home, *, host=None, clock=time.time, resources=sample_resources):
        self.home = Path(home).absolute()
        if self.home != self.home.resolve():
            raise ValueError("REAL_HOME_REQUIRED")
        self.host, self.clock, self.resources = host or socket.gethostname(), clock, resources

    def validate(self, plan_path, expected):
        if not full_sha(expected):
            raise ValueError("EXACT_PLAN_PIN_REQUIRED")
        authority = sequence_admission(self.home, self.host)
        plan, _ = exact_json(plan_path, expected)
        fields = {"schema", "taskId", "workOrderId", "domain", "input", "outputDir", "authority", "expires", "budget"}
        if set(plan) != fields or plan["schema"] != "gbotar0.supervisor.disposable-plan/1.0":
            raise ValueError("DISPOSABLE_PLAN_SCHEMA")
        for key in ("taskId", "workOrderId"):
            identifier(plan[key])
        if plan["domain"] != "capp0-courier" or plan["authority"] != authority:
            raise ValueError("DISPOSABLE_AUTHORITY_OR_DOMAIN")
        base = "state/supervisor/disposable/" + plan["taskId"]
        if plan["outputDir"] != base or plan["input"].get("path") != base + "/input.json":
            raise ValueError("DISPOSABLE_OUTPUT_SCOPE")
        dest = safe_path(self.home, base)
        if not dest.is_dir() or Path(plan_path).absolute() != dest / "plan.json":
            raise ValueError("PREPARED_DISPOSABLE_PLAN_REQUIRED")
        content, raw = exact_json(safe_path(self.home, plan["input"]["path"]), plan["input"].get("sha256"), 8192)
        if set(content) != {"schema", "text"} or content["schema"] != "gbotar0.supervisor.disposable-input/1.0" or not isinstance(content["text"], str):
            raise ValueError("DISPOSABLE_INPUT_SCHEMA")
        if not finite(plan["expires"]) or not self.clock() < plan["expires"] <= self.clock() + 600:
            raise ValueError("DISPOSABLE_AUTHORITY_EXPIRED_OR_UNBOUNDED")
        if (plan["budget"] != {"maxAttempts": 2, "maxSeconds": 600, "maxReviewCalls": 0, "maxTokens": 0}
                or any(type(v) is not int for v in plan["budget"].values())):
            raise ValueError("DISPOSABLE_KNOWN_BUDGET_REQUIRED")
        admit_resources(self.resources(dest, self.clock()), self.clock())
        return plan, content, dest

    @staticmethod
    def result_bytes(plan, content, operation):
        return canonical({"schema": "gbotar0.supervisor.disposable-result/1.0", "taskId": plan["taskId"],
                          "workOrderId": plan["workOrderId"], "adapter": ADAPTER, "operationId": operation,
                          "inputSha256": plan["input"]["sha256"], "authoritySha256": plan["authority"]["sha256"],
                          "wordCount": len(content["text"].split()), "utf8Bytes": len(content["text"].encode()),
                          "productPass": False, "modelCalls": 0, "green": False}).encode()

    def run(self, plan_path, expected, *, act=False, after_publish=None):
        plan, content, dest = self.validate(plan_path, expected)
        if not act:
            return {"status": "PREVIEW", "adapter": ADAPTER, "effect": "DISPOSABLE_OUTPUT", "green": False}
        # All Mini observer/reviewer/executor leases share ONE domain ledger.
        store = Store(self.home / "state/supervisor/observer", host=self.host, clock=self.clock)
        lease = None
        try:
            lease = store.acquire(plan["domain"], "disposable-runner", ttl=30)
            progress = Progress(store)
            contract = {"taskId": plan["taskId"], "workOrderId": plan["workOrderId"], "predicate": "metadata-result",
                        "inputSha256": plan["input"]["sha256"], "authoritySha256": plan["authority"]["sha256"],
                        "authorityExpires": plan["expires"], "scope": "DISPOSABLE_OUTPUT", "adapter": ADAPTER, "budget": plan["budget"]}
            row = progress.create(lease, contract)
            output = safe_path(self.home, plan["outputDir"] + "/result.json")
            if row["state"] in {"PAUSED", "CANCELLED", "REVIEW_NEEDED"}:
                raise ValueError("DISPOSABLE_TASK_HELD:" + row["state"])
            if row["state"] == "RUNNING":
                row = progress.unknown_effect(lease, plan["taskId"])
            if row["state"] == "RECONCILING_UNKNOWN_EFFECT":
                raw = self.result_bytes(plan, content, row["operationId"])
                if output.exists():
                    exact_json(output, hashlib.sha256(raw).hexdigest())
                    outcome = "EFFECT_PRESENT"
                else:
                    outcome = "DEFINITELY_NOT_APPLIED"
                proof = hashlib.sha256(canonical({"path": str(output), "operationId": row["operationId"], "outcome": outcome}).encode()).hexdigest()
                row = progress.reconcile(lease, plan["taskId"], row["operationId"], outcome, proof_sha=proof)
            wrote = False
            if row["state"] not in {"COMPLETED", "VERIFYING"}:
                if output.exists():
                    raise ValueError("UNBOUND_EXISTING_OUTPUT")
                row = progress.begin(lease, plan["taskId"], evidence_sha=expected, action=ADAPTER)
                raw = self.result_bytes(plan, content, row["operationId"])
                with store.transaction():
                    store.check(lease)
                    if progress.get(plan["taskId"])["state"] != "RUNNING":
                        raise ValueError("TASK_CHANGED_BEFORE_EFFECT")
                    self.validate(plan_path, expected)  # Exact bytes/authority/resources immediately before write.
                    publish_once(output, raw)
                    wrote = True
                    if after_publish:
                        after_publish()  # Fault injection used only by disposable proof harness.
            raw = self.result_bytes(plan, content, row["operationId"])
            sha = hashlib.sha256(raw).hexdigest()
            exact_json(output, sha)
            with store.transaction():
                current = progress._owned(lease, plan["taskId"])
                if current["state"] not in {"RUNNING", "VERIFYING", "COMPLETED"}:
                    raise ValueError("TASK_NOT_COMPLETABLE")
                data = progress._data(current)
                data.update(state="COMPLETED", resultSha256=sha, productCorrectness="DISPOSABLE_CONTRACT_PASS",
                            lastProgress=self.clock(), progressSha256=sha)
                progress._save(plan["taskId"], data)
                store.db.execute("UPDATE attempts SET state='COMPLETED',result_sha=? WHERE operation=?", (sha, row["operationId"]))
            return {"status": "DISPOSABLE_PASS", "path": str(output), "sha256": sha, "operationId": row["operationId"],
                    "attempts": row["attemptCount"], "newOutputWritten": wrote, "modelCalls": 0, "green": False}
        finally:
            if lease:
                try:
                    store.release(lease)
                except ValueError:
                    pass  # Expired lease remains fenced; no recovery action.
            store.close()
