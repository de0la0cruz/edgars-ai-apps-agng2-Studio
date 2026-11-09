import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import os from "node:os";
import { Ledger } from "../src/ledger.js";
import { MeshService } from "../src/service.js";
import { ROOTS } from "../src/constants.js";

export function testMesh() {
  const directory = mkdtempSync(resolve(os.tmpdir(), "aen-mesh-test-"));
  const ledger = new Ledger(resolve(directory, "state.sqlite3"));
  const services = Object.fromEntries(
    ROOTS.map((root) => [
      root,
      new MeshService(ledger, root, { endpointSubject: `agentastic://test/${root}` }),
    ]),
  );
  const owner = new MeshService(ledger, "OWNER", { ownerKeyDir: resolve(directory, "owner") });
  return {
    directory,
    ledger,
    services,
    owner,
    cleanup() {
      ledger.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export function attest(service, rootId) {
  const subject = `agentastic://test/${rootId}`;
  const first = service.attest({ endpoint_subject: subject });
  const second = service.attest({ endpoint_subject: subject, challenge_response: first.challenge });
  return { subject, first, second };
}

export function simpleWorkPackage({ risk = "LOCAL_LOW", waves = 1 } = {}) {
  const result = {
    workflow: { title: "Test workflow", intent: "Exercise protocol state transitions" },
    work_order: { title: "Test order", allocation_mode: "AUTO_SAFE", receipt_quorum: 2 },
    waves: [
      {
        ordinal: 1,
        title: "Concurrent work",
        lanes: [
          { key: "one", title: "Lane one" },
          { key: "two", title: "Lane two" },
        ],
        tasks: [
          {
            key: "task-one",
            lane: "one",
            title: "Task one",
            description: "First write",
            preferred_root: null,
            risk,
            depends_on: [],
            scopes: [{ resource: "fs:/project/shared", mode: "WRITE" }],
          },
          {
            key: "task-two",
            lane: "two",
            title: "Task two",
            description: "Conflicting write",
            preferred_root: null,
            risk: "LOCAL_LOW",
            depends_on: [],
            scopes: [{ resource: "fs:/project/shared/child", mode: "WRITE" }],
          },
        ],
      },
    ],
  };
  if (waves === 2) {
    result.waves.push({
      ordinal: 2,
      title: "Second boundary",
      lanes: [{ key: "three", title: "Lane three" }],
      tasks: [
        {
          key: "task-three",
          lane: "three",
          title: "Task three",
          description: "Second-wave read",
          preferred_root: null,
          risk: "LOCAL_LOW",
          depends_on: ["task-one", "task-two"],
          scopes: [{ resource: "fs:/project/result", mode: "READ" }],
        },
      ],
    });
  }
  return result;
}
