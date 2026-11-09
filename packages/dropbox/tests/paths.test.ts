import { describe, expect, it } from "vitest";
import { DropboxAdapterError } from "../src/errors";
import {
  assertOutputPathContained,
  assertOutputRootSeparate,
  isDropboxPathWithin,
  joinDropboxPath,
  normalizeDropboxPath,
  normalizeDropboxPathOrId,
  toSdkDropboxPath,
} from "../src/paths";

describe("Dropbox path safety", () => {
  it("normalizes valid Unicode paths without changing meaningful whitespace", () => {
    expect(normalizeDropboxPath("/Corpus/Cafe\u0301 notes.md")).toBe("/Corpus/Café notes.md");
    expect(toSdkDropboxPath("/")).toBe("");
    expect(normalizeDropboxPathOrId("id:AbC_123-x")).toBe("id:AbC_123-x");
  });

  it.each(["", "relative", "/a/../b", "/a//b", "/a/", "/a\\b", "/a\u0000b"])(
    "rejects malformed path %j",
    (path) => {
      expect(() => normalizeDropboxPath(path)).toThrow(DropboxAdapterError);
    },
  );

  it("uses Dropbox-style case-insensitive containment", () => {
    expect(isDropboxPathWithin("/Output", "/output/Run.md")).toBe(true);
    expect(isDropboxPathWithin("/Output", "/Output-elsewhere/Run.md")).toBe(false);
    expect(assertOutputPathContained("/Output", "/OUTPUT/Run.md")).toBe("/OUTPUT/Run.md");
    expect(() => assertOutputPathContained("/Output", "/Output")).toThrow(DropboxAdapterError);
    expect(() => assertOutputPathContained("/Output", "/Source/Run.md")).toThrow(
      DropboxAdapterError,
    );
  });

  it("rejects any source/output overlap and safely joins relative paths", () => {
    expect(joinDropboxPath("/Output", "2026/run.md")).toBe("/Output/2026/run.md");
    expect(() => joinDropboxPath("/Output", "../Source/run.md")).toThrow(DropboxAdapterError);
    expect(() => assertOutputRootSeparate("/Source/Generated", ["/Source"])).toThrow(
      DropboxAdapterError,
    );
    expect(() => assertOutputRootSeparate("/Archive", ["/Archive/Source"])).toThrow(
      DropboxAdapterError,
    );
    expect(() => assertOutputRootSeparate("/Output", ["/Source"])).not.toThrow();
  });
});
