import AppKit
import ApplicationServices
import Foundation
import SystemConfiguration

struct ObservedFocus {
    let consoleUser: String
    let consoleUid: UInt32
    let frontmostBundleId: String
    let frontmostPid: Int32
    let windowRole: String
    let windowSubrole: String
    let windowTitleSha256: String
    let windowFrameRoundedPoints: RoundedFrame

    func digestSha256() throws -> String {
        let object: [String: Any] = [
            "consoleUid": Int(consoleUid),
            "consoleUser": consoleUser,
            "focusedWindow": [
                "frameRoundedPoints": [
                    "height": windowFrameRoundedPoints.height,
                    "width": windowFrameRoundedPoints.width,
                    "x": windowFrameRoundedPoints.x,
                    "y": windowFrameRoundedPoints.y
                ],
                "role": windowRole,
                "subrole": windowSubrole,
                "titleSha256": windowTitleSha256
            ],
            "frontmostBundleId": frontmostBundleId,
            "frontmostPid": Int(frontmostPid)
        ]
        return CanonicalJSON.sha256Hex(try CanonicalJSON.encodeJSONObject(object))
    }

    func matches(_ expected: ExpectedFocus) -> Bool {
        consoleUser == expected.consoleUser
            && consoleUid == expected.consoleUid
            && frontmostBundleId == expected.frontmostBundleId
            && frontmostPid == expected.frontmostPid
            && windowRole == expected.focusedWindow.role
            && windowSubrole == expected.focusedWindow.subrole
            && windowTitleSha256 == expected.focusedWindow.titleSha256
            && windowFrameRoundedPoints == expected.focusedWindow.frameRoundedPoints
    }
}

enum FocusProbe {
    static func accessibilityTrusted() -> Bool {
        // Deliberately does not request or prompt for a TCC grant.
        AXIsProcessTrusted()
    }

    static func eventPostTrusted() -> Bool {
        // Preflight only. The actuator never asks macOS to modify TCC state.
        CGPreflightPostEventAccess()
    }

    static func eventListenTrusted() -> Bool {
        // Required for physical-input preemption; no permission prompt is issued.
        CGPreflightListenEventAccess()
    }

    static func probe() throws -> ObservedFocus {
        guard accessibilityTrusted() else {
            throw ActuatorError.code("ACCESSIBILITY_TCC_NOT_GRANTED")
        }

        var consoleUid: uid_t = 0
        var consoleGid: gid_t = 0
        guard let consoleName = SCDynamicStoreCopyConsoleUser(nil, &consoleUid, &consoleGid) as String?,
              !consoleName.isEmpty,
              consoleName != "loginwindow" else {
            throw ActuatorError.code("CONSOLE_USER_UNAVAILABLE")
        }

        guard let frontmost = NSWorkspace.shared.frontmostApplication,
              let bundleId = frontmost.bundleIdentifier,
              !bundleId.isEmpty else {
            throw ActuatorError.code("FRONTMOST_APPLICATION_UNAVAILABLE")
        }
        let pid = frontmost.processIdentifier
        guard pid > 0 else {
            throw ActuatorError.code("FRONTMOST_PID_INVALID")
        }

        let application = AXUIElementCreateApplication(pid)
        let focusedWindow = try copyElement(
            from: application,
            attribute: kAXFocusedWindowAttribute,
            unavailableCode: "FOCUSED_AX_WINDOW_UNAVAILABLE"
        )
        var windowPid: pid_t = 0
        guard AXUIElementGetPid(focusedWindow, &windowPid) == .success,
              windowPid == pid else {
            throw ActuatorError.code("FOCUSED_AX_WINDOW_PID_MISMATCH")
        }

        let role = try copyString(
            from: focusedWindow,
            attribute: kAXRoleAttribute,
            unavailableCode: "FOCUSED_AX_WINDOW_ROLE_UNAVAILABLE"
        )
        let subrole = try copyString(
            from: focusedWindow,
            attribute: kAXSubroleAttribute,
            unavailableCode: "FOCUSED_AX_WINDOW_SUBROLE_UNAVAILABLE"
        )
        let title = try copyString(
            from: focusedWindow,
            attribute: kAXTitleAttribute,
            unavailableCode: "FOCUSED_AX_WINDOW_TITLE_UNAVAILABLE"
        )
        let position = try copyPoint(from: focusedWindow, attribute: kAXPositionAttribute)
        let size = try copySize(from: focusedWindow, attribute: kAXSizeAttribute)

        return ObservedFocus(
            consoleUser: consoleName,
            consoleUid: UInt32(consoleUid),
            frontmostBundleId: bundleId,
            frontmostPid: Int32(pid),
            windowRole: role,
            windowSubrole: subrole,
            windowTitleSha256: CanonicalJSON.sha256Hex(
                Data(normalizeWindowTitle(title).utf8)
            ),
            windowFrameRoundedPoints: RoundedFrame(
                x: Int(position.x.rounded()),
                y: Int(position.y.rounded()),
                width: Int(size.width.rounded()),
                height: Int(size.height.rounded())
            )
        )
    }

    static func requireMatch(_ expected: ExpectedFocus) throws -> ObservedFocus {
        let observed = try probe()
        guard observed.matches(expected) else {
            throw ActuatorError.code("FOCUS_OR_WINDOW_MISMATCH")
        }
        return observed
    }

    private static func copyElement(
        from element: AXUIElement,
        attribute: String,
        unavailableCode: String
    ) throws -> AXUIElement {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value,
              CFGetTypeID(value) == AXUIElementGetTypeID() else {
            throw ActuatorError.code(unavailableCode)
        }
        return unsafeBitCast(value, to: AXUIElement.self)
    }

    private static func copyString(
        from element: AXUIElement,
        attribute: String,
        unavailableCode: String
    ) throws -> String {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let string = value as? String else {
            throw ActuatorError.code(unavailableCode)
        }
        return string
    }

    private static func copyPoint(from element: AXUIElement, attribute: String) throws -> CGPoint {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value,
              CFGetTypeID(value) == AXValueGetTypeID() else {
            throw ActuatorError.code("FOCUSED_AX_WINDOW_POSITION_UNAVAILABLE")
        }
        let axValue = unsafeBitCast(value, to: AXValue.self)
        var point = CGPoint.zero
        guard AXValueGetValue(axValue, .cgPoint, &point) else {
            throw ActuatorError.code("FOCUSED_AX_WINDOW_POSITION_INVALID")
        }
        return point
    }

    private static func copySize(from element: AXUIElement, attribute: String) throws -> CGSize {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value,
              CFGetTypeID(value) == AXValueGetTypeID() else {
            throw ActuatorError.code("FOCUSED_AX_WINDOW_SIZE_UNAVAILABLE")
        }
        let axValue = unsafeBitCast(value, to: AXValue.self)
        var size = CGSize.zero
        guard AXValueGetValue(axValue, .cgSize, &size) else {
            throw ActuatorError.code("FOCUSED_AX_WINDOW_SIZE_INVALID")
        }
        return size
    }

    private static func normalizeWindowTitle(_ value: String) -> String {
        value.precomposedStringWithCanonicalMapping
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
    }
}
