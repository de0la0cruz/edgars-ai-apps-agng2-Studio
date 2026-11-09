import CryptoKit
import Darwin
import Foundation
import Security

private let protocolID = "AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0"
private let purposeID = "AEN_HOURLY_ROOT_ATTESTATION"
private let keyApplicationTag = "org.agng.sector14.aen-attestation.p256.v1"
private let maximumInputBytes: off_t = 64 * 1024
private let p256SPKIPrefix = Data([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86,
    0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03,
    0x42, 0x00
])

private enum ExitCode: Int32 {
    case usage = 64
    case data = 65
    case unavailable = 69
    case software = 70
    case cannotCreate = 73
}

private struct AttestorError: Error {
    let code: String
    let detail: String
    let exitCode: ExitCode

    init(_ code: String, _ detail: String = "", exitCode: ExitCode = .software) {
        self.code = code
        self.detail = detail
        self.exitCode = exitCode
    }
}

private struct ContinuousClockObservation {
    let ticks: UInt64
    let timebaseNumerator: UInt32
    let timebaseDenominator: UInt32
    let nanoseconds: UInt64

    var object: [String: Any] {
        [
            "clock_id": "mach_continuous_time",
            "continuous_ticks": String(ticks),
            "nanoseconds": String(nanoseconds),
            "timebase_denominator": String(timebaseDenominator),
            "timebase_numerator": String(timebaseNumerator)
        ]
    }
}

private let exactPayloadKeys: Set<String> = [
    "protocol",
    "purpose",
    "host_role",
    "host_binding_digest",
    "runtime_binding_digest",
    "root_id",
    "slot_id",
    "challenge_nonce",
    "sequence",
    "previous_attestation_digest",
    "boot_session_id",
    "monotonic_continuous_ns",
    "deadline_monotonic_ns",
    "observed_utc",
    "aen_epoch_id",
    "aen_fence",
    "aen_event_head_sequence",
    "aen_event_head_digest",
    "chain_id",
    "finalized_height",
    "finalized_block_hash",
    "evidence_manifest_digest",
    "policy_digest",
    "verifier_receipt_digest",
    "state"
]

private let allowedStates: Set<String> = [
    "PRECHECK_GREEN",
    "PRECHECK_DEGRADED",
    "PRECHECK_RED"
]

private let lowercaseSHA256 = try! NSRegularExpression(pattern: "^[0-9a-f]{64}$")
private let decimalString = try! NSRegularExpression(pattern: "^(0|[1-9][0-9]*)$")
private let boundedIdentifier = try! NSRegularExpression(pattern: "^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,191}$")

private func matches(_ regex: NSRegularExpression, _ value: String) -> Bool {
    let range = NSRange(value.startIndex..<value.endIndex, in: value)
    return regex.firstMatch(in: value, range: range)?.range == range
}

private func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

private func canonicalJSON(_ value: Any) throws -> Data {
    guard JSONSerialization.isValidJSONObject(value) else {
        throw AttestorError("JSON_NOT_SERIALIZABLE", exitCode: .data)
    }
    return try JSONSerialization.data(
        withJSONObject: value,
        options: [.sortedKeys, .withoutEscapingSlashes]
    )
}

private func jsonLine(_ value: Any, to handle: FileHandle) {
    do {
        var data = try canonicalJSON(value)
        data.append(0x0a)
        try handle.write(contentsOf: data)
    } catch {
        // There is no safe recovery path if even the diagnostic cannot be encoded.
    }
}

private func absolutePath(_ value: String, label: String) throws -> String {
    guard value.hasPrefix("/"),
          !value.contains("\n"),
          !value.contains("\r"),
          !value.contains("\0") else {
        throw AttestorError("\(label)_ABSOLUTE_PATH_REQUIRED", exitCode: .usage)
    }
    return URL(fileURLWithPath: value).standardizedFileURL.path
}

