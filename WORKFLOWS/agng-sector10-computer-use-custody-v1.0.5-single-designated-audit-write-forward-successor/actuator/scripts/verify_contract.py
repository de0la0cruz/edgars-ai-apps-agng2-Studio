#!/usr/bin/env python3
"""Portable static and action-contract verifier for the optional macOS actuator."""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys
import unicodedata


ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE_ROOT = ROOT / "Sources" / "AGNGActuator"
MAX_ACTION_BYTES = 65_536
MAX_DARWIN_SUN_PATH_BYTES = 104

ALLOWED_SWIFT_IMPORTS = {
    "AppKit",
    "ApplicationServices",
    "CryptoKit",
    "Darwin",
    "Foundation",
    "Security",
    "SystemConfiguration",
}

BANNED_SOURCE_TOKENS = {
    "NSPasteboard": "clipboard API",
    "pbcopy": "clipboard executable",
    "pbpaste": "clipboard executable",
    "NSTask": "process execution API",
    "Process(": "process execution API",
    "system(": "shell execution API",
    "popen(": "shell execution API",
    "posix_spawn": "process execution API",
    "fork(": "process creation API",
    "execv": "process replacement API",
    "execl": "process replacement API",
    "NSWorkspace.shared.open": "application or URL launch API",
    "AXIsProcessTrustedWithOptions": "TCC prompt API",
    "kAXTrustedCheckOptionPrompt": "TCC prompt option",
    "CGRequestPostEventAccess": "TCC mutation/prompt API",
    "CGRequestListenEventAccess": "TCC mutation/prompt API",
    "AuthorizationExecuteWithPrivileges": "privilege escalation API",
    "SMAppService": "automatic service activation API",
    "launchctl": "automatic service activation command",
    "osascript": "arbitrary AppleScript execution",
    "/bin/": "absolute executable path",
    "/usr/bin/": "absolute executable path",
}

REQUIRED_SOURCE_TOKENS = {
    '"KEY_CHORD"',
    '"TEXT_ENTRY_WITHOUT_CLIPBOARD"',
    '"POINTER_CLICK"',
    '"VALIDATE_ACTUATION"',
    '"REPORT_ACTUATION"',
    "actionAuthorizationId",
    '"POSTED_AWAITING_READBACK"',
    '"PARTIAL_OR_UNKNOWN"',
    '"AGNG-SECTOR10-CUSTODY/1"',
    "CGPreflightPostEventAccess()",
    "CGPreflightListenEventAccess()",
    "CGEvent.tapCreate(",
    "options: .listenOnly",
    "CGEvent.tapIsEnabled",
    "DisplayTopologyProbe",
    ".eventSourceUserData",
    "FOCUS_OR_WINDOW_MISMATCH_BEFORE_BATCH",
    "UNTAGGED_HUMAN_OR_FOREIGN_INPUT_DETECTED",
    "BROKER_SOCKET_MODE_NOT_0600",
    "reservationId",
    "brokerReports",
    "AGNG_COMPUTER_USE_ACTUATION_RECEIPT_ENCODING_FAILURE",
    '"--probe-focus"',
    '"AGNG_COMPUTER_USE_FOCUS_PROBE"',
    '"FOCUS_PROBE_OBSERVED_NO_EFFECT"',
    "rawWindowTitlePresent: false",
    "screenshotsCaptured: false",
    "eventsPosted: 0",
    "brokerContacted: false",
    "clipboardAccessed: false",
    "tccMutationAttempted: false",
    "secretValuesPresent: false",
    '"COOPERATIVE_FENCED_EVENT_TAP_AND_BROKER_GUI_LEASE"',
    "Darwin.exit(receiptEncoded ? exitCode : 1)",
}


class VerificationError(Exception):
    pass


def duplicate_rejecting_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise VerificationError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def exact_keys(value: object, expected: set[str], location: str) -> dict[str, object]:
    if not isinstance(value, dict):
        raise VerificationError(f"{location} must be an object")
    if set(value) != expected:
        raise VerificationError(f"{location} keys do not match the closed contract")
    return value


