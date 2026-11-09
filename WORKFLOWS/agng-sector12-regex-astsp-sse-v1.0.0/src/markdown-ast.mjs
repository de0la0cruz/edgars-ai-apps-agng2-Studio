import { stableId } from "./canonical.mjs";

export const STRUCTURAL_PARSER_ID = "agng-portable-markdown-astsp-v1";
export const TYPED_STATEMENT_KINDS = Object.freeze([
  "AXIOM",
  "PREMISE",
  "CONCLUSION",
  "OBJECTION",
  "REMAINDER",
  "QUESTION",
  "DEFINITION",
  "GUARDRAIL",
  "HYPOTHESIS",
  "EVIDENCE",
  "SYNTHESIS"
]);

function lineTable(text) {
  const lines = [];
  let offset = 0;
  for (const raw of text.split(/(?<=\n)/u)) {
    const value = raw.endsWith("\n") ? raw.slice(0, -1).replace(/\r$/u, "") : raw.replace(/\r$/u, "");
    lines.push({ value, startOffset: offset, endOffset: offset + value.length });
    offset += raw.length;
  }
  if (text.length === 0) lines.push({ value: "", startOffset: 0, endOffset: 0 });
  return lines;
}

function node(sourceRevisionId, type, startLine, endLine, startOffset, endOffset, properties = {}) {
  return {
    nodeId: stableId("ast", sourceRevisionId, type, String(startOffset), String(endOffset)),
    type,
    sourceRange: {
      startLine,
      endLine,
      startOffset,
      endOffset
    },
    ...properties,
    children: properties.children ?? []
  };
}

function explicitRelation(text) {
  const match = /^\s*\[([^\]\r\n]{1,160})\]\s*--([a-z][a-z0-9_]{1,63})-->\s*\[([^\]\r\n]{1,160})\]\s*$/u.exec(text);
  if (!match) return null;
  return {
    subject: match[1].trim(),
    predicate: match[2],
    object: match[3].trim(),
    assertionClass: "EXPLICIT_SOURCE_RELATION"
  };
}

