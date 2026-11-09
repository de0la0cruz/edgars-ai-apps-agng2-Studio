import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { allowedTarget, allowedJsonRpcPost, createGateway } from './gateway.mjs';

test('strict positive read allowlist and bounded pagination', () => {
  for (const path of ['/health', '/status', '/genesis', '/abci_info', '/commit', '/block', '/header', '/validators',
    '/commit?height=1', '/block?height=1', '/header?height=1', '/header?height=9223372036854775807', '/validators?height=1&page=1&per_page=100']) {
    assert.equal(allowedTarget('GET', path), path);
  }
});

test('all write, body, encoded, traversal, duplicate and ambiguous GET targets fail closed', () => {
  for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE']) {
    assert.throws(() => allowedTarget(method, '/status'), method);
  }
  assert.throws(() => allowedTarget('POST', '/status'));
  for (const path of ['/', '/broadcast_tx_commit', '/broadcast_tx_sync', '/broadcast_tx_async', '/check_tx',
    '/unsafe_flush_mempool', '/dial_peers', '/subscribe', '/websocket', '/unconfirmed_txs', '/abci_query',
    '/status/', '//status', '/%73tatus', '/a/../status', 'http://127.0.0.1:26657/status',
    '/status?method=broadcast_tx_commit', '/status?tx=1', '/status?x=1', '/status#x',
    '/commit?height=1&height=2', '/header?height=1&height=2', '/commit?height=0', '/commit?height=-1', '/commit?height=01',
    '/commit?height=1e4', '/commit?height=9223372036854775808', '/commit?height=%31',
    '/commit?%68eight=1', '/commit?height=1&', '/commit?height=1;', '/commit?height=1?x=1',
    '/commit?height=1\n', '/status?', '/status\\x', '/validators?page=1001', '/validators?per_page=101',
    '/commit?height=' + '1'.repeat(2000)]) {
    assert.throws(() => allowedTarget('GET', path), path);
  }
  for (const headers of [{'content-length':'1'}, {'transfer-encoding':'chunked'}, {upgrade:'websocket'}, {expect:'100-continue'}]) {
    assert.throws(() => allowedTarget('GET', '/status', headers));
  }
});

test('JSON-RPC POST allowlist accepts LC methods and rejects tx/admin/batch', () => {
  const ok = (obj) => allowedJsonRpcPost('/', {}, Buffer.from(JSON.stringify(obj)));
  ok({jsonrpc:'2.0', id:1, method:'status', params:{}});
  ok({jsonrpc:'2.0', id:1, method:'commit', params:{height:60183}});
  ok({jsonrpc:'2.0', id:'a', method:'validators', params:{height:'1', page:1, per_page:100}});
  ok({jsonrpc:'2.0', id:null, method:'header', params:{height:1}});
  ok({jsonrpc:'2.0', id:1, method:'block', params:{height:1}});
  ok({jsonrpc:'2.0', id:1, method:'genesis'});
  ok({jsonrpc:'2.0', id:1, method:'abci_info', params:null});
  ok({jsonrpc:'2.0', id:1, method:'health', params:{}});
  for (const bad of [
    {jsonrpc:'2.0', id:1, method:'broadcast_tx_commit', params:{tx:'AA=='}},
    {jsonrpc:'2.0', id:1, method:'broadcast_tx_sync', params:{tx:'AA=='}},
    {jsonrpc:'2.0', id:1, method:'check_tx', params:{tx:'AA=='}},
    {jsonrpc:'2.0', id:1, method:'abci_query', params:{path:'/a', data:''}},
    {jsonrpc:'2.0', id:1, method:'dial_peers', params:{}},
    {jsonrpc:'2.0', id:1, method:'subscribe', params:{}},
    {jsonrpc:'2.0', id:1, method:'status', params:{x:1}},
    {jsonrpc:'2.0', id:1, method:'commit', params:{height:0}},
    {jsonrpc:'2.0', id:1, method:'commit', params:{height:-1}},
    {jsonrpc:'2.0', id:1, method:'commit', params:{height:'01'}},
    {jsonrpc:'2.0', id:1, method:'validators', params:{per_page:101}},
    {jsonrpc:'1.0', id:1, method:'status', params:{}},
    {jsonrpc:'2.0', method:'status', params:{}},
  ]) assert.throws(() => ok(bad));
  assert.throws(() => allowedJsonRpcPost('/', {}, Buffer.from('[{"jsonrpc":"2.0","id":1,"method":"status","params":{}}]')));
  assert.throws(() => allowedJsonRpcPost('/status', {}, Buffer.from('{"jsonrpc":"2.0","id":1,"method":"status","params":{}}')));
  assert.throws(() => allowedJsonRpcPost('/?x=1', {}, Buffer.from('{"jsonrpc":"2.0","id":1,"method":"status","params":{}}')));
  assert.throws(() => allowedJsonRpcPost('/', {upgrade:'websocket'}, Buffer.from('{"jsonrpc":"2.0","id":1,"method":"status","params":{}}')));
});

