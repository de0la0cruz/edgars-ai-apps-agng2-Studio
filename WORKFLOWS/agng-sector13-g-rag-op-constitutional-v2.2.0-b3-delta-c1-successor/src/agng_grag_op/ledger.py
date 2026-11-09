"""Custody-gated, effect-reconciled Delta append boundary."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Callable

from .custody import DeltaWriteIntent, G0DeltaCustodyGate


class LedgerError(RuntimeError):
    pass


class LedgerConflict(LedgerError):
    pass


class LedgerReconciliationError(LedgerError):
    pass


def _canonical_bytes(value: object) -> bytes:
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")


def _digest(value: object) -> str:
    return hashlib.sha256(_canonical_bytes(value)).hexdigest()


def make_write_intent(
    *,
    run_id: str,
    table: str,
    effect_id: str,
    rows: list[dict],
    partition_by: list[str] | None = None,
) -> DeltaWriteIntent:
    return DeltaWriteIntent(
        run_id=run_id,
        table=table,
        effect_id=effect_id,
        input_digest=_digest(
            {
                "run_id": run_id,
                "table": table,
                "operation": "APPEND",
                "partition_by": partition_by or [],
                "rows": rows,
            }
        ),
    )


class DeltaLedger:
    """The only append entrypoint for a successor runtime.

    ``effect_lock`` must return a context manager whose entered value is a
    proof dict for the same effect/run/epoch/fence. ``history_provider`` exists
    for deterministic tests; production defaults to Delta history.
    """

    def __init__(
        self,
        spark,
        root: Path,
        *,
        custody_gate: G0DeltaCustodyGate,
        effect_lock: Callable[[DeltaWriteIntent], object],
        history_provider: Callable[[str], list[dict]] | None = None,
    ) -> None:
        if not root.is_absolute():
            raise LedgerError("Delta root must be absolute")
        if custody_gate is None or effect_lock is None:
            raise LedgerError("custody gate and effect lock are mandatory")
        self.spark = spark
        self.root = root
        self.custody_gate = custody_gate
        self.effect_lock = effect_lock
        self.history_provider = history_provider

    def _path(self, table: str) -> str:
        if not table or "/" in table or table.startswith("."):
            raise LedgerError("invalid Delta table name")
        return str(self.root / table)

    def _history(self, table: str) -> list[dict]:
        if self.history_provider is not None:
            return self.history_provider(table)
        from delta.tables import DeltaTable

        rows = DeltaTable.forPath(self.spark, self._path(table)).history().collect()
        return [row.asDict(recursive=True) for row in rows]

    def _effect_commit(self, table: str, effect_id: str) -> dict | None:
        matches = []
        for row in self._history(table):
            metadata = row.get("userMetadata")
            if isinstance(metadata, str):
                try:
                    metadata = json.loads(metadata)
                except json.JSONDecodeError:
                    continue
            if isinstance(metadata, dict) and metadata.get("effect_id") == effect_id:
                matches.append((row, metadata))
        if len(matches) > 1:
            raise LedgerConflict("multiple Delta commits carry the same effect_id")
        if not matches:
            return None
        row, metadata = matches[0]
        return {
            "table": table,
            "version": int(row["version"]),
            "timestamp": str(row["timestamp"]),
            "operation": row["operation"],
            "effect": metadata,
        }

    @staticmethod
    def _assert_lock(lock_proof: object, intent: DeltaWriteIntent, custody: dict) -> None:
        if not isinstance(lock_proof, dict) or lock_proof.get("acquired") is not True:
            raise LedgerError("exclusive effect lock was not acquired")
        expected = {
            "surface": "DELTA_LAKE",
            "run_id": intent.run_id,
            "effect_id": intent.effect_id,
            "aen_epoch": custody["aen_epoch"],
            "aen_fence": custody["aen_fence"],
        }
        for key, value in expected.items():
            if str(lock_proof.get(key)) != str(value):
                raise LedgerError(f"effect lock {key} does not match custody")

    def append(
        self,
        table: str,
        rows: list[dict],
        *,
        intent: DeltaWriteIntent,
        partition_by: list[str] | None = None,
    ) -> dict:
        if not rows:
            raise LedgerError("refusing an empty ledger append")
        expected = make_write_intent(
            run_id=intent.run_id,
            table=table,
            effect_id=intent.effect_id,
            rows=rows,
            partition_by=partition_by,
        )
        if intent.table != table or intent.operation != "APPEND":
            raise LedgerError("write intent does not match requested Delta operation")
        if intent.input_digest != expected.input_digest:
            raise LedgerConflict("write intent input digest does not match exact rows")

        with self.effect_lock(intent) as lock_proof:
            existing = self._effect_commit(table, intent.effect_id)
            if existing is not None:
                if existing["effect"].get("input_digest") != intent.input_digest:
                    raise LedgerConflict("same effect_id is already committed with different bytes")
                return {
                    **existing,
                    "replayed": True,
                    "durable_write_performed": False,
                }

            # This is deliberately adjacent to the storage call: every actual
            # append obtains a fresh currentness observation and rereads the
            # exact lease bytes.
            custody = self.custody_gate.authorize(intent)
            self._assert_lock(lock_proof, intent, custody)
            metadata = {
                "schema": "agng.sector13.delta-effect.v1",
                "run_id": intent.run_id,
                "table": table,
                "operation": "APPEND",
                "effect_id": intent.effect_id,
                "input_digest": intent.input_digest,
                "lease_sha256": custody["lease_sha256"],
                "aen_epoch": custody["aen_epoch"],
                "aen_fence": custody["aen_fence"],
            }
            writer = (
                self.spark.createDataFrame(rows)
                .write.format("delta")
                .mode("append")
                .option("userMetadata", _canonical_bytes(metadata).decode("utf-8"))
            )
            if partition_by:
                writer = writer.partitionBy(*partition_by)
            writer.save(self._path(table))

            committed = self._effect_commit(table, intent.effect_id)
            if committed is None:
                raise LedgerReconciliationError(
                    "Delta write returned but its exact effect commit is unresolved; reconcile before retry"
                )
            if committed["effect"].get("input_digest") != intent.input_digest:
                raise LedgerConflict("resolved Delta effect bytes differ from the write intent")
            return {
                **committed,
                "replayed": False,
                "durable_write_performed": True,
                "custody": custody,
                "lock": lock_proof,
            }

    def read_version(self, table: str, version: int):
        return (
            self.spark.read.format("delta")
            .option("versionAsOf", version)
            .load(self._path(table))
        )