private func openTrustedParentDirectory(_ path: String) throws -> (descriptor: Int32, leaf: String) {
    let components = path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
    guard let leaf = components.last,
          !leaf.isEmpty,
          leaf != ".",
          leaf != ".." else {
        throw AttestorError("PATH_LEAF_INVALID", exitCode: .usage)
    }
    var directory = Darwin.open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    guard directory >= 0 else {
        throw AttestorError("PATH_ROOT_OPEN_FAILED", String(cString: strerror(errno)), exitCode: .data)
    }
    do {
        for component in components.dropLast() {
            let next = component.withCString { pointer in
                Darwin.openat(directory, pointer, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)
            }
            guard next >= 0 else {
                throw AttestorError("PATH_PARENT_UNTRUSTED", String(cString: strerror(errno)), exitCode: .data)
            }
            Darwin.close(directory)
            directory = next
        }
        var metadata = stat()
        guard fstat(directory, &metadata) == 0,
              (metadata.st_mode & S_IFMT) == S_IFDIR,
              (metadata.st_mode & mode_t(0o022)) == 0 else {
            throw AttestorError("PATH_PARENT_CUSTODY_INVALID", exitCode: .data)
        }
        return (directory, leaf)
    } catch {
        Darwin.close(directory)
        throw error
    }
}

private func readRegularFileNoFollow(_ path: String) throws -> Data {
    let parent = try openTrustedParentDirectory(path)
    defer { Darwin.close(parent.descriptor) }
    let descriptor = parent.leaf.withCString { pointer in
        Darwin.openat(parent.descriptor, pointer, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
    }
    guard descriptor >= 0 else {
        throw AttestorError("INPUT_OPEN_FAILED", String(cString: strerror(errno)), exitCode: .data)
    }
    defer { Darwin.close(descriptor) }

    var metadata = stat()
    guard fstat(descriptor, &metadata) == 0 else {
        throw AttestorError("INPUT_STAT_FAILED", String(cString: strerror(errno)), exitCode: .data)
    }
    guard (metadata.st_mode & S_IFMT) == S_IFREG else {
        throw AttestorError("INPUT_NOT_REGULAR_FILE", exitCode: .data)
    }
    guard metadata.st_size > 0, metadata.st_size <= maximumInputBytes else {
        throw AttestorError("INPUT_SIZE_OUT_OF_BOUNDS", exitCode: .data)
    }

    let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: false)
    guard let data = try handle.readToEnd(), !data.isEmpty else {
        throw AttestorError("INPUT_READ_FAILED", exitCode: .data)
    }
    return data
}

private func writeAll(_ data: Data, descriptor: Int32) throws {
    try data.withUnsafeBytes { rawBuffer in
        guard let base = rawBuffer.baseAddress else { return }
        var offset = 0
        while offset < rawBuffer.count {
            let count = Darwin.write(descriptor, base.advanced(by: offset), rawBuffer.count - offset)
            if count < 0 {
                if errno == EINTR { continue }
                throw AttestorError("OUTPUT_WRITE_FAILED", String(cString: strerror(errno)), exitCode: .cannotCreate)
            }
            guard count > 0 else {
                throw AttestorError("OUTPUT_SHORT_WRITE", exitCode: .cannotCreate)
            }
            offset += count
        }
    }
}

private func writeNewRegularFile(_ data: Data, to path: String) throws {
    let parent = try openTrustedParentDirectory(path)
    defer { Darwin.close(parent.descriptor) }
    let temporaryLeaf = ".\(parent.leaf).sector14-\(UUID().uuidString).tmp"
    let descriptor = temporaryLeaf.withCString { pointer in
        Darwin.openat(
            parent.descriptor,
            pointer,
            O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW,
            mode_t(0o600)
        )
    }
    guard descriptor >= 0 else {
        throw AttestorError("OUTPUT_TEMP_CREATE_FAILED", String(cString: strerror(errno)), exitCode: .cannotCreate)
    }
    var descriptorOpen = true
    var temporaryExists = true
    defer {
        if descriptorOpen { Darwin.close(descriptor) }
        if temporaryExists {
            _ = temporaryLeaf.withCString { pointer in Darwin.unlinkat(parent.descriptor, pointer, 0) }
        }
    }
    do {
        try writeAll(data, descriptor: descriptor)
        guard Darwin.fsync(descriptor) == 0 else {
            throw AttestorError("OUTPUT_FILE_FSYNC_FAILED", String(cString: strerror(errno)), exitCode: .cannotCreate)
        }
        guard Darwin.close(descriptor) == 0 else {
            throw AttestorError("OUTPUT_FILE_CLOSE_FAILED", String(cString: strerror(errno)), exitCode: .cannotCreate)
        }
        descriptorOpen = false
        let renameStatus = temporaryLeaf.withCString { temporaryPointer in
            parent.leaf.withCString { finalPointer in
                Darwin.renameatx_np(
                    parent.descriptor,
                    temporaryPointer,
                    parent.descriptor,
                    finalPointer,
                    UInt32(RENAME_EXCL)
                )
            }
        }
        guard renameStatus == 0 else {
            let message = errno == EEXIST ? "OUTPUT_ALREADY_EXISTS" : "OUTPUT_ATOMIC_PUBLISH_FAILED"
            throw AttestorError(message, String(cString: strerror(errno)), exitCode: .cannotCreate)
        }
        temporaryExists = false
        guard Darwin.fsync(parent.descriptor) == 0 else {
            throw AttestorError("OUTPUT_PARENT_FSYNC_FAILED", String(cString: strerror(errno)), exitCode: .cannotCreate)
        }
    } catch {
        if let attestorError = error as? AttestorError { throw attestorError }
        throw AttestorError("OUTPUT_WRITE_FAILED", String(describing: error), exitCode: .cannotCreate)
    }
}

