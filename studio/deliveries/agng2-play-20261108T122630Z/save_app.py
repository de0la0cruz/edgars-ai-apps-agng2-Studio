#!/usr/bin/env python3
"""Copy a verified existing app and handoff; never claim million-run completion."""
from pathlib import Path, PurePosixPath
import hashlib, json, os, shutil, stat, subprocess, zipfile
from datetime import datetime, timezone

WORK = Path(__file__).resolve().parent
REPO = WORK.parents[2]
HOME_DIR = Path("/Users/edgardelacruz")
CLOUD = HOME_DIR / "Library/Mobile Documents/com~apple~CloudDocs"
APP_SOURCE = CLOUD / "AGNG-Play-App-2026-10-31-203412Z"
HANDOFF = CLOUD / "AGNG2/Handoff/AGNG2 SC0 FULL PARAMETERIZED HANDOFF v2 20261107T2107Z"
HISTORICAL = REPO / "GENERATIONS/TreeInfinity"
PAYLOAD = WORK / "AGNG2 Play"
STAMP = WORK.name.removeprefix("agng2-play-")
DELIVERY_NAME = "AGNG2 Play - " + STAMP
DESTINATIONS = [
    HOME_DIR / "Desktop/agng2" / DELIVERY_NAME,
    CLOUD / "AGNG2" / DELIVERY_NAME,
]

def digest(data):
    return hashlib.sha256(data).hexdigest()

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))

