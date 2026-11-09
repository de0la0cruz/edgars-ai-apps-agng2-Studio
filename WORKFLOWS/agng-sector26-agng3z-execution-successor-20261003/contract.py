"""Versioned S13 disclosure and result contract. No authority from JSON labels.

The public runner additionally pins this contract through an independently
audited G0 admission supplied by its owner. Same effective uid is trusted.
"""
import re
from datetime import datetime, timezone
from cerg_s26.evidence import canonical, digest, strict_json, verify_ref
from cerg_s26.membrane.contracts import MembraneHold

RUN = 'agng3z-gothic-20261001T170600Z'
MODEL = 'claude-opus-4-6'
SCHEMA = 'agng.s13.selected-excerpt-candidate.v2'
FORMS = ('APHORISM', 'APORIA', 'META', 'CLAIM', 'PROTECTED_VOID', 'GENERATED_VOID', 'COMPACT_ESSAY')
LENSES = ('REGISTRY', 'EXCHANGE', 'ASTSP', 'SSE', 'RASE_SPARK')
FLAGS = dict(productGreen=False, productLive=False, green=False, live=False,
             integrated=False, canonicalTruthClaimed=False, path1Hold=True)

def fail(code):
    raise MembraneHold(code, code)

def require(condition, code):
    if not condition:
        fail(code)

def closed(value, names):
    require(type(value) is dict and set(value) == set(names.split()), 'CLOSED_SCHEMA_MISMATCH')
    return value

def nonempty(value):
    return isinstance(value, str) and bool(value.strip())

def utc(value):
    require(isinstance(value, str), 'TIME_INVALID')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    require(parsed.tzinfo is not None, 'TIMEZONE_ABSENT')
    return parsed.astimezone(timezone.utc)

def hex64(value):
    require(isinstance(value, str) and re.fullmatch('[0-9a-f]{64}', value) is not None, 'DIGEST_INVALID')
    return value

def citation_set(ids, available, *, allow_empty=False):
    require(type(ids) is list and all(isinstance(x, str) for x in ids), 'CITATION_IDS_INVALID')
    require((bool(ids) or allow_empty) and len(ids) == len(set(ids)), 'CITATION_COVERAGE_ABSENT')
    require(all(x in available for x in ids), 'UNSELECTED_CITATION')

def validate_entry(entry, spans, references):
    closed(entry, 'id form title text epistemic_class corpus_spans historical_refs relation_status alternative counterpressure unresolved interconnections')
    require(re.fullmatch(r'E[0-9]{3}', entry['id']) is not None, 'ENTRY_ID_INVALID')
    require(entry['form'] in FORMS, 'FORM_UNKNOWN')
    require(entry['epistemic_class'] in {'CORPUS_INTERPRETATION', 'HISTORICAL_CONTEXT', 'COMPARATIVE_INTERPRETATION', 'GENERATED_OPENING', 'SOURCE_NONRESOLUTION'}, 'EVIDENCE_CLASS_INVALID')
    require(entry['relation_status'] == 'ARGUMENT_RELATION_CANDIDATE', 'RELATION_PROMOTION_FORBIDDEN')
    for k in ('title', 'text', 'alternative', 'counterpressure', 'unresolved'):
        require(nonempty(entry[k]), 'SUBSTANCE_ABSENT')
    require(len(entry['text'].strip()) >= 24, 'SUBSTANCE_ABSENT')
    require(len(entry['text'].split()) <= (1000 if entry['form'] == 'COMPACT_ESSAY' else 500), 'FORM_TOO_LONG')
    citation_set(entry['corpus_spans'], spans, allow_empty=entry['epistemic_class'] == 'HISTORICAL_CONTEXT')
    citation_set(entry['historical_refs'], references, allow_empty=entry['epistemic_class'] not in {'HISTORICAL_CONTEXT', 'COMPARATIVE_INTERPRETATION'})
    if entry['form'] == 'GENERATED_VOID':
        require(entry['epistemic_class'] == 'GENERATED_OPENING', 'GENERATED_VOID_MISLABELLED')
    if entry['form'] == 'PROTECTED_VOID':
        require(entry['epistemic_class'] == 'SOURCE_NONRESOLUTION', 'PROTECTED_VOID_MISLABELLED')
    require(type(entry['interconnections']) is list and len(entry['interconnections']) <= 12, 'CONNECTIONS_INVALID')

