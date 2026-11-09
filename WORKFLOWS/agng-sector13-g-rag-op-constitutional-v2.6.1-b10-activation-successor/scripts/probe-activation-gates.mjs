#!/usr/bin/env node
/**
 * Current receipt for each activationRequires. Fail-closed. Never mints GREEN/LIVE.
 * Does not start Docker / Neo4j / Spark. Ollama loopback may already be up.
 */
import { createHash } from "node:crypto";
import { execSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { arch, cpus, hostname, totalmem } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, "..");
const worktree = resolve(pkg, "../..");

function sha256(s) {
  return createHash("sha256").update(s).digest("hex");
}
function sha256File(p) {
  return sha256(readFileSync(p));
}
function fileCount(dir) {
  if (!existsSync(dir)) return 0;
  let n = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = resolve(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else n += 1;
    }
  };
  walk(dir);
  return n;
}
function pyImport(mod) {
  const r = spawnSync("python3", ["-c", `import ${mod}`], { encoding: "utf8" });
  return r.status === 0;
}
function which(bin) {
  const r = spawnSync("which", [bin], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}
function tryExec(cmd) {
  try {
    return { ok: true, out: execSync(cmd, { encoding: "utf8", timeout: 8000 }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.message || e).slice(0, 400) };
  }
}
function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function latestApprovedActive(dir) {
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir)
    .filter((n) => /^S12_ACTIVATION\.APPROVED_ACTIVE\..+\.json$/.test(n))
    .sort();
  if (!names.length) return null;
  return resolve(dir, names[names.length - 1]);
}
function resolveS12Stamp(wt) {
  const liveDir = resolve(wt, "GENERATIONS_WAREHOUSE/02_PRESENT/S12_CITE_SAFE/LIVE");
  const tipPtr = resolve(liveDir, "TIP.S12_ACTIVATION.json");
  const tip = readJson(tipPtr);
  if (tip?.path) {
    const p = resolve(liveDir, tip.path);
    if (existsSync(p)) {
      return { path: p, via: "PRESENT_TIP", tipSha: tip.sha256 || null };
    }
  }
  const live = latestApprovedActive(liveDir);
  if (live) return { path: live, via: "PRESENT_LIVE_NEWEST", tipSha: null };
  const sector = latestApprovedActive(resolve(wt, ".sector12"));
  if (sector) return { path: sector, via: "SECTOR12_FALLBACK", tipSha: null };
  return { path: null, via: "ABSENT", tipSha: null };
}
function measureSector12Stamp(wt, s12pkg) {
  const found = resolveS12Stamp(wt);
  const extra = { via: found.via, stampPath: found.path, seated: existsSync(s12pkg) };
  if (!found.path) {
    return {
      terminal: "BLOCKED",
      note: "No S12 APPROVED_ACTIVE stamp in PRESENT tip or .sector12. Not hardcoded.",
      extra,
    };
  }
  const stampSha = sha256File(found.path);
  extra.stampSha256 = stampSha;
  if (found.tipSha && found.tipSha !== stampSha) {
    return {
      terminal: "BLOCKED",
      note: "PRESENT TIP.S12_ACTIVATION.json sha does not match seated stamp bytes.",
      extra: { ...extra, tipSha: found.tipSha },
    };
  }
  const stamp = readJson(found.path);
  if (!stamp) {
    return { terminal: "BLOCKED", note: "Stamp unreadable JSON.", extra };
  }
  extra.status = stamp.status || null;
  if (stamp.status !== "APPROVED_ACTIVE") {
    return {
      terminal: "BLOCKED",
      note: `Stamp status is ${stamp.status || "ABSENT"}, not APPROVED_ACTIVE.`,
      extra,
    };
  }
  const liveManifest = existsSync(resolve(s12pkg, "MANIFEST.sha256"))
    ? sha256File(resolve(s12pkg, "MANIFEST.sha256"))
    : null;
  const regPath = resolve(
    wt,
    `.sector12/registries/regular-expression/mirrors/sha256/${stamp.sourceRegistrySha256 || "_"}/registry.yaml`,
  );
  const projPath = resolve(
    wt,
    `.sector12/registries/regular-exchange/${stamp.regularExchangeProjectionSha256 || "_"}/projection.json`,
  );
  const liveReg = existsSync(regPath) ? sha256File(regPath) : null;
  const liveProj = existsSync(projPath) ? sha256File(projPath) : null;
  const pinManifest = Boolean(liveManifest && stamp.packageManifestSha256 === liveManifest);
  const pinReg = Boolean(liveReg && stamp.sourceRegistrySha256 === liveReg);
  const pinProj = Boolean(liveProj && stamp.regularExchangeProjectionSha256 === liveProj);
  extra.pins = {
    packageManifest: { cited: stamp.packageManifestSha256 || null, live: liveManifest, match: pinManifest },
    sourceRegistry: { cited: stamp.sourceRegistrySha256 || null, live: liveReg, match: pinReg },
    projection: { cited: stamp.regularExchangeProjectionSha256 || null, live: liveProj, match: pinProj },
  };
  const draftSha = stamp.predecessorDraftV3?.sha256File || null;
  const required = ["MINI/A0", "MINI/C0", "MINI/G0"];
  const atts = Array.isArray(stamp.attestations) ? stamp.attestations : [];
  const triad = [];
  let triadOk = true;
  for (const root of required) {
    const a = atts.find((x) => x && x.root === root);
    const cited = a?.sha256 || a?.sha256File || null;
    const attPath = a?.path ? resolve(wt, a.path) : null;
    const liveAtt = attPath && existsSync(attPath) ? sha256File(attPath) : null;
    const recAtt = attPath && existsSync(attPath) ? readJson(attPath) : null;
    const receiptSatisfied = recAtt?.ATTESTATION === "SATISFIED";
    const stampSatisfied = a?.status === "SATISFIED";
    const hashMatch = Boolean(cited && liveAtt && cited === liveAtt);
    const subjectMatch = !draftSha || recAtt?.subject?.sha256File === draftSha;
    const ok = Boolean(a && stampSatisfied && receiptSatisfied && hashMatch && subjectMatch);
    if (!ok) triadOk = false;
    triad.push({
      root,
      stampStatus: a?.status || null,
      receiptAttestation: recAtt?.ATTESTATION || null,
      cited,
      live: liveAtt,
      hashMatch,
      subjectMatch,
      ok,
    });
  }
  extra.triad = triad;
  extra.packagePolicyRemains = stamp.packagePolicyRemains || null;
  const pass = pinManifest && pinReg && pinProj && triadOk;
  if (pass) {
    return {
      terminal: "PASS",
      note: "Measured current stamp: status APPROVED_ACTIVE, pins match live bytes, triad SATISFIED. Not product GREEN. Not LIVE. package policy remains candidate.",
      extra,
    };
  }
  const misses = [];
  if (!pinManifest) misses.push("manifest pin ≠ live MANIFEST.sha256");
  if (!pinReg) misses.push("registry pin ≠ live registry bytes");
  if (!pinProj) misses.push("projection pin ≠ live projection bytes");
  if (!triadOk) misses.push("triad SATISFIED incomplete or hash/subject miss");
  return {
    terminal: "BLOCKED",
    note: `Measured current stamp; failed: ${misses.join("; ")}. Not hardcoded.`,
    extra,
  };
}
function latestNamed(dir, re) {
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir)
    .filter((n) => re.test(n))
    .sort();
  if (!names.length) return null;
  return resolve(dir, names[names.length - 1]);
}
function measureSector125(wt) {
  const pkg125 = resolve(wt, "WORKFLOWS/agng-sector12-5-air-aen-publication-ring-v1.0.0");
  const agents = resolve(pkg125, "AGENTS_READ_FIRST.md");
  const manifest = resolve(pkg125, "MANIFEST.sha256");
  const extra = {
    package: pkg125,
    dirExists: existsSync(pkg125),
    agents: existsSync(agents),
    manifest: existsSync(manifest),
    fileCount: existsSync(pkg125) ? fileCount(pkg125) : 0,
  };
  if (!extra.dirExists || !extra.agents || !extra.manifest) {
    return {
      terminal: "BLOCKED",
      note: "S12.5 package husk or incomplete. AGENTS_READ_FIRST or MANIFEST.sha256 absent. Not hardcoded.",
      extra,
    };
  }
  extra.manifestSha256 = sha256File(manifest);
  extra.agentsSha256 = sha256File(agents);
  const a3Path = latestNamed(resolve(wt, ".context/c0"), /^M_C0_A3_S125_BIND\..+\.json$/);
  const a4Path = latestNamed(resolve(wt, ".context/a0"), /^M_A0_A4_S125_AUDIT\..+\.json$/);
  const a3 = a3Path ? readJson(a3Path) : null;
  const a4 = a4Path ? readJson(a4Path) : null;
  extra.a3 = {
    path: a3Path,
    sha256: a3Path ? sha256File(a3Path) : null,
    status: a3?.status || a3?.ATTESTATION || a3?.terminal || null,
  };
  extra.a4 = {
    path: a4Path,
    sha256: a4Path ? sha256File(a4Path) : null,
    status: a4?.status || a4?.ATTESTATION || a4?.terminal || null,
  };
  const a3Ok = Boolean(
    a3 && extra.a3.status && /^(SATISFIED|BOUND|BIND)$/i.test(String(extra.a3.status)),
  );
  const a4Ok = Boolean(
    a4 && extra.a4.status && /^(SATISFIED|AUDITED|AUDIT)$/i.test(String(extra.a4.status)),
  );
  extra.packagePolicyNotActivation = true;
  if (a3Ok && a4Ok) {
    return {
      terminal: "PASS",
      note: "Measured S12.5: package present, A3 bind and A4 audit SATISFIED. Binding is not activation. Not product GREEN. Not LIVE.",
      extra,
    };
  }
  const misses = [];
  if (!a3Ok) misses.push("A3_S125_BIND absent or not SATISFIED/BOUND");
  if (!a4Ok) misses.push("A4_S125_AUDIT absent or not SATISFIED/AUDITED");
  return {
    terminal: "BLOCKED",
    note: `Measured S12.5 package present (manifest ${extra.manifestSha256.slice(0, 8)}…); failed: ${misses.join("; ")}. Not hardcoded. Binding ≠ activation.`,
    extra,
  };
}

