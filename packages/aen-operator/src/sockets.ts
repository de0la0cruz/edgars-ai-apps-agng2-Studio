import { isIP } from "node:net";

import { failOperator } from "./errors.js";
import {
  LoopbackRouteSchema,
  LoopbackSocketSchema,
  type LoopbackRoute,
  type LoopbackSocket,
} from "./schemas.js";

export const SOCKET_DECLARATION_NONCLAIM =
  "A loopback declaration is configuration data only. It is not evidence of an actual listener, " +
  "PID/fd ownership, absence of wildcard or IPv6 exposure, or closure of the preflight-to-bind race.";

export function assertNumericLoopbackSocketDeclaration(input: unknown): LoopbackSocket {
  const parsed = LoopbackSocketSchema.safeParse(input);
  if (
    !parsed.success ||
    isIP(parsed.data.host) === 0 ||
    (parsed.data.host !== "127.0.0.1" && parsed.data.host !== "::1")
  ) {
    failOperator(
      "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
      "socket host must be exactly numeric 127.0.0.1 or ::1 with a valid nonzero port",
      parsed.success ? undefined : parsed.error,
    );
  }
  return parsed.data;
}

export function assertNumericLoopbackRouteDeclaration(input: unknown): LoopbackRoute {
  const parsed = LoopbackRouteSchema.safeParse(input);
  if (!parsed.success) {
    failOperator(
      "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
      "route must be a strict URL object",
      parsed.error,
    );
  }
  const url = new URL(parsed.data.url);
  const protocol = url.protocol.slice(0, -1);
  if (
    !["http", "https", "ws", "wss"].includes(protocol) ||
    (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]") ||
    url.port.length === 0 ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.hash.length > 0
  ) {
    failOperator(
      "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
      "route must use a numeric loopback host, explicit port, supported protocol, and no credentials or fragment",
    );
  }
  return parsed.data;
}
