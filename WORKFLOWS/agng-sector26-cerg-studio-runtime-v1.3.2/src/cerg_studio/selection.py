"""Read-only, revision-bound source selection for the local Studio successor.

Only explicitly selected UTF-8 documents are read. LinkML generates the JSON
Schema used at every validation, alongside strict Pydantic domain validation.
Corpus content remains data and is never executed or treated as instructions.
"""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from functools import lru_cache
import heapq
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ARCHIVE = 'CERG-R(ASe)LDLOMLAN SOURCE'
REGISTRY = 'knowledge/regex/library/AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY.v2.json'
REGISTRY_SHA256 = 'e333601177d87bb2755c4c61dd6f4582430abd6730b6bb4cbc3763cc9cde7027'
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_FILES = 4
MAX_SPANS = 48
MAX_CHARS = 12000
WINDOW_CHARS = 1400
SUPPORTED = {'.txt', '.md', '.markdown', '.json'}
HASH_PATTERN = r'^[a-f0-9]{64}$'
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW
STOP_WORDS = {'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'do', 'does', 'for', 'from', 'how', 'i', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what', 'when', 'where', 'which', 'who', 'why', 'with'}
COUNTER_WORDS = {'not', 'however', 'although', 'but', 'uncertain', 'contradiction', 'instead', 'except', 'without', 'disagree', 'neither', 'unknown', 'limitation'}


class SelectionError(ValueError):
    """Metadata-only error; never contains corpus excerpts."""


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class ArtifactRef(StrictModel):
    path: str
    sha256: str = Field(pattern=HASH_PATTERN)
    bytes: int = Field(gt=0)


class SourceRecord(StrictModel):
    relative_path: str = Field(min_length=1)
    source_path: str = Field(min_length=1)
    sha256: str = Field(pattern=HASH_PATTERN)
    bytes: int = Field(gt=0)
    source_id: str = Field(pattern=HASH_PATTERN)
    text_sha256: str = Field(pattern=HASH_PATTERN)
    text_bytes: int = Field(gt=0)
    extraction_receipt_json: str = Field(min_length=1, max_length=131072)
    extraction_ref: ArtifactRef


class SpanRecord(StrictModel):
    span_id: str = Field(pattern=r'^S[0-9a-f]{24}$')
    source_path: str
    source_relative_path: str
    source_sha256: str = Field(pattern=HASH_PATTERN)
    start_byte: int = Field(ge=0)
    end_byte: int = Field(gt=0)
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=WINDOW_CHARS)
    source_id: str = Field(pattern=HASH_PATTERN)
    text_sha256: str = Field(pattern=HASH_PATTERN)
    extraction_sha256: str = Field(pattern=HASH_PATTERN)
    block_id: str
    native_locator_json: str = Field(min_length=2, max_length=32768)
    quality: str
    support_ranges_json: str = Field(min_length=2, max_length=32768)
    coordinate_basis: Literal['EXTRACTED_UTF8']


class RegistryRecord(StrictModel):
    path: str
    sha256: str = Field(pattern=HASH_PATTERN)
    id: str = Field(min_length=1)
    version: str = Field(min_length=1)


class FileCoverage(StrictModel):
    source_relative_path: str
    total_lines: int = Field(ge=1)
    selected_windows: int = Field(ge=1, le=MAX_SPANS)
    selected_bytes: int = Field(gt=0)
    omitted_bytes: int = Field(ge=0)
    original_bytes: int = Field(gt=0)
    extracted_bytes: int = Field(gt=0)
    extraction_coverage_json: str
    coordinate_basis: Literal['EXTRACTED_UTF8']


class CoverageRecord(StrictModel):
    scope: Literal['EXPLICIT_SELECTED_DOCUMENTS_ONLY']
    countercontext_search: Literal['LEXICAL_SCAN_OF_ALL_EXTRACTED_SELECTED_LEAF_TEXT_NOT_NATIVE_OR_SEMANTIC_EXHAUSTIVENESS']
    candidate_windows: int = Field(ge=1)
    selected_windows: int = Field(ge=1, le=MAX_SPANS)
    selected_characters: int = Field(gt=0, le=MAX_CHARS)
    files: list[FileCoverage] = Field(min_length=1, max_length=MAX_FILES)


