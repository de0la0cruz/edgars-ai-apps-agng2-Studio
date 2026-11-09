"""
PhilosophyMembrane — harness membrane for semantic analysis of a philosophy corpus
on a 24GB Apple Silicon Mac mini.

Extends the generic AgentMembrane pattern (workspace jail + tool proxy +
truncation + verifiers + containment) for an *immutable text corpus* rather
than a code repo.

Design constraints this file encodes:
  - Corpus is read-only. Only analysis/ is writable.
  - No whole-treatise reads. Tools return windowed snippets + provenance.
  - No unconstrained shell. Typed tools only.
  - MemoryGovernor refuses to co-reside two large models on 24GB unified RAM.
  - Seatbelt wraps subprocesses on macOS.
  - Citation integrity is the analogue of a linter.

This is a reference implementation, not a full product. Wire your LLM loop
and LanceDB/sqlite-vec backend into the marked extension points.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

# Third-party `regex` module supports per-match timeouts. stdlib `re` does not.
try:
    import regex as re  # type: ignore
except ImportError:  # pragma: no cover
    import re  # fallback; ReDoS protection degrades


# ---------------------------------------------------------------------------
# Memory budget — 24GB unified memory Mac mini
# ---------------------------------------------------------------------------

class MemoryGovernor:
    """Refuse tool work that would push the Mini into swap."""

    USABLE_GB = 18.0
    HARD_RSS_GB = 22.0
    COSTS = {
        "llm:gemma4-26b": 15.0,
        "llm:qwen38-27b": 16.1,
        "llm:gemma4-12b": 7.0,
        "llm:gpt-oss-20b": 14.0,
        "embed:qwen3-0.6b": 1.1,
        "embed:gemma-300m": 1.6,
        "index:lancedb": 0.5,
    }

    def __init__(self) -> None:
        self.resident = {"index:lancedb"}

    def projected(self, extra: Optional[str] = None) -> float:
        names = set(self.resident)
        if extra:
            names.add(extra)
        return sum(self.COSTS.get(n, 0.0) for n in names)

    def admit(self, resource: str) -> bool:
        if self.projected(resource) > self.USABLE_GB:
            return False
        self.resident.add(resource)
        return True

    def evict(self, resource: str) -> None:
        self.resident.discard(resource)

    def require_phase(self, phase: str) -> None:
        """index = embedder up / large LLM down; analyze = one LLM up."""
        if phase == "index":
            for r in [x for x in self.resident if x.startswith("llm:")]:
                self.evict(r)
        elif phase == "analyze":
            llms = [x for x in self.resident if x.startswith("llm:")]
            for extra in llms[1:]:
                self.evict(extra)

    def snapshot(self) -> Dict[str, Any]:
        return {
            "resident": sorted(self.resident),
            "projected_gb": round(self.projected(), 2),
            "usable_gb": self.USABLE_GB,
        }


# ---------------------------------------------------------------------------
# Philosophy pattern library (candidates, not labels)
# ---------------------------------------------------------------------------

PATTERNS = {
    "premise": r"\b(?:since|because|given that|inasmuch as|in so far as|"
               r"owing to|for the reason that|as indicated by|granted that|"
               r"in view of the fact that|assuming that|suppose that|"
               r"as shown by)\b",
    "conclusion": r"\b(?:therefore|thus|hence|consequently|accordingly|ergo|"
                  r"it follows that|we (?:may|can) (?:conclude|infer)|"
                  r"this (?:shows|proves) that|whence it follows|"
                  r"for this reason|as a result)\b",
    "definition": r"(?:(?:is|are) (?:defined as|nothing other than|that which)|"
                  r"by \w+ I (?:mean|understand)|let \w+ (?:be|stand for)|"
                  r"\bessence of\b|\bquiddity\b|\bthat is to say\b|\bnamely\b)",
    "objection": r"\b(?:videtur quod|sed contra|respondeo|ad primum|"
                 r"it might be objected|against this|one might (?:object|reply)|"
                 r"it will be objected)\b",
    "modal": r"\b(?:necessarily|contingently|possibly|ought|cannot but|"
             r"must(?:\s+be)?)\b",
    "stephanus": r"\b(?:Rep(?:ublic)?|Phd|Phaedo|Tht|Theaetetus|Soph|"
                 r"Phlb|Laws|Tim(?:aeus)?)\.?\s+\d{1,4}[a-e]\d{0,2}\b",
    "bekker": r"\b(?:Met(?:aph(?:ysics)?)?|EN|NE|Eth(?:ics)? Nic|"
              r"Phys(?:ics)?|De An(?:ima)?|Cat(?:egories)?|APo|APr)\.?\s+"
              r"\d{1,4}[ab]\d{0,2}\b",
    "bekker_bare": r"\b\d{4}[ab]\d{1,2}(?:[–\-]\d{1,2})?\b",
    "kant_aa": r"\b(?:Ak\.|AA)\s*\d+\s*:\s*\d+\b",
    "dk": r"\bDK\s+\S+\s+[AB]?\d+\b",
}

# "since" is often temporal; "so" is often additive; "for" is often a preposition.
# Indicator hits are CANDIDATES. The LLM (or extract_arguments) classifies them.

REDOS_REJECT = re.compile(
    r"\(\?\<|[+*]{2}|\([^)]*[+*]\)[+*]|\(\w\+\)\+|\(\w\|\w+\)[+*]"
)


# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

@dataclass
class Provenance:
    work_id: str
    citation: str
    edition: str
    path: str
    char_start: int
    char_end: int
    sha256_8: str

    def as_dict(self) -> Dict[str, Any]:
        return self.__dict__.copy()


@dataclass
class Snippet:
    text: str
    provenance: Provenance
    score: Optional[float] = None
    role_guess: Optional[str] = None

    def as_dict(self) -> Dict[str, Any]:
        d = {"text": self.text, "score": self.score, "role_guess": self.role_guess}
        d.update(self.provenance.as_dict())
        return d


@dataclass
class MembraneResult:
    ok: bool
    tool: str
    payload: Any
    truncated: bool = False
    omitted: int = 0
    next_cursor: Optional[str] = None
    verifier: Optional[str] = None
    memory: Dict[str, Any] = field(default_factory=dict)

    def to_llm(self) -> str:
        body = {
            "ok": self.ok,
            "tool": self.tool,
            "truncated": self.truncated,
            "omitted": self.omitted,
            "next_cursor": self.next_cursor,
            "verifier": self.verifier,
            "payload": self.payload,
        }
        return json.dumps(body, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------------------
# Text normalization used by cite_verify
# ---------------------------------------------------------------------------

_DASHES = dict.fromkeys(map(ord, "–—−‐‑‒"), "-")
_QUOTES = {
    ord("“"): '"', ord("”"): '"', ord("„"): '"',
    ord("‘"): "'", ord("’"): "'", ord("‚"): "'",
}


def normalize_text(s: str) -> str:
    s = unicodedata.normalize("NFC", s)
    s = s.translate(_DASHES).translate(_QUOTES)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def sha8(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:8]


# ---------------------------------------------------------------------------
# Seatbelt profile (macOS)
# ---------------------------------------------------------------------------

def seatbelt_profile(corpus: str, analysis: str) -> str:
    """Deny-default SBPL. Network denied. Corpus read-only. analysis/ writable."""
    return f"""
