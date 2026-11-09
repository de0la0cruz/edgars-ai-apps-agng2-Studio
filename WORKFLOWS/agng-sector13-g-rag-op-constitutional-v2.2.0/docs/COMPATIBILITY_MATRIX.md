# Constitutional compatibility lane

The eight components are mandatory, but arbitrary latest-version composition
is not. The first activation uses one conservative compatibility lane and
resolves every artifact to an exact digest.

| Surface | Activation lane | Reason |
|---|---|---|
| Host | Apple Silicon arm64 Mini | singleton constitutional runtime |
| Python | 3.11 or 3.12 | common supported range across the Python stack |
| Java | 17 | supported by Spark 3.5 and Neo4j 5.26 |
| Neo4j | 5.26 LTS Community | supported LTS through 2028 |
| Spark | 3.5.7, Scala 2.12 | stable current 3.5 maintenance line |
| Neo4j Spark connector | 5.4.3 for Spark 3 / Scala 2.12 | official Spark 3.5 compatibility row |
| Delta Lake | 3.3.x | official Spark 3.5 compatibility row |
| LangGraph | 1.2.x | fixed state/checkpoint contract |
| LlamaIndex | 0.14.x core plus Neo4j integration | property-graph abstraction |
| LanceDB | 0.37.x stable arm64 wheel | selected embedded cache |
| MLX | 0.32.x | Apple unified-memory kernels |
| Pydantic | v2 stable below v3 | strict type enforcement |
| LinkML | stable v1 below v2 | schema generation/validation |

The version bands guide resolution; the installed lock must contain exact
versions and SHA-256 hashes. If the host resolver cannot produce a conflict-
free, arm64-compatible lock inside this lane, activation stops. It must not
silently move to Spark 4, Delta 4, Neo4j Connector 6, Iceberg, Qdrant, cloud
Neo4j, or a cloud inference provider.

## Why Spark 3.5

As of the research date, the official Neo4j Spark compatibility table lists a
stable 5.4.3 connector for Spark 3.5, while Spark 4.0 support is tied to a
release candidate connector and Delta 4 targets Spark 4.0. The 3.5 lane avoids
making a release candidate constitutional.

## Exact-resolution receipt

The installer fills `config/component-lock.resolved.template.json` into a
runtime-local resolved lock. It records wheel and JAR hashes, image repository
digest, exact model blobs, schema/generated-model digests, and the final lock
digest. The unfilled template is never production eligible.
