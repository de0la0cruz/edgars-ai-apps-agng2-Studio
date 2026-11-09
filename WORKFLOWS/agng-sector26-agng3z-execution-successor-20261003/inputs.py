"""Read-only native structure selection, exact H4 spans, no corpus logging.

Preparation reads one bounded 206KB witness to derive native paragraph offsets.
Execution reopens only exact windows, revalidating the whole digest by streaming.
No inference of language, edition history, authorship, or semantic relevance.
"""
from dataclasses import asdict
from pathlib import Path
import hashlib
import os
import re
import stat

from cerg_s26.evidence import canonical, digest, read_bytes, verify_large_ref
from cerg_s26.membrane.philosophical_records import CorpusWitness, CitationLocator, PassageSpan, build_passage_span
from cerg_s26.membrane.citation import verify_exact_citation
from contract import RUN, closed, require

SOURCE_SHA = '59ffad8499ecf2665f3611b66da2b1c17e34ee49bab5b0cc41eae2f9cb080cf2'
SOURCE_BYTES = 206067

def inventory(root):
    root = Path(root).resolve(strict=True)
    entries = []
    for path in sorted(root.rglob('*')):
        st = path.lstat()
        if stat.S_ISDIR(st.st_mode):
            continue
        item = dict(path=path.relative_to(root).as_posix(), bytes=st.st_size,
                    format=path.suffix.lower(), status='PENDING_NOT_SELECTED')
        if path.is_symlink() or not stat.S_ISREG(st.st_mode):
            item.update(status='UNSUPPORTED_NONREGULAR', sha256=None)
        else:
            h = hashlib.sha256()
            with path.open('rb') as f:
                for part in iter(lambda: f.read(1024 * 1024), b''):
                    h.update(part)
            require((st.st_size, st.st_mtime_ns, st.st_ino) == (path.stat().st_size, path.stat().st_mtime_ns, path.stat().st_ino), 'SOURCE_CHANGED_DURING_INVENTORY')
            item['sha256'] = h.hexdigest()
        entries.append(item)
    return dict(root=str(root), files=entries, file_count=len(entries), inventory_sha256=digest(canonical(entries)))

def select_generations(path):
    path = Path(path)
    raw = read_bytes(path, 256 * 1024)
    require((digest(raw), len(raw)) == (SOURCE_SHA, SOURCE_BYTES), 'GENERATIONS_REVISION_CHANGED_NEW_SELECTION_REQUIRED')
    raw.decode('utf8')
    # Exact native paragraph windows, not lexical filtering or model segmentation.
    blocks = [(m.start(), m.end()) for m in re.finditer(rb'[^\r\n](?:(?!\n[ \t]*\n).)*(?:\n[ \t]*\n|\Z)', raw, re.S)]
    require(blocks and all(0 < b-a <= 16384 for a, b in blocks), 'NATIVE_WINDOW_BOUND_EXCEEDED')
    locators = tuple(CitationLocator('MARKDOWN_UTF8_LINE_RANGE',
        'L%d-L%d' % (raw[:a].count(b'\n')+1, raw[:b].count(b'\n')+1), a, b) for a,b in blocks)
    # Empty-line-only gaps carry no omitted substantive content, but are counted.
    snapshot = digest(canonical(dict(source_sha256=SOURCE_SHA, bytes=SOURCE_BYTES, run_id=RUN)))
    witness = CorpusWitness('REGEX_GENERATIONS_OCT03', 'REGEX_GENERATIONS', snapshot,
        SOURCE_SHA, path.name, SOURCE_SHA, 'UNKNOWN', 'REVISION_'+SOURCE_SHA, 'UNKNOWN',
        'MARKDOWN_UTF8_LINE_RANGE', locators)
    passages = []
    for locator in locators:
        span = build_passage_span(witness, locator.start_byte, locator.end_byte)
        passages.append(dict(span=asdict(span), locus=locator.locus,
            raw_sha256=digest(raw[locator.start_byte:locator.end_byte]),
            context_role='WHOLE_NATIVE_PARAGRAPH_PRESERVED_NOT_INTERPRETED'))
    return dict(schema='agng.s26.agng3z-source-selection.v1', run_id=RUN,
        source=dict(path=str(path), sha256=SOURCE_SHA, bytes=len(raw)), witness=asdict(witness),
        passages=passages, coverage=dict(selected_bytes=sum(b-a for a,b in blocks),
        total_bytes=len(raw), omitted_bytes=len(raw)-sum(b-a for a,b in blocks),
        selection_method='ALL_NATIVE_PARAGRAPHS_OF_OWNER_NAMED_GENERATIONS_WITNESS',
        semantic_relevance='UNADJUDICATED_PENDING_CLAUDE_LENSES_AND_A0',
        shared_archive_scope='INVENTORIED_NOT_MODEL_INGESTED_NO_WHOLE_ARCHIVE_COVERAGE_CLAIM'),
        counts=dict(lexical_markdown_heading_lines=len(re.findall(rb'^#{1,6}\s', raw, re.M)),
        unique_20digit_ids=len(set(re.findall(rb'(?<!\d)\d{20}(?!\d)', raw))),
        unique_status_url_ids=len(set(re.findall(rb'/status/([0-9]+)', raw))),
        native_paragraphs=len(passages)), sourceWrites=0)

def read_selection(selection):
    closed(selection, 'schema run_id source witness passages coverage counts sourceWrites')
    require(selection['schema'] == 'agng.s26.agng3z-source-selection.v1' and selection['run_id'] == RUN and selection['sourceWrites'] == 0, 'SELECTION_INVALID')
    verify_large_ref(selection['source'])
    d = selection['witness']
    witness = CorpusWitness(**{**d, 'locators': tuple(CitationLocator(**x) for x in d['locators'])})
    require(witness.source_sha256 == selection['source']['sha256'] and witness.relative_path == Path(selection['source']['path']).name, 'WITNESS_SOURCE_MISMATCH')
    # H4 requires the full witness digest. This small, explicitly bounded witness
    # is captured once, then exact windows are used; no 20MB-whole-work fallback.
    raw = read_bytes(Path(selection['source']['path']), 256*1024)
    quotes = []
    for item in selection['passages']:
        closed(item, 'span locus raw_sha256 context_role')
        span = PassageSpan(**item['span'])
        quote = raw[span.start_byte:span.end_byte]
        verification = verify_exact_citation(witness, raw, span, quote,
            claimed_edition=witness.edition, claimed_revision_id=witness.revision_id,
            claimed_locus=item['locus'], offset_unit='UTF8_BYTE')
        require(verification.terminal == 'EXACT' and digest(quote) == item['raw_sha256'], 'CITATION_MISMATCH')
        quotes.append(dict(span_id=span.span_id, locus=item['locus'], text=quote.decode('utf8')))
    require(len(quotes) == len({x['span_id'] for x in quotes}), 'DUPLICATE_SELECTED_SPAN')
    return quotes
