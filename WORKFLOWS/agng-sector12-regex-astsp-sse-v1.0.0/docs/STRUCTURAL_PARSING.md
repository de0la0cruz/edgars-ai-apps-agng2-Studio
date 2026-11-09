# Structural parsing profiles

## Corpus profile included in this package

`agng-portable-markdown-astsp-v1` is deterministic, source-positioned, and has
no third-party runtime dependency. It is deliberately a defined AGNG structural
IR grammar, not an assertion of complete CommonMark support.

Typed statements are `AXIOM`, `PREMISE`, `CONCLUSION`, `OBJECTION`, `REMAINDER`,
`QUESTION`, `DEFINITION`, `GUARDRAIL`, `HYPOTHESIS`, `EVIDENCE`, and `SYNTHESIS`.
These labels classify a source block. They do not make its content true.

The only automatically asserted relation syntax is:

```text
PREMISE: [source identity] --constrains--> [candidate synthesis]
```

The predicate must be a bounded lowercase identifier. All other relation
signals remain review candidates.

## Full Markdown profile

CommonMark exists because Markdown implementations otherwise disagree about
nesting and precedence. A production adapter should use `remark-parse`/mdast,
preserve `position.start/end` offsets, pin versions, and map nodes into the same
Sector 12 schema. GFM/MDX extensions must be explicit profiles, not silently
enabled.

## Code profile

Tree-sitter is an incremental parsing library that produces a concrete syntax
tree, stays useful under syntax errors, and supports structural queries. The
adapter must record language, grammar repository/version/digest, parser errors,
node kinds, fields, byte/point ranges, and source revision.

ast-grep is suitable for reviewed, language-specific structural queries and
codemods. Its rules distinguish atomic, relational, and composite conditions.
Each rule must be versioned, tested on positive and negative fixtures, and run
in patch/proposal mode before custody permits a write.
