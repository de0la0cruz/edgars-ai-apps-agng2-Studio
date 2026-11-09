import { loadCorpus17ReadingProtocol } from "./reading-protocol.js";

const loaded = loadCorpus17ReadingProtocol();
process.stdout.write(
  `reading protocol ${loaded.protocol.protocol_id}@${loaded.protocol.version} ${loaded.checksum}\n` +
    `prompt ${loaded.protocol.prompt_version}; source contract ${loaded.protocol.corpus_contract}\n`,
);
