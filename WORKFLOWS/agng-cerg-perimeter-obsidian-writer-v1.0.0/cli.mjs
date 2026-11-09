import fs from "node:fs";
import path from "node:path";
import { need, dependencies, verifyManifest, packageRoot } from "./src/integrity.mjs";

// Dependency integrity is checked before dynamically importing dependency code.
try {
  need(Number(process.versions.node.split(".")[0]) === 24, "NODE_24_REQUIRED");
  const args = process.argv.slice(2), command = args.shift(), options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    need(["--act", "--binding", "--request", "--sha256", "--approval", "--approval-sha256"].includes(key)
      && !(key in options), "ARGUMENT");
    options[key] = key === "--act" ? true : args[++i];
    need(options[key] !== undefined, "ARGUMENT_VALUE");
  }
  need(["face", "inspect-target", "plan", "run"].includes(command), "COMMAND");
  need(!options["--act"] || command === "run", "ACT_ONLY_RUN");
  const allowed = {face: [], "inspect-target": ["--binding", "--sha256"],
    plan: ["--request", "--sha256"],
    run: ["--request", "--sha256", "--approval", "--approval-sha256", "--act"]};
  need(Object.keys(options).every((key) => allowed[command].includes(key)), "UNUSED_ARGUMENT");
  const dependencyProof = dependencies();
  const self = verifyManifest(packageRoot);
  const { decodeRef, hostFacts, validateBinding, callStorage, prepare, storage } = await import("./src/writer.mjs");
  const ref = (name, hash) => {
    const absolute = path.resolve(name ?? "");
    return { path: absolute, sha256: hash, bytes: fs.lstatSync(absolute).size };
  };
  let answer;
  if (command === "face") {
    answer = { terminal: "UNSELECTED_WRITER_CANDIDATE", version: "1.0.0",
      commands: ["inspect-target", "plan", "run", "run --act"],
      dependencyProof, self, green: false, live: false };
  } else if (command === "inspect-target") {
    const binding = decodeRef(ref(options["--binding"], options["--sha256"]));
    const target = validateBinding(binding, hostFacts());
    answer = callStorage({ mode: "target", target });
  } else {
    const request = decodeRef(ref(options["--request"], options["--sha256"]));
    const prepared = prepare(request);
    const approval = options["--approval"] ? ref(options["--approval"], options["--approval-sha256"]) : undefined;
    const result = storage(prepared, approval, { act: command === "run" && options["--act"] === true });
    answer = { ...result, intentSha256: prepared.intentSha256, outputSha256: prepared.outputSha256,
      contentSha256: prepared.contentSha256, outputBytes: Buffer.byteLength(prepared.output),
      resourceMeasurement: prepared.measured };
  }
  process.stdout.write(JSON.stringify(answer, null, 2) + "\n");
} catch (error) {
  // Never print candidate prose, source bodies or raw subprocess diagnostics.
  process.stdout.write(JSON.stringify({ terminal: "WRITER_HOLD", code: error.code ?? "VALIDATION_FAILED",
    green: false, live: false }) + "\n");
  process.exitCode = error.exitCode ?? (["CORE_RESULT_UNAVAILABLE", "RESOURCE_FLOOR",
    "RESOURCE_UNKNOWN_OR_STALE", "EXACT_EXECUTION_APPROVAL_REQUIRED", "EXECUTION_WINDOW_HOLD",
    "APPROVAL_EXPIRED"].includes(error.code) ? 3 : 2);
}
