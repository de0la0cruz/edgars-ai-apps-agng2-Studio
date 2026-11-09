import Darwin
import Foundation

private struct CLIOptions {
    let inputPath: String?
    let brokerSocketPath: String?
    let liveRequested: Bool
    let probeFocusRequested: Bool

    static func parse(_ arguments: [String], environment: [String: String]) throws -> CLIOptions {
        var inputPath: String?
        var brokerSocketPath: String?
        var live = false
        var probeFocus = false
        var index = 1
        while index < arguments.count {
            switch arguments[index] {
            case "--input":
                index += 1
                guard index < arguments.count, inputPath == nil else {
                    throw ActuatorError.code("CLI_INPUT_ARGUMENT_INVALID")
                }
                inputPath = arguments[index]
            case "--broker-socket":
                index += 1
                guard index < arguments.count, brokerSocketPath == nil else {
                    throw ActuatorError.code("CLI_BROKER_SOCKET_ARGUMENT_INVALID")
                }
                brokerSocketPath = arguments[index]
            case "--live":
                guard !live else {
                    throw ActuatorError.code("CLI_LIVE_ARGUMENT_REPEATED")
                }
                live = true
            case "--probe-focus":
                guard !probeFocus else {
                    throw ActuatorError.code("CLI_PROBE_FOCUS_ARGUMENT_REPEATED")
                }
                probeFocus = true
            default:
                throw ActuatorError.code("CLI_ARGUMENT_UNSUPPORTED")
            }
            index += 1
        }

        if probeFocus {
            guard inputPath == nil, brokerSocketPath == nil, !live else {
                throw ActuatorError.code("CLI_PROBE_FOCUS_ARGUMENT_CONFLICT")
            }
        } else if brokerSocketPath == nil {
            brokerSocketPath = environment["AGNG_SECTOR10_BROKER_SOCKET"]
        }
        return CLIOptions(
            inputPath: inputPath,
            brokerSocketPath: brokerSocketPath,
            liveRequested: live,
            probeFocusRequested: probeFocus
        )
    }
}

private enum InputReader {
    static func read(path: String?) throws -> Data {
        if let path {
            guard path.hasPrefix("/"),
                  URL(fileURLWithPath: path).standardizedFileURL.path == path,
                  URL(fileURLWithPath: path).resolvingSymlinksInPath().path == path else {
                throw ActuatorError.code("ACTION_FILE_PATH_NOT_CANONICAL")
            }
            var metadata = stat()
            guard lstat(path, &metadata) == 0,
                  (metadata.st_mode & S_IFMT) == S_IFREG,
                  metadata.st_uid == geteuid(),
                  metadata.st_nlink == 1,
                  (metadata.st_mode & 0o022) == 0 else {
                throw ActuatorError.code("ACTION_FILE_BOUNDARY_INVALID")
            }
            guard metadata.st_size <= ContractLimits.maximumInputBytes else {
                throw ActuatorError.code("ACTION_INPUT_TOO_LARGE")
            }
            do {
                let data = try Data(contentsOf: URL(fileURLWithPath: path), options: [.mappedIfSafe])
                guard data.count <= ContractLimits.maximumInputBytes else {
                    throw ActuatorError.code("ACTION_INPUT_TOO_LARGE")
                }
                return data
            } catch let error as ActuatorError {
                throw error
            } catch {
                throw ActuatorError.code("ACTION_FILE_READ_FAILED")
            }
        }

        var data = Data()
        while true {
            let remainingWithSentinel = ContractLimits.maximumInputBytes + 1 - data.count
            guard remainingWithSentinel > 0 else {
                throw ActuatorError.code("ACTION_INPUT_TOO_LARGE")
            }
            let chunk = FileHandle.standardInput.readData(
                ofLength: min(4_096, remainingWithSentinel)
            )
            if chunk.isEmpty { break }
            data.append(chunk)
            guard data.count <= ContractLimits.maximumInputBytes else {
                throw ActuatorError.code("ACTION_INPUT_TOO_LARGE")
            }
        }
        return data
    }
}

