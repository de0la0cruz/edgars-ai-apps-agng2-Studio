import { describe, expect, it, vi } from "vitest";

import {
  ContinuityCliError,
  assertTsxCacheDisabled,
  parseContinuityCli,
  redactContinuityCliError,
  runContinuityCli,
  type ContinuityCliDependencies,
} from "../src/cli.js";
import { ContinuityLifecycleError, assertNode24Runtime } from "../src/lifecycle.js";

const sha = (character: string): string => character.repeat(64);

describe("continuity CLI", () => {
  it("parses the exact audit, checkpoint, and resume forms", () => {
    expect(
      parseContinuityCli(["audit", "--trigger", "STATUS_ONLY", "--reason", "OWNER_STATUS_REQUEST"]),
    ).toMatchObject({
      operation: "audit",
      triggerClass: "STATUS_ONLY",
      triggerReason: "OWNER_STATUS_REQUEST",
      objectiveId: null,
    });

    expect(
      parseContinuityCli([
        "checkpoint",
        "--objective-id",
        "RECOVERY_STATE_RECONSTRUCTION",
        "--reason",
        "OWNER_REQUESTED_HOLD",
        "--trigger",
        "PLANNED_PAUSE_CHECKPOINT",
        "--accepted-relocation-receipt-sha256",
        sha("a"),
        "--accepted-public-checkpoint-sha256",
        sha("b"),
      ]),
    ).toMatchObject({
      operation: "checkpoint",
      objectiveId: "RECOVERY_STATE_RECONSTRUCTION",
    });

    expect(
      parseContinuityCli([
        "resume",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
        "--objective-id",
        "RECOVERY_ANTIBODY_MINIMUM",
      ]),
    ).toMatchObject({
      operation: "resume",
      objectiveId: "RECOVERY_ANTIBODY_MINIMUM",
    });

    expect(
      parseContinuityCli([
        "run",
        "RECOVERY_ANTIBODY_MINIMUM",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
      ]),
    ).toMatchObject({ operation: "run", objectiveId: "RECOVERY_ANTIBODY_MINIMUM" });
  });

  it.each([
    ["unknown operation", ["inspect"]],
    [
      "unknown flag",
      ["audit", "--trigger", "STATUS_ONLY", "--reason", "OWNER_STATUS_REQUEST", "--force", "1"],
    ],
    [
      "duplicate flag",
      [
        "audit",
        "--trigger",
        "STATUS_ONLY",
        "--trigger",
        "STATUS_ONLY",
        "--reason",
        "OWNER_STATUS_REQUEST",
      ],
    ],
    ["equals syntax", ["audit", "--trigger=STATUS_ONLY", "--reason", "OWNER_STATUS_REQUEST"]],
    ["missing value", ["audit", "--trigger", "STATUS_ONLY", "--reason"]],
    [
      "positional value",
      ["audit", "--trigger", "STATUS_ONLY", "--reason", "OWNER_STATUS_REQUEST", "extra"],
    ],
    [
      "free-form objective",
      [
        "resume",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
        "--objective-id",
        "DO_WHATEVER",
      ],
    ],
    ["wrong reason", ["audit", "--trigger", "STATUS_ONLY", "--reason", "CODEX_SESSION_RESTART"]],
    [
      "historical storage trigger",
      [
        "audit",
        "--trigger",
        "OWNER_PLANNED_ICLOUD_DESKTOP_DECOUPLING",
        "--reason",
        "OWNER_DECLARED_DECOUPLING_COMPLETE",
      ],
    ],
    [
      "unimplemented release trigger",
      [
        "audit",
        "--trigger",
        "RELEASE_INTERRUPTED_RECONCILE",
        "--reason",
        "RELEASE_PROCESS_INTERRUPTED",
      ],
    ],
    [
      "legacy objective flag",
      [
        "resume",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
        "--objective",
        "RECOVERY_ANTIBODY_MINIMUM",
      ],
    ],
    [
      "unexpected interruption without occurrence",
      ["audit", "--trigger", "UNEXPECTED_INTERRUPTION", "--reason", "CODEX_SESSION_RESTART"],
    ],
    [
      "occurrence on planned trigger",
      [
        "resume",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
        "--objective-id",
        "RECOVERY_ANTIBODY_MINIMUM",
        "--occurrence-id",
        sha("c"),
      ],
    ],
    [
      "arbitrary run task",
      [
        "run",
        "AEN_D1A_CANDIDATE",
        "--trigger",
        "PLANNED_PAUSE_RESUME",
        "--reason",
        "OWNER_RETURNED",
      ],
    ],
  ])("rejects %s", (_label, argv) => {
    expect(() => parseContinuityCli(argv)).toThrow(ContinuityCliError);
  });

  it("dispatches exactly one operation", async () => {
    const audit = vi.fn().mockResolvedValue({ kind: "audit" });
    const checkpoint = vi.fn().mockResolvedValue({ kind: "checkpoint" });
    const resume = vi.fn().mockResolvedValue({ kind: "resume" });
    const run = vi.fn().mockResolvedValue({ kind: "run" });
    const dependencies = { audit, checkpoint, resume, run } as unknown as ContinuityCliDependencies;

    await runContinuityCli(
      ["audit", "--trigger", "STATUS_ONLY", "--reason", "OWNER_STATUS_REQUEST"],
      dependencies,
    );

    expect(audit).toHaveBeenCalledOnce();
    expect(checkpoint).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("requires cache-disabled TSX execution at the actual boundary", () => {
    expect(() => assertTsxCacheDisabled({})).toThrow(ContinuityCliError);
    expect(() => assertTsxCacheDisabled({ TSX_DISABLE_CACHE: "0" })).toThrow(ContinuityCliError);
    expect(() => assertTsxCacheDisabled({ TSX_DISABLE_CACHE: "1" })).not.toThrow();
  });

  it("requires the exact Node 24 runtime before mutating lifecycle entrypoints", () => {
    expect(() => assertNode24Runtime("24.9.0")).not.toThrow();
    expect(() => assertNode24Runtime("26.5.0")).toThrowError(
      expect.objectContaining({ code: "UNSUPPORTED_NODE_RUNTIME" }),
    );
  });

  it("emits error codes without messages or path-bearing details", () => {
    const redacted = redactContinuityCliError(
      new ContinuityLifecycleError("EVENT_MISMATCH", "secret body at /Users/owner/private-state"),
    );
    expect(redacted).toEqual({
      kind: "agng.continuity.cli-error.v1",
      schemaVersion: 1,
      code: "EVENT_MISMATCH",
    });
    expect(JSON.stringify(redacted)).not.toContain("/Users/");
    expect(JSON.stringify(redacted)).not.toContain("secret body");
  });
});
