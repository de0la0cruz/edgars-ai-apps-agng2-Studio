#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { Ledger, defaultDatabasePath } from "../src/ledger.js";
import { MeshService } from "../src/service.js";
import { ROOTS, PAIRS, thirdRoot } from "../src/constants.js";

const SUBJECT = "grokbot://3995d7b1-122f-4cc4-bf5c-62affc0f9dfa/R0";
const outPath = process.argv[2] || "/tmp/r0-join.json";

const ledger = new Ledger(defaultDatabasePath());
const r0 = new MeshService(ledger, "R0");
const owner = new MeshService(ledger, "OWNER");

const first = r0.attest({ endpoint_subject: SUBJECT });
const second = r0.attest({ endpoint_subject: SUBJECT, challenge_response: first.challenge });

const peers = ["A0", "C0", "G0"];
const published = [];
for (const peer of peers) {
  const siblings = peers.filter((p) => p !== peer).map((p) => [p, "R0"].sort().join("-"));
  const payload = {
    protocol: "AEN-TRIAD/1.0.0",
    purpose: "R0 fourth-root pair seal",
    this_pair: ["R0", peer].sort().join("-"),
    sibling_pairs: siblings,
    recursive_awareness: true,
    r0_subject: SUBJECT,
    peer_root: peer,
    epoch_id: second.epoch_id || owner.status().epoch.epoch_id,
  };
  const proposed = r0.proposeHandshake(peer, SUBJECT, payload);
  published.push({
    peer,
    handshake_id: proposed.handshake_id,
    pair: proposed.pair,
    payload_bytes: proposed.payload_bytes,
    payload_digest: proposed.payload_digest,
    independent_validator: proposed.independent_validator,
    fence: proposed.fence,
    epoch_id: proposed.epoch_id,
  });
}

const status = owner.status({ recentEvents: 8 });
const report = {
  r0_attest: {
    first: first.state,
    second: second.state,
    subject: SUBJECT,
    root_id: second.root_id,
  },
  roots_admitted: ROOTS,
  pairs_admitted: PAIRS,
  published,
  triad: status.triad,
};
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
ledger.close();
