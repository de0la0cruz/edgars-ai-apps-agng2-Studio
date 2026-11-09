/** Browser-safe local Studio contract. No private paths, raw model traces, or credentials. */
export type CergStage =
  | "prepare"
  | "freeze"
  | "lenses"
  | "generate"
  | "critique"
  | "revise"
  | "validate"
  | "audit"
  | "register"
  | "complete";

export interface CergSession {
  mode: "local-owner";
  csrfToken: string;
  expiresAt: string;
}

export interface CergRuntime {
  version: "1.2.0" | "1.3.0" | "1.3.1" | "1.3.2";
  mode: "HYBRID_NONCANONICAL";
  networkScope: "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW";
  ready: boolean;
  verifiedInstallation: boolean;
  issues: string[];
  provider: { name: "Anthropic Claude"; model: "claude-opus-5-5" };
  health: { database: boolean; embedding: boolean; account: boolean };
  limits: { sources: 4; questionCharacters: 4000; selectedCharacters: 12000 };
  activeJobId: string | null;
}

export interface CergSource {
  id: string;
  name: string;
  bytes: number;
  sha256: string | null;
  status: "selectable" | "pending" | "container" | "metadata";
  reason: string | null;
  selectable?: boolean;
  kind?: "source" | "container" | "metadata";
  logicalKey?: string;
  parentSourceId?: string | null;
  ancestorSourceIds?: string[];
  browsePrefix?: string;
  detectedFormat?: string;
  evidenceClass?: "EXACT_TEXT" | "EXTRACTED_TEXT" | "OCR" | "TRANSCRIPT" | "METADATA_ONLY";
  extractionStatus?: "not_prepared" | "complete" | "partial" | "empty" | "unsupported" | "failed";
  extractionWarnings?: string[];
  extractionReceiptSha256?: string | null;
  originalRootName?: string;
  memberNames?: string[];
}

export interface CergSources {
  sources: CergSource[];
  selectableCount: number;
  pendingCount: number;
}

export interface CergStartRequest {
  sources: { id: string; sha256: string }[];
  question: string;
  idempotencyKey: string;
}

export interface CergJob {
  id: string;
  runId: string;
  runtimeVersion?: "1.2.0" | "1.3.0" | "1.3.1" | "1.3.2";
  executionKind?: "review_recovery" | "transport_recovery";
  recovery?: {
    version: "1.0.0";
    parentJobId: string;
    parentRunId: string;
    contractSha256: string;
    inheritedStages: CergStage[];
  };
  transportRecovery?: {
    version: "1.0.0";
    parentJobId: string;
    parentRunId: string;
    contractSha256: string;
    capturedAuditResponseSha256: string;
    inheritedStages: CergStage[];
    newModelCalls: 0;
    auditMode: "preserved_response_admission";
  };
  status: "queued" | "running" | "complete" | "hold";
  createdAt: string;
  updatedAt: string;
  question: string;
  sources: { id: string; name: string; sha256: string }[];
  completedStages: CergStage[];
  activeStage: CergStage | null;
  hold: { code: string; message: string } | null;
  resultAvailable: boolean;
  /** A retained active lock means the outcome requires reconciliation, never automatic retry. */
  active: boolean;
}

export interface CergJobs {
  jobs: CergJob[];
  activeJobId: string | null;
}

export interface CergCitation {
  id: string;
  source_name: string;
  line_start: number;
  line_end: number;
  source_sha256: string;
  quote: string;
  nativeLocatorLabel?: string;
  nativeLocator?: Record<string, unknown>;
  originalRootName?: string;
  memberNames?: string[];
  derivativeSha256?: string;
  extractionReceiptSha256?: string;
  evidenceClass?: "EXACT_TEXT" | "EXTRACTED_TEXT" | "OCR" | "TRANSCRIPT" | "METADATA_ONLY";
  extractionWarnings?: string[];
}

export interface CergResult {
  executionKind?: "review_recovery" | "transport_recovery";
  recovery?: { version: "1.0.0"; parentRunId: string; contractSha256: string };
  transportRecovery?: {
    version: "1.0.0";
    parentRunId: string;
    contractSha256: string;
    capturedAuditResponseSha256: string;
    newModelCalls: 0;
    auditMode: "preserved_response_admission";
  };
  auditSummary?: { reviewedClaims: number; reviewedLimitations: number; decision: "PASS" };
  runId: string;
  verified: true;
  markdown: string;
  citations: CergCitation[];
  coverage: {
    selectedWindows: number;
    selectedCharacters: number;
    files: {
      name: string;
      selectedBytes: number;
      omittedBytes: number;
      totalLines: number;
      originalBytes?: number;
      extractedBytes?: number;
      extractionProcessedUnits?: number;
      extractionOmittedUnits?: number;
      extractionCoverage?: Record<string, unknown>;
    }[];
  };
  provider: { generation: "claude-opus-5-5"; review: "claude-opus-5-5"; sameModel: true };
  outputClass: "PROPOSED_NOT_CANONICAL_NOT_APPROVED";
  canonicalAdmission: false;
  productionGreen: false;
}

export interface CergApiError {
  error: string;
  code: string;
  retryable: false;
}

export interface CergRecoveryEligibility {
  eligible: boolean;
  parentJobId: string;
  parentRunId: string;
  contractSha256: string | null;
  allowedRevisionIds: string[];
  inheritedStages: CergStage[];
  issues: string[];
  existingJobId: string | null;
}

export interface CergRecoveryStartRequest {
  contractSha256: string;
  idempotencyKey: string;
}

export interface CergTransportRecoveryEligibility {
  eligible: boolean;
  parentJobId: string;
  parentRunId: string;
  contractSha256: string | null;
  capturedAuditResponseSha256: string | null;
  newModelCalls: 0;
  inheritedStages: CergStage[];
  issues: string[];
  existingJobId: string | null;
}

export interface CergTransportRecoveryStartRequest {
  contractSha256: string;
  idempotencyKey: string;
}