def is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def require_ascii_identifier(value: object, location: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value):
        raise VerificationError(f"{location} is not a bounded identifier")
    return value


def require_sha256(value: object, location: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        raise VerificationError(f"{location} is not a lowercase SHA-256 digest")
    return value


def validate_action_contract(path: pathlib.Path | None) -> str:
    data = sys.stdin.buffer.read(MAX_ACTION_BYTES + 1) if path is None else path.read_bytes()
    if len(data) > MAX_ACTION_BYTES:
        raise VerificationError("action exceeds 65536-byte bound")
    bounded = data[:-2] if data.endswith(b"\r\n") else (data[:-1] if data.endswith(b"\n") else data)
    try:
        root = json.loads(
            bounded.decode("utf-8"),
            object_pairs_hook=duplicate_rejecting_object,
            parse_float=lambda _: (_ for _ in ()).throw(VerificationError("floats are forbidden")),
            parse_constant=lambda _: (_ for _ in ()).throw(VerificationError("non-finite number forbidden")),
        )
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise VerificationError("action is not valid UTF-8 JSON") from error

    canonical = json.dumps(
        root,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
        sort_keys=True,
    ).encode("utf-8")
    if canonical != bounded:
        raise VerificationError("action is not compact sorted-key canonical JSON")

    root = exact_keys(
        root,
        {"schemaVersion", "documentClass", "actionAuthorizationId", "actionId", "requestedMode", "operationIntentSha256", "lease", "expectedFocus", "action"},
        "root",
    )
    if root["schemaVersion"] != "1.0" or root["documentClass"] != "AGNG_COMPUTER_USE_ACTION":
        raise VerificationError("action protocol identity mismatch")
    if not isinstance(root["actionAuthorizationId"], str) or not re.fullmatch(r"actauth_[0-9a-f]{32}", root["actionAuthorizationId"]):
        raise VerificationError("actionAuthorizationId must be an opaque actauth_<32hex> identifier")
    if not isinstance(root["actionId"], str) or not re.fullmatch(r"act_[0-9a-f]{32}", root["actionId"]):
        raise VerificationError("actionId must be an opaque act_<32hex> identifier")
    if root["requestedMode"] not in {"DRY_RUN", "LIVE"}:
        raise VerificationError("requestedMode is unsupported")
    require_sha256(root["operationIntentSha256"], "operationIntentSha256")

    lease = exact_keys(
        root["lease"],
        {"leaseId", "epochId", "fence", "scopeDigestSha256", "expiresAtUtc"},
        "lease",
    )
    require_ascii_identifier(lease["leaseId"], "lease.leaseId")
    require_ascii_identifier(lease["epochId"], "lease.epochId")
    if not is_int(lease["fence"]) or not 1 <= lease["fence"] <= 9_007_199_254_740_991:
        raise VerificationError("lease.fence must be a positive integer")
    require_sha256(lease["scopeDigestSha256"], "lease.scopeDigestSha256")
    if not isinstance(lease["expiresAtUtc"], str):
        raise VerificationError("lease.expiresAtUtc must be a string")

    focus = exact_keys(
        root["expectedFocus"],
        {"consoleUser", "consoleUid", "frontmostBundleId", "frontmostPid", "focusedWindow"},
        "expectedFocus",
    )
    require_ascii_identifier(focus["consoleUser"], "expectedFocus.consoleUser")
    if not is_int(focus["consoleUid"]) or focus["consoleUid"] <= 0:
        raise VerificationError("expectedFocus.consoleUid must be positive")
    if not isinstance(focus["frontmostBundleId"], str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9.-]{0,254}", focus["frontmostBundleId"]
    ):
        raise VerificationError("expectedFocus.frontmostBundleId invalid")
    if not is_int(focus["frontmostPid"]) or focus["frontmostPid"] <= 0:
        raise VerificationError("expectedFocus.frontmostPid must be positive")
    window = exact_keys(
        focus["focusedWindow"],
        {"role", "subrole", "titleSha256", "frameRoundedPoints"},
        "expectedFocus.focusedWindow",
    )
    if window["role"] != "AXWindow" or not isinstance(window["subrole"], str) or not re.fullmatch(
        r"AX[A-Za-z0-9_]{1,126}", window["subrole"]
    ):
        raise VerificationError("focused-window role/subrole invalid")
    require_sha256(window["titleSha256"], "focusedWindow.titleSha256")
    frame = exact_keys(window["frameRoundedPoints"], {"x", "y", "width", "height"}, "window frame")
    if not all(is_int(frame[key]) for key in frame):
        raise VerificationError("window frame values must be integers")
    if frame["width"] <= 0 or frame["height"] <= 0:
        raise VerificationError("window frame dimensions must be positive")

    action = root["action"]
    if not isinstance(action, dict) or not isinstance(action.get("type"), str):
        raise VerificationError("action must be a typed object")
    action_type = action["type"]
    if action_type == "KEY_CHORD":
        action = exact_keys(action, {"type", "keyChord"}, "action")
        payload = exact_keys(action["keyChord"], {"keyCode", "modifiers", "repeatCount"}, "keyChord")
        if not is_int(payload["keyCode"]) or not 0 <= payload["keyCode"] <= 127:
            raise VerificationError("keyCode out of bounds")
        if not is_int(payload["repeatCount"]) or not 1 <= payload["repeatCount"] <= 8:
            raise VerificationError("repeatCount out of bounds")
        if not isinstance(payload["modifiers"], list) or len(payload["modifiers"]) != len(set(payload["modifiers"])):
            raise VerificationError("modifiers invalid")
        if not set(payload["modifiers"]) <= {"COMMAND", "CONTROL", "OPTION", "SHIFT", "FUNCTION"}:
            raise VerificationError("modifier unsupported")
    elif action_type == "TEXT_ENTRY_WITHOUT_CLIPBOARD":
        action = exact_keys(action, {"type", "textEntryWithoutClipboard"}, "action")
        payload = exact_keys(action["textEntryWithoutClipboard"], {"text"}, "textEntryWithoutClipboard")
        text = payload["text"]
        if not isinstance(text, str) or not 1 <= len(text) <= 512:
            raise VerificationError("text scalar count out of bounds")
        if any(unicodedata.category(character) in {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"} for character in text):
            raise VerificationError("text contains a forbidden Unicode category")
    elif action_type == "POINTER_CLICK":
        action = exact_keys(action, {"type", "pointerClick"}, "action")
        payload = exact_keys(action["pointerClick"], {"x", "y", "button", "clickCount"}, "pointerClick")
        if payload["button"] != "LEFT" or not is_int(payload["clickCount"]) or not 1 <= payload["clickCount"] <= 2:
            raise VerificationError("pointer click is outside the narrow contract")
        if not is_int(payload["x"]) or not is_int(payload["y"]):
            raise VerificationError("pointer coordinates must be integers")
        if not (frame["x"] <= payload["x"] < frame["x"] + frame["width"]):
            raise VerificationError("pointer x coordinate is outside expected window")
        if not (frame["y"] <= payload["y"] < frame["y"] + frame["height"]):
            raise VerificationError("pointer y coordinate is outside expected window")
    else:
        raise VerificationError("unsupported action type")

    intent = {
        "schemaVersion": "1.0",
        "documentClass": "AGNG_COMPUTER_USE_OPERATION_INTENT",
        "actionId": root["actionId"],
        "requestedMode": root["requestedMode"],
        "expectedFocus": root["expectedFocus"],
        "action": root["action"],
    }
    intent_bytes = json.dumps(intent, ensure_ascii=False, allow_nan=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    if root["operationIntentSha256"] != hashlib.sha256(intent_bytes).hexdigest():
        raise VerificationError("operationIntentSha256 does not bind the lease-independent action intent")

    return hashlib.sha256(canonical).hexdigest()


def verify_sources() -> dict[str, object]:
    package_manifest = (ROOT / "Package.swift").read_text(encoding="utf-8")
    manifest_bans = [
        ".package(", "dependencies:", ".binaryTarget(", ".plugin(",
        ".systemLibrary(", "unsafeFlags("
    ]
    if any(token in package_manifest for token in manifest_bans):
        raise VerificationError("external or unsafe Swift package facility found")
    if '.macOS(.v13)' not in package_manifest:
        raise VerificationError("macOS deployment floor is not explicit")

    swift_files = sorted(SOURCE_ROOT.rglob("*.swift"))
    if not swift_files:
        raise VerificationError("Swift sources missing")
    combined = ""
    for path in swift_files:
        text = path.read_text(encoding="utf-8")
        combined += f"\nFILE:{path.relative_to(ROOT).as_posix()}\n" + text
        imports = set(re.findall(r"^import\s+([A-Za-z0-9_]+)\s*$", text, re.MULTILINE))
        unexpected = imports - ALLOWED_SWIFT_IMPORTS
        if unexpected:
            raise VerificationError(f"unsupported Swift import in {path.name}: {sorted(unexpected)}")
        for token, description in BANNED_SOURCE_TOKENS.items():
            if token in text:
                raise VerificationError(f"forbidden {description} token in {path.name}: {token}")

    missing = sorted(token for token in REQUIRED_SOURCE_TOKENS if token not in combined)
    if missing:
        raise VerificationError(f"required fail-closed source token missing: {missing}")
    if "MEDIATED_EVENT_TAP" in combined:
        raise VerificationError("same-UID actuator receipt must not self-assert MEDIATED")

    probe_source_path = SOURCE_ROOT / "FocusProbeCommand.swift"
    if not probe_source_path.is_file():
        raise VerificationError("read-only focus probe source is missing")
    probe_source = probe_source_path.read_text(encoding="utf-8")
    probe_forbidden = {
        "BrokerClient(": "broker contact",
        "CGEvent(": "event construction",
        ".post(": "event posting",
        "InputReader": "action input execution",
        "FileHandle.standardInput": "unbounded probe input",
    }
    for token, description in probe_forbidden.items():
        if token in probe_source:
            raise VerificationError(f"focus probe contains forbidden {description}: {token}")

    return {
        "sourceFiles": len(swift_files),
        "sourceSha256": hashlib.sha256(combined.encode("utf-8")).hexdigest(),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--action",
        help="optionally validate one canonical action file; use - for stdin",
    )
    parser.add_argument(
        "--socket-path",
        help="optionally verify a proposed canonical macOS AF_UNIX socket path",
    )
    arguments = parser.parse_args()
    try:
        result = verify_sources()
        if arguments.action:
            action_path = None if arguments.action == "-" else pathlib.Path(arguments.action).resolve(strict=True)
            result["actionSha256"] = validate_action_contract(action_path)
        if arguments.socket_path:
            socket_path = arguments.socket_path
            if not socket_path.startswith("/") or "\x00" in socket_path or "/../" in socket_path:
                raise VerificationError("socket path must be canonical, absolute, and NUL-free")
            socket_bytes_with_nul = len(socket_path.encode("utf-8")) + 1
            if socket_bytes_with_nul > MAX_DARWIN_SUN_PATH_BYTES:
                raise VerificationError(
                    f"socket path needs {socket_bytes_with_nul} bytes; Darwin sun_path permits {MAX_DARWIN_SUN_PATH_BYTES}"
                )
            result["socketPathBytesIncludingNul"] = socket_bytes_with_nul
        result.update(
            {
                "documentClass": "AGNG_ACTUATOR_STATIC_VERIFICATION",
                "liveEventsExecuted": False,
                "status": "PASS",
            }
        )
        print(json.dumps(result, separators=(",", ":"), sort_keys=True))
        return 0
    except (OSError, VerificationError) as error:
        print(
            json.dumps(
                {
                    "documentClass": "AGNG_ACTUATOR_STATIC_VERIFICATION",
                    "error": str(error),
                    "liveEventsExecuted": False,
                    "status": "FAIL",
                },
                separators=(",", ":"),
                sort_keys=True,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