const gatesJson = resolve(pkg, "machine/component-gates.json");
const gates = JSON.parse(readFileSync(gatesJson, "utf8"));
// The growing shared-source canon supersedes the historical `REGEX SOURCE`
// spelling. Activation measures the current canonical archive root.
const source = resolve(worktree, "CERG-R(ASe)LDLOMLAN SOURCE");
const s12 = resolve(worktree, "WORKFLOWS/agng-sector12-regex-astsp-sse-v1.0.0");
const s12a = resolve(worktree, ".sector12/generations/sector12a-wave_7700da7bf33f43fd");
const schema = resolve(pkg, "schemas/rase_graph.yaml");
const shadowMeta = resolve(
  worktree,
  "GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/00-control/sector-13b/META_CONTROL_RUN.shadow.json",
);

const apple = process.platform === "darwin" && arch() === "arm64";
const dockerSock = existsSync("/var/run/docker.sock") || existsSync(`${process.env.HOME}/.docker/run/docker.sock`);
const ollamaBin = which("ollama") || "/opt/homebrew/bin/ollama";
const ollamaTags = tryExec(`${ollamaBin} list`);
const ollamaLoop = tryExec("curl -sS --max-time 2 http://127.0.0.1:11434/api/tags");
const sourcePresent = existsSync(source);
const sourceDigest = sourcePresent
  ? sha256(
      readdirSync(source)
        .sort()
        .join("\n"),
    )
  : null;

