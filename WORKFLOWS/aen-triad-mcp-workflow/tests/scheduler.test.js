import test from "node:test";
import assert from "node:assert/strict";
import { criticalPathRanks, normalizeWorkPackage } from "../src/scheduler.js";
import { resourcesOverlap, modesConflict } from "../src/util.js";

test("critical path ranks preserve parallel branches", () => {
  const tasks = [
    { key: "a", depends_on: [] },
    { key: "b", depends_on: [] },
    { key: "c", depends_on: ["a"] },
    { key: "d", depends_on: ["c", "b"] },
  ];
  const ranks = criticalPathRanks(tasks);
  assert.equal(ranks.get("a"), 3);
  assert.equal(ranks.get("b"), 2);
  assert.equal(ranks.get("c"), 2);
  assert.equal(ranks.get("d"), 1);
});

test("cycle and implicit custody are rejected", () => {
  const cyclic = {
    workflow: { title: "x", intent: "x" },
    work_order: { title: "x" },
    waves: [
      {
        ordinal: 1,
        title: "x",
        lanes: [{ key: "x", title: "x" }],
        tasks: [
          {
            key: "a",
            lane: "x",
            title: "a",
            description: "a",
            depends_on: ["b"],
            scopes: [{ resource: "fs:/a", mode: "READ" }],
          },
          {
            key: "b",
            lane: "x",
            title: "b",
            description: "b",
            depends_on: ["a"],
            scopes: [{ resource: "fs:/b", mode: "READ" }],
          },
        ],
      },
    ],
  };
  assert.throws(() => normalizeWorkPackage(cyclic), /cycle/i);
  cyclic.waves[0].tasks[0].depends_on = [];
  cyclic.waves[0].tasks[1].depends_on = [];
  cyclic.waves[0].tasks[0].scopes = [];
  assert.throws(() => normalizeWorkPackage(cyclic), /custody scope/i);
});

test("wave ordinals are unique and dependencies cannot point into a later wave", () => {
  const laterDependency = {
    workflow: { title: "waves", intent: "validate serial boundaries" },
    work_order: { title: "waves", receipt_quorum: 2 },
    waves: [
      {
        ordinal: 1,
        title: "first",
        lanes: [{ key: "a", title: "a" }],
        tasks: [
          {
            key: "early",
            lane: "a",
            title: "early",
            description: "early",
            depends_on: ["late"],
            scopes: [{ resource: "fs:/repo/early", mode: "READ" }],
          },
        ],
      },
      {
        ordinal: 2,
        title: "second",
        lanes: [{ key: "b", title: "b" }],
        tasks: [
          {
            key: "late",
            lane: "b",
            title: "late",
            description: "late",
            depends_on: [],
            scopes: [{ resource: "fs:/repo/late", mode: "READ" }],
          },
        ],
      },
    ],
  };
  assert.throws(() => normalizeWorkPackage(laterDependency), /later-wave/);
  laterDependency.waves[1].ordinal = 1;
  assert.throws(() => normalizeWorkPackage(laterDependency), /Duplicate wave ordinal/);
});

test("resource conflict rules allow only shared reads", () => {
  assert.equal(resourcesOverlap("fs:/repo/src", "fs:/repo/src/auth"), true);
  assert.equal(resourcesOverlap("fs:/repo/a", "fs:/repo/b"), false);
  assert.equal(resourcesOverlap("service:supabase", "service:supabase"), true);
  assert.equal(modesConflict("READ", "READ"), false);
  assert.equal(modesConflict("READ", "WRITE"), true);
});
