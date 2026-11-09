import Darwin
import Foundation
import Security

final class BrokerClient {
    private let socketPath: String

    init(socketPath: String) throws {
        guard socketPath.hasPrefix("/"),
              !socketPath.contains("/../"),
              URL(fileURLWithPath: socketPath).standardizedFileURL.path == socketPath else {
            throw ActuatorError.code("BROKER_SOCKET_PATH_NOT_CANONICAL")
        }
        self.socketPath = socketPath
    }

    func validate(
        parsed: ParsedCanonicalAction,
        batchIndex: Int,
        batchCount: Int,
        eventCount: Int
    ) throws -> BrokerValidationReceipt {
        try validateSocketFilesystemBoundary()
        let challenge = try secureNonceHex()
        let envelope = parsed.envelope
        let request = BrokerValidationRequest(
            protocolVersion: ContractConstants.brokerProtocol,
            operation: ContractConstants.brokerOperation,
            actionAuthorizationId: envelope.actionAuthorizationId,
            actionId: envelope.actionId,
            leaseId: envelope.lease.leaseId,
            epochId: envelope.lease.epochId,
            fence: envelope.lease.fence,
            scopeDigestSha256: envelope.lease.scopeDigestSha256,
            operationIntentSha256: parsed.operationIntentSha256,
            actionEnvelopeSha256: parsed.actionEnvelopeSha256,
            actionPayloadDigestSha256: parsed.actionPayloadDigestSha256,
            expectedFocusDigestSha256: parsed.expectedFocusDigestSha256,
            actionType: envelope.action.type.rawValue,
            requestedMode: RequestedMode.live.rawValue,
            batchIndex: batchIndex,
            batchCount: batchCount,
            eventCount: eventCount,
            challengeNonce: challenge
        )
        let requestData = try CanonicalJSON.encode(request)
        let responseData = try roundTrip(requestData)
        let response = try CanonicalJSON.parseBrokerResponse(responseData)
        try validateResponse(
            response,
            request: request,
            actionExpiry: envelope.lease.expiresAtUtc
        )
        return BrokerValidationReceipt(
            actionAuthorizationId: response.actionAuthorizationId,
            batchIndex: batchIndex,
            batchCount: batchCount,
            eventCount: eventCount,
            challengeNonce: challenge,
            reservationId: response.reservationId!,
            scopeDigestSha256: response.scopeDigestSha256,
            operationIntentSha256: response.operationIntentSha256,
            actionEnvelopeSha256: response.actionEnvelopeSha256,
            actionPayloadDigestSha256: response.actionPayloadDigestSha256,
            expectedFocusDigestSha256: response.expectedFocusDigestSha256,
            actionType: response.actionType,
            requestedMode: response.requestedMode,
            validationReceiptSha256: response.validationReceiptSha256,
            validatedAtUtc: UTCDate.render(),
            validUntilUtc: response.validUntilUtc
        )
    }