export function parseMarkdownStructuralAst(text, options = {}) {
  if (typeof text !== "string") throw new Error("AST_INPUT_MUST_BE_TEXT");
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  if (Buffer.byteLength(text) > maxBytes) throw new Error("AST_INPUT_TOO_LARGE");
  const sourceRevisionId = options.sourceRevisionId ?? stableId("rev", options.sourcePath ?? "document", text);
  const sourcePath = options.sourcePath ?? "document.md";
  const lines = lineTable(text);
  const root = node(sourceRevisionId, "root", 1, lines.length, 0, text.length, { children: [] });
  const headingStack = [{ depth: 0, node: root }];
  const relations = [];
  const diagnostics = [];
  let index = 0;
  let inFence = false;
  let fenceMarker = "";
  let fenceStart = 0;
  let fenceInfo = "";

  function parent() {
    return headingStack.at(-1).node;
  }

  function append(child) {
    parent().children.push(child);
  }

  while (index < lines.length) {
    const current = lines[index];
    const lineNumber = index + 1;
    const fence = /^\s*(`{3,}|~{3,})(.*)$/u.exec(current.value);
    if (!inFence && fence) {
      inFence = true;
      fenceMarker = fence[1];
      fenceInfo = fence[2].trim();
      fenceStart = index;
      index += 1;
      continue;
    }
    if (inFence) {
      const close = new RegExp(`^\\s*${fenceMarker[0]}{${fenceMarker.length},}\\s*$`, "u");
      if (close.test(current.value)) {
        const start = lines[fenceStart];
        const bodyStart = fenceStart + 1;
        const body = lines.slice(bodyStart, index).map((line) => line.value).join("\n");
        append(node(sourceRevisionId, "fenced_code", fenceStart + 1, lineNumber, start.startOffset, current.endOffset, {
          info: fenceInfo,
          value: body,
          children: []
        }));
        inFence = false;
        fenceMarker = "";
        fenceInfo = "";
        index += 1;
        continue;
      }
      index += 1;
      continue;
    }

    if (index === 0 && current.value === "---") {
      let end = index + 1;
      while (end < lines.length && lines[end].value !== "---") end += 1;
      if (end < lines.length) {
        append(node(sourceRevisionId, "frontmatter", 1, end + 1, current.startOffset, lines[end].endOffset, {
          value: lines.slice(1, end).map((line) => line.value).join("\n"),
          children: []
        }));
        index = end + 1;
        continue;
      }
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(current.value);
    if (heading) {
      const depth = heading[1].length;
      while (headingStack.at(-1).depth >= depth) headingStack.pop();
      const headingNode = node(sourceRevisionId, "heading", lineNumber, lineNumber, current.startOffset, current.endOffset, {
        depth,
        value: heading[2],
        children: []
      });
      headingStack.at(-1).node.children.push(headingNode);
      headingStack.push({ depth, node: headingNode });
      index += 1;
      continue;
    }

    if (/^\s*$/u.test(current.value)) {
      index += 1;
      continue;
    }

    const typed = new RegExp(`^\\s*(${TYPED_STATEMENT_KINDS.join("|")}):\\s*(.*)$`, "u").exec(current.value);
    if (typed) {
      const relation = explicitRelation(typed[2]);
      const typedNode = node(sourceRevisionId, "typed_statement", lineNumber, lineNumber, current.startOffset, current.endOffset, {
        statementKind: typed[1],
        value: typed[2],
        explicitRelation: relation,
        inferenceStatus: relation ? "EXPLICIT" : "NO_RELATION_ASSERTED",
        children: []
      });
      append(typedNode);
      if (relation) relations.push({ relationId: stableId("rel", typedNode.nodeId), sourceNodeId: typedNode.nodeId, ...relation });
      index += 1;
      continue;
    }

    const blockquote = /^\s*>\s?(.*)$/u.exec(current.value);
    if (blockquote) {
      append(node(sourceRevisionId, "blockquote", lineNumber, lineNumber, current.startOffset, current.endOffset, {
        value: blockquote[1],
        children: []
      }));
      index += 1;
      continue;
    }

    const listItem = /^\s*(?:[-+*]|\d+[.)])\s+(.+)$/u.exec(current.value);
    if (listItem) {
      append(node(sourceRevisionId, "list_item", lineNumber, lineNumber, current.startOffset, current.endOffset, {
        value: listItem[1],
        ordered: /^\s*\d/u.test(current.value),
        children: []
      }));
      index += 1;
      continue;
    }

    const paragraphStart = index;
    let paragraphEnd = index;
    while (paragraphEnd + 1 < lines.length) {
      const next = lines[paragraphEnd + 1].value;
      if (/^\s*$/u.test(next) || /^(#{1,6})\s+/u.test(next) || /^\s*(`{3,}|~{3,})/u.test(next) || /^\s*>/u.test(next) || /^\s*(?:[-+*]|\d+[.)])\s+/u.test(next) || new RegExp(`^\\s*(?:${TYPED_STATEMENT_KINDS.join("|")}):`, "u").test(next)) break;
      paragraphEnd += 1;
    }
    const paragraphLines = lines.slice(paragraphStart, paragraphEnd + 1);
    append(node(sourceRevisionId, "paragraph", lineNumber, paragraphEnd + 1, paragraphLines[0].startOffset, paragraphLines.at(-1).endOffset, {
      value: paragraphLines.map((line) => line.value).join("\n"),
      children: []
    }));
    index = paragraphEnd + 1;
  }

  if (inFence) {
    const start = lines[fenceStart];
    append(node(sourceRevisionId, "fenced_code", fenceStart + 1, lines.length, start.startOffset, text.length, {
      info: fenceInfo,
      value: lines.slice(fenceStart + 1).map((line) => line.value).join("\n"),
      closed: false,
      children: []
    }));
    diagnostics.push({ code: "UNCLOSED_FENCE", line: fenceStart + 1, severity: "warning" });
  }

  return {
    schemaVersion: "1.0",
    documentClass: "ASTSP_DOCUMENT",
    parser: {
      id: STRUCTURAL_PARSER_ID,
      grammar: "AGNG_MARKDOWN_STRUCTURAL_IR_V1",
      commonMarkConformant: false,
      scope: "headings, frontmatter, fences, paragraphs, blockquotes, list items, typed statements, and explicit bracket relations"
    },
    sourcePath,
    sourceRevisionId,
    root,
    explicitRelations: relations,
    diagnostics,
    epistemicBoundary: {
      headingNestingImpliesLogicalEntailment: false,
      semanticSimilarityImpliesRelation: false,
      onlyExplicitBracketRelationsAreAsserted: true
    }
  };
}

export function flattenAst(root) {
  const output = [];
  function visit(current, headingPath = []) {
    const nextPath = current.type === "heading" ? [...headingPath, current.value] : headingPath;
    output.push({ ...current, headingPath: nextPath, children: undefined });
    for (const child of current.children ?? []) visit(child, nextPath);
  }
  visit(root, []);
  return output;
}