private func continuousClock() throws -> ContinuousClockObservation {
    var timebase = mach_timebase_info_data_t()
    guard mach_timebase_info(&timebase) == KERN_SUCCESS,
          timebase.numer > 0,
          timebase.denom > 0 else {
        throw AttestorError("MACH_TIMEBASE_UNAVAILABLE", exitCode: .unavailable)
    }

    let ticks = mach_continuous_time()
    let numerator = UInt64(timebase.numer)
    let denominator = UInt64(timebase.denom)
    let whole = ticks / denominator
    let remainder = ticks % denominator
    let (wholeNanoseconds, wholeOverflow) = whole.multipliedReportingOverflow(by: numerator)
    let (remainderScaled, remainderOverflow) = remainder.multipliedReportingOverflow(by: numerator)
    let remainderNanoseconds = remainderScaled / denominator
    let (nanoseconds, sumOverflow) = wholeNanoseconds.addingReportingOverflow(remainderNanoseconds)
    guard !wholeOverflow, !remainderOverflow, !sumOverflow else {
        throw AttestorError("MACH_TIME_CONVERSION_OVERFLOW", exitCode: .software)
    }

    return ContinuousClockObservation(
        ticks: ticks,
        timebaseNumerator: timebase.numer,
        timebaseDenominator: timebase.denom,
        nanoseconds: nanoseconds
    )
}

private func secureEnclaveAccessControl() throws -> SecAccessControl {
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        [.privateKeyUsage],
        &error
    ) else {
        throw AttestorError(
            "SECURE_ENCLAVE_ACCESS_CONTROL_FAILED",
            error?.takeRetainedValue().localizedDescription ?? "unknown",
            exitCode: .unavailable
        )
    }
    return access
}

private func storedKeyItemAttributes() throws -> [String: Any] {
    let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: Data(keyApplicationTag.utf8),
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecUseDataProtectionKeychain as String: true,
        kSecReturnAttributes as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne
    ]
    var returned: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &returned)
    guard status == errSecSuccess,
          let itemAttributes = returned as? [String: Any] else {
        throw AttestorError(
            "SECURE_ENCLAVE_ITEM_ATTRIBUTES_UNAVAILABLE",
            "OSStatus=\(status)",
            exitCode: .unavailable
        )
    }
    return itemAttributes
}

