import { ROOTS } from "./constants.js";
import { normalizeResource } from "./util.js";

const MODES = new Set(["READ", "WRITE", "EXECUTE", "CONTROL"]);
const RISKS = new Set(["LOCAL_LOW", "LOCAL_HIGH", "EXTERNAL"]);

function requiredString(value, label) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required.`);
  return value.trim();
}

export function normalizeWorkPackage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Work package must be a JSON object.");
  }
  const workflow = input.workflow || {};
  const rawOrders = Array.isArray(input.work_orders)
    ? input.work_orders
    : [{ key: "primary", ...(input.work_order || {}), waves: input.waves }];
  if (rawOrders.length === 0) throw new Error("Work package requires at least one work order.");

  const taskKeys = new Set();
  const taskLocations = new Map();
  const orderKeys = new Set();
  const normalizedOrders = rawOrders.map((workOrder, orderIndex) => {
    const orderKey = requiredString(workOrder.key || `order-${orderIndex + 1}`, "Work order key");
    if (orderKeys.has(orderKey)) throw new Error(`Duplicate work order key '${orderKey}'.`);
    orderKeys.add(orderKey);
    const waves = workOrder.waves;
    if (!Array.isArray(waves) || waves.length === 0) {
      throw new Error(`Work order '${orderKey}' requires at least one wave.`);
    }
    const workOrderReceiptQuorum = workOrder.receipt_quorum ?? 2;
    if (![1, 2].includes(workOrderReceiptQuorum)) {
      throw new Error(`Work order '${orderKey}' receipt_quorum must be 1 or 2.`);
    }
    const allocationMode = workOrder.allocation_mode || "AUTO_SAFE";
    if (!["AUTO_SAFE", "OWNER_ONLY"].includes(allocationMode)) {
      throw new Error(`Work order '${orderKey}' allocation_mode must be AUTO_SAFE or OWNER_ONLY.`);
    }
    const waveOrdinals = new Set();
    const normalizedWaves = waves.map((wave, waveIndex) => {
      const ordinal = Number.isInteger(wave.ordinal) ? wave.ordinal : waveIndex + 1;
      if (ordinal < 1) throw new Error("Wave ordinal must be positive.");
      if (waveOrdinals.has(ordinal))
        throw new Error(`Duplicate wave ordinal '${ordinal}' in work order '${orderKey}'.`);
      waveOrdinals.add(ordinal);
      if (!Array.isArray(wave.lanes) || wave.lanes.length === 0) {
        throw new Error(`Wave ${ordinal} in '${orderKey}' requires at least one lane.`);
      }
      const laneKeys = new Set();
      const lanes = wave.lanes.map((lane) => {
        const laneKey = requiredString(lane.key, `Wave ${ordinal} lane key`);
        if (laneKeys.has(laneKey))
          throw new Error(`Duplicate lane key '${laneKey}' in wave ${ordinal}.`);
        laneKeys.add(laneKey);
        return { key: laneKey, title: requiredString(lane.title || laneKey, "Lane title") };
      });
      if (!Array.isArray(wave.tasks) || wave.tasks.length === 0) {
        throw new Error(`Wave ${ordinal} in '${orderKey}' requires at least one task.`);
      }
      const tasks = wave.tasks.map((task) => {
        const key = requiredString(task.key, `Wave ${ordinal} task key`);
        if (taskKeys.has(key))
          throw new Error(`Task key '${key}' must be unique across the work package.`);
        taskKeys.add(key);
        taskLocations.set(key, { orderKey, ordinal });
        const lane = requiredString(task.lane, `Task ${key} lane`);
        if (!laneKeys.has(lane)) throw new Error(`Task '${key}' refers to unknown lane '${lane}'.`);
        const preferredRoot = task.preferred_root ?? null;
        if (preferredRoot !== null && !ROOTS.includes(preferredRoot)) {
          throw new Error(`Task '${key}' has invalid preferred_root '${preferredRoot}'.`);
        }
        const risk = task.risk || "LOCAL_LOW";
        if (!RISKS.has(risk)) throw new Error(`Task '${key}' has invalid risk '${risk}'.`);
        if (!Array.isArray(task.scopes) || task.scopes.length === 0) {
          throw new Error(`Task '${key}' requires at least one explicit custody scope.`);
        }
        const scopes = task.scopes.map((scope) => {
          const mode = String(scope.mode || "").toUpperCase();
          if (!MODES.has(mode))
            throw new Error(`Task '${key}' has invalid custody mode '${scope.mode}'.`);
          return { resource: normalizeResource(scope.resource), mode };
        });
        return {
          key,
          lane,
          title: requiredString(task.title || key, `Task ${key} title`),
          description: requiredString(
            task.description || task.title || key,
            `Task ${key} description`,
          ),
          preferred_root: preferredRoot,
          risk,
          receipt_quorum: task.receipt_quorum ?? workOrderReceiptQuorum,
          depends_on: Array.isArray(task.depends_on) ? [...new Set(task.depends_on)] : [],
          scopes,
        };
      });
      return {
        ordinal,
        title: requiredString(wave.title || `Wave ${ordinal}`, "Wave title"),
        lanes,
        tasks,
      };
    });
    return {
      key: orderKey,
      title: requiredString(workOrder.title || orderKey, "Work order title"),
      allocation_mode: allocationMode,
      receipt_quorum: workOrderReceiptQuorum,
      waves: normalizedWaves.sort((a, b) => a.ordinal - b.ordinal),
    };
  });

  const allTasks = normalizedOrders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));
  for (const task of allTasks) {
    if (![1, 2].includes(task.receipt_quorum)) {
      throw new Error(`Task '${task.key}' receipt_quorum must be 1 or 2.`);
    }
    for (const dependency of task.depends_on) {
      if (!taskKeys.has(dependency))
        throw new Error(`Task '${task.key}' depends on unknown task '${dependency}'.`);
      if (dependency === task.key) throw new Error(`Task '${task.key}' cannot depend on itself.`);
      const taskLocation = taskLocations.get(task.key);
      const dependencyLocation = taskLocations.get(dependency);
      if (
        taskLocation.orderKey === dependencyLocation.orderKey &&
        dependencyLocation.ordinal > taskLocation.ordinal
      ) {
        throw new Error(`Task '${task.key}' cannot depend on later-wave task '${dependency}'.`);
      }
    }
  }

  const ranks = criticalPathRanks(allTasks);
  for (const task of allTasks) task.critical_path_rank = ranks.get(task.key);

  return {
    workflow: {
      title: requiredString(workflow.title, "Workflow title"),
      intent: requiredString(workflow.intent, "Workflow intent"),
    },
    work_orders: normalizedOrders,
  };
}

export function criticalPathRanks(tasks) {
  const taskMap = new Map(tasks.map((task) => [task.key, task]));
  const children = new Map(tasks.map((task) => [task.key, []]));
  const indegree = new Map(tasks.map((task) => [task.key, 0]));
  for (const task of tasks) {
    for (const dependency of task.depends_on) {
      children.get(dependency).push(task.key);
      indegree.set(task.key, indegree.get(task.key) + 1);
    }
  }
  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([key]) => key);
  const topo = [];
  while (queue.length) {
    const key = queue.shift();
    topo.push(key);
    for (const child of children.get(key)) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }
  if (topo.length !== taskMap.size) throw new Error("Task dependency graph contains a cycle.");
  const rank = new Map(tasks.map((task) => [task.key, 1]));
  for (const key of topo.reverse()) {
    const childRanks = children.get(key).map((child) => rank.get(child));
    rank.set(key, childRanks.length ? 1 + Math.max(...childRanks) : 1);
  }
  return rank;
}