    func report(
        parsed: ParsedCanonicalAction,
        validation: BrokerValidationReceipt,
        batchCount: Int,
        eventsPosted: Int,
        result: ActuationReportResult,
        failureCode: String
    ) throws -> BrokerActuationReportReceipt {
        try validateSocketFilesystemBoundary()
        let envelope = parsed.envelope
        guard validation.batchCount == batchCount,
              validation.actionAuthorizationId == envelope.actionAuthorizationId,
              validation.scopeDigestSha256 == envelope.lease.scopeDigestSha256,
              validation.operationIntentSha256 == parsed.operationIntentSha256,
              validation.actionEnvelopeSha256 == parsed.actionEnvelopeSha256,
              validation.actionPayloadDigestSha256 == parsed.actionPayloadDigestSha256,
              validation.expectedFocusDigestSha256 == parsed.expectedFocusDigestSha256,
              validation.actionType == envelope.action.type.rawValue,
              validation.requestedMode == RequestedMode.live.rawValue else {
            throw ActuatorError.code("BROKER_VALIDATION_RECEIPT_BINDING_MISMATCH")
        }
        let request = BrokerActuationReportRequest(
            protocolVersion: ContractConstants.brokerProtocol,
            operation: ContractConstants.brokerReportOperation,
            actionAuthorizationId: envelope.actionAuthorizationId,
            actionId: envelope.actionId,
            leaseId: envelope.lease.leaseId,
            reservationId: validation.reservationId,
            epochId: envelope.lease.epochId,
            fence: envelope.lease.fence,
            scopeDigestSha256: envelope.lease.scopeDigestSha256,
            operationIntentSha256: parsed.operationIntentSha256,
            actionEnvelopeSha256: parsed.actionEnvelopeSha256,
            expectedFocusDigestSha256: parsed.expectedFocusDigestSha256,
            batchIndex: validation.batchIndex,
            batchCount: batchCount,
            eventCount: validation.eventCount,
            eventsPosted: eventsPosted,
            challengeNonce: validation.challengeNonce,
            validationReceiptSha256: validation.validationReceiptSha256,
            result: result.rawValue,
            failureCode: failureCode
        )
        let response = try CanonicalJSON.parseBrokerReportResponse(
            try roundTrip(CanonicalJSON.encode(request))
        )
        guard response.protocolVersion == ContractConstants.brokerProtocol,
              response.operation == ContractConstants.brokerReportResultOperation,
              response.decision == "RECORDED",
              response.actionAuthorizationId == request.actionAuthorizationId,
              response.actionId == request.actionId,
              response.leaseId == request.leaseId,
              response.reservationId == request.reservationId,
              response.operationIntentSha256 == request.operationIntentSha256,
              response.actionEnvelopeSha256 == request.actionEnvelopeSha256,
              response.expectedFocusDigestSha256 == request.expectedFocusDigestSha256,
              response.fence == request.fence,
              response.batchIndex == request.batchIndex,
              response.batchCount == request.batchCount,
              response.eventCount == request.eventCount,
              response.eventsPosted == request.eventsPosted,
              response.challengeNonce == request.challengeNonce,
              response.nextBatchIndex == (result == .postedAwaitingReadback ? request.batchIndex + 1 : request.batchIndex),
              response.reportReceiptSha256.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
              response.reportReceiptSha256 == (try CanonicalJSON.brokerReportReceiptDigest(response)) else {
            throw ActuatorError.code("BROKER_REPORT_BINDING_OR_RECEIPT_MISMATCH")
        }
        let expectedTerminal = result == .postedAwaitingReadback
            ? "ACTUATION_BATCH_POSTED_AWAITING_READBACK"
            : "ACTUATION_PARTIAL_OR_UNKNOWN_QUARANTINED"
        let leaseStateMatches = result == .postedAwaitingReadback
            ? ["ACTIVE", "READING_BACK"].contains(response.leaseState)
            : response.leaseState == "UNKNOWN_QUARANTINED"
        guard response.terminal == expectedTerminal, leaseStateMatches else {
            throw ActuatorError.code("BROKER_REPORT_TERMINAL_MISMATCH")
        }
        return BrokerActuationReportReceipt(
            actionAuthorizationId: response.actionAuthorizationId,
            batchIndex: response.batchIndex,
            reservationId: response.reservationId,
            reportReceiptSha256: response.reportReceiptSha256,
            terminal: response.terminal,
            leaseState: response.leaseState,
            recordedAtUtc: UTCDate.render()
        )
    }

    private func validateSocketFilesystemBoundary() throws {
        let resolved = URL(fileURLWithPath: socketPath).resolvingSymlinksInPath().path
        guard resolved == socketPath else {
            throw ActuatorError.code("BROKER_SOCKET_PATH_RESOLVES_ELSEWHERE")
        }

        var socketStat = stat()
        guard lstat(socketPath, &socketStat) == 0 else {
            throw ActuatorError.code("BROKER_SOCKET_UNAVAILABLE")
        }
        guard (socketStat.st_mode & S_IFMT) == S_IFSOCK else {
            throw ActuatorError.code("BROKER_PATH_NOT_UNIX_SOCKET")
        }
        guard socketStat.st_uid == geteuid() else {
            throw ActuatorError.code("BROKER_SOCKET_OWNER_MISMATCH")
        }
        guard (socketStat.st_mode & 0o777) == 0o600 else {
            throw ActuatorError.code("BROKER_SOCKET_MODE_NOT_0600")
        }

        let parent = URL(fileURLWithPath: socketPath).deletingLastPathComponent().path
        var parentStat = stat()
        guard lstat(parent, &parentStat) == 0,
              (parentStat.st_mode & S_IFMT) == S_IFDIR,
              parentStat.st_uid == geteuid(),
              (parentStat.st_mode & 0o022) == 0 else {
            throw ActuatorError.code("BROKER_SOCKET_PARENT_UNSAFE")
        }
    }

