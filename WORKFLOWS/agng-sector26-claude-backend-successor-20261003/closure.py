"""Read-only import closure verification. No product selection is conferred."""
import hashlib
import json
import sys
from pathlib import Path

PARENT_SHA = '03da26cd28f0bc176db157f47d88cde371499b96a4c89732ae773c6ffec79d7f'
ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
PARENT = REPO / 'WORKFLOWS/agng-sector26-cerg-playable-runtime-v1.1.0'

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def checked(path, expected):
    if path.resolve(strict=True) != path:
        raise ValueError('NONCANONICAL_CLOSURE_PATH')
    raw = path.read_bytes()
    if sha(raw) != expected:
        raise ValueError('EXECUTABLE_CLOSURE_DRIFT')
    return raw

def verify_parent():
    manifest = json.loads(checked(PARENT / 'MANIFEST.v1.json', PARENT_SHA))
    for f in manifest['files']:
        path = REPO / f['path']
        if REPO not in path.parents or '..' in path.parts:
            raise ValueError('CLOSURE_ESCAPE')
        if len(checked(path, f['sha256'])) != f['bytes']:
            raise ValueError('CLOSURE_SIZE_DRIFT')
    for root in manifest['import_roots']:
        expected = {f['path'] for f in manifest['files'] if f['path'].endswith('.py') and Path(root) in Path(f['path']).parents}
        actual = {p.relative_to(REPO).as_posix() for p in (REPO / root).rglob('*.py')}
        if actual != expected:
            raise ValueError('UNLISTED_PARENT_MODULE')
    sys.dont_write_bytecode = True
    sys.path[:0] = [str(REPO / root) for root in manifest['import_roots']]
    return manifest

def verify_successor(expected):
    m = json.loads(checked(ROOT / 'MANIFEST.v1.json', expected))
    if m['parent_manifest_sha256'] != PARENT_SHA:
        raise ValueError('PARENT_PIN_MISMATCH')
    for f in m['files']:
        path = ROOT / f['path']
        if ROOT not in path.parents or '..' in path.parts:
            raise ValueError('CLOSURE_ESCAPE')
        if len(checked(path, f['sha256'])) != f['bytes']:
            raise ValueError('CLOSURE_SIZE_DRIFT')
    actual = {p.relative_to(ROOT).as_posix() for p in ROOT.rglob('*.py')}
    if actual != {f['path'] for f in m['files'] if f['path'].endswith('.py')}:
        raise ValueError('UNLISTED_SUCCESSOR_MODULE')
    verify_parent()
    return m
