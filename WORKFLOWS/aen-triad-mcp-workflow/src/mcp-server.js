#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  PACKAGE_VERSION,
  PROTOCOL_VERSION,
  READINESS_GATES,
  ROOTS,
  CHILD_IDS,
} from "./constants.js";
import { Ledger } from "./ledger.js";
import { MeshService } from "./service.js";
import { resolveEndpointSubject } from "./identity.js";
import { textResult } from "./util.js";

const childId = typeof process.env.AEN_CHILD_ID === "string" ? process.env.AEN_CHILD_ID.trim() : "";
const envRoot = typeof process.env.AEN_ROOT_ID === "string" ? process.env.AEN_ROOT_ID.trim() : "";
if (!envRoot && !childId) {
  process.stderr.write("AEN_ROOT_ID/AEN_CHILD_ID absent. Fail closed: no authority (not OWNER).\n");
  process.exit(64);
}
if (childId && !CHILD_IDS.includes(childId)) {
  process.stderr.write("AEN_CHILD_ID is not an admitted child. Refusing.\n");
  process.exit(64);
}
if (envRoot && !ROOTS.includes(envRoot)) {
  process.stderr.write("AEN_ROOT_ID must be C0, A0, or G0. Refusing ambiguous root startup.\n");
  process.exit(64);
}
const rootId = childId || envRoot;
const endpointIdentity = resolveEndpointSubject(rootId, process.env);

const moduleDir = dirname(fileURLToPath(import.meta.url));
const UNIVERSAL_PROMPT = readFileSync(
  resolve(moduleDir, "../prompts/UNIVERSAL_ROOT_PROMPT.md"),
  "utf8",
);

const ledger = new Ledger();
const service = new MeshService(ledger, rootId, {
  endpointSubject: endpointIdentity.ok ? endpointIdentity.subject : null,
});
const server = new McpServer(
  {
    name: "aen-triad-mcp-workflow",
    title: "AEN Triad MCP Workflow",
    version: PACKAGE_VERSION,
    description:
      "Local-first custody, workflow, PEACH, handshake, and continuity ledger for C0/A0/G0.",
  },
  {
    instructions: UNIVERSAL_PROMPT,
    capabilities: { logging: {}, resources: {} },
  },
);

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const LOCAL_WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

function tool(name, config, handler) {
  server.registerTool(name, config, async (args) => {
    try {
      return textResult(await handler(args));
    } catch (error) {
      return textResult(
        {
          state: "REJECTED",
          tool: name,
          error: error instanceof Error ? error.message : String(error),
          protocol_version: PROTOCOL_VERSION,
        },
        true,
      );
    }
  });
}

tool(
  "aen_status",
  {
    title: "Read AEN mesh status",
    description:
      "Read triad, pair seals, W5-W8, workflows, tasks, custody, owner requests, production gates, and ledger integrity.",
    inputSchema: {
      recent_events: z.number().int().min(0).max(100).default(20),
    },
    annotations: READ_ONLY,
  },
  ({ recent_events }) => ({
    caller_root: rootId,
    ...service.status({ recentEvents: recent_events }),
  }),
);

tool(
  "aen_attest",
  {
    title: "Attest this root endpoint",
    description:
      "Two-step live-root ceremony. First omit challenge_response; then echo the issued challenge with the identical endpoint_subject.",
    inputSchema: {
      endpoint_subject: z.string().min(1).max(500),
      challenge_response: z.string().min(1).optional(),
    },
    annotations: LOCAL_WRITE,
  },
  (args) => service.attest(args),
);

tool(
  "aen_submit_work_package",
  {
    title: "Propose a workflow/work-order/wave package",
    description:
      "Validate and record a DAG-shaped package. It remains DRAFT until the owner approves the generated request.",
    inputSchema: {
      package_json: z
        .string()
        .min(2)
        .describe("JSON object following config/work-package.example.json."),
    },
    annotations: LOCAL_WRITE,
  },
  ({ package_json }) => service.submitWorkPackage(package_json),
);

tool(
  "aen_claim_task",
  {
    title: "Request scoped task custody",
    description:
      "Atomically offer one custody token per task scope if the task is DAG-ready and has no active scope conflict.",
    inputSchema: { task_id: z.string().min(1) },
    annotations: LOCAL_WRITE,
  },
  ({ task_id }) => service.claimTask(task_id),
);

