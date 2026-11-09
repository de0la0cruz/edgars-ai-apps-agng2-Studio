import readline from "node:readline";
import { Ledger } from "./ledger.js";
import { MeshService } from "./service.js";

const ESC = "\u001b[";
const color = {
  reset: `${ESC}0m`,
  cyan: `${ESC}36m`,
  green: `${ESC}32m`,
  yellow: `${ESC}33m`,
  red: `${ESC}31m`,
  dim: `${ESC}2m`,
  bold: `${ESC}1m`,
};

function paint(value, tone) {
  return `${color[tone] || ""}${value}${color.reset}`;
}

function stateTone(state) {
  if (["GREEN", "ATTESTED", "SEALED", "SUCCEEDED", "COMPLETE", "APPROVED"].includes(state))
    return "green";
  if (["NOT_GREEN", "FAILED", "DEAD", "RED", "REVOKED"].includes(state)) return "red";
  return "yellow";
}

function clip(value, width) {
  const text = String(value ?? "");
  return text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text;
}

export function renderSnapshot(snapshot, ui = {}) {
  const width = Math.max(80, ui.width || 120);
  const lines = [];
  lines.push(
    `${paint("AEN TRIAD OWNER CONTROL TERMINAL", "bold")}  protocol=${snapshot.protocol_version}  epoch=${snapshot.epoch.epoch_id}/${snapshot.epoch.fence}`,
  );
  lines.push("═".repeat(Math.min(width, 140)));
  lines.push(
    `Triad ${paint(snapshot.triad.state, stateTone(snapshot.triad.state))}  ` +
      `Ledger ${paint(snapshot.ledger.valid ? "VALID" : "INVALID", snapshot.ledger.valid ? "green" : "red")} ` +
      `seq=${snapshot.ledger.head_seq} head=${String(snapshot.ledger.head_hash).slice(0, 16)}…  ` +
      `Chain=${paint(snapshot.chain.mode, snapshot.chain.mode === "COSMOS_LIVE" ? "green" : "yellow")}`,
  );
  if (snapshot.triad.reasons.length)
    lines.push(`Why NOT_GREEN: ${snapshot.triad.reasons.join(" | ")}`);
  lines.push("");
  lines.push(paint("ROOTS / PAIR SEALS", "cyan"));
  lines.push(
    snapshot.triad.roots
      .map(
        (root) =>
          `${root.root_id}:${paint(root.current_at_audit_time ? "CURRENT" : root.status, stateTone(root.current_at_audit_time ? "GREEN" : root.status))}`,
      )
      .join("   "),
  );
  lines.push(
    snapshot.triad.pairs
      .map(
        (pair) =>
          `${pair.pair}:${paint(pair.state, stateTone(pair.state))}[validator=${pair.validator_root}]`,
      )
      .join("   "),
  );
  lines.push(
    snapshot.triad.readiness
      .map((gate) => `${gate.gate.replace("_", " ")}:${paint(gate.state, stateTone(gate.state))}`)
      .join("   "),
  );
  lines.push("");
  lines.push(paint(`OWNER REQUESTS (${snapshot.pending_owner_requests.length})`, "cyan"));
  if (!snapshot.pending_owner_requests.length) lines.push(paint("  none", "dim"));
  snapshot.pending_owner_requests.slice(0, 8).forEach((request, index) => {
    const selected = ui.focus === "requests" && index === ui.requestIndex;
    lines.push(
      `${selected ? paint("▶", "yellow") : " "} ${request.request_id}  ${request.request_type}  ` +
        `${request.requested_by} → ${request.subject_type}/${clip(request.subject_id, 34)}`,
    );
  });
  lines.push("");
  lines.push(paint(`WORKFLOWS (${snapshot.workflows.length})`, "cyan"));
  if (!snapshot.workflows.length) lines.push(paint("  none", "dim"));
  snapshot.workflows.slice(0, 8).forEach((workflow, index) => {
    const selected = ui.focus === "workflows" && index === ui.workflowIndex;
    lines.push(
      `${selected ? paint("▶", "yellow") : " "} ${workflow.workflow_id}  ` +
        `${paint(workflow.status, stateTone(workflow.status)).padEnd(18)} ${clip(workflow.title, 52)} ` +
        `${workflow.status_reason ? `— ${clip(workflow.status_reason, 30)}` : ""}`,
    );
  });
  lines.push("");
  lines.push(paint(`LANES (${snapshot.lanes.length})`, "cyan"));
  if (!snapshot.lanes.length) lines.push(paint("  none", "dim"));
  snapshot.lanes.slice(0, 10).forEach((lane, index) => {
    const selected = ui.focus === "lanes" && index === ui.laneIndex;
    lines.push(
      `${selected ? paint("▶", "yellow") : " "} ${lane.lane_id}  ${paint(lane.status, stateTone(lane.status)).padEnd(18)} ${clip(lane.title, 48)} ` +
        `${lane.status_reason ? `— ${clip(lane.status_reason, 36)}` : ""}`,
    );
  });
  lines.push("");
  lines.push(
    paint(
      `ACTIVE TASKS (${snapshot.active_tasks.length}) / CUSTODY (${snapshot.custody.length})`,
      "cyan",
    ),
  );
  snapshot.active_tasks.slice(0, 10).forEach((task, index) => {
    const selected = ui.focus === "tasks" && index === ui.taskIndex;
    lines.push(
      `${selected ? paint("▶", "yellow") : " "} W${task.wave_ordinal} r${task.critical_path_rank} ${paint(task.status, stateTone(task.status))} ` +
        `${task.preferred_root || "ANY"} ${task.task_id} ${clip(task.title, 52)}`,
    );
  });
  const stale = snapshot.custody.filter((token) => token.recovery_required);
  if (stale.length)
    lines.push(
      paint(
        `  ${stale.length} custody token(s) expired; recovery ceremony required. No auto-eviction occurred.`,
        "red",
      ),
    );
  lines.push("");
  lines.push(paint("EXTERNAL SURFACES", "cyan"));
  lines.push(
    Object.entries(snapshot.external_surfaces)
      .map(([surface, value]) => `${surface}:${paint(value.state, stateTone(value.state))}`)
      .join("   "),
  );
  lines.push("");
  if (ui.armed) {
    const seconds = Math.max(0, Math.ceil((ui.armed.expires - Date.now()) / 1000));
    lines.push(
      paint(`ARMED: ${ui.armed.label}. Press y within ${seconds}s to confirm; Esc cancels.`, "red"),
    );
  } else if (ui.message) {
    lines.push(paint(ui.message, ui.messageTone || "yellow"));
  }
  lines.push(
    paint(
      "Tab focus · ↑/↓ select · request: a approve, x reject · workflow/lane/task: o open, p pause, d dead · y confirm · r refresh · q quit",
      "dim",
    ),
  );
  return lines.map((line) => clip(line, width + 80)).join("\n");
}

