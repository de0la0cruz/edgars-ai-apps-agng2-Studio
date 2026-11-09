import { constants, openSync, fstatSync, readFileSync, closeSync } from 'node:fs';

export const ENDPOINT = 'http://127.0.0.1:8787/bridge/mcp';
export const TOKEN = '/Users/edgardelacruz/Desktop/GbotAR0/state/wf/mcp.bearer';
export const CHANNELS = Object.freeze({
  read_cursor_ping: 'grok_to_cursor', read_from_cursor: 'cursor_to_grok',
});
export class WatchError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function readBearer(file = TOKEN) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600 || st.size > 4096)
      throw new WatchError('BEARER_NOT_PRIVATE_REGULAR_FILE');
    const token = readFileSync(fd, 'utf8').trim();
    if (!token || /[\r\n]/.test(token)) throw new WatchError('BEARER_INVALID');
    return token;
  } finally { closeSync(fd); }
}

// Only two read tools. No arbitrary tool, URL, bearer export, shell, or write API.
export class BridgeClient {
  constructor({ fetchFn = fetch, tokenReader = readBearer, timeoutMs = 8000 } = {}) {
    this.fetchFn = fetchFn; this.tokenReader = tokenReader; this.timeoutMs = timeoutMs;
    this.session = null; this.id = 0; this.protocol = '2025-03-26';
  }
  async rpc(method, params, notification = false) {
    if (!['initialize', 'notifications/initialized', 'tools/call'].includes(method) ||
        (method === 'tools/call' && (!Object.hasOwn(CHANNELS, params?.name) || Object.keys(params.arguments ?? {}).length)) ||
        notification !== (method === 'notifications/initialized')) throw new WatchError('RPC_NOT_ALLOWED');
    const id = notification ? undefined : ++this.id;
    let response;
    try {
      const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        authorization: `Bearer ${this.tokenReader()}` };
      if (this.session) {
        headers['mcp-session-id'] = this.session;
        headers['mcp-protocol-version'] = this.protocol;
      }
      response = await this.fetchFn(ENDPOINT, { method: 'POST', redirect: 'error', headers,
        body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params }),
        signal: AbortSignal.timeout(this.timeoutMs) });
      if (!response.ok) {
        if (response.status === 404) this.session = null;
        throw new WatchError(`MCP_HTTP_${response.status}`);
      }
      const session = response.headers.get('mcp-session-id');
      if (session) {
        if (!/^[A-Za-z0-9_-]{1,200}$/.test(session)) throw new WatchError('MCP_SESSION_INVALID');
        this.session = session;
      }
      if (notification) { await response.body?.cancel(); return null; }
      const reader = response.body.getReader();
      const decoder = new TextDecoder(); let buffer = ''; let bytes = 0;
      const sse = response.headers.get('content-type')?.includes('text/event-stream');
      try {
        while (true) {
          const { value, done } = await reader.read();
          bytes += value?.byteLength ?? 0;
          if (bytes > 1024 * 1024) throw new WatchError('MCP_RESPONSE_TOO_LARGE');
          buffer += decoder.decode(value, { stream: !done });
          if (sse) {
            buffer = buffer.replace(/\r\n/g, '\n');
            let end;
            while ((end = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
              const data = frame.split('\n').filter(x => x.startsWith('data:')).map(x => x.slice(5).trimStart()).join('\n');
              if (!data) continue;
              const rpc = JSON.parse(data);
              if (rpc.id === id) return this.result(rpc);
            }
          } else if (done) {
            const rpc = JSON.parse(buffer);
            if (rpc.id !== id) throw new WatchError('MCP_RESPONSE_ID_MISMATCH');
            return this.result(rpc);
          }
          if (done) throw new WatchError('MCP_RESPONSE_MISSING');
        }
      } finally { await reader.cancel().catch(() => {}); }
    } catch (error) {
      if (error instanceof WatchError) throw error;
      // Never serialize exception messages that might contain credentials or remote bodies.
      throw new WatchError('MCP_TRANSPORT_OR_PARSE_ERROR');
    }
  }
  result(rpc) {
    if (rpc.jsonrpc !== '2.0' || rpc.error || !('result' in rpc)) throw new WatchError('MCP_RPC_ERROR');
    return rpc.result;
  }
  async connect() {
    const result = await this.rpc('initialize', { protocolVersion: this.protocol, capabilities: {},
      clientInfo: { name: 'g0-ping-observer-no-execution', version: '1.0.0' } });
    if (!this.session || !['2024-11-05', '2025-03-26', '2025-06-18'].includes(result.protocolVersion))
      throw new WatchError('MCP_INITIALIZE_MISMATCH');
    this.protocol = result.protocolVersion;
    await this.rpc('notifications/initialized', {}, true);
  }
  async read(tool) {
    if (!Object.hasOwn(CHANNELS, tool)) throw new WatchError('READ_TOOL_NOT_ALLOWED');
    if (!this.session) await this.connect();
    const result = await this.rpc('tools/call', { name: tool, arguments: {} });
    if (result.isError) throw new WatchError('MCP_TOOL_ERROR');
    let value = result.structuredContent;
    if (!value) {
      try { value = JSON.parse(result.content.find(x => x.type === 'text').text); }
      catch { throw new WatchError('PING_RESULT_INVALID'); }
    }
    if (value.direction !== CHANNELS[tool]) throw new WatchError('PING_DIRECTION_MISMATCH');
    if (value.ok === false && value.code === 'PING_FILE_ABSENT') return null;
    if (value.ok !== true || value.code !== 'PING_FILE_OK' || typeof value.message !== 'string' || !Array.isArray(value.lines) ||
        value.lines.some(x => typeof x !== 'string') || value.lines.length > 24)
      throw new WatchError('PING_RESULT_INVALID');
    return value;
  }
}