private func verifySecureEnclaveKeyAttributes(_ key: SecKey) throws {
    guard let attributes = SecKeyCopyAttributes(key) as? [String: Any] else {
        throw AttestorError("SECURE_ENCLAVE_KEY_ATTRIBUTES_UNAVAILABLE", exitCode: .unavailable)
    }
    guard (attributes[kSecAttrTokenID as String] as? String) == (kSecAttrTokenIDSecureEnclave as String) else {
        throw AttestorError("REFUSE_NON_SECURE_ENCLAVE_KEY", exitCode: .unavailable)
    }
    guard (attributes[kSecAttrKeySizeInBits as String] as? NSNumber)?.intValue == 256 else {
        throw AttestorError("REFUSE_NON_P256_KEY", exitCode: .unavailable)
    }
    guard (attributes[kSecAttrKeyClass as String] as? String) == (kSecAttrKeyClassPrivate as String) else {
        throw AttestorError("REFUSE_NON_PRIVATE_KEY_REFERENCE", exitCode: .unavailable)
    }

    // A same-tag Secure Enclave key is not sufficient: the unattended hourly
    // profile depends on this exact Data Protection Keychain accessibility and
    // access-control object. Never describe an existing key using the creation
    // constants unless Security.framework returns attributes that equal them.
    let itemAttributes = try storedKeyItemAttributes()
    guard (itemAttributes[kSecAttrAccessible as String] as? String) ==
            (kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String) else {
        throw AttestorError("REFUSE_UNVERIFIED_KEY_ACCESSIBILITY", exitCode: .unavailable)
    }
    guard let observedAccessControl = itemAttributes[kSecAttrAccessControl as String] ??
            attributes[kSecAttrAccessControl as String] else {
        throw AttestorError("REFUSE_UNVERIFIED_KEY_ACCESS_CONTROL", exitCode: .unavailable)
    }
    let requiredAccessControl = try secureEnclaveAccessControl()
    guard CFEqual(observedAccessControl as CFTypeRef, requiredAccessControl) else {
        throw AttestorError("REFUSE_NON_BASELINE_KEY_ACCESS_CONTROL", exitCode: .unavailable)
    }
}

private func queryExistingKey() throws -> SecKey? {
    let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: Data(keyApplicationTag.utf8),
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecUseDataProtectionKeychain as String: true,
        kSecReturnRef as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let item else {
        throw AttestorError("SECURE_ENCLAVE_KEY_LOOKUP_FAILED", "OSStatus=\(status)", exitCode: .unavailable)
    }
    let key = item as! SecKey
    try verifySecureEnclaveKeyAttributes(key)
    return key
}

private func provisionKey() throws -> (SecKey, Bool) {
    if let existing = try queryExistingKey() {
        return (existing, false)
    }

    let privateAttributes: [String: Any] = [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: Data(keyApplicationTag.utf8),
        kSecAttrAccessControl as String: try secureEnclaveAccessControl()
    ]
    let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecUseDataProtectionKeychain as String: true,
        kSecPrivateKeyAttrs as String: privateAttributes
    ]

    var error: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
        throw AttestorError(
            "SECURE_ENCLAVE_KEY_PROVISION_FAILED",
            error?.takeRetainedValue().localizedDescription ?? "Secure Enclave unavailable",
            exitCode: .unavailable
        )
    }
    try verifySecureEnclaveKeyAttributes(key)
    return (key, true)
}

private func loadProvisionedKey() throws -> SecKey {
    guard let key = try queryExistingKey() else {
        throw AttestorError("SECURE_ENCLAVE_KEY_NOT_PROVISIONED", exitCode: .unavailable)
    }
    return key
}

private func publicKeyMaterial(_ privateKey: SecKey) throws -> (SecKey, Data, String) {
    guard let publicKey = SecKeyCopyPublicKey(privateKey) else {
        throw AttestorError("PUBLIC_KEY_DERIVATION_FAILED", exitCode: .unavailable)
    }
    var error: Unmanaged<CFError>?
    guard let representation = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
        throw AttestorError(
            "PUBLIC_KEY_EXPORT_FAILED",
            error?.takeRetainedValue().localizedDescription ?? "unknown",
            exitCode: .unavailable
        )
    }
    guard representation.count == 65, representation.first == 0x04 else {
        throw AttestorError("PUBLIC_KEY_FORMAT_UNEXPECTED", exitCode: .unavailable)
    }
    var subjectPublicKeyInfo = p256SPKIPrefix
    subjectPublicKeyInfo.append(representation)
    guard subjectPublicKeyInfo.count == 91 else {
        throw AttestorError("PUBLIC_KEY_SPKI_ENCODING_FAILED", exitCode: .software)
    }
    return (publicKey, subjectPublicKeyInfo, sha256Hex(subjectPublicKeyInfo))
}

private func requireString(_ payload: [String: Any], _ key: String, maximum: Int = 512) throws -> String {
    guard let value = payload[key] as? String,
          !value.isEmpty,
          value.utf8.count <= maximum,
          !value.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) else {
        throw AttestorError("PAYLOAD_\(key.uppercased())_INVALID", exitCode: .data)
    }
    return value
}

