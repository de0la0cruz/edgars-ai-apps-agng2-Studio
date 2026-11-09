# Security and privacy

## Network

- Neo4j host ports bind only to `127.0.0.1`.
- Ollama uses `http://127.0.0.1:11434`; its default unauthenticated local API
  is never exposed to Thunderbolt, Wi-Fi, LAN, or the public internet.
- LanceDB and Delta use local paths and expose no listener.
- Spark uses local mode; no standalone master is opened.
- Air communication remains content-addressed capsule transport through the
  existing constrained bridge.

## Secrets

Neo4j passwords, AEN keys, writer leases, SSH material, and model-provider
credentials are excluded from package manifests, receipts, prompts, task
capsules, Delta tables, graph properties, and logs. The installer generates
and stores the Neo4j password through the existing local secret mechanism.

## Supply chain

Before activation:

- resolve all Python packages to exact wheels and SHA-256 hashes;
- reject source distributions unless separately reviewed;
- bind the official Neo4j image by repository digest;
- bind Spark connector and JAR hashes;
- bind Ollama model blobs by digest;
- record licenses and versions in a component bill of materials.

No `curl | sh`, floating `latest` image, preview package, or cloud fallback
is admitted.

## Data minimization

Neo4j stores graph properties and locators. LanceDB stores vectors plus the
minimum lookup metadata. Delta stores typed derived rows, manifest pointers,
digests, metrics, and receipts. Source prose remains in its canonical folder.
Task capsules include only the evidence required for their assigned lens.

## Public chain

Only a separately authorized Sector 12.5 transaction may publish public-safe
digests or metadata. Blockchain publication is not part of the Sector 13 run
critical path and never carries private data.
