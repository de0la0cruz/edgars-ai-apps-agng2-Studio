#!/usr/bin/env python3
"""Start the installed loopback Studio and open its private owner session."""
from __future__ import annotations

import argparse
import fcntl
import json
import os
from pathlib import Path
import resource
import secrets
import stat
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "runtime/studio-web"
ORIGIN = "http://127.0.0.1:3000"
NODE = "/opt/homebrew/bin/node"
NEXT = ROOT / "studio/next-browser.mjs"
PREPARE = Path("/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/outputs/play-cerg.command")


def private(path: Path, directory: bool = False) -> None:
    info = path.lstat()
    expected = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not expected or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("Studio owner state must be private, owned by this user, and contain no symlinks.")


def read_json(path: Path) -> dict:
    private(path)
    if path.stat().st_size > 8192:
        raise RuntimeError("Studio owner state is invalid.")
    return json.loads(path.read_text())


def create_json(path: Path, data: dict) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w") as handle:
        json.dump(data, handle)
        handle.flush()
        os.fsync(handle.fileno())


def process_start(pid: int) -> str:
    if not isinstance(pid, int) or pid <= 0:
        raise RuntimeError("Studio process identity is invalid.")
    result = subprocess.run(["/bin/ps", "-p", str(pid), "-o", "lstart="],
                            capture_output=True, text=True, timeout=3)
    if result.returncode not in (0, 1) or result.stderr.strip():
        raise RuntimeError("Studio process identity could not be checked.")
    return result.stdout.strip() if result.returncode == 0 else ""


def listener() -> list[int]:
    result = subprocess.run(["/usr/sbin/lsof", "-nP", "-iTCP:3000", "-sTCP:LISTEN", "-t"],
                            capture_output=True, text=True, timeout=3)
    if result.returncode not in (0, 1) or result.stderr.strip():
        raise RuntimeError("Studio port ownership could not be checked.")
    return sorted({int(line) for line in result.stdout.splitlines() if line.isdigit()})


def ready() -> bool:
    # Never use proxy environment settings for a loopback readiness check.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(ORIGIN + "/studio", timeout=2) as response:
            return response.status == 200
    except Exception:
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-open", action="store_true", help="Start services without opening a tab")
    parser.add_argument("--check", action="store_true", help="Only check the owned browser service")
    args = parser.parse_args()
    os.umask(0o077)
    if not STATE.exists():
        STATE.mkdir(mode=0o700)
    private(STATE, directory=True)
    if STATE.resolve() != STATE:
        raise RuntimeError("Studio owner state must not traverse a symlink.")
    marker = STATE / "SERVER.json"
    build = ROOT / "apps/web/.next/studio/BUILD_ID"
    if not build.is_file():
        raise RuntimeError("The Studio browser build is missing. Restore the installed browser build first.")

    def service_state() -> bool:
        current = read_json(marker) if marker.exists() else None
        listeners = listener()
        owned = bool(current and listeners == [current.get("pid")] and
                     process_start(current["pid"]) == current.get("processStart"))
        if listeners and not owned:
            raise RuntimeError("Port 3000 belongs to another process. Studio will not stop or replace an unknown server.")
        if owned and current["buildId"] != build.read_text().strip():
            raise RuntimeError("The browser build changed. Perform a controlled restart of the owned Studio server first.")
        return owned

    if args.check:
        if not service_state() or not ready():
            raise RuntimeError("The owned Studio browser service is not ready. Run the Studio browser launcher.")
        print("Studio browser is live at " + ORIGIN + "/studio")
        return
    lock = STATE / "LAUNCH.lock"
    # An OS lock serializes startup and releases on exit/crash. Keep its inode
    # in place; never clear the independent backend ACTIVE job lock here.
    if lock.exists():
        private(lock)
    lock_fd = os.open(lock, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Another Studio launcher is starting. Wait a moment and open it again.") from None
        owned = service_state()
        capability_path = STATE / "OWNER_CAPABILITY.json"
        if not capability_path.exists():
            create_json(capability_path, {"schema": "cerg-studio-web-owner-v1",
                                          "capability": secrets.token_urlsafe(32)})
        capability = read_json(capability_path)
        if (capability.get("schema") != "cerg-studio-web-owner-v1" or
                not isinstance(capability.get("capability"), str) or
                len(capability["capability"]) != 43 or
                any(ch not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
                    for ch in capability["capability"])):
            raise RuntimeError("Studio owner capability is invalid.")
        subprocess.run([str(PREPARE), "--prepare-only"], check=True, timeout=180)
        if not owned:
            log_path = STATE / "server.log"
            if log_path.exists():
                private(log_path)
            log_fd = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
            environment = {key: os.environ[key] for key in
                           ("HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG") if key in os.environ}
            environment.update({"AGNG_CERG_LOCAL_OWNER": "true", "CERG_WEB_ORIGIN": ORIGIN,
                                "NODE_ENV": "production", "NEXT_TELEMETRY_DISABLED": "1",
                                "PATH": "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"})
            # Node parses the existing .env as data. It is never sourced as shell code.
            command = [NODE, str(NEXT), "start"]
            soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
            resource.setrlimit(resource.RLIMIT_NOFILE, (min(10240, hard), hard))
            with os.fdopen(log_fd, "ab", buffering=0) as log:
                child = subprocess.Popen(command, cwd=ROOT / "apps/web", env=environment,
                                         stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                         start_new_session=True, close_fds=True)
            started = process_start(child.pid)
            if not started:
                raise RuntimeError("Studio server could not start. Its private server.log contains diagnostics.")
            if marker.exists():
                private(marker)
                marker.unlink()
            create_json(marker, {"pid": child.pid, "processStart": started,
                                 "origin": ORIGIN, "buildId": build.read_text().strip()})
            deadline = time.monotonic() + 40
            while time.monotonic() < deadline:
                if child.poll() is not None:
                    raise RuntimeError("Studio server exited. Its private server.log contains diagnostics.")
                if listener() == [child.pid] and ready():
                    break
                time.sleep(0.5)
            else:
                raise RuntimeError("Studio is still starting. Reopen the launcher after checking its private server.log.")
        elif not ready():
            raise RuntimeError("The existing Studio service is not responding; no second server was started.")
        print("Studio browser is live at " + ORIGIN + "/studio")
        if not args.no_open:
            # Fragment is never sent in an HTTP request. The UI removes it
            # immediately, then exchanges it for an HttpOnly owner session.
            subprocess.run(["/usr/bin/open", ORIGIN + "/studio#capability=" + capability["capability"]],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    finally:
        os.close(lock_fd)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never print child commands or the capability-bearing browser URL.
        message = str(error) if isinstance(error, RuntimeError) else "A local startup step failed; inspect Studio service status."
        print("Studio startup stopped: " + message, file=sys.stderr)
        sys.exit(1)
