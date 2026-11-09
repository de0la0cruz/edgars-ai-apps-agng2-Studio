"""Persistent procedural lifecycle; no command execution or inferred authority."""
import json
import uuid

from supervisor.store import canonical, digest, finite
from tower.storage import full_sha, identifier

TERMINAL = {"COMPLETED", "CANCELLED"}


def loop_detected(history):
    return bool(history) and (history.count(history[-1]) >= 2 or
                              (len(history) >= 3 and history[-1] == history[-3]))


class Progress:
    def __init__(self, store):
        self.store = store
        store.db.executescript("""
          CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, subject TEXT NOT NULL,
            domain TEXT NOT NULL, contract TEXT NOT NULL, data TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS attempts (operation TEXT PRIMARY KEY, task TEXT NOT NULL,
            fingerprint TEXT NOT NULL, state TEXT NOT NULL, result_sha TEXT);
        """)

    def get(self, task):
        row = self.store.db.execute("SELECT * FROM tasks WHERE id=?", (identifier(task),)).fetchone()
        if not row:
            raise ValueError("TASK_ABSENT")
        return {"id": row["id"], "domain": row["domain"], "contract": json.loads(row["contract"]),
                **json.loads(row["data"])}

    def _save(self, task, data):
        self.store.db.execute("UPDATE tasks SET data=? WHERE id=?", (canonical(data), task))

    def _owned(self, lease, task):
        self.store.check(lease)
        data = self.get(task)
        if data["domain"] != lease["domain"]:
            raise ValueError("TASK_LEASE_SCOPE_MISMATCH")
        return data

    @staticmethod
    def _data(row):
        return {k: v for k, v in row.items() if k not in {"id", "domain", "contract"}}

    def create(self, lease, contract):
        required = {"taskId", "workOrderId", "predicate", "inputSha256", "authoritySha256",
                    "authorityExpires", "scope", "adapter", "budget"}
        if not isinstance(contract, dict) or set(contract) != required:
            raise ValueError("TASK_CONTRACT_FIELDS")
        for k in ("taskId", "workOrderId", "predicate", "adapter"):
            identifier(contract[k])
        if not all(full_sha(contract[k]) for k in ("inputSha256", "authoritySha256")):
            raise ValueError("EXACT_INPUT_AUTHORITY_PINS_REQUIRED")
        if not finite(contract["authorityExpires"]) or contract["authorityExpires"] <= self.store.clock():
            raise ValueError("AUTHORITY_EXPIRED_OR_UNKNOWN")
        if contract["scope"] not in {"OBSERVE_ONLY", "DISPOSABLE_OUTPUT"}:
            raise ValueError("LIVE_SCOPE_NOT_ADMITTED")
        b = contract["budget"]
        if (not isinstance(b, dict) or set(b) != {"maxAttempts", "maxSeconds", "maxReviewCalls", "maxTokens"}
                or any(type(v) is not int or v < 0 for v in b.values())
                or not 1 <= b["maxAttempts"] <= 2 or not 1 <= b["maxSeconds"] <= 600
                or b["maxReviewCalls"] > 1 or b["maxTokens"] > 8192):
            raise ValueError("KNOWN_BOUNDED_BUDGET_REQUIRED")
        subject = digest({k: contract[k] for k in ("workOrderId", "predicate")})
        with self.store.transaction():
            self.store.check(lease)
            old = self.store.db.execute("SELECT * FROM tasks WHERE id=?", (contract["taskId"],)).fetchone()
            if old:
                if old["contract"] != canonical(contract) or old["domain"] != lease["domain"]:
                    raise ValueError("TASK_ID_CONFLICT")
                return self.get(contract["taskId"])
            unresolved = self.store.db.execute("SELECT data FROM tasks WHERE subject=? AND domain=?", (subject, lease["domain"])).fetchall()
            if any(json.loads(r[0])["state"] not in TERMINAL for r in unresolved):
                raise ValueError("UNRESOLVED_SUBJECT_NO_NEW_MESSAGE_ID")
            uncertain = self.store.db.execute("SELECT a.operation FROM attempts a JOIN tasks t ON a.task=t.id "
                                              "WHERE t.subject=? AND t.domain=? AND a.state IN ('RUNNING','UNKNOWN')",
                                              (subject, lease["domain"])).fetchone()
            if uncertain:
                raise ValueError("UNRESOLVED_EFFECT_SURVIVES_CANCELLATION")
            data = {"state": "QUEUED", "created": self.store.clock(), "attemptCount": 0,
                    "lastHeartbeat": None, "lastProgress": None, "progressSha256": None,
                    "failures": [], "operationId": None, "productCorrectness": "UNPROVED",
                    "authorityValidAtCreation": True, "receiptFreshness": "UNKNOWN"}
            self.store.db.execute("INSERT INTO tasks VALUES (?,?,?,?,?)",
                                  (contract["taskId"], subject, lease["domain"], canonical(contract), canonical(data)))
            return self.get(contract["taskId"])

    def heartbeat(self, lease, task):
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            data["lastHeartbeat"] = self.store.clock()
            self._save(task, data)
        return self.get(task)

    def observe_progress(self, lease, task, evidence_sha, *, receipt_age):
        if not full_sha(evidence_sha) or not finite(receipt_age) or receipt_age < 0:
            raise ValueError("MEASURED_PROGRESS_REQUIRED")
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            data["receiptFreshness"] = "FRESH" if receipt_age <= 900 else "STALE"
            if data["progressSha256"] != evidence_sha:
                data.update(lastProgress=self.store.clock(), progressSha256=evidence_sha)
            self._save(task, data)
        return self.get(task)

    def begin(self, lease, task, *, evidence_sha, action):
        identifier(action)
        if not full_sha(evidence_sha):
            raise ValueError("EVIDENCE_PIN_REQUIRED")
        with self.store.transaction():
            row = self._owned(lease, task); data, contract = self._data(row), row["contract"]
            if data["state"] not in {"QUEUED", "WAITING_EVIDENCE"}:
                raise ValueError("TASK_NOT_ADMISSIBLE:" + data["state"])
            if contract["authorityExpires"] <= self.store.clock():
                raise ValueError("AUTHORITY_EXPIRED")
            if self.store.clock() - data["created"] > contract["budget"]["maxSeconds"]:
                raise ValueError("TASK_TIME_BUDGET_EXHAUSTED")
            if data["attemptCount"] >= contract["budget"]["maxAttempts"]:
                raise ValueError("ATTEMPT_BUDGET_EXHAUSTED")
            fp = digest({"input": contract["inputSha256"], "authority": contract["authoritySha256"],
                         "adapter": contract["adapter"], "action": action, "evidence": evidence_sha})
            op = uuid.uuid4().hex
            self.store.db.execute("INSERT INTO attempts VALUES (?,?,?,'RUNNING',NULL)", (op, task, fp))
            data.update(state="RUNNING", operationId=op, attemptCount=data["attemptCount"] + 1)
            self._save(task, data)
        return self.get(task)

    def unknown_effect(self, lease, task):
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            if data["state"] != "RUNNING":
                raise ValueError("NOT_RUNNING")
            data["state"] = "RECONCILING_UNKNOWN_EFFECT"
            self._save(task, data)
            self.store.db.execute("UPDATE attempts SET state='UNKNOWN' WHERE operation=?", (data["operationId"],))
        return self.get(task)

    def reconcile(self, lease, task, operation, result, *, proof_sha):
        if result not in {"EFFECT_PRESENT", "DEFINITELY_NOT_APPLIED", "UNKNOWN"} or not full_sha(proof_sha):
            raise ValueError("RECONCILIATION_PROOF_REQUIRED")
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            if data["state"] != "RECONCILING_UNKNOWN_EFFECT" or data["operationId"] != operation:
                raise ValueError("ORIGINAL_OPERATION_REQUIRED")
            data["reconciliationProof"] = proof_sha
            if result == "EFFECT_PRESENT":
                data["state"] = "VERIFYING"
            elif result == "DEFINITELY_NOT_APPLIED":
                data["state"] = "WAITING_EVIDENCE"
            self._save(task, data)
            self.store.db.execute("UPDATE attempts SET state=?,result_sha=? WHERE operation=?", (result, proof_sha, operation))
        return self.get(task)

    def fail(self, lease, task, failure_fingerprint):
        if not full_sha(failure_fingerprint):
            raise ValueError("FAILURE_FINGERPRINT_REQUIRED")
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            if data["state"] != "RUNNING":
                raise ValueError("FAILURE_NOT_RUNNING")
            history = data["failures"] + [failure_fingerprint]
            loop = loop_detected(history)
            data.update(failures=history[-8:], state="REVIEW_NEEDED" if loop or data["attemptCount"] >= row["contract"]["budget"]["maxAttempts"] else "WAITING_EVIDENCE")
            self.store.db.execute("UPDATE attempts SET state='FAILED' WHERE operation=?", (data["operationId"],))
            self._save(task, data)
        return self.get(task)

    def control(self, lease, task, command):
        if command not in {"PAUSE", "RESUME", "CANCEL"}:
            raise ValueError("CONTROL_NOT_ALLOWLISTED")
        with self.store.transaction():
            row = self._owned(lease, task); data = self._data(row)
            if command == "RESUME":
                if data["state"] != "PAUSED":
                    raise ValueError("NOT_PAUSED")
                prior = data.pop("pausedFrom")
                data["state"] = "RECONCILING_UNKNOWN_EFFECT" if prior == "RUNNING" else prior
            elif command == "PAUSE":
                if data["state"] in TERMINAL or data["state"] == "PAUSED":
                    raise ValueError("CANNOT_PAUSE")
                data.update(pausedFrom=data["state"], state="PAUSED")
            else:
                data["state"] = "CANCELLED"
            self._save(task, data)
        return self.get(task)
