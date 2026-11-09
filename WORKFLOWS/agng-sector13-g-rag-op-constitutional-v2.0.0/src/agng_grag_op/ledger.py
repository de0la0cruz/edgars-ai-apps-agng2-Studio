"""Delta Lake constitutional temporal processing ledger."""

from __future__ import annotations

from pathlib import Path


class LedgerError(RuntimeError):
    pass


class DeltaLedger:
    def __init__(self, spark, root: Path):
        if not root.is_absolute():
            raise LedgerError("Delta root must be absolute")
        self.spark = spark
        self.root = root

    def _path(self, table: str) -> str:
        if "/" in table or table.startswith("."):
            raise LedgerError("invalid Delta table name")
        return str(self.root / table)

    def append(self, table: str, rows: list[dict], partition_by: list[str] | None = None) -> dict:
        if not rows:
            raise LedgerError("refusing an empty ledger append")
        writer = self.spark.createDataFrame(rows).write.format("delta").mode("append")
        if partition_by:
            writer = writer.partitionBy(*partition_by)
        writer.save(self._path(table))
        return self.latest_version(table)

    def latest_version(self, table: str) -> dict:
        from delta.tables import DeltaTable

        delta = DeltaTable.forPath(self.spark, self._path(table))
        row = delta.history(1).collect()[0].asDict(recursive=True)
        return {
            "table": table,
            "version": int(row["version"]),
            "timestamp": str(row["timestamp"]),
            "operation": row["operation"],
        }

    def read_version(self, table: str, version: int):
        return (
            self.spark.read.format("delta")
            .option("versionAsOf", version)
            .load(self._path(table))
        )