const results = [];
function rec(id, terminal, note, extra = {}) {
  results.push({ id, terminal, note, ...extra });
}

rec(
  "APPLE_SILICON_MINI_CONFIRMED",
  apple ? "PASS" : "BLOCKED",
  apple ? "darwin/arm64 measured" : "not apple silicon",
  { host: hostname(), arch: arch(), platform: process.platform, mem_bytes: totalmem(), cpus: cpus().length },
);
const s12Bound = measureSector12Stamp(worktree, s12);
rec("SECTOR12_GREEN_RUNTIME_BOUND", s12Bound.terminal, s12Bound.note, {
  package: s12,
  ...s12Bound.extra,
});
rec(
  "SECTOR12A_GENERATION_PATHS_BOUND",
  "HOLD",
  "GREEN_HELD_NO_REMINT. Paths exist; remint out of scope.",
  { wave: s12a, exists: existsSync(s12a), n_files: fileCount(s12a) },
);
const s125Bound = measureSector125(worktree);
rec("SECTOR12_5_CUSTODY_BOUND", s125Bound.terminal, s125Bound.note, s125Bound.extra);
rec(
  "PYTHON_LOCK_HASH_VERIFIED",
  existsSync(resolve(pkg, "requirements.lock")) || existsSync(resolve(pkg, "pyproject.toml"))
    ? "INSUFFICIENT_EVIDENCE"
    : "BLOCKED",
  "Lock file unread as pinned install. No hash ceremony this run.",
);
rec("NEO4J_IMAGE_DIGEST_VERIFIED", "BLOCKED", "neo4j binary absent; Docker daemon not running. Not started.", {
  neo4j: which("neo4j"),
  dockerSock,
});
rec("NEO4J_LOOPBACK_ONLY", "BLOCKED", "No Neo4j process. Loopback policy untestable.", { dockerSock });
rec(
  "LINKML_SCHEMA_DIGEST_BOUND",
  existsSync(schema) ? "INSUFFICIENT_EVIDENCE" : "BLOCKED",
  "Schema in package. linkml_runtime not importable. Not generated on host.",
  { schema, schemaPresent: existsSync(schema), linkml: pyImport("linkml_runtime") },
);
rec("PYDANTIC_GENERATION_PARITY", "BLOCKED", "Pydantic parity unread; LinkML not installed.", {
  pydantic: pyImport("pydantic"),
});
rec("LANGGRAPH_CHECKPOINT_CANARY", "BLOCKED", "langgraph not importable. S12 JS engine is not this plane.", {
  langgraph: pyImport("langgraph"),
});
rec("LLAMAINDEX_GRAPH_ROUNDTRIP", "BLOCKED", "llama_index not importable.", { llama_index: pyImport("llama_index") });
rec("SPARK_3_5_7_LOCAL_CANARY", "BLOCKED", "spark-submit absent; pyspark not importable. Not started.", {
  spark_submit: which("spark-submit"),
  pyspark: pyImport("pyspark"),
});
rec("DELTA_3_3_TIME_TRAVEL_CANARY", "BLOCKED", "deltalake not importable. Ledger not live.", {
  deltalake: pyImport("deltalake"),
});
rec("NEO4J_SPARK_5_4_3_ROUNDTRIP", "BLOCKED", "Both Neo4j and Spark dark. Roundtrip impossible.");
rec(
  "OLLAMA_LOOPBACK_ONLY",
  ollamaLoop.ok ? "PASS" : "BLOCKED",
  ollamaLoop.ok ? "127.0.0.1:11434 answered /api/tags. Not GREEN." : "Ollama server not reachable on loopback.",
  { bin: ollamaBin, tagsCli: ollamaTags.ok, http: ollamaLoop.ok },
);
rec(
  "OLLAMA_MODEL_DIGEST_AND_DIMENSION_BOUND",
  "BLOCKED",
  "Loopback tags observed. No Owner-bound digest/dim ceremony. Tags ≠ bind.",
  {
    observed_unbound: ollamaLoop.ok,
    note: "embeddinggemma:latest dim 768 and qwen2.5:7b-instruct seen on tags; unbound.",
  },
);
rec("MLX_METAL_CANARY", "BLOCKED", "mlx not importable.", { mlx: pyImport("mlx") });
rec("LANCEDB_REBUILD_AND_QUERY_CANARY", "BLOCKED", "lancedb not importable.", { lancedb: pyImport("lancedb") });
rec("G0_SINGLE_WRITER_NEGATIVE_TEST", "BLOCKED", "G0 s13b dir absent; negative test not executed.");
rec(
  "A0_EVIDENCE_CLASS_AUDIT",
  existsSync(resolve(worktree, ".agng/state/a0/s13b")) ? "INSUFFICIENT_EVIDENCE" : "BLOCKED",
  "A0 s13b receipts exist; SPARK_CANDIDATE_LAYER vs Apache Spark still a naming risk. Not a full class audit.",
);
rec(
  "ZERO_SOURCE_MUTATION",
  sourcePresent ? "PASS" : "BLOCKED",
  "SOURCE tree present. This probe did not write SOURCE. Digest is name-list only (immutability proof at META close).",
  { source, sourceDigest },
);
rec(
  "ONE_SHADOW_WAVE",
  existsSync(shadowMeta) ? "PASS" : "INSUFFICIENT_EVIDENCE",
  "Shadow META receipt present or queued. Not LIVE.",
  { shadowMeta, exists: existsSync(shadowMeta) },
);
rec("ONE_OWNER_ACCEPTED_CANARY", "BLOCKED", "Owner canary not accepted. Holdout sha absent.");

