'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const client = require('../lib/client');
const { startMiddleware } = require('../lib/middleware');

const FAKE = path.join(__dirname, 'fixtures', 'fake-middleware.js');

test('pairing returns a cookie and projects API works', async () => {
  const runtime = await startMiddleware({ command: process.execPath, args: [FAKE] });
  try {
    const cookie = await client.pair(runtime.baseUrl, runtime.token);
    assert.match(cookie, /^agoralar_session=/);

    const empty = await client.listProjects(runtime.baseUrl, cookie);
    assert.deepEqual(empty.projects, []);

    const created = await client.addProject(runtime.baseUrl, cookie, '/tmp/notes');
    assert.equal(created.path, '/tmp/notes');
    assert.equal((await client.listProjects(runtime.baseUrl, cookie)).projects.length, 1);

    const touched = await client.touchProject(runtime.baseUrl, cookie, created.id);
    assert.equal(touched.id, created.id);
  } finally {
    await runtime.stop();
  }
});

test('pairing rejects a wrong token', async () => {
  const runtime = await startMiddleware({ command: process.execPath, args: [FAKE] });
  try {
    await assert.rejects(client.pair(runtime.baseUrl, 'wrong'), /pairing failed/);
  } finally {
    await runtime.stop();
  }
});
