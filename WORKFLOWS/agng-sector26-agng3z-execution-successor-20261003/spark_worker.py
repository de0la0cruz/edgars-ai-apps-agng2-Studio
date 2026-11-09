"""Pinned Apache Spark worker: rank-preserving joins of actual four-lens rows.

No corpus, model, network, arbitrary code or SQL comes from the input. Co-retrieval
is explicitly not semantic agreement. Parent persists stdout before postchecks.
"""
import json
import sys

def main():
    raw = sys.stdin.buffer.read(2*1024*1024+1)
    if len(raw) > 2*1024*1024:
        raise ValueError('input bound')
    p = json.loads(raw)
    if set(p) != {'run_id', 'rows', 'local_dir'} or p['run_id'] != 'agng3z-gothic-20261001T170600Z':
        raise ValueError('input shape')
    import pyspark
    if pyspark.__version__ != '3.5.7':
        raise ValueError('Spark version')
    from pyspark.sql import SparkSession, functions as F, types as T
    schema = T.StructType([T.StructField(k, t, False) for k, t in
        [('span_id', T.StringType()), ('lens', T.StringType()), ('rank', T.IntegerType()), ('evidence_class', T.StringType())]])
    session = (SparkSession.builder.master('local[2]').appName('AGNG3z-rank-preserving-catalysis')
        .config('spark.ui.enabled', 'false').config('spark.driver.bindAddress', '127.0.0.1')
        .config('spark.driver.host', '127.0.0.1').config('spark.sql.shuffle.partitions', '2')
        .config('spark.local.dir', p['local_dir']).config('spark.eventLog.enabled', 'false').getOrCreate())
    try:
        if session.version != '3.5.7':
            raise ValueError('runtime Spark version')
        rows = session.createDataFrame(p['rows'], schema=schema)
        grouped = rows.groupBy('span_id').agg(F.sort_array(F.collect_list(F.struct('lens', 'rank', 'evidence_class'))).alias('contributions')).orderBy('span_id')
        result = {'run_id': p['run_id'], 'terminal': 'RESULT_RASE_SPARK', 'engine': 'APACHE_SPARK',
            'engine_version': session.version, 'evidence_class': 'CO_RETRIEVAL_NOT_SEMANTIC_AGREEMENT',
            'rank_semantics': 'PER_LENS_RANK_RETAINED_NO_CROSS_LENS_RANK_COLLAPSE',
            'rows': [json.loads(x) for x in grouped.toJSON().collect()]}
    finally:
        session.stop()
    sys.stdout.write(json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(',', ':')))

if __name__ == '__main__':
    main()
