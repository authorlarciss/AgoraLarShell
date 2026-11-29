'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { parseReady, startMiddleware } = require('../lib/middleware');

const FAKE = path.join(__dirname, 'fixtures', 'fake-middleware.js');

test('parseReady accepts a JSON line with a port', () => {
  assert.deepEqual(parseReady('{"port": 1234}'), { port: 1234 });
  assert.equal(parseReady('not json'), null);
  assert.equal(parseReady('{"port": 0}'), null);
});

test('middleware starts, reports a port and stops', async () => {
  const runtime = await startMiddleware({ command: process.execPath, args: [FAKE] });
  try {
    assert.match(runtime.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    const health = await fetch(`${runtime.baseUrl}/health`);
    assert.equal(health.status, 200);
  } finally {
    await runtime.stop();
  }
});

test('missing middleware fails fast', async () => {
  await assert.rejects(
    startMiddleware({ command: '/nope/never', timeoutMs: 1000 }),
    /exited before ready|ENOENT/,
  );
});
