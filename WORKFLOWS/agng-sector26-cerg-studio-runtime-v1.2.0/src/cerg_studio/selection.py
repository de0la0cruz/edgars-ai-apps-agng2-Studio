"""Read-only, revision-bound source selection for the local Studio successor.

Only explicitly selected UTF-8 documents are read. LinkML generates the JSON
Schema used at every validation, alongside strict Pydantic domain validation.
Corpus content remains data and is never executed or treated as instructions.
"""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from functools import lru_cache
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


class SourceRecord(StrictModel):
    relative_path: str = Field(min_length=1)
    source_path: str = Field(min_length=1)
    sha256: str = Field(pattern=HASH_PATTERN)
    bytes: int = Field(gt=0, le=MAX_FILE_BYTES)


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


class CoverageRecord(StrictModel):
    scope: Literal['EXPLICIT_SELECTED_DOCUMENTS_ONLY']
    countercontext_search: Literal['LEXICAL_SCAN_OF_ALL_SELECTED_DOCUMENT_TEXT_NOT_SEMANTIC_EXHAUSTIVENESS']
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


def freeze_sources(repo: Path, source_names: list[str], question: str, run_id: str) -> dict:
    repo = _physical(repo)
    archive = _physical(repo / ARCHIVE)
    if type(source_names) is not list or not all(isinstance(x, str) for x in source_names):
        raise SelectionError('SELECT_ONE_TO_FOUR_DISTINCT_SOURCES')
    if not 1 <= len(source_names) <= MAX_FILES or len(set(source_names)) != len(source_names):
        raise SelectionError('SELECT_ONE_TO_FOUR_DISTINCT_SOURCES')
    if not isinstance(question, str) or not question.strip() or len(question) > 4000:
        raise SelectionError('BOUNDED_QUESTION_REQUIRED')
    if not isinstance(run_id, str) or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,95}', run_id) is None:
        raise SelectionError('INVALID_RUN_ID')
    sources, candidates, mandatory, raw_by_name = [], [], [], {}
    terms = _tokens(question)
    for name in sorted(source_names):
        relative = _relative(name)
        if relative.suffix.casefold() not in SUPPORTED:
            raise SelectionError('UNSUPPORTED_SOURCE_FORMAT_PENDING')
        raw = _read(archive, name, MAX_FILE_BYTES)
        raw_by_name[name] = raw
        source = {'relative_path': name, 'source_path': str(archive / name), 'sha256': sha256(raw), 'bytes': len(raw)}
        sources.append(source)
        offsets = _line_offsets(raw)
        source_candidates = []
        for index, window in enumerate(_windows(raw)):
            tokens = _tokens(window[2])
            relevance = sum(min(tokens[w], 5) * n for w, n in terms.items())
            counter = sum(min(tokens[w], 3) for w in COUNTER_WORDS)
            item = {'span': _span(source, window, offsets), 'relevance': relevance, 'counter': counter, 'index': index}
            source_candidates.append(item)
        if not source_candidates:
            raise SelectionError('NO_TEXT_WINDOWS')
        ranked = sorted(source_candidates, key=lambda x: (-x['relevance'], x['index']))
        # Include the best lexical window and the strongest lexical qualification
        # window in each selected document, before filling the bounded remainder.
        mandatory.append(ranked[0])
        counter_ranked = sorted(source_candidates, key=lambda x: (-x['counter'], -x['relevance'], x['index']))
        if counter_ranked[0]['counter']:
            mandatory.append(counter_ranked[0])
        # Neighboring windows preserve context around every high-ranked window.
        boosted = {x['index'] + d for x in ranked[:3] for d in (-1, 0, 1)}
        for item in source_candidates:
            item['neighbor'] = item['index'] in boosted
        candidates.extend(source_candidates)
    ordered = mandatory + sorted(candidates, key=lambda x: (-x['relevance'], -int(x['neighbor']), -x['counter'], x['span']['source_relative_path'], x['index']))
    chosen, seen, chars = [], set(), 0
    for item in ordered:
        span = item['span']
        if span['span_id'] in seen or len(chosen) >= MAX_SPANS or chars + len(span['text']) > MAX_CHARS:
            continue
        chosen.append(span)
        seen.add(span['span_id'])
        chars += len(span['text'])
    chosen.sort(key=lambda x: (x['source_relative_path'], x['start_byte']))
    coverage = []
    for source in sources:
        selected = [x for x in chosen if x['source_relative_path'] == source['relative_path']]
        selected_bytes = sum(x['end_byte'] - x['start_byte'] for x in selected)
        coverage.append({'source_relative_path': source['relative_path'],
                         'total_lines': len(_line_offsets(raw_by_name[source['relative_path']])),
                         'selected_windows': len(selected), 'selected_bytes': selected_bytes,
                         'omitted_bytes': source['bytes'] - selected_bytes})
    value = {'run_id': run_id, 'snapshot_sha256': '0' * 64, 'sources': sources, 'spans': chosen,
             'registry': _registry(repo),
             'coverage': {'scope': 'EXPLICIT_SELECTED_DOCUMENTS_ONLY',
                          'countercontext_search': 'LEXICAL_SCAN_OF_ALL_SELECTED_DOCUMENT_TEXT_NOT_SEMANTIC_EXHAUSTIVENESS',
                          'candidate_windows': len(candidates), 'selected_windows': len(chosen),
                          'selected_characters': chars, 'files': coverage},
             'validation': validation_metadata()}
    value['snapshot_sha256'] = _snapshot(value)
    return reverify_selection(value, repo)


