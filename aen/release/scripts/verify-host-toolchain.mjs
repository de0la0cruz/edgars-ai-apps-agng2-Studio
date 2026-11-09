#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  writeSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { fail, printFailureAndExit, readStableRegularFile, sha256 } from "./lib.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const DOCKER_CLI_LINK = "/usr/local/bin/docker";
const DOCKER_CLI_REAL = "/Applications/Docker.app/Contents/Resources/bin/docker";
const BUILDX_PLUGIN_REAL = "/Applications/Docker.app/Contents/Resources/cli-plugins/docker-buildx";
const GO_CLI_LINK = "/opt/homebrew/opt/go@1.25/bin/go";
const GO_CLI_REAL = "/opt/homebrew/Cellar/go@1.25/1.25.12/libexec/bin/go";
const GO_ROOT = "/opt/homebrew/Cellar/go@1.25/1.25.12/libexec";
const DOCKER_CLI_SHA256 = "3faaaf3fa0844deb6a22a997280940f02b486cca9833e6bdb72cbc9fff91ab34";
const BUILDX_PLUGIN_SHA256 = "1573e8ed089b7e6e476e762f0d8c0aa278c901fd3ee45010830473623b88f7b4";
const GO_CLI_SHA256 = "fd2fe020dabae8911e8748918672e15fce589e05f14eb25b401a12b20dd4872f";
const DOCKER_VERSION = "Docker version 29.6.1, build 8900f1d";
const BUILDX_VERSION =
  "github.com/docker/buildx v0.35.0-desktop.2 b554ce1decd8b509893b1e7c6227eabfb923d094";
const GO_VERSION = "go version go1.25.12 darwin/arm64";
const CONTEXT_NAME = "desktop-linux";
const CONTEXT_DIRECTORY = sha256(Buffer.from(CONTEXT_NAME, "utf8"));
const EXPECTED_SERVER = {
  desktop: "Docker Desktop 4.82.0 (233772)",
  version: "29.6.1",
  apiVersion: "1.55",
  minimumApiVersion: "1.40",
  os: "linux",
  architecture: "arm64",
  gitCommit: "8ec5ab3",
  goVersion: "go1.26.4",
  engineBuildTime: "2026-06-26T11:39:58.000000000+00:00",
  daemonId: "3cdcc488-ecfb-4586-b77e-b6a69953c806",
  daemonName: "docker-desktop",
  securityOptions: ["name=seccomp,profile=builtin", "name=cgroupns"],
};
export const BUILDKIT_IMAGE =
  "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783";

function ownerIdentity() {
  const owner = os.userInfo();
  if (
    typeof process.getuid !== "function" ||
    typeof process.getgid !== "function" ||
    process.getuid() !== owner.uid ||
    process.getgid() !== owner.gid ||
    realpathSync(owner.homedir) !== owner.homedir
  ) {
    fail("AEN_D1A_HOST_IDENTITY_INVALID", "effective process identity differs from the OS owner");
  }
  const home = lstatSync(owner.homedir, { bigint: true });
  if (
    !home.isDirectory() ||
    home.isSymbolicLink() ||
    home.uid !== BigInt(owner.uid) ||
    (home.mode & 0o022n) !== 0n
  ) {
    fail("AEN_D1A_HOST_IDENTITY_INVALID", "OS owner home is not owner-controlled");
  }
  return owner;
}

function assertOwnerFile(filePath, expectedRealPath, expectedSha256, owner) {
  if (realpathSync(filePath) !== expectedRealPath) {
    fail("AEN_D1A_HOST_TOOLCHAIN_INVALID", `${filePath} resolves outside its reviewed identity`);
  }
  const captured = readStableRegularFile(expectedRealPath);
  if (
    captured.stat.uid !== BigInt(owner.uid) ||
    (captured.stat.mode & 0o022n) !== 0n ||
    sha256(captured.body) !== expectedSha256
  ) {
    fail("AEN_D1A_HOST_TOOLCHAIN_INVALID", `${expectedRealPath} differs from its reviewed bytes`);
  }
  return captured.body;
}