tool(
  "aen_accept_custody",
  {
    title: "Accept offered custody tokens",
    description:
      "Complete the custody allocation ceremony for exact offered token IDs and an immutable acceptance subject.",
    inputSchema: {
      token_ids: z.array(z.string().min(1)).min(1),
      acceptance_subject: z.string().min(1).max(1000),
    },
    annotations: LOCAL_WRITE,
  },
  ({ token_ids, acceptance_subject }) => service.acceptCustody(token_ids, acceptance_subject),
);

tool(
  "aen_task_signal",
  {
    title: "Signal a custodial task",
    description:
      "Start, heartbeat, block, pause, resume, or fail a task for which this root holds accepted custody.",
    inputSchema: {
      task_id: z.string().min(1),
      signal: z.enum(["START", "HEARTBEAT", "BLOCK", "RESUME", "PAUSE", "FAIL"]),
      note: z.string().max(4000).optional(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ task_id, signal, note }) => service.taskSignal(task_id, signal, note),
);

tool(
  "aen_peach_publish",
  {
    title: "Publish an immutable PEACH capsule",
    description:
      "Publish canonical task-result bytes to sibling roots. This does not establish semantics or transfer custody.",
    inputSchema: {
      task_id: z.string().min(1),
      payload_json: z.string().min(2),
      kind: z.string().min(1).max(100).default("TASK_RESULT"),
    },
    annotations: LOCAL_WRITE,
  },
  ({ task_id, payload_json, kind }) => service.publish(task_id, payload_json, kind),
);

tool(
  "aen_get_publication",
  {
    title: "Read immutable publication bytes",
    description:
      "Return the exact stored bytes and digest needed for PEACH receive/verify ceremonies.",
    inputSchema: { publication_id: z.string().min(1) },
    annotations: READ_ONLY,
  },
  ({ publication_id }) => service.getPublication(publication_id),
);

tool(
  "aen_peach_receive",
  {
    title: "Record PEACH transport receipt",
    description:
      "Record receipt of a publication digest. Exact-byte verification is a separate required call.",
    inputSchema: {
      publication_id: z.string().min(1),
      payload_digest: z.string().regex(/^[a-f0-9]{64}$/),
    },
    annotations: LOCAL_WRITE,
  },
  ({ publication_id, payload_digest }) => service.peachReceive(publication_id, payload_digest),
);

tool(
  "aen_peach_verify",
  {
    title: "Verify and accept exact PEACH bytes",
    description:
      "Compare the exact payload_bytes after a RECEIVED receipt and record pair-specific VERIFIED_ACCEPTED.",
    inputSchema: {
      publication_id: z.string().min(1),
      payload_bytes: z.string(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ publication_id, payload_bytes }) => service.peachVerify(publication_id, payload_bytes),
);

tool(
  "aen_handshake_propose",
  {
    title: "Propose a pair-specific handshake",
    description:
      "Publish immutable bytes for one current-epoch pair edge; the third root is assigned as independent validator.",
    inputSchema: {
      peer_root: z.enum(ROOTS),
      endpoint_subject: z.string().min(1),
      payload_json: z.string().min(2),
    },
    annotations: LOCAL_WRITE,
  },
  ({ peer_root, endpoint_subject, payload_json }) =>
    service.proposeHandshake(peer_root, endpoint_subject, payload_json),
);

tool(
  "aen_handshake_ack",
  {
    title: "ACK pair-specific handshake bytes",
    description:
      "The non-proposing endpoint records an exact-byte ACK bound to its own endpoint subject.",
    inputSchema: {
      handshake_id: z.string().min(1),
      endpoint_subject: z.string().min(1),
      payload_bytes: z.string(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ handshake_id, endpoint_subject, payload_bytes }) =>
    service.ackHandshake(handshake_id, endpoint_subject, payload_bytes),
);

tool(
  "aen_handshake_readback",
  {
    title: "Record bilateral handshake readback",
    description:
      "Each pair endpoint independently records its own and peer endpoint subjects plus exact current bytes.",
    inputSchema: {
      handshake_id: z.string().min(1),
      own_subject: z.string().min(1),
      peer_subject: z.string().min(1),
      payload_bytes: z.string(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ handshake_id, own_subject, peer_subject, payload_bytes }) =>
    service.handshakeReadback(handshake_id, own_subject, peer_subject, payload_bytes),
);

tool(
  "aen_handshake_validate",
  {
    title: "Independently validate and seal a pair handshake",
    description:
      "Only the third root may validate matching pair readbacks, endpoint subjects, epoch/fence, and exact bytes.",
    inputSchema: {
      handshake_id: z.string().min(1),
      left_subject: z.string().min(1),
      right_subject: z.string().min(1),
      payload_bytes: z.string(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ handshake_id, left_subject, right_subject, payload_bytes }) =>
    service.validateHandshake(handshake_id, left_subject, right_subject, payload_bytes),
);

tool(
  "aen_readiness_attest",
  {
    title: "Attest W5-W8 readiness evidence",
    description:
      "Publish immutable evidence for one readiness gate. A different root must validate exact bytes.",
    inputSchema: {
      gate: z.enum(READINESS_GATES),
      evidence_json: z.string().min(2),
    },
    annotations: LOCAL_WRITE,
  },
  ({ gate, evidence_json }) => service.readinessAttest(gate, evidence_json),
);

tool(
  "aen_readiness_validate",
  {
    title: "Validate W5-W8 evidence",
    description: "A root other than the evidence origin validates the exact evidence bytes.",
    inputSchema: {
      evidence_id: z.string().min(1),
      evidence_bytes: z.string(),
    },
    annotations: LOCAL_WRITE,
  },
  ({ evidence_id, evidence_bytes }) => service.readinessValidate(evidence_id, evidence_bytes),
);

tool(
  "aen_owner_request",
  {
    title: "Create an owner authorization request",
    description:
      "Surface an authorization or intervention edge in the central owner terminal without taking the action.",
    inputSchema: {
      request_type: z.string().min(1).max(100),
      subject_type: z.string().min(1).max(100),
      subject_id: z.string().min(1).max(500),
      payload_json: z.string().min(2),
    },
    annotations: LOCAL_WRITE,
  },
  ({ request_type, subject_type, subject_id, payload_json }) =>
    service.ownerRequest(request_type, subject_type, subject_id, payload_json),
);

tool(
  "aen_request_external_action",
  {
    title: "Request a gated external action",
    description:
      "Create an owner request for AEN Cosmos, Supabase, or Netlify. This tool never signs, broadcasts, deploys, or mutates an external system.",
    inputSchema: {
      surface: z.enum(["AEN_COSMOS", "SUPABASE", "NETLIFY", "OTHER"]),
      intent: z.string().min(1).max(4000),
      evidence_json: z.string().min(2).default("{}"),
    },
    annotations: LOCAL_WRITE,
  },
  ({ surface, intent, evidence_json }) =>
    service.requestExternalAction(surface, intent, evidence_json),
);

tool(
  "aen_verify_ledger",
  {
    title: "Verify local continuity ledger",
    description:
      "Recompute every payload digest and hash-chain link from genesis to the current head.",
    inputSchema: {},
    annotations: READ_ONLY,
  },
  () => service.ledger.verifyChain(),
);

tool(
  "aen_child_write_forward",
  {
    title: "Child WRITE_FORWARD onto AEN",
    description:
      "Delegated child publishes its own update bytes. Does not create a publications row or custody token.",
    inputSchema: {
      delegation_json: z.string().min(2),
      payload_json: z.string().min(2),
      effect_class: z.string().min(1).max(100),
    },
    annotations: LOCAL_WRITE,
  },
  (args) => service.childWriteForward(args),
);

tool(
  "aen_child_update_approve",
  {
    title: "Parent-approve a child update",
    description: "Only the parent root of the child may approve. Self-approval is refused.",
    inputSchema: {
      child_event_id: z.string().min(1),
      payload_digest: z.string().regex(/^[a-f0-9]{64}$/),
    },
    annotations: LOCAL_WRITE,
  },
  (args) => service.childUpdateApprove(args),
);

server.registerResource(
  "aen-status",
  "aen://mesh/status",
  {
    title: "AEN mesh status",
    description: "Current triad and workflow snapshot",
    mimeType: "application/json",
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(service.status(), null, 2),
      },
    ],
  }),
);

server.registerResource(
  "aen-protocol",
  "aen://protocol/instructions",
  {
    title: "AEN universal root protocol",
    description: "Exact canonical prompt shared by C0, A0, and G0",
    mimeType: "text/markdown",
  },
  async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: UNIVERSAL_PROMPT }],
  }),
);

async function shutdown(signal) {
  try {
    await server.close();
  } finally {
    ledger.close();
    process.stderr.write(`AEN MCP server stopped (${signal}).\n`);
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  const transport = new StdioServerTransport();
  await server.connect(transport);
} catch (error) {
  process.stderr.write(
    `AEN MCP startup failed: ${error instanceof Error ? error.stack : String(error)}\n`,
  );
  ledger.close();
  process.exit(1);
}
