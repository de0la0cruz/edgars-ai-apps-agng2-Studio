# Sector 9 v1.0.2 short-socket successor lineage

- Base package: `agng-sector9-agent-peer-fabric-v1.0.1`
- Base package manifest SHA-256: `71670345a560932405d3e9f4c9f8950a1926ae0bd8d3863121711934e5a76422`
- Base installed receipt SHA-256: `980b687ecd8d1d713a874a082181923591bdbf779ce053b5a552e11bdb1c6838`
- Base activation blocker publication: `pub_616dada050504fc5b0b3b4cd9b2744ed`
- Base activation blocker payload SHA-256: `1ef7e104db89dac603f648802812396be0df26e1e2e92cc15a9fb9785ea354fc`
- Successor workflow: `wf_76bcdaff681e4bf09cdee71c515544aa`
- C0 WRITE task: `task_7b24d50437664884a6162348efe49254`

The predecessor Redis Unix-socket path is 122 UTF-8 bytes, which exceeds
Darwin's 103-byte usable `sun_path` limit. This successor moves only the
runtime root to `/Users/edgardelacruz/.agng/s9`, making the exact Redis socket
path 48 bytes. It requires an exact predecessor receipt and LaunchAgent digest
match plus a live inactive-label probe before guarded replacement. The old
runtime tree and exact old plist bytes are preserved as lineage.

The successor grants no runtime lease, automatic provider wake, validator
start, signing, broadcast, database mutation, deployment, E-gate promotion,
semantic outcome, or custody transfer. Its protocol remains
`AGNG-SECTOR9-PEER-FABRIC/1.0.0`; package version is `1.0.2`.
