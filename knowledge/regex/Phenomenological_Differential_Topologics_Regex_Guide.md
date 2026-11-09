# Phenomenological Differential Topologics Regex Guide

This is a layered regex vocabulary for the eight supplied • AntiGod_:_NotGod • corpus files.

## Recommended database design

Do not use one undifferentiated expression for every search. Use four scopes:

1. `recommended_high_specificity_alternation` — best default; favors multiword and system-specific terms.
2. `curated_architecture_alternation` — the controlled conceptual vocabulary plus known variants.
3. `defined_terms_alternation` — expressions explicitly given definitions, formulas, registers, functions, or guardrails.
4. `comprehensive_named_phrases_alternation` — maximum recall, including every extracted short title and numbered or Roman-numeral heading.

## Counts

- source files: 8
- curated unique terms: 724
- alias surface forms: 96
- explicitly defined terms: 564
- named phrases and headings: 1495
- high specificity terms: 926
- comprehensive unique terms: 1996

## JavaScript use

```js
const alternation = db.regex.recommended_high_specificity_alternation;
const pattern = db.regex.javascript_unicode_wrapper.replace('ALTERNATION', alternation);
const rx = new RegExp(pattern, 'giu');
```

## Python use

```python
alternation = db['regex']['recommended_high_specificity_alternation']
pattern = db['regex']['python_unicode_wrapper'].replace('ALTERNATION', alternation)
rx = re.compile(pattern, re.IGNORECASE | re.UNICODE)
```

## Canonical naming rule

The standard axiomatic name is **• AntiGod_:_NotGod •**, abbreviated **AG:NG**. `AntiGod_in_NotGod` and `Sir Aging` are retained only as inflections. `AG|NG` is retained only as the all-caps inflection marking transcendent difference.

## Precision warning

Single-word terms such as `field`, `real`, `Good`, `mode`, `trace`, and `register` are architecturally important but highly polysemous. Query them through their category regex or require nearby co-occurrence with `AG:NG`, `para-real`, `topologicratic`, `monad`, `archive`, or another system anchor.
