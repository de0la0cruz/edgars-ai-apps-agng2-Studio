import net from "node:net";
import { assertRoot, resultsStreamFor, streamFor } from "./constants.mjs";

const INCOMPLETE = Symbol("RESP_INCOMPLETE");

export class RedisProtocolError extends Error {}

export class RedisClient {
  constructor(socketPath, options = {}) {
    this.socketPath = socketPath;
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.streamMaxLen = options.streamMaxLen ?? 10_000;
  }

  command(args, timeoutMs = this.timeoutMs) {
    if (!Array.isArray(args) || args.length === 0) return Promise.reject(new Error("REDIS_COMMAND_EMPTY"));
    const payload = encodeCommand(args);
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ path: this.socketPath });
      let buffer = Buffer.alloc(0);
      let settled = false;
      const timer = setTimeout(() => finish(new Error("REDIS_COMMAND_TIMEOUT")), timeoutMs);
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        error ? reject(error) : resolve(value);
      };
      socket.once("error", finish);
      socket.once("connect", () => socket.write(payload));
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        try {
          const parsed = parseResp(buffer, 0);
          if (parsed.offset !== buffer.length) return finish(new Error("REDIS_TRAILING_BYTES"));
          finish(null, parsed.value);
        } catch (error) {
          if (error !== INCOMPLETE) finish(error);
        }
      });
    });
  }

  ping() { return this.command(["PING"]); }

  async ensureConsumerGroup(root, group = "sector9-workers") {
    assertRoot(root);
    try { await this.command(["XGROUP", "CREATE", streamFor(root), group, "0", "MKSTREAM"]); }
    catch (error) { if (!String(error.message).includes("BUSYGROUP")) throw error; }
  }

  async ensureResultConsumerGroup(root, group = "sector9-result-workers") {
    assertRoot(root);
    try { await this.command(["XGROUP", "CREATE", resultsStreamFor(root), group, "0", "MKSTREAM"]); }
    catch (error) { if (!String(error.message).includes("BUSYGROUP")) throw error; }
  }

  enqueue(root, record) {
    assertRoot(root);
    const fields = Object.entries(record).flatMap(([key, value]) => [key, String(value)]);
    return this.command(["XADD", streamFor(root), "MAXLEN", "~", String(this.streamMaxLen), "*", ...fields]);
  }

  enqueueResult(root, record) {
    assertRoot(root);
    const fields = Object.entries(record).flatMap(([key, value]) => [key, String(value)]);
    return this.command(["XADD", resultsStreamFor(root), "MAXLEN", "~", String(this.streamMaxLen), "*", ...fields]);
  }

  async readGroup(root, consumer, options = {}) {
    assertRoot(root);
    const group = options.group ?? "sector9-workers";
    const block = options.blockMs ?? 5_000;
    const count = options.count ?? 1;
    const reply = await this.command(["XREADGROUP", "GROUP", group, consumer, "COUNT", String(count), "BLOCK", String(block), "STREAMS", streamFor(root), ">"], block + 3_000);
    return decodeStreamReply(reply);
  }

  async readResultGroup(root, consumer, options = {}) {
    assertRoot(root);
    const group = options.group ?? "sector9-result-workers";
    const block = options.blockMs ?? 5_000;
    const count = options.count ?? 1;
    const reply = await this.command(["XREADGROUP", "GROUP", group, consumer, "COUNT", String(count), "BLOCK", String(block), "STREAMS", resultsStreamFor(root), ">"], block + 3_000);
    return decodeStreamReply(reply);
  }

  ack(root, entryId, group = "sector9-workers") {
    return this.command(["XACK", streamFor(root), group, entryId]);
  }

  ackResult(root, entryId, group = "sector9-result-workers") {
    return this.command(["XACK", resultsStreamFor(root), group, entryId]);
  }

  async claimDelivery(taskId, envelopeSha256, ttlSeconds) {
    const key = `sector9:delivery:${taskId}`;
    const value = JSON.stringify({ envelopeSha256 });
    const response = await this.command(["SET", key, value, "NX", "EX", String(ttlSeconds)]);
    return response === "OK";
  }

  async claimResultDelivery(taskId, resultEnvelopeSha256, ttlSeconds) {
    const key = `sector9:result-delivery:${taskId}:${resultEnvelopeSha256}`;
    return (await this.command(["SET", key, "claimed", "NX", "EX", String(ttlSeconds)])) === "OK";
  }

  releaseDelivery(taskId, envelopeSha256) {
    const key = `sector9:delivery:${taskId}`;
    const expected = JSON.stringify({ envelopeSha256 });
    return this.command(["EVAL", "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", "1", key, expected]);
  }

  releaseResultDelivery(taskId, resultEnvelopeSha256) {
    const key = `sector9:result-delivery:${taskId}:${resultEnvelopeSha256}`;
    return this.command(["EVAL", "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", "1", key, "claimed"]);
  }

  async claimRootSlot(root, taskId, ttlSeconds) {
    assertRoot(root);
    return (await this.command(["SET", `sector9:root-slot:${root}`, taskId, "NX", "EX", String(ttlSeconds)])) === "OK";
  }

  getRootSlot(root) {
    assertRoot(root);
    return this.command(["GET", `sector9:root-slot:${root}`]);
  }

  releaseRootSlot(root, expectedValue) {
    assertRoot(root);
    if (typeof expectedValue !== "string" || !expectedValue) throw new Error("ROOT_SLOT_EXPECTED_VALUE_REQUIRED");
    return this.command(["EVAL", "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", "1", `sector9:root-slot:${root}`, expectedValue]);
  }

  async consumeHourlyBudget(root, maximum) {
    assertRoot(root);
    const hour = new Date().toISOString().slice(0, 13);
    const key = `sector9:rate:${root}:${hour}`;
    const count = await this.command(["INCR", key]);
    if (count === 1) await this.command(["EXPIRE", key, "7200"]);
    return count <= maximum;
  }

  setJson(key, value, ttlSeconds = null) {
    const args = ["SET", key, JSON.stringify(value)];
    if (ttlSeconds !== null) args.push("EX", String(ttlSeconds));
    return this.command(args);
  }

  async getJson(key) {
    const value = await this.command(["GET", key]);
    return value === null ? null : JSON.parse(value);
  }
}

