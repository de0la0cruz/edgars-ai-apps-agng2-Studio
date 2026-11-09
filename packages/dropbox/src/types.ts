import { z } from "zod";

export const DROPBOX_REQUIRED_SCOPES = [
  "account_info.read",
  "files.metadata.read",
  "files.content.read",
  "files.content.write",
] as const;

export const dropboxOAuthScopeSchema = z.enum(DROPBOX_REQUIRED_SCOPES);
export type DropboxOAuthScope = z.infer<typeof dropboxOAuthScopeSchema>;

const dropboxIdSchema = z.string().startsWith("id:").min(4).max(512);
const dropboxRevisionSchema = z.string().min(1).max(512);
const contentHashSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const displayPathSchema = z.string().startsWith("/").min(1).max(4_096);
const lowerPathSchema = z.string().startsWith("/").min(1).max(4_096);

const sdkFileMetadataFields = {
  id: dropboxIdSchema,
  name: z.string().min(1).max(512),
  path_lower: lowerPathSchema,
  path_display: displayPathSchema,
  client_modified: z.iso.datetime(),
  server_modified: z.iso.datetime(),
  rev: dropboxRevisionSchema,
  size: z.number().int().nonnegative().safe(),
  content_hash: contentHashSchema.optional(),
  is_downloadable: z.boolean().optional(),
};

export const sdkConcreteFileMetadataSchema = z.object({
  ".tag": z.literal("file").optional(),
  ...sdkFileMetadataFields,
});

export const sdkFileMetadataSchema = z.object({
  ".tag": z.literal("file"),
  ...sdkFileMetadataFields,
});

export const sdkFolderMetadataSchema = z.object({
  ".tag": z.literal("folder"),
  id: dropboxIdSchema,
  name: z.string().min(1).max(512),
  path_lower: lowerPathSchema,
  path_display: displayPathSchema,
  sharing_info: z
    .object({
      read_only: z.boolean(),
    })
    .optional(),
});

export const sdkDeletedMetadataSchema = z.object({
  ".tag": z.literal("deleted"),
  name: z.string().min(1).max(512),
  path_lower: lowerPathSchema,
  path_display: displayPathSchema,
});

export const sdkMetadataSchema = z.discriminatedUnion(".tag", [
  sdkFileMetadataSchema,
  sdkFolderMetadataSchema,
  sdkDeletedMetadataSchema,
]);

export const sdkListFolderResultSchema = z.object({
  entries: z.array(sdkMetadataSchema),
  cursor: z.string().min(1).max(16_384),
  has_more: z.boolean(),
});

export const sdkAccountSchema = z.object({
  account_id: z.string().min(1).max(512),
  name: z.object({
    display_name: z.string().min(1).max(512),
  }),
  email: z.email().optional(),
  email_verified: z.boolean().optional(),
  disabled: z.boolean().optional(),
  country: z.string().length(2).optional(),
  locale: z.string().min(2).max(64).optional(),
});

const binarySchema = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Dropbox download response did not contain binary bytes.",
);

export const sdkDownloadResultSchema = sdkConcreteFileMetadataSchema.extend({
  fileBinary: binarySchema,
});

export const sdkOAuthTokenResultSchema = z.object({
  access_token: z.string().min(1).max(16_384),
  token_type: z.string().toLowerCase().pipe(z.literal("bearer")),
  expires_in: z.number().int().positive().max(86_400),
  refresh_token: z.string().min(1).max(16_384),
  account_id: z.string().min(1).max(512),
  uid: z.string().min(1).max(512),
  scope: z.string().max(8_192).optional(),
});

export const sdkUploadSessionStartResultSchema = z.object({
  session_id: z.string().min(1).max(512),
});

export function sdkResponseSchema<T extends z.ZodType>(result: T) {
  return z.object({
    result,
    status: z.number().int().optional(),
    headers: z.unknown().optional(),
  });
}

export type SdkFileMetadata = z.infer<typeof sdkConcreteFileMetadataSchema>;
export type SdkFolderMetadata = z.infer<typeof sdkFolderMetadataSchema>;
export type SdkDeletedMetadata = z.infer<typeof sdkDeletedMetadataSchema>;

export interface DropboxFileEntry {
  kind: "file";
  id: string;
  name: string;
  pathLower: string;
  displayPath: string;
  clientModified: string;
  serverModified: string;
  revision: string;
  size: number;
  contentHash?: string;
  downloadable: boolean;
}