function socketIdentity(owner) {
  const socketPath = path.join(owner.homedir, ".docker/run/docker.sock");
  const socket = lstatSync(socketPath, { bigint: true });
  if (
    !socket.isSocket() ||
    socket.isSymbolicLink() ||
    socket.uid !== BigInt(owner.uid) ||
    (socket.mode & 0o022n) !== 0n
  ) {
    fail("AEN_D1A_DOCKER_SOCKET_INVALID", "Docker Desktop socket is not owner-controlled");
  }
  return {
    path: socketPath,
    device: socket.dev.toString(),
    inode: socket.ino.toString(),
    changeTimeNs: socket.ctimeNs.toString(),
    uid: owner.uid,
    gid: Number(socket.gid),
    mode: (socket.mode & 0o777n).toString(8).padStart(4, "0"),
  };
}

function mkdirPrivate(directory) {
  mkdirSync(directory, { mode: 0o700 });
  const stat = lstatSync(directory, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077n) !== 0n) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", `${directory} is not an owner-private directory`);
  }
}

function writeExclusive(filePath, body, mode) {
  mkdirSync(path.dirname(filePath), { mode: 0o700, recursive: true });
  const descriptor = openSync(
    filePath,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
    mode,
  );
  try {
    let offset = 0;
    while (offset < body.length) {
      const written = writeSync(descriptor, body, offset, body.length - offset);
      if (written <= 0) {
        fail("AEN_D1A_HOST_RUNTIME_INVALID", `could not materialize ${filePath}`);
      }
      offset += written;
    }
  } finally {
    closeSync(descriptor);
  }
}

function contextBody(socketPath) {
  return Buffer.from(
    `${JSON.stringify({
      Name: CONTEXT_NAME,
      Metadata: {},
      Endpoints: { docker: { Host: `unix://${socketPath}`, SkipTLSVerify: false } },
    })}\n`,
    "utf8",
  );
}

export function hostRuntimePaths(root) {
  const runtimeRoot = path.resolve(root);
  const home = path.join(runtimeRoot, "home");
  return {
    root: runtimeRoot,
    dockerCli: path.join(runtimeRoot, "bin/docker"),
    home,
    dockerConfig: path.join(home, ".docker"),
    buildxConfig: path.join(home, ".docker/buildx"),
    buildxPlugin: path.join(home, ".docker/cli-plugins/docker-buildx"),
    contextMetadata: path.join(home, ".docker/contexts/meta", CONTEXT_DIRECTORY, "meta.json"),
  };
}

function fixedDockerEnvironment(paths) {
  return {
    PATH: "/usr/bin:/bin",
    HOME: paths.home,
    LANG: "C",
    LC_ALL: "C",
    DOCKER_CONFIG: paths.dockerConfig,
    BUILDX_CONFIG: paths.buildxConfig,
    BUILDX_METADATA_PROVENANCE: "max",
    BUILDX_METADATA_WARNINGS: "true",
  };
}

function dockerOutput(paths, args) {
  try {
    return execFileSync(paths.dockerCli, args, {
      encoding: "utf8",
      env: fixedDockerEnvironment(paths),
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    fail("AEN_D1A_HOST_TOOLCHAIN_INVALID", `private Docker ${args.join(" ")} failed`);
  }
}

function serverProjection(version, info) {
  const engine = version.Server?.Components?.find((component) => component?.Name === "Engine");
  return {
    desktop: version.Server?.Platform?.Name,
    version: version.Server?.Version,
    apiVersion: version.Server?.ApiVersion,
    minimumApiVersion: version.Server?.MinAPIVersion,
    os: version.Server?.Os,
    architecture: version.Server?.Arch,
    gitCommit: version.Server?.GitCommit,
    goVersion: version.Server?.GoVersion,
    engineBuildTime: version.Server?.BuildTime,
    engineComponent: engine
      ? {
          version: engine.Version,
          gitCommit: engine.Details?.GitCommit,
          architecture: engine.Details?.Arch,
          os: engine.Details?.Os,
        }
      : null,
    daemonId: info.ID,
    daemonName: info.Name,
    daemonOs: info.OSType,
    daemonArchitecture: info.Architecture,
    daemonVersion: info.ServerVersion,
    securityOptions: info.SecurityOptions,
  };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map((entry) => canonical(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  }
  return value;
}

function verifyPrivateDockerRuntime(paths, owner, expectedSocket) {
  const docker = readStableRegularFile(paths.dockerCli);
  const buildx = readStableRegularFile(paths.buildxPlugin);
  const context = readStableRegularFile(paths.contextMetadata);
  if (
    docker.stat.uid !== BigInt(owner.uid) ||
    buildx.stat.uid !== BigInt(owner.uid) ||
    context.stat.uid !== BigInt(owner.uid) ||
    (docker.stat.mode & 0o077n) !== 0n ||
    (buildx.stat.mode & 0o077n) !== 0n ||
    (context.stat.mode & 0o077n) !== 0n ||
    sha256(docker.body) !== DOCKER_CLI_SHA256 ||
    sha256(buildx.body) !== BUILDX_PLUGIN_SHA256 ||
    !context.body.equals(contextBody(expectedSocket.path))
  ) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "private Docker executors differ from reviewed bytes");
  }
  const dockerVersion = dockerOutput(paths, ["--version"]);
  const buildxVersion = dockerOutput(paths, ["buildx", "version"]);
  const endpoint = dockerOutput(paths, [
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
    CONTEXT_NAME,
  ]);
  const version = JSON.parse(
    dockerOutput(paths, ["--context", CONTEXT_NAME, "version", "--format", "{{json .}}"]),
  );
  const info = JSON.parse(
    dockerOutput(paths, ["--context", CONTEXT_NAME, "info", "--format", "{{json .}}"]),
  );
  const server = serverProjection(version, info);
  const expectedServerProjection = {
    ...EXPECTED_SERVER,
    engineComponent: {
      version: EXPECTED_SERVER.version,
      gitCommit: EXPECTED_SERVER.gitCommit,
      architecture: EXPECTED_SERVER.architecture,
      os: EXPECTED_SERVER.os,
    },
    daemonOs: EXPECTED_SERVER.os,
    daemonArchitecture: "aarch64",
    daemonVersion: EXPECTED_SERVER.version,
  };
  if (
    dockerVersion !== DOCKER_VERSION ||
    buildxVersion !== BUILDX_VERSION ||
    endpoint !== `unix://${expectedSocket.path}` ||
    JSON.stringify(canonical(server)) !== JSON.stringify(canonical(expectedServerProjection))
  ) {
    fail("AEN_D1A_HOST_TOOLCHAIN_INVALID", "Docker client, Buildx, context, or server differs");
  }
  return { dockerVersion, buildxVersion, endpoint, server };
}

