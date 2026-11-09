"""Five measured local lenses; no legacy admission, canonicality or truth claims.

The parent executes this module in an isolated worker process and observes its
whole process group gone before MLX generation. Source bytes are never modified.
All corpus-bearing artifacts stay in the private run directory; console reports
contain only artifact references and counts.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

LENSES = ("REGISTRY", "EXCHANGE", "ASTSP", "SSE", "RASE_SPARK")
EMBEDDING_SHA = "85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1"
JAR_SHA = {
    "neo4j-connector-apache-spark_2.12-5.4.3_for_spark_3.jar": "d264237fee29f0324d46471b54b2c6517e33270ea8d95e26f149313a1a1f185a",
    "delta-spark_2.12-3.3.3.jar": "4912bf902a1c453aba3bd838ff212dedd357155212f9bb37a6b47d97f2827ebc",
    "delta-storage-3.3.3.jar": "45ad193053fd30cebe6d9ab1889873cde39b223a0f210e00ebee8b6642476901",
}


class EngineError(RuntimeError):
    """The code is safe to log; never wrap a provider/driver exception message."""


def require(value, code):
    if not value:
        raise EngineError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                      allow_nan=False).encode("utf-8")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_ref(path):
    path = Path(path)
    h = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            h.update(block)
    return {"path": str(path), "sha256": h.hexdigest(), "bytes": path.stat().st_size}


def write_json(path, value):
    path = Path(path)
    raw = canonical(value) + b"\n"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    return file_ref(path)


def physical(path):
    path = Path(path).absolute()
    require(path.resolve(strict=True) == path, "SYMLINK_OR_NONPHYSICAL_PATH")
    return path


def bounded_source(path, expected_bytes, expected_sha, limit):
    path = physical(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_size == expected_bytes
                and 0 < before.st_size <= limit, "SOURCE_SIZE_BOUND")
        with os.fdopen(fd, "rb", closefd=False) as handle:
            raw = handle.read(limit + 1)
        after = os.fstat(fd)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(identity(before) == identity(after) == identity(path.stat()), "SOURCE_CHANGED_DURING_READ")
        require(sha(raw) == expected_sha, "SOURCE_REVISION_MISMATCH")
        raw.decode("utf-8", errors="strict")
        return raw
    finally:
        os.close(fd)


def validate_selection(selection, config):
    """Return verified original bytes; every selected span must match exactly."""
    root = physical(config.get("source_root", Path(config["root"]) / "CERG-R(ASe)LDLOMLAN SOURCE"))
    require(re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", selection["run_id"]), "RUN_ID_INVALID")
    require(re.fullmatch(r"[a-f0-9]{64}", selection["snapshot_sha256"]), "SNAPSHOT_ID_INVALID")
    sources, spans = selection["sources"], selection["spans"]
    require(1 <= len(sources) <= 4 and 1 <= len(spans) <= 48, "SELECTION_COUNT_BOUND")
    require(sum(len(s["text"]) for s in spans) <= 50000, "SELECTED_CHARACTER_BOUND")
    by_path = {}
    for source in sources:
        path = physical(source["source_path"])
        require(root in path.parents, "SOURCE_OUTSIDE_CONFIGURED_ROOT")
        require(path.relative_to(root).as_posix() == source["relative_path"], "SOURCE_RELATIVE_PATH_MISMATCH")
        require(str(path) not in by_path, "DUPLICATE_SOURCE")
        raw = bounded_source(path, source["bytes"], source["sha256"], 2 * 1024 * 1024)
        by_path[str(path)] = (source, raw)
    ids = set()
    for span in spans:
        span_id = span["span_id"]
        require(isinstance(span_id, str) and re.fullmatch(r"[A-Za-z0-9._:-]{1,160}", span_id)
                and span_id not in ids, "SPAN_ID_INVALID_OR_DUPLICATE")
        ids.add(span_id)
        require(span["source_path"] in by_path, "SPAN_SOURCE_NOT_SELECTED")
        source, raw = by_path[span["source_path"]]
        require((span["source_sha256"], span["source_relative_path"]) ==
                (source["sha256"], source["relative_path"]), "SPAN_SOURCE_IDENTITY")
        start, end = span["start_byte"], span["end_byte"]
        require(type(start) is int and type(end) is int and 0 <= start < end <= len(raw), "SPAN_BYTE_RANGE")
        require(raw[start:end].decode("utf-8", errors="strict") == span["text"], "SPAN_BYTES_CHANGED")
        require(span["line_start"] == raw[:start].count(b"\n") + 1, "SPAN_LINE_START")
        # Both an inclusive last-byte locus and an explicit end-boundary locus
        # cover the exact byte selection. Neither changes the source bytes.
        require(span["line_end"] in {raw[:end - 1].count(b"\n") + 1,
                                      raw[:end].count(b"\n") + 1}, "SPAN_LINE_END")
    require(all(any(s["source_path"] == p for s in spans) for p in by_path), "UNUSED_SELECTED_SOURCE")
    registry = selection["registry"]
    registry_path = physical(registry["path"])
    expected_path = physical(Path(config["root"]) / "knowledge/regex/library/AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY.v2.json")
    require(registry_path == expected_path and file_ref(registry_path)["sha256"] == registry["sha256"], "REGISTRY_PIN_DRIFT")
    return by_path


_JS_BRIDGE = r'''
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
try {
 const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const {registry,exchange,astsp,liveRegistry,exchangeProjection}=await import(pathToFileURL(path.join(input.root,'WORKFLOWS/agng-sector26-agng3z-producer-input-successor-20261004/producers.mjs')).href);
 const r=liveRegistry(),projection=exchangeProjection(r),results={REGISTRY:[],EXCHANGE:[],ASTSP:[]};
 if(r.identity.loaded_sha256!==input.selection.registry.sha256)throw Error('REGISTRY_PIN');
 for(const source of input.selection.sources){
  const raw=fs.readFileSync(source.source_path),digest=crypto.createHash('sha256').update(raw).digest('hex');
  if(digest!==source.sha256||raw.length!==source.bytes)throw Error('SOURCE_DRIFT');
  const spans=input.selection.spans.filter(x=>x.source_path===source.source_path);
  for(const span of spans){
   // Coordinate padding is bounded by the compact selected-text projection. It
   // preserves offsets without presenting another block as adjacent source text.
   const prefix=Buffer.from(raw.subarray(0,span.start_byte));
   for(let i=0;i<prefix.length;i++)if(prefix[i]!==10)prefix[i]=32;
   const isolated=Buffer.concat([prefix,raw.subarray(span.start_byte,span.end_byte)]);
   const text=new TextDecoder('utf-8',{fatal:true}).decode(isolated);
   const blockDigest=crypto.createHash('sha256').update(isolated).digest('hex');
   const s={raw:isolated,text,document:{run_id:input.selection.run_id,source:{sha256:blockDigest},witness:{witness_id:blockDigest,revision_id:blockDigest,source_snapshot_sha256:input.selection.snapshot_sha256},passages:[{span:{span_id:span.span_id,start_byte:span.start_byte,end_byte:span.end_byte}}]}};
   results.REGISTRY.push(registry(s,r)); results.EXCHANGE.push(exchange(s,projection)); results.ASTSP.push(astsp(s));
  }
 }
 fs.writeFileSync(input.output,JSON.stringify({registry:r.identity,results}),{flag:'wx',mode:0o600});
 process.stdout.write(JSON.stringify({ok:true}));
}catch(e){process.stderr.write(JSON.stringify({code:'CPU_PRODUCER_FAILED',type:e?.name??'Error'}));process.exitCode=2;}
'''


def cpu_lenses(stage, selection, config):
    bridge = stage / "cpu-producer.mjs"
    bridge.write_text(_JS_BRIDGE)
    os.chmod(bridge, 0o600)
    output = stage / "cpu-producer-output.json"
    request = stage / "cpu-producer-input.json"
    write_json(request, {"root": config["root"], "selection": selection, "output": str(output)})
    node = config.get("node") or shutil.which("node")
    require(node, "NODE_NOT_INSTALLED")
    proc = subprocess.run([node, "--import", "tsx", str(bridge), str(request)], cwd=config["root"],
                          capture_output=True, timeout=180, env={**os.environ, "NO_COLOR": "1"})
    require(proc.returncode == 0, "CPU_PRODUCER_FAILED")
    data = json.loads(output.read_text())
    results = {}
    for lens in ("REGISTRY", "EXCHANGE", "ASTSP"):
        documents = data["results"][lens]
        items = [item for document in documents for item in document["items"]]
        require(len(items) <= 20000, "LENS_RESULT_BOUND")
        results[lens] = {"lens": lens, "evidence_class": documents[0]["evidence_class"],
                         "items": items, "source_results": documents,
                         "covered_span_ids": [s["span_id"] for s in selection["spans"]],
                         "coverage_semantics": "ALL_SELECTED_SPANS_EXAMINED_ZERO_HITS_IS_A_VALID_RESULT",
                         "rank_policy": "LENS_LOCAL_ONLY_NO_CROSS_LENS_SCORE",
                         "registry": data["registry"], "canonical": False}
    return results


def split_utf8(text, limit=1024):
    require(isinstance(text, str) and bool(text), "EMPTY_EMBEDDING_INPUT")
    chunks, current, size = [], [], 0
    for char in text:
        n = len(char.encode("utf-8"))
        require(n <= limit, "UTF8_CHUNK_BOUND")
        if size + n > limit:
            chunks.append("".join(current)); current, size = [], 0
        current.append(char); size += n
    if current:
        chunks.append("".join(current))
    require("".join(chunks) == text, "LOSSY_EMBEDDING_CHUNKING")
    return chunks


def normalize(vector, dimensions=768):
    require(isinstance(vector, list) and len(vector) == dimensions and
            all(type(x) in (int, float) and math.isfinite(x) for x in vector), "EMBEDDING_VECTOR_INVALID")
    norm = math.sqrt(sum(x * x for x in vector))
    require(norm > 0, "ZERO_EMBEDDING_VECTOR")
    return [x / norm for x in vector]


def pool_vectors(vectors, weights, dimensions=768):
    require(len(vectors) == len(weights) > 0 and all(w > 0 for w in weights), "POOL_INPUT_INVALID")
    rows = [normalize(v, dimensions) for v in vectors]
    total = sum(weights)
    return normalize([sum(row[i] * w for row, w in zip(rows, weights)) / total
                      for i in range(dimensions)], dimensions)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise EngineError("LOOPBACK_REDIRECT_FORBIDDEN")


def loopback_json(endpoint, route, body=None):
    url = urllib.parse.urlsplit(endpoint)
    require(url.scheme == "http" and url.hostname in {"127.0.0.1", "localhost", "::1"}
            and not url.username and not url.password and not url.query and not url.fragment,
            "LOOPBACK_ENDPOINT_REQUIRED")
    require(route in {"/api/tags", "/api/ps", "/api/embed"}, "UNEXPECTED_OLLAMA_ROUTE")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    raw = None if body is None else canonical(body)
    request = urllib.request.Request(endpoint.rstrip("/") + route, data=raw,
                                     headers={"Content-Type": "application/json"})
    try:
        with opener.open(request, timeout=120) as response:
            data = response.read(4 * 1024 * 1024 + 1)
    except (urllib.error.URLError, OSError) as error:
        raise EngineError("OLLAMA_REQUEST_FAILED") from None
    require(len(data) <= 4 * 1024 * 1024, "OLLAMA_RESPONSE_BOUND")
    return json.loads(data)


def semantic_lens(stage, selection, question, config):
    endpoint = config.get("ollama_endpoint", "http://127.0.0.1:11434")
    model = config.get("embedding_model", "embeddinggemma:latest")
    expected = config.get("embedding_sha256", EMBEDDING_SHA)
    require(expected == EMBEDDING_SHA and model == "embeddinggemma:latest", "EMBEDDING_PROFILE_NOT_SUPPORTED")
    tags = loopback_json(endpoint, "/api/tags").get("models", [])
    matches = [x for x in tags if x.get("name", x.get("model")) == model]
    require(len(matches) == 1 and matches[0].get("digest", "").removeprefix("sha256:") == expected, "EMBEDDING_MODEL_DIGEST_DRIFT")
    require(not loopback_json(endpoint, "/api/ps").get("models"), "OTHER_MODEL_ALREADY_RESIDENT")
    texts = [question] + [s["text"] for s in selection["spans"]]
    require(0 < len(question.encode("utf-8")) <= 8192, "QUESTION_SIZE_BOUND")
    groups = [split_utf8(text) for text in texts]
    chunks = [chunk for group in groups for chunk in group]
    require(len(chunks) <= 512, "EMBEDDING_CHUNK_COUNT_BOUND")
    vectors, calls = [], 0
    for offset in range(0, len(chunks), 8):
        batch = chunks[offset:offset + 8]
        answer = loopback_json(endpoint, "/api/embed", {"model": model, "input": batch,
            "truncate": False, "keep_alive": 0, "options": {"num_ctx": 2048}})
        require(len(answer.get("embeddings", [])) == len(batch), "EMBEDDING_RESPONSE_COUNT")
        vectors.extend(normalize(v) for v in answer["embeddings"]); calls += 1
    pooled, cursor = [], 0
    for group in groups:
        pooled.append(pool_vectors(vectors[cursor:cursor + len(group)], [len(x.encode("utf-8")) for x in group]))
        cursor += len(group)
    for _ in range(25):
        if not loopback_json(endpoint, "/api/ps").get("models"):
            break
        time.sleep(0.2)
    else:
        raise EngineError("EMBEDDER_NOT_OBSERVED_UNLOADED")
    query, document_vectors = pooled[0], pooled[1:]
    import lancedb
    import pyarrow as pa
    db = lancedb.connect(str(stage / "lancedb"))
    schema = pa.schema([("span_id", pa.string()), ("source_sha256", pa.string()),
        ("start_byte", pa.int64()), ("end_byte", pa.int64()), ("vector", pa.list_(pa.float32(), 768))])
    records = [{"span_id": span["span_id"], "source_sha256": span["source_sha256"],
                "start_byte": span["start_byte"], "end_byte": span["end_byte"], "vector": vector}
               for span, vector in zip(selection["spans"], document_vectors)]
    table = db.create_table("passages", pa.Table.from_pylist(records, schema=schema))
    retrieved = table.search(query).distance_type("cosine").limit(len(records)).to_list()
    require(len(retrieved) == len(records) and {r["span_id"] for r in retrieved} ==
            {r["span_id"] for r in records}, "LANCEDB_COVERAGE_MISMATCH")
    expected_vectors = {x["span_id"]: x["vector"] for x in records}
    items = []
    for row in retrieved:
        score = 1.0 - float(row["_distance"])
        exact = sum(x * y for x, y in zip(query, expected_vectors[row["span_id"]]))
        require(abs(score - exact) < 1e-4, "LANCEDB_COSINE_MISMATCH")
        items.append({"span_ids": [row["span_id"]], "score": score,
                      "relation_status": "ARGUMENT_RELATION_CANDIDATE"})
    items.sort(key=lambda row: (-row["score"], row["span_ids"][0]))
    for rank, item in enumerate(items, 1):
        item["rank"] = rank
    vector_ref = write_json(stage / "embedding-vectors.json", {"proof_class": "ACTUAL_LOCAL_EMBEDDINGS",
        "model": model, "model_sha256": expected, "dimensions": 768,
        "query_sha256": sha(question.encode()), "query_vector": query, "records": records,
        "chunking": "LOSSLESS_UTF8_MAX_1024_BYTES_NORMALIZE_WEIGHTED_BYTE_MEAN_RENORMALIZE",
        "chunks_per_input": [len(x) for x in groups], "truncate": False})
    result = {"lens": "SSE", "evidence_class": "EMBEDDING_SIMILARITY_ONLY", "items": items,
        "covered_span_ids": [s["span_id"] for s in selection["spans"]], "model": model,
        "model_sha256": expected, "dimensions": 768, "vectors": vector_ref,
        "qualification": "MEASURED_LOCAL_EMBEDDINGS_NOT_A_LEGACY_SEMANTIC_QUALIFICATION",
        "canonical": False}
    components = {"ollama": {"model": model, "model_sha256": expected, "requests": calls,
        "inputs": len(chunks), "dimensions": 768, "keep_alive": 0, "unloaded_observed": True,
        "external_requests": 0}, "lancedb": {"version": importlib.metadata.version("lancedb"),
        "database": str(stage / "lancedb"), "table": "passages", "written_rows": len(records),
        "retrieved_rows": len(retrieved), "distance": "cosine"}}
    return result, document_vectors, components


def neo4j_secret(config):
    path = physical(config.get("neo4j_env_path", Path(config["root"]) / "runtime/studio-services/neo4j.env"))
    require(path.stat().st_mode & 0o077 == 0, "NEO4J_CREDENTIAL_FILE_NOT_PRIVATE")
    values = []
    for line in path.read_text().splitlines():
        if line.startswith("SECTOR13_NEO4J_PASSWORD="):
            fields = shlex.split(line.split("=", 1)[1])
            if len(fields) == 1:
                values.append(fields[0])
    require(len(values) == 1 and bool(values[0]), "NEO4J_CREDENTIAL_UNAVAILABLE")
    return values[0]


def graph_store(stage, selection, results, vectors, config):
    from llama_index.core.schema import TextNode, TransformComponent
    from llama_index.core import PropertyGraphIndex
    from llama_index.core.graph_stores.types import KG_NODES_KEY, KG_RELATIONS_KEY
    from llama_index.graph_stores.neo4j import Neo4jPropertyGraphStore

    class PreserveExplicitNodes(TransformComponent):
        def __call__(self, nodes, **kwargs):
            for node in nodes:
                node.metadata.setdefault(KG_NODES_KEY, [])
                node.metadata.setdefault(KG_RELATIONS_KEY, [])
            return nodes
    uri = config.get("neo4j_uri", "bolt://127.0.0.1:7687")
    require(urllib.parse.urlsplit(uri).hostname in {"127.0.0.1", "localhost", "::1"}, "NEO4J_LOOPBACK_REQUIRED")
    namespace = sha(canonical([config.get("tenant_id", "studio-local"), selection["run_id"]]))[:32]
    store = Neo4jPropertyGraphStore(username="neo4j", password=neo4j_secret(config), url=uri,
        database=config.get("neo4j_database", "neo4j"), refresh_schema=False,
        create_indexes=False, timeout=30)
    nodes = []
    for span, vector in zip(selection["spans"], vectors):
        metadata = {k: span[k] for k in ("span_id", "source_relative_path", "source_sha256",
                    "start_byte", "end_byte", "line_start", "line_end")}
        metadata.update(namespace=namespace, run_id=selection["run_id"],
                        evidence_class="SOURCE_REVISION_SPAN", canonical=False)
        metadata.update(embedding_model_sha256=EMBEDDING_SHA, embedding_dimensions=len(vector),
                        vector_store="RUN_LOCAL_LANCEDB")
        nodes.append(TextNode(id_=namespace + ":" + span["span_id"], text=span["text"], metadata=metadata))
    try:
        # Direct typed-node ingestion has no default LLM path extractor, no
        # implicit embedding model, and no APOC dependency or global schema edit.
        store.upsert_llama_nodes(nodes)
        index = PropertyGraphIndex.from_existing(property_graph_store=store,
            kg_extractors=[PreserveExplicitNodes()], embed_kg_nodes=False,
            use_async=False, show_progress=False)
        # Query through the actual index's bound graph store. No default LLM
        # synonym retriever or implicit remote embedding adapter is constructed.
        readback = index.property_graph_store.get_llama_nodes([node.id_ for node in nodes])
        index_ref = write_json(stage / "llamaindex-property-graph.json", {
            "index_class": type(index).__name__, "index_struct": index.index_struct.to_dict(),
            "namespace": namespace, "node_ids": [node.id_ for node in nodes],
            "retrieved_ids": [node.id_ for node in readback], "implicit_llm": False,
            "implicit_embeddings": False})
        require(len(readback) == len(nodes), "LLAMAINDEX_GRAPH_READBACK_COUNT")
        source_text = {node.id_: node.text for node in nodes}
        require(all(source_text[node.id_] == node.text for node in readback), "LLAMAINDEX_GRAPH_READBACK_TEXT")
        store.structured_query("""MATCH (p:__Node__) WHERE p.namespace=$namespace
          SET p:CergStudioPassage
          WITH collect(p) AS passages
          MERGE (r:CergStudioRun {namespace:$namespace})
          SET r.run_id=$run_id, r.snapshot_sha256=$snapshot, r.status='NON_CANONICAL_PROPOSED'
          WITH r,passages UNWIND passages AS p MERGE (r)-[:HAS_PASSAGE]->(p)
          RETURN count(p) AS passages""", {"namespace": namespace, "run_id": selection["run_id"],
                                         "snapshot": selection["snapshot_sha256"]})
        graph_evidence(store, namespace, results)
        return store, namespace, {"neo4j": {"uri": uri, "database": config.get("neo4j_database", "neo4j"),
            "namespace": namespace, "passages": len(nodes), "status": "NON_CANONICAL_PROPOSED"},
            "llamaindex": {"core_version": importlib.metadata.version("llama-index-core"),
                "adapter_version": importlib.metadata.version("llama-index-graph-stores-neo4j"),
                "operation": "PropertyGraphIndex.from_existing/property_graph_store.get_llama_nodes",
                "index_artifact": index_ref, "extractor": "EXPLICIT_NON_LLM_PRESERVE_NODES",
                "typed_nodes": len(nodes), "roundtrip_verified": True, "llm_extraction": False}}
    except BaseException:
        close_graph_store(store)
        raise


def close_graph_store(store):
    import asyncio
    store.close()
    # Adapter 0.5.2 creates a second asynchronous driver even for sync use.
    asyncio.run(store._async_driver.close())


def graph_evidence(store, namespace, results):
    rows = []
    for lens, result in results.items():
        for index, item in enumerate(result["items"]):
            for span_id in item["span_ids"]:
                rows.append({"id": sha(canonical([namespace, lens, index, span_id])),
                    "span_id": span_id, "lens": lens, "rank": int(item.get("rank", index + 1)),
                    "evidence_class": result["evidence_class"]})
    require(len(rows) <= 50000, "GRAPH_EVIDENCE_BOUND")
    for offset in range(0, len(rows), 1000):
        store.structured_query("""UNWIND $rows AS row
          MATCH (p:CergStudioPassage {namespace:$namespace,span_id:row.span_id})
          MERGE (e:CergStudioEvidence {id:row.id,namespace:$namespace})
          SET e.lens=row.lens,e.rank=row.rank,e.evidence_class=row.evidence_class,e.canonical=false
          MERGE (e)-[:DESCRIBES]->(p) RETURN count(e) AS records""",
          {"rows": rows[offset:offset + 1000], "namespace": namespace})


def coverage_rows(selection, results):
    rows = []
    for lens, result in results.items():
        for index, item in enumerate(result["items"]):
            for span_id in item["span_ids"]:
                rows.append((span_id, lens, int(item.get("rank", index + 1)),
                             float(item["score"]) if "score" in item else None))
    return rows


def complement_ranges(start, end, intervals):
    """Exact byte remainder outside lexical anchor coverage, never semantic gaps."""
    merged = []
    for a, b in sorted((max(start, a), min(end, b)) for a, b in intervals if a < end and b > start):
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    remainder, cursor = [], start
    for a, b in merged:
        if cursor < a:
            remainder.append([cursor, a])
        cursor = max(cursor, b)
    if cursor < end:
        remainder.append([cursor, end])
    return remainder


def rase_capsules(stage, selection, results):
    """Construct ASRR proposals from actual four-lens evidence, not SQL labels.

    This deterministic implementation instantiates the S13 CatalyticCandidate
    anchor/structure/resonance/remainder contract. It preserves lexical coverage
    gaps, qualification cues and explicitly opposed source assertions as open
    hypotheses. It never converts co-retrieval into truth or contradiction.
    """
    from pydantic import BaseModel, ConfigDict
    from typing import Literal

    class Capsule(BaseModel):
        model_config = ConfigDict(extra="forbid", strict=True)
        capsule_id: str
        span_ids: list[str]
        rank: int
        evidence_class: Literal["RASE_SPARK_PROPOSAL"]
        candidate_status: Literal["PROPOSED_NOT_CANONICAL"]
        anchor_node_ids: list[str]
        structure_node_ids: list[str]
        resonance_node_ids: list[str]
        remainder_node_ids: list[str]
        contributions: list[dict]
        source_locator: dict
        hypotheses: list[dict]
        body_digest: str

    evidence, by_span = {}, {s["span_id"]: [] for s in selection["spans"]}
    for lens in ("REGISTRY", "EXCHANGE", "ASTSP", "SSE"):
        for index, item in enumerate(results[lens]["items"]):
            identity = sha(canonical([selection["snapshot_sha256"], lens, index, item]))
            evidence[identity] = {"evidence_id": identity, "lens": lens,
                "evidence_class": results[lens]["evidence_class"],
                "rank": int(item.get("rank", index + 1)), "item": item}
            for span_id in item["span_ids"]:
                require(span_id in by_span, "CAPSULE_FOREIGN_SPAN")
                by_span[span_id].append(identity)
    remainders, capsules, explicit = [], [], []
    for span in selection["spans"]:
        span_id = span["span_id"]
        locator = {k: span[k] for k in ("source_relative_path", "source_sha256", "start_byte",
                                       "end_byte", "line_start", "line_end")}
        locator.update(span_id=span_id, offset_unit="UTF8_BYTE", span_sha256=sha(span["text"].encode()))
        ids = by_span[span_id]
        anchors = [key for key in ids if evidence[key]["lens"] in {"REGISTRY", "EXCHANGE"}]
        structures = [key for key in ids if evidence[key]["lens"] == "ASTSP"]
        resonances = [key for key in ids if evidence[key]["lens"] == "SSE"]
        require(len(resonances) == 1, "CAPSULE_RESONANCE_COVERAGE")
        remainder_ids, hypotheses = [], []

        def remainder(kind, details):
            row = {"kind": kind, "source_locator": locator, "details": details,
                   "evidence_class": "SYNTHETIC_INFERENCE", "status": "UNRESOLVED_PROPOSAL"}
            row["remainder_id"] = sha(canonical(row))
            remainders.append(row); remainder_ids.append(row["remainder_id"])

        ranges = complement_ranges(span["start_byte"], span["end_byte"],
            [(evidence[key]["item"]["start_byte"], evidence[key]["item"]["end_byte"]) for key in anchors])
        if ranges:
            remainder("BYTES_OUTSIDE_LEXICAL_ANCHORS", {"ranges": ranges,
                "meaning": "Not matched by selected lexical anchors; not a claim of missing meaning."})
        cues = []
        for match in re.finditer(r"\b(?:not|however|unless|except|although|nevertheless|but)\b", span["text"], re.I):
            a = span["start_byte"] + len(span["text"][:match.start()].encode())
            cues.append({"start_byte": a, "end_byte": a + len(match.group().encode()), "cue": match.group()})
        if cues:
            remainder("QUALIFICATION_CUES_REQUIRE_INTERPRETATION", {"cues": cues})
            hypotheses.append({"kind": "POSSIBLE_QUALIFICATION", "status": "HYPOTHESIS_ONLY",
                "source_span_ids": [span_id], "semantic_contradiction_asserted": False})
        relations = []
        for key in structures:
            item = evidence[key]["item"]
            relation = item.get("explicit_bracket_relation")
            if relation and span["start_byte"] <= item["start_byte"] < item["end_byte"] <= span["end_byte"]:
                raw = span["text"].encode()
                a, b = item["start_byte"] - span["start_byte"], item["end_byte"] - span["start_byte"]
                relations.append({"relation": relation, "evidence_id": key,
                    "source_locator": {**locator, "start_byte": item["start_byte"], "end_byte": item["end_byte"],
                        "span_sha256": sha(raw[a:b]), "line_start": span["line_start"] + raw[:a].count(b"\n"),
                        "line_end": span["line_start"] + raw[:b - 1].count(b"\n")},
                    "evidence_class": "SOURCE_EXPLICIT_ASSERTION_NOT_VERIFIED_TRUTH"})
                explicit.append((span_id, relations[-1]))
        if not relations:
            remainder("NO_SELECTED_EXPLICIT_BRACKET_RELATION", {"logical_relation": "UNKNOWN"})
        else:
            hypotheses.append({"kind": "EXAMINE_SOURCE_ASSERTED_RELATION", "status": "PROPOSED_INTERPRETATION",
                               "source_assertions": relations, "truth_asserted": False})
        contributions = [{k: evidence[key][k] for k in ("evidence_id", "lens", "evidence_class", "rank")} for key in ids]
        body = {"source_locator": locator, "contributions": contributions, "hypotheses": hypotheses,
                "remainder_node_ids": remainder_ids}
        capsule = Capsule(capsule_id=sha(canonical([selection["run_id"], span_id, body])),
            span_ids=[span_id], rank=evidence[resonances[0]]["rank"], evidence_class="RASE_SPARK_PROPOSAL",
            candidate_status="PROPOSED_NOT_CANONICAL", anchor_node_ids=anchors, structure_node_ids=structures,
            resonance_node_ids=resonances, remainder_node_ids=remainder_ids, contributions=contributions,
            source_locator=locator, hypotheses=hypotheses, body_digest=sha(canonical(body)))
        capsules.append(capsule.model_dump())
    # Only paired explicit predicates produce a potential-conflict hypothesis.
    # Natural-language negation or a cosine score cannot establish contradiction.
    conflicts = []
    require(len(explicit) <= 512, "EXPLICIT_RELATION_COMPARISON_BOUND")
    opposed = {frozenset(("supports", "contradicts")), frozenset(("affirms", "denies"))}
    for i, (left_id, left) in enumerate(explicit):
        for right_id, right in explicit[i + 1:]:
            a, b = left["relation"], right["relation"]
            if (a["subject"], a["object"]) == (b["subject"], b["object"]) and frozenset((a["predicate"], b["predicate"])) in opposed:
                conflicts.append({"kind": "POTENTIALLY_OPPOSED_SOURCE_ASSERTIONS", "status": "HYPOTHESIS_ONLY",
                    "span_ids": sorted({left_id, right_id}), "assertions": [left, right], "semantic_contradiction_asserted": False})
                require(len(conflicts) <= 512, "PROPOSED_CONFLICT_BOUND")
    payload = {"schema": "cerg.studio.rase-spark-capsules.v1", "run_id": selection["run_id"],
        "snapshot_sha256": selection["snapshot_sha256"], "capsules": capsules,
        "evidence_nodes": list(evidence.values()), "remainder_nodes": remainders,
        "potential_conflicts": conflicts, "canonical": False, "legacy_admission_claimed": False}
    reference = write_json(stage / "rase-spark-capsules.json", payload)
    return {"lens": "RASE_SPARK", "evidence_class": "RASE_SPARK_PROPOSAL", "items": capsules,
        "capsules": reference, "covered_span_ids": list(by_span), "potential_conflicts": conflicts,
        "remainder_count": len(remainders), "rank_policy": "PER_LENS_RANKS_RETAINED_NO_SEMANTIC_CONSENSUS",
        "implementation": "STUDIO_1_2_ASRR_PROPOSAL_CAPSULES", "canonical": False,
        "historical_rase_spark_capsule_protocol_executed": False, "semantic_consensus_claimed": False}


def graph_capsules(store, namespace, capsules):
    rows = [{"id": item["capsule_id"], "span_id": item["span_ids"][0],
             "payload_sha256": sha(canonical(item)), "payload": canonical(item).decode()}
            for item in capsules["items"]]
    answer = store.structured_query("""UNWIND $rows AS row
      MATCH (p:CergStudioPassage {namespace:$namespace,span_id:row.span_id})
      MERGE (c:CergStudioRaseSparkCapsule {namespace:$namespace,id:row.id})
      SET c.payload=row.payload,c.payload_sha256=row.payload_sha256,
          c.evidence_class='RASE_SPARK_PROPOSAL',c.status='PROPOSED_NOT_CANONICAL'
      MERGE (c)-[:DESCRIBES]->(p) RETURN count(c) AS capsules""",
      {"namespace": namespace, "rows": rows})
    require(answer[0]["capsules"] == len(rows), "GRAPH_CAPSULE_WRITE_COUNT")


def spark_lens(stage, selection, results, capsules, namespace, config):
    java = physical(config["java_home"])
    jars = [physical(p) for p in config["spark_jars"]]
    require({p.name for p in jars} == set(JAR_SHA), "SPARK_JARS_INCOMPLETE")
    require(all(file_ref(p)["sha256"] == JAR_SHA[p.name] for p in jars), "SPARK_JAR_DRIFT")
    os.environ.update(JAVA_HOME=str(java), SPARK_LOCAL_IP="127.0.0.1", PYSPARK_PYTHON=sys.executable,
                      PYSPARK_DRIVER_PYTHON=sys.executable)
    from pyspark.sql import SparkSession, functions as F
    from pyspark.sql.types import StructType, StructField, StringType, LongType, DoubleType
    spark = None
    started = time.monotonic()
    try:
        spark = (SparkSession.builder.master("local[2]").appName("CERG-Studio-" + namespace)
            .config("spark.ui.enabled", "false").config("spark.eventLog.enabled", "false")
            .config("spark.ui.showConsoleProgress", "false")
            .config("spark.driver.bindAddress", "127.0.0.1").config("spark.driver.host", "127.0.0.1")
            .config("spark.driver.memory", "1g").config("spark.executor.memory", "1g")
            .config("spark.sql.shuffle.partitions", "2").config("spark.default.parallelism", "2")
            .config("spark.jars", ",".join(map(str, jars)))
            .config("spark.sql.extensions", "io.delta.sql.DeltaSparkSessionExtension")
            .config("spark.sql.catalog.spark_catalog", "org.apache.spark.sql.delta.catalog.DeltaCatalog")
            .config("spark.sql.warehouse.dir", str(stage / "spark-warehouse"))
            .config("spark.local.dir", str(stage / "spark-local"))
            .config("spark.redaction.regex", "(?i)secret|password|token|access[.]?key")
            .getOrCreate())
        spark.sparkContext.setLogLevel("ERROR")
        require(spark.version == "3.5.7", "SPARK_VERSION_DRIFT")
        graph_schema = StructType([StructField("span_id", StringType(), False),
            StructField("source_sha256", StringType(), False), StructField("start_byte", LongType(), False),
            StructField("end_byte", LongType(), False), StructField("capsule_id", StringType(), False),
            StructField("capsule_sha256", StringType(), False)])
        # Namespace is a generated hex digest, never interpolated corpus text.
        query = ("MATCH (c:CergStudioRaseSparkCapsule {namespace:'" + namespace + "'})-[:DESCRIBES]->"
                 "(p:CergStudioPassage {namespace:'" + namespace + "'}) "
                 "RETURN p.span_id AS span_id,p.source_sha256 AS source_sha256,"
                 "p.start_byte AS start_byte,p.end_byte AS end_byte,c.id AS capsule_id,c.payload_sha256 AS capsule_sha256")
        graph = (spark.read.format("org.neo4j.spark.DataSource").schema(graph_schema)
            .option("url", config.get("neo4j_uri", "bolt://127.0.0.1:7687"))
            .option("database", config.get("neo4j_database", "neo4j"))
            .option("authentication.type", "basic").option("authentication.basic.username", "neo4j")
            .option("authentication.basic.password", neo4j_secret(config))
            .option("access.mode", "read").option("partitions", "1").option("query", query).load())
        observed = [r.asDict() for r in graph.collect()]
        expected = {s["span_id"]: (s["source_sha256"], s["start_byte"], s["end_byte"]) for s in selection["spans"]}
        require(len(observed) == len(expected) and all(expected.get(r["span_id"]) ==
            (r["source_sha256"], r["start_byte"], r["end_byte"]) for r in observed), "SPARK_NEO4J_REVISION_READBACK")
        expected_capsules = {item["span_ids"][0]: item for item in capsules["items"]}
        require(all(r["capsule_id"] == expected_capsules[r["span_id"]]["capsule_id"] and
                    r["capsule_sha256"] == sha(canonical(expected_capsules[r["span_id"]])) for r in observed),
                "SPARK_NEO4J_CAPSULE_READBACK")
        row_schema = StructType([StructField("span_id", StringType(), False), StructField("lens", StringType(), False),
            StructField("rank", LongType(), False), StructField("score", DoubleType(), True)])
        frame = spark.createDataFrame(coverage_rows(selection, results), row_schema)
        evidence_classes = F.create_map(*[part for lens, result in results.items()
            for part in (F.lit(lens), F.lit(result["evidence_class"]))])
        frame = frame.withColumn("evidence_class", evidence_classes[F.col("lens")])
        aggregates = frame.groupBy("span_id").agg(
            F.sum(F.when(F.col("lens") == "REGISTRY", 1).otherwise(0)).alias("registry_hits"),
            F.sum(F.when(F.col("lens") == "EXCHANGE", 1).otherwise(0)).alias("exchange_hits"),
            F.sum(F.when(F.col("lens") == "ASTSP", 1).otherwise(0)).alias("ast_nodes"),
            F.max(F.when(F.col("lens") == "SSE", F.col("score"))).alias("sse_score"),
            F.sort_array(F.collect_list(F.struct("lens", "rank", "evidence_class", "score"))).alias("contributions"))
        joined = graph.join(aggregates, "span_id", "left").fillna(0, ["registry_hits", "exchange_hits", "ast_nodes"])
        require(joined.filter(F.col("sse_score").isNull()).count() == 0, "SPARK_SSE_COVERAGE")
        delta = stage / "delta-lens-coverage"
        joined.write.format("delta").mode("errorifexists").save(str(delta))
        readback = spark.read.format("delta").option("versionAsOf", 0).load(str(delta))
        rows = [r.asDict(recursive=True) for r in readback.orderBy(F.desc("sse_score"), F.asc("span_id")).collect()]
        require(len(rows) == len(expected), "DELTA_READBACK_COVERAGE")
        result = {"stage": "APACHE_SPARK_CATALYSIS", "evidence_class": "APACHE_SPARK_DERIVATION",
            "implementation": "S13_RANK_PRESERVING_CAPSULE_COVERAGE_JOIN",
            "items": [{**r, "span_ids": [r["span_id"]], "rank": i + 1,
                       "relation_status": "ARGUMENT_RELATION_CANDIDATE"} for i, r in enumerate(rows)],
            "covered_span_ids": [r["span_id"] for r in rows],
            "rank_policy": "SSE_SIMILARITY_ORDER_WITH_SEPARATE_LEXICAL_AND_STRUCTURE_COUNTS",
            "semantic_consensus_claimed": False, "canonical": False}
        components = {"spark": {"version": spark.version, "master": "local[2]", "application_id": spark.sparkContext.applicationId,
            "neo4j_connector": "5.4.3_for_spark_3", "neo4j_rows_read": len(observed), "joined_rows": len(rows),
            "elapsed_seconds": round(time.monotonic() - started, 3)},
            "delta": {"version": importlib.metadata.version("delta-spark"), "path": str(delta),
                      "version_read": 0, "rows": len(rows)}}
        return result, components
    finally:
        if spark is not None:
            spark.stop()


def spawn_spark_lens(stage, selection, results, capsules, namespace, config):
    """Fresh interpreter prevents forking the active native LanceDB runtime.

    close_fds=False permits Python's macOS posix_spawn path; all normal Python
    descriptors already have CLOEXEC. The child inherits the caller's process
    group so the orchestrator can observe and clean the complete heavy phase.
    """
    request = stage / "spark-worker-request.json"
    output = stage / "spark-worker-result.json"
    write_json(request, {"stage": str(stage), "selection": selection, "results": results,
                         "capsules": capsules, "namespace": namespace, "config": config})
    process = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()),
        "--spark-request", str(request), "--spark-result", str(output)],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        close_fds=False, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
    timed_out = False
    try:
        log, _ = process.communicate(timeout=300)
    except subprocess.TimeoutExpired:
        timed_out = True
        process.terminate()
        try:
            log, _ = process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            log, _ = process.communicate(timeout=10)
    # Spark redacts password options, and this second exact-value pass prevents
    # a driver exception from placing the credential in a persisted log.
    safe_log = log.decode("utf-8", errors="replace").replace(neo4j_secret(config), "[REDACTED]")
    (stage / "spark-worker.log").write_text(safe_log)
    os.chmod(stage / "spark-worker.log", 0o600)
    require(not timed_out and process.returncode == 0, "SPARK_WORKER_FAILED")
    answer = json.loads(output.read_text())
    answer["components"]["spark"].update(worker_pid=process.pid, worker_exit_code=process.returncode,
                                         isolated_interpreter=True)
    return answer["result"], answer["components"]


def run_lenses(run_dir: Path, selection: dict, question: str, config: dict) -> dict:
    """Perform all five actual lenses in a separate caller-owned worker process."""
    config = dict(config)
    config["root"] = str(physical(config.get("root", Path(__file__).parents[4])))
    run_dir = physical(run_dir)
    require(run_dir.is_dir() and run_dir.stat().st_uid == os.getuid() and
            run_dir.stat().st_mode & 0o077 == 0, "RUN_DIRECTORY_NOT_PRIVATE")
    from .selection import reverify_selection, processing_projection
    original_selection = reverify_selection(selection, Path(config["root"]))
    selection, projection_ref = processing_projection(run_dir, original_selection)
    config["source_root"] = str(run_dir / "processing-inputs")
    config["engine_evidence_scope"] = "SELECTED_EXTRACTED_TEXT_ONLY"
    verified = validate_selection(selection, config)
    require(all(Path(p).parent == run_dir / "processing-inputs" for p in verified),
            "PROCESSING_INPUT_OUTSIDE_PRIVATE_RUN")
    stage = run_dir / "lenses"
    require(not stage.exists(), "LENS_STAGE_ALREADY_EXISTS_RECONCILE_BEFORE_RETRY")
    stage.mkdir(mode=0o700)
    write_json(stage / "STARTED.json", {"run_id": selection["run_id"], "snapshot_sha256": selection["snapshot_sha256"],
        "question_sha256": sha(question.encode()), "selection_sha256": sha(canonical(selection)),
        "status": "STARTED_NOT_COMPLETE", "automatic_retry": False,
        "canonical_selection": file_ref(run_dir / "selection.json"), "processing_projection": projection_ref,
        "engine_evidence_scope": "SELECTED_EXTRACTED_TEXT_ONLY",
        "structural_scope": "ISOLATED_SELECTED_BLOCK_NOT_COMPLETE_NATIVE_DOCUMENT"})
    store = None
    try:
        results = cpu_lenses(stage, selection, config)
        sse, vectors, components = semantic_lens(stage, selection, question, config)
        results["SSE"] = sse
        store, namespace, graph_components = graph_store(stage, selection, results, vectors, config)
        components.update(graph_components)
        capsules = rase_capsules(stage, selection, results)
        graph_capsules(store, namespace, capsules)
        spark_result, spark_components = spawn_spark_lens(stage, selection, results, capsules, namespace, config)
        capsules["apache_spark_catalysis"] = write_json(stage / "apache-spark-catalysis.json", spark_result)
        results["RASE_SPARK"] = capsules
        components.update(spark_components)
        components["spark"]["spark_stop_completed"] = True
        graph_evidence(store, namespace, {"RASE_SPARK": capsules})
        validate_selection(selection, config)
        reverify_selection(original_selection, Path(config["root"]))
        require(file_ref(run_dir / "processing-projection.json") == projection_ref, "PROCESSING_PROJECTION_DRIFT")
        artifacts = {}
        for lens in LENSES:
            result = results[lens]
            result.update(run_id=selection["run_id"], snapshot_sha256=selection["snapshot_sha256"],
                          status="MEASURED_NON_CANONICAL_PROPOSED", legacy_admission_claimed=False)
            reference = write_json(stage / (lens.lower() + ".json"), result)
            artifacts[lens] = reference
            result["artifact"] = reference
        answer = {"run_id": selection["run_id"], "results": results,
            "ranked_span_ids": [r["span_ids"][0] for r in sse["items"]], "components": components,
            "artifacts": artifacts, "source_revisions_reverified": True, "canonical": False,
            "canonical_selection": file_ref(run_dir / "selection.json"), "processing_projection": projection_ref,
            "engine_evidence_scope": "SELECTED_EXTRACTED_TEXT_ONLY",
            "structural_scope": "ISOLATED_SELECTED_BLOCK_NOT_COMPLETE_NATIVE_DOCUMENT",
            "status": "FIVE_LOCAL_LENSES_COMPLETE_NOT_GENERATION", "legacy_admission_claimed": False}
        write_json(stage / "COMPLETE.json", answer)
        return answer
    except BaseException as error:
        write_json(stage / "FAILED.json", {"status": "FAILED_RECONCILIATION_REQUIRED",
            "code": str(error) if isinstance(error, EngineError) else type(error).__name__,
            "automatic_retry": False, "partial_effects_possible": True})
        raise
    finally:
        if store is not None:
            close_graph_store(store)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path)
    parser.add_argument("--result", type=Path)
    parser.add_argument("--spark-request", type=Path)
    parser.add_argument("--spark-result", type=Path)
    args = parser.parse_args()
    if args.spark_request:
        require(args.spark_result is not None, "SPARK_RESULT_PATH_REQUIRED")
        request = json.loads(args.spark_request.read_text())
        result, components = spark_lens(Path(request["stage"]), request["selection"],
            request["results"], request["capsules"], request["namespace"], request["config"])
        write_json(args.spark_result, {"result": result, "components": components})
        return
    require(args.request is not None and args.result is not None, "REQUEST_AND_RESULT_REQUIRED")
    request = json.loads(args.request.read_text())
    answer = run_lenses(Path(request["run_dir"]), request["selection"], request["question"], request["config"])
    reference = write_json(args.result, answer)
    print(json.dumps({"status": answer["status"], "result": reference, "spans": len(answer["ranked_span_ids"])}))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print(json.dumps({"status": "ENGINE_WORKER_FAILED", "code": str(error) if isinstance(error, EngineError)
                          else type(error).__name__}), file=sys.stderr)
        raise SystemExit(2)
