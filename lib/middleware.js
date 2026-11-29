'use strict';

// Запуск middleware дочерним процессом: порт и токен — случайные, порт
// приходит JSON-строкой в stdout, дальше ждём /health (ADR-0028).

const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

const READY_TIMEOUT_MS = 15000;

function randomToken() {
  return randomBytes(24).toString('hex');
}

function parseReady(line) {
  try {
    const payload = JSON.parse(line);
    if (payload && Number.isInteger(payload.port) && payload.port > 0) {
      return payload;
    }
  } catch {
    return null;
  }
  return null;
}

async function waitHealthy(baseUrl, timeoutMs = READY_TIMEOUT_MS) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return true;
    } catch {
      /* сервер ещё не поднялся */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`middleware did not answer /health in ${timeoutMs} ms`);
}

function startMiddleware(options) {
  const {
    command,
    args = [],
    env = {},
    uiDir = null,
    cwd = undefined,
    timeoutMs = READY_TIMEOUT_MS,
  } = options;
  const token = randomToken();
  const argv = [...args, '--host', '127.0.0.1', '--port', '0', '--token', token, '--session-auth'];
  if (uiDir) argv.push('--ui', uiDir);

  const child = spawn(command, argv, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const ready = new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      reject(new Error('middleware did not report its port'));
    }, timeoutMs);
    const cleanup = () => clearTimeout(timer);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        const payload = parseReady(line);
        if (payload) {
          cleanup();
          resolve({ ...payload, token, child });
          return;
        }
        index = buffer.indexOf('\n');
      }
    });
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('exit', (code) => {
      cleanup();
      reject(new Error(`middleware exited before ready (code ${code})`));
    });
  });

  return ready.then(async ({ port, token: readyToken, child: running }) => {
    const baseUrl = `http://127.0.0.1:${port}`;
    await waitHealthy(baseUrl, timeoutMs);
    return {
      baseUrl,
      token: readyToken,
      child: running,
      async stop() {
        if (!running.killed) running.kill('SIGTERM');
        await new Promise((resolve) => {
          running.once('exit', resolve);
          setTimeout(resolve, 2000);
        });
      },
    };
  });
}

module.exports = { parseReady, randomToken, startMiddleware, waitHealthy };
