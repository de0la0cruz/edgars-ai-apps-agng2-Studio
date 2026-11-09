import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { SourceLocator } from "@agng/shared";

export interface RunMetrics {
  listedFiles?: number;
  downloadedBytes?: number;
  parsedCharacters?: number;
  regexHits?: number;
  uploadedFiles?: number;
  retrievedPassages?: number;
  generatedBytes?: number;
  deletedFiles?: number;
  deletedVectorStores?: number;
  deletedNormalizedVersions?: number;
  retries?: number;
  failures?: number;
  durationMs?: number;
  providerDurationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  openaiRequestId?: string;
}

export interface UsageMetadata {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
}

export interface NormalizedChunkLocator {
  locator: SourceLocator;
  characterStart: number;
  characterEnd: number;
  checksum: string;
}

export interface RetrievalSignalRecord {
  mode: "exact" | "regex" | "semantic";
  rank: number;
  score?: number;
  explanation: string;
}

export interface RegexContributionRecord {
  canonicalTerm: string;
  surfaceForm: string;
  category: string;
  scope: string;
  relationship: "canonical" | "alias" | "inflection";
  ambiguous: boolean;
  anchored: boolean;
  origin?:
    | "corpus_database"
    | "calibration_addendum"
    | "seed_terminology"
    | "critical_correction"
    | undefined;
  overlayVersion?: string | undefined;
  overlaySha256?: string | undefined;
  componentId?: string | undefined;
  componentVersion?: string | undefined;
  componentSha256?: string | undefined;
  stableConceptId?: string | undefined;
  matchRanking?: "low" | "low_without_anchor" | "normal" | "source_local" | undefined;
}

export interface TransitionContributionRecord {
  pattern: string;
  observable: string;
  organizingConcept: string;
  evidenceSpan: string;
}

export interface RelationContributionRecord {
  relationId: string;
  source: string;
  predicate: string;
  target: string;
  sourceConceptId?: string | undefined;
  targetConceptId?: string | undefined;
  relationKind?: "typed_relation" | "atomic_hyperedge" | undefined;
  hyperedgeId?: string | undefined;
  endpointConceptIds?: string[] | undefined;
  componentId: string;
  componentVersion: string;
  componentSha256: string;
  locators: string[];
  guardrail?: string | undefined;
}

export type SourcePostureRecord =
  | "formal_technical"
  | "synthetic_framework"
  | "poetic_philosophical"
  | "clinical_ethical"
  | "phenomenological_report"
  | "methodological_proposal"
  | "hypothetical_or_subjunctive"
  | "metaphorical_or_analogical"
  | "cultural_or_linguistic"
  | "cultural_or_linguistic_usage"
  | "external_claim_by_source"
  | "negated_or_disclaimed"
  | "quoted_or_attributed"
  | "indeterminate";

export type PassagePolarityRecord =
  | "affirmative"
  | "negative"
  | "interrogative"
  | "conditional_or_subjunctive"
  | "quoted_or_attributed"
  | "conditional/subjunctive"
  | "quoted/attributed"
  | "mixed"
  | "indeterminate";

export type ReferentialUseRecord =
  | "paranormal_or_invisible_referent"
  | "para_real_hypothesis"
  | "phenomenological_experience"
  | "metaphorical_or_analogical"
  | "cultural_or_linguistic"
  | "social_or_relational"
  | "physics_technical"
  | "external_proposition"
  | "indeterminate";

export interface ContextualEvidenceRecord {
  startOffset: number;
  endOffset: number;
  text: string;
  sha256: string;
  reasonCode: string;
}

export interface CitationValidationRecord {
  valid: boolean;
  errors: string[];
  citedIds: string[];
  checkedAt: string;
}

export interface Phase7MethodTraceRecord {
  protocolId: string;
  protocolVersion: string;
  protocolSha256: string;
  bindingSha256: string;
  readingPlanSha256: string;
  evidencePacketSha256: string;
  evidenceContentFingerprint: string;
  artifactKind?: string;
  coverageMode: "focused" | "exhaustive";
  conceptIds: string[];
  senseIds: string[];
  relationIds: string[];
  hyperedgeIds: string[];
  recursionIds: string[];
  coverage: unknown[];
  validationIssueCodes: string[];
  repairCount: number;
}

export const workspaceRoleEnum = pgEnum("workspace_role", ["owner", "member"]);
export const connectionStatusEnum = pgEnum("connection_status", [
  "active",
  "reauthorization_required",
  "revoked",
  "deleting",
  "error",
]);
export const dropboxAccessTypeEnum = pgEnum("dropbox_access_type", ["app_folder", "full_dropbox"]);
export const rootStatusEnum = pgEnum("root_status", ["active", "paused", "deleted"]);
export const syncTriggerEnum = pgEnum("sync_trigger", ["manual", "poll", "webhook"]);
export const runStatusEnum = pgEnum("run_status", [
  "queued",
  "running",
  "awaiting_approval",
  "approved",
  "completed",
  "cancelled",
  "failed",
]);
export const documentStatusEnum = pgEnum("document_status", [
  "discovered",
  "processing",
  "searchable",
  "unsupported",
  "requires_ocr",
  "error",
  "tombstoned",
]);
export const ingestionStatusEnum = pgEnum("ingestion_status", [
  "pending",
  "downloading",
  "parsing",
  "regex_indexing",
  "uploading",
  "vector_processing",
  "searchable",
  "unsupported",
  "requires_ocr",
  "empty",
  "failed",
  "retired",
]);
export const vectorStatusEnum = pgEnum("vector_status", [
  "creating",
  "ready",
  "error",
  "deleting",
  "deleted",
]);
export const hostedFileStatusEnum = pgEnum("hosted_file_status", [
  "uploading",
  "processing",
  "ready",
  "failed",
  "retiring",
  "deleted",
]);
export const retrievalModeEnum = pgEnum("retrieval_mode", ["exact", "regex", "semantic"]);
export const messageRoleEnum = pgEnum("message_role", ["user", "assistant", "system"]);
export const synthesisRecipeEnum = pgEnum("synthesis_recipe", [
  "synthetic_architecture",
  "comprehensive_synthesis",
  "glossary",
  "cross_document_comparison",
  "chronology",
  "contradiction_variant_map",
  "custom_synthesis",
]);
export const artifactFormatEnum = pgEnum("artifact_format", ["markdown", "text"]);
export const artifactStatusEnum = pgEnum("artifact_status", [
  "pending",
  "writing",
  "written",
  "failed",
  "deleted",
]);
export const cloudAccountStatusEnum = pgEnum("cloud_account_status", [
  "pending_owner_approval",
  "active",
  "suspended",
  "deletion_pending",
  "deleted",
]);
export const cloudBridgeStatusEnum = pgEnum("cloud_bridge_status", [
  "disabled",
  "unpaired",
  "online",
  "offline",
  "paused",
  "degraded",
  "incompatible_protocol",
  "revoked",
]);
export const cloudPublicationStatusEnum = pgEnum("cloud_publication_status", [
  "draft",
  "active",
  "revoked",
]);
export const cloudLocalJobStatusEnum = pgEnum("cloud_local_job_status", [
  "received",
  "accepted_local",
  "queued_local",
  "running_local",
  "result_pending_delivery",
  "completed",
  "cancelled",
  "failed",
  "deleting",
  "deleted",
]);
export const cloudOutboxStatusEnum = pgEnum("cloud_outbox_status", [
  "pending",
  "delivering",
  "delivered",
  "retryable",
  "failed_terminal",
  "deleted",
]);
export const cloudAdminCommandStatusEnum = pgEnum("cloud_admin_command_status", [
  "pending",
  "sent",
  "acknowledged",
  "failed",
  "cancelled",
]);
export const aliasRelationshipEnum = pgEnum("alias_relationship", ["alias", "inflection"]);
export const consentStatusEnum = pgEnum("consent_status", ["accepted", "withdrawn"]);

export const users = pgTable(
  "users",
  {
    id: text("id")
      .default(sql`gen_random_uuid()::text`)
      .primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    disabledAt: timestamp("disabled_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("users_email_ci_uq").on(sql`lower(${table.email})`),
    check("users_email_nonempty_ck", sql`length(trim(${table.email})) > 3`),
  ],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("workspaces_slug_uq").on(table.slug),
    check("workspaces_slug_ck", sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]{1,62}$'`),
  ],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: workspaceRoleEnum("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("workspace_members_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("workspace_members_tenant_user_uq").on(table.tenantId, table.userId),
    index("workspace_members_user_idx").on(table.userId),
  ],
);

