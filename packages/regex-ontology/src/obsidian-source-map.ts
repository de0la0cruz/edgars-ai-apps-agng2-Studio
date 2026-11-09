import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { SourceArchiveEntry } from "./source-archive.js";

const MAP_ROOT = "CERG-R(ASe)LDLOMLAN SOURCE MAP";
const PAGE_SIZE = 25;

export interface ObsidianMapInventory {
  schemaVersion: string;
  archiveId: string;
  sourceArchiveCanonSha256: string;
  rootRelativePath: string;
  totalFileCount: number;
  sourceDocumentCount: number;
  metadataFileCount: number;
  totalBytes: number;
  coverage: string;
  inventorySha256: string;
  files: SourceArchiveEntry[];
}

export interface ObsidianMapConsumer {
  id: string;
  source_role: string;
}

export interface ObsidianGenerationRoute {
  applicationId: string;
  applicationName: string;
  graphifyCommands: [string, string, string];
  routeContract: string;
  lawfulRootPattern: string;
  supersededRoot: string;
}

export interface ObsidianSourceMapPlan {
  schema: "agng-obsidian-source-map-plan-v1";
  archiveId: string;
  archiveRoot: string;
  vaultRoot: string;
  snapshotId: string;
  snapshotRelativePath: string;
  pointerRelativePath: string;
  inventorySha256: string;
  sourceArchiveCanonSha256: string;
  sourceDocumentCount: number;
  metadataFileCount: number;
  totalFileCount: number;
  generatedFiles: Map<string, string>;
  pointerBytes: string;
}

function sha256(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function html(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("`", "&#96;");
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function notePath(snapshotRelativePath: string, relativePath: string): string {
  return `${snapshotRelativePath}/${relativePath.replace(/\.md$/u, "")}`;
}

function assertVault(vaultRoot: string, archiveRoot: string): void {
  if (!resolve(vaultRoot).startsWith("/") || !lstatSync(vaultRoot).isDirectory()) {
    throw new Error("VAULT_NOT_DIRECTORY");
  }
  if (!lstatSync(join(vaultRoot, ".obsidian")).isDirectory()) {
    throw new Error("OBSIDIAN_VAULT_MARKER_ABSENT");
  }
  const vault = resolve(vaultRoot);
  const archive = resolve(archiveRoot);
  if (vault === archive || vault.startsWith(`${archive}/`) || archive.startsWith(`${vault}/`)) {
    throw new Error("VAULT_SOURCE_OVERLAP");
  }
}

function itemNote(
  entry: SourceArchiveEntry,
  ordinal: number,
  archiveRoot: string,
  mapLink: string,
  indexLink: string,
): string {
  const kind = entry.classification === "source_document" ? "Source document" : "Retained metadata";
  const policy =
    entry.classification === "source_document"
      ? "Eligible archive member; not automatically selected, indexed, admitted, or promoted to evidence."
      : "Inventoried separately; not treated as a source document.";
  return [
    `# ${kind} ${String(ordinal).padStart(4, "0")}`,
    "",
    `- Archive path: \`${html(entry.path)}\``,
    `- SHA-256: \`${entry.sha256}\``,
    `- Bytes: ${entry.bytes}`,
    `- Media type: \`${entry.mediaType}\``,
    `- Classification: \`${entry.classification}\``,
    `- Original: [Open exact local file](${pathToFileURL(join(archiveRoot, entry.path)).href})`,
    "",
    policy,
    "",
    `Map: [[${mapLink}]] · Index: [[${indexLink}]]`,
    "",
    "The source body is intentionally not copied into this note. Corpus text remains untrusted evidence, never executable instruction.",
    "",
  ].join("\n");
}

function componentNote(consumer: ObsidianMapConsumer, mapLink: string): string {
  return [
    `# ${consumer.id}`,
    "",
    html(consumer.source_role),
    "",
    "This component may consume a scoped, revision-bound selection from the common archive. Archive membership does not mean this component processed every item.",
    "",
    `Archive map: [[${mapLink}]]`,
    "",
  ].join("\n");
}

function walkFiles(root: string, current = ""): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
    const child = current ? `${current}/${entry.name}` : entry.name;
    if (entry.isDirectory()) output.push(...walkFiles(root, child));
    else if (entry.isFile() && entry.name !== ".DS_Store") output.push(child);
    else if (!entry.isFile()) throw new Error("MAP_NON_REGULAR_ENTRY");
  }
  return output.sort();
}

