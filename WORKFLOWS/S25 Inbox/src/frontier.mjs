import { projectFor } from './projection.mjs';

export function extremities(items = []) {
  const byThread = new Map();
  for (const item of items) {
    const key = item.thread_id || item.id;
    const list = byThread.get(key) || [];
    list.push(item);
    byThread.set(key, list);
  }
  const out = [];
  for (const list of byThread.values()) {
    const children = new Set(list.filter((item) => item.parent_id).map((item) => item.parent_id));
    const tips = list.filter((item) => !children.has(item.id));
    out.push(...(tips.length ? tips : list.slice(-1)));
  }
  return out;
}

export function peekLane(items, n = 7, viewer = null) {
  return extremities(items).slice(0, n).map((item) => projectFor(viewer, item));
}