export const workspaceRuntimeProfiles = pgTable(
  "workspace_runtime_profiles",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    readingProtocolEnabled: boolean("reading_protocol_enabled").default(true).notNull(),
    readingProtocolId: text("reading_protocol_id").notNull(),
    readingProtocolVersion: text("reading_protocol_version").notNull(),
    readingProtocolSha256: text("reading_protocol_sha256").notNull(),
    corpusArtifactEnabled: boolean("corpus_artifact_enabled").default(true).notNull(),
    updatedByUserId: text("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "workspace_runtime_profiles_updater_fk",
      columns: [table.tenantId, table.updatedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "workspace_runtime_profiles_protocol_sha_ck",
      sql`${table.readingProtocolSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id")
      .default(sql`gen_random_uuid()::text`)
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sessions_token_uq").on(table.token),
    index("sessions_user_idx").on(table.userId),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id")
      .default(sql`gen_random_uuid()::text`)
      .primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("accounts_provider_account_uq").on(table.providerId, table.accountId),
    index("accounts_user_idx").on(table.userId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id")
      .default(sql`gen_random_uuid()::text`)
      .primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("verifications_identifier_value_uq").on(table.identifier, table.value),
    index("verifications_expiry_idx").on(table.expiresAt),
  ],
);

export const privacyConsents = pgTable(
  "privacy_consents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    noticeVersion: text("notice_version").notNull(),
    status: consentStatusEnum("status").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }).notNull(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("privacy_consents_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("privacy_consents_version_uq").on(
      table.tenantId,
      table.userId,
      table.noticeVersion,
    ),
    foreignKey({
      name: "privacy_consents_member_fk",
      columns: [table.tenantId, table.userId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }).onDelete("cascade"),
  ],
);

export const dropboxConnections = pgTable(
  "dropbox_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectedByUserId: text("connected_by_user_id").notNull(),
    dropboxAccountId: text("dropbox_account_id").notNull(),
    accountDisplayName: text("account_display_name"),
    accountEmail: text("account_email"),
    accessType: dropboxAccessTypeEnum("access_type").notNull(),
    encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
    tokenKeyVersion: text("token_key_version").notNull(),
    grantedScopes: text("granted_scopes").array().notNull(),
    status: connectionStatusEnum("status").default("active").notNull(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true, mode: "date" }),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true, mode: "date" }),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("dropbox_connections_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("dropbox_connections_account_uq").on(table.tenantId, table.dropboxAccountId),
    foreignKey({
      name: "dropbox_connections_member_fk",
      columns: [table.tenantId, table.connectedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check("dropbox_connections_ciphertext_ck", sql`length(${table.encryptedRefreshToken}) >= 32`),
  ],
);

export const dropboxOauthStates = pgTable(
  "dropbox_oauth_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    stateHash: text("state_hash").notNull(),
    encryptedPkceVerifier: text("encrypted_pkce_verifier").notNull(),
    tokenKeyVersion: text("token_key_version").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("dropbox_oauth_states_hash_uq").on(table.stateHash),
    uniqueIndex("dropbox_oauth_states_tenant_id_uq").on(table.tenantId, table.id),
    index("dropbox_oauth_states_expiry_idx").on(table.expiresAt),
    foreignKey({
      name: "dropbox_oauth_states_member_fk",
      columns: [table.tenantId, table.userId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }).onDelete("cascade"),
    check("dropbox_oauth_state_hash_ck", sql`${table.stateHash} ~ '^[a-f0-9]{64}$'`),
    check("dropbox_oauth_pkce_ciphertext_ck", sql`length(${table.encryptedPkceVerifier}) >= 32`),
  ],
);

export const corpusRoots = pgTable(
  "corpus_roots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    name: text("name").notNull(),
    dropboxFolderId: text("dropbox_folder_id"),
    displayPath: text("display_path").notNull(),
    normalizedPath: text("normalized_path").notNull(),
    recursive: boolean("recursive").default(true).notNull(),
    boundaryProfile: text("boundary_profile").default("folder").notNull(),
    includedDropboxFileIds: text("included_dropbox_file_ids")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    status: rootStatusEnum("status").default("active").notNull(),
    consentId: uuid("consent_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("corpus_roots_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("corpus_roots_path_uq").on(
      table.tenantId,
      table.connectionId,
      table.normalizedPath,
    ),
    foreignKey({
      name: "corpus_roots_connection_fk",
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [dropboxConnections.tenantId, dropboxConnections.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "corpus_roots_consent_fk",
      columns: [table.tenantId, table.consentId],
      foreignColumns: [privacyConsents.tenantId, privacyConsents.id],
    }),
    check("corpus_roots_path_ck", sql`${table.normalizedPath} LIKE '/%'`),
    check(
      "corpus_roots_boundary_profile_ck",
      sql`${table.boundaryProfile} IN ('folder', 'audited_corpus17_v1', 'audited_corpus18_v1')`,
    ),
  ],
);

export const outputRoots = pgTable(
  "output_roots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    name: text("name").notNull(),
    dropboxFolderId: text("dropbox_folder_id"),
    displayPath: text("display_path").notNull(),
    normalizedPath: text("normalized_path").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    status: rootStatusEnum("status").default("active").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("output_roots_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("output_roots_path_uq").on(
      table.tenantId,
      table.connectionId,
      table.normalizedPath,
    ),
    uniqueIndex("output_roots_default_uq")
      .on(table.tenantId)
      .where(sql`${table.isDefault} AND ${table.deletedAt} IS NULL`),
    foreignKey({
      name: "output_roots_connection_fk",
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [dropboxConnections.tenantId, dropboxConnections.id],
    }).onDelete("cascade"),
    check("output_roots_path_ck", sql`${table.normalizedPath} LIKE '/%'`),
  ],
);

export const syncCursors = pgTable(
  "sync_cursors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    cursor: text("cursor").notNull(),
    resetCount: integer("reset_count").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sync_cursors_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("sync_cursors_root_uq").on(table.tenantId, table.corpusRootId),
    foreignKey({
      name: "sync_cursors_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    check("sync_cursors_reset_count_ck", sql`${table.resetCount} >= 0`),
  ],
);

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    requestedByUserId: text("requested_by_user_id"),
    trigger: syncTriggerEnum("trigger").notNull(),
    status: runStatusEnum("status").default("queued").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    queueJobId: text("queue_job_id"),
    cursorBefore: text("cursor_before"),
    cursorAfter: text("cursor_after"),
    metrics: jsonb("metrics").$type<RunMetrics>().default({}).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("sync_runs_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("sync_runs_idempotency_uq").on(table.tenantId, table.idempotencyKey),
    index("sync_runs_root_status_idx").on(table.tenantId, table.corpusRootId, table.status),
    foreignKey({
      name: "sync_runs_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "sync_runs_requester_fk",
      columns: [table.tenantId, table.requestedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
  ],
);

export const cleanupRuns = pgTable(
  "cleanup_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    requestedByUserId: text("requested_by_user_id").notNull(),
    status: runStatusEnum("status").default("queued").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    queueJobId: text("queue_job_id"),
    metrics: jsonb("metrics").$type<RunMetrics>().default({}).notNull(),
    retryCount: integer("retry_count").default(0).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("cleanup_runs_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cleanup_runs_idempotency_uq").on(table.tenantId, table.idempotencyKey),
    index("cleanup_runs_status_idx").on(table.tenantId, table.status, table.requestedAt),
    foreignKey({
      name: "cleanup_runs_requester_fk",
      columns: [table.tenantId, table.requestedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check("cleanup_runs_retry_count_ck", sql`${table.retryCount} >= 0`),
  ],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    dropboxFileId: text("dropbox_file_id").notNull(),
    displayPath: text("display_path").notNull(),
    normalizedPath: text("normalized_path").notNull(),
    filename: text("filename").notNull(),
    extension: text("extension").notNull(),
    mimeType: text("mime_type"),
    status: documentStatusEnum("status").default("discovered").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    tombstonedAt: timestamp("tombstoned_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("documents_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("documents_root_id_uq").on(table.tenantId, table.corpusRootId, table.id),
    uniqueIndex("documents_file_id_uq").on(table.tenantId, table.corpusRootId, table.dropboxFileId),
    index("documents_path_idx").on(table.tenantId, table.corpusRootId, table.normalizedPath),
    index("documents_filename_idx").on(table.tenantId, table.filename),
    index("documents_filename_trgm_idx").using("gin", sql`lower(${table.filename}) gin_trgm_ops`),
    uniqueIndex("documents_active_path_uq")
      .on(table.tenantId, table.corpusRootId, table.normalizedPath)
      .where(sql`${table.tombstonedAt} IS NULL`),
    foreignKey({
      name: "documents_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    check("documents_path_ck", sql`${table.normalizedPath} LIKE '/%'`),
    check("documents_extension_ck", sql`${table.extension} LIKE '.%'`),
  ],
);

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    dropboxRevision: text("dropbox_revision").notNull(),
    dropboxContentHash: text("dropbox_content_hash"),
    sourceSha256: text("source_sha256"),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    serverModifiedAt: timestamp("server_modified_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    clientModifiedAt: timestamp("client_modified_at", { withTimezone: true, mode: "date" }),
    ingestionStatus: ingestionStatusEnum("ingestion_status").default("pending").notNull(),
    parserId: text("parser_id"),
    parserVersion: text("parser_version"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    retryCount: integer("retry_count").default(0).notNull(),
    indexedAt: timestamp("indexed_at", { withTimezone: true, mode: "date" }),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("document_versions_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("document_versions_document_id_uq").on(table.tenantId, table.documentId, table.id),
    uniqueIndex("document_versions_revision_uq").on(
      table.tenantId,
      table.documentId,
      table.dropboxRevision,
    ),
    index("document_versions_status_idx").on(table.tenantId, table.ingestionStatus),
    foreignKey({
      name: "document_versions_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }).onDelete("cascade"),
    check("document_versions_byte_size_ck", sql`${table.byteSize} >= 0`),
    check("document_versions_retry_count_ck", sql`${table.retryCount} >= 0`),
    check(
      "document_versions_source_sha_ck",
      sql`${table.sourceSha256} IS NULL OR ${table.sourceSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const activeDocumentVersions = pgTable(
  "active_document_versions",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    activatedAt: timestamp("activated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "active_document_versions_pk",
      columns: [table.tenantId, table.documentId],
    }),
    uniqueIndex("active_document_versions_version_uq").on(table.tenantId, table.documentVersionId),
    foreignKey({
      name: "active_document_versions_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [documents.tenantId, documents.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "active_document_versions_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete("cascade"),
  ],
);

export const normalizedDocuments = pgTable(
  "normalized_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    ingestionVersion: text("ingestion_version").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    storageLocator: text("storage_locator").notNull(),
    characterCount: integer("character_count").notNull(),
    lineCount: integer("line_count").notNull(),
    chunkCount: integer("chunk_count").notNull(),
    locatorMap: jsonb("locator_map")
      .$type<Record<string, NormalizedChunkLocator>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("normalized_documents_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("normalized_documents_revision_id_uq").on(
      table.tenantId,
      table.documentId,
      table.documentVersionId,
      table.id,
    ),
    uniqueIndex("normalized_documents_version_uq").on(
      table.tenantId,
      table.documentVersionId,
      table.ingestionVersion,
    ),
    foreignKey({
      name: "normalized_documents_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete("cascade"),
    check(
      "normalized_documents_sha_ck",
      sql`${table.normalizedSha256} ~ '^[a-f0-9]{64}$' AND ${table.sourceSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "normalized_documents_counts_ck",
      sql`${table.characterCount} >= 0 AND ${table.lineCount} >= 0 AND ${table.chunkCount} >= 0`,
    ),
  ],
);

export const corpus17BindingSets = pgTable(
  "corpus17_binding_sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    schemaVersion: text("schema_version").default("agng-corpus18-binding-v1").notNull(),
    bindingSha256: text("binding_sha256").notNull(),
    ontologyRuntimeSha256: text("ontology_runtime_sha256").notNull(),
    readingProtocolSha256: text("reading_protocol_sha256").notNull(),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("corpus17_binding_sets_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("corpus17_binding_sets_hash_uq").on(
      table.tenantId,
      table.corpusRootId,
      table.bindingSha256,
    ),
    uniqueIndex("corpus17_binding_sets_active_root_uq")
      .on(table.tenantId, table.corpusRootId)
      .where(sql`${table.active}`),
    foreignKey({
      name: "corpus17_binding_sets_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    check(
      "corpus17_binding_sets_sha_ck",
      sql`${table.bindingSha256} ~ '^[a-f0-9]{64}$' AND ${table.ontologyRuntimeSha256} ~ '^[a-f0-9]{64}$' AND ${table.readingProtocolSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const corpus17SourceBindings = pgTable(
  "corpus17_source_bindings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    bindingSetId: uuid("binding_set_id").notNull(),
    corpusRootId: uuid("corpus_root_id").notNull(),
    corpusId: text("corpus_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    dropboxFileId: text("dropbox_file_id").notNull(),
    dropboxRevision: text("dropbox_revision").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
    locatorMapSha256: text("locator_map_sha256").notNull(),
    contentEquivalenceGroupKey: text("content_equivalence_group_key"),
    independentEvidenceWeight: doublePrecision("independent_evidence_weight").default(1).notNull(),
    ordinal: integer("ordinal").notNull(),
  },
  (table) => [
    uniqueIndex("corpus17_source_bindings_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("corpus17_source_bindings_corpus_id_uq").on(
      table.tenantId,
      table.bindingSetId,
      table.corpusId,
    ),
    uniqueIndex("corpus17_source_bindings_version_uq").on(
      table.tenantId,
      table.bindingSetId,
      table.documentVersionId,
    ),
    uniqueIndex("corpus17_source_bindings_ordinal_uq").on(
      table.tenantId,
      table.bindingSetId,
      table.ordinal,
    ),
    foreignKey({
      name: "corpus17_source_bindings_set_fk",
      columns: [table.tenantId, table.bindingSetId],
      foreignColumns: [corpus17BindingSets.tenantId, corpus17BindingSets.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "corpus17_source_bindings_document_root_fk",
      columns: [table.tenantId, table.corpusRootId, table.documentId],
      foreignColumns: [documents.tenantId, documents.corpusRootId, documents.id],
    }),
    foreignKey({
      name: "corpus17_source_bindings_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }),
    foreignKey({
      name: "corpus17_source_bindings_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }),
    check("corpus17_source_bindings_id_ck", sql`${table.corpusId} ~ '^C(0[1-9]|1[0-8])$'`),
    check(
      "corpus17_source_bindings_sha_ck",
      sql`${table.sourceSha256} ~ '^[a-f0-9]{64}$' AND ${table.normalizedSha256} ~ '^[a-f0-9]{64}$' AND ${table.locatorMapSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "corpus17_source_bindings_weight_ck",
      sql`${table.independentEvidenceWeight} > 0 AND ${table.independentEvidenceWeight} <= 1 AND ${table.ordinal} >= 0 AND ${table.ordinal} < 18`,
    ),
  ],
);

export const regexDatabaseVersions = pgTable(
  "regex_database_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schemaVersion: text("schema_version").notNull(),
    databaseSha256: text("database_sha256").notNull(),
    termsSha256: text("terms_sha256").notNull(),
    guideSha256: text("guide_sha256").notNull(),
    canonicalSystemName: text("canonical_system_name").notNull(),
    canonicalAcronym: text("canonical_acronym").notNull(),
    sourceFileCount: integer("source_file_count").notNull(),
    curatedUniqueTermCount: integer("curated_unique_term_count").notNull(),
    aliasSurfaceFormCount: integer("alias_surface_form_count").notNull(),
    explicitlyDefinedTermCount: integer("explicitly_defined_term_count").notNull(),
    namedPhraseCount: integer("named_phrase_count").notNull(),
    highSpecificityTermCount: integer("high_specificity_term_count").notNull(),
    comprehensiveUniqueTermCount: integer("comprehensive_unique_term_count").notNull(),
    categoryCount: integer("category_count").notNull(),
    loadedAt: timestamp("loaded_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("regex_database_versions_sha_uq").on(table.databaseSha256),
    check(
      "regex_database_versions_sha_ck",
      sql`${table.databaseSha256} ~ '^[a-f0-9]{64}$' AND ${table.termsSha256} ~ '^[a-f0-9]{64}$' AND ${table.guideSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "regex_database_versions_name_ck",
      sql`${table.canonicalSystemName} = '• AntiGod_:_NotGod •' AND ${table.canonicalAcronym} = 'AG:NG'`,
    ),
  ],
);

export const regexCalibrationOverlays = pgTable(
  "regex_calibration_overlays",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id, { onDelete: "cascade" }),
    overlayKey: text("overlay_key").notNull(),
    schemaVersion: text("schema_version").notNull(),
    version: text("version").notNull(),
    overlaySha256: text("overlay_sha256").notNull(),
    origin: text("origin").default("calibration_addendum").notNull(),
    provenanceNote: text("provenance_note").notNull(),
    termCount: integer("term_count").notNull(),
    enabledByDefault: boolean("enabled_by_default").default(true).notNull(),
    loadedAt: timestamp("loaded_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("regex_calibration_overlays_database_id_uq").on(
      table.regexDatabaseVersionId,
      table.id,
    ),
    uniqueIndex("regex_calibration_overlays_identity_uq").on(
      table.regexDatabaseVersionId,
      table.overlayKey,
      table.version,
    ),
    uniqueIndex("regex_calibration_overlays_sha_uq").on(table.overlaySha256),
    uniqueIndex("regex_calibration_overlays_id_sha_uq").on(table.id, table.overlaySha256),
    check("regex_calibration_overlays_sha_ck", sql`${table.overlaySha256} ~ '^[a-f0-9]{64}$'`),
    check("regex_calibration_overlays_term_count_ck", sql`${table.termCount} > 0`),
    check("regex_calibration_overlays_origin_ck", sql`${table.origin} = 'calibration_addendum'`),
  ],
);

export const ontologyComponents = pgTable(
  "ontology_components",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id, { onDelete: "cascade" }),
    componentKey: text("component_key").notNull(),
    componentKind: text("component_kind").notNull(),
    schemaVersion: text("schema_version").notNull(),
    version: text("version").notNull(),
    artifactSha256: text("artifact_sha256").notNull(),
    artifactBytes: integer("artifact_bytes").notNull(),
    compositionOrder: integer("composition_order").notNull(),
    enabledByDefault: boolean("enabled_by_default").default(true).notNull(),
    dependencies: text("dependencies")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    recordCounts: jsonb("record_counts").$type<Record<string, unknown>>().default({}).notNull(),
    provenance: jsonb("provenance").$type<Record<string, unknown>>().default({}).notNull(),
    installedAt: timestamp("installed_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("ontology_components_identity_uq").on(
      table.regexDatabaseVersionId,
      table.componentKey,
      table.version,
    ),
    uniqueIndex("ontology_components_sha_uq").on(table.artifactSha256),
    uniqueIndex("ontology_components_order_uq").on(
      table.regexDatabaseVersionId,
      table.compositionOrder,
    ),
    uniqueIndex("ontology_components_id_sha_uq").on(table.id, table.artifactSha256),
    check(
      "ontology_components_kind_ck",
      sql`${table.componentKind} IN ('seed_terminology', 'critical_correction')`,
    ),
    check("ontology_components_sha_ck", sql`${table.artifactSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "ontology_components_size_ck",
      sql`${table.artifactBytes} > 0 AND ${table.compositionOrder} > 0`,
    ),
  ],
);

export const ontologyConcepts = pgTable(
  "ontology_concepts",
  {
    stableConceptId: text("stable_concept_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    canonicalTerm: text("canonical_term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    origin: text("origin").notNull(),
    foreignStableRef: text("foreign_stable_ref"),
    canonicality: text("canonicality").notNull(),
    promotionDisposition: text("promotion_disposition").notNull(),
    conceptRoles: text("concept_roles")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    categories: text("categories")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    domainFacets: text("domain_facets")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    speciesFacets: jsonb("species_facets").$type<unknown[]>().default([]).notNull(),
    matchPolicy: jsonb("match_policy").$type<Record<string, unknown>>().notNull(),
    historicalStage: text("historical_stage"),
    reviewState: text("review_state").default("source_audited").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ontology_concepts_component_term_uq").on(table.componentId, table.stableConceptId),
    index("ontology_concepts_normalized_idx").on(table.normalizedTerm),
    check(
      "ontology_concepts_origin_ck",
      sql`${table.origin} IN ('seed_terminology', 'critical_correction')`,
    ),
    check(
      "ontology_concepts_review_ck",
      sql`${table.reviewState} IN ('source_audited', 'evidence_only', 'human_confirmed')`,
    ),
  ],
);

export const ontologySenses = pgTable(
  "ontology_senses",
  {
    stableSenseId: text("stable_sense_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    stableConceptId: text("stable_concept_id")
      .notNull()
      .references(() => ontologyConcepts.stableConceptId, { onDelete: "cascade" }),
    definition: text("definition").notNull(),
    sourceId: text("source_id"),
    sourceSha256: text("source_sha256"),
    locator: jsonb("locator").$type<Record<string, unknown>>().notNull(),
    sourcePostures: text("source_postures")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    grammaticalPolarity: text("grammatical_polarity").default("indeterminate").notNull(),
    referentStatus: text("referent_status").default("indeterminate").notNull(),
    authorityRank: text("authority_rank").default("indeterminate").notNull(),
    scale: text("scale").default("phenomenological").notNull(),
    voiceProvenance: text("voice_provenance").default("editorial_glossary_or_synthesis").notNull(),
    metaphorPassport: jsonb("metaphor_passport").$type<Record<string, unknown>>(),
    historicalStage: text("historical_stage"),
    reviewState: text("review_state").default("source_audited").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ontology_senses_component_key_uq").on(table.componentId, table.stableSenseId),
    index("ontology_senses_concept_idx").on(table.stableConceptId, table.historicalStage),
    check(
      "ontology_senses_sha_ck",
      sql`${table.sourceSha256} IS NULL OR ${table.sourceSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const ontologySurfaces = pgTable(
  "ontology_surfaces",
  {
    stableSurfaceId: text("stable_surface_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    stableConceptId: text("stable_concept_id")
      .notNull()
      .references(() => ontologyConcepts.stableConceptId, { onDelete: "cascade" }),
    surfaceForm: text("surface_form").notNull(),
    normalizedSurface: text("normalized_surface").notNull(),
    relationship: text("relationship").notNull(),
    matchPolicy: jsonb("match_policy").$type<Record<string, unknown>>().notNull(),
    ranking: text("ranking").notNull(),
    sourceAttested: boolean("source_attested").default(true).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex("ontology_surfaces_component_surface_uq").on(
      table.componentId,
      table.stableConceptId,
      table.surfaceForm,
    ),
    index("ontology_surfaces_normalized_idx").on(table.normalizedSurface),
    check(
      "ontology_surfaces_relationship_ck",
      sql`${table.relationship} IN ('canonical', 'alias', 'inflection', 'source_attested')`,
    ),
    check(
      "ontology_surfaces_ranking_ck",
      sql`${table.ranking} IN ('low', 'low_without_anchor', 'normal', 'source_local')`,
    ),
  ],
);

export const ontologyRelations = pgTable(
  "ontology_relations",
  {
    stableRelationId: text("stable_relation_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    sourceRef: text("source_ref").notNull(),
    predicate: text("predicate").notNull(),
    targetRef: text("target_ref").notNull(),
    negative: boolean("negative").default(false).notNull(),
    runtimeExpandable: boolean("runtime_expandable").default(false).notNull(),
    guardrail: text("guardrail"),
    locators: jsonb("locators").$type<unknown[]>().default([]).notNull(),
    authorityRank: text("authority_rank").default("source_local_provisional").notNull(),
    reviewState: text("review_state").default("source_audited").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex("ontology_relations_component_key_uq").on(
      table.componentId,
      table.stableRelationId,
    ),
    index("ontology_relations_source_idx").on(table.sourceRef, table.predicate),
    index("ontology_relations_target_idx").on(table.targetRef, table.predicate),
  ],
);

export const ontologyHyperedges = pgTable(
  "ontology_hyperedges",
  {
    stableHyperedgeId: text("stable_hyperedge_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    predicate: text("predicate").notNull(),
    endpointRefs: jsonb("endpoint_refs").$type<unknown[]>().notNull(),
    rawClause: text("raw_clause"),
    locators: jsonb("locators").$type<unknown[]>().default([]).notNull(),
    runtimeExpandable: boolean("runtime_expandable").default(false).notNull(),
    guardrail: text("guardrail"),
    metaphorPassport: jsonb("metaphor_passport").$type<Record<string, unknown>>(),
    reviewState: text("review_state").default("source_audited").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex("ontology_hyperedges_component_key_uq").on(
      table.componentId,
      table.stableHyperedgeId,
    ),
  ],
);

export const ontologyRelationEvidence = pgTable(
  "ontology_relation_evidence",
  {
    stableEvidenceId: text("stable_evidence_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    sourceRef: text("source_ref"),
    predicate: text("predicate").notNull(),
    targetRef: text("target_ref"),
    rawChain: jsonb("raw_chain").$type<unknown>().notNull(),
    locators: jsonb("locators").$type<unknown[]>().default([]).notNull(),
    evidenceOnly: boolean("evidence_only").default(true).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex("ontology_relation_evidence_component_key_uq").on(
      table.componentId,
      table.stableEvidenceId,
    ),
    index("ontology_relation_evidence_source_idx").on(table.sourceRef, table.predicate),
    check("ontology_relation_evidence_only_ck", sql`${table.evidenceOnly} = true`),
  ],
);

export const ontologyRecursionArchitectures = pgTable(
  "ontology_recursion_architectures",
  {
    stableRecursionId: text("stable_recursion_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    architectureKey: text("architecture_key").notNull(),
    sequence: jsonb("sequence").$type<unknown[]>().notNull(),
    locators: jsonb("locators").$type<unknown[]>().default([]).notNull(),
    guardrail: text("guardrail"),
    reviewState: text("review_state").default("source_audited").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex("ontology_recursion_component_key_uq").on(table.componentId, table.architectureKey),
  ],
);

export const ontologyCorrectionRecords = pgTable(
  "ontology_correction_records",
  {
    stableRecordId: text("stable_record_id").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    ordinal: integer("ordinal").notNull(),
    disposition: text("disposition").notNull(),
    payload: jsonb("payload").$type<unknown>().notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    reviewState: text("review_state").default("source_audited").notNull(),
  },
  (table) => [
    uniqueIndex("ontology_correction_records_ordinal_uq").on(
      table.componentId,
      table.section,
      table.ordinal,
    ),
    check(
      "ontology_correction_records_sha_ck",
      sql`${table.payloadSha256} ~ '^[a-f0-9]{64}$' AND ${table.ordinal} >= 0`,
    ),
  ],
);

export const ontologyContentEquivalenceGroups = pgTable(
  "ontology_content_equivalence_groups",
  {
    groupKey: text("group_key").primaryKey(),
    componentId: uuid("component_id")
      .notNull()
      .references(() => ontologyComponents.id, { onDelete: "cascade" }),
    sourceIds: text("source_ids").array().notNull(),
    sourceSha256: text("source_sha256").notNull(),
    evidenceWeightDivisor: integer("evidence_weight_divisor").default(1).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    check("ontology_content_equivalence_sha_ck", sql`${table.sourceSha256} ~ '^[a-f0-9]{64}$'`),
    check("ontology_content_equivalence_weight_ck", sql`${table.evidenceWeightDivisor} > 0`),
  ],
);

export const regexCategories = pgTable(
  "regex_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    displayName: text("display_name").notNull(),
    ordinal: integer("ordinal").notNull(),
    expression: text("expression").notNull(),
  },
  (table) => [
    uniqueIndex("regex_categories_database_id_uq").on(table.regexDatabaseVersionId, table.id),
    uniqueIndex("regex_categories_key_uq").on(table.regexDatabaseVersionId, table.key),
    uniqueIndex("regex_categories_ordinal_uq").on(table.regexDatabaseVersionId, table.ordinal),
    check("regex_categories_ordinal_ck", sql`${table.ordinal} >= 0`),
  ],
);

export const regexTerms = pgTable(
  "regex_terms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id"),
    canonicalTerm: text("canonical_term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    specificity: integer("specificity").notNull(),
    highAmbiguity: boolean("high_ambiguity").default(false).notNull(),
    explicitlyDefined: boolean("explicitly_defined").default(false).notNull(),
    highSpecificity: boolean("high_specificity").default(false).notNull(),
    scopes: text("scopes").array().notNull(),
    origin: text("origin").default("corpus_database").notNull(),
    calibrationOverlayId: uuid("calibration_overlay_id"),
    calibrationRationale: text("calibration_rationale"),
    ontologyComponentId: uuid("ontology_component_id").references(() => ontologyComponents.id, {
      onDelete: "restrict",
    }),
    stableConceptId: text("stable_concept_id"),
    matchPolicy: jsonb("match_policy").$type<Record<string, unknown>>(),
    conceptProvenance: jsonb("concept_provenance").$type<unknown[]>().default([]).notNull(),
  },
  (table) => [
    uniqueIndex("regex_terms_database_id_uq").on(table.regexDatabaseVersionId, table.id),
    uniqueIndex("regex_terms_canonical_uq").on(table.regexDatabaseVersionId, table.canonicalTerm),
    index("regex_terms_normalized_idx").on(table.regexDatabaseVersionId, table.normalizedTerm),
    foreignKey({
      name: "regex_terms_category_fk",
      columns: [table.regexDatabaseVersionId, table.categoryId],
      foreignColumns: [regexCategories.regexDatabaseVersionId, regexCategories.id],
    }),
    foreignKey({
      name: "regex_terms_overlay_fk",
      columns: [table.regexDatabaseVersionId, table.calibrationOverlayId],
      foreignColumns: [
        regexCalibrationOverlays.regexDatabaseVersionId,
        regexCalibrationOverlays.id,
      ],
    }).onDelete("restrict"),
    check("regex_terms_specificity_ck", sql`${table.specificity} >= 0`),
    check(
      "regex_terms_origin_ck",
      sql`${table.origin} IN ('corpus_database', 'calibration_addendum', 'seed_terminology', 'critical_correction')`,
    ),
    check(
      "regex_terms_component_identity_ck",
      sql`(${table.origin} = 'calibration_addendum' AND ${table.calibrationOverlayId} IS NOT NULL) OR (${table.origin} IN ('seed_terminology', 'critical_correction') AND ${table.ontologyComponentId} IS NOT NULL AND ${table.stableConceptId} IS NOT NULL) OR (${table.origin} = 'corpus_database')`,
    ),
  ],
);

export const regexAliases = pgTable(
  "regex_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id, { onDelete: "cascade" }),
    regexTermId: uuid("regex_term_id").notNull(),
    surfaceForm: text("surface_form").notNull(),
    normalizedSurfaceForm: text("normalized_surface_form").notNull(),
    relationship: aliasRelationshipEnum("relationship").notNull(),
  },
  (table) => [
    uniqueIndex("regex_aliases_surface_uq").on(
      table.regexDatabaseVersionId,
      table.normalizedSurfaceForm,
      table.regexTermId,
    ),
    index("regex_aliases_term_idx").on(table.regexTermId),
    foreignKey({
      name: "regex_aliases_term_fk",
      columns: [table.regexDatabaseVersionId, table.regexTermId],
      foreignColumns: [regexTerms.regexDatabaseVersionId, regexTerms.id],
    }).onDelete("cascade"),
  ],
);

export const regexTermHits = pgTable(
  "regex_term_hits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    regexDatabaseVersionId: uuid("regex_database_version_id")
      .notNull()
      .references(() => regexDatabaseVersions.id),
    regexTermId: uuid("regex_term_id").notNull(),
    scope: text("scope").notNull(),
    matchedSurfaceForm: text("matched_surface_form").notNull(),
    relationship: text("relationship").notNull(),
    characterStart: integer("character_start").notNull(),
    characterEnd: integer("character_end").notNull(),
    contextCharacterStart: integer("context_character_start"),
    contextCharacterEnd: integer("context_character_end"),
    locator: jsonb("locator").$type<SourceLocator>().notNull(),
    boundedContext: text("bounded_context").notNull(),
    anchored: boolean("anchored").default(false).notNull(),
    rankingBoost: doublePrecision("ranking_boost").default(0).notNull(),
    origin: text("origin").default("corpus_database").notNull(),
    calibrationOverlayId: uuid("calibration_overlay_id").references(
      () => regexCalibrationOverlays.id,
      { onDelete: "restrict" },
    ),
    ontologyComponentId: uuid("ontology_component_id").references(() => ontologyComponents.id, {
      onDelete: "restrict",
    }),
    stableConceptId: text("stable_concept_id"),
    matchRanking: text("match_ranking"),
    conceptProvenance: jsonb("concept_provenance").$type<unknown[]>().default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("regex_term_hits_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("regex_term_hits_occurrence_uq").on(
      table.tenantId,
      table.normalizedDocumentId,
      table.regexTermId,
      table.scope,
      table.characterStart,
      table.characterEnd,
    ),
    index("regex_term_hits_lookup_idx").on(
      table.tenantId,
      table.documentVersionId,
      table.regexTermId,
    ),
    foreignKey({
      name: "regex_term_hits_document_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "regex_term_hits_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "regex_term_hits_term_fk",
      columns: [table.regexDatabaseVersionId, table.regexTermId],
      foreignColumns: [regexTerms.regexDatabaseVersionId, regexTerms.id],
    }),
    check(
      "regex_term_hits_offsets_ck",
      sql`${table.characterStart} >= 0 AND ${table.characterEnd} > ${table.characterStart} AND ((${table.contextCharacterStart} IS NULL AND ${table.contextCharacterEnd} IS NULL) OR (${table.contextCharacterStart} >= 0 AND ${table.contextCharacterEnd} > ${table.contextCharacterStart} AND ${table.characterStart} >= ${table.contextCharacterStart} AND ${table.characterEnd} <= ${table.contextCharacterEnd}))`,
    ),
    check(
      "regex_term_hits_relationship_ck",
      sql`${table.relationship} IN ('canonical', 'alias', 'inflection')`,
    ),
    check(
      "regex_term_hits_origin_ck",
      sql`${table.origin} IN ('corpus_database', 'calibration_addendum', 'seed_terminology', 'critical_correction')`,
    ),
    check(
      "regex_term_hits_component_identity_ck",
      sql`(${table.origin} = 'calibration_addendum' AND ${table.calibrationOverlayId} IS NOT NULL) OR (${table.origin} IN ('seed_terminology', 'critical_correction') AND ${table.ontologyComponentId} IS NOT NULL AND ${table.stableConceptId} IS NOT NULL) OR (${table.origin} = 'corpus_database')`,
    ),
    check(
      "regex_term_hits_ranking_ck",
      sql`${table.matchRanking} IS NULL OR ${table.matchRanking} IN ('low', 'low_without_anchor', 'normal', 'source_local')`,
    ),
  ],
);

export const documentRegexOverlayIndexes = pgTable(
  "document_regex_overlay_indexes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    calibrationOverlayId: uuid("calibration_overlay_id").notNull(),
    overlaySha256: text("overlay_sha256").notNull(),
    status: text("status").default("completed").notNull(),
    hitCount: integer("hit_count").default(0).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    indexedAt: timestamp("indexed_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    ontologyRuntimeSha256: text("ontology_runtime_sha256"),
  },
  (table) => [
    uniqueIndex("document_regex_overlay_indexes_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("document_regex_overlay_indexes_revision_uq").on(
      table.tenantId,
      table.normalizedDocumentId,
      table.calibrationOverlayId,
    ),
    index("document_regex_overlay_indexes_pending_idx").on(
      table.tenantId,
      table.status,
      table.calibrationOverlayId,
    ),
    foreignKey({
      name: "document_regex_overlay_indexes_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_regex_overlay_indexes_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_regex_overlay_indexes_overlay_fk",
      columns: [table.calibrationOverlayId, table.overlaySha256],
      foreignColumns: [regexCalibrationOverlays.id, regexCalibrationOverlays.overlaySha256],
    }).onDelete("restrict"),
    check("document_regex_overlay_indexes_sha_ck", sql`${table.overlaySha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "document_regex_overlay_indexes_status_ck",
      sql`${table.status} IN ('completed', 'failed')`,
    ),
    check("document_regex_overlay_indexes_hit_count_ck", sql`${table.hitCount} >= 0`),
    check(
      "document_regex_overlay_indexes_runtime_sha_ck",
      sql`${table.ontologyRuntimeSha256} IS NULL OR ${table.ontologyRuntimeSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const openaiVectorStores = pgTable(
  "openai_vector_stores",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    openaiVectorStoreId: text("openai_vector_store_id").notNull(),
    lifecycleKey: text("lifecycle_key").notNull(),
    status: vectorStatusEnum("status").default("creating").notNull(),
    expiresAfterDays: integer("expires_after_days"),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    readyAt: timestamp("ready_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("openai_vector_stores_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("openai_vector_stores_root_id_uq").on(table.tenantId, table.corpusRootId, table.id),
    uniqueIndex("openai_vector_stores_remote_uq").on(table.openaiVectorStoreId),
    uniqueIndex("openai_vector_stores_lifecycle_uq").on(
      table.tenantId,
      table.corpusRootId,
      table.lifecycleKey,
    ),
    index("openai_vector_stores_root_status_idx").on(
      table.tenantId,
      table.corpusRootId,
      table.status,
    ),
    foreignKey({
      name: "openai_vector_stores_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    check(
      "openai_vector_stores_expiry_ck",
      sql`${table.expiresAfterDays} IS NULL OR ${table.expiresAfterDays} > 0`,
    ),
  ],
);

export const openaiFileMappings = pgTable(
  "openai_file_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    vectorStoreId: uuid("vector_store_id").notNull(),
    openaiFileId: text("openai_file_id").notNull(),
    openaiVectorStoreFileId: text("openai_vector_store_file_id"),
    attributes: jsonb("attributes").$type<Record<string, string | number | boolean>>().notNull(),
    status: hostedFileStatusEnum("status").default("uploading").notNull(),
    ingestionVersion: text("ingestion_version").notNull(),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    readyAt: timestamp("ready_at", { withTimezone: true, mode: "date" }),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("openai_file_mappings_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("openai_file_mappings_remote_uq").on(table.vectorStoreId, table.openaiFileId),
    uniqueIndex("openai_file_mappings_version_uq").on(
      table.tenantId,
      table.vectorStoreId,
      table.documentVersionId,
      table.ingestionVersion,
    ),
    index("openai_file_mappings_status_idx").on(table.tenantId, table.status),
    foreignKey({
      name: "openai_file_mappings_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "openai_file_mappings_document_root_fk",
      columns: [table.tenantId, table.corpusRootId, table.documentId],
      foreignColumns: [documents.tenantId, documents.corpusRootId, documents.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "openai_file_mappings_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "openai_file_mappings_store_fk",
      columns: [table.tenantId, table.corpusRootId, table.vectorStoreId],
      foreignColumns: [
        openaiVectorStores.tenantId,
        openaiVectorStores.corpusRootId,
        openaiVectorStores.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const retrievalRuns = pgTable(
  "retrieval_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    requestedByUserId: text("requested_by_user_id").notNull(),
    queryText: text("query_text").notNull(),
    queryHash: text("query_hash").notNull(),
    sourceSetHash: text("source_set_hash").notNull(),
    regexDatabaseSha256: text("regex_database_sha256").notNull(),
    calibrationOverlaySha256: text("calibration_overlay_sha256"),
    calibrationOverlayVersion: text("calibration_overlay_version"),
    ontologyRuntimeSha256: text("ontology_runtime_sha256"),
    ontologyComponents: jsonb("ontology_components").$type<unknown[]>().default([]).notNull(),
    readingProtocolId: text("reading_protocol_id"),
    readingProtocolVersion: text("reading_protocol_version"),
    readingProtocolSha256: text("reading_protocol_sha256"),
    corpus17BindingSha256: text("corpus17_binding_sha256"),
    readingPlanSha256: text("reading_plan_sha256"),
    evidencePacketSha256: text("evidence_packet_sha256"),
    evidenceContentFingerprint: text("evidence_content_fingerprint"),
    contextAnnotationVersion: text("context_annotation_version")
      .default("corpus17-context.v2")
      .notNull(),
    contextAnnotationMethod: text("context_annotation_method")
      .default("deterministic_rules")
      .notNull(),
    sourcePostureFilters: text("source_posture_filters").array().default([]).notNull(),
    polarityFilters: text("polarity_filters").array().default([]).notNull(),
    queryExpansionProfile: text("query_expansion_profile").default("field-modulation-v1").notNull(),
    regexScopes: text("regex_scopes").array().notNull(),
    regexCategories: text("regex_categories").array().notNull(),
    retrievalModes: text("retrieval_modes").array().notNull(),
    retrievalConfig: jsonb("retrieval_config").$type<Record<string, unknown>>().notNull(),
    configHash: text("config_hash").notNull(),
    model: text("model").notNull(),
    toolConfigurationHash: text("tool_configuration_hash").notNull(),
    cacheKey: text("cache_key").notNull(),
    status: runStatusEnum("status").default("running").notNull(),
    resultCount: integer("result_count").default(0).notNull(),
    metrics: jsonb("metrics").$type<RunMetrics>().default({}).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("retrieval_runs_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("retrieval_runs_root_id_uq").on(table.tenantId, table.id, table.corpusRootId),
    uniqueIndex("retrieval_runs_cache_key_uq").on(table.tenantId, table.cacheKey),
    index("retrieval_runs_root_created_idx").on(
      table.tenantId,
      table.corpusRootId,
      table.createdAt,
    ),
    foreignKey({
      name: "retrieval_runs_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "retrieval_runs_requester_fk",
      columns: [table.tenantId, table.requestedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "retrieval_runs_hashes_ck",
      sql`${table.queryHash} ~ '^[a-f0-9]{64}$' AND ${table.sourceSetHash} ~ '^[a-f0-9]{64}$' AND ${table.regexDatabaseSha256} ~ '^[a-f0-9]{64}$' AND ((${table.calibrationOverlaySha256} IS NULL AND ${table.calibrationOverlayVersion} IS NULL) OR (${table.calibrationOverlaySha256} ~ '^[a-f0-9]{64}$' AND length(trim(${table.calibrationOverlayVersion})) > 0)) AND ${table.configHash} ~ '^[a-f0-9]{64}$' AND ${table.toolConfigurationHash} ~ '^[a-f0-9]{64}$' AND ${table.cacheKey} ~ '^[a-f0-9]{64}$'`,
    ),
    check("retrieval_runs_result_count_ck", sql`${table.resultCount} >= 0`),
    check(
      "retrieval_runs_runtime_sha_ck",
      sql`${table.ontologyRuntimeSha256} IS NULL OR ${table.ontologyRuntimeSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "retrieval_runs_phase7_sha_ck",
      sql`(${table.readingProtocolSha256} IS NULL OR ${table.readingProtocolSha256} ~ '^[a-f0-9]{64}$') AND (${table.corpus17BindingSha256} IS NULL OR ${table.corpus17BindingSha256} ~ '^[a-f0-9]{64}$') AND (${table.readingPlanSha256} IS NULL OR ${table.readingPlanSha256} ~ '^[a-f0-9]{64}$') AND (${table.evidencePacketSha256} IS NULL OR ${table.evidencePacketSha256} ~ '^[a-f0-9]{64}$') AND (${table.evidenceContentFingerprint} IS NULL OR ${table.evidenceContentFingerprint} ~ '^[a-f0-9]{64}$')`,
    ),
  ],
);

export const retrievalRunSources = pgTable(
  "retrieval_run_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    retrievalRunId: uuid("retrieval_run_id").notNull(),
    corpusRootId: uuid("corpus_root_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    dropboxFileId: text("dropbox_file_id").notNull(),
    dropboxRevision: text("dropbox_revision").notNull(),
    displayPath: text("display_path").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
    contentEquivalenceGroupKey: text("content_equivalence_group_key"),
    independentEvidenceWeight: doublePrecision("independent_evidence_weight").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("retrieval_run_sources_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("retrieval_run_sources_version_uq").on(
      table.tenantId,
      table.retrievalRunId,
      table.documentVersionId,
    ),
    uniqueIndex("retrieval_run_sources_ordinal_uq").on(
      table.tenantId,
      table.retrievalRunId,
      table.ordinal,
    ),
    foreignKey({
      name: "retrieval_run_sources_run_fk",
      columns: [table.tenantId, table.retrievalRunId],
      foreignColumns: [retrievalRuns.tenantId, retrievalRuns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "retrieval_run_sources_document_root_fk",
      columns: [table.tenantId, table.corpusRootId, table.documentId],
      foreignColumns: [documents.tenantId, documents.corpusRootId, documents.id],
    }),
    foreignKey({
      name: "retrieval_run_sources_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }),
    check("retrieval_run_sources_ordinal_ck", sql`${table.ordinal} >= 0`),
    check(
      "retrieval_run_sources_sha_ck",
      sql`${table.sourceSha256} ~ '^[a-f0-9]{64}$' AND ${table.normalizedSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "retrieval_run_sources_evidence_weight_ck",
      sql`${table.independentEvidenceWeight} > 0 AND ${table.independentEvidenceWeight} <= 1`,
    ),
  ],
);

export const retrievedPassages = pgTable(
  "retrieved_passages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    retrievalRunId: uuid("retrieval_run_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    primaryMode: retrievalModeEnum("primary_mode").notNull(),
    fusedRank: integer("fused_rank").notNull(),
    fusedScore: doublePrecision("fused_score"),
    signals: jsonb("signals").$type<RetrievalSignalRecord[]>().notNull(),
    regexContributions: jsonb("regex_contributions")
      .$type<RegexContributionRecord[]>()
      .default([])
      .notNull(),
    transitionContributions: jsonb("transition_contributions")
      .$type<TransitionContributionRecord[]>()
      .default([])
      .notNull(),
    relationContributions: jsonb("relation_contributions")
      .$type<RelationContributionRecord[]>()
      .default([])
      .notNull(),
    excerpt: text("excerpt").notNull(),
    excerptSha256: text("excerpt_sha256").notNull(),
    locator: jsonb("locator").$type<SourceLocator>().notNull(),
    dropboxFileId: text("dropbox_file_id").notNull(),
    dropboxRevision: text("dropbox_revision").notNull(),
    displayPath: text("display_path").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
    openaiFileId: text("openai_file_id"),
    openaiVectorStoreId: text("openai_vector_store_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("retrieved_passages_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("retrieved_passages_run_id_uq").on(table.tenantId, table.retrievalRunId, table.id),
    uniqueIndex("retrieved_passages_annotation_source_uq").on(
      table.tenantId,
      table.retrievalRunId,
      table.id,
      table.documentId,
      table.documentVersionId,
      table.normalizedDocumentId,
    ),
    uniqueIndex("retrieved_passages_rank_uq").on(
      table.tenantId,
      table.retrievalRunId,
      table.fusedRank,
    ),
    uniqueIndex("retrieved_passages_dedupe_uq").on(
      table.tenantId,
      table.retrievalRunId,
      table.documentVersionId,
      table.excerptSha256,
    ),
    foreignKey({
      name: "retrieved_passages_run_fk",
      columns: [table.tenantId, table.retrievalRunId],
      foreignColumns: [retrievalRuns.tenantId, retrievalRuns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "retrieved_passages_authorized_source_fk",
      columns: [table.tenantId, table.retrievalRunId, table.documentVersionId],
      foreignColumns: [
        retrievalRunSources.tenantId,
        retrievalRunSources.retrievalRunId,
        retrievalRunSources.documentVersionId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "retrieved_passages_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }),
    foreignKey({
      name: "retrieved_passages_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }),
    check("retrieved_passages_rank_ck", sql`${table.fusedRank} > 0`),
    check(
      "retrieved_passages_sha_ck",
      sql`${table.excerptSha256} ~ '^[a-f0-9]{64}$' AND ${table.sourceSha256} ~ '^[a-f0-9]{64}$' AND ${table.normalizedSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const passageContextAnnotations = pgTable(
  "passage_context_annotations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    retrievalRunId: uuid("retrieval_run_id").notNull(),
    retrievedPassageId: uuid("retrieved_passage_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    normalizedDocumentId: uuid("normalized_document_id").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
    contextStart: integer("context_start").notNull(),
    contextEnd: integer("context_end").notNull(),
    evidenceStart: integer("evidence_start").notNull(),
    evidenceEnd: integer("evidence_end").notNull(),
    locator: jsonb("locator").$type<SourceLocator>().notNull(),
    sourcePostures: text("source_postures").array().$type<SourcePostureRecord[]>().notNull(),
    polarity: text("polarity").$type<PassagePolarityRecord>().notNull(),
    referentialUses: text("referential_uses").array().$type<ReferentialUseRecord[]>().notNull(),
    evidenceSpan: text("evidence_span").notNull(),
    evidenceSpanSha256: text("evidence_span_sha256").notNull(),
    supportingEvidence: jsonb("supporting_evidence")
      .$type<ContextualEvidenceRecord[]>()
      .default([])
      .notNull(),
    annotationMethod: text("annotation_method").notNull(),
    annotationVersion: text("annotation_version").notNull(),
    reasonCodes: text("reason_codes").array().notNull(),
    reviewState: text("review_state").default("rule-derived").notNull(),
    annotationPayload: jsonb("annotation_payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("passage_context_annotations_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("passage_context_annotations_version_uq").on(
      table.tenantId,
      table.retrievedPassageId,
      table.annotationVersion,
    ),
    index("passage_context_annotations_run_idx").on(
      table.tenantId,
      table.retrievalRunId,
      table.polarity,
    ),
    foreignKey({
      name: "passage_context_annotations_passage_fk",
      columns: [
        table.tenantId,
        table.retrievalRunId,
        table.retrievedPassageId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        retrievedPassages.tenantId,
        retrievedPassages.retrievalRunId,
        retrievedPassages.id,
        retrievedPassages.documentId,
        retrievedPassages.documentVersionId,
        retrievedPassages.normalizedDocumentId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "passage_context_annotations_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }),
    foreignKey({
      name: "passage_context_annotations_normalized_fk",
      columns: [
        table.tenantId,
        table.documentId,
        table.documentVersionId,
        table.normalizedDocumentId,
      ],
      foreignColumns: [
        normalizedDocuments.tenantId,
        normalizedDocuments.documentId,
        normalizedDocuments.documentVersionId,
        normalizedDocuments.id,
      ],
    }),
    check(
      "passage_context_annotations_offsets_ck",
      sql`${table.contextStart} >= 0 AND ${table.contextEnd} > ${table.contextStart} AND ${table.evidenceStart} >= ${table.contextStart} AND ${table.evidenceEnd} > ${table.evidenceStart} AND ${table.evidenceEnd} <= ${table.contextEnd}`,
    ),
    check(
      "passage_context_annotations_sha_ck",
      sql`${table.normalizedSha256} ~ '^[a-f0-9]{64}$' AND ${table.evidenceSpanSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "passage_context_annotations_polarity_ck",
      sql`${table.polarity} IN ('affirmative', 'negative', 'interrogative', 'conditional/subjunctive', 'quoted/attributed', 'conditional_or_subjunctive', 'quoted_or_attributed', 'mixed', 'indeterminate')`,
    ),
    check(
      "passage_context_annotations_method_ck",
      sql`${table.annotationMethod} IN ('deterministic_rules', 'structured_model', 'human_review')`,
    ),
    check(
      "passage_context_annotations_review_ck",
      sql`${table.reviewState} IN ('unreviewed', 'rule-derived', 'model-derived', 'human-confirmed')`,
    ),
  ],
);

export const chatThreads = pgTable(
  "chat_threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    title: text("title").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("chat_threads_tenant_id_uq").on(table.tenantId, table.id),
    index("chat_threads_root_updated_idx").on(table.tenantId, table.corpusRootId, table.updatedAt),
    foreignKey({
      name: "chat_threads_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "chat_threads_creator_fk",
      columns: [table.tenantId, table.createdByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").notNull(),
    retrievalRunId: uuid("retrieval_run_id"),
    role: messageRoleEnum("role").notNull(),
    content: text("content").notNull(),
    model: text("model"),
    openaiRequestId: text("openai_request_id"),
    usage: jsonb("usage").$type<UsageMetadata>(),
    durationMs: integer("duration_ms"),
    retryCount: integer("retry_count").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_messages_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("chat_messages_retrieval_id_uq").on(table.tenantId, table.id, table.retrievalRunId),
    index("chat_messages_thread_created_idx").on(table.tenantId, table.threadId, table.createdAt),
    foreignKey({
      name: "chat_messages_thread_fk",
      columns: [table.tenantId, table.threadId],
      foreignColumns: [chatThreads.tenantId, chatThreads.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "chat_messages_retrieval_fk",
      columns: [table.tenantId, table.retrievalRunId],
      foreignColumns: [retrievalRuns.tenantId, retrievalRuns.id],
    }),
    check(
      "chat_messages_duration_ck",
      sql`${table.durationMs} IS NULL OR ${table.durationMs} >= 0`,
    ),
    check("chat_messages_retry_ck", sql`${table.retryCount} >= 0`),
  ],
);

export const chatMessageCitations = pgTable(
  "chat_message_citations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    chatMessageId: uuid("chat_message_id").notNull(),
    retrievalRunId: uuid("retrieval_run_id").notNull(),
    retrievedPassageId: uuid("retrieved_passage_id").notNull(),
    marker: text("marker").notNull(),
    displayText: text("display_text").notNull(),
    ordinal: integer("ordinal").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_message_citations_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("chat_message_citations_marker_uq").on(
      table.tenantId,
      table.chatMessageId,
      table.marker,
    ),
    uniqueIndex("chat_message_citations_ordinal_uq").on(
      table.tenantId,
      table.chatMessageId,
      table.ordinal,
    ),
    foreignKey({
      name: "chat_message_citations_message_fk",
      columns: [table.tenantId, table.chatMessageId, table.retrievalRunId],
      foreignColumns: [chatMessages.tenantId, chatMessages.id, chatMessages.retrievalRunId],
    }).onDelete("cascade"),
    foreignKey({
      name: "chat_message_citations_passage_fk",
      columns: [table.tenantId, table.retrievalRunId, table.retrievedPassageId],
      foreignColumns: [
        retrievedPassages.tenantId,
        retrievedPassages.retrievalRunId,
        retrievedPassages.id,
      ],
    }),
    check("chat_message_citations_ordinal_ck", sql`${table.ordinal} >= 0`),
  ],
);

export const synthesisTemplates = pgTable(
  "synthesis_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    recipe: synthesisRecipeEnum("recipe").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    promptVersion: text("prompt_version").notNull(),
    templateConfiguration: jsonb("template_configuration")
      .$type<Record<string, unknown>>()
      .notNull(),
    isBuiltIn: boolean("is_built_in").default(false).notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("synthesis_templates_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("synthesis_templates_recipe_name_uq").on(table.tenantId, table.recipe, table.name),
    index("synthesis_templates_active_idx").on(table.tenantId, table.recipe),
    foreignKey({
      name: "synthesis_templates_creator_fk",
      columns: [table.tenantId, table.createdByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
  ],
);

export const synthesisRuns = pgTable(
  "synthesis_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    corpusRootId: uuid("corpus_root_id").notNull(),
    outputRootId: uuid("output_root_id").notNull(),
    templateId: uuid("template_id").notNull(),
    requestedByUserId: text("requested_by_user_id").notNull(),
    retrievalRunId: uuid("retrieval_run_id"),
    status: runStatusEnum("status").default("queued").notNull(),
    recipe: synthesisRecipeEnum("recipe").notNull(),
    artifactKind: text("artifact_kind"),
    artifactTitle: text("artifact_title"),
    coverageMode: text("coverage_mode").default("focused").notNull(),
    goal: text("goal"),
    requestedOutline: jsonb("requested_outline").$type<string[]>(),
    sourceSetHash: text("source_set_hash").notNull(),
    regexDatabaseSha256: text("regex_database_sha256").notNull(),
    calibrationOverlaySha256: text("calibration_overlay_sha256"),
    calibrationOverlayVersion: text("calibration_overlay_version"),
    ontologyRuntimeSha256: text("ontology_runtime_sha256"),
    ontologyComponents: jsonb("ontology_components").$type<unknown[]>().default([]).notNull(),
    readingProtocolId: text("reading_protocol_id"),
    readingProtocolVersion: text("reading_protocol_version"),
    readingProtocolSha256: text("reading_protocol_sha256"),
    corpus17BindingSha256: text("corpus17_binding_sha256"),
    readingPlanSha256: text("reading_plan_sha256"),
    evidencePacketSha256: text("evidence_packet_sha256"),
    evidenceContentFingerprint: text("evidence_content_fingerprint"),
    contextAnnotationVersion: text("context_annotation_version")
      .default("corpus17-context.v2")
      .notNull(),
    contextAnnotationMethod: text("context_annotation_method")
      .default("deterministic_rules")
      .notNull(),
    sourcePostureFilters: text("source_posture_filters").array().default([]).notNull(),
    polarityFilters: text("polarity_filters").array().default([]).notNull(),
    queryExpansionProfile: text("query_expansion_profile").default("field-modulation-v1").notNull(),
    regexScopes: text("regex_scopes").array().notNull(),
    regexCategories: text("regex_categories").array().notNull(),
    retrievalConfiguration: jsonb("retrieval_configuration")
      .$type<Record<string, unknown>>()
      .notNull(),
    model: text("model").notNull(),
    modelConfiguration: jsonb("model_configuration").$type<Record<string, unknown>>().notNull(),
    promptVersion: text("prompt_version").notNull(),
    applicationVersion: text("application_version").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    queueJobId: text("queue_job_id"),
    synthesisPlan: jsonb("synthesis_plan").$type<Record<string, unknown>>(),
    draftMarkdown: text("draft_markdown"),
    finalMarkdown: text("final_markdown"),
    citationValidation: jsonb("citation_validation").$type<CitationValidationRecord>(),
    methodTrace: jsonb("method_trace").$type<Phase7MethodTraceRecord>(),
    validationIssueCodes: text("validation_issue_codes").array().default([]).notNull(),
    openaiRequestId: text("openai_request_id"),
    usage: jsonb("usage").$type<UsageMetadata>(),
    metrics: jsonb("metrics").$type<RunMetrics>().default({}).notNull(),
    retryCount: integer("retry_count").default(0).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    previewedAt: timestamp("previewed_at", { withTimezone: true, mode: "date" }),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    approvedByUserId: text("approved_by_user_id"),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("synthesis_runs_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("synthesis_runs_output_id_uq").on(table.tenantId, table.id, table.outputRootId),
    uniqueIndex("synthesis_runs_root_id_uq").on(table.tenantId, table.id, table.corpusRootId),
    uniqueIndex("synthesis_runs_retrieval_id_uq").on(
      table.tenantId,
      table.id,
      table.retrievalRunId,
    ),
    uniqueIndex("synthesis_runs_idempotency_uq").on(table.tenantId, table.idempotencyKey),
    index("synthesis_runs_status_created_idx").on(table.tenantId, table.status, table.createdAt),
    foreignKey({
      name: "synthesis_runs_root_fk",
      columns: [table.tenantId, table.corpusRootId],
      foreignColumns: [corpusRoots.tenantId, corpusRoots.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "synthesis_runs_output_root_fk",
      columns: [table.tenantId, table.outputRootId],
      foreignColumns: [outputRoots.tenantId, outputRoots.id],
    }),
    foreignKey({
      name: "synthesis_runs_template_fk",
      columns: [table.tenantId, table.templateId],
      foreignColumns: [synthesisTemplates.tenantId, synthesisTemplates.id],
    }),
    foreignKey({
      name: "synthesis_runs_requester_fk",
      columns: [table.tenantId, table.requestedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    foreignKey({
      name: "synthesis_runs_approver_fk",
      columns: [table.tenantId, table.approvedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    foreignKey({
      name: "synthesis_runs_retrieval_fk",
      columns: [table.tenantId, table.retrievalRunId, table.corpusRootId],
      foreignColumns: [retrievalRuns.tenantId, retrievalRuns.id, retrievalRuns.corpusRootId],
    }),
    check(
      "synthesis_runs_hashes_ck",
      sql`${table.sourceSetHash} ~ '^[a-f0-9]{64}$' AND ${table.regexDatabaseSha256} ~ '^[a-f0-9]{64}$' AND ((${table.calibrationOverlaySha256} IS NULL AND ${table.calibrationOverlayVersion} IS NULL) OR (${table.calibrationOverlaySha256} ~ '^[a-f0-9]{64}$' AND length(trim(${table.calibrationOverlayVersion})) > 0))`,
    ),
    check("synthesis_runs_retry_ck", sql`${table.retryCount} >= 0`),
    check(
      "synthesis_runs_runtime_sha_ck",
      sql`${table.ontologyRuntimeSha256} IS NULL OR ${table.ontologyRuntimeSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "synthesis_runs_artifact_kind_ck",
      sql`${table.artifactKind} IS NULL OR ${table.artifactKind} IN ('monograph', 'dictionary_entry', 'summary', 'synthesis', 'mental_map', 'conceptual_framework_map', 'schema', 'flowchart')`,
    ),
    check(
      "synthesis_runs_coverage_mode_ck",
      sql`${table.coverageMode} IN ('focused', 'exhaustive')`,
    ),
    check(
      "synthesis_runs_phase7_sha_ck",
      sql`(${table.readingProtocolSha256} IS NULL OR ${table.readingProtocolSha256} ~ '^[a-f0-9]{64}$') AND (${table.corpus17BindingSha256} IS NULL OR ${table.corpus17BindingSha256} ~ '^[a-f0-9]{64}$') AND (${table.readingPlanSha256} IS NULL OR ${table.readingPlanSha256} ~ '^[a-f0-9]{64}$') AND (${table.evidencePacketSha256} IS NULL OR ${table.evidencePacketSha256} ~ '^[a-f0-9]{64}$') AND (${table.evidenceContentFingerprint} IS NULL OR ${table.evidenceContentFingerprint} ~ '^[a-f0-9]{64}$')`,
    ),
    check(
      "synthesis_runs_approval_ck",
      sql`(${table.approvedAt} IS NULL AND ${table.approvedByUserId} IS NULL) OR (${table.approvedAt} IS NOT NULL AND ${table.approvedByUserId} IS NOT NULL)`,
    ),
  ],
);

export const synthesisSources = pgTable(
  "synthesis_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    synthesisRunId: uuid("synthesis_run_id").notNull(),
    corpusRootId: uuid("corpus_root_id").notNull(),
    documentId: uuid("document_id").notNull(),
    documentVersionId: uuid("document_version_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    dropboxFileId: text("dropbox_file_id").notNull(),
    dropboxRevision: text("dropbox_revision").notNull(),
    displayPath: text("display_path").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    normalizedSha256: text("normalized_sha256").notNull(),
  },
  (table) => [
    uniqueIndex("synthesis_sources_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("synthesis_sources_version_uq").on(
      table.tenantId,
      table.synthesisRunId,
      table.documentVersionId,
    ),
    uniqueIndex("synthesis_sources_ordinal_uq").on(
      table.tenantId,
      table.synthesisRunId,
      table.ordinal,
    ),
    foreignKey({
      name: "synthesis_sources_run_fk",
      columns: [table.tenantId, table.synthesisRunId],
      foreignColumns: [synthesisRuns.tenantId, synthesisRuns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "synthesis_sources_document_root_fk",
      columns: [table.tenantId, table.corpusRootId, table.documentId],
      foreignColumns: [documents.tenantId, documents.corpusRootId, documents.id],
    }),
    foreignKey({
      name: "synthesis_sources_version_fk",
      columns: [table.tenantId, table.documentId, table.documentVersionId],
      foreignColumns: [documentVersions.tenantId, documentVersions.documentId, documentVersions.id],
    }),
    check("synthesis_sources_ordinal_ck", sql`${table.ordinal} >= 0`),
    check(
      "synthesis_sources_sha_ck",
      sql`${table.sourceSha256} ~ '^[a-f0-9]{64}$' AND ${table.normalizedSha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

export const synthesisCitations = pgTable(
  "synthesis_citations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    synthesisRunId: uuid("synthesis_run_id").notNull(),
    retrievalRunId: uuid("retrieval_run_id").notNull(),
    retrievedPassageId: uuid("retrieved_passage_id").notNull(),
    marker: text("marker").notNull(),
    displayText: text("display_text").notNull(),
    ordinal: integer("ordinal").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("synthesis_citations_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("synthesis_citations_marker_uq").on(
      table.tenantId,
      table.synthesisRunId,
      table.marker,
    ),
    uniqueIndex("synthesis_citations_ordinal_uq").on(
      table.tenantId,
      table.synthesisRunId,
      table.ordinal,
    ),
    foreignKey({
      name: "synthesis_citations_run_fk",
      columns: [table.tenantId, table.synthesisRunId, table.retrievalRunId],
      foreignColumns: [synthesisRuns.tenantId, synthesisRuns.id, synthesisRuns.retrievalRunId],
    }).onDelete("cascade"),
    foreignKey({
      name: "synthesis_citations_passage_fk",
      columns: [table.tenantId, table.retrievalRunId, table.retrievedPassageId],
      foreignColumns: [
        retrievedPassages.tenantId,
        retrievedPassages.retrievalRunId,
        retrievedPassages.id,
      ],
    }),
    check("synthesis_citations_ordinal_ck", sql`${table.ordinal} >= 0`),
  ],
);

export const outputArtifacts = pgTable(
  "output_artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    synthesisRunId: uuid("synthesis_run_id").notNull(),
    outputRootId: uuid("output_root_id").notNull(),
    format: artifactFormatEnum("format").notNull(),
    status: artifactStatusEnum("status").default("pending").notNull(),
    writeIdempotencyKey: text("write_idempotency_key").notNull(),
    outputPath: text("output_path").notNull(),
    outputDropboxFileId: text("output_dropbox_file_id"),
    outputDropboxRevision: text("output_dropbox_revision"),
    outputSha256: text("output_sha256").notNull(),
    manifestPath: text("manifest_path").notNull(),
    manifestDropboxFileId: text("manifest_dropbox_file_id"),
    manifestDropboxRevision: text("manifest_dropbox_revision"),
    manifestSha256: text("manifest_sha256").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    writtenAt: timestamp("written_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("output_artifacts_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("output_artifacts_write_key_uq").on(table.tenantId, table.writeIdempotencyKey),
    uniqueIndex("output_artifacts_run_format_uq").on(
      table.tenantId,
      table.synthesisRunId,
      table.format,
    ),
    foreignKey({
      name: "output_artifacts_run_fk",
      columns: [table.tenantId, table.synthesisRunId, table.outputRootId],
      foreignColumns: [synthesisRuns.tenantId, synthesisRuns.id, synthesisRuns.outputRootId],
    }),
    foreignKey({
      name: "output_artifacts_root_fk",
      columns: [table.tenantId, table.outputRootId],
      foreignColumns: [outputRoots.tenantId, outputRoots.id],
    }),
    check(
      "output_artifacts_paths_ck",
      sql`${table.outputPath} LIKE '/%' AND ${table.manifestPath} LIKE '/%' AND ${table.outputPath} <> ${table.manifestPath}`,
    ),
    check(
      "output_artifacts_sha_ck",
      sql`${table.outputSha256} ~ '^[a-f0-9]{64}$' AND ${table.manifestSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check("output_artifacts_byte_size_ck", sql`${table.byteSize} >= 0`),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    requestId: text("request_id"),
    details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("audit_events_tenant_id_uq").on(table.tenantId, table.id),
    index("audit_events_tenant_created_idx").on(table.tenantId, table.createdAt),
    index("audit_events_resource_idx").on(table.tenantId, table.resourceType, table.resourceId),
  ],
);

/** Local owner-side Phase 6B controls. These records never replace the cloud control database. */
export const cloudExtensionSettings = pgTable(
  "cloud_extension_settings",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    extensionEnabled: boolean("extension_enabled").default(false).notNull(),
    intakePaused: boolean("intake_paused").default(true).notNull(),
    maintenanceReadOnly: boolean("maintenance_read_only").default(true).notNull(),
    providerSpendPaused: boolean("provider_spend_paused").default(true).notNull(),
    bridgeEnabled: boolean("bridge_enabled").default(false).notNull(),
    bridgeStatus: cloudBridgeStatusEnum("bridge_status").default("disabled").notNull(),
    identityRegistrationMode: text("identity_registration_mode").default("invite_only").notNull(),
    stationStatus: text("station_status").default("offline").notNull(),
    protocolVersion: text("protocol_version").default("1.0.0").notNull(),
    netlifySiteUrl: text("netlify_site_url"),
    netlifyDeployId: text("netlify_deploy_id"),
    supabaseProjectRef: text("supabase_project_ref"),
    cloudMigrationTag: text("cloud_migration_tag"),
    netlifyCreditPercent: integer("netlify_credit_percent").default(0).notNull(),
    databaseWatermarkPercent: integer("database_watermark_percent").default(0).notNull(),
    storageWatermarkPercent: integer("storage_watermark_percent").default(0).notNull(),
    egressWatermarkPercent: integer("egress_watermark_percent").default(0).notNull(),
    lastSignedHeartbeatAt: timestamp("last_signed_heartbeat_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastSuccessfulClaimAt: timestamp("last_successful_claim_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastSuccessfulDeliveryAt: timestamp("last_successful_delivery_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastCommandReconciledAt: timestamp("last_command_reconciled_at", {
      withTimezone: true,
      mode: "date",
    }),
    controlSnapshot: jsonb("control_snapshot").$type<Record<string, unknown>>(),
    controlSnapshotSha256: text("control_snapshot_sha256"),
    // Opaque monotonic change-feed position. This is deliberately text rather than a JS number so
    // the full 19-digit protocol range survives restarts without precision loss.
    controlSnapshotCursor: text("control_snapshot_cursor"),
    controlSnapshotFetchedAt: timestamp("control_snapshot_fetched_at", {
      withTimezone: true,
      mode: "date",
    }),
    // Cloud control-plane version; deliberately separate from this local row's optimistic version.
    authoritativeControlRowVersion: integer("authoritative_control_row_version")
      .default(0)
      .notNull(),
    rowVersion: integer("row_version").default(0).notNull(),
    updatedByUserId: text("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "cloud_extension_settings_updater_fk",
      columns: [table.tenantId, table.updatedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "cloud_extension_settings_identity_mode_ck",
      sql`${table.identityRegistrationMode} IN ('invite_only', 'open')`,
    ),
    check(
      "cloud_extension_settings_station_status_ck",
      sql`${table.stationStatus} IN ('online', 'offline', 'paused', 'degraded', 'incompatible_protocol')`,
    ),
    check(
      "cloud_extension_settings_protocol_ck",
      sql`${table.protocolVersion} ~ '^[0-9]+\.[0-9]+\.[0-9]+$'`,
    ),
    check(
      "cloud_extension_settings_site_url_ck",
      sql`${table.netlifySiteUrl} IS NULL OR ${table.netlifySiteUrl} ~ '^https://[^/]+(?:/.*)?$'`,
    ),
    check(
      "cloud_extension_settings_watermarks_ck",
      sql`${table.netlifyCreditPercent} BETWEEN 0 AND 100
        AND ${table.databaseWatermarkPercent} BETWEEN 0 AND 100
        AND ${table.storageWatermarkPercent} BETWEEN 0 AND 100
        AND ${table.egressWatermarkPercent} BETWEEN 0 AND 100`,
    ),
    check(
      "cloud_extension_settings_fail_closed_ck",
      sql`${table.extensionEnabled} OR (${table.bridgeEnabled} = false AND ${table.intakePaused} = true)`,
    ),
    check(
      "cloud_extension_settings_row_version_ck",
      sql`${table.rowVersion} >= 0 AND ${table.authoritativeControlRowVersion} >= 0`,
    ),
    check(
      "cloud_extension_settings_snapshot_ck",
      sql`(${table.controlSnapshotSha256} IS NULL OR ${table.controlSnapshotSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.controlSnapshotCursor} IS NULL OR ${table.controlSnapshotCursor} ~ '^(0|[1-9][0-9]{0,18})$')
        AND (${table.controlSnapshot} IS NULL OR octet_length(${table.controlSnapshot}::text) <= 262144)`,
    ),
  ],
);

/** Public bridge identity only. The Ed25519 private key remains in macOS Keychain. */
export const cloudBridgeDevices = pgTable(
  "cloud_bridge_devices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id").notNull(),
    keyVersion: integer("key_version").notNull(),
    publicKeyFingerprint: text("public_key_fingerprint").notNull(),
    protocolVersion: text("protocol_version").notNull(),
    buildIdentity: text("build_identity").notNull(),
    status: cloudBridgeStatusEnum("status").default("unpaired").notNull(),
    pairedAt: timestamp("paired_at", { withTimezone: true, mode: "date" }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    unpairedAt: timestamp("unpaired_at", { withTimezone: true, mode: "date" }),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true, mode: "date" }),
    lastClaimAt: timestamp("last_claim_at", { withTimezone: true, mode: "date" }),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true, mode: "date" }),
    rowVersion: integer("row_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_bridge_devices_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_bridge_devices_device_uq").on(table.tenantId, table.deviceId),
    uniqueIndex("cloud_bridge_devices_key_uq").on(table.tenantId, table.deviceId, table.keyVersion),
    index("cloud_bridge_devices_status_idx").on(table.tenantId, table.status),
    check("cloud_bridge_devices_key_version_ck", sql`${table.keyVersion} > 0`),
    check(
      "cloud_bridge_devices_fingerprint_ck",
      sql`${table.publicKeyFingerprint} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "cloud_bridge_devices_protocol_ck",
      sql`${table.protocolVersion} ~ '^[0-9]+\.[0-9]+\.[0-9]+$'`,
    ),
    check("cloud_bridge_devices_build_ck", sql`length(${table.buildIdentity}) BETWEEN 8 AND 128`),
    check("cloud_bridge_devices_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

/** Local half of the short-lived pairing ceremony; raw enrollment codes are never persisted. */
export const cloudPairingCeremonies = pgTable(
  "cloud_pairing_ceremonies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull(),
    ceremonyKind: text("ceremony_kind").default("pair").notNull(),
    operationId: uuid("operation_id"),
    authorizationId: uuid("authorization_id"),
    authorizationReceipt: jsonb("authorization_receipt").$type<Record<string, unknown>>(),
    authorizationReceiptSha256: text("authorization_receipt_sha256"),
    expectedDeviceRowVersion: integer("expected_device_row_version"),
    authorizationRowVersion: integer("authorization_row_version"),
    actorUserId: text("actor_user_id").notNull(),
    ownerCommandId: uuid("owner_command_id"),
    ownerCommandSha256: text("owner_command_sha256"),
    ownerConfirmationSha256: text("owner_confirmation_sha256"),
    enrollmentCodeSha256: text("enrollment_code_sha256").notNull(),
    publicKeyFingerprint: text("public_key_fingerprint").notNull(),
    priorPublicKeyFingerprint: text("prior_public_key_fingerprint"),
    currentKeyVersion: integer("current_key_version"),
    nextKeyVersion: integer("next_key_version"),
    protocolVersion: text("protocol_version").notNull(),
    buildIdentity: text("build_identity").notNull(),
    status: text("status").default("pending").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    maximumAttempts: integer("maximum_attempts").default(5).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    challengeId: uuid("challenge_id"),
    challengeSha256: text("challenge_sha256"),
    challengeExpiresAt: timestamp("challenge_expires_at", { withTimezone: true, mode: "date" }),
    proofSha256: text("proof_sha256"),
    confirmationReceipt: jsonb("confirmation_receipt").$type<Record<string, unknown>>(),
    confirmationReceiptSha256: text("confirmation_receipt_sha256"),
    confirmedDeviceRowVersion: integer("confirmed_device_row_version"),
    cloudActivatedAt: timestamp("cloud_activated_at", { withTimezone: true, mode: "date" }),
    localStagedAt: timestamp("local_staged_at", { withTimezone: true, mode: "date" }),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    localCleanupCompletedAt: timestamp("local_cleanup_completed_at", {
      withTimezone: true,
      mode: "date",
    }),
    terminalResolutionReceipt: jsonb("terminal_resolution_receipt").$type<
      Record<string, unknown>
    >(),
    terminalResolutionReceiptSha256: text("terminal_resolution_receipt_sha256"),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_pairing_ceremonies_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_pairing_ceremonies_enrollment_uq").on(table.tenantId, table.enrollmentId),
    uniqueIndex("cloud_pairing_ceremonies_operation_uq")
      .on(table.tenantId, table.operationId)
      .where(sql`${table.operationId} IS NOT NULL`),
    index("cloud_pairing_ceremonies_pending_idx").on(table.tenantId, table.status, table.expiresAt),
    index("cloud_pairing_ceremonies_cleanup_pending_idx")
      .on(table.tenantId, table.ceremonyKind, table.status)
      .where(sql`${table.localCleanupCompletedAt} IS NULL`),
    foreignKey({
      name: "cloud_pairing_ceremonies_actor_fk",
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "cloud_pairing_ceremonies_code_sha_ck",
      sql`${table.enrollmentCodeSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "cloud_pairing_ceremonies_key_sha_ck",
      sql`${table.publicKeyFingerprint} ~ '^[a-f0-9]{64}$'
        AND (${table.priorPublicKeyFingerprint} IS NULL OR ${table.priorPublicKeyFingerprint} ~ '^[a-f0-9]{64}$')
        AND (${table.ownerCommandSha256} IS NULL OR ${table.ownerCommandSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.ownerConfirmationSha256} IS NULL OR ${table.ownerConfirmationSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.confirmationReceiptSha256} IS NULL OR ${table.confirmationReceiptSha256} ~ '^[a-f0-9]{64}$')`,
    ),
    check(
      "cloud_pairing_ceremonies_status_ck",
      sql`${table.status} IN ('pending', 'challenge_verified', 'paired', 'cloud_activated', 'local_staged', 'expired', 'consumed', 'cancelled', 'failed')`,
    ),
    check(
      "cloud_pairing_ceremonies_kind_ck",
      sql`${table.ceremonyKind} IN ('pair', 'rotate', 're_pair')
        AND ((${table.ceremonyKind} = 'pair'
          AND ${table.operationId} IS NULL
          AND ${table.ownerCommandId} IS NULL
          AND ${table.ownerCommandSha256} IS NULL
          AND ${table.ownerConfirmationSha256} IS NULL
          AND ${table.priorPublicKeyFingerprint} IS NULL
          AND ${table.currentKeyVersion} IS NULL
          AND ${table.nextKeyVersion} IS NULL)
        OR (${table.ceremonyKind} IN ('rotate', 're_pair')
          AND ${table.operationId} IS NOT NULL
          AND ${table.ownerCommandId} IS NOT NULL
          AND ${table.ownerCommandSha256} IS NOT NULL
          AND ${table.ownerConfirmationSha256} IS NOT NULL
          AND ${table.priorPublicKeyFingerprint} IS NOT NULL
          AND ${table.currentKeyVersion} > 0
          AND ${table.nextKeyVersion} = ${table.currentKeyVersion} + 1))`,
    ),
    check(
      "cloud_pairing_ceremonies_authorization_ck",
      sql`(${table.ceremonyKind} = 'pair'
          AND ${table.authorizationId} IS NULL
          AND ${table.authorizationReceipt} IS NULL
          AND ${table.authorizationReceiptSha256} IS NULL
          AND ${table.expectedDeviceRowVersion} IS NULL
          AND ${table.authorizationRowVersion} IS NULL)
        OR (${table.ceremonyKind} IN ('rotate', 're_pair')
          AND ${table.authorizationId} IS NOT NULL
          AND ${table.authorizationReceipt} IS NOT NULL
          AND ${table.authorizationReceiptSha256} ~ '^[a-f0-9]{64}$'
          AND ${table.expectedDeviceRowVersion} >= 0
          AND ${table.authorizationRowVersion} >= 0)`,
    ),
    check(
      "cloud_pairing_ceremonies_attempt_ck",
      sql`${table.maximumAttempts} BETWEEN 1 AND 10 AND ${table.attemptCount} BETWEEN 0 AND ${table.maximumAttempts}`,
    ),
    check(
      "cloud_pairing_ceremonies_challenge_ck",
      sql`(${table.challengeId} IS NULL) = (${table.challengeSha256} IS NULL)
        AND (${table.challengeId} IS NULL) = (${table.challengeExpiresAt} IS NULL)
        AND (${table.challengeSha256} IS NULL OR ${table.challengeSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.proofSha256} IS NULL OR ${table.proofSha256} ~ '^[a-f0-9]{64}$')
        AND ((${table.ceremonyKind} = 'pair' AND ${table.proofSha256} IS NULL)
          OR (${table.ceremonyKind} IN ('rotate', 're_pair')
            AND (${table.confirmationReceipt} IS NULL OR ${table.proofSha256} IS NOT NULL)
            AND (${table.status} IN ('pending', 'expired', 'cancelled', 'failed')
              OR ${table.challengeId} IS NOT NULL)))`,
    ),
    check(
      "cloud_pairing_ceremonies_confirmed_row_ck",
      sql`(${table.ceremonyKind} = 'pair' AND ${table.confirmedDeviceRowVersion} IS NULL)
        OR (${table.ceremonyKind} IN ('rotate', 're_pair')
          AND ((${table.confirmationReceipt} IS NULL) = (${table.confirmedDeviceRowVersion} IS NULL))
          AND (${table.confirmedDeviceRowVersion} IS NULL OR ${table.confirmedDeviceRowVersion} >= 0))`,
    ),
    check(
      "cloud_pairing_ceremonies_consumption_ck",
      sql`(${table.confirmationReceipt} IS NULL) = (${table.confirmationReceiptSha256} IS NULL)
        AND (${table.confirmationReceipt} IS NULL) = (${table.cloudActivatedAt} IS NULL)
        AND ((${table.status} IN ('local_staged', 'consumed')) = (${table.localStagedAt} IS NOT NULL))
        AND ((${table.ceremonyKind} = 'pair'
            AND ${table.status} <> 'cloud_activated'
            AND ((${table.confirmationReceipt} IS NOT NULL)
              = (${table.status} IN ('paired', 'local_staged', 'consumed')))
            AND ((${table.confirmationReceipt} IS NULL) = (${table.consumedAt} IS NULL)))
          OR (${table.ceremonyKind} IN ('rotate', 're_pair')
            AND ${table.status} <> 'paired'
            AND ((${table.confirmationReceipt} IS NOT NULL)
              = (${table.status} IN ('cloud_activated', 'local_staged', 'consumed')))
            AND ((${table.status} = 'consumed') = (${table.consumedAt} IS NOT NULL))))`,
    ),
    check(
      "cloud_pairing_ceremonies_cleanup_ck",
      sql`(${table.terminalResolutionReceipt} IS NULL)
          = (${table.terminalResolutionReceiptSha256} IS NULL)
        AND (${table.terminalResolutionReceiptSha256} IS NULL
          OR ${table.terminalResolutionReceiptSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.terminalResolutionReceipt} IS NULL
          OR (${table.status} IN ('cancelled', 'expired', 'failed')
            AND ${table.localCleanupCompletedAt} IS NOT NULL))
        AND (${table.status} NOT IN ('cancelled', 'expired', 'failed')
          OR (${table.localCleanupCompletedAt} IS NULL)
            = (${table.terminalResolutionReceipt} IS NULL))
        AND (${table.localCleanupCompletedAt} IS NULL
          OR ${table.status} IN ('consumed', 'cancelled', 'expired', 'failed'))
        AND (${table.localCleanupCompletedAt} IS NULL
          OR ${table.status} <> 'consumed'
          OR (${table.confirmationReceipt} IS NOT NULL
            AND ${table.confirmationReceiptSha256} IS NOT NULL
            AND ${table.cloudActivatedAt} IS NOT NULL
            AND ${table.localStagedAt} IS NOT NULL
            AND ${table.consumedAt} IS NOT NULL))`,
    ),
  ],
);

export const cloudMemberMappings = pgTable(
  "cloud_member_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudMemberId: uuid("cloud_member_id").notNull(),
    memberTenantId: uuid("member_tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    identitySubjectSha256: text("identity_subject_sha256").notNull(),
    accountStatus: cloudAccountStatusEnum("account_status")
      .default("pending_owner_approval")
      .notNull(),
    acceptedPrivacyVersion: text("accepted_privacy_version"),
    acceptedTermsVersion: text("accepted_terms_version"),
    quotaProfileVersion: text("quota_profile_version"),
    quotaProfileId: uuid("quota_profile_id"),
    quotaProfileNumber: integer("quota_profile_number"),
    quotaDefinitionChecksum: text("quota_definition_checksum"),
    providerJobsPerDay: integer("provider_jobs_per_day").default(0).notNull(),
    providerTokensPerDay: integer("provider_tokens_per_day").default(0).notNull(),
    providerAllowanceMicrousd: bigint("provider_allowance_microusd", { mode: "number" })
      .default(0)
      .notNull(),
    approvedByUserId: text("approved_by_user_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    rowVersion: integer("row_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_member_mappings_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_member_mappings_cloud_member_uq").on(table.tenantId, table.cloudMemberId),
    uniqueIndex("cloud_member_mappings_subject_sha_uq").on(
      table.tenantId,
      table.identitySubjectSha256,
    ),
    uniqueIndex("cloud_member_mappings_member_tenant_uq").on(table.tenantId, table.memberTenantId),
    index("cloud_member_mappings_status_idx").on(table.tenantId, table.accountStatus),
    foreignKey({
      name: "cloud_member_mappings_approver_fk",
      columns: [table.tenantId, table.approvedByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "cloud_member_mappings_identity_subject_sha_ck",
      sql`${table.identitySubjectSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "cloud_member_mappings_provider_allowance_ck",
      sql`${table.providerAllowanceMicrousd} >= 0
        AND ${table.providerJobsPerDay} >= 0
        AND ${table.providerTokensPerDay} >= 0`,
    ),
    check(
      "cloud_member_mappings_quota_binding_ck",
      sql`(${table.quotaProfileId} IS NULL AND ${table.quotaProfileNumber} IS NULL AND ${table.quotaDefinitionChecksum} IS NULL)
        OR (${table.quotaProfileId} IS NOT NULL AND ${table.quotaProfileNumber} > 0
          AND ${table.quotaDefinitionChecksum} ~ '^[a-f0-9]{64}$')`,
    ),
    check("cloud_member_mappings_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

/** Exact, versioned quota definitions received through the signed cloud control snapshot. */
export const cloudQuotaDefinitions = pgTable(
  "cloud_quota_definitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    publicQuotaProfileId: uuid("public_quota_profile_id").notNull(),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    definitionSha256: text("definition_sha256").notNull(),
    definition: jsonb("definition").$type<Record<string, unknown>>().notNull(),
    status: text("status").notNull(),
    rowVersion: integer("row_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_quota_definitions_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_quota_definitions_public_version_uq").on(
      table.tenantId,
      table.publicQuotaProfileId,
      table.version,
    ),
    index("cloud_quota_definitions_status_idx").on(table.tenantId, table.status),
    check("cloud_quota_definitions_version_ck", sql`${table.version} > 0`),
    check("cloud_quota_definitions_code_ck", sql`${table.code} ~ '^[a-z][a-z0-9_]{0,79}$'`),
    check("cloud_quota_definitions_sha_ck", sql`${table.definitionSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_quota_definitions_status_ck",
      sql`${table.status} IN ('draft', 'active', 'retired')`,
    ),
    check("cloud_quota_definitions_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

/** Durable local memory of cloud deletion/revocation events across paged control snapshots. */
export const cloudControlTombstones = pgTable(
  "cloud_control_tombstones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    resourceKind: text("resource_kind").notNull(),
    resourceId: uuid("resource_id").notNull(),
    sequence: text("sequence").notNull(),
    rowVersion: integer("row_version").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_control_tombstones_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_control_tombstones_resource_uq").on(
      table.tenantId,
      table.resourceKind,
      table.resourceId,
    ),
    check(
      "cloud_control_tombstones_kind_ck",
      sql`${table.resourceKind} IN ('member','upload','job','device','quota_profile','processing_profile','source_release','deletion','outbox')`,
    ),
    check("cloud_control_tombstones_sequence_ck", sql`${table.sequence} ~ '^[1-9][0-9]{0,18}$'`),
    check("cloud_control_tombstones_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

export const cloudProcessingProfiles = pgTable(
  "cloud_processing_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    publicProfileId: uuid("public_profile_id").defaultRandom().notNull(),
    version: integer("version").notNull(),
    profileSha256: text("profile_sha256").notNull(),
    familyId: uuid("family_id"),
    exactDefinition: jsonb("exact_definition").$type<Record<string, unknown>>(),
    name: text("name").notNull(),
    sourceScope: text("source_scope").default("member_uploads_only").notNull(),
    allowedRequestKinds: jsonb("allowed_request_kinds")
      .$type<string[]>()
      .default(["chat", "artifact"])
      .notNull(),
    allowedArtifactKinds: jsonb("allowed_artifact_kinds")
      .$type<string[]>()
      .default(["summary"])
      .notNull(),
    retrievalLimit: integer("retrieval_limit").default(8).notNull(),
    outputTokenLimit: integer("output_token_limit").default(0).notNull(),
    citationExcerptLimit: integer("citation_excerpt_limit").default(0).notNull(),
    outputCharacterLimit: integer("output_character_limit").default(256).notNull(),
    providerAllowanceMicrousd: bigint("provider_allowance_microusd", { mode: "number" })
      .default(0)
      .notNull(),
    modelPolicyId: text("model_policy_id").default("provider-disabled").notNull(),
    modelPolicyChecksum: text("model_policy_checksum").default("0".repeat(64)).notNull(),
    maxInputTokens: integer("max_input_tokens").default(1).notNull(),
    maxOutputTokens: integer("max_output_tokens").default(1).notNull(),
    semanticProviderAllowed: boolean("semantic_provider_allowed").default(false).notNull(),
    ownerCorpusAllowed: boolean("owner_corpus_allowed").default(false).notNull(),
    status: cloudPublicationStatusEnum("status").default("draft").notNull(),
    effectiveAt: timestamp("effective_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    rowVersion: integer("row_version").default(0).notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_processing_profiles_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_processing_profiles_public_version_uq").on(
      table.tenantId,
      table.publicProfileId,
      table.version,
    ),
    index("cloud_processing_profiles_status_idx").on(
      table.tenantId,
      table.status,
      table.effectiveAt,
    ),
    foreignKey({
      name: "cloud_processing_profiles_creator_fk",
      columns: [table.tenantId, table.createdByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check("cloud_processing_profiles_version_ck", sql`${table.version} > 0`),
    check("cloud_processing_profiles_sha_ck", sql`${table.profileSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_processing_profiles_scope_ck",
      sql`${table.sourceScope} IN ('member_uploads_only', 'published_corpus_only', 'member_uploads_and_published_corpus')`,
    ),
    check(
      "cloud_processing_profiles_limits_ck",
      sql`${table.retrievalLimit} BETWEEN 1 AND 50
        AND ${table.outputTokenLimit} BETWEEN 0 AND 100000
        AND ${table.outputCharacterLimit} BETWEEN 256 AND 200000
        AND ${table.citationExcerptLimit} BETWEEN 0 AND 4000
        AND ${table.providerAllowanceMicrousd} >= 0
        AND ${table.maxInputTokens} BETWEEN 1 AND 200000
        AND ${table.maxOutputTokens} BETWEEN 1 AND 100000`,
    ),
    check(
      "cloud_processing_profiles_corpus_ck",
      sql`${table.ownerCorpusAllowed} OR ${table.sourceScope} = 'member_uploads_only'`,
    ),
    check(
      "cloud_processing_profiles_provider_ck",
      sql`${table.semanticProviderAllowed} OR ${table.providerAllowanceMicrousd} = 0`,
    ),
    check(
      "cloud_processing_profiles_model_policy_ck",
      sql`${table.modelPolicyId} ~ '^[A-Za-z0-9._:-]{3,128}$'
        AND ${table.modelPolicyChecksum} ~ '^[a-f0-9]{64}$'`,
    ),
    check("cloud_processing_profiles_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

export const cloudSourceReleases = pgTable(
  "cloud_source_releases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    publicReleaseId: uuid("public_release_id").defaultRandom().notNull(),
    version: integer("version").notNull(),
    bindingSha256: text("binding_sha256").notNull(),
    familyId: uuid("family_id"),
    processingProfilePublicId: uuid("processing_profile_public_id"),
    exactDefinition: jsonb("exact_definition").$type<Record<string, unknown>>(),
    sanitizedSourceAliases: jsonb("sanitized_source_aliases")
      .$type<string[]>()
      .default([])
      .notNull(),
    citationExcerptLimit: integer("citation_excerpt_limit").default(0).notNull(),
    status: cloudPublicationStatusEnum("status").default("draft").notNull(),
    effectiveAt: timestamp("effective_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    rowVersion: integer("row_version").default(0).notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_source_releases_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_source_releases_public_version_uq").on(
      table.tenantId,
      table.publicReleaseId,
      table.version,
    ),
    index("cloud_source_releases_status_idx").on(table.tenantId, table.status, table.effectiveAt),
    foreignKey({
      name: "cloud_source_releases_creator_fk",
      columns: [table.tenantId, table.createdByUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check("cloud_source_releases_version_ck", sql`${table.version} > 0`),
    check("cloud_source_releases_binding_sha_ck", sql`${table.bindingSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_source_releases_excerpt_ck",
      sql`${table.citationExcerptLimit} BETWEEN 0 AND 4000`,
    ),
    check("cloud_source_releases_row_version_ck", sql`${table.rowVersion} >= 0`),
  ],
);

export const cloudJobMappings = pgTable(
  "cloud_job_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudMemberMappingId: uuid("cloud_member_mapping_id").notNull(),
    cloudJobId: uuid("cloud_job_id").notNull(),
    cloudIdempotencyKey: text("cloud_idempotency_key").notNull(),
    requestKind: text("request_kind").notNull(),
    requestSha256: text("request_sha256").notNull(),
    claimEnvelopeSha256: text("claim_envelope_sha256").notNull(),
    claimEnvelope: jsonb("claim_envelope").$type<Record<string, unknown>>().notNull(),
    localMappingKeySha256: text("local_mapping_key_sha256"),
    acceptanceEvidenceSha256: text("acceptance_evidence_sha256"),
    processingProfileId: uuid("processing_profile_id"),
    sourceReleaseId: uuid("source_release_id"),
    localRunKind: text("local_run_kind"),
    localRunId: uuid("local_run_id"),
    queueJobId: text("queue_job_id"),
    leaseTokenSha256: text("lease_token_sha256").notNull(),
    leaseRowVersion: integer("lease_row_version").notNull(),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    lastEventSequence: integer("last_event_sequence").default(0).notNull(),
    cancellationRequestedAt: timestamp("cancellation_requested_at", {
      withTimezone: true,
      mode: "date",
    }),
    status: cloudLocalJobStatusEnum("status").default("received").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_job_mappings_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_job_mappings_cloud_job_uq").on(table.tenantId, table.cloudJobId),
    uniqueIndex("cloud_job_mappings_idempotency_uq").on(
      table.tenantId,
      table.cloudMemberMappingId,
      table.cloudIdempotencyKey,
    ),
    index("cloud_job_mappings_status_idx").on(table.tenantId, table.status, table.createdAt),
    foreignKey({
      name: "cloud_job_mappings_member_fk",
      columns: [table.tenantId, table.cloudMemberMappingId],
      foreignColumns: [cloudMemberMappings.tenantId, cloudMemberMappings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cloud_job_mappings_profile_fk",
      columns: [table.tenantId, table.processingProfileId],
      foreignColumns: [cloudProcessingProfiles.tenantId, cloudProcessingProfiles.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "cloud_job_mappings_release_fk",
      columns: [table.tenantId, table.sourceReleaseId],
      foreignColumns: [cloudSourceReleases.tenantId, cloudSourceReleases.id],
    }).onDelete("restrict"),
    check(
      "cloud_job_mappings_request_kind_ck",
      sql`${table.requestKind} IN ('chat', 'artifact', 'diagnostic')`,
    ),
    check("cloud_job_mappings_request_sha_ck", sql`${table.requestSha256} ~ '^[a-f0-9]{64}$'`),
    check("cloud_job_mappings_claim_sha_ck", sql`${table.claimEnvelopeSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_job_mappings_local_mapping_sha_ck",
      sql`${table.localMappingKeySha256} IS NULL OR ${table.localMappingKeySha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "cloud_job_mappings_acceptance_evidence_sha_ck",
      sql`${table.acceptanceEvidenceSha256} IS NULL OR ${table.acceptanceEvidenceSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check("cloud_job_mappings_lease_sha_ck", sql`${table.leaseTokenSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_job_mappings_lease_version_ck",
      sql`${table.leaseRowVersion} >= 0 AND ${table.lastEventSequence} >= 0`,
    ),
    check(
      "cloud_job_mappings_claim_size_ck",
      sql`octet_length(${table.claimEnvelope}::text) <= 1048576`,
    ),
    check(
      "cloud_job_mappings_local_run_ck",
      sql`(${table.localRunId} IS NULL) = (${table.localRunKind} IS NULL)`,
    ),
  ],
);

/**
 * Checksum-verified local copy of one private cloud ingress object. The capability URL and raw
 * Identity subject are never persisted; storage locators are opaque and remain owner-local.
 */
export const cloudIngressDownloadOperations = pgTable(
  "cloud_ingress_download_operations",
  {
    operationId: uuid("operation_id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    memberTenantId: uuid("member_tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudUploadId: uuid("cloud_upload_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    leaseTokenSha256: text("lease_token_sha256").notNull(),
    expectedRowVersion: integer("expected_row_version").notNull(),
    status: text("status").default("requested").notNull(),
    authorizationGeneration: integer("authorization_generation").default(1).notNull(),
    downloadAuthorizationId: uuid("download_authorization_id"),
    capabilitySha256: text("capability_sha256"),
    capabilityExpiresAt: timestamp("capability_expires_at", { withTimezone: true, mode: "date" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_ingress_download_operations_tenant_id_uq").on(
      table.tenantId,
      table.operationId,
    ),
    uniqueIndex("cloud_ingress_download_operations_upload_uq").on(
      table.tenantId,
      table.cloudJobMappingId,
      table.cloudUploadId,
    ),
    foreignKey({
      name: "cloud_ingress_download_operations_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    check(
      "cloud_ingress_download_operations_identity_ck",
      sql`${table.memberTenantId} <> ${table.tenantId}
        AND length(${table.idempotencyKey}) BETWEEN 8 AND 128
        AND ${table.leaseTokenSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.expectedRowVersion} >= 0`,
    ),
    check(
      "cloud_ingress_download_operations_state_ck",
      sql`${table.status} IN ('requested', 'authorized', 'completed')
        AND ${table.authorizationGeneration} > 0
        AND (${table.capabilitySha256} IS NULL OR ${table.capabilitySha256} ~ '^[a-f0-9]{64}$')
        AND ((${table.downloadAuthorizationId} IS NULL) = (${table.capabilitySha256} IS NULL))
        AND ((${table.downloadAuthorizationId} IS NULL) = (${table.capabilityExpiresAt} IS NULL))
        AND (${table.status} = 'requested') = (${table.downloadAuthorizationId} IS NULL)
        AND (${table.status} = 'completed') = (${table.completedAt} IS NOT NULL)`,
    ),
  ],
);

export const cloudImportedUploads = pgTable(
  "cloud_imported_uploads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    memberTenantId: uuid("member_tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudUploadId: uuid("cloud_upload_id").notNull(),
    cloudObjectId: uuid("cloud_object_id").notNull(),
    objectKeySha256: text("object_key_sha256").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    expectedBytes: integer("expected_bytes").notNull(),
    mediaType: text("media_type").notNull(),
    storageLocator: text("storage_locator").notNull(),
    downloadAuthorizationId: uuid("download_authorization_id").notNull(),
    capabilitySha256: text("capability_sha256").notNull(),
    normalizedSha256: text("normalized_sha256"),
    normalizedStorageLocator: text("normalized_storage_locator"),
    ingestionVersion: text("ingestion_version"),
    chunkCount: integer("chunk_count"),
    regexHitCount: integer("regex_hit_count"),
    regexIndexSha256: text("regex_index_sha256"),
    status: text("status").default("downloaded").notNull(),
    downloadedAt: timestamp("downloaded_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true, mode: "date" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_imported_uploads_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_imported_uploads_member_upload_uq").on(
      table.tenantId,
      table.memberTenantId,
      table.cloudUploadId,
    ),
    index("cloud_imported_uploads_job_idx").on(table.tenantId, table.cloudJobMappingId),
    foreignKey({
      name: "cloud_imported_uploads_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    check(
      "cloud_imported_uploads_identity_ck",
      sql`${table.cloudUploadId} = ${table.cloudObjectId} AND ${table.memberTenantId} <> ${table.tenantId}`,
    ),
    check(
      "cloud_imported_uploads_sha_ck",
      sql`${table.objectKeySha256} ~ '^[a-f0-9]{64}$'
        AND ${table.sourceSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.capabilitySha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check("cloud_imported_uploads_size_ck", sql`${table.expectedBytes} BETWEEN 1 AND 10485760`),
    check("cloud_imported_uploads_media_ck", sql`length(${table.mediaType}) BETWEEN 1 AND 100`),
    check(
      "cloud_imported_uploads_locator_ck",
      sql`${table.storageLocator} LIKE 'local-cloud-private:v1/ingress/%'
        AND length(${table.storageLocator}) <= 512
        AND (${table.normalizedStorageLocator} IS NULL OR (${table.normalizedStorageLocator} LIKE 'local-normalized:v1/%' AND length(${table.normalizedStorageLocator}) <= 512))`,
    ),
    check(
      "cloud_imported_uploads_normalized_ck",
      sql`(${table.normalizedSha256} IS NULL OR ${table.normalizedSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.regexIndexSha256} IS NULL OR ${table.regexIndexSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.chunkCount} IS NULL OR ${table.chunkCount} BETWEEN 1 AND 2000)
        AND (${table.regexHitCount} IS NULL OR ${table.regexHitCount} BETWEEN 0 AND 100000)`,
    ),
    check(
      "cloud_imported_uploads_status_ck",
      sql`${table.status} IN ('downloaded', 'imported', 'quarantined', 'deleted')`,
    ),
  ],
);

export const cloudLocalJobProgress = pgTable(
  "cloud_local_job_progress",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    eventSequence: integer("event_sequence").notNull(),
    state: text("state").notNull(),
    safeCode: text("safe_code").notNull(),
    safeMessage: text("safe_message").notNull(),
    progressPercent: integer("progress_percent"),
    retryable: boolean("retryable").default(false).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_local_job_progress_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_local_job_progress_sequence_uq").on(
      table.tenantId,
      table.cloudJobMappingId,
      table.eventSequence,
    ),
    index("cloud_local_job_progress_job_idx").on(
      table.tenantId,
      table.cloudJobMappingId,
      table.eventSequence,
    ),
    foreignKey({
      name: "cloud_local_job_progress_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    check("cloud_local_job_progress_sequence_ck", sql`${table.eventSequence} > 0`),
    check(
      "cloud_local_job_progress_state_ck",
      sql`${table.state} IN ('importing_local', 'accepted_local', 'running_local', 'result_pending_delivery', 'completed', 'cancel_requested', 'cancelled', 'failed_retryable', 'failed_terminal', 'deleting', 'deleted')`,
    ),
    check(
      "cloud_local_job_progress_safe_code_ck",
      sql`${table.safeCode} ~ '^[a-z][a-z0-9_]{0,79}$'`,
    ),
    check(
      "cloud_local_job_progress_message_ck",
      sql`length(${table.safeMessage}) BETWEEN 1 AND 240`,
    ),
    check(
      "cloud_local_job_progress_percent_ck",
      sql`${table.progressPercent} IS NULL OR ${table.progressPercent} BETWEEN 0 AND 100`,
    ),
  ],
);

/** Short-lived, one-job provider spend authority. No prompt, provider body, or provider ID is stored. */
export const cloudProviderExecutionAuthorizations = pgTable(
  "cloud_provider_execution_authorizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    memberTenantId: uuid("member_tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    authorizationGeneration: integer("authorization_generation").default(1).notNull(),
    requestIdempotencyKey: text("request_idempotency_key").notNull(),
    providerAuthorizationId: uuid("provider_authorization_id"),
    providerAuthorizationSha256: text("provider_authorization_sha256"),
    leaseTokenSha256: text("lease_token_sha256"),
    authorizedJobRowVersion: integer("authorized_job_row_version"),
    claimEnvelopeSha256: text("claim_envelope_sha256").notNull(),
    modelPolicyId: text("model_policy_id").notNull(),
    modelPolicyChecksum: text("model_policy_checksum").notNull(),
    providerModel: text("provider_model"),
    inputMicrousdPerMillionTokens: integer("input_microusd_per_million_tokens"),
    outputMicrousdPerMillionTokens: integer("output_microusd_per_million_tokens"),
    maximumInputTokens: integer("maximum_input_tokens").notNull(),
    maximumOutputTokens: integer("maximum_output_tokens").notNull(),
    maximumTotalTokens: integer("maximum_total_tokens").notNull(),
    maximumMicrousd: bigint("maximum_microusd", { mode: "number" }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    status: text("status").default("requested").notNull(),
    providerRequestSha256: text("provider_request_sha256"),
    providerStartOperationId: uuid("provider_start_operation_id"),
    providerStartReceiptSha256: text("provider_start_receipt_sha256"),
    providerStartResolutionSha256: text("provider_start_resolution_sha256"),
    abortOperationId: uuid("abort_operation_id"),
    abortEvidenceSha256: text("abort_evidence_sha256"),
    abortReceiptSha256: text("abort_receipt_sha256"),
    releaseOperationId: uuid("release_operation_id"),
    releaseEvidenceSha256: text("release_evidence_sha256"),
    releaseReceiptSha256: text("release_receipt_sha256"),
    uncertaintyOperationId: uuid("uncertainty_operation_id"),
    uncertaintyReason: text("uncertainty_reason"),
    uncertaintyEvidenceSha256: text("uncertainty_evidence_sha256"),
    uncertaintyReceiptSha256: text("uncertainty_receipt_sha256"),
    uncertaintyRecordedAt: timestamp("uncertainty_recorded_at", {
      withTimezone: true,
      mode: "date",
    }),
    uncertaintyResolutionBasis: text("uncertainty_resolution_basis"),
    uncertaintyResolutionEvidenceSha256: text("uncertainty_resolution_evidence_sha256"),
    uncertaintyResolutionCommandId: uuid("uncertainty_resolution_command_id"),
    uncertaintyResolutionCommandSha256: text("uncertainty_resolution_command_sha256"),
    uncertaintyResolutionJobRowVersion: integer("uncertainty_resolution_job_row_version"),
    uncertaintyResolvedAt: timestamp("uncertainty_resolved_at", {
      withTimezone: true,
      mode: "date",
    }),
    providerResultSha256: text("provider_result_sha256"),
    settlementJobRowVersion: integer("settlement_job_row_version"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    totalTokens: integer("total_tokens"),
    actualMicrousd: bigint("actual_microusd", { mode: "number" }),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    lastSafeErrorCode: text("last_safe_error_code"),
    rowVersion: integer("row_version").default(0).notNull(),
    authorizedAt: timestamp("authorized_at", { withTimezone: true, mode: "date" }),
    startRequestedAt: timestamp("start_requested_at", { withTimezone: true, mode: "date" }),
    cloudStartedAt: timestamp("cloud_started_at", { withTimezone: true, mode: "date" }),
    providerStartResolvedAt: timestamp("provider_start_resolved_at", {
      withTimezone: true,
      mode: "date",
    }),
    abortedAt: timestamp("aborted_at", { withTimezone: true, mode: "date" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    releasedAt: timestamp("released_at", { withTimezone: true, mode: "date" }),
    settledAt: timestamp("settled_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_provider_authorizations_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_provider_authorizations_job_generation_uq").on(
      table.tenantId,
      table.cloudJobMappingId,
      table.authorizationGeneration,
    ),
    index("cloud_provider_authorizations_job_idx").on(table.tenantId, table.cloudJobMappingId),
    uniqueIndex("cloud_provider_authorizations_idempotency_uq").on(
      table.tenantId,
      table.requestIdempotencyKey,
    ),
    uniqueIndex("cloud_provider_authorizations_remote_uq")
      .on(table.tenantId, table.providerAuthorizationId)
      .where(sql`${table.providerAuthorizationId} IS NOT NULL`),
    index("cloud_provider_authorizations_due_idx").on(
      table.tenantId,
      table.status,
      table.nextAttemptAt,
    ),
    foreignKey({
      name: "cloud_provider_authorizations_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    check(
      "cloud_provider_authorizations_sha_ck",
      sql`${table.claimEnvelopeSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.modelPolicyChecksum} ~ '^[a-f0-9]{64}$'
        AND (${table.providerAuthorizationSha256} IS NULL OR ${table.providerAuthorizationSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.leaseTokenSha256} IS NULL OR ${table.leaseTokenSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.providerRequestSha256} IS NULL OR ${table.providerRequestSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.providerStartReceiptSha256} IS NULL OR ${table.providerStartReceiptSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.providerStartResolutionSha256} IS NULL OR ${table.providerStartResolutionSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.abortEvidenceSha256} IS NULL OR ${table.abortEvidenceSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.abortReceiptSha256} IS NULL OR ${table.abortReceiptSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.releaseEvidenceSha256} IS NULL OR ${table.releaseEvidenceSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.releaseReceiptSha256} IS NULL OR ${table.releaseReceiptSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.uncertaintyEvidenceSha256} IS NULL OR ${table.uncertaintyEvidenceSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.uncertaintyReceiptSha256} IS NULL OR ${table.uncertaintyReceiptSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.uncertaintyResolutionEvidenceSha256} IS NULL OR ${table.uncertaintyResolutionEvidenceSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.uncertaintyResolutionCommandSha256} IS NULL OR ${table.uncertaintyResolutionCommandSha256} ~ '^[a-f0-9]{64}$')
        AND (${table.providerResultSha256} IS NULL OR ${table.providerResultSha256} ~ '^[a-f0-9]{64}$')`,
    ),
    check(
      "cloud_provider_authorizations_limits_ck",
      sql`${table.maximumInputTokens} BETWEEN 1 AND 200000
        AND ${table.maximumOutputTokens} BETWEEN 1 AND 100000
        AND ${table.maximumTotalTokens} = ${table.maximumInputTokens} + ${table.maximumOutputTokens}
        AND ${table.maximumMicrousd} BETWEEN 1 AND 100000000`,
    ),
    check(
      "cloud_provider_authorizations_status_ck",
      sql`${table.status} IN ('requested', 'authorized', 'start_requested', 'start_authorized', 'abort_requested', 'aborted', 'started', 'settlement_pending', 'settled', 'release_requested', 'denied', 'expired', 'uncertain', 'resolved_uncertain')`,
    ),
    check(
      "cloud_provider_authorizations_usage_ck",
      sql`(${table.inputTokens} IS NULL OR ${table.inputTokens} >= 0)
        AND (${table.outputTokens} IS NULL OR ${table.outputTokens} >= 0)
        AND (${table.totalTokens} IS NULL OR ${table.totalTokens} >= 0)
        AND (${table.actualMicrousd} IS NULL OR ${table.actualMicrousd} >= 0)
        AND (${table.settlementJobRowVersion} IS NULL OR ${table.settlementJobRowVersion} >= 0)
        AND (${table.totalTokens} IS NULL OR ${table.totalTokens} = COALESCE(${table.inputTokens}, 0) + COALESCE(${table.outputTokens}, 0))`,
    ),
    check(
      "cloud_provider_authorizations_retry_ck",
      sql`${table.authorizationGeneration} > 0
        AND ${table.attemptCount} BETWEEN 0 AND 20 AND ${table.rowVersion} >= 0`,
    ),
    check(
      "cloud_provider_authorizations_uncertainty_binding_ck",
      sql`(${table.uncertaintyOperationId} IS NULL
          AND ${table.uncertaintyReason} IS NULL
          AND ${table.uncertaintyEvidenceSha256} IS NULL
          AND ${table.uncertaintyReceiptSha256} IS NULL
          AND ${table.uncertaintyRecordedAt} IS NULL)
        OR (${table.uncertaintyReason} IS NOT NULL
          AND ${table.uncertaintyEvidenceSha256} IS NOT NULL
          AND ((${table.uncertaintyOperationId} IS NULL
              AND ${table.uncertaintyReceiptSha256} IS NULL
              AND ${table.uncertaintyRecordedAt} IS NULL)
            OR (${table.uncertaintyOperationId} IS NOT NULL
              AND ${table.uncertaintyReceiptSha256} IS NOT NULL
          AND ${table.uncertaintyRecordedAt} IS NOT NULL)))`,
    ),
    check(
      "cloud_provider_authorizations_uncertainty_status_ck",
      sql`(${table.status} IN ('uncertain', 'resolved_uncertain')) = (${table.uncertaintyReason} IS NOT NULL)`,
    ),
    check(
      "cloud_provider_authorizations_uncertainty_resolution_ck",
      sql`(${table.status} <> 'resolved_uncertain'
          AND ${table.uncertaintyResolutionBasis} IS NULL
          AND ${table.uncertaintyResolutionEvidenceSha256} IS NULL
          AND ${table.uncertaintyResolutionCommandId} IS NULL
          AND ${table.uncertaintyResolutionCommandSha256} IS NULL
          AND ${table.uncertaintyResolutionJobRowVersion} IS NULL
          AND ${table.uncertaintyResolvedAt} IS NULL)
        OR (${table.status} = 'resolved_uncertain'
          AND ${table.uncertaintyResolutionBasis} IN ('exact_provider_dashboard', 'conservative_maximum')
          AND ${table.uncertaintyResolutionEvidenceSha256} IS NOT NULL
          AND ${table.uncertaintyResolutionCommandId} IS NOT NULL
          AND ${table.uncertaintyResolutionCommandSha256} IS NOT NULL
          AND ${table.uncertaintyResolutionJobRowVersion} >= 0
          AND ${table.uncertaintyResolvedAt} IS NOT NULL)`,
    ),
    check(
      "cloud_provider_authorizations_policy_ck",
      sql`${table.modelPolicyId} ~ '^[A-Za-z0-9._:-]{3,128}$'
        AND (${table.providerModel} IS NULL OR length(${table.providerModel}) BETWEEN 3 AND 128)
        AND (${table.inputMicrousdPerMillionTokens} IS NULL OR ${table.inputMicrousdPerMillionTokens} BETWEEN 0 AND 100000000)
        AND (${table.outputMicrousdPerMillionTokens} IS NULL OR ${table.outputMicrousdPerMillionTokens} BETWEEN 0 AND 100000000)`,
    ),
  ],
);

/** Immutable local result identity used to retry delivery without regenerating provider output. */
export const cloudLocalResults = pgTable(
  "cloud_local_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    localArtifactId: uuid("local_artifact_id"),
    resultSha256: text("result_sha256").notNull(),
    provenanceSha256: text("provenance_sha256").notNull(),
    acceptanceEvidenceSha256: text("acceptance_evidence_sha256").notNull(),
    deliveryEvidenceSha256: text("delivery_evidence_sha256").notNull(),
    resultBytes: integer("result_bytes").notNull(),
    resultStorageLocator: text("result_storage_locator").notNull(),
    provenanceStorageLocator: text("provenance_storage_locator").notNull(),
    providerAuthorizationId: uuid("provider_authorization_id").notNull(),
    providerAuthorizationSha256: text("provider_authorization_sha256").notNull(),
    providerRequestIdSha256: text("provider_request_id_sha256"),
    providerModel: text("provider_model").notNull(),
    providerInputTokens: integer("provider_input_tokens").default(0).notNull(),
    providerOutputTokens: integer("provider_output_tokens").default(0).notNull(),
    providerTotalTokens: integer("provider_total_tokens").default(0).notNull(),
    providerCostMicrousd: bigint("provider_cost_microusd", { mode: "number" }).default(0).notNull(),
    safeProjection: jsonb("safe_projection").$type<Record<string, unknown>>().notNull(),
    projectionSha256: text("projection_sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("cloud_local_results_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_local_results_job_uq").on(table.tenantId, table.cloudJobMappingId),
    foreignKey({
      name: "cloud_local_results_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cloud_local_results_artifact_fk",
      columns: [table.tenantId, table.localArtifactId],
      foreignColumns: [outputArtifacts.tenantId, outputArtifacts.id],
    }).onDelete("restrict"),
    check(
      "cloud_local_results_sha_ck",
      sql`${table.resultSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.provenanceSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.acceptanceEvidenceSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.deliveryEvidenceSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.projectionSha256} ~ '^[a-f0-9]{64}$'
        AND ${table.providerAuthorizationSha256} ~ '^[a-f0-9]{64}$'
        AND (${table.providerRequestIdSha256} IS NULL OR ${table.providerRequestIdSha256} ~ '^[a-f0-9]{64}$')`,
    ),
    check(
      "cloud_local_results_size_ck",
      sql`${table.resultBytes} BETWEEN 1 AND 2097152 AND octet_length(${table.safeProjection}::text) <= 4980736`,
    ),
    check(
      "cloud_local_results_storage_locator_ck",
      sql`${table.resultStorageLocator} LIKE 'local-cloud-private:v1/artifacts/%'
        AND ${table.provenanceStorageLocator} LIKE 'local-cloud-private:v1/artifacts/%'
        AND length(${table.resultStorageLocator}) <= 512
        AND length(${table.provenanceStorageLocator}) <= 512`,
    ),
    check(
      "cloud_local_results_provider_usage_ck",
      sql`${table.providerInputTokens} >= 0
        AND ${table.providerOutputTokens} >= 0
        AND ${table.providerTotalTokens} >= 0
        AND ${table.providerCostMicrousd} >= 0
        AND ${table.providerTotalTokens} >= ${table.providerInputTokens}
        AND ${table.providerTotalTokens} >= ${table.providerOutputTokens}
        AND length(${table.providerModel}) BETWEEN 1 AND 200`,
    ),
  ],
);

export const cloudDeliveryOutbox = pgTable(
  "cloud_delivery_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudJobMappingId: uuid("cloud_job_mapping_id").notNull(),
    cloudLocalResultId: uuid("cloud_local_result_id"),
    deliveryIdempotencyKey: text("delivery_idempotency_key").notNull(),
    eventKind: text("event_kind").notNull(),
    safeProjection: jsonb("safe_projection").$type<Record<string, unknown>>().default({}).notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    status: cloudOutboxStatusEnum("status").default("pending").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true, mode: "date" }),
    lastSafeErrorCode: text("last_safe_error_code"),
    rowVersion: integer("row_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_delivery_outbox_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_delivery_outbox_idempotency_uq").on(
      table.tenantId,
      table.deliveryIdempotencyKey,
    ),
    index("cloud_delivery_outbox_pending_idx")
      .on(table.tenantId, table.status, table.nextAttemptAt)
      .where(sql`${table.status} IN ('pending', 'retryable')`),
    foreignKey({
      name: "cloud_delivery_outbox_job_fk",
      columns: [table.tenantId, table.cloudJobMappingId],
      foreignColumns: [cloudJobMappings.tenantId, cloudJobMappings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cloud_delivery_outbox_result_fk",
      columns: [table.tenantId, table.cloudLocalResultId],
      foreignColumns: [cloudLocalResults.tenantId, cloudLocalResults.id],
    }).onDelete("restrict"),
    check("cloud_delivery_outbox_payload_sha_ck", sql`${table.payloadSha256} ~ '^[a-f0-9]{64}$'`),
    check("cloud_delivery_outbox_attempt_ck", sql`${table.attemptCount} BETWEEN 0 AND 20`),
    check("cloud_delivery_outbox_row_version_ck", sql`${table.rowVersion} >= 0`),
    check(
      "cloud_delivery_outbox_projection_size_ck",
      sql`octet_length(${table.safeProjection}::text) <= 4980736`,
    ),
  ],
);

export const cloudDeletionReconciliations = pgTable(
  "cloud_deletion_reconciliations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    cloudMemberMappingId: uuid("cloud_member_mapping_id").notNull(),
    cloudRequestId: uuid("cloud_request_id").notNull(),
    commandSha256: text("command_sha256").notNull(),
    acknowledgementSha256: text("acknowledgement_sha256"),
    idempotencyKey: text("idempotency_key").notNull(),
    cloudPhase: text("cloud_phase").default("pending").notNull(),
    localPhase: text("local_phase").default("pending").notNull(),
    storagePhase: text("storage_phase").default("pending").notNull(),
    identityPhase: text("identity_phase").default("pending").notNull(),
    tombstonePhase: text("tombstone_phase").default("pending").notNull(),
    lastSafeErrorCode: text("last_safe_error_code"),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    rowVersion: integer("row_version").default(0).notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_deletion_reconciliations_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_deletion_reconciliations_request_uq").on(
      table.tenantId,
      table.cloudRequestId,
    ),
    uniqueIndex("cloud_deletion_reconciliations_idempotency_uq").on(
      table.tenantId,
      table.idempotencyKey,
    ),
    index("cloud_deletion_reconciliations_pending_idx").on(
      table.tenantId,
      table.completedAt,
      table.updatedAt,
    ),
    foreignKey({
      name: "cloud_deletion_reconciliations_member_fk",
      columns: [table.tenantId, table.cloudMemberMappingId],
      foreignColumns: [cloudMemberMappings.tenantId, cloudMemberMappings.id],
    }).onDelete("cascade"),
    check(
      "cloud_deletion_reconciliations_cloud_phase_ck",
      sql`${table.cloudPhase} IN ('pending', 'in_progress', 'complete', 'failed')`,
    ),
    check(
      "cloud_deletion_reconciliations_local_phase_ck",
      sql`${table.localPhase} IN ('pending', 'in_progress', 'complete', 'failed')`,
    ),
    check(
      "cloud_deletion_reconciliations_storage_phase_ck",
      sql`${table.storagePhase} IN ('pending', 'in_progress', 'complete', 'failed')`,
    ),
    check(
      "cloud_deletion_reconciliations_identity_phase_ck",
      sql`${table.identityPhase} IN ('pending', 'in_progress', 'complete', 'failed')`,
    ),
    check(
      "cloud_deletion_reconciliations_tombstone_phase_ck",
      sql`${table.tombstonePhase} IN ('pending', 'in_progress', 'complete', 'failed')`,
    ),
    check(
      "cloud_deletion_reconciliations_sha_ck",
      sql`${table.commandSha256} ~ '^[a-f0-9]{64}$'
        AND (${table.acknowledgementSha256} IS NULL OR ${table.acknowledgementSha256} ~ '^[a-f0-9]{64}$')`,
    ),
    check(
      "cloud_deletion_reconciliations_retry_ck",
      sql`${table.attemptCount} BETWEEN 0 AND 20 AND ${table.rowVersion} >= 0`,
    ),
  ],
);

export const cloudAdminCommands = pgTable(
  "cloud_admin_commands",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").notNull(),
    commandKind: text("command_kind").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    expectedVersion: integer("expected_version").notNull(),
    commandPayload: jsonb("command_payload").$type<Record<string, unknown>>().default({}).notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: cloudAdminCommandStatusEnum("status").default("pending").notNull(),
    safeResult: jsonb("safe_result").$type<Record<string, unknown>>().default({}).notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    lastSafeErrorCode: text("last_safe_error_code"),
    rowVersion: integer("row_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("cloud_admin_commands_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_admin_commands_idempotency_uq").on(table.tenantId, table.idempotencyKey),
    index("cloud_admin_commands_status_idx").on(table.tenantId, table.status, table.createdAt),
    foreignKey({
      name: "cloud_admin_commands_actor_fk",
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [workspaceMembers.tenantId, workspaceMembers.userId],
    }),
    check(
      "cloud_admin_commands_kind_ck",
      sql`${table.commandKind} IN ('check_queue', 'stop_claiming', 'resume_claiming', 'pause_provider', 'resume_provider', 'pair_device', 'repair_device', 'rotate_device', 'approve_member', 'suspend_member', 'set_quota', 'inspect_member', 'export_member', 'delete_member', 'set_member_status', 'assign_quota_profile', 'publish_quota_definition', 'publish_profile_definition', 'publish_source_release_definition', 'set_global_intake', 'revoke_device', 'begin_device_rotation', 'reconcile_job', 'retry_delivery', 'pair_station', 're_pair_station', 'unpair_device', 'reject_member', 'reactivate_member', 'revoke_member', 'publish_profile', 'revoke_profile', 'publish_source_release', 'revoke_source_release', 'inspect_bounded_audit', 'quarantine_upload', 'release_upload', 'delete_upload', 'cancel_job', 'retry_job', 'pause_provider_spend', 'resume_provider_spend', 'resolve_provider_uncertainty', 'export_member_data', 'initiate_account_deletion', 'reconcile_cleanup', 'reconcile_delivery', 'reconcile_deletion', 'retry_deletion')`,
    ),
    check("cloud_admin_commands_reason_ck", sql`length(trim(${table.reason})) BETWEEN 3 AND 1000`),
    check("cloud_admin_commands_expected_version_ck", sql`${table.expectedVersion} >= 0`),
    check(
      "cloud_admin_commands_result_size_ck",
      sql`octet_length(${table.safeResult}::text) <= 65536 AND octet_length(${table.commandPayload}::text) <= 65536`,
    ),
    check(
      "cloud_admin_commands_retry_ck",
      sql`${table.attemptCount} BETWEEN 0 AND 20 AND ${table.rowVersion} >= 0`,
    ),
  ],
);

export const cloudOwnerMemberExports = pgTable(
  "cloud_owner_member_exports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    commandId: uuid("command_id").notNull(),
    exportId: uuid("export_id").notNull(),
    internalMemberId: uuid("internal_member_id").notNull(),
    documentSha256: text("document_sha256").notNull(),
    documentBytes: integer("document_bytes").notNull(),
    recordCount: integer("record_count").notNull(),
    exportRowVersion: integer("export_row_version").notNull(),
    localRelativePath: text("local_relative_path").notNull(),
    finalizedAt: timestamp("finalized_at", { withTimezone: true, mode: "date" }).notNull(),
    retentionExpiresAt: timestamp("retention_expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_owner_member_exports_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_owner_member_exports_command_uq").on(table.tenantId, table.commandId),
    uniqueIndex("cloud_owner_member_exports_export_uq").on(table.tenantId, table.exportId),
    foreignKey({
      name: "cloud_owner_member_exports_command_fk",
      columns: [table.tenantId, table.commandId],
      foreignColumns: [cloudAdminCommands.tenantId, cloudAdminCommands.id],
    }).onDelete("restrict"),
    check("cloud_owner_member_exports_sha_ck", sql`${table.documentSha256} ~ '^[a-f0-9]{64}$'`),
    check(
      "cloud_owner_member_exports_bounds_ck",
      sql`${table.documentBytes} BETWEEN 2 AND 2097152
        AND ${table.recordCount} BETWEEN 0 AND 10000
        AND ${table.exportRowVersion} > 0`,
    ),
    check(
      "cloud_owner_member_exports_path_ck",
      sql`${table.localRelativePath} ~ '^owner-exports/[0-9a-f-]{36}\\.json$'`,
    ),
    check(
      "cloud_owner_member_exports_retention_ck",
      sql`${table.retentionExpiresAt} > ${table.finalizedAt}`,
    ),
  ],
);

export const cloudMailboxCommandReceipts = pgTable(
  "cloud_mailbox_command_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    commandId: uuid("command_id").notNull(),
    commandKind: text("command_kind").notNull(),
    commandSha256: text("command_sha256").notNull(),
    outcome: text("outcome").notNull(),
    safeReasonCode: text("safe_reason_code").notNull(),
    acknowledgementSha256: text("acknowledgement_sha256").notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cloud_mailbox_command_receipts_tenant_id_uq").on(table.tenantId, table.id),
    uniqueIndex("cloud_mailbox_command_receipts_command_uq").on(table.tenantId, table.commandId),
    check(
      "cloud_mailbox_command_receipts_kind_ck",
      sql`${table.commandKind} IN ('reconcile_local_job', 'retry_canonical_delivery', 'cancel_local_job')`,
    ),
    check(
      "cloud_mailbox_command_receipts_sha_ck",
      sql`${table.commandSha256} ~ '^[a-f0-9]{64}$' AND ${table.acknowledgementSha256} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "cloud_mailbox_command_receipts_outcome_ck",
      sql`${table.outcome} IN ('applied', 'idempotent', 'rejected')`,
    ),
    check(
      "cloud_mailbox_command_receipts_reason_ck",
      sql`${table.safeReasonCode} ~ '^[a-z][a-z0-9_]{0,79}$'`,
    ),
  ],
);

/** Schema mapping expected by Better Auth's Drizzle adapter. */
export const betterAuthSchema = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
} as const;

export const tenantOwnedTables = [
  workspaceMembers,
  workspaceRuntimeProfiles,
  privacyConsents,
  dropboxConnections,
  dropboxOauthStates,
  corpusRoots,
  outputRoots,
  syncCursors,
  syncRuns,
  cleanupRuns,
  documents,
  documentVersions,
  activeDocumentVersions,
  normalizedDocuments,
  corpus17BindingSets,
  corpus17SourceBindings,
  regexTermHits,
  documentRegexOverlayIndexes,
  openaiVectorStores,
  openaiFileMappings,
  retrievalRuns,
  retrievalRunSources,
  retrievedPassages,
  passageContextAnnotations,
  chatThreads,
  chatMessages,
  chatMessageCitations,
  synthesisTemplates,
  synthesisRuns,
  synthesisSources,
  synthesisCitations,
  outputArtifacts,
  auditEvents,
  cloudExtensionSettings,
  cloudBridgeDevices,
  cloudPairingCeremonies,
  cloudMemberMappings,
  cloudQuotaDefinitions,
  cloudControlTombstones,
  cloudProcessingProfiles,
  cloudSourceReleases,
  cloudJobMappings,
  cloudIngressDownloadOperations,
  cloudImportedUploads,
  cloudLocalJobProgress,
  cloudProviderExecutionAuthorizations,
  cloudLocalResults,
  cloudDeliveryOutbox,
  cloudDeletionReconciliations,
  cloudAdminCommands,
  cloudOwnerMemberExports,
  cloudMailboxCommandReceipts,
] as const;

export type UserRecord = typeof users.$inferSelect;
export type WorkspaceRecord = typeof workspaces.$inferSelect;
export type DocumentRecord = typeof documents.$inferSelect;
export type DocumentVersionRecord = typeof documentVersions.$inferSelect;
export type RetrievedPassageRecord = typeof retrievedPassages.$inferSelect;
export type SynthesisRunRecord = typeof synthesisRuns.$inferSelect;
export type OutputArtifactRecord = typeof outputArtifacts.$inferSelect;
export type CloudOwnerMemberExportRecord = typeof cloudOwnerMemberExports.$inferSelect;