(version 1)
(deny default)
(import "system.sb")
(allow process-exec)
(allow process-fork)
(allow signal (target self))
(allow sysctl-read)
(allow mach-lookup)
(allow file-read-metadata)
(allow file-read*
    (subpath "/usr")
    (subpath "/bin")
    (subpath "/sbin")
    (subpath "/opt/homebrew")
    (subpath "/dev")
    (subpath "/private/var/folders")
    (subpath "{corpus}")
    (subpath "{analysis}"))
(allow file-write*
    (subpath "{analysis}")
    (subpath "/private/var/folders"))
(deny file-write*
    (subpath "{corpus}"))
(deny network*)
""".strip()


# ---------------------------------------------------------------------------
# Membrane
# ---------------------------------------------------------------------------

class AgentMembrane:
    """Original coding-agent jail, kept as the path-safety primitive."""

    def __init__(self, allowed_workspace: str):
        self.workspace = os.path.realpath(allowed_workspace)

    def _resolve(self, relative_path: str) -> Optional[str]:
        target = os.path.realpath(os.path.join(self.workspace, relative_path))
        if not target.startswith(self.workspace):
            return None
        return target


class PhilosophyMembrane(AgentMembrane):
    """
    Corpus-analysis membrane.

    workspace/
      corpus/          READ-ONLY source texts
      catalog.json     work metadata + citation scheme
      indexes/         LanceDB / FTS artifacts (membrane-owned)
      analysis/        ONLY writable tree
      scratch/         ephemeral
    """

    CORPUS = "corpus"
    ANALYSIS = "analysis"
    SCRATCH = "scratch"
    CATALOG = "catalog.json"

    MAX_PASSAGE_CHARS = 2400
    MAX_SNIPPET_CHARS = 480
    MAX_REGEX_HITS = 40
    MAX_SEMANTIC_K = 12
    REGEX_TIMEOUT_S = 0.2
    TOOL_RESULT_CHARS = 8000

    def __init__(
        self,
        workspace: str,
        governor: Optional[MemoryGovernor] = None,
        use_seatbelt: bool = True,
    ):
        super().__init__(workspace)
        self.governor = governor or MemoryGovernor()
        self.use_seatbelt = use_seatbelt and Path("/usr/bin/sandbox-exec").exists()
        self.corpus_root = os.path.join(self.workspace, self.CORPUS)
        self.analysis_root = os.path.join(self.workspace, self.ANALYSIS)
        self.scratch_root = os.path.join(self.workspace, self.SCRATCH)
        os.makedirs(self.analysis_root, exist_ok=True)
        os.makedirs(self.scratch_root, exist_ok=True)
        self.catalog = self._load_catalog()
        self._dispatch = {
            "list_corpus": self._list_corpus,
            "get_work_meta": self._get_work_meta,
            "read_passage": self._read_passage,
            "search_regex": self._search_regex,
            "search_semantic": self._search_semantic,
            "hybrid_search": self._hybrid_search,
            "extract_arguments": self._extract_arguments,
            "extract_definitions": self._extract_definitions,
            "cite_verify": self._cite_verify,
            "write_analysis": self._write_analysis,
            "memory_snapshot": lambda _a: MembraneResult(
                True, "memory_snapshot", self.governor.snapshot()
            ),
        }

    # ----- catalog / discovery ------------------------------------------------

    def _load_catalog(self) -> Dict[str, Any]:
        path = os.path.join(self.workspace, self.CATALOG)
        if os.path.isfile(path):
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        return {"works": []}

    def discovery_prompt_block(self) -> str:
        """What the agent sees at init — metadata, not a directory dump."""
        works = self.catalog.get("works", [])
        lines = [
            "CORPUS MAP (read-only). Cite by citation_key, never by raw path.",
            f"Works indexed: {len(works)}",
        ]
        for w in works[:80]:
            lines.append(
                f"- {w.get('id')}: {w.get('author')} / {w.get('title')} "
                f"[{w.get('citation_scheme')}] {w.get('tokens', '?')} tok "
                f"lang={w.get('language', '?')}"
            )
        if len(works) > 80:
            lines.append(f"... {len(works) - 80} more in catalog.json")
        lines.append(
            "Writable tree: analysis/ only. Corpus writes are denied. "
            "Use read_passage / search_regex / search_semantic; "
            "do not ask for whole treatises."
        )
        return "\n".join(lines)

    # ----- public proxy -------------------------------------------------------

    def execute_tool(self, tool_name: str, arguments: Dict[str, Any]) -> str:
        handler = self._dispatch.get(tool_name)
        if handler is None:
            return MembraneResult(
                False, tool_name, f"Tool '{tool_name}' is not exposed by this membrane."
            ).to_llm()
        try:
            result = handler(arguments or {})
        except Exception as e:  # noqa: BLE001
            result = MembraneResult(False, tool_name, f"{type(e).__name__}: {e}")
        result.memory = self.governor.snapshot()
        return self._truncate_for_llm(result).to_llm()

    # ----- tools --------------------------------------------------------------

    def _list_corpus(self, args: Dict[str, Any]) -> MembraneResult:
        works = self.catalog.get("works", [])
        author = (args.get("author") or "").lower()
        school = (args.get("school") or "").lower()
        period = (args.get("period") or "").lower()
        out = []
        for w in works:
            if author and author not in (w.get("author") or "").lower():
                continue
            if school and school not in (w.get("school") or "").lower():
                continue
            if period and period not in (w.get("period") or "").lower():
                continue
            out.append({
                k: w.get(k)
                for k in ("id", "author", "title", "period", "school",
                          "language", "citation_scheme", "tokens", "edition")
            })
        return MembraneResult(True, "list_corpus", out)

    def _get_work_meta(self, args: Dict[str, Any]) -> MembraneResult:
        work = self._work(args.get("work_id", ""))
        if not work:
            return MembraneResult(False, "get_work_meta", "Unknown work_id.")
        safe = {k: v for k, v in work.items() if k != "path"}
        return MembraneResult(True, "get_work_meta", safe)

    def _read_passage(self, args: Dict[str, Any]) -> MembraneResult:
        work = self._work(args.get("work_id") or args.get("citation", "").split(":")[0])
        if not work:
            return MembraneResult(False, "read_passage", "Unknown work.")
        text = self._read_work_text(work)
        citation = args.get("citation") or work["id"]
        window = int(args.get("window_chars") or self.MAX_PASSAGE_CHARS)
        window = min(window, self.MAX_PASSAGE_CHARS)

        locator = args.get("locator")
        if locator:
            idx = self._find_locator(text, locator)
            if idx < 0:
                return MembraneResult(
                    False, "read_passage",
                    f"Locator '{locator}' not found in {work['id']}.",
                )
            start = max(0, idx - window // 4)
        else:
            start = int(args.get("offset") or 0)
        end = min(len(text), start + window)
        snippet = text[start:end]
        prov = self._prov(work, citation, start, end, snippet)
        return MembraneResult(
            True, "read_passage",
            Snippet(snippet, prov).as_dict(),
            next_cursor=str(end) if end < len(text) else None,
        )

    def _search_regex(self, args: Dict[str, Any]) -> MembraneResult:
        raw_pattern = args.get("pattern") or ""
        library_key = args.get("library")
        if library_key:
            if library_key not in PATTERNS:
                return MembraneResult(
                    False, "search_regex",
                    f"Unknown library key. Choose from: {list(PATTERNS)}",
                )
            raw_pattern = PATTERNS[library_key]
        if not raw_pattern:
            return MembraneResult(False, "search_regex", "No pattern.")
        if len(raw_pattern) > 512 or REDOS_REJECT.search(raw_pattern):
            return MembraneResult(
                False, "search_regex",
                "Pattern rejected by ReDoS linter. Use a library key or simplify.",
            )
        try:
            compiled = re.compile(raw_pattern, re.IGNORECASE | re.VERSION1)
        except Exception as e:  # noqa: BLE001
            return MembraneResult(False, "search_regex", f"Compile error: {e}")

        scope = args.get("scope")  # work_id or None = all
        max_hits = min(int(args.get("max_hits") or self.MAX_REGEX_HITS), 200)
        hits: List[Dict[str, Any]] = []
        scanned = 0
        for work in self._iter_works(scope):
            text = self._read_work_text(work)
            scanned += 1
            try:
                for m in compiled.finditer(text, timeout=self.REGEX_TIMEOUT_S):
                    start, end = m.span()
                    left = max(0, start - 120)
                    right = min(len(text), end + 120)
                    window = text[left:right]
                    hits.append(Snippet(
                        window,
                        self._prov(work, work["id"], left, right, window),
                        role_guess=library_key,
                    ).as_dict())
                    if len(hits) >= max_hits:
                        break
            except Exception as e:  # timeout or engine error
                return MembraneResult(
                    False, "search_regex",
                    f"Engine stop on {work.get('id')}: {e}",
                )
            if len(hits) >= max_hits:
                break
        omitted = 0
        keep = hits
        if len(hits) > 35:
            keep = hits[:25] + hits[-10:]
            omitted = len(hits) - len(keep)
        return MembraneResult(
            True, "search_regex",
            {"hits": keep, "returned": len(keep), "works_scanned": scanned},
            truncated=omitted > 0,
            omitted=omitted,
        )

    def _search_semantic(self, args: Dict[str, Any]) -> MembraneResult:
        """Query the prebuilt LanceDB / sqlite-vec index.

        Indexing is an *offline membrane job*, not an agent tool. This method
        is the extension point: replace `_vector_query` with your backend.
        """
        if not self.governor.admit("index:lancedb"):
            return MembraneResult(False, "search_semantic", "Memory governor refused index.")
        query = (args.get("query") or "").strip()
        if not query:
            return MembraneResult(False, "search_semantic", "Empty query.")
        k = min(int(args.get("k") or self.MAX_SEMANTIC_K), 20)
        filters = args.get("filters") or {}
        hits = self._vector_query(query, k=k, filters=filters)
        return MembraneResult(True, "search_semantic", hits)

    def _hybrid_search(self, args: Dict[str, Any]) -> MembraneResult:
        regex_res = self._search_regex(args)
        sem_res = self._search_semantic(args)
        merged = self._merge_by_span(
            (regex_res.payload.get("hits") if isinstance(regex_res.payload, dict) else []) or [],
            sem_res.payload if isinstance(sem_res.payload, list) else [],
        )
        return MembraneResult(True, "hybrid_search", merged)

    def _extract_arguments(self, args: Dict[str, Any]) -> MembraneResult:
        """Regex-primed argument spans. LLM classifies; regex only nominates."""
        premise = self._search_regex({**args, "library": "premise"})
        conclusion = self._search_regex({**args, "library": "conclusion"})
        objection = self._search_regex({**args, "library": "objection"})
        payload = {
            "note": "role_guess is a candidate. Classify before treating as structure.",
            "premise_candidates": premise.payload,
            "conclusion_candidates": conclusion.payload,
            "objection_candidates": objection.payload,
        }
        return MembraneResult(True, "extract_arguments", payload)

    def _extract_definitions(self, args: Dict[str, Any]) -> MembraneResult:
        return self._search_regex({**args, "library": "definition"})

    def _cite_verify(self, args: Dict[str, Any]) -> MembraneResult:
        quote = args.get("quote") or ""
        work = self._work(args.get("work_id") or "")
        locator = args.get("locator") or ""
        if not (quote and work):
            return MembraneResult(False, "cite_verify", "Need quote + work_id.")
        text = self._read_work_text(work)
        window = text
        if locator:
            idx = self._find_locator(text, locator)
            if idx >= 0:
                window = text[max(0, idx - 1500): idx + 1500]
        n_quote = normalize_text(quote)
        n_window = normalize_text(window)
        if n_quote and n_quote in n_window:
            verdict = "VERIFIED"
        else:
            ratio = _token_set_ratio(n_quote, n_window)
            verdict = "VERIFIED_FUZZY" if ratio >= 92 else "CITATION_MISMATCH"
        return MembraneResult(
            True, "cite_verify",
            {
                "verdict": verdict,
                "work_id": work["id"],
                "locator": locator,
                "quote_sha8": sha8(n_quote),
            },
            verifier=verdict,
        )

    def _write_analysis(self, args: Dict[str, Any]) -> MembraneResult:
        rel = args.get("path") or ""
        content = args.get("content") or ""
        quotes = args.get("quotes") or []  # optional [{quote, work_id, locator}]
        target = self._resolve_writable(rel)
        if not target:
            return MembraneResult(
                False, "write_analysis",
                "Path escapes analysis/. Corpus is immutable.",
            )
        failures = []
        for q in quotes:
            vr = self._cite_verify(q)
            verdict = (vr.payload or {}).get("verdict") if isinstance(vr.payload, dict) else None
            paraphrase = bool(q.get("paraphrase"))
            if verdict not in {"VERIFIED", "VERIFIED_FUZZY"} and not paraphrase:
                failures.append(vr.payload)
        if failures:
            return MembraneResult(
                False, "write_analysis",
                {"blocked": True, "mismatches": failures},
                verifier="CITATION_MISMATCH",
            )
        os.makedirs(os.path.dirname(target) or self.analysis_root, exist_ok=True)
        with open(target, "w", encoding="utf-8") as f:
            f.write(content)
        return MembraneResult(
            True, "write_analysis",
            {"wrote": os.path.relpath(target, self.workspace), "bytes": len(content)},
            verifier="OK",
        )

    # ----- internals ----------------------------------------------------------

    def _work(self, work_id: str) -> Optional[Dict[str, Any]]:
        if not work_id:
            return None
        for w in self.catalog.get("works", []):
            if w.get("id") == work_id or w.get("id") == work_id.split(":")[0]:
                return w
        return None

    def _iter_works(self, scope: Optional[str]) -> Iterable[Dict[str, Any]]:
        if scope:
            w = self._work(scope)
            if w:
                yield w
            return
        yield from self.catalog.get("works", [])

    def _read_work_text(self, work: Dict[str, Any]) -> str:
        rel = work.get("path")
        if not rel:
            raise FileNotFoundError(f"No path for {work.get('id')}")
        target = os.path.realpath(os.path.join(self.workspace, rel))
        if not target.startswith(self.corpus_root):
            raise PermissionError("Work path outside corpus/.")
        with open(target, "r", encoding="utf-8") as f:
            return f.read()

    def _resolve_writable(self, relative_path: str) -> Optional[str]:
        target = os.path.realpath(os.path.join(self.analysis_root, relative_path))
        if not target.startswith(self.analysis_root):
            return None
        return target

    def _prov(self, work: Dict[str, Any], citation: str, start: int, end: int, text: str) -> Provenance:
        return Provenance(
            work_id=work["id"],
            citation=citation,
            edition=work.get("edition") or "",
            path=work.get("path") or "",
            char_start=start,
            char_end=end,
            sha256_8=sha8(text),
        )

    def _find_locator(self, text: str, locator: str) -> int:
        loc = locator.strip()
        idx = text.find(loc)
        if idx >= 0:
            return idx
        compact = loc.replace(" ", "")
        return normalize_text(text).find(normalize_text(compact))

    def _vector_query(self, query: str, k: int, filters: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Extension point.

        Wire LanceDB or sqlite-vec here. Default is an honest empty result so
        the membrane stays usable without the index present.
        """
        return [{
            "note": "Index backend not wired. Build LanceDB offline, then query here.",
            "query": query,
            "k": k,
            "filters": filters,
        }]

    def _merge_by_span(self, *lists: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        seen = set()
        out = []
        for lst in lists:
            for item in lst:
                key = (
                    item.get("work_id"),
                    item.get("char_start"),
                    item.get("char_end"),
                )
                if key in seen:
                    continue
                seen.add(key)
                out.append(item)
        return out

    def _truncate_for_llm(self, result: MembraneResult) -> MembraneResult:
        raw = json.dumps(result.payload, ensure_ascii=False)
        if len(raw) <= self.TOOL_RESULT_CHARS:
            return result
        handle = os.path.join(self.scratch_root, f"{result.tool}-{sha8(raw)}.json")
        with open(handle, "w", encoding="utf-8") as f:
            json.dump(result.payload, f, ensure_ascii=False)
        result.payload = {
            "preview": raw[:2000],
            "omitted_handle": os.path.relpath(handle, self.workspace),
            "bytes": len(raw),
        }
        result.truncated = True
        return result

    def run_sandboxed(self, argv: List[str], timeout: int = 30) -> str:
        """Last-resort subprocess. Prefer typed tools. Seatbelt if available."""
        blocked = {"sudo", "chmod", "rm", "shutdown", "osascript", "pbcopy",
                   "curl", "ssh", "open", "dd", "mkfs"}
        if any(tok in blocked for tok in argv):
            return "Security Violation: Command blocked by membrane."
        env = {"PATH": "/usr/bin:/bin:/opt/homebrew/bin", "HOME": self.scratch_root}
        if self.use_seatbelt:
            profile = seatbelt_profile(self.corpus_root, self.analysis_root)
            argv = ["/usr/bin/sandbox-exec", "-p", profile, "--"] + argv
        try:
            proc = subprocess.run(
                argv,
                cwd=self.analysis_root,
                capture_output=True,
                text=True,
                timeout=timeout,
                env=env,
            )
            out = f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
            lines = out.splitlines()
            if len(lines) > 120:
                out = "\n".join(lines[:50] + ["..."] + lines[-50:])
            return out
        except subprocess.TimeoutExpired:
            return "Execution Error: Command timed out."


def _token_set_ratio(a: str, b: str) -> int:
    """Tiny rapidfuzz stand-in so the module has no hard dependency."""
    if not a or not b:
        return 0
    ta, tb = set(a.lower().split()), set(b.lower().split())
    if not ta:
        return 0
    inter = len(ta & tb)
    return int(100 * inter / max(len(ta), 1))


# ---------------------------------------------------------------------------
# Minimal catalog helper
# ---------------------------------------------------------------------------

def build_catalog_stub(workspace: str) -> str:
    """Scan corpus/ for .txt/.md and write a starter catalog.json."""
    root = os.path.realpath(workspace)
    corpus = os.path.join(root, "corpus")
    works = []
    for dirpath, dirnames, filenames in os.walk(corpus):
        dirnames[:] = [d for d in dirnames if d not in {".git", "__pycache__", ".DS_Store"}]
        for name in filenames:
            if not name.lower().endswith((".txt", ".md", ".tei.xml")):
                continue
            path = os.path.join(dirpath, name)
            rel = os.path.relpath(path, root)
            stem = Path(name).stem
            works.append({
                "id": stem,
                "author": "unknown",
                "title": stem,
                "period": "",
                "school": "",
                "language": "en",
                "citation_scheme": "page",
                "edition": "",
                "tokens": None,
                "path": rel.replace("\\", "/"),
            })
    dest = os.path.join(root, "catalog.json")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump({"works": works}, f, indent=2)
    return dest


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser(description="Philosophy membrane utilities")
    p.add_argument("workspace")
    p.add_argument("--init-catalog", action="store_true")
    p.add_argument("--discovery", action="store_true")
    args = p.parse_args()
    if args.init_catalog:
        print(build_catalog_stub(args.workspace))
    if args.discovery:
        m = PhilosophyMembrane(args.workspace)
        print(m.discovery_prompt_block())
