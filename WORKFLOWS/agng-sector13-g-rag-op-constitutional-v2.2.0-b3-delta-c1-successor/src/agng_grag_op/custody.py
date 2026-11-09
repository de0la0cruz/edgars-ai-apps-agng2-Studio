"""Fail-closed G0 custody validation for Sector 13 Delta writes."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable


class CustodyError(RuntimeError):
    """The requested durable write is not covered by current G0 custody."""


def _parse_utc(value: object, label: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise CustodyError(f"{label} is required")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise CustodyError(f"{label} is not an ISO-8601 timestamp") from error
    if parsed.tzinfo is None:
        raise CustodyError(f"{label} must include a timezone")
    return parsed.astimezone(timezone.utc)


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


@dataclass(frozen=True)
class DeltaWriteIntent:
    run_id: str
    table: str
    effect_id: str
    input_digest: str
    operation: str = "APPEND"

    def validate(self) -> None:
        if not self.run_id:
            raise CustodyError("write intent run_id is required")
        if not self.table or "/" in self.table or self.table.startswith("."):
            raise CustodyError("write intent table is invalid")
        if not self.effect_id:
            raise CustodyError("write intent effect_id is required")
        if len(self.input_digest) != 64 or any(c not in "0123456789abcdef" for c in self.input_digest):
            raise CustodyError("write intent input_digest must be lowercase sha256")
        if self.operation != "APPEND":
            raise CustodyError("only APPEND is admitted by this Delta boundary")


class G0DeltaCustodyGate:
    """Read and validate current custody immediately before each write."""

    def __init__(
        self,
        *,
        lease_path: Path,
        expected_lease_sha256: str,
        currentness_provider: Callable[[], dict],
        max_observation_age_seconds: int = 30,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        if not lease_path.is_absolute():
            raise CustodyError("writer lease path must be absolute")
        self.lease_path = lease_path
        self.expected_lease_sha256 = expected_lease_sha256
        self.currentness_provider = currentness_provider
        self.max_observation_age_seconds = max_observation_age_seconds
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    def authorize(
        self,
        intent: DeltaWriteIntent,
        *,
        now: datetime | None = None,
    ) -> dict:
        intent.validate()
        current_time = (now or self.clock()).astimezone(timezone.utc)
        if not self.lease_path.is_file() or self.lease_path.is_symlink():
            raise CustodyError("live regular-file writer lease is required")

        lease_bytes = self.lease_path.read_bytes()
        observed_digest = _sha256(lease_bytes)
        if observed_digest != self.expected_lease_sha256:
            raise CustodyError("writer lease digest drift")
        try:
            lease = json.loads(lease_bytes)
        except json.JSONDecodeError as error:
            raise CustodyError("writer lease is not valid JSON") from error
        if not isinstance(lease, dict):
            raise CustodyError("writer lease must be a JSON object")

        if lease.get("writer") != "MINI/G0" or lease.get("issuedBy") != "MINI/G0":
            raise CustodyError("only a MINI/G0-issued lease may authorize Delta writes")
        if lease.get("run_id") != intent.run_id or lease.get("boundToThisRun") is not True:
            raise CustodyError("writer lease is bound to a different run")
        if lease.get("revoked") is True:
            raise CustodyError("writer lease is revoked")
        if lease.get("consumed") is not False:
            raise CustodyError("writer lease is already consumed or consumption state is absent")
        if lease.get("mayBeConsumedNow") is not True:
            raise CustodyError("writer lease may not be consumed for a durable write")

        issued_at = _parse_utc(lease.get("issuedAtUtc"), "lease issuedAtUtc")
        expires_at = _parse_utc(lease.get("expiresAtUtc"), "lease expiresAtUtc")
        if current_time < issued_at or current_time >= expires_at:
            raise CustodyError("writer lease is not current at write time")

        scopes = lease.get("writeScopes")
        if not isinstance(scopes, list):
            raise CustodyError("writer lease has no explicit Delta write scope")
        scope_match = False
        for scope in scopes:
            if not isinstance(scope, dict):
                continue
            tables = scope.get("tables")
            table_match = tables == "*" or (
                isinstance(tables, list) and intent.table in tables
            )
            if (
                scope.get("surface") == "DELTA_LAKE"
                and scope.get("operation") == intent.operation
                and scope.get("run_id") == intent.run_id
                and table_match
            ):
                scope_match = True
                break
        if not scope_match:
            raise CustodyError("writer lease scope does not cover this Delta write")

        observation = self.currentness_provider()
        if not isinstance(observation, dict):
            raise CustodyError("G0 currentness provider returned no proof")
        if observation.get("ledger_valid") is not True:
            raise CustodyError("AEN ledger is not valid at write time")
        if observation.get("root_id") != "G0":
            raise CustodyError("currentness proof is not for legal root G0")
        if observation.get("current_at_audit_time") is not True:
            raise CustodyError("G0 is not current at write time")
        endpoint = observation.get("endpoint_subject")
        if not isinstance(endpoint, str) or not endpoint.endswith("/G0"):
            raise CustodyError("G0 endpoint subject is absent or invalid")
        if observation.get("epoch_id") != lease.get("aen_epoch"):
            raise CustodyError("writer lease epoch does not match current G0 epoch")
        if str(observation.get("fence")) != str(lease.get("aen_fence")):
            raise CustodyError("writer lease fence does not match current G0 fence")

        observed_at = _parse_utc(observation.get("observed_at_utc"), "G0 observed_at_utc")
        age = (current_time - observed_at).total_seconds()
        if age < -5 or age > self.max_observation_age_seconds:
            raise CustodyError("G0 currentness proof is stale at write time")

        return {
            "decision": "ALLOW",
            "writer": "MINI/G0",
            "run_id": intent.run_id,
            "surface": "DELTA_LAKE",
            "operation": intent.operation,
            "table": intent.table,
            "effect_id": intent.effect_id,
            "lease_path": str(self.lease_path),
            "lease_sha256": observed_digest,
            "aen_epoch": lease["aen_epoch"],
            "aen_fence": str(lease["aen_fence"]),
            "g0_endpoint_subject": endpoint,
            "ledger_head_seq": observation.get("ledger_head_seq"),
            "observed_at_utc": observation["observed_at_utc"],
        }
