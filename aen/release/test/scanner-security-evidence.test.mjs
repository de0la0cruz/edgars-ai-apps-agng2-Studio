import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import {
  OPENPGP_AFFECTED_PACKAGE_PATHS,
  deriveScannerSecurityEvidence,
  verifyScannerSecurityEvidence,
} from "../scripts/scanner-security-evidence.mjs";

const ADVISORY_ID = "GO-2026-5932";
const MODULE = "golang.org/x/crypto";
const ROOT = "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend";
const GO_MOD_PATH = "subjects/aen/node/go.mod";
const DATABASE_URI = "file:///sealed/go-vulndb";

const GO_PACKAGES = [
  { name: "github.com/cometbft/cometbft", version: "1.0.1" },
  { name: MODULE, version: "0.53.0" },
];

const BINARY_MODULES = [
  { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
  { path: "github.com/cometbft/cometbft", version: "v1.0.1" },
  { path: MODULE, version: "v0.53.0" },
];

const BINARY_PACKAGES = [ROOT, "github.com/cometbft/cometbft/node", "golang.org/x/crypto/ed25519"];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function targetOsvRecord() {
  return {
    schema_version: "1.3.1",
    id: ADVISORY_ID,
    modified: "2026-07-07T22:15:29Z",
    published: "2026-07-07T22:15:29Z",
    summary: "The OpenPGP package is unmaintained and unsafe by design",
    details: "Pinned owner-local fixture",
    affected: [
      {
        package: { name: MODULE, ecosystem: "Go" },
        ecosystem_specific: {
          imports: OPENPGP_AFFECTED_PACKAGE_PATHS.map((path) => ({ path })),
        },
      },
    ],
    references: [{ type: "REPORT", url: "https://go.dev/issue/44226" }],
    database_specific: {
      url: "https://pkg.go.dev/vuln/GO-2026-5932",
      review_status: "REVIEWED",
    },
  };
}

function osvDocument() {
  return {
    results: [
      {
        source: { path: GO_MOD_PATH, type: "lockfile" },
        packages: [
          {
            package: {
              name: "github.com/cometbft/cometbft",
              version: "1.0.1",
              ecosystem: "Go",
            },
          },
          {
            package: { name: MODULE, version: "0.53.0", ecosystem: "Go" },
            vulnerabilities: [targetOsvRecord()],
            groups: [
              {
                ids: [ADVISORY_ID],
                aliases: [ADVISORY_ID],
                max_severity: "",
              },
            ],
          },
        ],
      },
    ],
    experimental_config: { licenses: { summary: false, allowlist: null } },
  };
}

function govulnMessages() {
  return [
    {
      config: {
        protocol_version: "v1.0.0",
        scanner_name: "govulncheck",
        scanner_version: "v0.0.0",
        db: DATABASE_URI,
        db_last_modified: "2026-07-27T20:14:16Z",
        scan_level: "symbol",
        scan_mode: "binary",
      },
    },
    {
      SBOM: {
        go_version: "go1.25.12",
        modules: [...clone(BINARY_MODULES), { path: "stdlib", version: "go1.25.12" }],
        roots: ["github.com/de0la0cruz/agng-corpus-architect/aen/node"],
      },
    },
    { progress: { message: "Scanning the exact binary for known vulnerabilities..." } },
    { osv: targetOsvRecord() },
    {
      finding: {
        osv: ADVISORY_ID,
        trace: [{ module: MODULE, version: "v0.53.0" }],
      },
    },
  ];
}

function encodeJson(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function encodeGovuln(messages) {
  return Buffer.from(`${messages.map((entry) => JSON.stringify(entry)).join("\n")}\n`, "utf8");
}

function expectations() {
  return {
    statuses: { osv: 1, govuln: 0, gitleaks: 0 },
    tools: {
      osv: {
        id: "osv-scanner",
        distributionVersion: "2.4.0",
        selfReportedVersion: "2.4.0",
        binary: {
          bytes: 52_915_506,
          sha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
        },
      },
      govuln: {
        id: "govulncheck",
        distributionVersion: "1.6.0",
        selfReportedVersion: "v0.0.0",
        binary: {
          bytes: 9_816_178,
          sha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
        },
      },
      gitleaks: {
        id: "gitleaks",
        distributionVersion: "8.30.1",
        selfReportedVersion: "8.30.1",
        binary: {
          bytes: 15_301_234,
          sha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
        },
      },
    },
    databases: {
      osv: {
        id: "osv-go-all",
        archive: {
          bytes: 10_940_978,
          sha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
        },
      },
      govuln: {
        id: "go-vulndb",
        archive: {
          bytes: 3_059_372,
          sha256: "3c14c85faa7dfec98bb68abb14e6916aa11e941a9ced92269d330b5cb1fc8c8c",
        },
        tree: {
          fileCount: 4_137,
          totalBytes: 6_155_130,
          sourceSetSha256: "d55c6bca3d10f2bac737d30d23cec3d0a5cd301cfcc5a299c621964e7d1a1138",
        },
        modified: "2026-07-27T20:14:16Z",
        uri: DATABASE_URI,
      },
    },
    subjects: {
      binary: { sha256: "a".repeat(64) },
      goMod: { sha256: "b".repeat(64) },
      sourceBundle: { sha256: "c".repeat(64) },
    },
    goMod: { sourcePath: GO_MOD_PATH, packages: clone(GO_PACKAGES) },
    binary: {
      goVersion: "go1.25.12",
      modules: clone(BINARY_MODULES),
      roots: [ROOT],
      packages: clone(BINARY_PACKAGES),
    },
  };
}

function inputs() {
  return {
    rawOsv: encodeJson(osvDocument()),
    rawGovuln: encodeGovuln(govulnMessages()),
    rawGitleaks: encodeJson([]),
    expectations: expectations(),
  };
}

test("derives the exact pinned owner-local nonactivating security disposition", () => {
  const evidence = deriveScannerSecurityEvidence(inputs());

  assert.equal(evidence.status, "PINNED_OWNER_LOCAL_SECURITY_DISPOSITION_VERIFIED_NON_ACTIVATING");
  assert.equal(evidence.activationAuthority, "NONE");
  assert.equal(evidence.claimBoundary.activationAuthority, "NONE");
  assert.equal(evidence.claimBoundary.legalDispositionAuthority, "NONE");
  assert.equal(evidence.claimBoundary.globalZeroAdvisoryClaim, false);
  assert.equal(evidence.raw.osv.status, 1);
  assert.equal(evidence.raw.govuln.status, 0);
  assert.equal(evidence.raw.gitleaks.status, 0);
  assert.match(evidence.raw.osv.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(evidence.subjects, expectations().subjects);
  assert.equal(evidence.advisory.sourcePath, "subjects/aen/node/go.mod");
  assert.equal(evidence.databases.govuln.expandedRootRelativePath, "databases/govuln/db");
  assert.equal(evidence.compiledReachability.projection.database, "databases/govuln/db");
  assert(!JSON.stringify(evidence).includes("/sealed/"));
  assert(!JSON.stringify(evidence).includes(DATABASE_URI));

  assert.deepEqual(evidence.advisory.projection.vulnerabilityIds, [ADVISORY_ID]);
  assert.equal(evidence.advisory.projection.vulnerabilityCount, 1);
  assert.deepEqual(evidence.advisory.projection.vulnerabilities[0].severities, []);
  assert.equal(evidence.compiledReachability.projection.moduleFindingCount, 1);
  assert.equal(evidence.compiledReachability.projection.packageFindingCount, 0);
  assert.equal(evidence.compiledReachability.projection.symbolFindingCount, 0);
  assert.deepEqual(
    evidence.compiledReachability.absentAffectedPackages,
    OPENPGP_AFFECTED_PACKAGE_PATHS,
  );
  assert.equal(evidence.secretScan.projection.findingCount, 0);
  assert(Object.isFrozen(evidence));
  assert(Object.isFrozen(evidence.compiledReachability.packages));
});

test("verifier rederives all projections and rejects candidate tampering", () => {
  const source = inputs();
  const evidence = deriveScannerSecurityEvidence(source);
  assert.deepEqual(verifyScannerSecurityEvidence(clone(evidence), source), evidence);

  const countTamper = clone(evidence);
  countTamper.advisory.projection.vulnerabilityCount = 0;
  assert.throws(
    () => verifyScannerSecurityEvidence(countTamper, source),
    /AEN_D1A_SCANNER_SECURITY_EVIDENCE_INVALID.*raw-derived exact projection/u,
  );

  const severityTamper = clone(evidence);
  severityTamper.advisory.projection.vulnerabilities[0].severities = [
    { type: "CVSS_V3", score: "10.0" },
  ];
  assert.throws(
    () => verifyScannerSecurityEvidence(severityTamper, source),
    /raw-derived exact projection/u,
  );

  const rawHashTamper = clone(evidence);
  rawHashTamper.raw.govuln.sha256 = "f".repeat(64);
  assert.throws(
    () => verifyScannerSecurityEvidence(rawHashTamper, source),
    /raw-derived exact projection/u,
  );
});

test("fails closed on missing, changed, or non-selected-package OSV findings for the selected advisory", () => {
  const missing = inputs();
  const missingDocument = osvDocument();
  delete missingDocument.results[0].packages[1].vulnerabilities;
  delete missingDocument.results[0].packages[1].groups;
  missing.rawOsv = encodeJson(missingDocument);
  assert.throws(
    () => deriveScannerSecurityEvidence(missing),
    /OSV findings must contain exactly one selected GO-2026-5932 advisory for disposition/u,
  );

  const changed = inputs();
  const changedDocument = osvDocument();
  changedDocument.results[0].packages[1].vulnerabilities[0].id = "GO-2026-9999";
  changedDocument.results[0].packages[1].groups[0].ids = ["GO-2026-9999"];
  changedDocument.results[0].packages[1].groups[0].aliases = ["GO-2026-9999"];
  changed.rawOsv = encodeJson(changedDocument);
  assert.throws(
    () => deriveScannerSecurityEvidence(changed),
    /OSV findings must contain exactly one selected GO-2026-5932 advisory for disposition/u,
  );

  // Extra vulnerability on the *selected* package corrupts the selected-package disposition.
  const extraOnSelected = inputs();
  const extraDocument = osvDocument();
  const extraRecord = targetOsvRecord();
  extraRecord.id = "GO-2026-9999";
  extraDocument.results[0].packages[1].vulnerabilities.push(extraRecord);
  extraDocument.results[0].packages[1].groups.push({
    ids: ["GO-2026-9999"],
    aliases: ["GO-2026-9999"],
    max_severity: "",
  });
  extraOnSelected.rawOsv = encodeJson(extraDocument);
  assert.throws(
    () => deriveScannerSecurityEvidence(extraOnSelected),
    /OSV selected package projection differs|must include GO-2026-5932/u,
  );
});

test("selected OSV disposition tolerates additional non-selected package advisories in the full inventory", () => {
  const multi = inputs();
  const document = osvDocument();
  document.results[0].packages.push({
    package: {
      name: "github.com/klauspost/compress",
      version: "1.18.0",
      ecosystem: "Go",
    },
    vulnerabilities: [
      {
        schema_version: "1.3.1",
        id: "GO-2026-5841",
        modified: "2026-07-07T22:15:29Z",
        published: "2026-07-07T22:15:29Z",
        summary: "non-selected fixture advisory",
        details: "Pinned owner-local multi-finding fixture",
        affected: [
          {
            package: { name: "github.com/klauspost/compress", ecosystem: "Go" },
          },
        ],
        references: [],
        database_specific: {
          url: "https://pkg.go.dev/vuln/GO-2026-5841",
          review_status: "REVIEWED",
        },
      },
    ],
    groups: [{ ids: ["GO-2026-5841"], aliases: ["GO-2026-5841"], max_severity: "" }],
  });
  multi.rawOsv = encodeJson(document);
  multi.expectations.goMod.packages.push({
    name: "github.com/klauspost/compress",
    version: "1.18.0",
  });
  const evidence = deriveScannerSecurityEvidence(multi);
  assert.equal(evidence.advisory.projection.vulnerabilityCount, 2);
  assert.deepEqual(evidence.advisory.projection.vulnerabilityIds, ["GO-2026-5841", ADVISORY_ID]);
  assert.equal(evidence.advisory.advisoryId, ADVISORY_ID);
  assert.equal(
    evidence.advisory.status,
    "ONE_SELECTED_MODULE_ADVISORY_REQUIRES_COMPILED_REACHABILITY",
  );
});

test("fails closed on OSV or govuln severity drift", () => {
  const osvSeverity = inputs();
  const document = osvDocument();
  document.results[0].packages[1].vulnerabilities[0].severity = [
    { type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" },
  ];
  document.results[0].packages[1].groups[0].max_severity = "10.0";
  osvSeverity.rawOsv = encodeJson(document);
  assert.throws(
    () => deriveScannerSecurityEvidence(osvSeverity),
    /OSV selected advisory projection differs|unexpected severity data/u,
  );

  const govulnSeverity = inputs();
  const messages = govulnMessages();
  messages[3].osv.severity = [
    { type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" },
  ];
  govulnSeverity.rawGovuln = encodeGovuln(messages);
  assert.throws(
    () => deriveScannerSecurityEvidence(govulnSeverity),
    /govuln record contains unexpected severity data/u,
  );
});

test("fails closed unless govuln reports exactly one module-level selected finding", () => {
  const missing = inputs();
  missing.rawGovuln = encodeGovuln(govulnMessages().slice(0, -1));
  assert.throws(
    () => deriveScannerSecurityEvidence(missing),
    /govuln findings must contain exactly one selected GO-2026-5932 finding for disposition|must include selected GO-2026-5932/u,
  );

  const packageFinding = inputs();
  const packageMessages = govulnMessages();
  packageMessages.at(-1).finding.trace[0].package = "golang.org/x/crypto/openpgp";
  packageFinding.rawGovuln = encodeGovuln(packageMessages);
  assert.throws(
    () => deriveScannerSecurityEvidence(packageFinding),
    /govuln findings must contain one module-only/u,
  );

  const extraSelected = inputs();
  const extraMessages = govulnMessages();
  extraMessages.push({
    finding: {
      osv: ADVISORY_ID,
      trace: [
        {
          module: MODULE,
          version: "v0.53.0",
          package: "golang.org/x/crypto/ed25519",
        },
      ],
    },
  });
  extraSelected.rawGovuln = encodeGovuln(extraMessages);
  assert.throws(
    () => deriveScannerSecurityEvidence(extraSelected),
    /govuln findings must contain exactly one selected GO-2026-5932 finding for disposition/u,
  );
});

test("selected govuln disposition tolerates additional non-selected findings in the full inventory", () => {
  const multi = inputs();
  const messages = govulnMessages();
  // Reuse an already-bound binary/go.mod module so only the finding inventory changes.
  messages.push(
    {
      osv: {
        schema_version: "1.3.1",
        id: "GO-2026-5841",
        modified: "2026-07-07T22:15:29Z",
        published: "2026-07-07T22:15:29Z",
        summary: "non-selected fixture",
        details: "fixture",
        affected: [],
      },
    },
    {
      finding: {
        osv: "GO-2026-5841",
        fixed_version: "v1.0.2",
        trace: [
          {
            module: "github.com/cometbft/cometbft",
            version: "v1.0.1",
          },
        ],
      },
    },
  );
  multi.rawGovuln = encodeGovuln(messages);
  const evidence = deriveScannerSecurityEvidence(multi);
  assert.equal(evidence.compiledReachability.projection.findingCount, 2);
  assert.equal(evidence.compiledReachability.projection.moduleFindingCount, 2);
  assert.ok(evidence.compiledReachability.projection.osvIds.includes(ADVISORY_ID));
  assert.ok(evidence.compiledReachability.projection.osvIds.includes("GO-2026-5841"));
  const selected = evidence.compiledReachability.projection.findings.filter(
    (entry) => entry.osv === ADVISORY_ID,
  );
  assert.equal(selected.length, 1);
  assert.equal(selected[0].level, "module");
});

test("rejects every affected OpenPGP package if it enters the compiled graph", () => {
  for (const packagePath of OPENPGP_AFFECTED_PACKAGE_PATHS) {
    const source = inputs();
    source.expectations.binary.packages.push(packagePath);
    assert.throws(
      () => deriveScannerSecurityEvidence(source),
      new RegExp(`compiled package graph contains affected OpenPGP package ${packagePath}`),
    );
  }
});

test("binds exact selected and compiled inventories without accepting caller counts", () => {
  const absoluteSource = inputs();
  absoluteSource.expectations.goMod.sourcePath = "/sealed/aen/node/go.mod";
  absoluteSource.rawOsv = Buffer.from(
    absoluteSource.rawOsv.toString("utf8").replaceAll(GO_MOD_PATH, "/sealed/aen/node/go.mod"),
    "utf8",
  );
  assert.throws(
    () => deriveScannerSecurityEvidence(absoluteSource),
    /exact capsule-relative subjects\/aen\/node\/go\.mod/u,
  );

  const selectedDrift = inputs();
  selectedDrift.expectations.goMod.packages[1].version = "0.54.0";
  assert.throws(
    () => deriveScannerSecurityEvidence(selectedDrift),
    /must select exactly golang.org\/x\/crypto@0.53.0/u,
  );

  const compiledDrift = inputs();
  compiledDrift.expectations.binary.modules[2].version = "v0.54.0";
  assert.throws(
    () => deriveScannerSecurityEvidence(compiledDrift),
    /must bind exactly golang.org\/x\/crypto@v0.53.0/u,
  );

  const rootDrift = inputs();
  rootDrift.expectations.binary.roots = ["example.invalid/other/cmd"];
  assert.throws(
    () => deriveScannerSecurityEvidence(rootDrift),
    /binary roots and package graph must bind exactly/u,
  );

  const callerCount = inputs();
  callerCount.expectations.claimedCounts = { vulnerabilityCount: 0 };
  assert.throws(
    () => deriveScannerSecurityEvidence(callerCount),
    /expectations keys must be exactly/u,
  );

  const duplicate = inputs();
  duplicate.expectations.binary.packages.push(duplicate.expectations.binary.packages[0]);
  assert.throws(
    () => deriveScannerSecurityEvidence(duplicate),
    /binary.packages contains a duplicate/u,
  );
});

test("rejects status, tool, database, and raw-subject binding drift", () => {
  const statusDrift = inputs();
  statusDrift.expectations.statuses.govuln = 3;
  assert.throws(
    () => deriveScannerSecurityEvidence(statusDrift),
    /statuses differs from the exact pinned contract/u,
  );

  const toolDrift = inputs();
  toolDrift.expectations.tools.govuln.selfReportedVersion = "v1.6.0";
  assert.throws(
    () => deriveScannerSecurityEvidence(toolDrift),
    /tools differs from the exact pinned contract/u,
  );

  const archiveDrift = inputs();
  archiveDrift.expectations.databases.osv.archive.sha256 = "d".repeat(64);
  assert.throws(
    () => deriveScannerSecurityEvidence(archiveDrift),
    /databases.osv differs from the exact pinned contract/u,
  );

  const treeDrift = inputs();
  treeDrift.expectations.databases.govuln.tree.fileCount += 1;
  assert.throws(
    () => deriveScannerSecurityEvidence(treeDrift),
    /databases.govuln identity differs from the exact pinned contract/u,
  );

  const uriDrift = inputs();
  uriDrift.expectations.databases.govuln.uri = "https://vuln.go.dev";
  assert.throws(
    () => deriveScannerSecurityEvidence(uriDrift),
    /credential-free canonical local file URL/u,
  );

  const source = inputs();
  const evidence = deriveScannerSecurityEvidence(source);
  const differentSubject = inputs();
  differentSubject.expectations.subjects.binary.sha256 = "d".repeat(64);
  assert.throws(
    () => verifyScannerSecurityEvidence(evidence, differentSubject),
    /raw-derived exact projection/u,
  );
});

function gitleaksFinding() {
  return {
    RuleID: "generic-api-key",
    Description: "fixture",
    StartLine: 1,
    EndLine: 1,
    StartColumn: 1,
    EndColumn: 8,
    Match: "token=REDACTED",
    Secret: "REDACTED",
    File: "aen/node/fixture.go",
    SymlinkFile: "",
    Commit: "",
    Entropy: 4.2,
    Author: "",
    Email: "",
    Date: "",
    Message: "",
    Tags: [],
    Fingerprint: "aen/node/fixture.go:generic-api-key:1",
  };
}

test("requires an exact zero-finding Gitleaks result over a bound source bundle", () => {
  const finding = inputs();
  finding.rawGitleaks = encodeJson([gitleaksFinding()]);
  assert.throws(() => deriveScannerSecurityEvidence(finding), /AEN_D1A_SECRET_FINDINGS/u);

  const sameHash = inputs();
  sameHash.expectations.subjects.sourceBundle.sha256 = sameHash.expectations.subjects.goMod.sha256;
  assert.throws(
    () => deriveScannerSecurityEvidence(sameHash),
    /SHA-256 identities must be distinct/u,
  );
});

test("accepts raw scanner bytes only and rejects untrusted expectation structure", () => {
  const textRaw = inputs();
  textRaw.rawOsv = textRaw.rawOsv.toString("utf8");
  assert.throws(
    () => deriveScannerSecurityEvidence(textRaw),
    /OSV raw output must be a nonempty Buffer/u,
  );

  const extraToolClaim = inputs();
  extraToolClaim.expectations.tools.osv.callerReportedFindings = 0;
  assert.throws(
    () => deriveScannerSecurityEvidence(extraToolClaim),
    /tools differs from the exact pinned contract/u,
  );
});
