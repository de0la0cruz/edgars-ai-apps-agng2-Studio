"""Private create-once artifacts and exact-reference validation."""
from __future__ import annotations
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat


class Hold(RuntimeError):
    pass


def canonical(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, indent=2) + '\n').encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def physical(path, *, exists=True):
    path = Path(path).absolute()
    if path.resolve(strict=exists) != path:
        raise Hold('PATH_NOT_PHYSICAL')
    for parent in [path, *path.parents]:
        if parent.is_symlink():
            raise Hold('SYMLINK_REFUSED')
    return path


def contained(path, root, *, exists=True):
    path, root = physical(path, exists=exists), physical(root)
    if path == root or root not in path.parents:
        raise Hold('OUTPUT_OUTSIDE_RUN')
    return path


def read_bytes(path, cap=16 * 1024**2):
    path = physical(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_size > cap:
            raise Hold('ARTIFACT_SIZE_OR_TYPE')
        chunks, total = [], 0
        while total < before.st_size:
            chunk = os.read(fd, min(1024**2, before.st_size - total))
            if not chunk:
                raise Hold('ARTIFACT_TRUNCATED')
            chunks.append(chunk)
            total += len(chunk)
        after = os.fstat(fd)
        if (before.st_ino, before.st_size, before.st_mtime_ns) != (after.st_ino, after.st_size, after.st_mtime_ns):
            raise Hold('ARTIFACT_CHANGED')
        return b''.join(chunks)
    finally:
        os.close(fd)


def strict_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise Hold('DUPLICATE_JSON_KEY')
            result[key] = value
        return result
    def invalid(_):
        raise Hold('NONFINITE_JSON_NUMBER')
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid)


def read_json(path):
    return strict_json(read_bytes(path))


def ref(path):
    raw = read_bytes(path)
    return {'path': str(physical(path)), 'bytes': len(raw), 'sha256': digest(raw)}


def verify_ref(item, root):
    path = contained(item['path'], root)
    raw = read_bytes(path)
    if len(raw) != item['bytes'] or digest(raw) != item['sha256']:
        raise Hold('ARTIFACT_DIGEST_MISMATCH')
    return raw


def write_once(path, value, *, raw=False):
    path = physical(path, exists=False)
    physical(path.parent)
    data = value if raw else canonical(value)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    return ref(path)


@contextlib.contextmanager
def lock(path):
    physical(path, exists=False)
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Hold('ANOTHER_STUDIO_RUN_IS_ACTIVE') from None
        yield
    finally:
        os.close(fd)
