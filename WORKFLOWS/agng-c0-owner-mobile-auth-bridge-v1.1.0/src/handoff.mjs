import { existsSync, lstatSync } from "node:fs";
import { mkdir, readFile, open } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, fsyncDirectory, publishNoClobber, sha256 } from "./canonical.mjs";
import { HANDOFF_FLAGS } from "./constants.mjs";
import { assertNoSymlinkComponents, parseStrictJson } from "./security.mjs";

export function routeTargets(route) {
  switch (route) {
    case "":
    case "ROUTE:C0": return [];
    case "ROUTE:A0": return ["A0"];
    case "ROUTE:G0": return ["G0"];
    case "ROUTE:A1": return ["A1"];
    case "ROUTE:TRIAD": return ["A0", "G0"];
    case "ROUTE:A0,G0": return ["A0", "G0"];
    case "ROUTE:A0,A1": return ["A0", "A1"];
    default: throw new Error("Unsupported admitted route.");
  }
}

export function handoffClass(target) {
  if (target === "A0") return "C0_TO_A0_OWNER_MOBILE_ROUTED_HANDOFF";
  if (target === "G0") return "C0_TO_G0_OWNER_MOBILE_ROUTED_HANDOFF";
  if (target === "A1") return "C0_TO_A1_OWNER_MOBILE_ROUTED_HANDOFF";
  throw new Error("Unknown handoff target.");
}

export function buildHandoff({ request, requestSha256, response, responseSha256, decisionPayload, signedDecision, signedDecisionSha256, rootTrustSha256, target, admissionContextSha256 }) {
  return {
    schemaVersion: "1.1",
    documentClass: response.route === "ROUTE:TRIAD" ? "C0_TO_TRIAD_OWNER_MOBILE_ROUTED_HANDOFF" : handoffClass(target),
    protocol: request.protocol,
    requestId: request.requestId,
    correlationId: request.requestId,
    originEndpoint: `agentastic://${request.agentasticInstanceId}/${request.leadTerminalId}/C0`,
    accountableRoot: "C0",
    recipientEndpoint: target,
    effectClass: request.effectClass,
    ownerMobileTerminal: decisionPayload.terminal,
    route: response.route,
    subjectSummary: request.subjectSummary,
    subjectSha256: request.subjectSha256,
    targetScopeSha256: request.targetScopeSha256,
    exactTarget: request.exactTarget,
    aenRequestId: request.aenRequestId,
    a1PenBinding: request.a1 || null,
    a1PenBindingSha256: request.a1 ? sha256(canonicalJson(request.a1)) : null,
    responseBody: response.body,
    responseBodySha256: decisionPayload.bodySha256,
    mobileDecisionProof: {
      signedDecision,
      signedDecisionSha256,
      signerPublicKeySha256: signedDecision.signerPublicKeySha256,
      rootTrustSha256,
      verificationRequiredBeforeClassification: true,
    },
    artifacts: {
      requestSha256,
      responseSha256,
      signedDecisionSha256,
      rootTrustSha256,
      admissionContextSha256,
    },
    externalEffectStillRequires: [
      "fresh aen_status and current custody",
      "all exact surface E-gates",
      "interactive untagged Owner TUI approval when applicable",
      "independent readback",
    ],
    modifiedBytesRequireNewRequest: response.status === "MODIFIED" && /^(?:AEN_|NETLIFY_|SUPABASE_)/.test(request.effectClass),
    ...HANDOFF_FLAGS,
  };
}

export async function publishHandoff(configuration, target, handoff) {
  const base = target === "A1"
    ? resolve(configuration.paths.runtimeRoot, "outbox/a1")
    : resolve(configuration.paths.worktree, configuration.host.inboxes[target]);
  assertNoSymlinkComponents(configuration.paths.worktree, base);
  await mkdir(base, { recursive: true, mode: 0o700 });
  if (lstatSync(base).isSymbolicLink()) throw new Error("HANDOFF_BASE_SYMLINK_FORBIDDEN");
  const directory = resolve(base, handoff.requestId);
  const bytes = canonicalJson(handoff);
  const digest = sha256(bytes);
  if (existsSync(directory)) {
    const existing = await readFile(resolve(directory, "handoff.v1.json"));
    const ready = await readFile(resolve(directory, ".ready"), "utf8").catch(() => "");
    if (sha256(existing) === digest && ready.trim() === digest) return { target, directory, sha256: digest, idempotent: true };
    throw new Error("HANDOFF_DESTINATION_CONFLICT");
  }
  await mkdir(directory, { mode: 0o700 });
  await publishNoClobber(resolve(directory, "handoff.v1.json"), bytes);
  await publishNoClobber(resolve(directory, "handoff.v1.sha256"), `${digest}  handoff.v1.json\n`);
  await publishNoClobber(resolve(directory, ".ready"), `${digest}\n`);
  await fsyncDirectory(directory);
  return { target, directory, sha256: digest, idempotent: false };
}

export async function appendAgentasticPointer(configuration, handoffResult, target) {
  const relativePath = configuration.host.agentasticInboxes[target];
  if (!relativePath) throw new Error(`No Agentastic inbox binding for ${target}.`);
  const inbox = resolve(configuration.paths.worktree, relativePath);
  assertNoSymlinkComponents(configuration.paths.worktree, inbox);
  const marker = `AGNG_OWNER_MOBILE:${handoffResult.sha256}`;
  if (existsSync(inbox)) {
    const existing = await readFile(inbox, "utf8");
    if (existing.includes(marker)) return { target, inbox, idempotent: true };
  } else await mkdir(resolve(inbox, ".."), { recursive: true, mode: 0o700 });
  const line = `\n<!-- ${marker} -->\nOwner-mobile referential handoff only: request=${handoffResult.directory.split("/").at(-1)} target=${target} ready=${handoffResult.directory}/.ready sha256=${handoffResult.sha256} semanticOutcomeEstablished=false custodyTransferred=false\n`;
  const handle = await open(inbox, "a", 0o600);
  try {
    await handle.write(line);
    await handle.sync();
  } finally {
    await handle.close();
  }
  return { target, inbox, idempotent: false };
}
