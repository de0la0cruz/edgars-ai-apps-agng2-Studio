CREATE CONSTRAINT evidence_id IF NOT EXISTS
FOR (n:Evidence) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT source_revision_id IF NOT EXISTS
FOR (n:SourceRevision) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT registry_entry_id IF NOT EXISTS
FOR (n:RegistryEntry) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT exchange_entry_id IF NOT EXISTS
FOR (n:ExchangeEntry) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT ast_node_id IF NOT EXISTS
FOR (n:AstNode) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT wave_artifact_id IF NOT EXISTS
FOR (n:WaveArtifact) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT claim_id IF NOT EXISTS
FOR (n:Claim) REQUIRE n.id IS UNIQUE;

CREATE CONSTRAINT graph_snapshot_id IF NOT EXISTS
FOR (n:GraphSnapshot) REQUIRE n.id IS UNIQUE;

CREATE INDEX evidence_class IF NOT EXISTS
FOR (n:Evidence) ON (n.evidence_class);

CREATE INDEX content_digest IF NOT EXISTS
FOR (n:Evidence) ON (n.content_digest);
