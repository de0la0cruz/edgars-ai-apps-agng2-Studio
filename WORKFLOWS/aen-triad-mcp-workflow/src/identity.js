import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { CHILD_IDS, ROOTS } from "./constants.js";

export const DEFAULT_LANE_PANES = resolve(
  homedir(),
  "Desktop/GbotAR0/state/router/LANE_PANES.json",
);

function trim(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function resolveEndpointSubject(rootId, env = process.env) {
  const explicit = trim(env.AEN_ENDPOINT_SUBJECT || env.AGENTASTIC_ENDPOINT_SUBJECT);
  if (explicit) {
    if (!explicit.endsWith(`/${rootId}`)) {
      return {
        ok: false,
        code: 64,
        error: `Configured endpoint_subject does not terminate in /${rootId}. Refusing attestation.`,
      };
    }
    return { ok: true, subject: explicit, source: "explicit_endpoint_subject" };
  }

  const workspace = trim(env.AGENTASTIC_WORKSPACE_ID);
  const terminal = trim(env.AGENTASTIC_TERMINAL_ID);
  if (!workspace || !terminal) {
    return {
      ok: false,
      code: 64,
      error:
        "Concrete Agentastic endpoint identity is unavailable. Set AEN_ENDPOINT_SUBJECT or provide AGENTASTIC_WORKSPACE_ID and AGENTASTIC_TERMINAL_ID; refusing attestation.",
    };
  }
  return {
    ok: true,
    subject: `agentastic://${workspace}/${terminal}/${rootId}`,
    source: "agentastic_workspace_terminal",
  };
}

export function laneForPane(terminalId, mapPath) {
  const pane = trim(terminalId).toUpperCase();
  const path = trim(mapPath) || DEFAULT_LANE_PANES;
  if (!pane || !existsSync(path)) return "";
  const map = JSON.parse(readFileSync(path, "utf8"));
  for (const [lane, rec] of Object.entries(map.lanes || {})) {
    if (trim(rec?.pane).toUpperCase() === pane) return lane;
  }
  return "";
}

export function resolveServerIdentity(env = process.env) {
  const childId = trim(env.AEN_CHILD_ID);
  const rawRoot = trim(env.AEN_ROOT_ID);
  const envRoot = ROOTS.includes(rawRoot) ? rawRoot : "";
  const mapPath = trim(env.AEN_LANE_PANES) || DEFAULT_LANE_PANES;
  const paneLane = laneForPane(env.AGENTASTIC_TERMINAL_ID, mapPath);

  if (childId) {
    if (!CHILD_IDS.includes(childId)) {
      return { ok: false, code: 64, error: "AEN_CHILD_ID is not an admitted child. Refusing." };
    }
    return { ok: true, rootId: childId, source: "AEN_CHILD_ID", paneLane };
  }

  if (paneLane) {
    if (ROOTS.includes(paneLane)) {
      return { ok: true, rootId: paneLane, source: "AGENTASTIC_TERMINAL_ID", paneLane };
    }
    return {
      ok: false,
      code: 64,
      error: `Pane lane ${paneLane} is not a root. Use AEN_CHILD_ID. Refusing aen-triad root startup.`,
      paneLane,
    };
  }

  if (envRoot) {
    return { ok: true, rootId: envRoot, source: "AEN_ROOT_ID", paneLane: "" };
  }

  if (rawRoot) {
    return {
      ok: false,
      code: 64,
      error: "AEN_ROOT_ID must be C0, A0, or G0. Refusing ambiguous root startup.",
    };
  }

  return {
    ok: false,
    code: 64,
    error: "AEN_ROOT_ID/AEN_CHILD_ID absent. Fail closed: no authority (not OWNER).",
  };
}