    private func roundTrip(_ requestData: Data) throws -> Data {
        let descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else {
            throw ActuatorError.code("BROKER_SOCKET_CREATE_FAILED")
        }
        defer { close(descriptor) }

        var timeout = timeval(tv_sec: 2, tv_usec: 0)
        var noSigPipe: Int32 = 1
        guard setsockopt(
            descriptor,
            SOL_SOCKET,
            SO_SNDTIMEO,
            &timeout,
            socklen_t(MemoryLayout<timeval>.size)
        ) == 0,
        setsockopt(
            descriptor,
            SOL_SOCKET,
            SO_RCVTIMEO,
            &timeout,
            socklen_t(MemoryLayout<timeval>.size)
        ) == 0,
        setsockopt(
            descriptor,
            SOL_SOCKET,
            SO_NOSIGPIPE,
            &noSigPipe,
            socklen_t(MemoryLayout<Int32>.size)
        ) == 0 else {
            throw ActuatorError.code("BROKER_SOCKET_OPTIONS_CONFIG_FAILED")
        }

        var address = sockaddr_un()
        let pathBytes = Array(socketPath.utf8CString)
        let pathCapacity = MemoryLayout.size(ofValue: address.sun_path)
        guard pathBytes.count <= pathCapacity else {
            throw ActuatorError.code("BROKER_SOCKET_PATH_TOO_LONG")
        }
        address.sun_family = sa_family_t(AF_UNIX)
        guard let pathOffset = MemoryLayout<sockaddr_un>.offset(of: \.sun_path) else {
            throw ActuatorError.code("BROKER_SOCKET_LAYOUT_UNAVAILABLE")
        }
        let addressLength = pathOffset + pathBytes.count
        guard addressLength <= Int(UInt8.max) else {
            throw ActuatorError.code("BROKER_SOCKET_ADDRESS_TOO_LONG")
        }
        address.sun_len = UInt8(addressLength)
        withUnsafeMutablePointer(to: &address.sun_path) { tuplePointer in
            tuplePointer.withMemoryRebound(to: CChar.self, capacity: pathCapacity) { destination in
                pathBytes.withUnsafeBufferPointer { source in
                    destination.update(from: source.baseAddress!, count: source.count)
                }
            }
        }

        let connectResult = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { socketAddress in
                Darwin.connect(descriptor, socketAddress, socklen_t(addressLength))
            }
        }
        guard connectResult == 0 else {
            throw ActuatorError.code("BROKER_CONNECT_FAILED")
        }

        var peerUid: uid_t = 0
        var peerGid: gid_t = 0
        guard getpeereid(descriptor, &peerUid, &peerGid) == 0,
              peerUid == geteuid() else {
            throw ActuatorError.code("BROKER_PEER_IDENTITY_MISMATCH")
        }

        var outbound = requestData
        outbound.append(0x0a)
        try outbound.withUnsafeBytes { bytes in
            guard let base = bytes.baseAddress else {
                throw ActuatorError.code("BROKER_REQUEST_EMPTY")
            }
            var sent = 0
            while sent < bytes.count {
                let written = Darwin.write(descriptor, base.advanced(by: sent), bytes.count - sent)
                guard written > 0 else {
                    throw ActuatorError.code("BROKER_REQUEST_WRITE_FAILED")
                }
                sent += written
            }
        }
        guard Darwin.shutdown(descriptor, SHUT_WR) == 0 else {
            throw ActuatorError.code("BROKER_REQUEST_HALF_CLOSE_FAILED")
        }

