import http from 'node:http';
import { pathToFileURL } from 'node:url';

// Standalone read-only consensus gateway. No filesystem, key, SDK or corpus access.
const ROUTES = Object.freeze({
  '/health': [], '/status': [], '/genesis': [], '/abci_info': [],
  '/commit': ['height'], '/block': ['height'], '/header': ['height'],
  '/validators': ['height', 'page', 'per_page'],
});
// JSON-RPC method names matching the GET allowlist (CometBFT light HTTP provider POSTs these).
const RPC_METHODS = Object.freeze({
  health: [], status: [], genesis: [], abci_info: [],
  commit: ['height'], block: ['height'], header: ['height'],
  validators: ['height', 'page', 'per_page'],
});
const MAX_INT64 = 9223372036854775807n;
const MAX_POST_BYTES = 4096;

function assertPositiveIntLike(value, { max = MAX_INT64, cap = null } = {}) {
  let n;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 1) throw Error('param_denied');
    n = BigInt(value);
  } else if (typeof value === 'string') {
    if (!/^[1-9][0-9]{0,18}$/.test(value)) throw Error('param_denied');
    n = BigInt(value);
  } else {
    throw Error('param_denied');
  }
  if (n > max || (cap !== null && n > BigInt(cap))) throw Error('param_denied');
  return n;
}