function materializeDockerRuntime(runtimeRoot, owner, socket) {
  if (existsSync(runtimeRoot)) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "private host runtime path already exists");
  }
  mkdirPrivate(runtimeRoot);
  const paths = hostRuntimePaths(runtimeRoot);
  const dockerBody = assertOwnerFile(DOCKER_CLI_LINK, DOCKER_CLI_REAL, DOCKER_CLI_SHA256, owner);
  const buildxBody = assertOwnerFile(
    path.join(owner.homedir, ".docker/cli-plugins/docker-buildx"),
    BUILDX_PLUGIN_REAL,
    BUILDX_PLUGIN_SHA256,
    owner,
  );
  writeExclusive(paths.dockerCli, dockerBody, 0o700);
  writeExclusive(paths.buildxPlugin, buildxBody, 0o700);
  writeExclusive(paths.contextMetadata, contextBody(socket.path), 0o600);
  mkdirSync(paths.buildxConfig, { mode: 0o700, recursive: true });
  return { paths, observed: verifyPrivateDockerRuntime(paths, owner, socket) };
}

function fixedGoEnvironment(extra = {}) {
  const allowed = new Set([
    "GO111MODULE",
    "GOFLAGS",
    "GOMODCACHE",
    "GOPROXY",
    "GOSUMDB",
    "GOTOOLCHAIN",
    "GOWORK",
  ]);
  if (Object.keys(extra).some((key) => !allowed.has(key))) {
    fail("AEN_D1A_TRUSTED_GO_INVALID", "unrecognized Go environment override");
  }
  return {
    PATH: "/usr/bin:/bin",
    HOME: "/nonexistent",
    LANG: "C",
    LC_ALL: "C",
    GOENV: "off",
    GOROOT: GO_ROOT,
    GOTOOLCHAIN: "local",
    ...extra,
  };
}