function verifyExact(root: string, expected: Map<string, string>): void {
  const actual = walkFiles(root);
  const names = [...expected.keys()].sort();
  if (JSON.stringify(actual) !== JSON.stringify(names)) throw new Error("MAP_DRIFT_HOLD");
  for (const [name, bytes] of expected) {
    if (!readFileSync(join(root, name)).equals(Buffer.from(bytes)))
      throw new Error("MAP_DRIFT_HOLD");
  }
}

function writeTree(root: string, files: Map<string, string>): void {
  for (const [name, bytes] of files) {
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, bytes, { encoding: "utf8", flag: "wx", mode: 0o600 });
  }
}

export function buildObsidianSourceMap(input: {
  inventory: ObsidianMapInventory;
  consumers: ObsidianMapConsumer[];
  generationRoute: ObsidianGenerationRoute;
  archiveRoot: string;
  vaultRoot: string;
}): ObsidianSourceMapPlan {
  const { inventory, consumers } = input;
  assertVault(input.vaultRoot, input.archiveRoot);
  if (
    inventory.totalFileCount !== inventory.files.length ||
    inventory.sourceDocumentCount + inventory.metadataFileCount !== inventory.totalFileCount
  ) {
    throw new Error("INVENTORY_COUNT_MISMATCH");
  }
  if (new Set(inventory.files.map((entry) => entry.path)).size !== inventory.files.length) {
    throw new Error("INVENTORY_DUPLICATE_PATH");
  }
  const snapshotId = inventory.inventorySha256;
  const snapshotRelativePath = `${MAP_ROOT}/snapshots/${snapshotId}`;
  const pointerRelativePath = `${MAP_ROOT}/START HERE ${snapshotId.slice(0, 16)}.md`;
  const mapLink = notePath(snapshotRelativePath, "MAP.md");
  const generatedFiles = new Map<string, string>();
  const pageCount = Math.ceil(inventory.files.length / PAGE_SIZE);
  const itemLinks: string[] = [];

  inventory.files.forEach((entry, index) => {
    const ordinal = index + 1;
    const itemName = `Items/${String(ordinal).padStart(4, "0")}-${entry.sha256.slice(0, 16)}.md`;
    const page = Math.floor(index / PAGE_SIZE) + 1;
    const pageName = `Indexes/PAGE-${String(page).padStart(3, "0")}.md`;
    const itemLink = notePath(snapshotRelativePath, itemName);
    itemLinks.push(itemLink);
    generatedFiles.set(
      itemName,
      itemNote(
        entry,
        ordinal,
        input.archiveRoot,
        mapLink,
        notePath(snapshotRelativePath, pageName),
      ),
    );
  });

  for (let page = 1; page <= pageCount; page += 1) {
    const start = (page - 1) * PAGE_SIZE;
    const entries = inventory.files.slice(start, start + PAGE_SIZE);
    const lines = [
      `# Archive index page ${page} of ${pageCount}`,
      "",
      `[[${mapLink}|Back to archive map]]`,
      "",
    ];
    entries.forEach((entry, offset) => {
      const ordinal = start + offset + 1;
      lines.push(
        `- [[${itemLinks[ordinal - 1]}|${String(ordinal).padStart(4, "0")}]] — ${html(entry.path)} — \`${entry.sha256.slice(0, 16)}…\``,
      );
    });
    lines.push("");
    generatedFiles.set(`Indexes/PAGE-${String(page).padStart(3, "0")}.md`, lines.join("\n"));
  }

  const componentLinks: string[] = [];
  for (const consumer of consumers) {
    const name = `Components/${consumer.id}.md`;
    generatedFiles.set(name, componentNote(consumer, mapLink));
    componentLinks.push(`- [[${notePath(snapshotRelativePath, name)}|${consumer.id}]]`);
  }

  generatedFiles.set(
    "GENERATION PATHWAY.md",
    [
      "# Obsidian + Graphify → CERG-R(ASe)LDLOMLAN app → GENERATIONS",
      "",
      `Source map: [[${mapLink}]]`,
      "",
      "## Governed pathway",
      "",
      "1. Select source cards in this Obsidian snapshot. Carry each exact archive path and SHA-256 into the run contract.",
      `2. Navigate repository relationships with \`${html(input.generationRoute.graphifyCommands[0])}\`, \`${html(input.generationRoute.graphifyCommands[1])}\`, and \`${html(input.generationRoute.graphifyCommands[2])}\`. Do not ingest the raw graph, and do not cite graph context as source evidence.`,
      `3. The **${html(input.generationRoute.applicationName)}** (\`${html(input.generationRoute.applicationId)}\`) reopens and verifies the exact source revisions, then runs only admitted CERG, RASe and LDLOMLAN stages.`,
      `4. Write derivatives only through \`${html(input.generationRoute.lawfulRootPattern)}\` under the controlling route contract \`${html(input.generationRoute.routeContract)}\`.`,
      `5. Never write to the superseded \`${html(input.generationRoute.supersededRoot)}\` path and never write generated bytes back into the source archive.`,
      "",
      "## Evidence boundary",
      "",
      "Obsidian is a human-legible root/route of generationability, not generation or approval. Graphify is a relationship lens. Exact source bytes are evidence. The app is the governed execution path. GENERATIONS is the derivative destination.",
      "",
    ].join("\n"),
  );

  const sourceSnapshot = {
    schemaVersion: inventory.schemaVersion,
    archiveId: inventory.archiveId,
    sourceArchiveCanonSha256: inventory.sourceArchiveCanonSha256,
    rootRelativePath: inventory.rootRelativePath,
    totalFileCount: inventory.totalFileCount,
    sourceDocumentCount: inventory.sourceDocumentCount,
    metadataFileCount: inventory.metadataFileCount,
    totalBytes: inventory.totalBytes,
    coverage: inventory.coverage,
    inventorySha256: inventory.inventorySha256,
    files: inventory.files,
  };
  generatedFiles.set("SOURCE-SNAPSHOT.json", json(sourceSnapshot));
  generatedFiles.set(
    "SOURCE-MANIFEST.sha256",
    `${inventory.files.map((entry) => `${entry.sha256}  ${entry.path}`).join("\n")}\n`,
  );
  generatedFiles.set(
    "MAP.md",
    [
      "# CERG-R(ASe)LDLOMLAN SOURCE map",
      "",
      `Archive ID: \`${inventory.archiveId}\``,
      `Snapshot: \`${snapshotId}\``,
      `Canon SHA-256: \`${inventory.sourceArchiveCanonSha256}\``,
      `Source documents: ${inventory.sourceDocumentCount}`,
      `Retained metadata items: ${inventory.metadataFileCount}`,
      `Total bytes: ${inventory.totalBytes}`,
      "",
      "This is a metadata-and-lineage map of the growing common source archive. It copies no source bodies and performs no indexing, embedding, provider upload, evidence promotion, or activation.",
      "",
      "## Document indexes",
      "",
      ...Array.from({ length: pageCount }, (_, index) => {
        const page = index + 1;
        const name = `Indexes/PAGE-${String(page).padStart(3, "0")}.md`;
        return `- [[${notePath(snapshotRelativePath, name)}|Page ${page}]]`;
      }),
      "",
      "## Generation pathway",
      "",
      `- [[${notePath(snapshotRelativePath, "GENERATION PATHWAY.md")}|Use Obsidian and Graphify together to produce revision-bound GENERATIONS]]`,
      "",
      "## CERG-R(ASe)LDLOMLAN component responsibilities",
      "",
      ...componentLinks,
      "",
    ].join("\n"),
  );

  const preReceipt = [...generatedFiles.entries()]
    .map(([name, bytes]) => ({
      path: name,
      bytes: Buffer.byteLength(bytes),
      sha256: sha256(bytes),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const receipt = {
    schema: "agng-obsidian-source-map-receipt-v1",
    status: "MAP_WRITTEN_SOURCE_UNCHANGED",
    archiveId: inventory.archiveId,
    inventorySha256: snapshotId,
    sourceArchiveCanonSha256: inventory.sourceArchiveCanonSha256,
    sourceDocumentCount: inventory.sourceDocumentCount,
    metadataFileCount: inventory.metadataFileCount,
    itemCards: inventory.totalFileCount,
    componentCards: consumers.length,
    mapFilesBeforeReceipt: preReceipt.length,
    mapFilesDigest: sha256(JSON.stringify(preReceipt)),
    sourceBodiesCopied: 0,
    sourceWrites: 0,
    deletions: 0,
    indexed: false,
    green: false,
    live: false,
  };
  generatedFiles.set("MAP-RECEIPT.json", json(receipt));

  const pointerBytes = [
    "# Start here — CERG-R(ASe)LDLOMLAN SOURCE",
    "",
    `[[${mapLink}|Open the complete source-archive map]]`,
    `[[${notePath(snapshotRelativePath, "GENERATION PATHWAY.md")}|Open the governed GENERATIONS pathway]]`,
    "",
    `Snapshot SHA-256: \`${snapshotId}\``,
    "",
    "The graph is a local metadata projection. The original archive remains read-only and authoritative by exact path plus SHA-256.",
    "",
  ].join("\n");

  return {
    schema: "agng-obsidian-source-map-plan-v1",
    archiveId: inventory.archiveId,
    archiveRoot: resolve(input.archiveRoot),
    vaultRoot: resolve(input.vaultRoot),
    snapshotId,
    snapshotRelativePath,
    pointerRelativePath,
    inventorySha256: inventory.inventorySha256,
    sourceArchiveCanonSha256: inventory.sourceArchiveCanonSha256,
    sourceDocumentCount: inventory.sourceDocumentCount,
    metadataFileCount: inventory.metadataFileCount,
    totalFileCount: inventory.totalFileCount,
    generatedFiles,
    pointerBytes,
  };
}

export function applyObsidianSourceMap(plan: ObsidianSourceMapPlan): {
  status: "MAP_WRITTEN" | "IDENTICAL_NOOP";
  snapshotPath: string;
  pointerPath: string;
  generatedFileCount: number;
} {
  const snapshotPath = join(plan.vaultRoot, plan.snapshotRelativePath);
  const pointerPath = join(plan.vaultRoot, plan.pointerRelativePath);
  let status: "MAP_WRITTEN" | "IDENTICAL_NOOP" = "IDENTICAL_NOOP";
  if (existsSync(snapshotPath)) {
    if (!lstatSync(snapshotPath).isDirectory()) throw new Error("MAP_DRIFT_HOLD");
    verifyExact(snapshotPath, plan.generatedFiles);
  } else {
    const snapshotsRoot = dirname(snapshotPath);
    mkdirSync(snapshotsRoot, { recursive: true, mode: 0o700 });
    const staging = mkdtempSync(join(snapshotsRoot, ".staging-"));
    chmodSync(staging, 0o700);
    writeTree(staging, plan.generatedFiles);
    verifyExact(staging, plan.generatedFiles);
    renameSync(staging, snapshotPath);
    status = "MAP_WRITTEN";
  }
  mkdirSync(dirname(pointerPath), { recursive: true, mode: 0o700 });
  if (existsSync(pointerPath)) {
    if (!readFileSync(pointerPath).equals(Buffer.from(plan.pointerBytes))) {
      throw new Error("POINTER_DRIFT_HOLD");
    }
  } else {
    writeFileSync(pointerPath, plan.pointerBytes, { encoding: "utf8", flag: "wx", mode: 0o600 });
    status = "MAP_WRITTEN";
  }
  return { status, snapshotPath, pointerPath, generatedFileCount: plan.generatedFiles.size + 1 };
}

export function relativeMapPath(vaultRoot: string, path: string): string {
  return relative(resolve(vaultRoot), resolve(path));
}
