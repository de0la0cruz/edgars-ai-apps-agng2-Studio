"""Private Unix effect primitive. Invoke through cli.mjs, never as authority.

All path traversal is descriptor-relative with O_NOFOLLOW. No overwrite,
rename, deletion, recovery loop, network or subprocess execution exists here.
"""
import hashlib
import json
import os
import re
import stat
import sys
import time

LIMIT = 1048576
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class Hold(Exception):
    def __init__(self, code, exit_code=2):
        super().__init__(code)
        self.code, self.exit_code = code, exit_code


def require(ok, code):
    if not ok:
        raise Hold(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def open_absolute(name):
    require(isinstance(name, str) and name.startswith("/"), "ABSOLUTE_TARGET_REQUIRED")
    parts = name[1:].split("/")
    require(all(p and p not in (".", "..") for p in parts), "TARGET_PATH_ESCAPE")
    current = os.open("/", DIRECTORY)
    try:
        for part in parts:
            child = os.open(part, DIRECTORY, dir_fd=current)
            os.close(current)
            current = child
        return current
    except BaseException:
        os.close(current)
        raise


def identity(fd, expected):
    value = os.fstat(fd)
    require(stat.S_ISDIR(value.st_mode), "TARGET_NOT_DIRECTORY")
    require((value.st_dev, value.st_ino, value.st_uid, value.st_gid) ==
            (expected["device"], expected["inode"], expected["uid"], expected["gid"]), "TARGET_IDENTITY_DRIFT")
    require(stat.S_IMODE(value.st_mode) == 0o700 and value.st_uid == os.getuid(), "TARGET_PERMISSION_DRIFT")


def read_file(parent, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and
                before.st_uid == os.getuid() and stat.S_IMODE(before.st_mode) == 0o600, "FILE_TYPE_OR_MODE")
        require(before.st_size <= LIMIT, "FILE_BUDGET")
        data = b""
        while len(data) <= LIMIT:
            chunk = os.read(fd, min(65536, LIMIT + 1 - len(data)))
            if not chunk:
                break
            data += chunk
        after = os.fstat(fd)
        named = os.stat(name, dir_fd=parent, follow_symlinks=False)
        require(len(data) == before.st_size and before.st_mtime_ns == after.st_mtime_ns and
                before.st_ctime_ns == after.st_ctime_ns and before.st_ino == named.st_ino and
                before.st_dev == named.st_dev and named.st_nlink == 1, "FILE_CHANGED")
        return data
    finally:
        os.close(fd)


def create_file(parent, name, data):
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        pending = memoryview(data)
        while pending:
            written = os.write(fd, pending)
            require(written > 0, "SHORT_WRITE")
            pending = pending[written:]
        os.fsync(fd)
    finally:
        os.close(fd)
    os.fsync(parent)
    require(read_file(parent, name) == data, "READBACK_DRIFT")


def check_target(target):
    require(target["sync_mode"] == "LOCAL_ONLY" and
            target["projection_namespace"] == "CERG-PROJECTION" and
            target["draft_namespace"] == "OWNER-DRAFTS", "TARGET_POLICY_HOLD")
    expected = {item["relative_path"]: item for item in target["directories"]}
    require(set(expected) == {"", ".obsidian", "CERG-PROJECTION", "OWNER-DRAFTS"}, "TARGET_SHAPE")
    root = open_absolute(target["path"])
    try:
        identity(root, expected[""])
        for name in (".obsidian", "OWNER-DRAFTS", "CERG-PROJECTION"):
            child = os.open(name, DIRECTORY, dir_fd=root)
            try:
                identity(child, expected[name])
                if name == ".obsidian":
                    # This first local-only canary excludes app/plugin/Sync setup.
                    require(os.listdir(child) == [], "OBSIDIAN_CONFIG_CHANGED")
            finally:
                os.close(child)
        return root
    except BaseException:
        os.close(root)
        raise


def execute(packet):
    require(os.open in os.supports_dir_fd and os.mkdir in os.supports_dir_fd and
            os.stat in os.supports_dir_fd, "DESCRIPTOR_OPERATIONS_UNAVAILABLE")
    mode = packet["mode"]
    require(mode in ("target", "inspect", "apply"), "MODE")
    target = packet["target"]
    root = check_target(target)
    namespace = None
    slot_fd = None
    touched = False
    try:
        if mode == "target":
            return {"terminal": "TARGET_IDENTITY_VERIFIED", "writes": 0, "green": False, "live": False}
        namespace = os.open("CERG-PROJECTION", DIRECTORY, dir_fd=root)
        require(bool(re.fullmatch("[a-f0-9]{64}", packet["slot"])), "SLOT")
        intent, note, receipt = (packet[k].encode("utf-8") for k in ("intent", "note", "receipt"))
        require(len(intent) <= LIMIT and len(note) <= 262144 and len(receipt) <= LIMIT, "BYTE_BUDGET")
        record = json.loads(receipt)
        require(record["intentSha256"] == sha(intent) and record["outputSha256"] == sha(note) and
                record["green"] is False and record["live"] is False, "PACKET_DIGEST")
        try:
            slot_fd = os.open(packet["slot"], DIRECTORY, dir_fd=namespace)
            existing = True
        except FileNotFoundError:
            existing = False
        if not existing and mode == "inspect":
            return {"terminal": "PREPARED_NOT_EXECUTED", "writes": 0, "green": False, "live": False}
        if not existing:
            require(packet["expiresAtMs"] > time.time() * 1000 + 1000, "EXECUTION_WINDOW_HOLD")
            os.fsync(namespace)  # Detect unsupported directory durability before effects.
            try:
                os.mkdir(packet["slot"], 0o700, dir_fd=namespace)
                touched = True
            except FileExistsError:
                raise Hold("RECONCILING_UNKNOWN_EFFECT", 4)
            os.fsync(namespace)
            slot_fd = os.open(packet["slot"], DIRECTORY, dir_fd=namespace)
            create_file(slot_fd, "INTENT.json", intent)
            create_file(slot_fd, "projection.md", note)
            create_file(slot_fd, "RECEIPT.json", receipt)
        slot_stat = os.fstat(slot_fd)
        require(slot_stat.st_uid == os.getuid() and stat.S_IMODE(slot_stat.st_mode) == 0o700, "SLOT_MODE")
        try:
            saved_intent = read_file(slot_fd, "INTENT.json")
            saved_note = read_file(slot_fd, "projection.md")
            saved_receipt = read_file(slot_fd, "RECEIPT.json")
        except FileNotFoundError:
            raise Hold("RECONCILING_UNKNOWN_EFFECT", 4)
        require(saved_intent == intent and saved_note == note, "DRIFT_PRESERVED")
        if mode == "apply":
            require(saved_receipt == receipt, "RECEIPT_DRIFT_PRESERVED")
        else:
            saved = json.loads(saved_receipt)
            require(saved["intentSha256"] == sha(intent) and saved["outputSha256"] == sha(note) and
                    saved["green"] is False and saved["live"] is False, "RECEIPT_DRIFT_PRESERVED")
        # Check named ancestors again; no transparent recovery after a rename.
        check = check_target(target)
        os.close(check)
        named = os.stat(packet["slot"], dir_fd=namespace, follow_symlinks=False)
        require(named.st_ino == slot_stat.st_ino and named.st_dev == slot_stat.st_dev, "SLOT_MOVED")
        return {
            "terminal": "PROJECTION_WRITTEN_AUDIT_PENDING" if touched else "IDENTICAL_NOOP",
            "writes": 3 if touched else 0,
            "outputPath": target["path"] + "/CERG-PROJECTION/" + packet["slot"] + "/projection.md",
            "outputSha256": sha(saved_note),
            "receiptPath": target["path"] + "/CERG-PROJECTION/" + packet["slot"] + "/RECEIPT.json",
            "receiptSha256": sha(saved_receipt),
            "green": False, "live": False,
        }
    except BaseException as error:
        if touched:
            raise Hold("RECONCILING_UNKNOWN_EFFECT", 4) from error
        raise
    finally:
        for fd in (slot_fd, namespace, root):
            if fd is not None:
                os.close(fd)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        raw = sys.stdin.buffer.read(LIMIT + 1)
        require(len(raw) <= LIMIT, "BYTE_BUDGET")
        answer = execute(json.loads(raw))
        sys.stdout.write(json.dumps(answer, separators=(",", ":")))
    except Hold as error:
        sys.stdout.write(json.dumps({"code": error.code, "green": False, "live": False}))
        sys.exit(error.exit_code)
    except Exception:
        sys.stdout.write('{"code":"STORAGE_REFUSED","green":false,"live":false}')
        sys.exit(2)
