const assert = require('node:assert/strict');
const { test } = require('node:test');
const { checkLiveness } = require('./healthcheck.cjs');

test('liveness only checks local /health/live with the configured port and a timeout', async (t) => {
  const port = process.env.PORT;
  process.env.PORT = '4123';
  t.after(() => {
    if (port === undefined) delete process.env.PORT;
    else process.env.PORT = port;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:4123/health/live');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, 'error');
    return Response.json({ status: 'up' });
  });
  await checkLiveness();
  assert.equal(fetch.mock.callCount(), 1);
});

for (const [name, response] of [
  ['HTTP failure', () => Response.json({ status: 'up' }, { status: 503 })],
  ['down body', () => Response.json({ status: 'down' })],
  ['missing status', () => Response.json({})],
  ['invalid JSON', () => new Response('not JSON')],
]) {
  test(`liveness rejects ${name}`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => response());
    await assert.rejects(checkLiveness());
  });
}

test('liveness rejects a connection failure', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('connection refused'); });
  await assert.rejects(checkLiveness(), /connection refused/);
});