def validate_result(result, selection, reference_ids):
    closed(result, 'terminal title entries synthesis limitations searched_countercontext strongest_counterpassage unresolved_remainder')
    require(result['terminal'] == 'EXACT_RESULT', 'INSUFFICIENT_EVIDENCE')
    require(25 <= len(result['entries']) <= 60, 'ENTRY_COUNT_OUTSIDE_CONTRACT')
    spans = {x['span']['span_id'] for x in selection['passages']}
    for entry in result['entries']:
        validate_entry(entry, spans, reference_ids)
    ids = [x['id'] for x in result['entries']]
    require(len(ids) == len(set(ids)), 'DUPLICATE_ENTRY_ID')
    require(set(FORMS).issubset({x['form'] for x in result['entries']}), 'FORM_COVERAGE_MISSING')
    bodies = [' '.join(x['text'].casefold().split()) for x in result['entries']]
    require(len(bodies) == len(set(bodies)), 'CANNED_DUPLICATE_PROSE')
    require(not any(re.search(r'\b(?:lorem ipsum|TODO|insert (?:text|citation)|placeholder)\b', x, re.I) for x in bodies), 'CANNED_PROSE')
    for entry in result['entries']:
        require(all(x in ids and x != entry['id'] for x in entry['interconnections']), 'DANGLING_CONNECTION')
    for k in ('title', 'synthesis', 'limitations', 'unresolved_remainder'):
        require(nonempty(result[k]), 'CRITIQUE_ABSENT')
    citation_set(result['searched_countercontext'], spans)
    require(result['strongest_counterpassage'] in result['searched_countercontext'], 'COUNTERPRESSURE_UNBOUND')
    # These structural checks deliberately do not claim semantic sufficiency.
    return result

def validate_disclosure(d, selection_sha, contract_sha, now):
    closed(d, 'schema issued_by owner_request owner_authorization owner_payload_sha256 decision run_id selection_sha256 contract_sha256 provider model endpoint retention account_terms current_until')
    require(d['schema'] == 'agng.s13.remote-disclosure-admission.v1' and d['issued_by'] == 'G0', 'DISCLOSURE_BINDING_ABSENT')
    require(d['decision'] == 'ADMIT_EXACT_SELECTED_EXCERPTS' and d['run_id'] == RUN, 'DISCLOSURE_SCOPE_MISMATCH')
    require((d['selection_sha256'], d['contract_sha256']) == (selection_sha, contract_sha), 'DISCLOSURE_PIN_MISMATCH')
    require((d['provider'], d['model'], d['endpoint']) == ('claude', MODEL, 'https://api.anthropic.com/v1/messages'), 'PROVIDER_SCOPE_MISMATCH')
    require(d['owner_request'] == 'req_1844a6ade7794991be889feb3392a66c' and nonempty(d['owner_authorization']), 'OWNER_DISCLOSURE_AUTHORIZATION_ABSENT')
    require(d['owner_payload_sha256'] == '74503fbc0dcd667c32d5f29d38e379c9d03f8472378b1b5d347c06168b467c77', 'OWNER_DISCLOSURE_PIN_MISMATCH')
    require(d['retention'] == 'COMMERCIAL_API_STANDARD_30_DAY_SUBJECT_TO_STATED_EXCEPTIONS_NO_ZDR_CLAIM', 'RETENTION_NOT_BOUND')
    terms = strict_json(verify_ref(d['account_terms']))
    require(terms.get('issued_by') == 'G0' and terms.get('decision') == 'APPLICABLE_ACCOUNT_TERMS_VERIFIED' and terms.get('owner_request') == d['owner_request'], 'ACCOUNT_TERMS_UNVERIFIED')
    require(utc(now) < utc(d['current_until']), 'DISCLOSURE_ADMISSION_STALE')

def verify_candidate(candidate, selection, historical_ids):
    closed(candidate, 'schema run_id status sourceRevisionLocal processingLocalOnly sourceDisclosure provider selection disclosure evidence result raw_response_sha256 canonicalTruthClaimed productGreen productLive green live integrated path1Hold')
    require(candidate['schema'] == SCHEMA and candidate['run_id'] == RUN, 'CANDIDATE_SCHEMA_OR_RUN_MISMATCH')
    require(candidate['status'] == 'PROPOSED_NOT_CANONICAL_NOT_APPROVED', 'CANDIDATE_STATUS_INVALID')
    require(candidate['sourceRevisionLocal'] is True and candidate['processingLocalOnly'] is False and candidate['sourceDisclosure'] == 'EXACT_SELECTED_EXCERPTS_TO_CLAUDE' and candidate['provider'] == 'claude', 'SOURCE_PROCESSING_CONFLATION')
    require(all(candidate.get(k) is v for k, v in FLAGS.items()), 'UNAUTHORIZED_STATUS_CLAIM')
    hex64(candidate['raw_response_sha256'])
    closed(candidate['evidence'], 'historical_references five_paths resource release')
    require(type(candidate['evidence']['five_paths']) is list and len(candidate['evidence']['five_paths']) == 5, 'FIVE_PATHS_REQUIRED')
    for reference in [candidate['selection'], candidate['disclosure'], candidate['evidence']['historical_references'], candidate['evidence']['resource'], candidate['evidence']['release'], *candidate['evidence']['five_paths']]:
        verify_ref(reference)
    validate_result(candidate['result'], selection, historical_ids)
    return candidate
