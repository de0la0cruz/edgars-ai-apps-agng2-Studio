import Foundation

enum ActuatorError: Error {
    case code(String)

    var receiptCode: String {
        switch self {
        case let .code(value): return value
        }
    }
}

enum RequestedMode: String, Codable {
    case dryRun = "DRY_RUN"
    case live = "LIVE"
}

enum ActionType: String, Codable {
    case keyChord = "KEY_CHORD"
    case textEntryWithoutClipboard = "TEXT_ENTRY_WITHOUT_CLIPBOARD"
    case pointerClick = "POINTER_CLICK"
}

enum ModifierName: String, Codable, CaseIterable, Hashable {
    case command = "COMMAND"
    case control = "CONTROL"
    case option = "OPTION"
    case shift = "SHIFT"
    case function = "FUNCTION"
}

struct LeaseBinding: Codable {
    let leaseId: String
    let epochId: String
    let fence: UInt64
    let scopeDigestSha256: String
    let expiresAtUtc: String
}

struct RoundedFrame: Codable, Equatable {
    let x: Int
    let y: Int
    let width: Int
    let height: Int
}

struct ExpectedWindow: Codable {
    let role: String
    let subrole: String
    let titleSha256: String
    let frameRoundedPoints: RoundedFrame
}

struct ExpectedFocus: Codable {
    let consoleUser: String
    let consoleUid: UInt32
    let frontmostBundleId: String
    let frontmostPid: Int32
    let focusedWindow: ExpectedWindow
}

struct KeyChordPayload: Codable {
    let keyCode: UInt16
    let modifiers: [ModifierName]
    let repeatCount: Int
}

struct TextEntryPayload: Codable {
    let text: String
}

struct PointerClickPayload: Codable {
    let x: Int
    let y: Int
    let button: String
    let clickCount: Int
}

struct ActionSpec: Codable {
    let type: ActionType
    let keyChord: KeyChordPayload?
    let textEntryWithoutClipboard: TextEntryPayload?
    let pointerClick: PointerClickPayload?
}

struct ActionEnvelope: Codable {
    let schemaVersion: String
    let documentClass: String
    let actionAuthorizationId: String
    let actionId: String
    let requestedMode: RequestedMode
    let operationIntentSha256: String
    let lease: LeaseBinding
    let expectedFocus: ExpectedFocus
    let action: ActionSpec
}

struct BrokerValidationRequest: Codable {
    let protocolVersion: String
    let operation: String
    let actionAuthorizationId: String
    let actionId: String
    let leaseId: String
    let epochId: String
    let fence: UInt64
    let scopeDigestSha256: String
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let actionPayloadDigestSha256: String
    let expectedFocusDigestSha256: String
    let actionType: String
    let requestedMode: String
    let batchIndex: Int
    let batchCount: Int
    let eventCount: Int
    let challengeNonce: String
}

struct BrokerValidationResponse: Codable {
    let protocolVersion: String
    let operation: String
    let decision: String
    let actionAuthorizationId: String
    let actionId: String
    let leaseId: String
    let epochId: String
    let fence: UInt64
    let scopeDigestSha256: String
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let actionPayloadDigestSha256: String
    let expectedFocusDigestSha256: String
    let actionType: String
    let requestedMode: String
    let batchIndex: Int
    let batchCount: Int
    let eventCount: Int
    let challengeNonce: String
    let reservationId: String?
    let validUntilUtc: String
    let validationReceiptSha256: String
    let reason: String?
}

struct BrokerValidationReceipt: Codable {
    let actionAuthorizationId: String
    let batchIndex: Int
    let batchCount: Int
    let eventCount: Int
    let challengeNonce: String
    let reservationId: String
    let scopeDigestSha256: String
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let actionPayloadDigestSha256: String
    let expectedFocusDigestSha256: String
    let actionType: String
    let requestedMode: String
    let validationReceiptSha256: String
    let validatedAtUtc: String
    let validUntilUtc: String
}

enum ActuationReportResult: String, Codable {
    case postedAwaitingReadback = "POSTED_AWAITING_READBACK"
    case partialOrUnknown = "PARTIAL_OR_UNKNOWN"
}

struct BrokerActuationReportRequest: Codable {
    let protocolVersion: String
    let operation: String
    let actionAuthorizationId: String
    let actionId: String
    let leaseId: String
    let reservationId: String
    let epochId: String
    let fence: UInt64
    let scopeDigestSha256: String
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let expectedFocusDigestSha256: String
    let batchIndex: Int
    let batchCount: Int
    let eventCount: Int
    let eventsPosted: Int
    let challengeNonce: String
    let validationReceiptSha256: String
    let result: String
    let failureCode: String
}

struct BrokerActuationReportResponse: Codable {
    let protocolVersion: String
    let operation: String
    let decision: String
    let actionAuthorizationId: String
    let actionId: String
    let leaseId: String
    let reservationId: String
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let expectedFocusDigestSha256: String
    let fence: UInt64
    let batchIndex: Int
    let batchCount: Int
    let eventCount: Int
    let eventsPosted: Int
    let challengeNonce: String
    let terminal: String
    let leaseState: String
    let nextBatchIndex: Int
    let reportReceiptSha256: String
}

