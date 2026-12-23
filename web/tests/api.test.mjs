import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import handler, { handleBridge } from '../api/bridge.js';
import { BridgeError } from '../server/bridge.mjs';
import { serve } from '../local.mjs';

const sample = { source: 'A private sentence.' };
const result = { title: 'Handoff', model: 'gemma4:31b', items: [] };
const token = 'sk-test_only_not_real';
const origin = 'https://bridge.example';

function exchange(headers = {}, body = sample) {
  const req = Object.assign(Readable.from([]), {
    method: 'POST', url: '/api/bridge', body,
    headers: { host: 'bridge.example', origin, 'content-type': 'application/json', ...headers },
  });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    end(data) { this.data = data; this.writableEnded = true; },
  });
  return { req, res };
}

test('hosted route defaults to Gemma and never caches private material', async () => {
  for (const body of [sample, JSON.stringify(sample), Buffer.from(JSON.stringify(sample))]) {
    const { req, res } = exchange({}, body);
    await handleBridge(req, res, { generate(input, opts) {
      assert.deepEqual(input, sample);
      assert.equal(opts.provider, 'ollama');
      assert.equal(opts.apiKey, '');
      assert.ok(opts.signal instanceof AbortSignal);
      return result;
    } });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['Cache-Control'], /no-store/);
    assert.deepEqual(JSON.parse(res.data), result);
  }
});

test('personal keys are used only with explicit OpenAI and errors disclose no private fields', async () => {
  const { req, res } = exchange({ 'x-bridge-provider': 'openai', authorization: 'Bearer ' + token });
  let received;
  await handleBridge(req, res, { generate(_input, opts) {
    received = opts;
    throw Error(token + sample.source);
  } });
  assert.equal(received.apiKey, token);
  assert.equal(received.provider, 'openai');
  assert.equal(res.statusCode, 500);
  assert.ok(!res.data.includes(token) && !res.data.includes(sample.source));
  const limited = exchange();
  await handleBridge(limited.req, limited.res, { generate() { throw new BridgeError(429, 'Limit reached.'); } });
  assert.equal(limited.res.statusCode, 429);
  assert.deepEqual(JSON.parse(limited.res.data), { error: 'Limit reached.' });
});

test('invalid inputs fail before generation', async () => {
  for (const [status, headers, body] of [
    [403, { origin: 'http://bridge.example' }], [403, { 'sec-fetch-site': 'same-site' }],
    [415, { 'content-type': 'text/plain' }], [413, { 'content-length': '150000' }],
    [413, {}, { source: '語'.repeat(50000) }], [400, {}, '{'], [400, {}, Buffer.from([0xff])],
    [400, {}, { ...sample, model: 'other' }], [400, {}, { source: ' ' }], [400, {}, { source: 42 }],
    [400, { authorization: 'Bearer ' + token }], [401, { 'x-bridge-provider': 'openai' }],
    [400, { 'x-bridge-provider': 'other' }],
  ]) {
    const { req, res } = exchange(headers, body);
    await handleBridge(req, res, { generate: assert.fail });
    assert.equal(res.statusCode, status);
    assert.match(res.headers['Cache-Control'], /no-store/);
    assert.ok(JSON.parse(res.data).error);
  }
  const { req, res } = exchange();
  req.method = 'GET';
  await handler(req, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'POST');
});

test('closing the connection cancels work without writing another response', async () => {
  const { req, res } = exchange();
  let signal;
  await handleBridge(req, res, { generate(_input, opts) {
    signal = opts.signal;
    res.emit('close');
    throw Error('aborted');
  } });
  assert.equal(signal.aborted, true);
  assert.equal(res.data, undefined);
});

async function local(url, { method = 'GET', chunks = [], headers } = {}) {
  const { req, res } = exchange({ host: '127.0.0.1:4382', origin: 'http://127.0.0.1:4382', ...headers });
  const stream = Object.assign(Readable.from(chunks), {
    url, method, headers: req.headers, socket: { localPort: 4382 },
  });
  await serve(stream, res, (input) => {
    assert.deepEqual(input, sample);
    return result;
  });
  return res;
}

test('loopback server accepts chunked JSON, enforces origin, host and byte limits', async () => {
  const method = 'POST';
  const raw = Buffer.from(JSON.stringify(sample));
  const good = await local('/api/bridge', { method, chunks: [raw.subarray(0, 4), raw.subarray(4)] });
  assert.deepEqual(JSON.parse(good.data), result);
  assert.equal((await local('/api/bridge', { method, chunks: [Buffer.alloc(140000)] })).statusCode, 413);
  assert.equal((await local('/api/bridge', { method, headers: { origin } })).statusCode, 403);
  assert.equal((await local('/', { headers: { host: 'bridge.example' } })).statusCode, 403);
});

test('local server serves only public assets with matching content types', async () => {
  const js = await local('/formats.mjs?v=1');
  assert.equal(js.headers['Content-Type'], 'text/javascript');
  assert.equal(js.data.byteLength, js.headers['Content-Length']);
  const head = await local('/formats.mjs', { method: 'HEAD' });
  assert.equal(head.headers['Content-Length'], js.data.byteLength);
  assert.equal(head.data, undefined);
  for (const path of ['/../local.mjs', '/%2e%2e/local.mjs', '/server/bridge.mjs', '/.env', '/package.json']) {
    assert.equal((await local(path)).statusCode, 404);
  }
});
