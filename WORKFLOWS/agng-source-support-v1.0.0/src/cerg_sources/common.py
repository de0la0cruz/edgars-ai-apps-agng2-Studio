"""Bounded, stdlib-only provenance primitives. Source bodies never enter diagnostics."""
from __future__ import annotations
import hashlib, json, os, re, stat
from pathlib import Path

MAX_FILE = 2 * 1024**3
MAX_EXPANDED = 8 * 1024**3
MAX_ENTRIES = 20000
MAX_DEPTH = 4
MAX_RATIO = 200
MAX_NAME = 4096
MAX_BLOCK = 1400
MAX_OUTPUT = 2 * 1024**3
ARCHIVE = 'CERG-R(ASe)LDLOMLAN SOURCE'
HEX = re.compile(r'^[0-9a-f]{64}$')

class SourceError(RuntimeError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)

def _pairs(pairs):
    result = {}
    for k,v in pairs:
        if k in result: raise SourceError('DUPLICATE_JSON_KEY')
        result[k] = v
    return result

def loads(data):
    return json.loads(data, object_pairs_hook=_pairs, parse_constant=lambda _: (_ for _ in ()).throw(SourceError('NONFINITE_JSON')))

def sha(data: bytes): return hashlib.sha256(data).hexdigest()

def safe_file(path: Path, root: Path | None = None):
    path = Path(os.path.abspath(path))
    if root is not None:
        root = Path(os.path.abspath(root))
        try: path.relative_to(root)
        except ValueError: raise SourceError('PATH_OUTSIDE_ROOT')
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current = current / part
        try: st = current.lstat()
        except OSError: raise SourceError('PATH_UNAVAILABLE')
        if stat.S_ISLNK(st.st_mode): raise SourceError('SYMLINK_FORBIDDEN')
    if not stat.S_ISREG(st.st_mode): raise SourceError('NOT_REGULAR_FILE')
    return path

def open_read(path, root=None):
    path = safe_file(Path(path), root)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    return os.fdopen(fd, 'rb')

def digest(path, root=None, limit=None):
    h=hashlib.sha256(); size=0
    with open_read(path, root) as f:
        before=os.fstat(f.fileno())
        while chunk:=f.read(1024*1024):
            h.update(chunk); size+=len(chunk)
            if limit is not None and size>limit: raise SourceError('FILE_LIMIT')
        after=os.fstat(f.fileno())
    if (before.st_ino,before.st_size,before.st_mtime_ns)!=(after.st_ino,after.st_size,after.st_mtime_ns) or size!=after.st_size:
        raise SourceError('SOURCE_CHANGED_DURING_READ')
    return {'path':str(Path(path).absolute()),'sha256':h.hexdigest(),'bytes':size}

def verify_ref(ref, root=None):
    if not isinstance(ref,dict) or not HEX.fullmatch(str(ref.get('sha256',''))) or type(ref.get('bytes')) is not int:
        raise SourceError('INVALID_REFERENCE')
    actual=digest(ref['path'], root)
    if actual!=ref: raise SourceError('ARTIFACT_HASH_MISMATCH')
    return actual

def private_dir(path):
    path=Path(path)
    # Existing ancestors may never be symlinks, including a dangling final link.
    current=Path(path.anchor)
    for part in path.parts[1:]:
        current/=part
        if current.is_symlink(): raise SourceError('SYMLINK_FORBIDDEN')
        if current.exists() and not current.is_dir(): raise SourceError('NOT_DIRECTORY')
    path.mkdir(parents=True,exist_ok=True,mode=0o700)
    os.chmod(path,0o700)
    return path

def write_once(path,data):
    path=Path(path); private_dir(path.parent)
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
        f.write(data); f.flush(); os.fsync(f.fileno())
    return digest(path)

def write_json(path,value): return write_once(path,(canonical(value)+'\n').encode())

def read_json(path, root=None, max_bytes=16*1024*1024):
    with open_read(path,root) as f: data=f.read(max_bytes+1)
    if len(data)>max_bytes: raise SourceError('JSON_METADATA_LIMIT')
    return loads(data)

def repo_default(): return Path(__file__).resolve().parents[4]

def key_for(relative, members): return canonical({'root':relative,'members':members})
def id_for(key): return sha(('cerg-source-v1\0'+key).encode())

def bounded_errors(prefix):
    """Keep parser/OS messages (which may contain source paths/text) private."""
    import functools
    def decorate(function):
        @functools.wraps(function)
        def wrapped(*args,**kwargs):
            try:return function(*args,**kwargs)
            except SourceError:raise
            except Exception as error:raise SourceError(prefix+'_'+type(error).__name__.upper()) from None
        return wrapped
    return decorate