struct BrokerActuationReportReceipt: Codable {
    let actionAuthorizationId: String
    let batchIndex: Int
    let reservationId: String
    let reportReceiptSha256: String
    let terminal: String
    let leaseState: String
    let recordedAtUtc: String
}

struct ActuationReceipt: Codable {
    let schemaVersion: String
    let documentClass: String
    let receiptId: String
    let actionId: String?
    let leaseId: String?
    let epochId: String?
    let fence: UInt64?
    let actionType: String?
    let effectiveMode: String
    let terminal: String
    let errorCode: String?
    let operationIntentSha256: String?
    let actionEnvelopeSha256: String?
    let actionPayloadDigestSha256: String?
    let expectedFocusDigestSha256: String?
    let observedFocusDigestSha256: String?
    let eventTagUserDataHex: String?
    let batchCount: Int
    let eventsPlanned: Int
    let eventsPosted: Int
    let brokerValidations: [BrokerValidationReceipt]
    let brokerReports: [BrokerActuationReportReceipt]
    let validationOutcomeUnknown: Bool
    let tccAccessibilityTrusted: Bool
    let eventPostAccessTrusted: Bool
    let eventListenAccessTrusted: Bool
    let focusMatched: Bool
    let humanInputPreemptionMode: String
    let initialDisplayTopologyDigestSha256: String?
    let semanticOutcomeEstablished: Bool
    let custodyTransferred: Bool
    let observedConsoleUid: UInt32?
    let observedFrontmostPid: Int32?
    let observedFrontmostBundleId: String?
    let startedAtUtc: String
    let endedAtUtc: String
}

enum ContractLimits {
    static let maximumInputBytes = 65_536
    static let maximumTextUnicodeScalars = 512
    static let textCharactersPerBatch = 16
    static let textUtf16UnitsPerBatch = 128
    static let maximumKeyChordRepeats = 8
    static let maximumPointerClicks = 2
    static let maximumLeaseLifetimeSeconds: TimeInterval = 900
    static let brokerResponseMaximumBytes = 16_384
    static let maximumJSONSafeInteger: UInt64 = 9_007_199_254_740_991
}

enum ContractConstants {
    static let schemaVersion = "1.0"
    static let documentClass = "AGNG_COMPUTER_USE_ACTION"
    static let receiptDocumentClass = "AGNG_COMPUTER_USE_ACTUATION_RECEIPT"
    static let brokerProtocol = "AGNG-SECTOR10-CUSTODY/1"
    static let brokerOperation = "VALIDATE_ACTUATION"
    static let brokerResultOperation = "VALIDATE_ACTUATION_RESULT"
    static let brokerReportOperation = "REPORT_ACTUATION"
    static let brokerReportResultOperation = "REPORT_ACTUATION_RESULT"
}

enum ContractValidator {
    private static let identifierPattern = "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$"
    private static let bundlePattern = "^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$"
    private static let sha256Pattern = "^[0-9a-f]{64}$"

