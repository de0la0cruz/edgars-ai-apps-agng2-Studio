import path from "node:path";
import { parseStrict, canonical } from "./canonical.mjs";
import { ROOT } from "./contracts.mjs";
import { readBounded } from "./refs.mjs";
import { requireThat, safeError } from "./errors.mjs";
import { binding, denyLiveEffect } from "./policy.mjs";
import { plan, runPlan, selectedPath } from "./face.mjs";
import { verifyManifest } from "./manifest.mjs";
import { inspectP6, executeP6 } from "./p6.mjs";
const BASE = {
  schema: "cerg.perimeter.face.v1",
  green: false,
  live: false,
  effects: { network: 0, filesystem: 0, core: 0 },
};
function args(raw) {
  const [command = "face", ...rest] = raw,
    flags = {};
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i];
    requireThat(
      ["--request", "--plan", "--request-id", "--integration", "--act"].includes(name) &&
        !Object.hasOwn(flags, name),
      "ARGUMENT_REJECTED",
    );
    if (name === "--act") flags[name] = true;
    else {
      requireThat(
        typeof rest[i + 1] === "string" && !rest[i + 1].startsWith("--"),
        "ARGUMENT_REJECTED",
      );
      flags[name] = rest[++i];
    }
  }
  return { command, flags };
}
function exactFlags(flags, allowed, required = []) {
  requireThat(
    Object.keys(flags).every((k) => allowed.includes(k)) &&
      required.every((k) => Object.hasOwn(flags, k)),
    "ARGUMENT_REJECTED",
  );
}
export function main(raw) {
  try {
    requireThat(Number(process.versions.node.split(".")[0]) === 24, "NODE_24_REQUIRED");
    const { command, flags } = args(raw);
    binding();
    if (command === "face") {
      exactFlags(flags, []);
      return {
        exit: 0,
        value: {
          ...BASE,
          status: "P6_PROPOSAL_PATH_READY",
          version: "1.1.0",
          commands: [
            "face",
            "doctor",
            "plan --request requests/<name>.json",
            "run --plan plans/<name>.json",
            "status --request-id <id>",
            "receipt --request-id <id>",
            "disable --integration <name>",
            "p6 --request p6/requests/<name>.json [--act]",
          ],
          persistent_or_external_act: "P6_LOCAL_CREATE_ONCE_ONLY; ALL_EXTERNAL_EFFECTS_HELD",
          fixture_names: ["apify", "obsidian", "yc-qm", "qm-tasks", "voyage"],
        },
      };
    }
    if (command === "doctor") {
      exactFlags(flags, []);
      const manifest = verifyManifest();
      const b = binding();
      for (const r of [b.owner_scope, b.blueprint])
        readBounded(path.dirname(r.path), path.basename(r.path), r);
      return {
        exit: 0,
        value: {
          ...BASE,
          status: "OFFLINE_PACKAGE_VERIFIED",
          manifest,
          core_runtime: "NOT_PROBED_OR_AUTHORIZED",
          external_adapters: "ALL_HELD",
          global_Capp0_catalog: "NOT_REPAIRED_BY_THIS_PACKAGE",
        },
      };
    }
    if (command === "plan") {
      exactFlags(flags, ["--request"], ["--request"]);
      verifyManifest();
      return { exit: 0, value: plan(flags["--request"]) };
    }
    if (command === "run") {
      exactFlags(flags, ["--plan", "--act"], ["--plan"]);
      if (flags["--act"]) denyLiveEffect();
      verifyManifest();
      selectedPath(flags["--plan"], "plans");
      return { exit: 0, value: runPlan(parseStrict(readBounded(ROOT, flags["--plan"]))) };
    }
    if (command === "p6") {
      exactFlags(flags, ["--request", "--act"], ["--request"]);
      verifyManifest();
      requireThat(/^p6\/requests\/[a-z0-9-]+\.json$/.test(flags["--request"]), "ARGUMENT_REJECTED");
      const request = parseStrict(readBounded(ROOT, flags["--request"]));
      return { exit: 0, value: flags["--act"] ? executeP6(request) : inspectP6(request) };
    }
    if (command === "status" || command === "receipt") {
      exactFlags(flags, ["--request-id"], ["--request-id"]);
      requireThat(
        /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(flags["--request-id"]),
        "ARGUMENT_REJECTED",
      );
      return {
        exit: 0,
        value: {
          ...BASE,
          status: "NOT_RECORDED_OFFLINE",
          request_id: flags["--request-id"],
          note: "Fixture evaluation is stdout-only; no durable run or external effect is inferred.",
        },
      };
    }
    if (command === "disable") {
      exactFlags(flags, ["--integration", "--act"], ["--integration"]);
      requireThat(
        Object.hasOwn(binding().adapters_enabled, flags["--integration"]),
        "ARGUMENT_REJECTED",
      );
      if (flags["--act"]) denyLiveEffect();
      return {
        exit: 0,
        value: {
          ...BASE,
          status: "ALREADY_DISABLED_NO_WRITE",
          integration: flags["--integration"],
        },
      };
    }
    requireThat(false, "COMMAND_NOT_SUPPORTED");
  } catch (e) {
    return { exit: e.exit === 3 ? 3 : 2, value: { ...BASE, status: "BLOCKED", ...safeError(e) } };
  }
}
export function cli(raw = process.argv.slice(2)) {
  const result = main(raw);
  process.stdout.write(canonical(result.value) + "\n");
  process.exitCode = result.exit;
}
