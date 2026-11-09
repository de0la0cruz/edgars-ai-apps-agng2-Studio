import ApplicationServices
import Foundation

fileprivate enum EventBatch {
    case keyChord(KeyChordPayload)
    case text(String)
    case pointer(PointerClickPayload, ordinal: Int)

    var eventCount: Int { 2 }
}

struct ActionPlan {
    fileprivate let batches: [EventBatch]

    var batchCount: Int { batches.count }
    var eventCount: Int { batches.reduce(0) { $0 + $1.eventCount } }

    init(envelope: ActionEnvelope) throws {
        switch envelope.action.type {
        case .keyChord:
            guard let payload = envelope.action.keyChord else {
                throw ActuatorError.code("KEY_CHORD_PAYLOAD_MISSING")
            }
            batches = (0..<payload.repeatCount).map { _ in .keyChord(payload) }
        case .textEntryWithoutClipboard:
            guard let payload = envelope.action.textEntryWithoutClipboard else {
                throw ActuatorError.code("TEXT_ENTRY_PAYLOAD_MISSING")
            }
            var result: [EventBatch] = []
            var current = ""
            var count = 0
            var utf16Count = 0
            for character in payload.text {
                let characterUtf16Count = String(character).utf16.count
                if count == ContractLimits.textCharactersPerBatch
                    || utf16Count + characterUtf16Count > ContractLimits.textUtf16UnitsPerBatch {
                    result.append(.text(current))
                    current = ""
                    count = 0
                    utf16Count = 0
                }
                current.append(character)
                count += 1
                utf16Count += characterUtf16Count
            }
            if !current.isEmpty { result.append(.text(current)) }
            batches = result
        case .pointerClick:
            guard let payload = envelope.action.pointerClick else {
                throw ActuatorError.code("POINTER_CLICK_PAYLOAD_MISSING")
            }
            batches = (1...payload.clickCount).map { .pointer(payload, ordinal: $0) }
        }
        guard !batches.isEmpty else {
            throw ActuatorError.code("ACTION_PLAN_EMPTY")
        }
    }
}

struct ExecutionProgress {
    var eventsPosted = 0
    var validations: [BrokerValidationReceipt] = []
    var brokerReports: [BrokerActuationReportReceipt] = []
    var reservationCount = 0
    var unresolvedReservation = false
    var partialOrUnknownReported = false
    var validationOutcomeUnknown = false
    var lastObservedFocus: ObservedFocus?
    var humanInputGuardEstablished = false
}

struct ExecutionFailure: Error {
    let code: String
    let progress: ExecutionProgress
}

