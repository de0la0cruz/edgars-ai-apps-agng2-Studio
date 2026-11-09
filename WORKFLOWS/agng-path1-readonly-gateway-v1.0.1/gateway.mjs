import http from 'node:http';
import { pathToFileURL } from 'node:url';

// Standalone read-only consensus gateway. No filesystem, key, SDK or corpus access.
const ROUTES = Object.freeze({
  '/health': [], '/status': [], '/genesis': [], '/abci_info': [],
  '/commit': ['height'], '/block': ['height'], '/header': ['height'],
  '/validators': ['height', 'page', 'per_page'],
});
const MAX_INT64 = 9223372036854775807n;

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
    let target;
    try { target = allowedTarget(req.method, req.url, req.headers); }
    catch { reject(403); return; }
    const now = performance.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
    last = now;
    if (active >= maxInflight || tokens < 1) { reject(429); return; }
    tokens -= 1;
    active += 1;
    let finished = false;
    const upstream = http.get({ hostname: '127.0.0.1', port: rpcPort, path: target,
      method: 'GET', agent: false, headers: { Accept: 'application/json', Connection: 'close' } });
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
