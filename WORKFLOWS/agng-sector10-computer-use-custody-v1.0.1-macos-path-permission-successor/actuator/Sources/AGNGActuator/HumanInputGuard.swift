import ApplicationServices
import Foundation

private let guardedInputTypes: [CGEventType] = [
    .keyDown, .keyUp, .flagsChanged,
    .leftMouseDown, .leftMouseUp,
    .rightMouseDown, .rightMouseUp,
    .otherMouseDown, .otherMouseUp,
    .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
    .scrollWheel
]

private let guardedInputMask: CGEventMask = guardedInputTypes.reduce(0) { mask, type in
    mask | (CGEventMask(1) << CGEventMask(type.rawValue))
}

private let guardedInputCallback: CGEventTapCallBack = { _, type, event, userInfo in
    guard let userInfo else {
        return Unmanaged.passUnretained(event)
    }
    let guardObject = Unmanaged<HumanInputGuard>
        .fromOpaque(userInfo)
        .takeUnretainedValue()
    guardObject.observe(type: type, event: event)
    return Unmanaged.passUnretained(event)
}

final class HumanInputGuard {
    private let expectedEventTag: UInt64
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var trippedCode: String?
    private let stateLock = NSLock()

    private init(expectedEventTag: UInt64) {
        self.expectedEventTag = expectedEventTag
    }

    static func start(expectedEventTag: UInt64) throws -> HumanInputGuard {
        guard FocusProbe.eventListenTrusted() else {
            throw ActuatorError.code("EVENT_LISTEN_ACCESS_NOT_GRANTED")
        }
        let guardObject = HumanInputGuard(expectedEventTag: expectedEventTag)
        try guardObject.installTap()
        guardObject.serviceRunLoop(for: 0.001)
        try guardObject.assertClear()
        return guardObject
    }

    deinit {
        if let tap { CGEvent.tapEnable(tap: tap, enable: false) }
        if let source {
            CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, .defaultMode)
        }
    }

    func serviceRunLoop(for seconds: TimeInterval) {
        _ = CFRunLoopRunInMode(.defaultMode, max(0, seconds), false)
    }

    func assertClear() throws {
        serviceRunLoop(for: 0.001)
        stateLock.lock()
        let code = trippedCode
        let currentTap = tap
        stateLock.unlock()
        if let code { throw ActuatorError.code(code) }
        guard let currentTap, CGEvent.tapIsEnabled(tap: currentTap) else {
            throw ActuatorError.code("HUMAN_INPUT_EVENT_TAP_DISABLED")
        }
    }

    fileprivate func observe(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            trip("HUMAN_INPUT_EVENT_TAP_DISABLED")
            return
        }
        guard guardedInputTypes.contains(type) else { return }
        let observedTag = UInt64(
            bitPattern: event.getIntegerValueField(.eventSourceUserData)
        )
        guard observedTag == expectedEventTag else {
            trip("UNTAGGED_HUMAN_OR_FOREIGN_INPUT_DETECTED")
            return
        }
    }

    private func installTap() throws {
        let pointer = Unmanaged.passUnretained(self).toOpaque()
        guard let created = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: guardedInputMask,
            callback: guardedInputCallback,
            userInfo: pointer
        ) else {
            throw ActuatorError.code("HUMAN_INPUT_EVENT_TAP_CREATE_FAILED")
        }
        guard let runLoopSource = CFMachPortCreateRunLoopSource(nil, created, 0) else {
            CGEvent.tapEnable(tap: created, enable: false)
            throw ActuatorError.code("HUMAN_INPUT_RUN_LOOP_SOURCE_FAILED")
        }
        tap = created
        source = runLoopSource
        CFRunLoopAddSource(CFRunLoopGetCurrent(), runLoopSource, .defaultMode)
        CGEvent.tapEnable(tap: created, enable: true)
    }

    private func trip(_ code: String) {
        stateLock.lock()
        if trippedCode == nil { trippedCode = code }
        stateLock.unlock()
    }
}

enum DisplayTopologyProbe {
    static func digestSha256() throws -> String {
        var count: UInt32 = 0
        guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else {
            throw ActuatorError.code("DISPLAY_TOPOLOGY_UNAVAILABLE")
        }
        var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
        guard CGGetActiveDisplayList(count, &displays, &count) == .success else {
            throw ActuatorError.code("DISPLAY_TOPOLOGY_UNAVAILABLE")
        }
        let entries: [[String: Any]] = displays.prefix(Int(count))
            .sorted()
            .map { display in
                let bounds = CGDisplayBounds(display)
                return [
                    "displayId": Int(display),
                    "height": Int(bounds.height.rounded()),
                    "rotationDegrees": Int(CGDisplayRotation(display).rounded()),
                    "width": Int(bounds.width.rounded()),
                    "x": Int(bounds.origin.x.rounded()),
                    "y": Int(bounds.origin.y.rounded())
                ]
            }
        return CanonicalJSON.sha256Hex(try CanonicalJSON.encodeJSONObject(entries))
    }
}
