import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  CANONICAL_SYFT_CREATED,
  CANONICAL_SYFT_DOCUMENT_NAMESPACE,
  canonicalizeSyftSpdx,
  deriveGitleaksProjection,
  deriveGovulncheckProjection,
  deriveOsvScannerProjection,
} from "../scripts/scanner-projections.mjs";

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const GO_PACKAGES = [
  { name: "github.com/cometbft/cometbft", version: "1.0.1" },
  { name: "golang.org/x/crypto", version: "0.53.0" },
];
const OSV_SOURCE_PATH = "/sealed/aen/node/go.mod";

function osvOptions(extra = {}) {
  return { expectedGoPackages: GO_PACKAGES, expectedSourcePath: OSV_SOURCE_PATH, ...extra };
}

function osvRaw({ vulnerable = false } = {}) {
  const packages = GO_PACKAGES.map((entry) => ({
    package: { ...entry, ecosystem: "Go" },
  }));
  if (vulnerable) {
    packages[0] = {
      package: { ...GO_PACKAGES[0], ecosystem: "Go" },
      vulnerabilities: [
        {
          schema_version: "1.7.3",
          id: "GO-2025-3442",
          modified: "2026-07-20T00:00:00Z",
          published: "2025-01-30T00:00:00Z",
          aliases: ["CVE-2025-24371"],
          related: [],
          summary: "fixture",
          details: "fixture",
          affected: [
            {
              package: {
                ecosystem: "Go",
                name: "github.com/cometbft/cometbft",
              },
              ecosystem_specific: {
                imports: [{ path: "github.com/cometbft/cometbft/rpc" }],
              },
            },
          ],
          references: [],
          database_specific: {},
        },
      ],
      groups: [
        {
          ids: ["GO-2025-3442"],
          aliases: ["CVE-2025-24371", "GO-2025-3442"],
          max_severity: "7.5",
        },
      ],
    };
  }
  return json({
    results: [
      {
        source: { path: OSV_SOURCE_PATH, type: "lockfile" },
        packages,
      },
    ],
    experimental_config: { licenses: { summary: false, allowlist: null } },
  });
}

test("OSV projection reconciles a nonempty exact Go package inventory", () => {
  const projection = deriveOsvScannerProjection(
    osvRaw(),
    osvOptions({ claimedCounts: { packageCount: 2, vulnerabilityCount: 0 } }),
  );
  assert.equal(projection.packageCount, 2);
  assert.equal(projection.vulnerabilityCount, 0);
  assert.deepEqual(projection.vulnerabilityIds, []);
});

test("OSV raw finding cannot be projected as zero", () => {
  assert.throws(
    () =>
      deriveOsvScannerProjection(
        osvRaw({ vulnerable: true }),
        osvOptions({ claimedCounts: { vulnerabilityCount: 0 } }),
      ),
    /AEN_D1A_OSV_RAW_INVALID.*differs from raw scanner output/u,
  );
  const projection = deriveOsvScannerProjection(osvRaw({ vulnerable: true }), osvOptions());
  assert.equal(projection.vulnerabilityCount, 1);
  assert.deepEqual(projection.vulnerabilityIds, ["GO-2025-3442"]);
  assert.deepEqual(projection.vulnerabilities, [
    {
      id: "GO-2025-3442",
      package: {
        ecosystem: "Go",
        name: "github.com/cometbft/cometbft",
        version: "1.0.1",
      },
      affectedImports: ["github.com/cometbft/cometbft/rpc"],
      severities: [],
    },
  ]);
});

test("OSV rejects empty, duplicate, mismatched, and unknown structures", () => {
  const empty = JSON.parse(osvRaw());
  empty.results = [];
  assert.throws(
    () => deriveOsvScannerProjection(json(empty), osvOptions()),
    /AEN_D1A_OSV_RAW_INVALID/u,
  );

  const duplicate = JSON.parse(osvRaw());
  duplicate.results[0].packages.push(duplicate.results[0].packages[0]);
  assert.throws(() => deriveOsvScannerProjection(json(duplicate), osvOptions()), /duplicated/u);

  assert.throws(
    () =>
      deriveOsvScannerProjection(osvRaw(), osvOptions({ expectedGoPackages: [GO_PACKAGES[0]] })),
    /inventory differs/u,
  );

  const unknown = JSON.parse(osvRaw());
  unknown.claimedClean = true;
  assert.throws(
    () => deriveOsvScannerProjection(json(unknown), osvOptions()),
    /keys are not exact/u,
  );
});

