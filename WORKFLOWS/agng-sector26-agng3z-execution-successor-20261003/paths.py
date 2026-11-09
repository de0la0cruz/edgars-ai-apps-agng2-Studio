"""Readback of real, admitted, same-run results; never a producer substitute."""
from dataclasses import fields
from cerg_s26.evidence import digest, strict_json, verify_ref
from cerg_s26.membrane.rase_paths import RasePathDescriptor, bind_five_rase_paths
from contract import RUN, LENSES, closed, require

def verify_paths(references, selection, *, wave_set_id, precursors=False):
    expected = set(LENSES) - ({'RASE_SPARK'} if precursors else set())
    require(type(references) is list and len(references) == len(expected), 'REAL_RASE_RESULTS_REQUIRED')
    descriptors, results = [], []
    witness = selection['witness']
    for reference in references:
        raw = verify_ref(reference)
        item = closed(strict_json(raw), 'schema descriptor result producer_receipt acceptance')
        require(item['schema'] == 'agng.s26.agng3z-admitted-path.v1', 'PATH_SCHEMA_INVALID')
        d = dict(item['descriptor'])
        require('descriptor_sha256' not in d, 'DESCRIPTOR_SELF_HASH_FORBIDDEN')
        d['descriptor_sha256'] = digest(raw)
        descriptor = RasePathDescriptor(**d)
        require(descriptor.exact, 'TYPED_INSUFFICIENCY')
        require((descriptor.run_id, descriptor.wave_set_id, descriptor.witness_id,
                 descriptor.revision_id, descriptor.source_sha256, descriptor.source_snapshot_sha256) ==
                (RUN, wave_set_id, witness['witness_id'], witness['revision_id'], witness['source_sha256'], witness['source_snapshot_sha256']), 'CROSS_RUN_OR_EDITION_PATH')
        result_raw = verify_ref(item['result'])
        require(descriptor.result_sha256 == digest(result_raw), 'RESULT_PIN_MISMATCH')
        result = strict_json(result_raw)
        require(result.get('run_id') == RUN and result.get('terminal') == descriptor.terminal, 'RESULT_SCOPE_MISMATCH')
        producer = strict_json(verify_ref(item['producer_receipt']))
        require(producer.get('result_sha256') == descriptor.result_sha256 and producer.get('run_id') == RUN and producer.get('lens') == descriptor.lens, 'PRODUCER_PROOF_UNBOUND')
        require(producer.get('proof_class') == 'ACTUAL_EXECUTION' and producer.get('fixture') is False, 'FIXTURE_NOT_EXECUTION')
        acceptance = strict_json(verify_ref(item['acceptance']))
        require(acceptance.get('issued_by') == 'G0' and acceptance.get('decision') == 'ACCEPT_EXACT_RUN_LENS_RESULT' and acceptance.get('run_id') == RUN and acceptance.get('lens') == descriptor.lens and acceptance.get('result_sha256') == descriptor.result_sha256 and acceptance.get('producer_receipt_sha256') == item['producer_receipt']['sha256'], 'RESULT_ACCEPTANCE_UNBOUND')
        descriptors.append(descriptor)
        results.append(result)
    require({x.lens for x in descriptors} == expected and len({x.lens for x in descriptors}) == len(descriptors), 'LENS_MEMBERSHIP_MISMATCH')
    barrier = tuple(descriptors) if precursors else bind_five_rase_paths(tuple(descriptors))
    return barrier, results

def producer_gaps():
    # These are limitations of THIS successor, not claims of repository absence.
    return [{'lens': lens, 'terminal': 'PRODUCER_NOT_IMPLEMENTED_IN_THIS_SUCCESSOR',
             'reason': 'Requires the actual constitutionally bound engine and an exact-run admitted result; a descriptor or Claude prose does not replace that engine.'}
            for lens in LENSES if lens != 'RASE_SPARK']
