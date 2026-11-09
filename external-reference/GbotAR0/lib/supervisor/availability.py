"""Bounded observer recovery on existing invocations; never a timer or dispatcher."""
from supervisor.store import canonical


class Availability:
    def __init__(self, store):
        self.store = store
        store.db.execute("CREATE TABLE IF NOT EXISTS observer_control (domain TEXT PRIMARY KEY, data TEXT NOT NULL)")

    def get(self, domain):
        import json
        row = self.store.db.execute("SELECT data FROM observer_control WHERE domain=?", (domain,)).fetchone()
        return json.loads(row[0]) if row else {"state": "ACTIVE", "failures": 0, "nextAt": 0, "inflight": False, "attempts": 0}

    def save(self, domain, data):
        self.store.db.execute("INSERT OR REPLACE INTO observer_control VALUES (?,?)", (domain, canonical(data)))

    def control(self, lease, command):
        if command not in {"PAUSE", "RESUME", "CANCEL"}:
            raise ValueError("OBSERVER_CONTROL_INVALID")
        with self.store.transaction():
            self.store.check(lease)
            row = self.get(lease["domain"])
            if row["state"] == "CANCELLED" and command != "CANCEL":
                raise ValueError("CANCELLED_OBSERVER_REQUIRES_NEW_COMMISSION")
            if command == "RESUME" and (row["state"] == "BLOCKED" or row["failures"] >= 2
                    or row.get("lastFailure") == "EVIDENCE_OR_AUTHORITY_INVALID"):
                raise ValueError("OBSERVER_REPAIR_REQUIRES_CHANGED_EVIDENCE")
            row["state"] = {"PAUSE": "PAUSED", "RESUME": "ACTIVE", "CANCEL": "CANCELLED"}[command]
            self.save(lease["domain"], row)
            return {"status": row["state"], "domain": lease["domain"], "dispatches": 0, "green": False}

    def _failed(self, lease, *, transient):
        with self.store.transaction():
            self.store.check(lease)
            row = self.get(lease["domain"])
            row.update(inflight=False, failures=row["failures"] + 1)
            row["nextAt"] = self.store.clock() + 30
            row["state"] = "ACTIVE" if transient and row["failures"] < 2 else "BLOCKED"
            row["lastFailure"] = "TRANSIENT_READ" if transient else "EVIDENCE_OR_AUTHORITY_INVALID"
            self.save(lease["domain"], row)
            return self.report(row)

    @staticmethod
    def report(row):
        return {"status": "BACKOFF" if row["state"] == "ACTIVE" and row["failures"] else row["state"], "failures": row["failures"], "nextAt": row["nextAt"],
                "attempts": row["attempts"], "dispatches": 0, "modelCalls": 0, "green": False}

    def tick(self, observations, *, domain="blueprint-gate1"):
        lease = self.store.acquire(domain, "existing-front-run")
        try:
            row = self.get(domain)
            if row["state"] != "ACTIVE" or row["nextAt"] > self.store.clock():
                return self.report(row)
            # Prior process died after reservation. Count it, don't reset the budget.
            if row["inflight"]:
                return self._failed(lease, transient=True)
            with self.store.transaction():
                self.store.check(lease)
                row.update(inflight=True, attempts=row["attempts"] + 1)
                self.save(domain, row)
            try:
                items = observations()
                if not isinstance(items, list) or len(items) > 256:
                    raise ValueError("OBSERVATION_LIMIT")
                enqueued = 0
                for item in items:
                    if not isinstance(item, dict):
                        raise ValueError("OBSERVATION_OBJECT_REQUIRED")
                    if item.get("eventDigest"):
                        enqueued += self.store.enqueue(lease, item)["inserted"]
                with self.store.transaction():
                    self.store.check(lease)
                    row.update(inflight=False, failures=0, nextAt=0, lastProgressAt=self.store.clock())
                    self.save(domain, row)
                return {**self.report(row), "status": "OBSERVED", "enqueued": enqueued, "pending": len(self.store.pending())}
            except OSError:
                return self._failed(lease, transient=True)
            except (ValueError, TypeError, KeyError):
                return self._failed(lease, transient=False)
        finally:
            try:
                self.store.release(lease)
            except ValueError:
                pass  # Expired lease cannot authorize recovery or another effect.