function govulnMessages({ finding = null } = {}) {
  const values = [
    {
      config: {
        protocol_version: "v1.0.0",
        scanner_name: "govulncheck",
        scanner_version: "v0.0.0",
        db: "file:///sealed/go-vulndb",
        db_last_modified: "2026-07-20T00:00:00Z",
        scan_level: "symbol",
        scan_mode: "binary",
      },
    },
    {
      SBOM: {
        go_version: "go1.25.12",
        modules: [
          { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
          { path: "github.com/cometbft/cometbft", version: "v1.0.1" },
          { path: "golang.org/x/crypto", version: "v0.53.0" },
          { path: "stdlib", version: "go1.25.12" },
        ],
        roots: ["github.com/de0la0cruz/agng-corpus-architect/aen/node"],
      },
    },
    { progress: { message: "Scanning your binary for known vulnerabilities..." } },
  ];
  if (finding) {
    values.push(
      {
        osv: {
          schema_version: "1.3.1",
          id: finding.osv,
          modified: "2026-07-20T00:00:00Z",
          published: "2026-07-19T00:00:00Z",
          summary: "fixture",
          details: "fixture",
          affected: [],
        },
      },
      { finding },
    );
  }
  return `${values.map((value) => JSON.stringify(value)).join("\n")}\n`;
}

const GOVULN_OPTIONS = {
  expectedScannerVersion: "v0.0.0",
  expectedDatabase: "file:///sealed/go-vulndb",
  expectedDatabaseModified: "2026-07-20T00:00:00Z",
  expectedGoVersion: "go1.25.12",
  expectedModules: [
    { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
    { path: "github.com/cometbft/cometbft", version: "v1.0.1" },
    { path: "golang.org/x/crypto", version: "v0.53.0" },
  ],
};

function govulnOptions(extra = {}) {
  return { ...GOVULN_OPTIONS, ...extra };
}

test("govulncheck projection derives exact binary symbol finding levels", () => {
  const raw = govulnMessages({
    finding: {
      osv: "GO-2026-5005",
      fixed_version: "v0.50.0",
      trace: [
        {
          module: "golang.org/x/crypto",
          version: "v0.53.0",
          package: "golang.org/x/crypto/ssh",
          function: "ParsePrivateKey",
        },
      ],
    },
  });
  const projection = deriveGovulncheckProjection(raw, govulnOptions());
  assert.equal(projection.findingCount, 1);
  assert.equal(projection.symbolFindingCount, 1);
  assert.equal(projection.moduleFindingCount, 0);
  assert.equal(projection.packageFindingCount, 0);
  assert.deepEqual(projection.osvIds, ["GO-2026-5005"]);

  assert.throws(
    () => deriveGovulncheckProjection(raw, govulnOptions({ claimedCounts: { findingCount: 0 } })),
    /AEN_D1A_GOVULNCHECK_RAW_INVALID.*differs from raw scanner output/u,
  );
});

test("govulncheck accepts a complete zero-finding stream", () => {
  const projection = deriveGovulncheckProjection(
    govulnMessages(),
    govulnOptions({ claimedCounts: { findingCount: 0, symbolFindingCount: 0 } }),
  );
  assert.equal(projection.findingCount, 0);
  assert.equal(projection.moduleCount, 4);
  assert.equal(projection.progressCount, 1);
});

test("govulncheck derives its SBOM inventory from the binary graph without weakening equality", () => {
  const projection = deriveGovulncheckProjection(govulnMessages(), govulnOptions());
  assert.deepEqual(projection.roots, ["github.com/de0la0cruz/agng-corpus-architect/aen/node"]);
  assert.deepEqual(projection.modules.at(-1), { path: "stdlib", version: "go1.25.12" });

  const withoutStdlib = govulnMessages().replace(',{"path":"stdlib","version":"go1.25.12"}', "");
  assert.throws(
    () => deriveGovulncheckProjection(withoutStdlib, govulnOptions()),
    /SBOM differs from the exact expected binary module inventory/u,
  );
});

test("govulncheck accepts identical repeated OSV records but rejects conflicts", () => {
  const finding = {
    osv: "GO-2026-5005",
    trace: [{ module: "golang.org/x/crypto", version: "v0.53.0" }],
  };
  const raw = govulnMessages({ finding }).trimEnd();
  const osvRecord = JSON.parse(raw.split("\n").at(-2));
  const repeated = `${raw}\n${JSON.stringify(osvRecord)}\n`;
  const projection = deriveGovulncheckProjection(repeated, govulnOptions());
  assert.equal(projection.osvEntryCount, 1);
  assert.equal(projection.findingCount, 1);

  osvRecord.osv.summary = "conflicting fixture";
  assert.throws(
    () => deriveGovulncheckProjection(`${raw}\n${JSON.stringify(osvRecord)}\n`, govulnOptions()),
    /conflicting duplicate records/u,
  );
});

test("govulncheck rejects duplicate findings, missing OSV, unknown and trailing input", () => {
  const finding = {
    osv: "GO-2026-5005",
    trace: [
      {
        module: "golang.org/x/crypto",
        package: "golang.org/x/crypto/ssh",
        function: "ParsePrivateKey",
      },
    ],
  };
  const duplicate = `${govulnMessages({ finding }).trimEnd()}\n${JSON.stringify({ finding })}\n`;
  assert.throws(() => deriveGovulncheckProjection(duplicate, govulnOptions()), /duplicated/u);

  const missingOsv = `${govulnMessages().trimEnd()}\n${JSON.stringify({ finding })}\n`;
  assert.throws(() => deriveGovulncheckProjection(missingOsv, govulnOptions()), /no matching OSV/u);

  const unknown = `${govulnMessages().trimEnd()}\n${JSON.stringify({ clean: true })}\n`;
  assert.throws(
    () => deriveGovulncheckProjection(unknown, govulnOptions()),
    /unknown or ambiguous/u,
  );

  assert.throws(
    () => deriveGovulncheckProjection(`${govulnMessages()}not-json`, govulnOptions()),
    /trailing or non-object/u,
  );
  assert.throws(
    () =>
      deriveGovulncheckProjection(`${govulnMessages()}"concealed-trailing-value"`, govulnOptions()),
    /trailing or non-object/u,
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

test("Gitleaks closure accepts only an exact empty array", () => {
  assert.deepEqual(deriveGitleaksProjection("[]\n"), {
    scanner: "gitleaks",
    findingCount: 0,
    fingerprints: [],
  });
  assert.throws(
    () => deriveGitleaksProjection(json([gitleaksFinding()])),
    /AEN_D1A_SECRET_FINDINGS/u,
  );
});

test("Gitleaks raw finding cannot be projected as zero or emitted unredacted", () => {
  assert.throws(
    () =>
      deriveGitleaksProjection(json([gitleaksFinding()]), {
        requireClean: false,
        claimedFindingCount: 0,
      }),
    /AEN_D1A_GITLEAKS_RAW_INVALID.*differs from raw scanner output/u,
  );
  const unredacted = gitleaksFinding();
  unredacted.Secret = "live-secret";
  assert.throws(
    () => deriveGitleaksProjection(json([unredacted]), { requireClean: false }),
    /not fully redacted/u,
  );
});

function syftSpdx() {
  return {
    SPDXID: "SPDXRef-DOCUMENT",
    spdxVersion: "SPDX-2.3",
    name: "aend",
    dataLicense: "CC0-1.0",
    documentNamespace: "https://anchore.com/syft/file/aend-12345678-1234-1234-1234-123456789abc",
    creationInfo: {
      licenseListVersion: "3.28",
      creators: ["Organization: Anchore, Inc", "Tool: syft-1.48.0"],
      created: "2026-07-20T20:04:44Z",
    },
    packages: [
      {
        SPDXID: "SPDXRef-Package-go-module-cometbft",
        name: "github.com/cometbft/cometbft",
        versionInfo: "v1.0.1",
        filesAnalyzed: false,
        licenseConcluded: "Apache-2.0",
        licenseDeclared: "Apache-2.0",
        copyrightText: "NOASSERTION",
        downloadLocation: "NOASSERTION",
        sourceInfo: "acquired from go module information",
        supplier: "NOASSERTION",
        externalRefs: [
          {
            referenceCategory: "PACKAGE-MANAGER",
            referenceType: "purl",
            referenceLocator: "pkg:golang/github.com/cometbft/cometbft@v1.0.1",
          },
        ],
        checksums: [
          {
            algorithm: "SHA256",
            checksumValue: "a".repeat(64),
          },
        ],
      },
    ],
    files: [
      {
        fileName: "aend",
        SPDXID: "SPDXRef-File-aend",
        checksums: [{ algorithm: "SHA256", checksumValue: "b".repeat(64) }],
      },
    ],
    hasExtractedLicensingInfos: [],
    relationships: [],
  };
}

const SYFT_OPTIONS = {
  expectedDocumentName: "aend",
  expectedBinarySha256: "b".repeat(64),
};

test("Syft SPDX canonicalization changes only timestamp and namespace", () => {
  const input = syftSpdx();
  const result = canonicalizeSyftSpdx(json(input), SYFT_OPTIONS);
  assert.equal(result.canonicalDocument.creationInfo.created, CANONICAL_SYFT_CREATED);
  assert.equal(result.canonicalDocument.documentNamespace, CANONICAL_SYFT_DOCUMENT_NAMESPACE);
  assert.equal(result.canonicalDocument.packages[0].name, input.packages[0].name);
  assert.equal(result.projection.packageCount, 1);
  assert.equal(result.projection.moduleCount, 1);
  assert.deepEqual(result.projection.modules, [
    {
      name: "github.com/cometbft/cometbft",
      version: "v1.0.1",
      spdxId: "SPDXRef-Package-go-module-cometbft",
      licenseConcluded: "Apache-2.0",
      licenseDeclared: "Apache-2.0",
      licenseInfoFromFiles: [],
    },
  ]);
  assert.deepEqual(result.projection.extractedLicenses, []);
  const repeated = canonicalizeSyftSpdx(result.canonicalJson, SYFT_OPTIONS);
  assert.equal(repeated.canonicalJson, result.canonicalJson);

  const reordered = Object.fromEntries(Object.entries(input).reverse());
  assert.equal(
    canonicalizeSyftSpdx(json(reordered), SYFT_OPTIONS).canonicalJson,
    result.canonicalJson,
  );
});

test("Syft SPDX reconciles every content-addressed LicenseRef and rejects orphans", () => {
  const input = syftSpdx();
  const text = "reviewed attribution fixture";
  const digest = createHash("sha256").update(text).digest("hex");
  input.packages[0].licenseConcluded = `Apache-2.0 AND LicenseRef-${digest}`;
  input.hasExtractedLicensingInfos = [
    {
      licenseId: `LicenseRef-${digest}`,
      extractedText: text,
      name: `sha256:${digest}`,
      seeAlsos: ["file://$GOPATH/pkg/mod/github.com/cometbft/cometbft@v1.0.1/NOTICE"],
    },
  ];
  const result = canonicalizeSyftSpdx(json(input), SYFT_OPTIONS);
  assert.deepEqual(result.projection.extractedLicenses, [
    {
      licenseId: `LicenseRef-${digest}`,
      textBytes: Buffer.byteLength(text),
      textSha256: digest,
      seeAlsos: ["file://$GOPATH/pkg/mod/github.com/cometbft/cometbft@v1.0.1/NOTICE"],
    },
  ]);

  const orphan = syftSpdx();
  orphan.hasExtractedLicensingInfos = input.hasExtractedLicensingInfos;
  assert.throws(
    () => canonicalizeSyftSpdx(json(orphan), SYFT_OPTIONS),
    /LicenseRef expressions and extracted license texts do not reconcile/u,
  );
  const missing = syftSpdx();
  missing.packages[0].licenseConcluded = `LicenseRef-${digest}`;
  assert.throws(
    () => canonicalizeSyftSpdx(json(missing), SYFT_OPTIONS),
    /LicenseRef expressions and extracted license texts do not reconcile/u,
  );
});

test("Syft SPDX rejects missing, unknown, and mismatched module structures", () => {
  const missing = syftSpdx();
  delete missing.creationInfo.created;
  assert.throws(
    () => canonicalizeSyftSpdx(json(missing), SYFT_OPTIONS),
    /creationInfo keys are not exact/u,
  );

  const unknown = syftSpdx();
  unknown.generatedByWrapper = true;
  assert.throws(
    () => canonicalizeSyftSpdx(json(unknown), SYFT_OPTIONS),
    /keys are not exact|missing or unknown keys/u,
  );

  // Minimal binaries (e.g. aen-process-probe) omit empty hasExtractedLicensingInfos.
  const omitExtracted = syftSpdx();
  delete omitExtracted.hasExtractedLicensingInfos;
  // Drop LicenseRefs so empty extracted inventory reconciles.
  for (const pkg of omitExtracted.packages) {
    pkg.licenseConcluded = "NOASSERTION";
    pkg.licenseDeclared = "NOASSERTION";
    pkg.licenseInfoFromFiles = ["NOASSERTION"];
  }
  const omitted = canonicalizeSyftSpdx(json(omitExtracted), SYFT_OPTIONS);
  assert.equal(omitted.projection.extractedLicenses.length, 0);

  const mismatch = syftSpdx();
  mismatch.packages[0].externalRefs[0].referenceLocator =
    "pkg:golang/github.com/cometbft/not-cometbft@v1.0.1";
  assert.throws(() => canonicalizeSyftSpdx(json(mismatch), SYFT_OPTIONS), /purl differs/u);

  const wrongCreator = syftSpdx();
  wrongCreator.creationInfo.creators[1] = "Tool: syft-1.48.1";
  assert.throws(
    () => canonicalizeSyftSpdx(json(wrongCreator), SYFT_OPTIONS),
    /creator identity differs/u,
  );

  const wrongBinary = syftSpdx();
  wrongBinary.files[0].checksums[0].checksumValue = "c".repeat(64);
  assert.throws(
    () => canonicalizeSyftSpdx(json(wrongBinary), SYFT_OPTIONS),
    /does not bind exactly one file/u,
  );
});
