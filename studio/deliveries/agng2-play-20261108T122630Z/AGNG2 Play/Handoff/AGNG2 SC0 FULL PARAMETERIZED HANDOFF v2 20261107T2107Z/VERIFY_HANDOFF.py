#!/usr/bin/env python3
"""Read-only handoff integrity check; not execution, source coverage or admission."""
import hashlib,json,pathlib,sys
root=pathlib.Path(__file__).resolve().parent
manifest=json.loads((root/"MANIFEST.json").read_text(encoding="utf-8"))
errors=[]
for item in manifest["files"]:
    rel=pathlib.PurePosixPath(item["path"])
    if rel.is_absolute() or ".." in rel.parts:
        errors.append("UNSAFE_PATH");continue
    p=root.joinpath(*rel.parts)
    if p.is_symlink() or not p.is_file():
        errors.append(str(rel)+": missing/not regular");continue
    if getattr(p.stat(),"st_flags",0) & 0x40000000:
        errors.append(str(rel)+": dataless");continue
    data=p.read_bytes()
    if len(data)!=item["bytes"] or hashlib.sha256(data).hexdigest()!=item["sha256"]:
        errors.append(str(rel)+": byte identity mismatch")
params=json.loads((root/"PARAMETERS.json").read_text(encoding="utf-8"))
if params["target"]["accepted_essays"]!=1000000 or params["identity"]["destination"]["executor_lane"]!="SC0":
    errors.append("TARGET_IDENTITY_MISMATCH")
if params["workflow"]["canonical_admission"] or params["workflow"]["full_run_pass"]:
    errors.append("UNSUPPORTED_ADMISSION_CLAIM")
print(json.dumps({"status":"PACKAGE_INTEGRITY_PASS" if not errors else "PACKAGE_INTEGRITY_FAIL","checked_files":len(manifest["files"]),"errors":errors,"proves":"package byte integrity only","genuine_essays":0,"admitted":False,"studio_transfer_proved":False},indent=2))
sys.exit(1 if errors else 0)