export function encodeCommand(args) {
  const chunks = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const bytes = Buffer.isBuffer(arg) ? arg : Buffer.from(String(arg));
    chunks.push(Buffer.from(`$${bytes.length}\r\n`), bytes, Buffer.from("\r\n"));
  }
  return Buffer.concat(chunks);
}

export function parseResp(buffer, offset = 0) {
  if (offset >= buffer.length) throw INCOMPLETE;
  const marker = String.fromCharCode(buffer[offset]);
  const line = () => {
    const end = buffer.indexOf("\r\n", offset + 1);
    if (end < 0) throw INCOMPLETE;
    return { text: buffer.subarray(offset + 1, end).toString(), next: end + 2 };
  };
  if (marker === "+" || marker === "-" || marker === ":") {
    const parsed = line();
    if (marker === "-") throw new RedisProtocolError(parsed.text);
    return { value: marker === ":" ? Number(parsed.text) : parsed.text, offset: parsed.next };
  }
  if (marker === "$" ) {
    const parsed = line();
    const length = Number(parsed.text);
    if (length === -1) return { value: null, offset: parsed.next };
    if (!Number.isInteger(length) || length < 0 || parsed.next + length + 2 > buffer.length) throw INCOMPLETE;
    const end = parsed.next + length;
    if (buffer[end] !== 13 || buffer[end + 1] !== 10) throw new Error("RESP_BULK_TERMINATOR_INVALID");
    return { value: buffer.subarray(parsed.next, end).toString(), offset: end + 2 };
  }
  if (marker === "*") {
    const parsed = line();
    const count = Number(parsed.text);
    if (count === -1) return { value: null, offset: parsed.next };
    if (!Number.isInteger(count) || count < 0) throw new Error("RESP_ARRAY_LENGTH_INVALID");
    const values = [];
    let cursor = parsed.next;
    for (let index = 0; index < count; index += 1) {
      const item = parseResp(buffer, cursor);
      values.push(item.value);
      cursor = item.offset;
    }
    return { value: values, offset: cursor };
  }
  throw new Error(`RESP_MARKER_UNSUPPORTED:${marker}`);
}

export function decodeStreamReply(reply) {
  if (reply === null) return [];
  if (!Array.isArray(reply)) throw new Error("REDIS_STREAM_REPLY_INVALID");
  const out = [];
  for (const stream of reply) {
    if (!Array.isArray(stream) || stream.length !== 2 || !Array.isArray(stream[1])) throw new Error("REDIS_STREAM_SHAPE_INVALID");
    for (const entry of stream[1]) {
      if (!Array.isArray(entry) || entry.length !== 2 || !Array.isArray(entry[1]) || entry[1].length % 2 !== 0) throw new Error("REDIS_STREAM_ENTRY_INVALID");
      const fields = {};
      for (let index = 0; index < entry[1].length; index += 2) fields[entry[1][index]] = entry[1][index + 1];
      out.push({ stream: stream[0], id: entry[0], fields });
    }
  }
  return out;
}
