#!__NODE_EXECUTABLE__
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { Socket } from "node:net";
import process from "node:process";
import { setInterval } from "node:timers";

const gate = new Socket({ fd: 3, readable: true, writable: true });
const lifetime = new Socket({ fd: 4, readable: true, writable: true });
const stoppedEvidence = new Socket({
  fd: 6,
  readable: true,
  writable: true,
  allowHalfOpen: true,
});
const mode = "__FIXTURE_MODE__";
let buffer = Buffer.alloc(0);
const lines = [];
const waiters = [];

gate.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const newline = buffer.indexOf(0x0a);
    if (newline < 0) return;
    const line = Buffer.from(buffer.subarray(0, newline));
    buffer = Buffer.from(buffer.subarray(newline + 1));
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else lines.push(line);
  }
});
gate.resume();
lifetime.resume();

if (mode.includes("ignore-sigterm")) {
  process.on("SIGTERM", () => undefined);
}
if (mode.includes("early-exit-zero")) {
  process.exit(0);
}

const readLine = async () => {
  if (lines.length > 0) return lines.shift();
  return new Promise((resolve) => waiters.push(resolve));
};
const write = (value) =>
  gate.write(`${typeof value === "string" ? value : JSON.stringify(value)}\n`);
const capsule = await readLine();
const digest = createHash("sha256").update(capsule).digest("hex");
const parsedCapsule = JSON.parse(capsule.toString("utf8"));
const stoppedMessage = (override = {}) => ({
  schemaVersion: "agng-aen-d1a-stopped-checkpoint-v1",
  kind: "agng.aen.d1a.stopped-checkpoint.v1",
  status: "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING",
  processPid: parsedCapsule.processPid,
  processIdentitySha256: parsedCapsule.processIdentitySha256,
  activationNonceSha256: parsedCapsule.nonce,
  capsuleSha256: digest,
  runtimeInstanceId: parsedCapsule.runtimeInstanceId,
  chainId: parsedCapsule.chainId,
  genesisSha256: parsedCapsule.genesisSha256,
  genesisAppHashSha256: parsedCapsule.genesisAppHashSha256,
  consensusPublicKeyFingerprintSha256: parsedCapsule.consensusPublicKeyFingerprintSha256,
  checkpoint: {
    height: 8,
    blockHashSha256: "6".repeat(64),
    appHashSha256: "7".repeat(64),
  },
  signingHrs: { height: 9, round: 0, step: 1 },
  transactionAuthority: "DISABLED",
  stoppedEvidenceAuthority: "NONE",
  activationAuthority: "NONE",
  ...override,
});
const canonicalStoppedEvidence = (override = {}) =>
  Buffer.from(`${JSON.stringify(stoppedMessage(override))}\n`, "utf8");
const collectStoppedAck = () =>
  new Promise((resolve, reject) => {
    let ack = Buffer.alloc(0);
    let ended = false;
    stoppedEvidence.on("data", (chunk) => {
      ack = Buffer.concat([ack, chunk]);
      if (ack.byteLength > 16 * 1024) reject(new Error("stopped ACK exceeded bound"));
    });
    stoppedEvidence.once("end", () => {
      ended = true;
      resolve(ack);
    });
    stoppedEvidence.once("close", () => {
      if (!ended) reject(new Error("stopped ACK closed without EOF"));
    });
    stoppedEvidence.once("error", reject);
    stoppedEvidence.resume();
  });
const assertStoppedAck = (frame, payload) => {
  if (
    frame.byteLength < 2 ||
    frame[frame.byteLength - 1] !== 0x0a ||
    frame.subarray(0, -1).includes(0x0a)
  ) {
    throw new Error("stopped ACK framing invalid");
  }
  const body = frame.subarray(0, -1);
  const messageBody = payload[payload.byteLength - 1] === 0x0a ? payload.subarray(0, -1) : payload;
  const expected = {
    schemaVersion: "agng-aen-d1a-stopped-checkpoint-ack-v1",
    kind: "agng.aen.d1a.stopped-checkpoint-ack.v1",
    status: "STOPPED_EVIDENCE_ACCEPTED_NONAUTHORIZING",
    canonicalMessageSha256: createHash("sha256").update(messageBody).digest("hex"),
    activationAuthority: "NONE",
  };
  if (!body.equals(Buffer.from(JSON.stringify(expected), "utf8"))) {
    throw new Error("stopped ACK identity invalid or replayed");
  }
};
const finishAfterEvidence = (payload, action = () => process.exit(0), delayMs = 0) => {
  globalThis.setTimeout(() => {
    void (async () => {
      const ack = collectStoppedAck();
      await new Promise((resolve, reject) =>
        stoppedEvidence.end(payload, (error) => (error ? reject(error) : resolve())),
      );
      const frame = await ack;
      assertStoppedAck(frame, payload);
      action();
    })().catch(() => undefined);
  }, delayMs);
};

if (mode === "stopped-early") {
  stoppedEvidence.end(canonicalStoppedEvidence());
}
const request = (phase, sequence, operationState, capsuleSha256 = digest) => ({
  schemaVersion: 2,
  kind: "agng.aen.d1a.signing-gate-request.v2",
  phase,
  sequence,
  capsuleSha256,
  operationState,
});
let stopHandled = false;

