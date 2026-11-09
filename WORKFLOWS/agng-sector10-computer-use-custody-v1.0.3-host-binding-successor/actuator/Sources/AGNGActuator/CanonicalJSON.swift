import CryptoKit
import Foundation

struct ParsedCanonicalAction {
    let envelope: ActionEnvelope
    let operationIntentSha256: String
    let actionEnvelopeSha256: String
    let actionPayloadDigestSha256: String
    let expectedFocusDigestSha256: String
}

enum CanonicalJSON {
    static func parseAction(_ input: Data) throws -> ParsedCanonicalAction {
        guard input.count <= ContractLimits.maximumInputBytes else {
            throw ActuatorError.code("ACTION_INPUT_TOO_LARGE")
        }

        let bounded = stripOneTrailingLineEnding(input)
        guard !bounded.isEmpty else {
            throw ActuatorError.code("ACTION_INPUT_EMPTY")
        }
        let object: Any
        do {
            object = try JSONSerialization.jsonObject(with: bounded, options: [])
        } catch {
            throw ActuatorError.code("ACTION_JSON_MALFORMED")
        }
        guard let root = object as? [String: Any] else {
            throw ActuatorError.code("ACTION_JSON_NOT_OBJECT")
        }

        try StrictKeys.validateActionRoot(root)
        let canonical = try encodeJSONObject(root)
        guard canonical == bounded else {
            throw ActuatorError.code("ACTION_JSON_NOT_CANONICAL")
        }

        let envelope: ActionEnvelope
        do {
            envelope = try JSONDecoder().decode(ActionEnvelope.self, from: canonical)
        } catch {
            throw ActuatorError.code("ACTION_CONTRACT_DECODE_FAILED")
        }
        try ContractValidator.validate(envelope)

        guard let actionObject = root["action"],
              let focusObject = root["expectedFocus"] else {
            throw ActuatorError.code("ACTION_CONTRACT_MISSING_REQUIRED_FIELD")
        }

        let operationIntentObject: [String: Any] = [
            "schemaVersion": ContractConstants.schemaVersion,
            "documentClass": "AGNG_COMPUTER_USE_OPERATION_INTENT",
            "actionId": envelope.actionId,
            "requestedMode": envelope.requestedMode.rawValue,
            "expectedFocus": focusObject,
            "action": actionObject
        ]
        let operationIntentSha256 = sha256Hex(try encodeJSONObject(operationIntentObject))
        guard envelope.operationIntentSha256 == operationIntentSha256 else {
            throw ActuatorError.code("OPERATION_INTENT_DIGEST_MISMATCH")
        }

        return ParsedCanonicalAction(
            envelope: envelope,
            operationIntentSha256: operationIntentSha256,
            actionEnvelopeSha256: sha256Hex(canonical),
            actionPayloadDigestSha256: sha256Hex(try encodeJSONObject(actionObject)),
            expectedFocusDigestSha256: sha256Hex(try encodeJSONObject(focusObject))
        )
    }

    static func encode<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        do {
            return try encoder.encode(value)
        } catch {
            throw ActuatorError.code("CANONICAL_JSON_ENCODING_FAILED")
        }
    }

    static func encodeJSONObject(_ value: Any) throws -> Data {
        guard JSONSerialization.isValidJSONObject(value) else {
            throw ActuatorError.code("CANONICAL_JSON_VALUE_INVALID")
        }
        do {
            return try JSONSerialization.data(
                withJSONObject: value,
                options: [.sortedKeys, .withoutEscapingSlashes]
            )
        } catch {
            throw ActuatorError.code("CANONICAL_JSON_ENCODING_FAILED")
        }
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    static func leaseEventTag(
        lease: LeaseBinding,
        actionEnvelopeSha256: String
    ) throws -> UInt64 {
        let material = "\(lease.leaseId)\u{1f}\(lease.epochId)\u{1f}\(lease.fence)\u{1f}\(actionEnvelopeSha256)"
        let digest = SHA256.hash(data: Data(material.utf8))
        var result: UInt64 = 0
        for byte in digest.prefix(8) {
            result = (result << 8) | UInt64(byte)
        }
        // Untagged physical events normally carry zero. Reserve the high bit so
        // an admitted actuator tag can never collapse to the untagged value.
        return result | 0x8000_0000_0000_0000
    }

    private static func stripOneTrailingLineEnding(_ data: Data) -> Data {
        if data.count >= 2,
           data[data.index(data.endIndex, offsetBy: -2)] == 0x0d,
           data[data.index(before: data.endIndex)] == 0x0a {
            return Data(data.dropLast(2))
        }
        if data.last == 0x0a {
            return Data(data.dropLast())
        }
        return data
    }
}