private func requireDigest(_ payload: [String: Any], _ key: String) throws -> String {
    let value = try requireString(payload, key, maximum: 64)
    guard matches(lowercaseSHA256, value) else {
        throw AttestorError("PAYLOAD_\(key.uppercased())_DIGEST_INVALID", exitCode: .data)
    }
    return value
}

private func requireDecimal(_ payload: [String: Any], _ key: String) throws -> String {
    let value = try requireString(payload, key, maximum: 32)
    guard matches(decimalString, value) else {
        throw AttestorError("PAYLOAD_\(key.uppercased())_DECIMAL_INVALID", exitCode: .data)
    }
    return value
}

private func validateRequest(_ object: Any, original: Data) throws -> [String: Any] {
    guard let payload = object as? [String: Any] else {
        throw AttestorError("PAYLOAD_OBJECT_REQUIRED", exitCode: .data)
    }
    guard Set(payload.keys) == exactPayloadKeys else {
        throw AttestorError("PAYLOAD_EXACT_KEYS_REQUIRED", exitCode: .data)
    }

    // Canonical input is required. This rejects ambiguous whitespace, duplicate-key
    // encodings, and alternate JSON spellings before any key operation occurs. The
    // single LF is part of the signed byte contract.
    var expectedInput = try canonicalJSON(payload)
    expectedInput.append(0x0a)
    guard expectedInput == original else {
        throw AttestorError("PAYLOAD_CANONICAL_JSON_REQUIRED", exitCode: .data)
    }

    guard try requireString(payload, "protocol") == protocolID else {
        throw AttestorError("PAYLOAD_PROTOCOL_INVALID", exitCode: .data)
    }
    guard try requireString(payload, "purpose") == purposeID else {
        throw AttestorError("PAYLOAD_PURPOSE_INVALID", exitCode: .data)
    }
    guard try requireString(payload, "host_role") == "MINI_CANONICAL" else {
        throw AttestorError("PAYLOAD_HOST_ROLE_INVALID", exitCode: .data)
    }
    _ = try requireDigest(payload, "host_binding_digest")
    _ = try requireDigest(payload, "runtime_binding_digest")
    guard ["A0", "C0", "G0"].contains(try requireString(payload, "root_id", maximum: 2)) else {
        throw AttestorError("PAYLOAD_ROOT_ID_INVALID", exitCode: .data)
    }
    let state = try requireString(payload, "state", maximum: 32)
    guard allowedStates.contains(state) else {
        throw AttestorError("PAYLOAD_STATE_INVALID", exitCode: .data)
    }

    let slotID = try requireString(payload, "slot_id", maximum: 127)
    guard slotID.range(of: "^hourly:[A-Za-z0-9._:-]{1,120}$", options: .regularExpression) != nil else {
        throw AttestorError("PAYLOAD_SLOT_ID_INVALID", exitCode: .data)
    }
    for key in ["boot_session_id", "aen_epoch_id"] {
        let value = try requireString(payload, key, maximum: 160)
        guard matches(boundedIdentifier, value) else {
            throw AttestorError("PAYLOAD_\(key.uppercased())_IDENTIFIER_INVALID", exitCode: .data)
        }
    }
    let chainID = try requireString(payload, "chain_id", maximum: 160)
    guard chainID.range(of: "^[A-Za-z0-9._-]{1,160}$", options: .regularExpression) != nil else {
        throw AttestorError("PAYLOAD_CHAIN_ID_INVALID", exitCode: .data)
    }
    _ = try requireDigest(payload, "challenge_nonce")
    guard try requireDecimal(payload, "sequence") != "0" else {
        throw AttestorError("PAYLOAD_SEQUENCE_MUST_BE_POSITIVE", exitCode: .data)
    }
    let previous = try requireString(payload, "previous_attestation_digest", maximum: 64)
    guard previous == "GENESIS" || matches(lowercaseSHA256, previous) else {
        throw AttestorError("PAYLOAD_PREVIOUS_ATTESTATION_DIGEST_INVALID", exitCode: .data)
    }
    guard try requireString(payload, "monotonic_continuous_ns", maximum: 4) == "AUTO" else {
        throw AttestorError("PAYLOAD_MONOTONIC_CONTINUOUS_NS_MUST_BE_AUTO", exitCode: .data)
    }
    guard try requireString(payload, "observed_utc", maximum: 4) == "AUTO" else {
        throw AttestorError("PAYLOAD_OBSERVED_UTC_MUST_BE_AUTO", exitCode: .data)
    }
    _ = try requireDecimal(payload, "deadline_monotonic_ns")
    _ = try requireDecimal(payload, "aen_fence")
    _ = try requireDecimal(payload, "aen_event_head_sequence")
    _ = try requireDecimal(payload, "finalized_height")
    for key in [
        "aen_event_head_digest",
        "finalized_block_hash",
        "evidence_manifest_digest",
        "policy_digest"
    ] {
        _ = try requireDigest(payload, key)
    }

    _ = try requireDigest(payload, "verifier_receipt_digest")
    return payload
}

