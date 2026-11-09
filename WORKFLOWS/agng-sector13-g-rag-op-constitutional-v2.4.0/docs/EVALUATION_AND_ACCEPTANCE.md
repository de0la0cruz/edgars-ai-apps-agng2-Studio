# Evaluation and acceptance

Package verification and physical-host activation are separate claims.

## Package gates

- manifest covers every package file except the manifest itself;
- every JSON document parses;
- every Python source compiles;
- LinkML source schema contains all evidence classes and locator fields;
- all eight constitutional components are required in policy and code;
- no adapter/degraded-mode language exists in normative files;
- v1 supersession is explicit;
- source/canon and custody negative rules are test-covered;
- archive and standalone prompt digests match delivery receipts.

## Host gates

All entries in `machine/component-gates.json` must pass. In particular:

- exact dependency/image/model/JAR hashes;
- loopback-only Neo4j and Ollama;
- LinkML-to-Pydantic parity;
- LangGraph checkpoint and interrupt/resume;
- LlamaIndex typed graph round trip;
- Spark/Delta and Neo4j connector compatibility;
- MLX Metal and LanceDB query/rebuild;
- wrong-agent write rejection;
- source and registry digest immutability;
- one shadow wave and one Owner-accepted noncanonical canary.

## Green semantics

Only a root-audited activation record containing every receipt and the exact
token below means live:

`LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE`

The ZIP, its tests, a running Neo4j container, or a generated candidate alone
cannot imply live status.
