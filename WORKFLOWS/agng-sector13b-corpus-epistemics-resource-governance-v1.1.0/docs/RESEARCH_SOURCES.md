# Research Sources

Sector 13 B uses primary specifications, official project documentation and
peer-reviewed/archival research. These sources inform design; they do not become
project authority or alter source/canon.

## Knowledge organization and validation

- W3C, **SKOS Simple Knowledge Organization System Reference**:
  <https://www.w3.org/TR/skos-reference/>
  — concept schemes, labels, notes, semantic relations and cross-scheme mappings.
- W3C, **OWL 2 Web Ontology Language Primer**:
  <https://www.w3.org/TR/owl2-primer/>
  — formal classes, individuals and properties; used cautiously, not as a
  philosophical truth engine.
- W3C, **Shapes Constraint Language (SHACL)**:
  <https://www.w3.org/TR/shacl/>
  — validation of RDF data graphs against shapes.
- Buckner, Niepert and Allen, **From encyclopedia to ontology: toward dynamic
  representation of the discipline of philosophy**:
  <https://link.springer.com/article/10.1007/s11229-009-9659-9>
  — InPhO's combination of expert feedback and automated methods. External
  philosophical ontologies remain cited reference schemes.

## Argument mining and philosophical text

- Lawrence et al., **Mining Arguments From 19th Century Philosophical Texts
  Using Topic Based Modelling**, ACL Anthology:
  <https://aclanthology.org/W14-2111/>
  — direct evidence that philosophical argument mining is a distinct task and
  that automated methods are candidate-generating rather than self-validating.
- Lawrence and Reed, **Combining Argument Mining Techniques**, ACL Anthology:
  <https://aclanthology.org/W15-0516/>
  — combines discourse indicators, topic and linguistic methods.
- Gemechu and Reed, **Decompositional Argument Mining**, ACL Anthology:
  <https://aclanthology.org/P19-1049/>
  — separates argumentative units, component classes and relations.

## Hierarchical retrieval and evaluation

- Sarthi et al., **RAPTOR: Recursive Abstractive Processing for Tree-Organized
  Retrieval**, ICLR 2024:
  <https://arxiv.org/abs/2401.18059>
  — motivates multi-level retrieval; Sector 13 B treats summaries as navigation,
  not primary evidence.
- Es et al., **RAGAs: Automated Evaluation of Retrieval Augmented Generation**,
  EACL 2024:
  <https://aclanthology.org/2024.eacl-demo.16/>
  — reference-free RAG evaluation dimensions.
- Saad-Falcon et al., **ARES: An Automated Evaluation Framework for
  Retrieval-Augmented Generation Systems**, NAACL 2024:
  <https://aclanthology.org/2024.naacl-long.20/>
  — context relevance, answer faithfulness and answer relevance, calibrated with
  a small human-annotated set. Sector 13 B adds domain-specific and structural
  gates and keeps automated judges advisory.

## Apple Silicon and workload components

- Apple ML Research, **MLX**:
  <https://opensource.apple.com/projects/mlx>
  — MLX is optimized for Apple Silicon unified memory.
- Apache Spark, **Configuration**:
  <https://spark.apache.org/docs/3.5.6/configuration.html>
  — driver/result and memory configuration; heap does not represent every
  process allocation.
- Apache Spark, **Tuning**:
  <https://spark.apache.org/docs/latest/tuning.html>
  — execution and storage memory behavior.
- Neo4j, **Memory configuration**:
  <https://neo4j.com/docs/operations-manual/current/performance/memory-configuration/>
  — explicit heap/page-cache configuration and workload-based sizing.
- Neo4j, **Initial memory recommendations**:
  <https://neo4j.com/docs/operations-manual/current/configuration/neo4j-admin-memrec/>
  — the recommendation command assumes dedicated memory unless a smaller budget
  is provided, important on a shared 16 GB host.
- Ollama, **FAQ**:
  <https://docs.ollama.com/faq>
  — model residency and `keep_alive`/unload behavior.
- Delta Lake, **Table utility commands**:
  <https://docs.delta.io/delta-utility/>
  — `VACUUM` is a retention-affecting explicit operation, not automatic generic
  cleanup.

## Research interpretation

No cited framework is installed by this package. The steering prompt locates the
existing Sector 13 components and blocks on absence or drift. New dependency
versions, external vocabularies, models or online data require a separately
authorized, digest-bound installation or successor operation.