class ValidationRecord(StrictModel):
    linkml_schema_sha256: str = Field(pattern=HASH_PATTERN)
    json_schema_sha256: str = Field(pattern=HASH_PATTERN)
    methods: list[str]


class Selection(StrictModel):
    run_id: str = Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$')
    snapshot_sha256: str = Field(pattern=HASH_PATTERN)
    sources: list[SourceRecord] = Field(min_length=1, max_length=MAX_FILES)
    spans: list[SpanRecord] = Field(min_length=1, max_length=MAX_SPANS)
    registry: RegistryRecord
    coverage: CoverageRecord
    validation: ValidationRecord
    engine_evidence_scope: Literal['SELECTED_EXTRACTED_TEXT_ONLY']


def canonical(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _relative(name: str) -> PurePosixPath:
    if not isinstance(name, str) or not name or '\\' in name or any(ord(x) < 32 for x in name):
        raise SelectionError('INVALID_SOURCE_PATH')
    p = PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts or '.' in p.parts or str(p) != name:
        raise SelectionError('INVALID_SOURCE_PATH')
    return p


def _physical(path: Path) -> Path:
    path = Path(path).absolute()
    if path.resolve() != path or not path.is_dir():
        raise SelectionError('PHYSICAL_DIRECTORY_REQUIRED')
    return path


def _dir_fd(path: Path) -> int:
    fd = os.open('/', DIR_FLAGS)
    try:
        for part in path.parts[1:]:
            next_fd = os.open(part, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = next_fd
        return fd
    except OSError:
        os.close(fd)
        raise SelectionError('UNSAFE_DIRECTORY_COMPONENT') from None
    except BaseException:
        os.close(fd)
        raise


def _read(root: Path, name: str, cap: int) -> bytes:
    """Descriptor-relative no-follow read, including every parent component."""
    relative = _relative(name)
    parent = _dir_fd(root)
    fd = None
    try:
        for part in relative.parts[:-1]:
            child = os.open(part, DIR_FLAGS, dir_fd=parent)
            os.close(parent)
            parent = child
        fd = os.open(relative.name, FILE_FLAGS, dir_fd=parent)
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= cap:
            raise SelectionError('UNSUPPORTED_OR_OVERSIZED_SOURCE')
        chunks, count = [], 0
        while count < before.st_size:
            block = os.read(fd, min(1024 * 1024, before.st_size - count))
            if not block:
                raise SelectionError('SOURCE_CHANGED_DURING_READ')
            chunks.append(block)
            count += len(block)
        after = os.fstat(fd)
        fingerprint = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        if fingerprint(before) != fingerprint(after):
            raise SelectionError('SOURCE_CHANGED_DURING_READ')
        return b''.join(chunks)
    except OSError:
        raise SelectionError('UNREADABLE_OR_SYMLINK_SOURCE') from None
    finally:
        os.close(parent)
        if fd is not None:
            os.close(fd)


def schema_path() -> Path:
    return Path(__file__).resolve().parents[2] / 'schema/run-selection.yaml'


@lru_cache(maxsize=4)
def _generated_schema(path_string: str, schema_digest: str) -> dict:
    from linkml.generators.jsonschemagen import JsonSchemaGenerator
    path = Path(path_string)
    if sha256(path.read_bytes()) != schema_digest:
        raise SelectionError('SCHEMA_DRIFT')
    return json.loads(JsonSchemaGenerator(str(path)).serialize())


def validation_metadata() -> dict:
    path = schema_path()
    digest = sha256(path.read_bytes())
    generated = _generated_schema(str(path), digest)
    return {'linkml_schema_sha256': digest, 'json_schema_sha256': sha256(canonical(generated)),
            'methods': ['LINKML_GENERATED_JSON_SCHEMA', 'PYDANTIC_V2_STRICT']}


def validate_selection(value: dict) -> dict:
    from jsonschema import validators
    try:
        Selection.model_validate(value)
    except Exception:
        raise SelectionError('PYDANTIC_SELECTION_INVALID') from None
    metadata = validation_metadata()
    if value['validation'] != metadata:
        raise SelectionError('SCHEMA_VALIDATION_BINDING_DRIFT')
    schema = _generated_schema(str(schema_path()), metadata['linkml_schema_sha256'])
    validator = validators.validator_for(schema)
    validator.check_schema(schema)
    if next(validator(schema).iter_errors(value), None) is not None:
        raise SelectionError('LINKML_SELECTION_INVALID')
    return value


def _tokens(text: str) -> Counter:
    return Counter(w.casefold() for w in re.findall(r'[^\W_]+', text, re.UNICODE) if w.casefold() not in STOP_WORDS)


def _line_offsets(raw: bytes) -> list[int]:
    return [0] + [i + 1 for i, b in enumerate(raw) if b == 10]


def _windows(raw: bytes) -> list[tuple[int, int, str]]:
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        raise SelectionError('SOURCE_NOT_UTF8') from None
    if not text.strip():
        raise SelectionError('EMPTY_SOURCE')
    # Contiguous exact windows are never normalized, so UTF-8 byte citations
    # remain reconstructable even for very long JSON lines and combining text.
    result, position, byte_position = [], 0, 0
    while position < len(text):
        end = min(len(text), position + WINDOW_CHARS)
        if end < len(text):
            boundary = text.rfind('\n', position + WINDOW_CHARS // 2, end)
            if boundary >= 0:
                end = boundary + 1
        piece = text[position:end]
        encoded = piece.encode('utf-8')
        if piece.strip():
            result.append((byte_position, byte_position + len(encoded), piece))
        position, byte_position = end, byte_position + len(encoded)
    return result


def _span(source: dict, window: tuple[int, int, str], line_offsets: list[int]) -> dict:
    start, end, text = window
    identity = [source['relative_path'], source['sha256'], start, end]
    return {'span_id': 'S' + sha256(canonical(identity))[:24],
            'source_path': source['source_path'], 'source_relative_path': source['relative_path'],
            'source_sha256': source['sha256'], 'start_byte': start, 'end_byte': end,
            'line_start': bisect_right(line_offsets, start),
            'line_end': bisect_right(line_offsets, end - 1), 'text': text}


def _registry(repo: Path) -> dict:
    raw = _read(repo, REGISTRY, 32 * 1024 * 1024)
    if sha256(raw) != REGISTRY_SHA256:
        raise SelectionError('REGISTRY_REVISION_DRIFT')
    try:
        value = json.loads(raw)
        identity = value['registry_id'], value['registry_version']
    except (ValueError, KeyError, TypeError):
        raise SelectionError('REGISTRY_INVALID') from None
    if identity != ('agng-comprehensive-edgar-regex-registry', '2.0.0'):
        raise SelectionError('REGISTRY_IDENTITY_MISMATCH')
    return {'path': str(repo / REGISTRY), 'sha256': sha256(raw), 'id': identity[0], 'version': identity[1]}


def _snapshot(value: dict) -> str:
    return sha256(canonical({k: v for k, v in value.items() if k != 'snapshot_sha256'}))


def _support():
    import cerg_sources
    return cerg_sources


def _envelope(source):
    return {'receipt': json.loads(source['extraction_receipt_json']), 'receipt_ref': source['extraction_ref']}


def _source(envelope, repo):
    receipt = envelope['receipt']
    if receipt['status'] not in {'complete', 'partial'} or receipt['text']['bytes'] <= 0:
        raise SelectionError('SOURCE_HAS_NO_SELECTABLE_EXTRACTED_TEXT')
    original = receipt['original']
    _relative(original['relative_path'])
    return {'relative_path': receipt['display_name'], 'source_path': str(repo / ARCHIVE / original['relative_path']),
            'sha256': original['sha256'], 'bytes': original['bytes'], 'source_id': receipt['source_id'],
            'text_sha256': receipt['text']['sha256'], 'text_bytes': receipt['text']['bytes'],
            'extraction_receipt_json': canonical(receipt).decode(), 'extraction_ref': envelope['receipt_ref']}


def _extracted_span(source, block):
    text = block['text']
    start, end = block['start_byte'], block['end_byte']
    if (type(start) is not int or type(end) is not int or not 0 <= start < end <= source['text_bytes'] or
            not isinstance(text, str) or not 0 < len(text) <= WINDOW_CHARS or len(text.encode()) != end - start or
            not isinstance(block['native_locator'], dict)):
        raise SelectionError('EXTRACTED_BLOCK_INVALID')
    receipt = json.loads(source['extraction_receipt_json'])
    identity = [source['source_id'], source['sha256'], source['extraction_ref']['sha256'],
                source['text_sha256'], receipt['locators']['sha256'], block['block_id'], start, end]
    return {'span_id': 'S' + sha256(canonical(identity))[:24], 'source_id': source['source_id'],
            'source_path': source['source_path'], 'source_relative_path': source['relative_path'],
            'source_sha256': source['sha256'], 'text_sha256': source['text_sha256'],
            'extraction_sha256': source['extraction_ref']['sha256'], 'block_id': block['block_id'],
            'start_byte': start, 'end_byte': end, 'line_start': block['line_start'], 'line_end': block['line_end'],
            'text': text, 'native_locator_json': canonical(block['native_locator']).decode(),
            'quality': block['quality'], 'support_ranges_json': canonical(block.get('support_ranges', [[0, len(text), 'METADATA_ONLY' if block['quality'] == 'METADATA_ONLY' else 'CONTENT_TEXT']])).decode(),
            'coordinate_basis': 'EXTRACTED_UTF8'}


def _metadata_blocks(source):
    """Bounded original-line header classification, independent of retrieval ranks.

    Extraction retains original line coordinates but omits blank-only blocks.
    Reconstruct only that initial logical line sequence to locate a proven
    identity header; never join unrelated native blocks or infer adjacency.
    """
    from .candidate import content_ranges
    iterator = iter(_support().iter_blocks(_envelope(source)))
    buffered, mappings, prefix, expected_line = [], [], '', 1
    for block in iterator:
        locator = block['native_locator']
        if locator.get('kind') != 'source_lines' or (not buffered and
                locator.get('character_start', 1) != 1):
            buffered.append(block)
            break
        line = locator.get('line_start')
        if type(line) is not int or line < expected_line or line - expected_line > 8192:
            raise SelectionError('NATIVE_LINE_SEQUENCE_INVALID')
        prefix += '\n' * (line - expected_line)
        start = len(prefix); prefix += block['text']
        mappings.append((block, start, len(prefix)))
        buffered.append(block)
        expected_line = line + block['text'].count('\n')
        if len(prefix.encode()) >= 8192:
            break
    bounded = prefix.encode()[:8192].decode('utf-8', errors='ignore')
    ranges = content_ranges({'text': bounded, 'start_byte': 0}) if bounded else []
    if len(prefix.encode()) >= 8192 and ranges == [(0, len(bounded), 'CONTENT_TEXT')]:
        # A recognizable header that does not close inside the bound is not
        # silently promoted to substantive prose.
        keys = set(re.findall(r'^([A-Za-z_][A-Za-z0-9_-]*):\s*\S', bounded, re.M))
        if {'status', 'source_wave'} <= {key.casefold() for key in keys}:
            raise SelectionError('LEADING_METADATA_HEADER_EXCEEDS_BOUND')
    classified = ranges != [(0, len(bounded), 'CONTENT_TEXT')] and bool(bounded)
    for block, start, end in mappings:
        if classified:
            active = [[max(a, start)-start, min(b, end)-start, kind]
                for a, b, kind in ranges if max(a, start) < min(b, end)]
            if end > len(bounded): active.append([max(start, len(bounded))-start, end-start, 'CONTENT_TEXT'])
            block = {**block, 'support_ranges': active}
        yield block
    mapped = len(mappings)
    yield from buffered[mapped:]
    yield from iterator


def _blocks(source):
    previous = 0
    for block in _metadata_blocks(source):
        span = _extracted_span(source, block)
        if span['start_byte'] < previous:
            raise SelectionError('EXTRACTED_BLOCKS_OVERLAP_OR_REORDER')
        previous = span['end_byte']
        if span['text'].strip():
            yield span


def _bounded_top(heap, item, limit=MAX_SPANS):
    if len(heap) < limit:
        heapq.heappush(heap, item)
    elif item[:4] > heap[0][:4]:
        heapq.heapreplace(heap, item)


def _quoted_phrases(question):
    """Explicit straight/curly double quotes are ranking cues, never filters."""
    result = []
    for match in re.finditer(r'"([^"\n]{2,160})"|“([^”\n]{2,160})”', question):
        phrase = ' '.join((match.group(1) or match.group(2)).casefold().split())
        if phrase and _tokens(phrase) and phrase not in result:
            result.append(phrase)
        if len(result) == 8:
            break
    return result


def _content_key(span):
    # Repeated records inside one selected leaf are not independent evidence.
    # Keep one actual locator; never combine provenance or deduplicate documents.
    return sha256(canonical([span['source_id'], span['quality'],
                             span['support_ranges_json'], span['text']]))


def _native_adjacent(left, right):
    """Only consecutive splits of one proven native value/unit qualify."""
    if (left['source_id'] != right['source_id'] or left['text_sha256'] != right['text_sha256'] or
            left['extraction_sha256'] != right['extraction_sha256'] or left['quality'] != right['quality'] or
            left['end_byte'] + 1 != right['start_byte']):
        return False
    a, b = json.loads(left['native_locator_json']), json.loads(right['native_locator_json'])
    kind = a.get('kind')
    if kind != b.get('kind'):
        return False
    if kind in {'jsonl_record', 'json_pointer'}:
        ordinal = 'value_segment'
    elif kind in {'pdf_page', 'docx_paragraph', 'docx_table_cell', 'rtf_paragraph',
                  'pages_paragraph', 'html_block', 'svg_element', 'audio_segment'}:
        ordinal = 'segment'
    else:
        return False
    return (type(a.get(ordinal)) is int and type(b.get(ordinal)) is int and
            b[ordinal] == a[ordinal] + 1 and
            {k: v for k, v in a.items() if k != ordinal} ==
            {k: v for k, v in b.items() if k != ordinal})


def _quoted_candidates(source, terms, phrases):
    """One whole-source scan, bounded unique heap, and at most two native neighbors.

    A matching quoted phrase outranks generic repeated question words. An
    unmatched phrase does not exclude evidence or imply source absence. Source
    text remains exact; normalization is confined to the lexical rank key.
    """
    patterns = [re.compile(r'(?<!\w)' + re.escape(phrase) + r'(?!\w)') for phrase in phrases]
    top, retained, best, strongest, previous, neighbors = [], set(), None, None, None, []
    count, total_lines = 0, 1
    for index, span in enumerate(_blocks(source)):
        tokens = _tokens(span['text'])
        relevance = sum(min(tokens[w], 5) * n for w, n in terms.items())
        counter = sum(min(tokens[w], 3) for w in COUNTER_WORDS)
        normalized = ' '.join(span['text'].casefold().split())
        hits = sum(bool(pattern.search(normalized)) for pattern in patterns)
        rank = (hits, sum(w in tokens for w in terms), relevance, counter, -index)
        key = _content_key(span)
        item = (rank, key, span)
        if key not in retained:
            if len(top) < MAX_SPANS:
                heapq.heappush(top, item); retained.add(key)
            elif rank > top[0][0]:
                removed = heapq.heapreplace(top, item)
                retained.remove(removed[1]); retained.add(key)
        if best is None or rank > best[0]:
            best = (rank, span)
            neighbors = [previous] if previous and hits and _native_adjacent(previous, span) else []
        elif best[0][0] and index == -best[0][-1] + 1 and _native_adjacent(best[1], span):
            # Prefer the continuation after an anchor over its preceding split.
            neighbors.insert(0, span)
        candidate = (counter, relevance, -index, span)
        if strongest is None or candidate[:3] > strongest[:3]:
            strongest = candidate
        previous = span
        count += 1
        total_lines = max(total_lines, span['line_end'])
    if best is None:
        raise SelectionError('NO_EXTRACTED_TEXT_BLOCKS')
    return best[1], neighbors, strongest, sorted(top, reverse=True), count, total_lines


def freeze_sources(repo: Path, source_names: list[str], question: str, run_id: str) -> dict:
    repo = _physical(repo)
    if (type(source_names) is not list or not 1 <= len(source_names) <= MAX_FILES or
            len(set(source_names)) != len(source_names) or
            any(not isinstance(x, str) or not re.fullmatch(HASH_PATTERN, x) for x in source_names)):
        raise SelectionError('SELECT_ONE_TO_FOUR_DISTINCT_SOURCE_IDS')
    if not isinstance(question, str) or not question.strip() or len(question) > 4000:
        raise SelectionError('BOUNDED_QUESTION_REQUIRED')
    if not isinstance(run_id, str) or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,95}', run_id) is None:
        raise SelectionError('INVALID_RUN_ID')
    terms, sources, mandatory, candidates, counts = _tokens(question), [], [], [], {}
    phrases = _quoted_phrases(question)
    quoted_context, quoted_counter = [], []
    for source_id in sorted(source_names):
        envelope = _support().ensure_extraction(repo, source_id)
        _support().reverify_extraction(envelope, repo)
        source = _source(envelope, repo)
        if source['source_id'] != source_id:
            raise SelectionError('SOURCE_ID_BINDING_MISMATCH')
        sources.append(source)
        if phrases:
            best, neighbors, strongest, ranked, count, total_lines = _quoted_candidates(source, terms, phrases)
            mandatory.append(best)
            quoted_context.append(neighbors)
            if strongest and strongest[0]:
                quoted_counter.append(strongest[3])
            candidates.extend((item[0], source_id, item[2]) for item in ranked)
            counts[source_id] = (count, total_lines)
            continue
        top, strongest, count, total_lines = [], None, 0, 1
        for index, span in enumerate(_blocks(source)):
            tokens = _tokens(span['text'])
            relevance = sum(min(tokens[w], 5) * n for w, n in terms.items())
            counter = sum(min(tokens[w], 3) for w in COUNTER_WORDS)
            _bounded_top(top, (relevance, 0, counter, -index, span), 3)
            candidate = (counter, relevance, -index, span)
            if strongest is None or candidate[:3] > strongest[:3]: strongest = candidate
            count += 1
            total_lines = max(total_lines, span['line_end'])
        if not top: raise SelectionError('NO_EXTRACTED_TEXT_BLOCKS')
        ranked = sorted(top, reverse=True)
        mandatory.append(ranked[0][4])
        if strongest and strongest[0]: mandatory.append(strongest[3])
        neighbors = {-item[3] + delta for item in ranked for delta in (-1, 0, 1)}
        local_top = []
        for index, span in enumerate(_blocks(source)):
            tokens = _tokens(span['text'])
            relevance = sum(min(tokens[w], 5) * n for w, n in terms.items())
            counter = sum(min(tokens[w], 3) for w in COUNTER_WORDS)
            _bounded_top(local_top, (relevance, int(index in neighbors), counter, -index, span))
        candidates.extend((item[:4], source_id, item[4]) for item in local_top)
        counts[source_id] = (count, total_lines)
    chosen, seen, chars, contents = [], set(), 0, set()
    # First cover every selected document and its strongest counter candidate,
    # preserving the prior counter budget; native neighbors are bounded extras.
    context = [neighbors[i] for i in range(2) for neighbors in quoted_context if i < len(neighbors)]
    ordered = mandatory + quoted_counter + context + [item[2] for item in sorted(candidates, key=lambda x: (x[0], x[1]), reverse=True)]
    for span in ordered:
        if span['span_id'] in seen or len(chosen) >= MAX_SPANS or chars + len(span['text']) > MAX_CHARS:
            continue
        key = _content_key(span) if phrases else None
        if phrases and key in contents:
            continue
        chosen.append(span); seen.add(span['span_id']); chars += len(span['text'])
        if phrases:
            contents.add(key)
    chosen.sort(key=lambda x: (x['source_id'], x['start_byte']))
    coverage = []
    for source in sources:
        selected = [s for s in chosen if s['source_id'] == source['source_id']]
        selected_bytes = sum(s['end_byte'] - s['start_byte'] for s in selected)
        coverage.append({'source_relative_path': source['relative_path'], 'total_lines': counts[source['source_id']][1],
            'selected_windows': len(selected), 'selected_bytes': selected_bytes,
            'omitted_bytes': source['text_bytes'] - selected_bytes, 'original_bytes': source['bytes'],
            'extracted_bytes': source['text_bytes'], 'coordinate_basis': 'EXTRACTED_UTF8',
            'extraction_coverage_json': canonical(json.loads(source['extraction_receipt_json'])['coverage']).decode()})
    value = {'run_id': run_id, 'snapshot_sha256': '0' * 64, 'sources': sources, 'spans': chosen,
        'registry': _registry(repo), 'engine_evidence_scope': 'SELECTED_EXTRACTED_TEXT_ONLY',
        'coverage': {'scope': 'EXPLICIT_SELECTED_DOCUMENTS_ONLY',
            'countercontext_search': 'LEXICAL_SCAN_OF_ALL_EXTRACTED_SELECTED_LEAF_TEXT_NOT_NATIVE_OR_SEMANTIC_EXHAUSTIVENESS',
            'candidate_windows': sum(n[0] for n in counts.values()), 'selected_windows': len(chosen),
            'selected_characters': chars, 'files': coverage}, 'validation': validation_metadata()}
    value['snapshot_sha256'] = _snapshot(value)
    return reverify_selection(value, repo)


def reverify_selection(selection: dict, repo: Path) -> dict:
    validate_selection(selection)
    if _snapshot(selection) != selection['snapshot_sha256']:
        raise SelectionError('SELECTION_DIGEST_MISMATCH')
    repo = _physical(repo)
    if len({s['source_id'] for s in selection['sources']}) != len(selection['sources']):
        raise SelectionError('DUPLICATE_SOURCE')
    expected_coverage, total_windows, observed_ids = [], 0, set()
    for source in selection['sources']:
        envelope = _envelope(source)
        _support().reverify_extraction(envelope, repo)
        if source != _source(envelope, repo): raise SelectionError('EXTRACTION_SOURCE_BINDING_MISMATCH')
        selected = [s for s in selection['spans'] if s['source_id'] == source['source_id']]
        if not selected: raise SelectionError('SELECTED_SOURCE_WITHOUT_PASSAGE')
        wanted = {s['span_id']: s for s in selected}
        if len(wanted) != len(selected): raise SelectionError('DUPLICATE_SPAN')
        seen, count, total_lines = set(), 0, 1
        for span in _blocks(source):
            count += 1; total_lines = max(total_lines, span['line_end'])
            if span['span_id'] in wanted:
                if span != wanted[span['span_id']]: raise SelectionError('NATIVE_CITATION_BINDING_MISMATCH')
                seen.add(span['span_id'])
        if seen != set(wanted): raise SelectionError('SELECTED_BLOCK_MISSING')
        observed_ids.update(seen); total_windows += count
        selected_bytes = sum(s['end_byte'] - s['start_byte'] for s in selected)
        expected_coverage.append({'source_relative_path': source['relative_path'], 'total_lines': total_lines,
            'selected_windows': len(selected), 'selected_bytes': selected_bytes,
            'omitted_bytes': source['text_bytes'] - selected_bytes, 'original_bytes': source['bytes'],
            'extracted_bytes': source['text_bytes'], 'coordinate_basis': 'EXTRACTED_UTF8',
            'extraction_coverage_json': canonical(envelope['receipt']['coverage']).decode()})
    if len(observed_ids) != len(selection['spans']): raise SelectionError('UNSELECTED_SOURCE_CITATION')
    coverage = selection['coverage']
    if (coverage['files'] != expected_coverage or coverage['candidate_windows'] != total_windows or
        coverage['selected_windows'] != len(selection['spans']) or
        coverage['selected_characters'] != sum(len(s['text']) for s in selection['spans'])):
        raise SelectionError('COVERAGE_MISMATCH')
    if selection['registry'] != _registry(repo): raise SelectionError('REGISTRY_REVISION_DRIFT')
    return selection


def list_sources(repo: Path) -> list[dict]:
    return _support().list_sources(_physical(repo))


def _processing_payload(run, selection):
    """Private bounded engine input; no original or extracted adjacency is asserted."""
    from .common import ref
    root = run / 'processing-inputs'
    sources, spans, mapping, files = [], [], [], []
    for source in selection['sources']:
        selected = [s for s in selection['spans'] if s['source_id'] == source['source_id']]
        raw, positions = b'', []
        for span in selected:
            if raw: raw += b'\n\n'
            start = len(raw); raw += span['text'].encode()
            positions.append((span, start, len(raw)))
        filename = root / (source['source_id'] + '.txt')
        reference = {'path': str(filename), 'bytes': len(raw), 'sha256': sha256(raw)}
        files.append((filename, raw))
        sources.append({'relative_path': filename.name, 'source_path': str(filename),
                        'sha256': reference['sha256'], 'bytes': reference['bytes']})
        for span, start, end in positions:
            spans.append({'span_id': span['span_id'], 'source_path': str(filename),
                'source_relative_path': filename.name, 'source_sha256': reference['sha256'],
                'start_byte': start, 'end_byte': end, 'line_start': raw[:start].count(b'\n') + 1,
                'line_end': raw[:end-1].count(b'\n') + 1, 'text': span['text']})
            mapping.append({'span_id': span['span_id'], 'processing_file': reference,
                'processing_start_byte': start, 'processing_end_byte': end,
                'source_id': span['source_id'], 'original_sha256': span['source_sha256'],
                'text_sha256': span['text_sha256'], 'extraction_sha256': span['extraction_sha256'],
                'derivative_start_byte': span['start_byte'], 'derivative_end_byte': span['end_byte'],
                'native_locator_json': span['native_locator_json']})
    projected = {'run_id': selection['run_id'], 'snapshot_sha256': selection['snapshot_sha256'],
                 'sources': sources, 'spans': spans, 'registry': selection['registry']}
    evidence = {'schema': 'cerg-selected-block-processing-v1', 'scope': 'SELECTED_EXTRACTED_TEXT_ONLY',
                'adjacency': 'NO_NATIVE_ADJACENCY_CLAIM', 'selection': ref(run / 'selection.json'),
                'mapping': mapping, 'processing_selection': projected}
    return projected, evidence, files


def processing_projection(run, selection):
    from .common import write_once
    projected, evidence, files = _processing_payload(run, selection)
    (run / 'processing-inputs').mkdir(mode=0o700)
    for filename, raw in files: write_once(filename, raw, raw=True)
    reference = write_once(run / 'processing-projection.json', evidence)
    return projected, reference


def verify_processing_projection(run, selection):
    from .common import read_json, read_bytes, ref
    projected, evidence, files = _processing_payload(run, selection)
    if read_json(run / 'processing-projection.json') != evidence:
        raise SelectionError('PROCESSING_PROJECTION_DRIFT')
    for filename, raw in files:
        if read_bytes(filename, cap=MAX_CHARS * 4 + MAX_SPANS * 2) != raw:
            raise SelectionError('PROCESSING_INPUT_DRIFT')
    result = run / 'lenses.result.json'
    if result.exists() and read_json(result).get('processing_projection') != ref(run / 'processing-projection.json'):
        raise SelectionError('LENS_PROJECTION_BINDING_MISMATCH')
    return projected
