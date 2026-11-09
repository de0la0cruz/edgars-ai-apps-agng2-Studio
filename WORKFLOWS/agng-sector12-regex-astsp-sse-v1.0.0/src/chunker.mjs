import { stableId, sha256 } from "./canonical.mjs";
import { flattenAst } from "./markdown-ast.mjs";

const CONTENT_NODE_TYPES = new Set(["paragraph", "typed_statement", "blockquote", "list_item", "fenced_code"]);

export function chunksFromAst(ast, options = {}) {
  const maxChars = options.maxChars ?? 2400;
  if (!Number.isInteger(maxChars) || maxChars < 256 || maxChars > 16000) throw new Error("CHUNK_MAX_CHARS_INVALID");
  const leaves = flattenAst(ast.root).filter((item) => CONTENT_NODE_TYPES.has(item.type) && typeof item.value === "string" && item.value.trim());
  const chunks = [];
  let group = [];
  let chars = 0;
  let pathKey = "";

  function flush() {
    if (group.length === 0) return;
    const text = group.map((item) => item.value).join("\n\n");
    const start = group[0].sourceRange;
    const end = group.at(-1).sourceRange;
    const headingPath = group[0].headingPath;
    chunks.push({
      chunkId: stableId("chunk", ast.sourceRevisionId, String(start.startOffset), String(end.endOffset), sha256(text)),
      sourceRevisionId: ast.sourceRevisionId,
      sourcePath: ast.sourcePath,
      sourceRange: {
        startLine: start.startLine,
        endLine: end.endLine,
        startOffset: start.startOffset,
        endOffset: end.endOffset
      },
      headingPath,
      astNodeIds: group.map((item) => item.nodeId),
      statementKinds: [...new Set(group.map((item) => item.statementKind).filter(Boolean))].sort(),
      text,
      textSha256: sha256(text),
      evidenceClass: "SOURCE_DERIVED_CHUNK"
    });
    group = [];
    chars = 0;
    pathKey = "";
  }

  for (const leaf of leaves) {
    const nextPath = JSON.stringify(leaf.headingPath);
    if (group.length && (chars + leaf.value.length + 2 > maxChars || nextPath !== pathKey)) flush();
    if (leaf.value.length > maxChars) {
      const sentences = leaf.value.split(/(?<=[.!?])\s+/u);
      for (const sentence of sentences) {
        if (group.length && chars + sentence.length + 1 > maxChars) flush();
        group.push({ ...leaf, value: sentence });
        chars += sentence.length + 1;
        pathKey = nextPath;
      }
    } else {
      group.push(leaf);
      chars += leaf.value.length + 2;
      pathKey = nextPath;
    }
  }
  flush();
  return chunks;
}
