import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverAgentasticEnv, resolveCodexLaunchIdentity } from "../src/codex-launch.js";
import { resolveEndpointSubject } from "../src/identity.js";

const C0 = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD";
const C1 = "2F92BD3D-B8FC-4CFB-81B3-09570B064ACD";

function mapPath() {
  const dir = mkdtempSync(join(tmpdir(), "aen-codex-launch-"));
  const path = join(dir, "LANE_PANES.json");
  writeFileSync(
    path,
    JSON.stringify({
      lanes: {
        C0: { pane: C0 },
        C1: { pane: C1 },
      },
    }),
  );
  return path;
}

describe("recoverAgentasticEnv", () => {
  it("keeps a pane already in process env", () => {
    const got = recoverAgentasticEnv({ AGENTASTIC_TERMINAL_ID: C0 });
    assert.equal(got.source, "process_env");
    assert.equal(got.env.AGENTASTIC_TERMINAL_ID, C0);
  });

  it("recovers the pane from an ancestor command line", () => {
    const got = recoverAgentasticEnv(
      {},
      {
        readCommand: (pid) =>
          pid === 42
            ? `codex resume x AGENTASTIC_TERMINAL_ID=${C0} AGENTASTIC_WORKSPACE_ID=WS`
            : "",
        parentOf: () => 0,
        startPid: 42,
      },
    );
    assert.equal(got.source, "ancestor_process");
    assert.equal(got.pid, 42);
    assert.equal(got.env.AGENTASTIC_TERMINAL_ID, C0);
    assert.equal(got.env.AGENTASTIC_WORKSPACE_ID, "WS");
  });

  it("does not invent a pane when ancestors are untagged", () => {
    const got = recoverAgentasticEnv(
      { AEN_MESH_DB: "/tmp/db" },
      { readCommand: () => "codex resume x", parentOf: () => 0, startPid: 9 },
    );
    assert.equal(got.source, "unrecovered");
    assert.equal(got.env.AGENTASTIC_TERMINAL_ID, undefined);
  });
});

describe("resolveCodexLaunchIdentity", () => {
  const panes = mapPath();

  it("Codex-replace env plus ancestor C0 pane starts as C0", () => {
    const got = resolveCodexLaunchIdentity(
      { AEN_MESH_DB: "/tmp/db", AEN_LANE_PANES: panes },
      {
        readCommand: () => `codex AGENTASTIC_TERMINAL_ID=${C0}`,
        parentOf: () => 0,
        startPid: 7,
      },
    );
    assert.equal(got.ok, true);
    assert.equal(got.rootId, "C0");
    assert.equal(got.source, "AGENTASTIC_TERMINAL_ID");
    assert.equal(got.recovery.source, "ancestor_process");
  });

  it("ancestor C1 pane still fail-closes aen-triad", () => {
    const got = resolveCodexLaunchIdentity(
      { AEN_LANE_PANES: panes },
      {
        readCommand: () => `codex AGENTASTIC_TERMINAL_ID=${C1}`,
        parentOf: () => 0,
        startPid: 7,
      },
    );
    assert.equal(got.ok, false);
    assert.match(got.error, /C1 is not a root/);
  });

  it("unrecovered Codex-replace env fail-closes", () => {
    const got = resolveCodexLaunchIdentity(
      { AEN_MESH_DB: "/tmp/db", AEN_LANE_PANES: panes },
      { readCommand: () => "codex", parentOf: () => 0, startPid: 7 },
    );
    assert.equal(got.ok, false);
    assert.match(got.error, /absent/);
  });
});

describe("resolveEndpointSubject", () => {
  it("binds the endpoint to the resolved root", () => {
    const got = resolveEndpointSubject("C0", {
      AGENTASTIC_WORKSPACE_ID: "WS",
      AGENTASTIC_TERMINAL_ID: C0,
    });
    assert.deepEqual(got, {
      ok: true,
      subject: `agentastic://WS/${C0}/C0`,
      source: "agentastic_workspace_terminal",
    });
  });

  it("rejects an endpoint for another root", () => {
    const got = resolveEndpointSubject("C0", {
      AEN_ENDPOINT_SUBJECT: "agentastic://WS/OTHER/A0",
    });
    assert.equal(got.ok, false);
    assert.match(got.error, /terminate in \/C0/);
  });

  it("fails closed when no concrete endpoint identity is available", () => {
    const got = resolveEndpointSubject("C0", {});
    assert.equal(got.ok, false);
    assert.match(got.error, /Concrete Agentastic endpoint identity/);
  });
});
