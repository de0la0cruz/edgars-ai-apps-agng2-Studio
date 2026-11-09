import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "verify-module-graph.mjs",
);
const expectedModules = [
  ["github.com/cometbft/cometbft", "v1.0.1", false],
  ["github.com/cometbft/cometbft/api", "v1.0.0", false],
  ["golang.org/x/sys", "v0.46.0", false],
  ["golang.org/x/crypto", "v0.53.0", true],
  ["golang.org/x/net", "v0.55.0", true],
  ["google.golang.org/grpc", "v1.79.3", true],
];

function moduleFile() {
  return {
    Module: { Path: "github.com/de0la0cruz/agng-corpus-architect/aen/node" },
    Go: "1.25.0",
    Toolchain: "go1.25.12",
    Require: expectedModules.map(([Path, Version, Indirect]) => ({
      Path,
      Version,
      ...(Indirect ? { Indirect } : {}),
    })),
  };
}

function runVerifier(t, configure = () => {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "agng-module-graph-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const fixture = { moduleFile: moduleFile(), selectedReplacements: [] };
  configure(fixture);
  const fakeGo = path.join(directory, "go");
  writeFileSync(
    fakeGo,
    `#!/usr/bin/env node
const fixture = JSON.parse(process.env.AEN_FAKE_GO_FIXTURE);
const args = process.argv.slice(2);
if (args[0] === "version") {
  process.stdout.write("go version go1.25.12 darwin/arm64\\n");
} else if (args[0] === "env") {
  process.stdout.write(JSON.stringify({ GOENV: "", GOFLAGS: "-mod=readonly", GOWORK: "off" }));
} else if (args[0] === "mod" && args[1] === "edit" && args[2] === "-json") {
  process.stdout.write(JSON.stringify(fixture.moduleFile));
} else if (args[0] === "list") {
  const modulePath = args.at(-1);
  const requirement = fixture.moduleFile.Require.find((value) => value.Path === modulePath);
  if (!requirement) process.exit(2);
  const selected = { Path: requirement.Path, Version: requirement.Version };
  if (fixture.selectedReplacements.includes(modulePath)) {
    selected.Replace = { Path: "example.invalid/replacement", Version: "v1.0.0" };
  }
  process.stdout.write(JSON.stringify(selected));
} else {
  process.exit(2);
}
`,
    { mode: 0o700 },
  );
  chmodSync(fakeGo, 0o700);
  return spawnSync(process.execPath, [scriptPath], {
    encoding: "utf8",
    env: {
      ...process.env,
      AEN_FAKE_GO_FIXTURE: JSON.stringify(fixture),
      PATH: `${directory}${path.delimiter}${process.env.PATH ?? ""}`,
    },
  });
}

test("module graph verifier accepts only the reviewed CometBFT v1 graph", (t) => {
  const result = runVerifier(t);
  assert.equal(result.status, 0, result.stderr);
  const projection = JSON.parse(result.stdout);
  assert.equal(projection.status, "HERMETIC_MODULE_GRAPH_VERIFIED");
  assert.deepEqual(
    projection.selectedModules,
    expectedModules.map(([path, version]) => ({ path, version })),
  );
});

test("module graph verifier rejects drift in every pinned module", async (t) => {
  for (const [modulePath] of expectedModules) {
    await t.test(modulePath, (t) => {
      const result = runVerifier(t, (fixture) => {
        const requirement = fixture.moduleFile.Require.find((value) => value.Path === modulePath);
        requirement.Version = "v0.0.0";
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /AEN_NODE_MODULE_GRAPH_INVALID/u);
    });
  }
});

test("module graph verifier rejects root and selected replacements", async (t) => {
  await t.test("root replace directive", (t) => {
    const result = runVerifier(t, (fixture) => {
      fixture.moduleFile.Replace = [
        {
          Old: { Path: "github.com/cometbft/cometbft", Version: "v1.0.1" },
          New: { Path: "example.invalid/cometbft", Version: "v1.0.1" },
        },
      ];
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AEN_NODE_MODULE_GRAPH_INVALID/u);
  });

  await t.test("selected module replacement", (t) => {
    const result = runVerifier(t, (fixture) => {
      fixture.selectedReplacements.push("golang.org/x/net");
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AEN_NODE_MODULE_GRAPH_INVALID/u);
  });
});

test("module graph verifier rejects retired transport families", async (t) => {
  for (const modulePath of [
    "github.com/libp2p/go-libp2p",
    "github.com/pion/webrtc/v4",
    "github.com/quic-go/quic-go",
  ]) {
    await t.test(modulePath, (t) => {
      const result = runVerifier(t, (fixture) => {
        fixture.moduleFile.Require.push({
          Path: modulePath,
          Version: "v1.0.0",
          Indirect: true,
        });
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /retired transport module/u);
    });
  }
});

test("module graph verifier preserves the exact direct-dependency boundary", async (t) => {
  await t.test("API module made indirect", (t) => {
    const result = runVerifier(t, (fixture) => {
      fixture.moduleFile.Require.find(
        (value) => value.Path === "github.com/cometbft/cometbft/api",
      ).Indirect = true;
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AEN_NODE_MODULE_GRAPH_INVALID/u);
  });

  await t.test("unexpected direct module", (t) => {
    const result = runVerifier(t, (fixture) => {
      fixture.moduleFile.Require.push({ Path: "example.invalid/direct", Version: "v1.0.0" });
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AEN_NODE_MODULE_GRAPH_INVALID/u);
  });
});
