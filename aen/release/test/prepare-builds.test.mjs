import assert from "node:assert/strict";
import test from "node:test";

import { parsePrepareBuildArguments } from "../scripts/prepare-builds.mjs";

test("prepare-builds accepts only the two exact path arguments", () => {
  assert.deepEqual(parsePrepareBuildArguments(["/repository", "/private/output"]), {
    repository: "/repository",
    outputRoot: "/private/output",
  });
  for (const candidate of [
    [],
    ["/repository"],
    ["/repository", "/private/output", "extra"],
    ["", "/private/output"],
    ["/repository", ""],
    ["/repository\0other", "/private/output"],
  ]) {
    assert.throws(
      () => parsePrepareBuildArguments(candidate),
      /AEN_D1A_BUILD_PREPARE_ARGUMENTS_INVALID/u,
    );
  }
});
