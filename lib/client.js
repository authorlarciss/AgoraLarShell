'use strict';

// Клиент middleware для shell: pairing-cookie и реестр проектов (ADR-0028/0029).

function cookieFrom(response) {
  const raw = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  const first = raw.find((item) => item.startsWith('agoralar_session='));
  return first ? first.split(';', 1)[0] : null;
}

async function pair(baseUrl, token) {
  const response = await fetch(`${baseUrl}/api/v1/pair`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`pairing failed: HTTP ${response.status}`);
  const cookie = cookieFrom(response);
  if (!cookie) throw new Error('pairing did not set a session cookie');
  return cookie;
}

async function call(baseUrl, cookie, method, path, payload) {
  const headers = { Cookie: cookie };
  let body;
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error?.message || data.error || `HTTP ${response.status}`;
    throw new Error(String(message));
  }
  return data;
}

function listProjects(baseUrl, cookie) {
  return call(baseUrl, cookie, 'GET', '/api/v1/projects');
}

function addProject(baseUrl, cookie, path, name) {
  const payload = name ? { path, name } : { path };
  return call(baseUrl, cookie, 'POST', '/api/v1/projects', payload);
}

function touchProject(baseUrl, cookie, id) {
  return call(baseUrl, cookie, 'POST', `/api/v1/projects/${encodeURIComponent(id)}/touch`);
}

function listSources(baseUrl, cookie) {
  return call(baseUrl, cookie, 'GET', '/api/v1/folders');
}

function addSource(baseUrl, cookie, path, options = {}) {
  const payload = { path };
  if (options.name) payload.name = options.name;
  if (options.template) payload.template = options.template;
  return call(baseUrl, cookie, 'POST', '/api/v1/folders', payload);
}

function removeSource(baseUrl, cookie, id, deleteCache = false) {
  const suffix = deleteCache ? '?delete_cache=true' : '';
  return call(baseUrl, cookie, 'DELETE', `/api/v1/folders/${encodeURIComponent(id)}${suffix}`);
}

function importProject(baseUrl, cookie, sourceId, name) {
  const payload = { source_id: sourceId };
  if (name) payload.name = name;
  return call(baseUrl, cookie, 'POST', '/api/v1/projects/import', payload);
}

module.exports = {
  addProject,
  addSource,
  call,
  cookieFrom,
  importProject,
  listProjects,
  listSources,
  pair,
  removeSource,
  touchProject,
};
