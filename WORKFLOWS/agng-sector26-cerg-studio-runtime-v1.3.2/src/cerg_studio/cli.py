"""CERG Studio command board: local evidence and authorized cloud generation/review."""
import argparse
import importlib.metadata
import json
import os
from pathlib import Path
import re
import socket
import sys
from . import __version__
from .common import Hold, read_json, ref, strict_json, verify_ref
from . import runtime
from .selection import SelectionError, list_sources


def interactive_play():
    inventory = list_sources(runtime.REPO)
    available = [s for s in inventory if s.get('selectable') is True]
    print('CERG-R(ASe)LDLOMLAN — local S13 + S26')
    print(f'{len(available)} selectable documents; {len(inventory) - len(available)} pending format/size support.')
    print('Select 1–4 individual source leaves. Locally extracted or OCR/transcribed evidence retains native provenance. Evidence processing is local; Claude generates and reviews drafts from selected evidence in the cloud. Results remain noncanonical drafts.')
    selected = []
    while len(selected) < 4:
        query = input('Find a source by filename (Enter when finished): ').strip()
        if not query and selected:
            break
        matches = [s for s in available if query.casefold() in s['display_name'].casefold()
                   and s['source_id'] not in selected]
        if not matches:
            print('No matching selectable document.')
            continue
        for index, item in enumerate(matches[:20], 1):
            print(f'{index}. {item["display_name"]}')
        if len(matches) > 20:
            print('Showing the first 20. Use a more specific search if needed.')
        choice = input('Choose a number, or Enter to search again: ').strip()
        if choice.isdigit() and 1 <= int(choice) <= min(20, len(matches)):
            selected.append(matches[int(choice) - 1]['source_id'])
            print(f'Selected {len(selected)} document(s).')
    question = input('Question for these sources: ').strip()
    print('Running all five local lenses, then Claude generation and review. This may take a few minutes.')
    return runtime.start(selected, question)