    static func validate(_ envelope: ActionEnvelope, now: Date = Date()) throws {
        guard envelope.schemaVersion == ContractConstants.schemaVersion else {
            throw ActuatorError.code("UNSUPPORTED_SCHEMA_VERSION")
        }
        guard envelope.documentClass == ContractConstants.documentClass else {
            throw ActuatorError.code("INVALID_DOCUMENT_CLASS")
        }
        try requireMatch(envelope.actionAuthorizationId, "^actauth_[0-9a-f]{32}$", "INVALID_ACTION_AUTHORIZATION_ID")
        try requireMatch(envelope.actionId, "^act_[0-9a-f]{32}$", "INVALID_ACTION_ID")
        try requireMatch(envelope.operationIntentSha256, sha256Pattern, "INVALID_OPERATION_INTENT_DIGEST")
        try requireMatch(envelope.lease.leaseId, identifierPattern, "INVALID_LEASE_ID")
        try requireMatch(envelope.lease.epochId, identifierPattern, "INVALID_EPOCH_ID")
        guard envelope.lease.fence > 0,
              envelope.lease.fence <= ContractLimits.maximumJSONSafeInteger else {
            throw ActuatorError.code("INVALID_FENCE")
        }
        try requireMatch(envelope.lease.scopeDigestSha256, sha256Pattern, "INVALID_SCOPE_DIGEST")

        guard envelope.lease.expiresAtUtc.hasSuffix("Z") else {
            throw ActuatorError.code("LEASE_EXPIRY_NOT_UTC_Z")
        }
        let expiry = try UTCDate.parse(envelope.lease.expiresAtUtc, code: "INVALID_LEASE_EXPIRY")
        guard expiry > now else {
            throw ActuatorError.code("LEASE_EXPIRED")
        }
        guard expiry.timeIntervalSince(now) <= ContractLimits.maximumLeaseLifetimeSeconds else {
            throw ActuatorError.code("LEASE_EXPIRY_EXCEEDS_BOUND")
        }

        try requireMatch(envelope.expectedFocus.consoleUser, identifierPattern, "INVALID_CONSOLE_USER")
        guard envelope.expectedFocus.consoleUid > 0 else {
            throw ActuatorError.code("INVALID_CONSOLE_UID")
        }
        try requireMatch(envelope.expectedFocus.frontmostBundleId, bundlePattern, "INVALID_BUNDLE_ID")
        guard envelope.expectedFocus.frontmostPid > 0 else {
            throw ActuatorError.code("INVALID_FRONTMOST_PID")
        }
        guard envelope.expectedFocus.focusedWindow.role == "AXWindow" else {
            throw ActuatorError.code("INVALID_WINDOW_ROLE")
        }
        guard envelope.expectedFocus.focusedWindow.subrole.range(
            of: "^AX[A-Za-z0-9_]{1,126}$",
            options: .regularExpression
        ) != nil else {
            throw ActuatorError.code("INVALID_WINDOW_SUBROLE")
        }
        try requireMatch(
            envelope.expectedFocus.focusedWindow.titleSha256,
            sha256Pattern,
            "INVALID_WINDOW_TITLE_DIGEST"
        )
        let frame = envelope.expectedFocus.focusedWindow.frameRoundedPoints
        guard frame.width > 0, frame.height > 0,
              frame.width <= 100_000, frame.height <= 100_000,
              frame.x >= -100_000, frame.x <= 100_000,
              frame.y >= -100_000, frame.y <= 100_000 else {
            throw ActuatorError.code("INVALID_WINDOW_FRAME")
        }

        switch envelope.action.type {
        case .keyChord:
            guard let payload = envelope.action.keyChord,
                  envelope.action.textEntryWithoutClipboard == nil,
                  envelope.action.pointerClick == nil else {
                throw ActuatorError.code("ACTION_PAYLOAD_CARDINALITY_INVALID")
            }
            guard payload.keyCode <= 127,
                  (1...ContractLimits.maximumKeyChordRepeats).contains(payload.repeatCount) else {
                throw ActuatorError.code("KEY_CHORD_OUT_OF_BOUNDS")
            }
            guard Set(payload.modifiers).count == payload.modifiers.count,
                  payload.modifiers.count <= ModifierName.allCases.count else {
                throw ActuatorError.code("KEY_CHORD_MODIFIERS_INVALID")
            }
        case .textEntryWithoutClipboard:
            guard let payload = envelope.action.textEntryWithoutClipboard,
                  envelope.action.keyChord == nil,
                  envelope.action.pointerClick == nil else {
                throw ActuatorError.code("ACTION_PAYLOAD_CARDINALITY_INVALID")
            }
            let scalars = payload.text.unicodeScalars
            guard !scalars.isEmpty,
                  scalars.count <= ContractLimits.maximumTextUnicodeScalars else {
                throw ActuatorError.code("TEXT_LENGTH_OUT_OF_BOUNDS")
            }
            guard scalars.allSatisfy({ !$0.properties.isDefaultIgnorableCodePoint && !isControl($0) }) else {
                throw ActuatorError.code("TEXT_CONTAINS_FORBIDDEN_SCALAR")
            }
            guard payload.text.allSatisfy({
                String($0).utf16.count <= ContractLimits.textUtf16UnitsPerBatch
            }) else {
                throw ActuatorError.code("TEXT_GRAPHEME_OUT_OF_BOUNDS")
            }
        case .pointerClick:
            guard let payload = envelope.action.pointerClick,
                  envelope.action.keyChord == nil,
                  envelope.action.textEntryWithoutClipboard == nil else {
                throw ActuatorError.code("ACTION_PAYLOAD_CARDINALITY_INVALID")
            }
            guard payload.button == "LEFT",
                  (1...ContractLimits.maximumPointerClicks).contains(payload.clickCount),
                  payload.x >= -100_000, payload.x <= 100_000,
                  payload.y >= -100_000, payload.y <= 100_000 else {
                throw ActuatorError.code("POINTER_CLICK_OUT_OF_BOUNDS")
            }
            let frame = envelope.expectedFocus.focusedWindow.frameRoundedPoints
            guard payload.x >= frame.x,
                  payload.y >= frame.y,
                  payload.x < frame.x + frame.width,
                  payload.y < frame.y + frame.height else {
                throw ActuatorError.code("POINTER_OUTSIDE_EXPECTED_WINDOW")
            }
        }
    }

    private static func isControl(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .control, .format, .lineSeparator, .paragraphSeparator,
             .surrogate, .privateUse, .unassigned:
            return true
        default:
            return false
        }
    }

    private static func requireMatch(_ value: String, _ pattern: String, _ code: String) throws {
        guard value.range(of: pattern, options: .regularExpression) != nil else {
            throw ActuatorError.code(code)
        }
    }
}

enum UTCDate {
    static func parse(_ value: String, code: String) throws -> Date {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) { return date }

        let whole = ISO8601DateFormatter()
        whole.formatOptions = [.withInternetDateTime]
        if let date = whole.date(from: value) { return date }
        throw ActuatorError.code(code)
    }

    static func render(_ date: Date = Date()) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
