import { loadRegexLibrarySuiteRegistry } from "./library.js";
import { loadOntologyDatabase } from "./loader.js";
import { RegexOntology } from "./ontology.js";
import { loadDefaultSourceFolderOverlays } from "./source-folder.js";
import { auditedCorpusSourceContract, loadSourceBoundaryExtension } from "./terminology.js";

const loaded = loadOntologyDatabase();
const ontology = new RegexOntology(loaded);
const { database } = loaded;
process.stdout.write(
  `${database.canonical_system_name} (${database.canonical_acronym})\n` +
    `checksum ${loaded.checksum}\n` +
    `${database.counts.comprehensive_unique_terms} base terms across ${Object.keys(database.categories).length} categories\n` +
    `${ontology.overlays.length} calibration overlay(s), ${ontology.terminologyComponents.length} terminology component(s)\n`,
);
for (const component of ontology.terminologyComponentIdentities) {
  process.stdout.write(
    `${component.kind} ${component.id}@${component.version} ${component.checksum}\n`,
  );
}
process.stdout.write(`runtime checksum ${ontology.runtimeChecksum}\n`);
const sourceFolder = loadDefaultSourceFolderOverlays(loaded.path);
for (const overlay of sourceFolder) {
  process.stdout.write(
    `source-folder ${overlay.overlay.overlay_id}@${overlay.overlay.overlay_version} ${overlay.checksum} (${overlay.overlay.file_count} files, ${overlay.overlay.terms.length} terms)\n`,
  );
}
const sourceBoundary = loadSourceBoundaryExtension();
process.stdout.write(
  `source boundary ${sourceBoundary.extension.extension_id}@${sourceBoundary.extension.version} ${sourceBoundary.checksum}\n` +
    `archived C01-C18 contract ${sourceBoundary.extension.extended_contract.contract_id} (${auditedCorpusSourceContract().length} sources, not live pin)\n`,
);
const library = loadRegexLibrarySuiteRegistry(loaded.path);
process.stdout.write(
  `library ${library.registry.registry_id}@${library.registry.registry_version} ${library.checksum} (historical foundation snapshot: ${library.registry.live_foundation.file_count} files; not an archive limit)\n` +
    `shared source ${library.sourceArchive.contract.root_relative_path} (open-ended; ${library.sourceArchive.checksum}; indexing coverage not inferred)\n` +
    `archived history ${library.archivePath} (${library.registry.archived_history.status})\n` +
    `load ${library.registry.load.function} from ${library.registry.load.module}\n`,
);
