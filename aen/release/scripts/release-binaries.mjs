const NODE_COMPILED_DEPENDENCY_PROFILE = Object.freeze([
  "github.com/cometbft/cometbft",
  "github.com/cometbft/cometbft/api",
  "golang.org/x/crypto",
  "golang.org/x/net",
  "golang.org/x/sys",
  "google.golang.org/grpc",
]);

const PROCESS_PROBE_COMPILED_DEPENDENCY_PROFILE = Object.freeze(["golang.org/x/sys"]);

export const RELEASE_BINARIES = Object.freeze([
  Object.freeze({
    name: "aend",
    package: "./cmd/aend",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend",
    compiledDependencyProfile: NODE_COMPILED_DEPENDENCY_PROFILE,
    buildIdFile: "go-build-id.txt",
    packagesFile: "go-packages.json",
    versionFile: "go-version-m.txt",
  }),
  Object.freeze({
    name: "aen-process-probe",
    package: "./cmd/aen-process-probe",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-process-probe",
    compiledDependencyProfile: PROCESS_PROBE_COMPILED_DEPENDENCY_PROFILE,
    buildIdFile: "aen-process-probe.go-build-id.txt",
    packagesFile: "aen-process-probe.go-packages.json",
    versionFile: "aen-process-probe.go-version-m.txt",
  }),
  Object.freeze({
    name: "aen-provision",
    package: "./cmd/aen-provision",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-provision",
    compiledDependencyProfile: NODE_COMPILED_DEPENDENCY_PROFILE,
    buildIdFile: "aen-provision.go-build-id.txt",
    packagesFile: "aen-provision.go-packages.json",
    versionFile: "aen-provision.go-version-m.txt",
  }),
]);

export const RELEASE_BINARY_NAMES = Object.freeze(RELEASE_BINARIES.map(({ name }) => name));
export const RELEASE_BINARY_PACKAGES = Object.freeze(
  RELEASE_BINARIES.map(({ package: packageName }) => packageName),
);
export const RELEASE_HELPER_BINARIES = Object.freeze(RELEASE_BINARIES.slice(1));

export const RELEASE_BINARY_OUTPUTS = Object.freeze(
  RELEASE_BINARIES.flatMap(({ name, buildIdFile, packagesFile, versionFile }) => [
    name,
    `${name}.sha256`,
    buildIdFile,
    packagesFile,
    versionFile,
  ]).sort(),
);

export const RELEASE_LANE_SUBJECT_OUTPUTS = Object.freeze(
  [
    ...RELEASE_BINARY_OUTPUTS,
    "compile-binding.v1.json",
    "go-mod-edit.json",
    "go-modules.json",
  ].sort(),
);

export function releaseBinary(name) {
  const binary = RELEASE_BINARIES.find((entry) => entry.name === name);
  if (!binary) throw new TypeError(`unknown D1A release binary ${name}`);
  return binary;
}