private func parseExactFlags(_ arguments: [String]) throws -> (input: String, output: String) {
    guard arguments.count == 4 else {
        throw AttestorError("SIGN_FLAGS_REQUIRED", "--input ABSOLUTE --output ABSOLUTE", exitCode: .usage)
    }
    var values: [String: String] = [:]
    var index = 0
    while index < arguments.count {
        let flag = arguments[index]
        guard ["--input", "--output"].contains(flag), values[flag] == nil else {
            throw AttestorError("SIGN_FLAGS_INVALID", exitCode: .usage)
        }
        values[flag] = arguments[index + 1]
        index += 2
    }
    guard let input = values["--input"], let output = values["--output"] else {
        throw AttestorError("SIGN_FLAGS_REQUIRED", exitCode: .usage)
    }
    let resolvedInput = try absolutePath(input, label: "INPUT")
    let resolvedOutput = try absolutePath(output, label: "OUTPUT")
    guard resolvedInput != resolvedOutput else {
        throw AttestorError("INPUT_OUTPUT_MUST_DIFFER", exitCode: .usage)
    }
    return (resolvedInput, resolvedOutput)
}

private func keyDescription(_ key: SecKey, created: Bool? = nil) throws -> [String: Any] {
    try verifySecureEnclaveKeyAttributes(key)
    let itemAttributes = try storedKeyItemAttributes()
    guard let accessGroup = itemAttributes[kSecAttrAccessGroup as String] as? String,
          !accessGroup.isEmpty else {
        throw AttestorError("SECURE_ENCLAVE_ACCESS_GROUP_UNOBSERVED", exitCode: .unavailable)
    }
    let (_, publicBytes, fingerprint) = try publicKeyMaterial(key)
    var result: [String: Any] = [
        "accessibility": "kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly",
        "access_control_verification": "OBSERVED_EXACT_BASELINE_ACCESS_CONTROL",
        "algorithm": "P-256",
        "application_tag": keyApplicationTag,
        "keychain_access_group_observed": accessGroup,
        "key_id": "\(keyApplicationTag):sha256:\(fingerprint)",
        "private_key_extractable": false,
        "public_key_spki_der_base64": publicBytes.base64EncodedString(),
        "public_key_spki_sha256": fingerprint,
        "secure_enclave": true,
        "unattended_signing_caveat": "After first unlock, privateKeyUsage permits background signing without user presence; this is automation availability, not proof that macOS is uncompromised."
    ]
    if let created { result["created"] = created }
    return result
}

