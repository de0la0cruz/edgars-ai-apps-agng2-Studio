import assert from "node:assert/strict";
import test from "node:test";
import { chunksFromAst } from "../src/chunker.mjs";
import { flattenAst, parseMarkdownStructuralAst } from "../src/markdown-ast.mjs";

const sample = `---
title: Structural Test
---
# Argument

PREMISE: Factual evidence constrains synthesis.
PREMISE: [factual evidence] --constrains--> [synthesis]

## Objection

OBJECTION: Similarity can be misleading.
CONCLUSION: The evidence remains cited.
`;

test("portable ASTsp parser preserves hierarchy and exact positions", () => {
  const ast = parseMarkdownStructuralAst(sample, {
    sourcePath: "argument.md",
    sourceRevisionId: "rev_test",
  });
  const nodes = flattenAst(ast.root);
  assert.equal(ast.parser.commonMarkConformant, false);
  assert.equal(nodes.filter((item) => item.type === "heading").length, 2);
  assert.equal(
    nodes.find((item) => item.statementKind === "OBJECTION").headingPath.join(" > "),
    "Argument > Objection",
  );
  assert.equal(ast.explicitRelations.length, 1);
  assert.deepEqual(ast.explicitRelations[0], {
    relationId: ast.explicitRelations[0].relationId,
    sourceNodeId: ast.explicitRelations[0].sourceNodeId,
    subject: "factual evidence",
    predicate: "constrains",
    object: "synthesis",
    assertionClass: "EXPLICIT_SOURCE_RELATION",
  });
});

test("heading proximity never becomes an asserted logical relation", () => {
  const ast = parseMarkdownStructuralAst("# Premise\nText.\n## Conclusion\nText.", {
    sourceRevisionId: "rev_no_inference",
  });
  assert.equal(ast.explicitRelations.length, 0);
  assert.equal(ast.epistemicBoundary.headingNestingImpliesLogicalEntailment, false);
});

test("AST-aware chunks preserve heading paths and evidence hashes", () => {
  const ast = parseMarkdownStructuralAst(sample, {
    sourcePath: "argument.md",
    sourceRevisionId: "rev_chunks",
  });
  const chunks = chunksFromAst(ast, { maxChars: 300 });
  assert.ok(chunks.length >= 2);
  assert.ok(
    chunks.every(
      (chunk) =>
        chunk.sourceRevisionId === "rev_chunks" && /^[0-9a-f]{64}$/u.test(chunk.textSha256),
    ),
  );
  assert.ok(chunks.some((chunk) => chunk.statementKinds.includes("CONCLUSION")));
});
