import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const sourceRoot = resolve(import.meta.dirname, "../src");
const staticImportPattern = /(?:from\s+|import\s*)["']([^"']+)["']/g;

function collectImports(file: string, visited = new Set<string>()): Set<string> {
  if (visited.has(file)) return visited;
  visited.add(file);
  const source = readFileSync(file, "utf8");
  for (const match of source.matchAll(staticImportPattern)) {
    const specifier = match[1];
    if (specifier === undefined) continue;
    expect(specifier.startsWith("node:"), `${file} imports ${specifier}`).toBe(false);
    if (!specifier.startsWith(".")) continue;
    const target = join(dirname(file), specifier.replace(/\.js$/, ".ts"));
    collectImports(target, visited);
  }
  return visited;
}

describe("browser contract boundary", () => {
  it("keeps the public-model graph free of Node built-ins", () => {
    const files = collectImports(join(sourceRoot, "public-models.ts"));
    expect([...files].map((file) => file.slice(sourceRoot.length)).sort()).not.toContain(
      "/provider.ts",
    );
  });
});
