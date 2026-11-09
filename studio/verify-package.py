"""Read-only verification of packaged bytes. Extra installed dependencies are allowed."""
from pathlib import Path, PurePosixPath
import hashlib,json,sys
root=Path(__file__).resolve().parent.parent
manifest=root/'PACKAGE_INVENTORY.json'
data=manifest.read_bytes()
expected=(root/'PACKAGE_INVENTORY.json.sha256').read_text().split()[0]
if hashlib.sha256(data).hexdigest()!=expected: raise SystemExit('MANIFEST_DIGEST_MISMATCH')
obj=json.loads(data); misses=[]
for item in obj['files']:
    rel=PurePosixPath(item['path'])
    if rel.is_absolute() or '..' in rel.parts: raise SystemExit('UNSAFE_MANIFEST_PATH')
    p=root.joinpath(*rel.parts)
    if p.is_symlink() or not p.is_file(): misses.append([str(rel),'MISSING_OR_SYMLINK']); continue
    if not p.resolve().is_relative_to(root.resolve()): raise SystemExit('PATH_ESCAPE')
    b=p.read_bytes()
    if len(b)!=item['bytes'] or hashlib.sha256(b).hexdigest()!=item['sha256']: misses.append([str(rel),'CONTENT_MISMATCH'])
print(json.dumps({'checked_files':len(obj['files']),'mismatches':misses,'result':'PACKAGE_BYTES_MATCH' if not misses else 'PACKAGE_MISMATCH','runtime_admission':False},indent=2))
sys.exit(bool(misses))
