"""Pinned successor closure. Never loads the reference membrane.py."""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
PRIOR = REPO / 'WORKFLOWS/agng-sector26-claude-backend-successor-20261003'
PRIOR_SHA = '3861367f3f6e8a05db8ecc3c806f8ff8ee90a66b7baf63e0bafeecef72c2e8f8'
CLOSURE_SHA = '2dcbc7ea2860f429415a49dad4a8850f683cadcf63c8f235869a7309acf28e02'

def dependencies():
    p = PRIOR / 'closure.py'
    if p.resolve(strict=True) != p or hashlib.sha256(p.read_bytes()).hexdigest() != CLOSURE_SHA:
        raise ValueError('PREDECESSOR_CLOSURE_DRIFT')
    spec = importlib.util.spec_from_file_location('agng3z_prior_closure', p)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.verify_successor(PRIOR_SHA)
    return module

def verify(expected):
    dependencies()
    raw = (ROOT / 'MANIFEST.v1.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError('SUCCESSOR_MANIFEST_DRIFT')
    m = json.loads(raw)
    for f in m['files']:
        p = ROOT / f['path']
        if '..' in Path(f['path']).parts or ROOT not in p.parents or p.resolve(strict=True) != p:
            raise ValueError('CLOSURE_ESCAPE')
        b = p.read_bytes()
        if len(b) != f['bytes'] or hashlib.sha256(b).hexdigest() != f['sha256']:
            raise ValueError('SUCCESSOR_FILE_DRIFT')
    actual = {p.relative_to(ROOT).as_posix() for p in ROOT.rglob('*.py')}
    if actual != {f['path'] for f in m['files'] if f['path'].endswith('.py')}:
        raise ValueError('UNLISTED_MODULE')
    return m

sys.dont_write_bytecode = True