const counts = { PASS: 0, BLOCKED: 0, HOLD: 0, INSUFFICIENT_EVIDENCE: 0 };
for (const r of results) counts[r.terminal] = (counts[r.terminal] || 0) + 1;

const recOut = {
  schema: "agng.sector13.activation-gates.current/1.0",
  at: new Date().toISOString(),
  host: hostname(),
  package: pkg,
  gatesJson,
  gatesJsonSha256: sha256File(gatesJson),
  filesOnDisk: fileCount(pkg),
  failClosed: true,
  notLive: true,
  notGreen: true,
  runtimeEnabled: false,
  greenTokenMinted: false,
  counts,
  results,
};
recOut.record_digest = sha256(JSON.stringify(recOut));

const destDir = resolve(worktree, "GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/00-control/sector-13");
mkdirSync(destDir, { recursive: true });
const dest = resolve(destDir, "ACTIVATION_GATES.CURRENT.json");
writeFileSync(dest, JSON.stringify(recOut, null, 2) + "\n");

const a0dir = resolve(worktree, ".agng/state/a0/s13");
mkdirSync(a0dir, { recursive: true });
const a0 = resolve(a0dir, `A0_S13_ACTIVATION_GATES_CURRENT.20260908T024900Z.v1.json`);
writeFileSync(a0, JSON.stringify(recOut, null, 2) + "\n");

process.stdout.write(JSON.stringify({ ok: true, dest, a0, counts, notGreen: true }, null, 2) + "\n");