        var response = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while response.count <= ContractLimits.brokerResponseMaximumBytes {
            let count = buffer.withUnsafeMutableBytes { bytes -> Int in
                guard let base = bytes.baseAddress else { return -1 }
                return Darwin.read(descriptor, base, bytes.count)
            }
            guard count > 0 else {
                throw ActuatorError.code("BROKER_RESPONSE_READ_FAILED")
            }
            if let newline = buffer.prefix(count).firstIndex(of: 0x0a) {
                guard newline == count - 1,
                      response.count + newline <= ContractLimits.brokerResponseMaximumBytes else {
                    throw ActuatorError.code("BROKER_RESPONSE_TRAILING_OR_OVERSIZED_DATA")
                }
                response.append(contentsOf: buffer[..<newline])
                return response
            }
            response.append(contentsOf: buffer.prefix(count))
        }
        throw ActuatorError.code("BROKER_RESPONSE_TOO_LARGE")
    }

    private func validateResponse(
        _ response: BrokerValidationResponse,
        request: BrokerValidationRequest,
        actionExpiry: String
    ) throws {
        guard response.protocolVersion == ContractConstants.brokerProtocol,
              response.operation == ContractConstants.brokerResultOperation,
              response.actionAuthorizationId == request.actionAuthorizationId,
              response.actionId == request.actionId,
              response.leaseId == request.leaseId,
              response.epochId == request.epochId,
              response.fence == request.fence,
              response.scopeDigestSha256 == request.scopeDigestSha256,
              response.operationIntentSha256 == request.operationIntentSha256,
              response.actionEnvelopeSha256 == request.actionEnvelopeSha256,
              response.actionPayloadDigestSha256 == request.actionPayloadDigestSha256,
              response.expectedFocusDigestSha256 == request.expectedFocusDigestSha256,
              response.actionType == request.actionType,
              response.requestedMode == request.requestedMode,
              response.batchIndex == request.batchIndex,
              response.batchCount == request.batchCount,
              response.eventCount == request.eventCount,
              response.challengeNonce == request.challengeNonce else {
            throw ActuatorError.code("BROKER_VALIDATION_BINDING_MISMATCH")
        }
        guard response.validationReceiptSha256.range(
            of: "^[0-9a-f]{64}$",
            options: .regularExpression
        ) != nil,
        response.validationReceiptSha256 == (try CanonicalJSON.brokerValidationReceiptDigest(response)) else {
            throw ActuatorError.code("BROKER_VALIDATION_RECEIPT_INVALID")
        }
        guard response.decision == "ALLOW" else {
            guard response.reservationId == nil, response.reason != nil else {
                throw ActuatorError.code("BROKER_DENIAL_CONTRACT_INVALID")
            }
            if response.reason == "ACTUATION_VALIDATION_REPLAY_DENIED" {
                throw ActuatorError.code("BROKER_DENIED_ACTUATION_WITH_EXISTING_RESERVATION")
            }
            throw ActuatorError.code("BROKER_DENIED_ACTUATION")
        }
        guard response.reason == nil,
              let reservationId = response.reservationId,
              reservationId.range(of: "^actres_[0-9a-f]{32}$", options: .regularExpression) != nil else {
            throw ActuatorError.code("BROKER_ALLOW_CONTRACT_INVALID")
        }
        guard response.validUntilUtc.hasSuffix("Z") else {
            throw ActuatorError.code("BROKER_VALID_UNTIL_NOT_UTC_Z")
        }
        let now = Date()
        let validUntil = try UTCDate.parse(response.validUntilUtc, code: "BROKER_VALID_UNTIL_INVALID")
        let leaseExpiry = try UTCDate.parse(actionExpiry, code: "INVALID_LEASE_EXPIRY")
        guard validUntil > now,
              validUntil <= leaseExpiry,
              validUntil.timeIntervalSince(now) <= 10 else {
            throw ActuatorError.code("BROKER_VALIDATION_NOT_FRESH")
        }
    }

    private func secureNonceHex() throws -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        let status = bytes.withUnsafeMutableBytes { buffer -> OSStatus in
            guard let base = buffer.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, buffer.count, base)
        }
        guard status == errSecSuccess else {
            throw ActuatorError.code("SECURE_NONCE_UNAVAILABLE")
        }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }
}
