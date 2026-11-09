"""Dedicated child process: no source bodies, prompts or model text in logs."""
import contextlib
import os
from pathlib import Path
import sys
import traceback
from .common import read_json, write_once


def main():
    os.umask(0o077)
    kind, run, attempt = sys.argv[1], Path(sys.argv[2]), int(sys.argv[3])
    with open(os.devnull, 'w') as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        if kind == 'lenses':
            from .engines import run_lenses
            from .runtime import selection_for, verify_plan
            plan = verify_plan(run)
            value = run_lenses(run, selection_for(run), plan['question'], plan['config'])
            write_once(run / 'lenses.result.json', value)
        elif kind in {'critique', 'audit'}:
            from .claude_review import generate_review, profile_identity
            packet = read_json(run / f'{kind}.{attempt}.request.json')
            if packet['provider'] != 'anthropic_claude_cli' or packet['review_profile'] != profile_identity():
                raise ValueError('Review profile drift before dispatch')
            value = generate_review(packet['prompt'], schema=packet['schema'],
                                    workdir=run, artifact_prefix=f'{kind}.{attempt}')
            write_once(run / f'{kind}.{attempt}.raw.json', value)
        elif kind in {'generation', 'revision', 'audit_revision'}:
            from .claude_generation import generate_candidate, generation_profile_identity
            packet = read_json(run / f'{kind}.{attempt}.request.json')
            if packet['provider'] != 'anthropic_claude_cli' or packet['generation_profile'] != generation_profile_identity():
                raise ValueError('Generation profile drift before dispatch')
            value = generate_candidate(packet['prompt'], schema=packet['schema'],
                                       workdir=run, artifact_prefix=f'{kind}.{attempt}')
            # Preserve genuine private transport and final-only output before host citation resolution.
            write_once(run / f'{kind}.{attempt}.raw.json', value)
        else:
            raise ValueError('Unknown fixed worker kind')


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        run = Path(sys.argv[2])
        name = f'{sys.argv[1]}.{sys.argv[3]}.failure.json'
        frames = [{'file': Path(f.filename).name, 'line': f.lineno, 'function': f.name}
                  for f in traceback.extract_tb(error.__traceback__)]
        write_once(run / name, {'error_type': type(error).__name__, 'frames': frames})
        sys.exit(2)