def write_new(path, data, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with path.open("xb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.chmod(path, mode)

def copy_checked(source, destination, expected_size=None, expected_digest=None):
    if source.is_symlink() or not source.is_file():
        raise RuntimeError("Source must be a regular non-symlink file: " + str(source))
    data = source.read_bytes()
    if expected_size is not None and len(data) != expected_size:
        raise RuntimeError("Source size mismatch: " + str(source))
    if expected_digest is not None and digest(data) != expected_digest:
        raise RuntimeError("Source digest mismatch: " + str(source))
    # Copy data and modes only; preserve the original iCloud/Finder metadata in place.
    # The original signed app's FinderInfo xattr is not part of its signed bytes.
    write_new(destination, data, stat.S_IMODE(source.stat().st_mode))
    if destination.read_bytes() != data:
        raise RuntimeError("Destination byte mismatch: " + str(destination))

def safe_relative(value):
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts:
        raise RuntimeError("Unsafe manifest path")
    return path

def all_files(root):
    return sorted(p for p in root.rglob("*") if p.is_file())

def main():
    if PAYLOAD.exists() or any(p.exists() for p in DESTINATIONS):
        raise RuntimeError("Create-once output exists; reconcile it before retrying.")
    app_manifest = read_json(APP_SOURCE / "bundle-manifest.json")
    handoff_manifest = read_json(HANDOFF / "MANIFEST.json")
    parameters = read_json(HANDOFF / "PARAMETERS.json")
    if parameters["target"]["accepted_essays"] != 1_000_000 or parameters["target"]["completed_genuine_essays"] != 0:
        raise RuntimeError("Handoff target changed; review before packaging.")

    for item in app_manifest["files"]:
        rel = safe_relative(item["relative_path"])
        copy_checked(APP_SOURCE.joinpath(*rel.parts), PAYLOAD.joinpath(*rel.parts), item["bytes"], item["sha256"])
    copy_checked(APP_SOURCE / "bundle-manifest.json", PAYLOAD / "Evidence/Original app bundle manifest.json")

    handoff_output = PAYLOAD / "Handoff" / HANDOFF.name
    for item in handoff_manifest["files"]:
        rel = safe_relative(item["path"])
        copy_checked(HANDOFF.joinpath(*rel.parts), handoff_output.joinpath(*rel.parts), item["bytes"], item["sha256"])
    for name in ("MANIFEST.json", "SHA256SUMS.txt"):
        copy_checked(HANDOFF / name, handoff_output / name)

    export_check = read_json(HISTORICAL / "EXPORT_CHECK.1000.v2.json")
    exports = {x["filename"]: x for x in export_check["exports"]}
    for name in ("AGNG_TREE_INFINITY_1000_SHORT_ESSAYS.txt", "AGNG_TREE_INFINITY_TITLE_INDEX.txt", "SOURCE_MANIFEST.v5.json", "EXPORT_CHECK.1000.v2.json"):
        expected = exports.get(name, {})
        copy_checked(HISTORICAL / name, PAYLOAD / "Generations/Historical TreeInfinity 1000" / name, expected.get("bytes"), expected.get("sha256"))

    native = subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "--verbose=2", str(PAYLOAD / "AGNG Play.app")], capture_output=True, text=True, timeout=20)
    if native.returncode:
        raise RuntimeError("Copied native app signature did not verify: " + native.stderr.strip())
    verifier = subprocess.run(["/usr/bin/python3", "-B", str(handoff_output / "VERIFY_HANDOFF.py")], capture_output=True, text=True, timeout=20)
    if verifier.returncode:
        raise RuntimeError("Copied handoff failed its own verifier.")
    runtime = read_json(WORK / "runtime-check.json") if (WORK / "runtime-check.json").exists() else {"status": "NOT_CHECKED"}
    state = {
        "schema": "agng2.app-save.incomplete-million-run.v1",
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "complete": False,
        "kind": "EXISTING_INSTALLED_STUDIO_LAUNCHER_WITH_VERIFIED_HANDOFF",
        "self_contained": False,
        "installed_studio": str(REPO),
        "requested_accepted_essays": 1_000_000,
        "accepted_essays_in_verified_handoff": 0,
        "verified_handoff_observed_utc": parameters["prepared_at_utc"],
        "historical_draft_count_from_export_receipt": 1000,
        "historical_drafts_count_toward_million_run": False,
        "new_generation_started": False,
        "provider_calls_by_this_save": 0,
        "native_signature": "PASS",
        "handoff_integrity": json.loads(verifier.stdout),
        "runtime": runtime,
        "mini_ssh": "AUTHENTICATION_FAILED",
        "full_source_transfer": "NOT_VERIFIED",
        "generation_admission": "NOT_ESTABLISHED",
        "included_only_billing_control": "NOT_ESTABLISHED",
        "icloud_remote_sync": "NOT_YET_OBSERVED",
        "next_unfinished_action": "Restore authenticated Mini access for the current source/application transfer; reconcile the verified handoff's current Studio production controls before generation.",
    }
    write_new(PAYLOAD / "Evidence/Save state.json", (json.dumps(state, indent=2) + "\n").encode())
    notice = (
        "AGNG2 Play - saved application and handoff\n\n"
        "THE ONE-MILLION-ESSAY RUN IS NOT COMPLETE.\n"
        "The verified November 7 SC0 handoff records 0 accepted genuine essays for that run.\n"
        "The included historical TreeInfinity export contains 1,000 direct drafts; they are\n"
        "not counted as accepted outputs of the million-essay run.\n\n"
        "Double-click AGNG Play.app to open the existing Studio installation on this Mac.\n"
        "Open AGNG Play.command is an alternative. The app uses the installed Studio at:\n"
        + str(REPO) + "\n"
        "This is an installed-app launcher, not a portable self-contained engine.\n"
        "See README.md for the original launcher instructions. Its installed runtime and\n"
        "services must be available. Starting a research run is a separate browser action.\n\n"
        "Handoff/ preserves the verified current SC0 handoff and its exact evidence.\n"
        "Generations/ preserves the historical 1,000-draft edition with its provenance.\n"
        "Evidence/Save state.json records what was and was not verified in this save.\n"
        "SHA256SUMS.txt and PACKAGE_MANIFEST.json bind all packaged bytes.\n\n"
        "Production still needs the current Mini source/application transfer, full source\n"
        "preparation and the authentic Studio generation controls described in the handoff.\n"
        "No paid generation or million-essay completion is claimed by this export.\n"
        "iCloud local placement and actual upload completion are checked separately.\n"
    )
    write_new(PAYLOAD / "START HERE - RUN INCOMPLETE.txt", notice.encode())

    files = []
    for path in all_files(PAYLOAD):
        data = path.read_bytes()
        files.append({"path": path.relative_to(PAYLOAD).as_posix(), "bytes": len(data), "sha256": digest(data)})
    package_manifest = {"schema": "agng2.saved-app-package.v1", "complete_million_run": False, "files": files}
    manifest_bytes = (json.dumps(package_manifest, indent=2) + "\n").encode()
    write_new(PAYLOAD / "PACKAGE_MANIFEST.json", manifest_bytes)
    sums = "".join(item["sha256"] + "  " + item["path"] + "\n" for item in files)
    sums += digest(manifest_bytes) + "  PACKAGE_MANIFEST.json\n"
    write_new(PAYLOAD / "SHA256SUMS.txt", sums.encode())
    archive = WORK / "AGNG2 Play.zip"
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for path in all_files(PAYLOAD):
            z.write(path, (Path(PAYLOAD.name) / path.relative_to(PAYLOAD)).as_posix())
    archive_hash = digest(archive.read_bytes())
    write_new(WORK / "AGNG2 Play.zip.sha256", (archive_hash + "  AGNG2 Play.zip\n").encode())
    receipts = []
    for destination in DESTINATIONS:
        destination.mkdir(parents=True, exist_ok=False, mode=0o700)
        for source in all_files(PAYLOAD):
            copy_checked(source, destination / PAYLOAD.name / source.relative_to(PAYLOAD))
        copy_checked(archive, destination / archive.name)
        copy_checked(WORK / "AGNG2 Play.zip.sha256", destination / "AGNG2 Play.zip.sha256")
        receipt = {
            "schema": "agng2.saved-app-delivery.v1",
            "destination": str(destination),
            "files_copied_and_read_back": len(all_files(PAYLOAD)) + 2,
            "payload_bytes": sum(p.stat().st_size for p in all_files(PAYLOAD)),
            "archive_bytes": archive.stat().st_size,
            "archive_sha256": archive_hash,
            "package_manifest_sha256": digest(manifest_bytes),
            "local_byte_verification": "PASS",
            "complete_million_run": False,
            "accepted_essays_in_verified_handoff": 0,
            "icloud_upload": "NOT_YET_OBSERVED" if destination.is_relative_to(CLOUD) else "NOT_APPLICABLE",
        }
        write_new(destination / "DELIVERY_RECEIPT.json", (json.dumps(receipt, indent=2) + "\n").encode())
        receipts.append(receipt)
    write_new(WORK / "save-result.json", (json.dumps({"deliveries": receipts, "state": state}, indent=2) + "\n").encode())
    print(json.dumps({"deliveries": receipts, "native_signature": "PASS", "runtime": runtime}, indent=2))

if __name__ == "__main__":
    main()