export interface DropboxFolderEntry {
  kind: "folder";
  id: string;
  name: string;
  pathLower: string;
  displayPath: string;
  readOnly: boolean;
}

export interface DropboxDeletedEntry {
  kind: "deleted";
  name: string;
  pathLower: string;
  displayPath: string;
}

export type DropboxEntry = DropboxFileEntry | DropboxFolderEntry | DropboxDeletedEntry;

export interface DropboxListPage {
  entries: DropboxEntry[];
  cursor: string;
  hasMore: boolean;
}

export interface DropboxFolderListing {
  entries: DropboxEntry[];
  cursor: string;
  pages: number;
}

export interface DropboxAccount {
  accountId: string;
  displayName: string;
  email?: string;
  emailVerified?: boolean;
  disabled?: boolean;
  country?: string;
  locale?: string;
}

export interface DropboxOAuthTransaction {
  authorizationUrl: string;
  state: string;
  stateHash: string;
  codeVerifier: string;
  expiresAt: string;
}

export interface DropboxOAuthTokenSet {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  accountId: string;
  uid: string;
  scopes: string[];
}

export interface DropboxOAuthCallback {
  code: string;
  codeVerifier: string;
  receivedState: string;
  expectedStateHash: string;
  stateExpiresAt: string;
}

export interface DropboxDownloadedFile {
  metadata: DropboxFileEntry;
  bytes: Uint8Array;
}

export interface DropboxWriteTarget {
  outputRoot: string;
  targetPath: string;
  sourceRoots?: readonly string[];
}

export interface DropboxUploadInput extends DropboxWriteTarget {
  contents: Uint8Array;
  mute?: boolean;
}

export interface DropboxRevisionOverwriteInput extends DropboxUploadInput {
  expectedRevision: string;
  confirmed: true;
}

export interface DropboxDownloadInput {
  pathOrId: string;
  expectedRevision?: string;
  maxBytes?: number;
}

export interface DropboxListFolderInput {
  path: string;
  recursive?: boolean;
  includeDeleted?: boolean;
}

export interface DropboxAdapter {
  beginOAuth(state?: string): Promise<DropboxOAuthTransaction>;
  exchangeOAuthCode(callback: DropboxOAuthCallback): Promise<DropboxOAuthTokenSet>;
  getCurrentAccount(): Promise<DropboxAccount>;
  listFolderPage(input: DropboxListFolderInput): Promise<DropboxListPage>;
  continueFolder(cursor: string): Promise<DropboxListPage>;
  listFolderSnapshot(input: DropboxListFolderInput): Promise<DropboxFolderListing>;
  listFolderChanges(cursor: string): Promise<DropboxFolderListing>;
  downloadFile(input: DropboxDownloadInput): Promise<DropboxDownloadedFile>;
  uploadArtifact(input: DropboxUploadInput): Promise<DropboxFileEntry>;
  overwriteArtifactRevision(input: DropboxRevisionOverwriteInput): Promise<DropboxFileEntry>;
  revoke(): Promise<void>;
}

export function mapSdkMetadata(metadata: z.infer<typeof sdkMetadataSchema>): DropboxEntry {
  switch (metadata[".tag"]) {
    case "file":
      return mapSdkFileMetadata(metadata);
    case "folder":
      return {
        kind: "folder",
        id: metadata.id,
        name: metadata.name,
        pathLower: metadata.path_lower,
        displayPath: metadata.path_display,
        readOnly: metadata.sharing_info?.read_only ?? false,
      };
    case "deleted":
      return {
        kind: "deleted",
        name: metadata.name,
        pathLower: metadata.path_lower,
        displayPath: metadata.path_display,
      };
  }
}

export function mapSdkFileMetadata(metadata: SdkFileMetadata): DropboxFileEntry {
  return {
    kind: "file",
    id: metadata.id,
    name: metadata.name,
    pathLower: metadata.path_lower,
    displayPath: metadata.path_display,
    clientModified: metadata.client_modified,
    serverModified: metadata.server_modified,
    revision: metadata.rev,
    size: metadata.size,
    ...(metadata.content_hash === undefined ? {} : { contentHash: metadata.content_hash }),
    downloadable: metadata.is_downloadable ?? true,
  };
}