private func signAttestation(inputPath: String, outputPath: String) throws -> [String: Any] {
    let original = try readRegularFileNoFollow(inputPath)
    let parsed: Any
    do {
        parsed = try JSONSerialization.jsonObject(with: original, options: [])
    } catch {
        throw AttestorError("PAYLOAD_JSON_INVALID", String(describing: error), exitCode: .data)
    }
    var payload = try validateRequest(parsed, original: original)
    let clock = try continuousClock()
    payload["monotonic_continuous_ns"] = String(clock.nanoseconds)
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    payload["observed_utc"] = formatter.string(from: Date())

    var payloadBytes = try canonicalJSON(payload)
    payloadBytes.append(0x0a)
    let payloadDigest = sha256Hex(payloadBytes)
    let privateKey = try loadProvisionedKey()
    let (publicKey, publicBytes, fingerprint) = try publicKeyMaterial(privateKey)

    guard SecKeyIsAlgorithmSupported(privateKey, .sign, .ecdsaSignatureMessageX962SHA256),
          SecKeyIsAlgorithmSupported(publicKey, .verify, .ecdsaSignatureMessageX962SHA256) else {
        throw AttestorError("ECDSA_P256_SHA256_ALGORITHM_UNAVAILABLE", exitCode: .unavailable)
    }

    var signingError: Unmanaged<CFError>?
    guard let signature = SecKeyCreateSignature(
        privateKey,
        .ecdsaSignatureMessageX962SHA256,
        payloadBytes as CFData,
        &signingError
    ) as Data? else {
        throw AttestorError(
            "SECURE_ENCLAVE_SIGNING_FAILED",
            signingError?.takeRetainedValue().localizedDescription ?? "unknown",
            exitCode: .unavailable
        )
    }

    var verificationError: Unmanaged<CFError>?
    guard SecKeyVerifySignature(
        publicKey,
        .ecdsaSignatureMessageX962SHA256,
        payloadBytes as CFData,
        signature as CFData,
        &verificationError
    ) else {
        throw AttestorError(
            "SIGNATURE_SELF_VERIFICATION_FAILED",
            verificationError?.takeRetainedValue().localizedDescription ?? "unknown",
            exitCode: .software
        )
    }

    let envelope: [String: Any] = [
        "signed_request": payload,
        "signer": [
            "algorithm": "ECDSA_P256_SHA256_DER",
            "assurance": "NON_EXPORTABLE_P256_KEY_OPERATION",
            "key_id": "\(keyApplicationTag):sha256:\(fingerprint)",
            "provider": "APPLE_SECURE_ENCLAVE",
            "public_key_spki_der_base64": publicBytes.base64EncodedString(),
            "public_key_spki_sha256": fingerprint,
            "test_only": false
        ],
        "signature": [
            "canonicalization": "AGNG_SORTED_JSON_UTF8_LF_V1",
            "encoding": "DER_BASE64",
            "signed_request_digest": payloadDigest,
            "state": "SIGNED",
            "value_base64": signature.base64EncodedString()
        ]
    ]
    var output = try canonicalJSON(envelope)
    output.append(0x0a)
    try writeNewRegularFile(output, to: outputPath)

    return [
        "command": "sign-attestation",
        "key_fingerprint_sha256": fingerprint,
        "output": outputPath,
        "payload_sha256": payloadDigest,
        "state": "SIGNED"
    ]
}

private func run() throws -> [String: Any] {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard let command = arguments.first else {
        throw AttestorError(
            "COMMAND_REQUIRED",
            "provision | public-key | clock | sign-attestation",
            exitCode: .usage
        )
    }

    switch command {
    case "provision":
        guard arguments.count == 1 else { throw AttestorError("PROVISION_TAKES_NO_ARGUMENTS", exitCode: .usage) }
        let (key, created) = try provisionKey()
        return ["command": command, "state": "SECURE_ENCLAVE_KEY_READY", "key": try keyDescription(key, created: created)]
    case "public-key":
        guard arguments.count == 1 else { throw AttestorError("PUBLIC_KEY_TAKES_NO_ARGUMENTS", exitCode: .usage) }
        return ["command": command, "state": "SECURE_ENCLAVE_PUBLIC_KEY", "key": try keyDescription(loadProvisionedKey())]
    case "clock":
        guard arguments.count == 1 else { throw AttestorError("CLOCK_TAKES_NO_ARGUMENTS", exitCode: .usage) }
        return ["command": command, "state": "CLOCK_OBSERVED", "clock": try continuousClock().object]
    case "sign-attestation":
        let paths = try parseExactFlags(Array(arguments.dropFirst()))
        return try signAttestation(inputPath: paths.input, outputPath: paths.output)
    default:
        throw AttestorError("COMMAND_NOT_ALLOWED", exitCode: .usage)
    }
}

do {
    jsonLine(try run(), to: .standardOutput)
} catch let error as AttestorError {
    jsonLine(
        [
            "detail": error.detail,
            "error": error.code,
            "state": "SECTOR14_NATIVE_ATTESTOR_FAILED"
        ],
        to: .standardError
    )
    Darwin.exit(error.exitCode.rawValue)
} catch {
    jsonLine(
        [
            "detail": String(describing: error),
            "error": "UNEXPECTED_NATIVE_ERROR",
            "state": "SECTOR14_NATIVE_ATTESTOR_FAILED"
        ],
        to: .standardError
    )
    Darwin.exit(ExitCode.software.rawValue)
}