private enum StrictKeys {
    static func validateActionRoot(_ root: [String: Any]) throws {
        try requireExactKeys(
            root,
            ["schemaVersion", "documentClass", "actionAuthorizationId", "actionId", "requestedMode", "operationIntentSha256", "lease", "expectedFocus", "action"],
            "ACTION_ROOT_KEYS_INVALID"
        )
        let lease = try dictionary(root["lease"], "LEASE_NOT_OBJECT")
        try requireExactKeys(
            lease,
            ["leaseId", "epochId", "fence", "scopeDigestSha256", "expiresAtUtc"],
            "LEASE_KEYS_INVALID"
        )
        let focus = try dictionary(root["expectedFocus"], "EXPECTED_FOCUS_NOT_OBJECT")
        try requireExactKeys(
            focus,
            ["consoleUser", "consoleUid", "frontmostBundleId", "frontmostPid", "focusedWindow"],
            "EXPECTED_FOCUS_KEYS_INVALID"
        )
        let window = try dictionary(focus["focusedWindow"], "EXPECTED_WINDOW_NOT_OBJECT")
        try requireExactKeys(
            window,
            ["role", "subrole", "titleSha256", "frameRoundedPoints"],
            "EXPECTED_WINDOW_KEYS_INVALID"
        )
        let frame = try dictionary(window["frameRoundedPoints"], "WINDOW_FRAME_NOT_OBJECT")
        try requireExactKeys(frame, ["x", "y", "width", "height"], "WINDOW_FRAME_KEYS_INVALID")

        let action = try dictionary(root["action"], "ACTION_SPEC_NOT_OBJECT")
        guard let type = action["type"] as? String else {
            throw ActuatorError.code("ACTION_TYPE_MISSING")
        }
        switch type {
        case ActionType.keyChord.rawValue:
            try requireExactKeys(action, ["type", "keyChord"], "KEY_CHORD_SPEC_KEYS_INVALID")
            let payload = try dictionary(action["keyChord"], "KEY_CHORD_NOT_OBJECT")
            try requireExactKeys(payload, ["keyCode", "modifiers", "repeatCount"], "KEY_CHORD_KEYS_INVALID")
        case ActionType.textEntryWithoutClipboard.rawValue:
            try requireExactKeys(
                action,
                ["type", "textEntryWithoutClipboard"],
                "TEXT_ENTRY_SPEC_KEYS_INVALID"
            )
            let payload = try dictionary(action["textEntryWithoutClipboard"], "TEXT_ENTRY_NOT_OBJECT")
            try requireExactKeys(payload, ["text"], "TEXT_ENTRY_KEYS_INVALID")
        case ActionType.pointerClick.rawValue:
            try requireExactKeys(action, ["type", "pointerClick"], "POINTER_CLICK_SPEC_KEYS_INVALID")
            let payload = try dictionary(action["pointerClick"], "POINTER_CLICK_NOT_OBJECT")
            try requireExactKeys(payload, ["x", "y", "button", "clickCount"], "POINTER_CLICK_KEYS_INVALID")
        default:
            throw ActuatorError.code("ACTION_TYPE_UNSUPPORTED")
        }
    }

    static func validateBrokerResponse(_ root: [String: Any]) throws {
        let base: Set<String> = [
            "protocolVersion", "operation", "decision", "actionAuthorizationId", "actionId", "leaseId", "epochId",
            "fence", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256",
            "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode",
            "batchIndex", "batchCount", "eventCount",
            "challengeNonce", "reservationId", "validUntilUtc", "validationReceiptSha256"
        ]
        switch root["decision"] as? String {
        case "ALLOW":
            try requireExactKeys(root, base, "BROKER_RESPONSE_KEYS_INVALID")
        case "DENY":
            try requireExactKeys(root, base.union(["reason"]), "BROKER_RESPONSE_KEYS_INVALID")
            guard let reason = root["reason"] as? String,
                  reason.range(of: "^[A-Z][A-Z0-9_]{1,127}$", options: .regularExpression) != nil else {
                throw ActuatorError.code("BROKER_DENIAL_REASON_INVALID")
            }
        default:
            throw ActuatorError.code("BROKER_DECISION_INVALID")
        }
    }