async function fixture(t, responder, options = {}) {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const parts=[]; req.on('data', b=>parts.push(b));
    req.on('end', () => { seen.push({url:req.url, method:req.method, headers:req.headers, body:Buffer.concat(parts).toString()}); responder(req, res, Buffer.concat(parts)); });
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const gateway = createGateway({rpcPort:upstream.address().port, ...options});
  gateway.listen(0, '127.0.0.1'); await once(gateway, 'listening');
  t.after(() => { gateway.closeAllConnections(); gateway.close(); upstream.closeAllConnections(); upstream.close(); });
  return {port:gateway.address().port, seen};
}
function request(port, path, method='GET', headers={}, body=null) {
  return new Promise((resolve, reject) => {
    const req = http.request({host:'127.0.0.1', port, path, method, headers}, res => {
      const parts = []; res.on('data', b=>parts.push(b));
      res.on('end', ()=>resolve({status:res.statusCode, body:Buffer.concat(parts).toString(), headers:res.headers}));
    });
    req.on('error', reject);
    if (body) req.end(body); else req.end();
  });
}
const result = (_req, res) => res.writeHead(200, {'content-type':'application/json'}).end('{"jsonrpc":"2.0","id":-1,"result":{}}');

test('proxy forwards only allowlisted GET, never client secrets/headers or unsafe method', async t => {
  const f = await fixture(t, result);
  const ok = await request(f.port, '/commit?height=2', 'GET', {Authorization:'fixture-secret', Cookie:'fixture-cookie', 'X-Forwarded-Host':'attacker.invalid'});
  assert.equal(ok.status,200); assert.equal(ok.headers['cache-control'],'no-store');
  assert.equal(f.seen[0].url,'/commit?height=2');
  assert.equal(f.seen[0].headers.authorization,undefined); assert.equal(f.seen[0].headers.cookie,undefined);
  assert.equal(f.seen[0].headers['x-forwarded-host'],undefined);
  for (const path of ['/broadcast_tx_sync?tx=1', '/status?method=check_tx', '/%73tatus']) assert.equal((await request(f.port,path)).status,403);
  assert.equal(f.seen.length,1);
});

test('proxy forwards allowlisted JSON-RPC POST and denies broadcast POST', async t => {
  const f = await fixture(t, result);
  const body = Buffer.from(JSON.stringify({jsonrpc:'2.0', id:1, method:'commit', params:{height:60183}}));
  const ok = await request(f.port, '/', 'POST', {'Content-Type':'application/json', Authorization:'fixture-secret'}, body);
  assert.equal(ok.status, 200);
  assert.equal(f.seen[0].method, 'POST');
  assert.equal(f.seen[0].url, '/');
  assert.equal(f.seen[0].headers.authorization, undefined);
  assert.match(f.seen[0].body, /"method":"commit"/);
  const deny = await request(f.port, '/', 'POST', {'Content-Type':'application/json'},
    Buffer.from(JSON.stringify({jsonrpc:'2.0', id:1, method:'broadcast_tx_commit', params:{tx:'AA=='}})));
  assert.equal(deny.status, 403);
  assert.equal(f.seen.length, 1);
});

test('redirects, non JSON, error responses and oversize responses are not forwarded', async t => {
  for (const responder of [(_q,r)=>r.writeHead(302,{location:'http://example.invalid'}).end(),
    (_q,r)=>r.writeHead(200,{'content-type':'text/html'}).end('secret error'),
    (_q,r)=>r.writeHead(200,{'content-type':'application/json'}).end('{bad'),
    (_q,r)=>r.writeHead(200,{'content-type':'application/json'}).end('{"jsonrpc":"2.0","error":{"message":"private"}}'),
    (_q,r)=>r.writeHead(200,{'content-type':'application/json'}).end('x'.repeat(500))]) {
    const f=await fixture(t,responder,{maxBytes:200});
    const out=await request(f.port,'/status'); assert.equal(out.status,502); assert.ok(!out.body.includes('private'));
  }
});

test('timeout, concurrency and rate caps bound upstream load', async t => {
  const f=await fixture(t,()=>{}, {timeoutMs:100, maxInflight:1});
  const first=request(f.port,'/status');
  await new Promise(r=>setTimeout(r,25));
  assert.equal((await request(f.port,'/status')).status,429);
  assert.equal((await first).status,504);
  const low=await fixture(t,result,{burst:1, rate:0});
  assert.equal((await request(low.port,'/status')).status,200);
  assert.equal((await request(low.port,'/status')).status,429); assert.equal(low.seen.length,1);
});

test('websocket and CONNECT cannot tunnel to upstream', async t => {
  const f=await fixture(t,result);
  for (const raw of ['GET /status HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    'CONNECT 127.0.0.1:26657 HTTP/1.1\r\nHost: localhost\r\n\r\n']) {
    const socket=net.connect(f.port,'127.0.0.1'); await once(socket,'connect');
    socket.write(raw); const [bytes]=await once(socket,'data'); assert.match(bytes.toString(),/^HTTP\/1.1 403/); socket.destroy();
  }
  assert.equal(f.seen.length,0);
});