enum EventExecutor {
    static func execute(
        plan: ActionPlan,
        parsed: ParsedCanonicalAction,
        broker: BrokerClient,
        eventTag: UInt64,
        initialDisplayTopologyDigestSha256: String
    ) throws -> ExecutionProgress {
        guard FocusProbe.eventPostTrusted() else {
            throw ExecutionFailure(
                code: "EVENT_POST_ACCESS_NOT_GRANTED",
                progress: ExecutionProgress()
            )
        }
        guard let source = CGEventSource(stateID: .privateState) else {
            throw ExecutionFailure(
                code: "CG_EVENT_SOURCE_UNAVAILABLE",
                progress: ExecutionProgress()
            )
        }

        let inputGuard: HumanInputGuard
        do {
            inputGuard = try HumanInputGuard.start(expectedEventTag: eventTag)
        } catch let error as ActuatorError {
            throw ExecutionFailure(code: error.receiptCode, progress: ExecutionProgress())
        }

        var progress = ExecutionProgress()
        progress.humanInputGuardEstablished = true
        for (index, batch) in plan.batches.enumerated() {
            var validation: BrokerValidationReceipt?
            var validationAttempted = false
            let eventsPostedBeforeBatch = progress.eventsPosted
            var postedReportAttempted = false
            do {
                try inputGuard.assertClear()
                let expiry = try UTCDate.parse(
                    parsed.envelope.lease.expiresAtUtc,
                    code: "INVALID_LEASE_EXPIRY"
                )
                guard expiry > Date() else {
                    throw ActuatorError.code("LEASE_EXPIRED_BEFORE_BATCH")
                }

                // This is the mandatory fence callback for the exact bounded batch.
                validationAttempted = true
                let admitted = try broker.validate(
                    parsed: parsed,
                    batchIndex: index,
                    batchCount: plan.batchCount,
                    eventCount: batch.eventCount
                )
                validation = admitted
                progress.validations.append(admitted)
                progress.reservationCount += 1
                progress.unresolvedReservation = true
                // Drain input observed while the broker callback was in flight.
                try inputGuard.assertClear()

                // Focus is checked after the fence callback and directly before event creation/posting.
                let observed = try FocusProbe.probe()
                progress.lastObservedFocus = observed
                guard observed.matches(parsed.envelope.expectedFocus) else {
                    throw ActuatorError.code("FOCUS_OR_WINDOW_MISMATCH_BEFORE_BATCH")
                }
                guard FocusProbe.eventPostTrusted() else {
                    throw ActuatorError.code("EVENT_POST_ACCESS_REVOKED_BEFORE_BATCH")
                }
                guard try DisplayTopologyProbe.digestSha256()
                    == initialDisplayTopologyDigestSha256 else {
                    throw ActuatorError.code("DISPLAY_TOPOLOGY_CHANGED_BEFORE_BATCH")
                }

                let events = try makeEvents(
                    for: batch,
                    source: source,
                    eventTag: eventTag,
                    expectedWindow: parsed.envelope.expectedFocus.focusedWindow
                )
                try inputGuard.assertClear()
                let validationExpiry = try UTCDate.parse(
                    admitted.validUntilUtc,
                    code: "BROKER_VALID_UNTIL_INVALID"
                )
                guard validationExpiry > Date() else {
                    throw ActuatorError.code("BROKER_VALIDATION_EXPIRED_BEFORE_POST")
                }
                for event in events {
                    event.post(tap: .cghidEventTap)
                    progress.eventsPosted += 1
                    inputGuard.serviceRunLoop(for: 0.012)
                }
                try inputGuard.assertClear()
                postedReportAttempted = true
                let report = try broker.report(
                    parsed: parsed,
                    validation: admitted,
                    batchCount: plan.batchCount,
                    eventsPosted: progress.eventsPosted - eventsPostedBeforeBatch,
                    result: .postedAwaitingReadback,
                    failureCode: "NONE"
                )
                progress.brokerReports.append(report)
                progress.unresolvedReservation = false
            } catch let error as ActuatorError {
                if validationAttempted,
                   validation == nil,
                   error.receiptCode != "BROKER_DENIED_ACTUATION" {
                    progress.validationOutcomeUnknown = true
                }
                throw reportFailureIfReserved(
                    errorCode: error.receiptCode,
                    parsed: parsed,
                    broker: broker,
                    validation: validation,
                    batchCount: plan.batchCount,
                    eventsPostedForBatch: progress.eventsPosted - eventsPostedBeforeBatch,
                    postedReportAttempted: postedReportAttempted,
                    progress: progress
                )
            } catch let failure as ExecutionFailure {
                throw failure
            } catch {
                if validationAttempted, validation == nil {
                    progress.validationOutcomeUnknown = true
                }
                throw reportFailureIfReserved(
                    errorCode: "EVENT_BATCH_FAILED",
                    parsed: parsed,
                    broker: broker,
                    validation: validation,
                    batchCount: plan.batchCount,
                    eventsPostedForBatch: progress.eventsPosted - eventsPostedBeforeBatch,
                    postedReportAttempted: postedReportAttempted,
                    progress: progress
                )
            }
        }
        return progress
    }

    private static func reportFailureIfReserved(
        errorCode: String,
        parsed: ParsedCanonicalAction,
        broker: BrokerClient,
        validation: BrokerValidationReceipt?,
        batchCount: Int,
        eventsPostedForBatch: Int,
        postedReportAttempted: Bool,
        progress originalProgress: ExecutionProgress
    ) -> ExecutionFailure {
        var progress = originalProgress
        guard let validation else {
            return ExecutionFailure(code: errorCode, progress: progress)
        }

        // A failed POSTED report round trip is epistemically unknown: the
        // broker may already have committed it. Sending a conflicting
        // PARTIAL_OR_UNKNOWN report could reinterpret an established report.
        // Leave the one-shot reservation unresolved for recovery instead.
        guard !postedReportAttempted else {
            progress.unresolvedReservation = true
            return ExecutionFailure(
                code: "BROKER_POST_REPORT_UNRESOLVED",
                progress: progress
            )
        }

        do {
            let report = try broker.report(
                parsed: parsed,
                validation: validation,
                batchCount: batchCount,
                eventsPosted: eventsPostedForBatch,
                result: .partialOrUnknown,
                failureCode: errorCode
            )
            progress.brokerReports.append(report)
            progress.unresolvedReservation = false
            progress.partialOrUnknownReported = true
            return ExecutionFailure(code: errorCode, progress: progress)
        } catch {
            progress.unresolvedReservation = true
            return ExecutionFailure(
                code: "BROKER_PARTIAL_REPORT_UNRESOLVED",
                progress: progress
            )
        }
    }