    static func validateBrokerReportResponse(_ root: [String: Any]) throws {
        try requireExactKeys(
            root,
            [
                "protocolVersion", "operation", "decision", "actionAuthorizationId", "actionId", "leaseId", "reservationId",
                "operationIntentSha256", "actionEnvelopeSha256", "expectedFocusDigestSha256", "fence",
                "batchIndex", "batchCount", "eventCount", "eventsPosted", "challengeNonce", "terminal",
                "leaseState", "nextBatchIndex", "reportReceiptSha256"
            ],
            "BROKER_REPORT_RESPONSE_KEYS_INVALID"
        )
    }

    private static func dictionary(_ value: Any?, _ code: String) throws -> [String: Any] {
        guard let value = value as? [String: Any] else {
            throw ActuatorError.code(code)
        }
        return value
    }

    private static func requireExactKeys(
        _ object: [String: Any],
        _ expected: Set<String>,
        _ code: String
    ) throws {
        guard Set(object.keys) == expected else {
            throw ActuatorError.code(code)
        }
    }
}

extension CanonicalJSON {
    static func brokerValidationReceiptDigest(_ response: BrokerValidationResponse) throws -> String {
        let encoded = try encode(response)
        guard var object = try JSONSerialization.jsonObject(with: encoded) as? [String: Any] else {
            throw ActuatorError.code("BROKER_VALIDATION_RECEIPT_INVALID")
        }
        object.removeValue(forKey: "validationReceiptSha256")
        return sha256Hex(try encodeJSONObject(object))
    }

    static func parseBrokerResponse(_ data: Data) throws -> BrokerValidationResponse {
        let object: Any
        do {
            object = try JSONSerialization.jsonObject(with: data, options: [])
        } catch {
            throw ActuatorError.code("BROKER_RESPONSE_JSON_MALFORMED")
        }
        guard let root = object as? [String: Any] else {
            throw ActuatorError.code("BROKER_RESPONSE_NOT_OBJECT")
        }
        try StrictKeys.validateBrokerResponse(root)
        let canonical = try encodeJSONObject(root)
        guard canonical == data else {
            throw ActuatorError.code("BROKER_RESPONSE_NOT_CANONICAL")
        }
        do {
            return try JSONDecoder().decode(BrokerValidationResponse.self, from: canonical)
        } catch {
            throw ActuatorError.code("BROKER_RESPONSE_DECODE_FAILED")
        }
    }

    static func brokerReportReceiptDigest(_ response: BrokerActuationReportResponse) throws -> String {
        let encoded = try encode(response)
        guard var object = try JSONSerialization.jsonObject(with: encoded) as? [String: Any] else {
            throw ActuatorError.code("BROKER_REPORT_RECEIPT_INVALID")
        }
        object.removeValue(forKey: "reportReceiptSha256")
        return sha256Hex(try encodeJSONObject(object))
    }

    static func parseBrokerReportResponse(_ data: Data) throws -> BrokerActuationReportResponse {
        let object: Any
        do {
            object = try JSONSerialization.jsonObject(with: data, options: [])
        } catch {
            throw ActuatorError.code("BROKER_REPORT_RESPONSE_JSON_MALFORMED")
        }
        guard let root = object as? [String: Any] else {
            throw ActuatorError.code("BROKER_REPORT_RESPONSE_NOT_OBJECT")
        }
        try StrictKeys.validateBrokerReportResponse(root)
        let canonical = try encodeJSONObject(root)
        guard canonical == data else {
            throw ActuatorError.code("BROKER_REPORT_RESPONSE_NOT_CANONICAL")
        }
        do {
            return try JSONDecoder().decode(BrokerActuationReportResponse.self, from: canonical)
        } catch {
            throw ActuatorError.code("BROKER_REPORT_RESPONSE_DECODE_FAILED")
        }
    }
}