if (mode === "fd4-loss") {
  lifetime.destroy();
  setInterval(() => undefined, 1_000);
} else if (mode === "malformed") {
  write({ ...request("BEGIN", 1, "PENDING"), unexpected: true });
  setInterval(() => undefined, 1_000);
} else if (mode === "duplicate") {
  write(
    `{"schemaVersion":2,"kind":"agng.aen.d1a.signing-gate-request.v2","phase":"BEGIN","sequence":1,"sequence":1,"capsuleSha256":"${digest}","operationState":"PENDING"}`,
  );
  setInterval(() => undefined, 1_000);
} else if (mode === "wrong-digest") {
  write(request("BEGIN", 1, "PENDING", "f".repeat(64)));
  setInterval(() => undefined, 1_000);
} else if (mode === "end-first") {
  write(request("END", 1, "SUCCEEDED"));
  setInterval(() => undefined, 1_000);
} else {
  write(request("BEGIN", 1, "PENDING"));
  const firstResponse = JSON.parse((await readLine()).toString("utf8"));
  if (firstResponse.status === "STOPPING") {
    stopHandled = true;
    finishAfterEvidence(canonicalStoppedEvidence());
    setInterval(() => undefined, 1_000);
  } else if (mode === "replay") {
    write(request("BEGIN", 1, "PENDING"));
    setInterval(() => undefined, 1_000);
  } else if (mode === "timeout" || mode === "stop-after-granted") {
    setInterval(() => undefined, 1_000);
  } else {
    write(request("END", 1, "SUCCEEDED"));
    await readLine();
    write(request("BEGIN", 2, "PENDING"));
    await readLine();
    write(request("END", 2, "FAILED"));
    await readLine();
    if (mode.includes("early-zero-at-stop-boundary")) {
      process.exit(0);
    }
    setInterval(() => undefined, 1_000);
  }
}

if (!mode.includes("retain-after-lifetime")) {
  const requestedStop = async () => {
    if (stopHandled) return;
    stopHandled = true;
    if (mode === "stop-after-granted") {
      write(request("END", 1, "SUCCEEDED"));
      await readLine();
      finishAfterEvidence(canonicalStoppedEvidence());
      return;
    }
    if (mode === "stopped-none") {
      process.exit(0);
    }
    if (mode === "stopped-after-exit") {
      const writer = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import fs from "node:fs";setTimeout(()=>{fs.writeFileSync(3,Buffer.from(${JSON.stringify(canonicalStoppedEvidence().toString("base64"))},"base64"));process.exit(0)},80)`,
        ],
        {
          cwd: "/",
          detached: false,
          env: {},
          stdio: ["ignore", "ignore", "ignore", stoppedEvidence],
        },
      );
      writer.unref();
      process.exit(0);
    }
    if (mode === "stopped-short") {
      finishAfterEvidence(Buffer.from("{}\n", "utf8"));
      return;
    }
    if (mode === "stopped-truncated") {
      finishAfterEvidence(canonicalStoppedEvidence().subarray(0, -10));
      return;
    }
    if (mode === "stopped-oversized") {
      finishAfterEvidence(Buffer.alloc(4097, 0x61));
      return;
    }
    if (mode === "stopped-trailing") {
      finishAfterEvidence(Buffer.concat([canonicalStoppedEvidence(), Buffer.from("x")]));
      return;
    }
    if (mode === "stopped-duplicate") {
      const valid = canonicalStoppedEvidence().subarray(0, -2).toString("utf8");
      finishAfterEvidence(
        Buffer.from(`${valid},"processPid":${parsedCapsule.processPid}}\n`, "utf8"),
      );
      return;
    }
    const mutations = {
      "stopped-wrong-process": { processPid: parsedCapsule.processPid + 1 },
      "stopped-wrong-process-identity": { processIdentitySha256: "0".repeat(64) },
      "stopped-wrong-chain": { chainId: "agng-aen-devnet-other" },
      "stopped-wrong-genesis": { genesisSha256: "0".repeat(64) },
      "stopped-wrong-genesis-app": { genesisAppHashSha256: "0".repeat(64) },
      "stopped-wrong-runtime": { runtimeInstanceId: "0".repeat(64) },
      "stopped-wrong-fingerprint": {
        consensusPublicKeyFingerprintSha256: "0".repeat(64),
      },
      "stopped-replayed-nonce": { activationNonceSha256: "0".repeat(64) },
      "stopped-replayed-capsule": { capsuleSha256: "0".repeat(64) },
      "stopped-stale-checkpoint": {
        checkpoint: {
          height: 7,
          blockHashSha256: "6".repeat(64),
          appHashSha256: "7".repeat(64),
        },
      },
      "stopped-initial": {
        checkpoint: {
          height: 0,
          blockHashSha256: "0".repeat(64),
          appHashSha256: parsedCapsule.genesisAppHashSha256,
        },
        signingHrs: { height: 0, round: 0, step: 0 },
      },
      "stopped-initial-wrong-app": {
        checkpoint: {
          height: 0,
          blockHashSha256: "0".repeat(64),
          appHashSha256: "0".repeat(64),
        },
        signingHrs: { height: 0, round: 0, step: 0 },
      },
      "stopped-same-height-nonprecommit": {
        signingHrs: { height: 8, round: 0, step: 2 },
      },
      "stopped-invalid-hrs": { signingHrs: { height: 7, round: -1, step: 4 } },
    };
    const payload = canonicalStoppedEvidence(mutations[mode] ?? {});
    if (mode.includes("requested-stop-delayed-clean")) {
      finishAfterEvidence(payload, () => process.exit(0), 150);
      return;
    }
    if (mode.includes("requested-stop-nonzero")) {
      finishAfterEvidence(payload, () => process.exit(7));
      return;
    }
    if (mode.includes("requested-stop-signaled")) {
      finishAfterEvidence(payload, () => process.kill(process.pid, "SIGTERM"));
      return;
    }
    finishAfterEvidence(payload);
  };
  lifetime.once("end", requestedStop);
  lifetime.once("close", requestedStop);
}
