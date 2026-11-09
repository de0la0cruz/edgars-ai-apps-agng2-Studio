import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const nodeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const environment = {
  ...process.env,
  GOENV: "off",
  GOFLAGS: "-mod=readonly",
  GOTOOLCHAIN: "local",
  GOWORK: "off",
  LANG: "C",
  LC_ALL: "C",
};

function fail(code, detail) {
  process.stderr.write(`${code}: ${detail}\n`);
  process.exit(1);
}

function go(args) {
  try {
    return execFileSync("go", args, {
      cwd: nodeRoot,
      encoding: "utf8",
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    fail("AEN_NODE_MODULE_GRAPH_INVALID", `go ${args.join(" ")} failed`);
  }
}

const version = go(["version"]);
if (!/^go version go1\.25\.12 (?:darwin|linux)\/(?:amd64|arm64)$/u.test(version)) {
  fail("AEN_NODE_GO_TOOLCHAIN_INVALID", `unexpected Go identity: ${version}`);
}

const environmentProjection = JSON.parse(go(["env", "-json", "GOENV", "GOWORK", "GOFLAGS"]));
if (
  JSON.stringify(environmentProjection) !==
  JSON.stringify({ GOENV: "", GOFLAGS: "-mod=readonly", GOWORK: "off" })
) {
  fail("AEN_NODE_GO_ENVIRONMENT_INVALID", "module isolation variables are not exact");
}

const expectedModules = new Map([
  ["github.com/cometbft/cometbft", "v1.0.1"],
  ["github.com/cometbft/cometbft/api", "v1.0.0"],
  ["golang.org/x/sys", "v0.46.0"],
  ["golang.org/x/crypto", "v0.53.0"],
  ["golang.org/x/net", "v0.55.0"],
  ["google.golang.org/grpc", "v1.79.3"],
]);
const expectedDirectModules = new Map([...expectedModules].slice(0, 3));
const retiredTransportModulePrefixes = [
  "github.com/libp2p",
  "github.com/pion",
  "github.com/quic-go",
];

let moduleFile;
try {
  moduleFile = JSON.parse(go(["mod", "edit", "-json"]));
} catch {
  fail("AEN_NODE_MODULE_GRAPH_INVALID", "go.mod did not return canonical JSON");
}
const requirements = Array.isArray(moduleFile.Require) ? moduleFile.Require : [];
const requirementVersions = new Map();
for (const requirement of requirements) {
  if (
    typeof requirement?.Path !== "string" ||
    typeof requirement.Version !== "string" ||
    requirementVersions.has(requirement.Path)
  ) {
    fail("AEN_NODE_MODULE_GRAPH_INVALID", "go.mod requirements are not canonical and unique");
  }
  requirementVersions.set(requirement.Path, requirement.Version);
  if (
    retiredTransportModulePrefixes.some(
      (prefix) => requirement.Path === prefix || requirement.Path.startsWith(`${prefix}/`),
    )
  ) {
    fail(
      "AEN_NODE_MODULE_GRAPH_INVALID",
      `retired transport module ${requirement.Path} remains selected`,
    );
  }
}
const directRequirements = requirements.filter((requirement) => requirement.Indirect !== true);
const directVersions = new Map(
  directRequirements.map((requirement) => [requirement.Path, requirement.Version]),
);
if (
  moduleFile.Module?.Path !== "github.com/de0la0cruz/agng-corpus-architect/aen/node" ||
  moduleFile.Go !== "1.25.0" ||
  moduleFile.Toolchain !== "go1.25.12" ||
  directRequirements.length !== expectedDirectModules.size ||
  directVersions.size !== expectedDirectModules.size ||
  [...expectedDirectModules].some(
    ([modulePath, expectedVersion]) => directVersions.get(modulePath) !== expectedVersion,
  ) ||
  [...expectedModules].some(
    ([modulePath, expectedVersion]) => requirementVersions.get(modulePath) !== expectedVersion,
  ) ||
  (Array.isArray(moduleFile.Replace)
    ? moduleFile.Replace.length !== 0
    : moduleFile.Replace != null) ||
  (Array.isArray(moduleFile.Exclude)
    ? moduleFile.Exclude.length !== 0
    : moduleFile.Exclude != null) ||
  (Array.isArray(moduleFile.Retract)
    ? moduleFile.Retract.length !== 0
    : moduleFile.Retract != null) ||
  (Array.isArray(moduleFile.Tool) ? moduleFile.Tool.length !== 0 : moduleFile.Tool != null) ||
  (Array.isArray(moduleFile.Ignore) ? moduleFile.Ignore.length !== 0 : moduleFile.Ignore != null)
) {
  fail(
    "AEN_NODE_MODULE_GRAPH_INVALID",
    "go.mod does not pin the reviewed CometBFT v1 and security dependency contract",
  );
}
const selectedModules = [];

for (const [modulePath, expectedVersion] of expectedModules) {
  let selected;
  try {
    selected = JSON.parse(go(["list", "-mod=readonly", "-m", "-json", modulePath]));
  } catch {
    fail("AEN_NODE_MODULE_GRAPH_INVALID", `${modulePath} did not return canonical JSON`);
  }
  if (
    selected.Path !== modulePath ||
    selected.Version !== expectedVersion ||
    selected.Main === true ||
    selected.Replace !== undefined
  ) {
    fail(
      "AEN_NODE_MODULE_GRAPH_INVALID",
      `${modulePath} is not selected at ${expectedVersion} without replacement`,
    );
  }
  selectedModules.push({ path: modulePath, version: expectedVersion });
}

process.stdout.write(
  `${JSON.stringify(
    {
      schemaVersion: 1,
      kind: "agng.aen.node.module-graph-verification.v1",
      status: "HERMETIC_MODULE_GRAPH_VERIFIED",
      goVersion: "1.25.12",
      goEnvironment: {
        GOENV: "off",
        GOFLAGS: "-mod=readonly",
        GOTOOLCHAIN: "local",
        GOWORK: "off",
      },
      selectedModules,
      activationAuthority: "NONE",
    },
    null,
    2,
  )}\n`,
);
