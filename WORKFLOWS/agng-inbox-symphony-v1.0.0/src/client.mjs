import { createConnection } from "node:net";
import { canonicalLine } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";

export function requestSocket(socketPath, request, maximumBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.once("connect", () => socket.write(canonicalLine(request)));
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > maximumBytes) { socket.destroy(); reject(new Error("RESPONSE_TOO_LARGE")); }
    });
    socket.once("error", reject);
    socket.once("end", () => {
      try {
        const response = parseStrictJson(buffer.trim(), "socket response");
        if (!response.ok) reject(new Error(response.error));
        else resolve(response.result);
      } catch (error) { reject(error); }
    });
  });
}