export function runVerifiedGo(args, { cwd, environment = {} } = {}) {
  const owner = ownerIdentity();
  const body = assertOwnerFile(GO_CLI_LINK, GO_CLI_REAL, GO_CLI_SHA256, owner);
  const directory = mkdtempSync(path.join(os.tmpdir(), "agng-aen-go-exec-"));
  const executable = path.join(directory, "go");
  try {
    writeExclusive(executable, body, 0o700);
    const output = execFileSync(executable, args, {
      cwd,
      encoding: "utf8",
      env: fixedGoEnvironment(environment),
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { output, sha256: sha256(body), sourcePath: GO_CLI_REAL };
  } catch {
    fail("AEN_D1A_TRUSTED_GO_INVALID", `verified Go ${args[0] ?? "command"} failed`);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

export function prepareVerifiedHostRuntime(outputRoot) {
  const owner = ownerIdentity();
  const socket = socketIdentity(owner);
  const runtimeRoot = path.join(path.resolve(outputRoot), "host-runtime");
  try {
    const runtime = materializeDockerRuntime(runtimeRoot, owner, socket);
    const goVersion = runVerifiedGo(["version"]).output.trim();
    if (goVersion !== GO_VERSION) {
      fail("AEN_D1A_TRUSTED_GO_INVALID", `trusted Go identity is ${goVersion}`);
    }
    return {
      paths: runtime.paths,
      environment: fixedDockerEnvironment(runtime.paths),
      receipt: hostReceipt(owner, socket, runtime.observed, goVersion),
    };
  } catch (error) {
    rmSync(runtimeRoot, { force: true, recursive: true });
    throw error;
  }
}

export function verifyPreparedHostRuntime(prepared) {
  if (!prepared?.paths?.root || !prepared?.receipt) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "prepared host runtime identity is incomplete");
  }
  const owner = ownerIdentity();
  const socket = socketIdentity(owner);
  const expectedPaths = hostRuntimePaths(prepared.paths.root);
  if (JSON.stringify(prepared.paths) !== JSON.stringify(expectedPaths)) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "prepared host runtime paths are noncanonical");
  }
  const observed = verifyPrivateDockerRuntime(expectedPaths, owner, socket);
  const goVersion = runVerifiedGo(["version"]).output.trim();
  const receipt = hostReceipt(owner, socket, observed, goVersion);
  if (JSON.stringify(receipt) !== JSON.stringify(prepared.receipt)) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "prepared host runtime identity changed");
  }
  return receipt;
}

function hostReceipt(owner, socket, observed, goVersion) {
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.host-toolchain.v1",
    status: "OWNER_PRIVATE_EXECUTORS_AND_SERVER_VERIFIED",
    hostOwner: {
      username: owner.username,
      uid: owner.uid,
      gid: owner.gid,
      home: owner.homedir,
    },
    dockerCli: {
      sourcePath: DOCKER_CLI_REAL,
      version: observed.dockerVersion,
      sha256: DOCKER_CLI_SHA256,
    },
    buildxPlugin: {
      sourcePath: BUILDX_PLUGIN_REAL,
      version: observed.buildxVersion,
      sha256: BUILDX_PLUGIN_SHA256,
    },
    goToolchain: { sourcePath: GO_CLI_REAL, version: goVersion, sha256: GO_CLI_SHA256 },
    buildkitImage: BUILDKIT_IMAGE,
    dockerContext: {
      name: CONTEXT_NAME,
      endpoint: observed.endpoint,
      socket,
      explicitInEveryBuilderCommand: true,
    },
    dockerServer: observed.server,
    executionPolicy: {
      ownerPrivateByteCopies: true,
      osDerivedHome: true,
      fixedEnvironment: true,
      mutableSourcePathsExecuted: false,
    },
    activationAuthority: "NONE",
  };
}

export function verifyHostToolchain() {
  const owner = ownerIdentity();
  const socket = socketIdentity(owner);
  const directory = mkdtempSync(path.join(os.tmpdir(), "agng-aen-docker-exec-"));
  try {
    const runtime = materializeDockerRuntime(path.join(directory, "runtime"), owner, socket);
    const goVersion = runVerifiedGo(["version"]).output.trim();
    if (goVersion !== GO_VERSION) {
      fail("AEN_D1A_TRUSTED_GO_INVALID", `trusted Go identity is ${goVersion}`);
    }
    return hostReceipt(owner, socket, runtime.observed, goVersion);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    process.stdout.write(`${JSON.stringify(verifyHostToolchain(), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
