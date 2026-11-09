# Path-1 read-only consensus gateway v1.0.2

Successor of v1.0.1: adds read-only JSON-RPC POST `/` for the same method set as the GET allowlist
(`health`, `status`, `genesis`, `abci_info`, `commit`, `block`, `header`, `validators`) so the
CometBFT light-client HTTP provider can initialize against Funnel HTTPS seats. v1.0.0 and v1.0.1
preserved byte-for-byte. Still no tx/admin/websocket/batch/abci_query routes.

# Path-1 read-only consensus gateway

Precedent: Capp0 application reference and approved packet are bound in
`.context/capp0/CAPP0_GATE4_APPROVED_CONVERGENCE_COMMISSION.20260911T012440Z.v1.md`.
This package is additive; it does not modify a validator, sealed config, key, permit,
Sector12.5 v1.0.0, corpus, portal, Netlify or Supabase.

Run `node --test gateway.test.mjs`. Start only this gateway with `node gateway.mjs`:
fixed loopback listener `127.0.0.1:8790`, fixed upstream `127.0.0.1:26657`.
No arguments, environment configuration, secret reads or third-party dependencies.
Node >=22. Run under an unprivileged OS account and a service supervisor. A TLS
terminator can reach this loopback gateway; NEVER point public TLS at raw RPC.

Air uses `node air.mjs` and loopback port 18790 because its existing S9 peers own
8790/8791. `air.launchagent.plist` binds that measured host's existing Node path.
The proxy engine is identical; the launcher changes only the listener port.

Allowed GET routes: `/health`, `/status`, `/genesis`, `/abci_info`, `/commit`,
`/block`, `/header`, `/validators`. `/commit`, `/block`, and `/header` accept bounded numeric `height`; validators
also accepts bounded `page` and `per_page`.

Allowed JSON-RPC POST: path `/` only, single object (no batch array), methods listed above,
params object with the same bounded keys. Broadcast, check_tx, mempool, dial, subscribe,
abci_query, unsafe and admin methods stay 403. Upstream headers, cookies and client credentials
are not forwarded. Output is bounded to 2 MiB and JSON-RPC success; redirects/errors fail closed.
POST request bodies are capped at 4 KiB. At most four inflight upstream requests, a global
10 request/second bucket (burst 40), 3-second upstream deadline, bounded headers/connections.
Global throttling does not claim per-user fairness or provider-level DDoS resistance. Do not log
request bodies.

This surface reveals the selected chain's public consensus data (including public
validator identities, monikers and advertised network addresses), never corpus or
key files. HTTP availability/equality does not verify CometBFT signatures or
light-client trust. Do not label it n4 PASS until exact trust/witness proofs exist.

Deployment receipt must bind source hashes, Node version/path, service PID,
TLS provider hostname, preserved prior TLS config, denied-route tests, and chain
identity. Preserve existing 443 Funnel service; use an independently measured
allowed HTTPS port when available. Stop/remove only the new gateway mapping for
rollback, never reset all Funnel configuration or stop the validator.
