"""Bounded local Apache Spark constitutional catalysis."""

from __future__ import annotations

from dataclasses import dataclass


class CatalysisError(RuntimeError):
    pass


@dataclass(frozen=True)
class SparkBudget:
    master: str = "local[2]"
    driver_memory: str = "2g"
    shuffle_partitions: int = 8

    def validate(self) -> None:
        if not self.master.startswith("local["):
            raise CatalysisError("Sector 13 Spark must use bounded local mode")
        if self.shuffle_partitions < 1 or self.shuffle_partitions > 128:
            raise CatalysisError("unsafe Spark shuffle partition count")


def make_spark_session(budget: SparkBudget):
    budget.validate()
    from delta import configure_spark_with_delta_pip
    from pyspark.sql import SparkSession

    builder = (
        SparkSession.builder.appName("AGNG-Sector13-Constitutional-Catalysis")
        .master(budget.master)
        .config("spark.driver.memory", budget.driver_memory)
        .config("spark.sql.shuffle.partitions", str(budget.shuffle_partitions))
        .config("spark.sql.extensions", "io.delta.sql.DeltaSparkSessionExtension")
        .config(
            "spark.sql.catalog.spark_catalog",
            "org.apache.spark.sql.delta.catalog.DeltaCatalog",
        )
    )
    return configure_spark_with_delta_pip(builder).getOrCreate()


def compute_remainder(spark, nodes: list[dict], covered_ids: set[str]) -> list[dict]:
    from pyspark.sql import functions as F

    frame = spark.createDataFrame(nodes)
    covered = spark.createDataFrame([(value,) for value in sorted(covered_ids)], ["id"])
    remainder = (
        frame.join(covered, on="id", how="left_anti")
        .withColumn("metric_family", F.lit("BOUNDED_UNTRAVERSED_FRONTIER"))
        .withColumn("evidence_class", F.lit("APACHE_SPARK_DERIVATION"))
    )
    return [row.asDict(recursive=True) for row in remainder.collect()]


def weighted_resonance(spark, edges: list[dict]) -> list[dict]:
    from pyspark.sql import functions as F

    frame = spark.createDataFrame(edges)
    return [
        row.asDict(recursive=True)
        for row in (
            frame.filter(F.col("edge_kind") == "SEMANTIC_NEIGHBOR")
            .groupBy("target_node_id")
            .agg(
                F.avg("score").alias("mean_resonance"),
                F.count("*").alias("support_count"),
            )
            .collect()
        )
    ]