private struct ReceiptState {
    let startedAtUtc = UTCDate.render()
    var parsed: ParsedCanonicalAction?
    var effectiveMode = RequestedMode.dryRun.rawValue
    var terminal = "ACTUATION_ABORTED"
    var errorCode: String?
    var plan: ActionPlan?
    var progress = ExecutionProgress()
    var initialObservedFocus: ObservedFocus?
    var focusMatched = false
    var eventTag: UInt64?
    var displayTopologyDigestSha256: String?
    var humanInputPreemptionMode = "NOT_ACTIVE_DRY_RUN"
}

@main
struct AGNGActuatorMain {
    static func main() {
        var state = ReceiptState()
        var exitCode: Int32 = 1

        do {
            let options = try CLIOptions.parse(
                CommandLine.arguments,
                environment: ProcessInfo.processInfo.environment
            )
            if options.probeFocusRequested {
                Darwin.exit(FocusProbeCommand.run())
            }
            let input = try InputReader.read(path: options.inputPath)
            let parsed = try CanonicalJSON.parseAction(input)
            state.parsed = parsed
            let plan = try ActionPlan(envelope: parsed.envelope)
            state.plan = plan
            let tag = try CanonicalJSON.leaseEventTag(
                lease: parsed.envelope.lease,
                actionEnvelopeSha256: parsed.actionEnvelopeSha256
            )
            state.eventTag = tag
            state.displayTopologyDigestSha256 = try DisplayTopologyProbe.digestSha256()

            let observed = try FocusProbe.probe()
            state.initialObservedFocus = observed
            state.progress.lastObservedFocus = observed
            guard observed.matches(parsed.envelope.expectedFocus) else {
                throw ActuatorError.code("FOCUS_OR_WINDOW_MISMATCH")
            }
            state.focusMatched = true

            if options.liveRequested {
                guard parsed.envelope.requestedMode == .live else {
                    throw ActuatorError.code("LIVE_DUAL_INTENT_MISSING")
                }
                guard let socketPath = options.brokerSocketPath, !socketPath.isEmpty else {
                    throw ActuatorError.code("BROKER_SOCKET_REQUIRED_FOR_LIVE")
                }
                guard FocusProbe.eventPostTrusted() else {
                    throw ActuatorError.code("EVENT_POST_ACCESS_NOT_GRANTED")
                }
                guard FocusProbe.eventListenTrusted() else {
                    throw ActuatorError.code("EVENT_LISTEN_ACCESS_NOT_GRANTED")
                }
                state.effectiveMode = RequestedMode.live.rawValue
                state.humanInputPreemptionMode = "REQUIRED_NOT_ESTABLISHED"
                let broker = try BrokerClient(socketPath: socketPath)
                do {
                    state.progress = try EventExecutor.execute(
                        plan: plan,
                        parsed: parsed,
                        broker: broker,
                        eventTag: tag,
                        initialDisplayTopologyDigestSha256: state.displayTopologyDigestSha256!
                    )
                    state.focusMatched = true
                    state.humanInputPreemptionMode = state.progress.humanInputGuardEstablished
                        ? "COOPERATIVE_FENCED_EVENT_TAP_AND_BROKER_GUI_LEASE"
                        : "REQUIRED_NOT_ESTABLISHED"
                    state.terminal = "EVENTS_POSTED_AWAITING_INDEPENDENT_READBACK"
                    exitCode = 0
                } catch let failure as ExecutionFailure {
                    state.progress = failure.progress
                    state.focusMatched = false
                    state.humanInputPreemptionMode = state.progress.humanInputGuardEstablished
                        ? "COOPERATIVE_FENCED_EVENT_TAP_ABORTED"
                        : "REQUIRED_NOT_ESTABLISHED"
                    throw ActuatorError.code(failure.code)
                }
            } else {
                state.effectiveMode = RequestedMode.dryRun.rawValue
                state.terminal = "DRY_RUN_VALIDATED"
                exitCode = 0
            }
        } catch let error as ActuatorError {
            state.errorCode = error.receiptCode
            state.terminal = hasUnknownActuation(state.progress)
                ? "ACTUATION_PARTIAL_QUARANTINED"
                : "ACTUATION_ABORTED"
        } catch {
            state.errorCode = "UNCLASSIFIED_ACTUATOR_FAILURE"
            state.terminal = hasUnknownActuation(state.progress)
                ? "ACTUATION_PARTIAL_QUARANTINED"
                : "ACTUATION_ABORTED"
        }

        let receiptEncoded = emitReceipt(state)
        Darwin.exit(receiptEncoded ? exitCode : 1)
    }