export function allowedTarget(method, raw, headers = {}) {
  if (method !== 'GET' || !raw || raw.length > 1024) throw Error('request_denied');
  if (headers['transfer-encoding'] !== undefined ||
      (headers['content-length'] !== undefined && headers['content-length'] !== '0') ||
      headers.upgrade !== undefined || headers.expect !== undefined) throw Error('body_denied');
  const [path, query, ...extra] = raw.split('?');
  if (!Object.hasOwn(ROUTES, path) || extra.length || /[^\x21-\x7e]|[#\\]/.test(raw)) throw Error('route_denied');
  // Reject encoded keys, duplicate parameters and ambiguous spellings, not just normalized URL paths.
  const params = new URLSearchParams(query ?? '');
  const names = new Set();
  for (const [key, value] of params) {
    if (!ROUTES[path].includes(key) || names.has(key) || !/^[1-9][0-9]{0,18}$/.test(value)) throw Error('query_denied');
    names.add(key);
    const n = BigInt(value);
    if (n > MAX_INT64 || (key === 'per_page' && n > 100n) || (key === 'page' && n > 1000n)) throw Error('query_denied');
  }
  if (query !== undefined && (!query || params.toString() !== query)) throw Error('query_denied');
  return path + (query ? `?${query}` : '');
}

export function allowedJsonRpcPost(rawUrl, headers, bodyBuf) {
  if (!rawUrl || rawUrl.length > 1024) throw Error('request_denied');
  const [path, query, ...extra] = rawUrl.split('?');
  if (path !== '/' || query !== undefined || extra.length || /[^\x21-\x7e]|[#\\]/.test(rawUrl)) throw Error('route_denied');
  if (headers.upgrade !== undefined || headers.expect !== undefined) throw Error('body_denied');
  const te = headers['transfer-encoding'];
  if (te !== undefined && te !== 'identity') throw Error('body_denied');
  if (!Buffer.isBuffer(bodyBuf) || bodyBuf.length === 0 || bodyBuf.length > MAX_POST_BYTES) throw Error('body_denied');
  let json;
  try { json = JSON.parse(bodyBuf.toString('utf8')); }
  catch { throw Error('json_denied'); }
  if (Array.isArray(json) || json === null || typeof json !== 'object') throw Error('batch_denied');
  if (json.jsonrpc !== '2.0') throw Error('jsonrpc_denied');
  if (!Object.hasOwn(json, 'id')) throw Error('id_denied');
  const id = json.id;
  if (!(typeof id === 'string' || typeof id === 'number' || id === null)) throw Error('id_denied');
  if (typeof id === 'number' && !Number.isInteger(id)) throw Error('id_denied');
  if (typeof id === 'string' && (id.length === 0 || id.length > 128 || /[^\x20-\x7e]/.test(id))) throw Error('id_denied');
  if (typeof json.method !== 'string' || !Object.hasOwn(RPC_METHODS, json.method)) throw Error('method_denied');
  const allowed = RPC_METHODS[json.method];
  let params = json.params;
  if (params === undefined || params === null) params = {};
  if (Array.isArray(params) || typeof params !== 'object') throw Error('params_denied');
  const keys = Object.keys(params);
  if (keys.length > allowed.length) throw Error('params_denied');
  for (const key of keys) {
    if (!allowed.includes(key)) throw Error('params_denied');
    const value = params[key];
    // CometBFT may omit height (latest) by null; reject that — light client uses explicit heights.
    if (key === 'height') assertPositiveIntLike(value);
    else if (key === 'page') assertPositiveIntLike(value, { cap: 1000 });
    else if (key === 'per_page') assertPositiveIntLike(value, { cap: 100 });
    else throw Error('params_denied');
  }
  // Rebuild canonical body so upstream never sees extra whitespace attacks as semantic change — keep original bytes if already canonical enough; use original bodyBuf after validation.
  return bodyBuf;
}

export function createGateway({ rpcPort = 26657, timeoutMs = 3000,
  maxBytes = 2 * 1024 * 1024, maxInflight = 4, burst = 40, rate = 10 } = {}) {
  if (!Number.isInteger(rpcPort) || rpcPort < 1024 || rpcPort > 65535) throw Error('invalid_rpc_port');
  let active = 0;
  let tokens = burst;
  let last = performance.now();
  const server = http.createServer({ maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    const reject = (code) => {
      res.writeHead(code, { Connection: 'close' });
      res.end(JSON.stringify({ error: code === 403 ? 'read_only_allowlist' : 'gateway_unavailable' }));
    };
    const takeToken = () => {
      const now = performance.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
      last = now;
      if (active >= maxInflight || tokens < 1) return false;
      tokens -= 1;
      active += 1;
      return true;
    };
    const proxy = (upstreamMethod, upstreamPath, upstreamBody) => {
      if (!takeToken()) { reject(429); return; }
      let finished = false;
      const upstream = http.request({ hostname: '127.0.0.1', port: rpcPort, path: upstreamPath,
        method: upstreamMethod, agent: false,
        headers: {
          Accept: 'application/json',
          Connection: 'close',
          ...(upstreamBody ? {
            'Content-Type': 'application/json',
            'Content-Length': String(upstreamBody.length),
          } : {}),
        } });
      const finish = (code, body) => {
        if (finished) return;
        finished = true;
        active -= 1;
        clearTimeout(deadline);
        upstream.destroy();
        if (res.destroyed) return;
        if (code !== 200) { reject(code); return; }
        res.writeHead(200);
        res.end(body);
      };
      const deadline = setTimeout(() => finish(504), timeoutMs);
      upstream.on('error', () => finish(502));
      res.on('close', () => { if (!finished) finish(502); });
      upstream.on('response', (response) => {
        if (response.statusCode !== 200 || response.headers['content-encoding'] ||
            !/^application\/json(?:;|$)/i.test(response.headers['content-type'] ?? '')) {
          finish(502); return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) { finish(502); return; }
          chunks.push(chunk);
        });
        response.on('error', () => finish(502));
        response.on('end', () => {
          if (finished) return;
          const body = Buffer.concat(chunks);
          try {
            const json = JSON.parse(body.toString('utf8'));
            if (json.jsonrpc !== '2.0' || !Object.hasOwn(json, 'result') || Object.hasOwn(json, 'error')) throw Error('not_result');
          } catch { finish(502); return; }
          finish(200, body);
        });
      });
      if (upstreamBody) upstream.end(upstreamBody);
      else upstream.end();
    };

    if (req.method === 'GET') {
      let target;
      try { target = allowedTarget(req.method, req.url, req.headers); }
      catch { reject(403); return; }
      proxy('GET', target, null);
      return;
    }

    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      let denied = false;
      req.on('data', (chunk) => {
        if (denied) return;
        size += chunk.length;
        if (size > MAX_POST_BYTES) {
          denied = true;
          reject(403);
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('error', () => { if (!denied) { denied = true; reject(403); } });
      req.on('end', () => {
        if (denied) return;
        try {
          const body = Buffer.concat(chunks);
          allowedJsonRpcPost(req.url, req.headers, body);
          proxy('POST', '/', body);
        } catch {
          reject(403);
        }
      });
      return;
    }

    reject(403);
  });
  server.headersTimeout = 5000;
  server.requestTimeout = 5000;
  server.keepAliveTimeout = 1000;
  server.maxConnections = 32;
  server.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));
  server.on('connect', (_req, socket) => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));
  server.on('checkContinue', (_req, res) => res.writeHead(403, { Connection: 'close' }).end());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) throw Error('no_arguments_allowed');
  const server = createGateway();
  server.listen(8790, '127.0.0.1', () => console.log('READ_ONLY_GATEWAY loopback=127.0.0.1:8790 upstream=127.0.0.1:26657'));
  server.on('error', () => { console.error('GATEWAY_LISTENER_FAILURE'); process.exitCode = 1; });
  const stop = () => { server.close(); server.closeAllConnections(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