export async function startTui({ databasePath, once = false } = {}) {
  const ledger = new Ledger(databasePath);
  const service = new MeshService(ledger, "OWNER");
  if (once || !process.stdin.isTTY || !process.stdout.isTTY) {
    process.stdout.write(
      `${renderSnapshot(service.status(), { width: process.stdout.columns || 120 })}\n`,
    );
    ledger.close();
    return;
  }

  const ui = {
    focus: "requests",
    requestIndex: 0,
    workflowIndex: 0,
    laneIndex: 0,
    taskIndex: 0,
    armed: null,
    message: null,
  };
  let stopped = false;
  let snapshot = service.status();
  const refresh = () => {
    snapshot = service.status();
    ui.requestIndex = Math.min(
      ui.requestIndex,
      Math.max(0, snapshot.pending_owner_requests.length - 1),
    );
    ui.workflowIndex = Math.min(ui.workflowIndex, Math.max(0, snapshot.workflows.length - 1));
    ui.laneIndex = Math.min(ui.laneIndex, Math.max(0, snapshot.lanes.length - 1));
    ui.taskIndex = Math.min(ui.taskIndex, Math.max(0, snapshot.active_tasks.length - 1));
    if (ui.armed && ui.armed.expires < Date.now()) ui.armed = null;
    process.stdout.write(
      `${ESC}2J${ESC}H${renderSnapshot(snapshot, { ...ui, width: process.stdout.columns || 120 })}`,
    );
  };
  const arm = (action) => {
    ui.armed = { ...action, expires: Date.now() + 10_000 };
    ui.message = null;
    refresh();
  };
  const executeArmed = () => {
    if (!ui.armed || ui.armed.expires < Date.now()) return;
    const action = ui.armed;
    ui.armed = null;
    try {
      if (action.kind === "request") {
        service.ownerDecide(action.id, action.decision, {
          scope: "owner_tui",
          reason: "Confirmed in owner TUI",
        });
      } else if (action.kind === "workflow") {
        service.setWorkflowState(action.id, action.state, "Confirmed in owner TUI");
      } else if (action.kind === "lane") {
        service.setLaneState(action.id, action.state, "Confirmed in owner TUI");
      } else if (action.kind === "task") {
        service.setTaskState(action.id, action.state, "Confirmed in owner TUI");
      }
      ui.message = `${action.label} completed.`;
      ui.messageTone = "green";
    } catch (error) {
      ui.message = error.message;
      ui.messageTone = "red";
    }
    refresh();
  };

  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.write(`${ESC}?25l`);
  const timer = setInterval(refresh, 1000);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write(`${color.reset}${ESC}?25h${ESC}2J${ESC}H`);
    ledger.close();
  };

  process.stdin.on("keypress", (_value, key) => {
    if ((key.ctrl && key.name === "c") || key.name === "q") return stop();
    if (key.name === "escape") {
      ui.armed = null;
      return refresh();
    }
    if (key.name === "tab") {
      const focuses = ["requests", "workflows", "lanes", "tasks"];
      ui.focus = focuses[(focuses.indexOf(ui.focus) + 1) % focuses.length];
      return refresh();
    }
    if (key.name === "up") {
      if (ui.focus === "requests") ui.requestIndex = Math.max(0, ui.requestIndex - 1);
      else if (ui.focus === "workflows") ui.workflowIndex = Math.max(0, ui.workflowIndex - 1);
      else if (ui.focus === "lanes") ui.laneIndex = Math.max(0, ui.laneIndex - 1);
      else ui.taskIndex = Math.max(0, ui.taskIndex - 1);
      return refresh();
    }
    if (key.name === "down") {
      if (ui.focus === "requests")
        ui.requestIndex = Math.min(snapshot.pending_owner_requests.length - 1, ui.requestIndex + 1);
      else if (ui.focus === "workflows")
        ui.workflowIndex = Math.min(snapshot.workflows.length - 1, ui.workflowIndex + 1);
      else if (ui.focus === "lanes")
        ui.laneIndex = Math.min(snapshot.lanes.length - 1, ui.laneIndex + 1);
      else ui.taskIndex = Math.min(snapshot.active_tasks.length - 1, ui.taskIndex + 1);
      return refresh();
    }
    if (key.name === "r") return refresh();
    if (key.name === "y") return executeArmed();
    if (ui.focus === "requests") {
      const request = snapshot.pending_owner_requests[ui.requestIndex];
      if (!request) return;
      if (key.name === "a") {
        return arm({
          kind: "request",
          id: request.request_id,
          decision: "APPROVE",
          label: `APPROVE ${request.request_id}`,
        });
      }
      if (key.name === "x") {
        return arm({
          kind: "request",
          id: request.request_id,
          decision: "REJECT",
          label: `REJECT ${request.request_id}`,
        });
      }
    } else if (ui.focus === "workflows") {
      const workflow = snapshot.workflows[ui.workflowIndex];
      if (!workflow) return;
      const nextState = { o: "OPEN", p: "PAUSED", d: "DEAD" }[key.name];
      if (nextState) {
        return arm({
          kind: "workflow",
          id: workflow.workflow_id,
          state: nextState,
          label: `SET ${workflow.workflow_id} ${nextState}`,
        });
      }
    } else if (ui.focus === "lanes") {
      const lane = snapshot.lanes[ui.laneIndex];
      if (!lane) return;
      const nextState = { o: "OPEN", p: "PAUSED", d: "DEAD" }[key.name];
      if (nextState)
        return arm({
          kind: "lane",
          id: lane.lane_id,
          state: nextState,
          label: `SET ${lane.lane_id} ${nextState}`,
        });
    } else {
      const task = snapshot.active_tasks[ui.taskIndex];
      if (!task) return;
      const nextState = { o: "OPEN", p: "PAUSED", d: "DEAD" }[key.name];
      if (nextState)
        return arm({
          kind: "task",
          id: task.task_id,
          state: nextState,
          label: `SET ${task.task_id} ${nextState}`,
        });
    }
  });
  refresh();
  await new Promise((resolve) => process.stdin.once("end", resolve));
  stop();
}
