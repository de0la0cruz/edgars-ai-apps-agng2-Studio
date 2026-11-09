import Foundation

private struct FocusProbeWindowRecord: Codable {
    let role: String
    let subrole: String
    let titleSha256: String
    let frameRoundedPoints: RoundedFrame
}

private struct FocusProbeObservationRecord: Codable {
    let consoleUser: String
    let consoleUid: UInt32
    let frontmostBundleId: String
    let frontmostPid: Int32
    let focusedWindow: FocusProbeWindowRecord
}

private struct FocusProbeRecord: Codable {
    let schemaVersion: String
    let documentClass: String
    let probeMode: String
    let terminal: String
    let errorCode: String?
    let observation: FocusProbeObservationRecord?
    let displayTopologyDigestSha256: String?
    let tccAccessibilityTrusted: Bool
    let eventListenAccessTrusted: Bool
    let eventPostAccessTrusted: Bool
    let rawWindowTitlePresent: Bool
    let screenshotsCaptured: Bool
    let eventsPosted: Int
    let brokerContacted: Bool
    let clipboardAccessed: Bool
    let tccMutationAttempted: Bool
    let secretValuesPresent: Bool
    let observedAtUtc: String
}

enum FocusProbeCommand {
    static func run() -> Int32 {
        let accessibilityTrusted = FocusProbe.accessibilityTrusted()
        let listenTrusted = FocusProbe.eventListenTrusted()
        let postTrusted = FocusProbe.eventPostTrusted()
        var displayDigest: String?

        do {
            displayDigest = try DisplayTopologyProbe.digestSha256()
            let observed = try FocusProbe.probe()
            let record = FocusProbeRecord(
                schemaVersion: ContractConstants.schemaVersion,
                documentClass: "AGNG_COMPUTER_USE_FOCUS_PROBE",
                probeMode: "READ_ONLY",
                terminal: "FOCUS_PROBE_OBSERVED_NO_EFFECT",
                errorCode: nil,
                observation: FocusProbeObservationRecord(
                    consoleUser: observed.consoleUser,
                    consoleUid: observed.consoleUid,
                    frontmostBundleId: observed.frontmostBundleId,
                    frontmostPid: observed.frontmostPid,
                    focusedWindow: FocusProbeWindowRecord(
                        role: observed.windowRole,
                        subrole: observed.windowSubrole,
                        titleSha256: observed.windowTitleSha256,
                        frameRoundedPoints: observed.windowFrameRoundedPoints
                    )
                ),
                displayTopologyDigestSha256: displayDigest,
                tccAccessibilityTrusted: accessibilityTrusted,
                eventListenAccessTrusted: listenTrusted,
                eventPostAccessTrusted: postTrusted,
                rawWindowTitlePresent: false,
                screenshotsCaptured: false,
                eventsPosted: 0,
                brokerContacted: false,
                clipboardAccessed: false,
                tccMutationAttempted: false,
                secretValuesPresent: false,
                observedAtUtc: UTCDate.render()
            )
            return emit(record) ? 0 : 1
        } catch let error as ActuatorError {
            let record = FocusProbeRecord(
                schemaVersion: ContractConstants.schemaVersion,
                documentClass: "AGNG_COMPUTER_USE_FOCUS_PROBE",
                probeMode: "READ_ONLY",
                terminal: "FOCUS_PROBE_UNAVAILABLE_NO_EFFECT",
                errorCode: error.receiptCode,
                observation: nil,
                displayTopologyDigestSha256: displayDigest,
                tccAccessibilityTrusted: accessibilityTrusted,
                eventListenAccessTrusted: listenTrusted,
                eventPostAccessTrusted: postTrusted,
                rawWindowTitlePresent: false,
                screenshotsCaptured: false,
                eventsPosted: 0,
                brokerContacted: false,
                clipboardAccessed: false,
                tccMutationAttempted: false,
                secretValuesPresent: false,
                observedAtUtc: UTCDate.render()
            )
            _ = emit(record)
            return 1
        } catch {
            let record = FocusProbeRecord(
                schemaVersion: ContractConstants.schemaVersion,
                documentClass: "AGNG_COMPUTER_USE_FOCUS_PROBE",
                probeMode: "READ_ONLY",
                terminal: "FOCUS_PROBE_UNAVAILABLE_NO_EFFECT",
                errorCode: "FOCUS_PROBE_UNCLASSIFIED_FAILURE",
                observation: nil,
                displayTopologyDigestSha256: displayDigest,
                tccAccessibilityTrusted: accessibilityTrusted,
                eventListenAccessTrusted: listenTrusted,
                eventPostAccessTrusted: postTrusted,
                rawWindowTitlePresent: false,
                screenshotsCaptured: false,
                eventsPosted: 0,
                brokerContacted: false,
                clipboardAccessed: false,
                tccMutationAttempted: false,
                secretValuesPresent: false,
                observedAtUtc: UTCDate.render()
            )
            _ = emit(record)
            return 1
        }
    }

    private static func emit(_ record: FocusProbeRecord) -> Bool {
        do {
            var bytes = try CanonicalJSON.encode(record)
            bytes.append(0x0a)
            FileHandle.standardOutput.write(bytes)
            return true
        } catch {
            return false
        }
    }
}