def reverify_selection(selection: dict, repo: Path) -> dict:
    validate_selection(selection)
    if _snapshot(selection) != selection['snapshot_sha256']:
        raise SelectionError('SELECTION_DIGEST_MISMATCH')
    repo = _physical(repo)
    archive = _physical(repo / ARCHIVE)
    names = [s['relative_path'] for s in selection['sources']]
    if len(names) != len(set(names)):
        raise SelectionError('DUPLICATE_SOURCE')
    actual, source_map = {}, {}
    for source in selection['sources']:
        name = source['relative_path']
        if _relative(name).suffix.casefold() not in SUPPORTED or source['source_path'] != str(archive / name):
            raise SelectionError('SOURCE_BINDING_MISMATCH')
        raw = _read(archive, name, MAX_FILE_BYTES)
        if (len(raw), sha256(raw)) != (source['bytes'], source['sha256']):
            raise SelectionError('SOURCE_REVISION_DRIFT')
        _windows(raw)  # UTF-8/nonempty validation, even if spans are forged.
        actual[name], source_map[name] = raw, source
    ids, intervals, selected_bytes = set(), {}, Counter()
    for span in selection['spans']:
        name = span['source_relative_path']
        if name not in actual:
            raise SelectionError('UNSELECTED_SOURCE_CITATION')
        raw, source = actual[name], source_map[name]
        start, end = span['start_byte'], span['end_byte']
        if not 0 <= start < end <= len(raw):
            raise SelectionError('INVALID_CITATION_RANGE')
        expected = _span(source, (start, end, span['text']), _line_offsets(raw))
        if span != expected or span['text'].encode('utf-8') != raw[start:end]:
            raise SelectionError('CITATION_BYTE_OR_LINE_MISMATCH')
        if span['span_id'] in ids:
            raise SelectionError('DUPLICATE_SPAN')
        ids.add(span['span_id'])
        for left, right in intervals.setdefault(name, []):
            if start < right and left < end:
                raise SelectionError('OVERLAPPING_SELECTION_SPANS')
        intervals[name].append((start, end))
        selected_bytes[name] += end - start
    if set(intervals) != set(names):
        raise SelectionError('SELECTED_SOURCE_WITHOUT_PASSAGE')
    coverage = selection['coverage']
    if (coverage['selected_windows'], coverage['selected_characters']) != (len(ids), sum(len(s['text']) for s in selection['spans'])):
        raise SelectionError('COVERAGE_MISMATCH')
    expected_coverage = [{'source_relative_path': name, 'total_lines': len(_line_offsets(actual[name])),
                          'selected_windows': len(intervals[name]), 'selected_bytes': selected_bytes[name],
                          'omitted_bytes': len(actual[name]) - selected_bytes[name]} for name in names]
    if coverage['files'] != expected_coverage or coverage['candidate_windows'] != sum(len(_windows(raw)) for raw in actual.values()):
        raise SelectionError('COVERAGE_MISMATCH')
    if selection['registry'] != _registry(repo):
        raise SelectionError('REGISTRY_REVISION_DRIFT')
    return selection


def list_sources(repo: Path) -> list[dict]:
    """Inventory every format without reading source bodies or following links."""
    repo = _physical(repo)
    archive = _physical(repo / ARCHIVE)
    entries = []
    def walk(directory_fd: int, prefix: str = ''):
        for entry in sorted(os.scandir(directory_fd), key=lambda e: e.name):
            name = prefix + entry.name
            value = entry.stat(follow_symlinks=False)
            if stat.S_ISDIR(value.st_mode):
                try:
                    child = os.open(entry.name, DIR_FLAGS, dir_fd=directory_fd)
                except OSError:
                    raise SelectionError('INVENTORY_DIRECTORY_CHANGED') from None
                try:
                    walk(child, name + '/')
                finally:
                    os.close(child)
                continue
            reason = None
            if not stat.S_ISREG(value.st_mode):
                reason = 'SYMLINK_OR_NON_REGULAR'
            elif Path(name).suffix.casefold() not in SUPPORTED:
                reason = 'UNSUPPORTED_FORMAT'
            elif not 0 < value.st_size <= MAX_FILE_BYTES:
                reason = 'OVERSIZED_OR_EMPTY'
            entries.append({'relative_path': name, 'bytes': value.st_size,
                            'status': 'PENDING' if reason else 'SELECTABLE_UTF8_VALIDATED_ON_RUN',
                            'reason': reason})
    root_fd = _dir_fd(archive)
    try:
        walk(root_fd)
    finally:
        os.close(root_fd)
    return entries
