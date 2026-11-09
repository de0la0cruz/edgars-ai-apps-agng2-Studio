const SECRET_PATTERN =
  /(["'](authorization|api[_-]?key|x-api-key|wf_mcp_token)["']\s*:|(^|[^\w])(authorization|api[_-]?key|x-api-key|wf_mcp_token)\s*=|\bbearer\s+[A-Za-z0-9._\-+=]{8,}|mcp\.bearer)/i;

const GATE4_HOLD_ALLOWED = Object.freeze([
  "bridge_status",
  "ping_from_cursor",
  "read_from_cursor",
  "read_cursor_ping",
  "aen_status",
]);

const GATE4_HOLD_FORBIDDEN = Object.freeze(["ping_grok", "lane_send", "lane_wave", "triad_fire"]);

const BRIDGE_ENV_KEYS = Object.freeze(["GBOTAR0_HOME", "PYTHONPATH"]);

export function wiringClaims() {
  return Object.freeze({
    terminal: "WIRED_NOT_GREEN",
    productGreen: false,
    live: false,
    path1: "HOLD",
    agng3zGenerated: false,
  });
}

export function secretHits(text) {
  if (typeof text !== "string") return [];
  return [...text.matchAll(new RegExp(SECRET_PATTERN, "gi"))].map((match) => match[0]);
}

export function assertNoSecrets(text, label = "config") {
  const hits = secretHits(text);
  if (hits.length > 0) {
    throw new Error(`${label} contains forbidden secret material: ${hits.join(", ")}`);
  }
  return true;
}

export function assertBridgeServer(server, label = "gbotar0-bridge") {
  if (!server || typeof server !== "object") {
    throw new Error(`${label} is missing`);
  }
  const command = String(server.command || "");
  if (!command.endsWith("/GbotAR0/lib/wf/.venv/bin/python")) {
    throw new Error(`${label} command is not the pinned GbotAR0 venv python`);
  }
  const args = Array.isArray(server.args) ? server.args : [];
  if (args.length !== 2 || args[0] !== "-m" || args[1] !== "bridge.stdio") {
    throw new Error(`${label} args must be exactly ["-m","bridge.stdio"]`);
  }
  const env = server.env && typeof server.env === "object" ? server.env : {};
  if (env.AEN_ROOT_ID || env.AEN_CHILD_ID) {
    throw new Error(`${label} must not carry AEN identity`);
  }
  const keys = Object.keys(env).sort();
  if (keys.join(",") !== [...BRIDGE_ENV_KEYS].sort().join(",")) {
    throw new Error(`${label} env keys must be only ${BRIDGE_ENV_KEYS.join(", ")}`);
  }
  assertNoSecrets(JSON.stringify(server), label);
  return true;
}

export function assertSharedMcpDocument(doc, label = ".mcp.json") {
  if (!doc || typeof doc !== "object" || !doc.mcpServers || typeof doc.mcpServers !== "object") {
    throw new Error(`${label} must contain mcpServers`);
  }
  assertBridgeServer(doc.mcpServers["gbotar0-bridge"], `${label} gbotar0-bridge`);
  const triad = doc.mcpServers["aen-triad"];
  if (triad?.env?.AEN_ROOT_ID === "C0") {
    throw new Error(`${label} must not hardcode AEN_ROOT_ID=C0 on a shared aen-triad server`);
  }
  assertNoSecrets(JSON.stringify(doc), label);
  return true;
}

export function classifyTool(name) {
  if (GATE4_HOLD_FORBIDDEN.includes(name)) return "GATE4_HOLD_FORBIDDEN";
  if (GATE4_HOLD_ALLOWED.includes(name)) return "GATE4_HOLD_ALLOWED";
  return "UNLISTED";
}

export function assertGate4HoldTool(name) {
  const klass = classifyTool(name);
  if (klass === "GATE4_HOLD_FORBIDDEN") {
    throw new Error(`${name} is Face/tty-inject or paste. Gate4 HOLD forbids it.`);
  }
  if (klass !== "GATE4_HOLD_ALLOWED") {
    throw new Error(`${name} is not on the Gate4 HOLD allow-list`);
  }
  return klass;
}

export { GATE4_HOLD_ALLOWED, GATE4_HOLD_FORBIDDEN, BRIDGE_ENV_KEYS, SECRET_PATTERN };
