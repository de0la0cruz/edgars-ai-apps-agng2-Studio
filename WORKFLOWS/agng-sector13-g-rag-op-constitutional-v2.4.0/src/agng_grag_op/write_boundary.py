"""Run-scoped custody and write-fence enforcement for durable B3 effects.

This module does not grant custody.  It converts exact, current, externally
supplied custody evidence into a short-lived in-process capability only after
the complete write set has passed fail-closed preflight.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable, Mapping

from .receipts import write_atomic_json_create_once


class WriteBoundaryError(RuntimeError):
    pass


class CustodyRejected(WriteBoundaryError):
    pass


class DestinationConflict(WriteBoundaryError):
    pass


EFFECT_SUPPORT_SEAT = {
    "STAGE_DELTA": "MINI/C1",
    "BUILD_VECTOR_CACHE": "MINI/G1",
    "ADMIT_GRAPH": "MINI/G0",
    "EXPORT_GRAPH": "MINI/G0",
    "REGISTER_CANDIDATE": "MINI/G0",
    "MIGRATE_GRAPH": "MINI/G0",
}
CURRENTNESS_MAX_AGE_SECONDS = 60

_CAPABILITY_SEAL = object()


def _sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def canonical_bytes(value: object) -> bytes:
    return (
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        + "\n"
    ).encode("utf-8")


def _load_exact_json(path: Path, expected_sha256: str, label: str) -> dict:
    if not path.is_absolute() or not path.is_file():
        raise CustodyRejected(f"{label} must be an existing absolute file")
    payload = path.read_bytes()
    observed = _sha256_bytes(payload)
    if observed != expected_sha256:
        raise CustodyRejected(
            f"{label} digest drift: expected={expected_sha256} observed={observed}"
        )
    try:
        value = json.loads(payload)
    except Exception as error:
        raise CustodyRejected(f"{label} is not JSON: {error}") from error
    if not isinstance(value, dict):
        raise CustodyRejected(f"{label} must contain a JSON object")
    return value


def _parse_utc(value: str, label: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception as error:
        raise CustodyRejected(f"{label} is not an ISO-8601 timestamp") from error
    if parsed.tzinfo is None:
        raise CustodyRejected(f"{label} must carry a timezone")
    return parsed.astimezone(timezone.utc)


@dataclass(frozen=True)
class WriteIntent:
    effect: str
    support_seat: str
    target_id: str
    input_sha256: str
    snapshot_sha256: str

    def __post_init__(self) -> None:
        if self.effect not in EFFECT_SUPPORT_SEAT:
            raise WriteBoundaryError(f"unknown durable effect: {self.effect}")
        if self.support_seat != EFFECT_SUPPORT_SEAT[self.effect]:
            raise WriteBoundaryError(
                f"{self.effect} support seat must be {EFFECT_SUPPORT_SEAT[self.effect]}"
            )
        if self.support_seat == "MINI/G4":
            raise WriteBoundaryError("MINI/G4 is not a B3 support seat")
        if not self.target_id:
            raise WriteBoundaryError("target_id is required")
        for label, value in (
            ("input_sha256", self.input_sha256),
            ("snapshot_sha256", self.snapshot_sha256),
        ):
            if len(value) != 64 or any(ch not in "0123456789abcdef" for ch in value):
                raise WriteBoundaryError(f"{label} must be lowercase SHA-256")

    @property
    def effect_id(self) -> str:
        return _sha256_bytes(
            canonical_bytes(
                {
                    "effect": self.effect,
                    "input_sha256": self.input_sha256,
                    "snapshot_sha256": self.snapshot_sha256,
                    "support_seat": self.support_seat,
                    "target_id": self.target_id,
                }
            )
        )


@dataclass(frozen=True)
class StoreWriteAuthorization:
    run_id: str
    writer: str
    aen_epoch: str
    aen_fence: str
    effect: str
    support_seat: str
    target_id: str
    input_sha256: str
    snapshot_sha256: str
    effect_id: str
    write_set_sha256: str
    lease_sha256: str
    custody_sha256: str
    owner_authorization_sha256: str
    consumption_receipt: str
    _seal: object


def assert_store_write_authorization(
    authorization: StoreWriteAuthorization,
    *,
    effect: str,
    target_id: str,
    input_sha256: str,
    snapshot_sha256: str,
) -> None:
    if not isinstance(authorization, StoreWriteAuthorization):
        raise CustodyRejected("module-issued StoreWriteAuthorization is required")
    if authorization._seal is not _CAPABILITY_SEAL:
        raise CustodyRejected("forged StoreWriteAuthorization")
    observed = (effect, target_id, input_sha256, snapshot_sha256)
    expected = (
        authorization.effect,
        authorization.target_id,
        authorization.input_sha256,
        authorization.snapshot_sha256,
    )
    if observed != expected:
        raise CustodyRejected("write does not match the admitted effect capability")


class StoreWriteBoundary:
    """Validates one immutable write set and issues per-effect capabilities."""

    def __init__(
        self,
        *,
        run_id: str,
        playable_bind_sha256: str,
        lease_path: Path,
        lease_sha256: str,
        custody_path: Path,
        custody_sha256: str,
        owner_authorization_path: Path,
        owner_authorization_sha256: str,
        currentness_probe: Callable[[], Mapping[str, object]],
        consumption_root: Path,
        expected_writer: str = "MINI/G0",
    ) -> None:
        if not run_id:
            raise WriteBoundaryError("run_id is required")
        self.run_id = run_id
        self.playable_bind_sha256 = playable_bind_sha256
        self.lease_path = lease_path
        self.lease_sha256 = lease_sha256
        self.custody_path = custody_path
        self.custody_sha256 = custody_sha256
        self.owner_authorization_path = owner_authorization_path
        self.owner_authorization_sha256 = owner_authorization_sha256
        self.currentness_probe = currentness_probe
        self.consumption_root = consumption_root
        self.expected_writer = expected_writer
        if not consumption_root.is_absolute():
            raise WriteBoundaryError("consumption_root must be absolute")

    def _validate_evidence(
        self, intents: tuple[WriteIntent, ...], now: datetime
    ) -> tuple[dict, dict, dict, dict]:
        lease = _load_exact_json(self.lease_path, self.lease_sha256, "writer lease")
        custody = _load_exact_json(self.custody_path, self.custody_sha256, "custody bind")
        owner = _load_exact_json(
            self.owner_authorization_path,
            self.owner_authorization_sha256,
            "Owner B3 authorization",
        )
        currentness = dict(self.currentness_probe())

        if currentness.get("root") != "G0" or currentness.get("current_at_audit_time") is not True:
            raise CustodyRejected("fresh G0 currentness proof is absent or false")
        proof_sha = currentness.get("proof_sha256")
        if (
            not isinstance(proof_sha, str)
            or len(proof_sha) != 64
            or any(ch not in "0123456789abcdef" for ch in proof_sha)
        ):
            raise CustodyRejected("fresh G0 currentness proof digest is absent")
        observed_at = _parse_utc(
            str(currentness.get("observed_at_utc", "")), "G0 currentness observation"
        )
        age_seconds = (now - observed_at).total_seconds()
        if age_seconds < -5 or age_seconds > CURRENTNESS_MAX_AGE_SECONDS:
            raise CustodyRejected("G0 currentness proof is outside the freshness window")

        if owner.get("run_id") != self.run_id:
            raise CustodyRejected("Owner B3 authorization run mismatch")
        if owner.get("playableBindSha") != self.playable_bind_sha256:
            raise CustodyRejected("Owner B3 authorization playable-case mismatch")
        owner_effects = owner.get("effects", {})
        if (
            owner_effects.get("b3StoreWriteBoundary") is not True
            or owner_effects.get("consumeG0CustodyOnRun") is not True
        ):
            raise CustodyRejected("Owner B3 consume-on-write authorization is absent")

        if lease.get("writer") != self.expected_writer or lease.get("issuedBy") != self.expected_writer:
            raise CustodyRejected("writer lease is not issued by and to MINI/G0")
        if not lease.get("aen_epoch") or not lease.get("aen_fence"):
            raise CustodyRejected("writer lease epoch/fence is absent")
        if lease.get("run_id") != self.run_id or lease.get("boundToThisRun") is not True:
            raise CustodyRejected("writer lease is not bound to this run")
        if lease.get("live") is not True:
            raise CustodyRejected("writer lease is not live")
        if lease.get("revoked") is True or "REVOKED" in str(lease.get("status", "")):
            raise CustodyRejected("writer lease is revoked")
        if lease.get("consumed") is not False:
            raise CustodyRejected("writer lease is already consumed")
        if _parse_utc(str(lease.get("expiresAtUtc", "")), "lease expiry") <= now:
            raise CustodyRejected("writer lease is expired")
        if lease.get("cites", {}).get("playableBindSha256") != self.playable_bind_sha256:
            raise CustodyRejected("writer lease playable-case binding mismatch")

        if (
            custody.get("issuedBy") != self.expected_writer
            or custody.get("attestorSeat") != "G0"
            or custody.get("status") != "BOUND"
            or custody.get("run_id") != self.run_id
        ):
            raise CustodyRejected("custody receipt is not BOUND to this run")
        if custody.get("leaseConsumed") is not False or custody.get("durableWrite") is not False:
            raise CustodyRejected("custody receipt is not the unconsumed predecessor")
        if custody.get("playableBind", {}).get("sha256") != self.playable_bind_sha256:
            raise CustodyRejected("custody playable-case binding mismatch")
        lease_bind = custody.get("writerLeaseBound", {})
        if lease_bind.get("sha256") != self.lease_sha256:
            raise CustodyRejected("custody receipt binds a different writer lease")
        if Path(str(lease_bind.get("path", ""))).name != self.lease_path.name:
            raise CustodyRejected("custody receipt writer-lease path mismatch")

        return lease, custody, owner, currentness

    def authorize_batch(
        self,
        intents: Iterable[WriteIntent],
        *,
        destination_probes: Mapping[str, Callable[[], str | None]],
        now: datetime | None = None,
    ) -> dict[str, StoreWriteAuthorization]:
        frozen = tuple(intents)
        if not frozen:
            raise WriteBoundaryError("write set must contain at least one effect")
        if len({intent.effect_id for intent in frozen}) != len(frozen):
            raise WriteBoundaryError("duplicate effect identity in write set")
        if len({intent.snapshot_sha256 for intent in frozen}) != 1:
            raise WriteBoundaryError("all B3 effects must bind one immutable snapshot")
        if set(destination_probes) != {intent.target_id for intent in frozen}:
            raise WriteBoundaryError("destination preflight does not cover the exact write set")

        instant = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
        lease, _, _, currentness = self._validate_evidence(frozen, instant)

        conflicts = []
        absent = []
        for intent in frozen:
            observed = destination_probes[intent.target_id]()
            if observed is None:
                absent.append(intent)
            elif observed != intent.input_sha256:
                conflicts.append(
                    {
                        "target_id": intent.target_id,
                        "existing_sha256": observed,
                        "incoming_sha256": intent.input_sha256,
                    }
                )
        if conflicts:
            quarantine = {
                "schema": "agng.sector13.b3-write-conflict-quarantine.v1",
                "documentClass": "S13_B3_WRITE_CONFLICT_QUARANTINE",
                "run_id": self.run_id,
                "status": "CONFLICT_QUARANTINED",
                "conflicts": conflicts,
                "durableStoreWrites": 0,
                "leaseConsumed": False,
                "green": False,
                "live": False,
            }
            conflict_sha = _sha256_bytes(canonical_bytes(quarantine))
            conflict_path = self.consumption_root / "conflicts" / f"{conflict_sha}.json"
            write_atomic_json_create_once(conflict_path, quarantine)
            raise DestinationConflict(f"same identity has different bytes: {conflict_path}")

        if not absent:
            return {}

        if lease.get("mayBeConsumedNow") is not True:
            raise CustodyRejected("writer lease is BOUND_NOT_CONSUMABLE")
        allowed = lease.get("allowed_effects")
        if not isinstance(allowed, list):
            raise CustodyRejected("writer lease has no explicit allowed_effects")
        denied = sorted({intent.effect for intent in absent} - set(allowed))
        if denied:
            raise CustodyRejected(f"writer lease scope excludes effects: {denied}")
        write_set = {
            "run_id": self.run_id,
            "writer": self.expected_writer,
            "aen_epoch": lease.get("aen_epoch"),
            "aen_fence": lease.get("aen_fence"),
            "lease_sha256": self.lease_sha256,
            "custody_sha256": self.custody_sha256,
            "owner_authorization_sha256": self.owner_authorization_sha256,
            "effects": [
                {
                    "effect": intent.effect,
                    "effect_id": intent.effect_id,
                    "support_seat": intent.support_seat,
                    "target_id": intent.target_id,
                    "input_sha256": intent.input_sha256,
                    "snapshot_sha256": intent.snapshot_sha256,
                }
                for intent in sorted(absent, key=lambda item: item.effect_id)
            ],
        }
        write_set_sha256 = _sha256_bytes(canonical_bytes(write_set))
        consumption = {
            "schema": "agng.sector13.b3-writer-lease-consumption.v1",
            "documentClass": "S13_B3_WRITER_LEASE_CONSUMPTION",
            "issuedAtUtc": instant.isoformat().replace("+00:00", "Z"),
            "createOnce": True,
            "run_id": self.run_id,
            "status": "CONSUMED_ON_ADMITTED_DURABLE_WRITE_SET",
            "transition": "BOUND_NOT_CONSUMED_TO_CONSUMED_ON_WRITE",
            "write_set_sha256": write_set_sha256,
            "write_set": write_set,
            "currentness": currentness,
            "crossStoreExactlyOnceClaimed": False,
            "path1Hold": True,
            "green": False,
            "live": False,
        }
        consumption_path = self.consumption_root / f"{write_set_sha256}.consumption.json"
        write_atomic_json_create_once(consumption_path, consumption)

        return {
            intent.effect_id: StoreWriteAuthorization(
                run_id=self.run_id,
                writer=self.expected_writer,
                aen_epoch=str(lease.get("aen_epoch")),
                aen_fence=str(lease.get("aen_fence")),
                effect=intent.effect,
                support_seat=intent.support_seat,
                target_id=intent.target_id,
                input_sha256=intent.input_sha256,
                snapshot_sha256=intent.snapshot_sha256,
                effect_id=intent.effect_id,
                write_set_sha256=write_set_sha256,
                lease_sha256=self.lease_sha256,
                custody_sha256=self.custody_sha256,
                owner_authorization_sha256=self.owner_authorization_sha256,
                consumption_receipt=str(consumption_path),
                _seal=_CAPABILITY_SEAL,
            )
            for intent in absent
        }