    private static func emitReceipt(_ state: ReceiptState) -> Bool {
        let envelope = state.parsed?.envelope
        let observed = state.progress.lastObservedFocus ?? state.initialObservedFocus
        let observedDigest: String?
        if let observed {
            observedDigest = try? observed.digestSha256()
        } else {
            observedDigest = nil
        }
        let receipt = ActuationReceipt(
            schemaVersion: ContractConstants.schemaVersion,
            documentClass: ContractConstants.receiptDocumentClass,
            receiptId: "actr_\(UUID().uuidString.lowercased())",
            actionId: envelope?.actionId,
            leaseId: envelope?.lease.leaseId,
            epochId: envelope?.lease.epochId,
            fence: envelope?.lease.fence,
            actionType: envelope?.action.type.rawValue,
            effectiveMode: state.effectiveMode,
            terminal: state.terminal,
            errorCode: state.errorCode,
            operationIntentSha256: state.parsed?.operationIntentSha256,
            actionEnvelopeSha256: state.parsed?.actionEnvelopeSha256,
            actionPayloadDigestSha256: state.parsed?.actionPayloadDigestSha256,
            expectedFocusDigestSha256: state.parsed?.expectedFocusDigestSha256,
            observedFocusDigestSha256: observedDigest,
            eventTagUserDataHex: state.eventTag.map { String(format: "%016llx", $0) },
            batchCount: state.plan?.batchCount ?? 0,
            eventsPlanned: state.plan?.eventCount ?? 0,
            eventsPosted: state.progress.eventsPosted,
            brokerValidations: state.progress.validations,
            brokerReports: state.progress.brokerReports,
            validationOutcomeUnknown: state.progress.validationOutcomeUnknown,
            tccAccessibilityTrusted: FocusProbe.accessibilityTrusted(),
            eventPostAccessTrusted: FocusProbe.eventPostTrusted(),
            eventListenAccessTrusted: FocusProbe.eventListenTrusted(),
            focusMatched: state.focusMatched,
            humanInputPreemptionMode: state.humanInputPreemptionMode,
            initialDisplayTopologyDigestSha256: state.displayTopologyDigestSha256,
            semanticOutcomeEstablished: false,
            custodyTransferred: false,
            observedConsoleUid: observed?.consoleUid,
            observedFrontmostPid: observed?.frontmostPid,
            observedFrontmostBundleId: observed?.frontmostBundleId,
            startedAtUtc: state.startedAtUtc,
            endedAtUtc: UTCDate.render()
        )

        do {
            var data = try CanonicalJSON.encode(receipt)
            data.append(0x0a)
            FileHandle.standardOutput.write(data)
            return true
        } catch {
            let fallback = "{\"actuationOutcomeEstablished\":false,\"custodyTransferred\":false,\"documentClass\":\"AGNG_COMPUTER_USE_ACTUATION_RECEIPT_ENCODING_FAILURE\",\"errorCode\":\"RECEIPT_ENCODING_FAILED\",\"schemaVersion\":\"1.0\",\"semanticOutcomeEstablished\":false,\"terminal\":\"ACTUATION_RECEIPT_ENCODING_FAILED_QUERY_BROKER\"}\n"
            FileHandle.standardOutput.write(Data(fallback.utf8))
            return false
        }
    }

    private static func hasUnknownActuation(_ progress: ExecutionProgress) -> Bool {
        progress.eventsPosted > 0
            || progress.unresolvedReservation
            || progress.partialOrUnknownReported
            || progress.validationOutcomeUnknown
    }
}
