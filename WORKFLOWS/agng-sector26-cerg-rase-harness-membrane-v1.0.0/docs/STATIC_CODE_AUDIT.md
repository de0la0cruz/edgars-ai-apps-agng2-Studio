# STATIC_CODE_AUDIT — membrane.py pin `7d92caef2d0a1d98846d0472b5c53f6100ad951d535c6db9d50dad478c93af75`

**Scope:** H0 static-code substep (complete). Not full H0 PASS (parent lock still owed).  
**Lines/bytes:** 767 / 29268. **Not imported or executed.**  
**Authority:** blueprint v2.5 §2 (same table as Owner v2).

| Prototype location (line ranges) | Disposition |
|---|---|
| `PATTERNS` 99–139, `normalize_text` 198–209, candidate comments 141–142 | **Retain** as versioned candidate lenses only |
| `MemoryGovernor` 43–90 | **Replace** with M06 measured admission |
| `AgentMembrane._resolve` 254–258; `_read_work_text` 602–610; `_resolve_writable` 612–616 | **Forbid** startswith jail |
| Constructor 285–314; catalog loader 318–323 | **Replace** — constructor pure; no silent empty catalog |
| `build_catalog_stub` 724–752 | **Forbid** — do not run or port |
| `read_passage` 391–418; `_find_locator` 629–635 | **Replace** — bounded window + exact locus |
| Regex import 32–36; scanner 420–479 | **Replace** — fail closed / budgeted |
| `_vector_query` 637–648; semantic/hybrid 481–504 | **Replace** — `BACKEND_UNBOUND`, never list hit |
| `_merge_by_span` 650–664 | **Replace** — key by witness+revision+span |
| `_cite_verify` 522–550; `_token_set_ratio` 709–717 | **Forbid** fuzzy→VERIFIED |
| `_write_analysis` 552–582 | **Replace** — create-once staging only |
| `_truncate_for_llm` 666–679; `MembraneResult.to_llm` 169–194 | **Replace** — full-digest run handle |
| `seatbelt_profile` 219–241; `run_sandboxed` 681–706 | **Forbid** on tool surface |
| `execute_tool` 345–363; `_extract_arguments` 506–520 | **Replace** — no ok=True wrapping failures |
| Entire 767-line module | **Reference only** — segmentation/interpretation are new work packages |

Receipt: `receipts/H0_STATIC_ATTACHMENT_AUDIT.*.v1.json`.