    private static func makeEvents(
        for batch: EventBatch,
        source: CGEventSource,
        eventTag: UInt64,
        expectedWindow: ExpectedWindow
    ) throws -> [CGEvent] {
        switch batch {
        case let .keyChord(payload):
            guard let down = CGEvent(
                keyboardEventSource: source,
                virtualKey: CGKeyCode(payload.keyCode),
                keyDown: true
            ),
            let up = CGEvent(
                keyboardEventSource: source,
                virtualKey: CGKeyCode(payload.keyCode),
                keyDown: false
            ) else {
                throw ActuatorError.code("KEY_CHORD_EVENT_CREATE_FAILED")
            }
            let flags = modifierFlags(payload.modifiers)
            down.flags = flags
            up.flags = flags
            tag(down, eventTag)
            tag(up, eventTag)
            return [down, up]

        case let .text(chunk):
            guard let down = CGEvent(
                keyboardEventSource: source,
                virtualKey: 0,
                keyDown: true
            ),
            let up = CGEvent(
                keyboardEventSource: source,
                virtualKey: 0,
                keyDown: false
            ) else {
                throw ActuatorError.code("TEXT_EVENT_CREATE_FAILED")
            }
            var utf16 = Array(chunk.utf16)
            guard !utf16.isEmpty,
                  utf16.count <= ContractLimits.textUtf16UnitsPerBatch else {
                throw ActuatorError.code("TEXT_BATCH_OUT_OF_BOUNDS")
            }
            utf16.withUnsafeBufferPointer { buffer in
                down.keyboardSetUnicodeString(
                    stringLength: buffer.count,
                    unicodeString: buffer.baseAddress
                )
                up.keyboardSetUnicodeString(
                    stringLength: buffer.count,
                    unicodeString: buffer.baseAddress
                )
            }
            tag(down, eventTag)
            tag(up, eventTag)
            return [down, up]

        case let .pointer(payload, ordinal):
            let location = CGPoint(x: CGFloat(payload.x), y: CGFloat(payload.y))
            guard pointIsOnActiveDisplay(location),
                  pointIsInsideExpectedWindow(location, expectedWindow) else {
                throw ActuatorError.code("POINTER_TARGET_NOT_ADMISSIBLE")
            }
            guard let down = CGEvent(
                mouseEventSource: source,
                mouseType: .leftMouseDown,
                mouseCursorPosition: location,
                mouseButton: .left
            ),
            let up = CGEvent(
                mouseEventSource: source,
                mouseType: .leftMouseUp,
                mouseCursorPosition: location,
                mouseButton: .left
            ) else {
                throw ActuatorError.code("POINTER_EVENT_CREATE_FAILED")
            }
            down.setIntegerValueField(.mouseEventClickState, value: Int64(ordinal))
            up.setIntegerValueField(.mouseEventClickState, value: Int64(ordinal))
            tag(down, eventTag)
            tag(up, eventTag)
            return [down, up]
        }
    }

    private static func modifierFlags(_ modifiers: [ModifierName]) -> CGEventFlags {
        var flags = CGEventFlags()
        for modifier in modifiers {
            switch modifier {
            case .command: flags.insert(.maskCommand)
            case .control: flags.insert(.maskControl)
            case .option: flags.insert(.maskAlternate)
            case .shift: flags.insert(.maskShift)
            case .function: flags.insert(.maskSecondaryFn)
            }
        }
        return flags
    }

    private static func tag(_ event: CGEvent, _ value: UInt64) {
        event.setIntegerValueField(.eventSourceUserData, value: Int64(bitPattern: value))
    }

    private static func pointIsInsideExpectedWindow(
        _ point: CGPoint,
        _ expectedWindow: ExpectedWindow
    ) -> Bool {
        let frame = expectedWindow.frameRoundedPoints
        return point.x >= CGFloat(frame.x)
            && point.y >= CGFloat(frame.y)
            && point.x < CGFloat(frame.x + frame.width)
            && point.y < CGFloat(frame.y + frame.height)
    }

    private static func pointIsOnActiveDisplay(_ point: CGPoint) -> Bool {
        var count: UInt32 = 0
        guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else {
            return false
        }
        var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
        guard CGGetActiveDisplayList(count, &displays, &count) == .success else {
            return false
        }
        return displays.prefix(Int(count)).contains { display in
            CGDisplayBounds(display).contains(point)
        }
    }
}
