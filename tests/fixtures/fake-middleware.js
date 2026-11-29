'use strict';
// Поддельный middleware для тестов shell: тот же контракт запуска и API.

const http = require('node:http');

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const token = arg('--token');
const projects = [];
let nextId = 1;

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const json = (status, payload, headers = {}) => {
    const body = JSON.stringify(payload);
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(body);
  };
  const cookie = (request.headers.cookie || '').split(';')[0];
  const authorized = cookie === 'agoralar_session=test-session';

  if (url.pathname === '/health') return json(200, { ok: true });
  if (url.pathname === '/api/v1/pair' && request.method === 'POST') {
    if (request.headers.authorization !== `Bearer ${token}`) return json(401, { error: 'unauthorized' });
    return json(200, { paired: true }, {
      'Set-Cookie': 'agoralar_session=test-session; Path=/; SameSite=Strict; HttpOnly',
    });
  }
  if (!authorized) return json(401, { error: 'unauthorized' });
  if (url.pathname === '/api/v1/projects' && request.method === 'GET') {
    return json(200, { projects });
  }
  if (url.pathname === '/api/v1/projects' && request.method === 'POST') {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const payload = JSON.parse(body || '{}');
      const record = {
        id: String(nextId++),
        path: payload.path,
        name: payload.name || payload.path.split('/').pop(),
        last_opened: new Date().toISOString(),
        exists: true,
        data_dir: `/tmp/agoralar/${nextId}`,
      };
      projects.push(record);
      json(201, record);
    });
    return;
  }
  const touch = url.pathname.match(/^\/api\/v1\/projects\/([^/]+)\/touch$/);
  if (touch && request.method === 'POST') {
    const record = projects.find((item) => item.id === touch[1]);
    if (!record) return json(404, { error: 'not_found' });
    record.last_opened = new Date().toISOString();
    return json(200, record);
  }
  return json(404, { error: 'not_found' });
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n');
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