def doctor():
    config = runtime.settings()
    checks, issues = {}, []
    for package in ['mlx-lm', 'mlx', 'neo4j', 'llama-index-core', 'llama-index-graph-stores-neo4j',
                    'langgraph', 'langgraph-checkpoint-sqlite', 'pyspark', 'delta-spark',
                    'linkml', 'pydantic', 'jsonschema', 'lancedb']:
        try:
            checks[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            issues.append('MISSING_' + package)
    try:
        from .claude_generation import generation_profile_identity
        checks['generation_profile'] = generation_profile_identity()
    except Exception:
        issues.append('GENERATION_PROFILE_NOT_VERIFIED')
    checks['optional_local_generation'] = {'selected': False,
        'path': config['installed_local_model_path'],
        'manifest_present': (Path(config['installed_local_model_path']) / 'MODEL_MANIFEST.json').is_file()}
    try:
        from .claude_review import profile_identity, check_auth
        checks['review_profile'] = profile_identity()
        checks['review_auth'] = check_auth()
    except Exception:
        issues.append('CLAUDE_REVIEW_PROFILE_OR_AUTH_NOT_VERIFIED')
    try:
        tags = runtime.api(config['ollama_endpoint'] + '/api/tags')
        model = next(m for m in tags['models'] if m['name'] == config['embedding_model'])
        if model['digest'] != config['embedding_sha256']:
            raise ValueError('digest')
        checks['embedding_manifest'] = model['digest']
    except Exception:
        issues.append('EMBEDDING_MODEL_NOT_AVAILABLE')
    try:
        with socket.create_connection(('127.0.0.1', 7687), timeout=3):
            checks['neo4j_loopback_listener'] = True
    except OSError:
        issues.append('NEO4J_UNAVAILABLE')
    try:
        checks['host'] = runtime.host_measurement()
    except Exception:
        issues.append('HOST_RESOURCE_MEASUREMENT_FAILED')
    for p in [Path(config['java_home']) / 'bin/java', *map(Path, config['spark_jars'])]:
        if not p.is_file() or p.is_symlink():
            issues.append('JAVA_OR_SPARK_JAR_MISSING')
    try:
        from cerg_sources import profile_identity as extraction_profile_identity
        checks['extraction_profile'] = extraction_profile_identity(runtime.REPO)
    except Exception:
        issues.append('EXTRACTION_PROFILE_NOT_VERIFIED')
    installed = runtime.REPO / 'runtime/studio-runtime-v1.3.2/installation.json'
    validation = None
    if installed.exists():
        try:
            value = read_json(installed)
            if value.get('code') == runtime.code_identity():
                info = runtime.status(value['canary_run_id'])
                run = runtime.run_root(value['canary_run_id'])
                if info['terminal'] != 'CERG_LOCAL_COMPLETE':
                    raise Hold('CANARY_NOT_COMPLETE')
                result_ref = ref(run / 'result.json')
                accepted_result = strict_json(verify_ref(result_ref, run))
                verify_ref(accepted_result['candidate'], run)
                review = strict_json(verify_ref(value['independent_canary_review'], runtime.REPO))
                negative = strict_json(verify_ref(value['review_negative_control'], runtime.REPO))
                positive = strict_json(verify_ref(value['review_positive_control'], runtime.REPO))
                roles = strict_json(verify_ref(value['review_role_scope_negative_control'], runtime.REPO))
                limits = strict_json(verify_ref(value['review_limitation_negative_control'], runtime.REPO))
                if (value.get('runtime_version') == '1.3.2' and
                    value.get('canary_result') == result_ref and
                    accepted_result.get('runtime_version') == '1.3.2' and
                    review.get('schema') == 'cerg-studio-independent-review-v1' and
                    review.get('result') == 'PASS' and review.get('run_id') == value['canary_run_id'] and
                    review.get('candidate') == accepted_result['candidate'] and
                    review.get('result_artifact') == result_ref and
                    review.get('review_negative_control') == value['review_negative_control'] and
                    review.get('review_positive_control') == value['review_positive_control'] and
                    review.get('review_role_scope_negative_control') == value['review_role_scope_negative_control'] and
                    review.get('review_limitation_negative_control') == value['review_limitation_negative_control'] and
                    negative.get('result') == 'PASS' and negative.get('expected_decision') == 'REVISE' and
                    negative.get('observed_decision') == 'REVISE' and negative.get('known_defects_detected') is True and
                    positive.get('result') == 'PASS' and positive.get('expected_decision') == 'PASS' and
                    positive.get('observed_decision') == 'PASS' and
                    roles.get('result') == 'PASS' and roles.get('expected_decision') == 'REVISE' and
                    roles.get('observed_decision') == 'REVISE' and roles.get('known_defects_detected') is True and
                    limits.get('result') == 'PASS' and limits.get('expected_decision') == 'REVISE' and
                    limits.get('observed_decision') == 'REVISE' and limits.get('known_defects_detected') is True and
                    value.get('generation_profile') == checks['generation_profile'] and
                    accepted_result.get('generation_profile') == checks['generation_profile'] and
                    accepted_result.get('provider') == 'anthropic_claude_cli' and
                    accepted_result.get('engine_evidence_scope') == 'SELECTED_EXTRACTED_TEXT_ONLY' and
                    value.get('extraction_profile') == checks['extraction_profile'] and
                    accepted_result.get('network_scope') == 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW' and
                    value.get('review_profile') == checks['review_profile'] and
                    all(control.get('schema') == 'cerg-studio-qualified-claude-control-v3' and
                        control.get('qualification_status') == 'INDEPENDENTLY_QUALIFIED' and
                        control.get('review_profile') == checks['review_profile'] and
                        control.get('provider') == 'anthropic_claude_cli' and
                        control.get('model_id') == 'claude-opus-5-5'
                        for control in (negative, positive, roles, limits))):
                    validation = value
            if validation is None:
                issues.append('INSTALLATION_VERIFICATION_BINDING_INVALID')
        except Exception:
            issues.append('INSTALLATION_VERIFICATION_BINDING_INVALID')
    return {'product': 'CERG-R(ASe)LDLOMLAN', 'runtime_version': __version__,
            'dependencies_ready': not issues, 'ready_for_local_run': not issues and validation is not None, 'local_playable_verified': not issues and validation is not None,
            'production_green': False, 'canonical_admission': False,
            'mode': 'HYBRID_NONCANONICAL', 'network_scope': 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW',
            'issues': issues, 'checks': checks,
            'validated_installation': validation}


def main(argv=None):
    os.umask(0o077)
    parser = argparse.ArgumentParser(prog='cerg-play', description='Run S13 + S26 together locally with exact selected evidence.')
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('face')
    sub.add_parser('doctor')
    sub.add_parser('sources')
    sub.add_parser('play', help='Interactive source selection and one-unit local execution')
    run = sub.add_parser('run')
    run.add_argument('--source', action='append', required=True, help='Opaque64hex source_id of a catalog leaf; repeat up to four times')
    run.add_argument('--question', required=True)
    run.add_argument('--run-id')
    run.add_argument('--max-tokens', type=int, choices=[8192], default=8192, help='Fixed qualified cloud profile: 8192 tokens per model message')
    run.add_argument('--stop-after', choices=['freeze', 'lenses', 'generate', 'validate'])
    resume = sub.add_parser('resume')
    resume.add_argument('--run-id', required=True)
    resume.add_argument('--stop-after', choices=['freeze', 'lenses', 'generate', 'validate'])
    for command in ['status', 'result', 'verify']:
        action = sub.add_parser(command)
        action.add_argument('--run-id', required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == 'face':
            result = {'product': 'CERG-R(ASe)LDLOMLAN', 'version': __version__,
                      'commands': ['doctor', 'sources', 'play', 'run', 'resume', 'status', 'result', 'verify'],
                      'scope': 'Local evidence processing; selected evidence sent to the authorized Claude account for generation and separate-context review; noncanonical drafts',
                      'lenses': sorted(runtime.LENSES), 'provider': 'anthropic_claude_cli',
                      'review_provider': 'anthropic_claude_cli',
                      'network_scope': 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW'}
        elif args.command == 'doctor':
            result = doctor()
        elif args.command == 'sources':
            result = {'sources': list_sources(runtime.REPO)}
        elif args.command == 'play':
            result = interactive_play()
        elif args.command == 'run':
            result = runtime.start(args.source, args.question, run_id=args.run_id,
                                   max_tokens=args.max_tokens, stop_after=args.stop_after)
        elif args.command == 'resume':
            result = runtime.resume(args.run_id, stop_after=args.stop_after)
        elif args.command in ('status', 'verify'):
            result = runtime.status(args.run_id)
            if args.command == 'verify':
                runtime.selection_for(runtime.run_root(args.run_id))
                result['source_revisions_reverified'] = True
        else:
            result = runtime.status(args.run_id)
            if not result['result_path']:
                raise Hold('RESULT_NOT_COMPLETE')
            result['artifact'] = ref(Path(result['result_path']))
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 2 if args.command == 'doctor' and result['issues'] else 0
    except (Hold, SelectionError, ValueError, OSError, KeyError) as error:
        message = str(error)
        code = message if re.fullmatch('[A-Z0-9_]{1,120}', message) else type(error).__name__.upper()
        print(json.dumps({'terminal': 'CERG_LOCAL_HOLD', 'code': code, 'effect_retried': False}))
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
