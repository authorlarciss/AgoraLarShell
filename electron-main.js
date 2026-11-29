'use strict';

// Electron-оболочка AgoraLar: окно, диалоги папок и запуск middleware.
// Бизнес-логики здесь нет: проект добавляется в реестр через HTTP API.

const { app, BrowserWindow, dialog, ipcMain, Menu, session } = require('electron');
const path = require('node:path');

const { startMiddleware } = require('./lib/middleware');
const client = require('./lib/client');

let runtime = null;
let window = null;
let cookie = null;

function middlewareCommand() {
  const bundled = process.env.AGORALAR_BIN;
  const command = bundled || 'agoralar';
  return { command, args: ['serve', '--ready-json'] };
}

function uiDirectory() {
  // Пусто — middleware найдёт установленный agoralar-ui сам (ADR-0025).
  // Переменная нужна только для локальной сборки UI или отладки.
  const configured = process.env.AGORALAR_UI_DIR;
  return configured ? path.resolve(configured) : null;
}

async function boot(projectId = null) {
  const { command, args } = middlewareCommand();
  const fullArgs = [...args];
  if (projectId) fullArgs.push('--project', projectId);
  if (runtime) await runtime.stop();
  runtime = await startMiddleware({
    command,
    args: fullArgs,
    uiDir: uiDirectory(),
  });
  cookie = await client.pair(runtime.baseUrl, runtime.token);
  // Окно ходит своим сетевым стеком: cookie из Node-fetch нужно положить в
  // сессию Electron, иначе UI получит 401 на каждом запросе (ADR-0028).
  const value = cookie.split('=', 2)[1];
  await session.defaultSession.cookies.set({
    url: runtime.baseUrl,
    name: 'agoralar_session',
    value,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
  });
  return runtime.baseUrl;
}

async function openProject(projectId) {
  const url = await boot(projectId);
  if (window) await window.loadURL(url);
  await refreshMenu();
}

async function projects() {
  const data = await client.listProjects(runtime.baseUrl, cookie);
  return data.projects;
}

async function addProject(ownerWindow) {
  const picked = await dialog.showOpenDialog(ownerWindow, {
    title: 'Добавить проект',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (picked.canceled || picked.filePaths.length === 0) return null;
  const record = await client.addProject(runtime.baseUrl, cookie, picked.filePaths[0]);
  await client.touchProject(runtime.baseUrl, cookie, record.id);
  await openProject(record.id);
  return record;
}

function buildMenu() {
  const template = [
    {
      label: 'Проекты',
      submenu: [
        {
          label: 'Добавить папку…',
          click: () => addProject(window).catch(showError),
        },
        { type: 'separator' },
        ...(globalThis.__projects || []).map((item) => ({
          label: `${item.name} — ${item.path}`,
          enabled: item.exists,
          click: () => {
            client
              .touchProject(runtime.baseUrl, cookie, item.id)
              .then(() => openProject(item.id))
              .catch(showError);
          },
        })),
        { type: 'separator' },
        { role: 'quit', label: 'Выход' },
      ],
    },
    { role: 'viewMenu', label: 'Вид' },
    { role: 'help', label: 'Помощь' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function refreshMenu() {
  try {
    globalThis.__projects = await projects();
  } catch {
    globalThis.__projects = [];
  }
  buildMenu();
}

function showError(error) {
  if (window) dialog.showErrorBox('AgoraLar', String(error && error.message ? error.message : error));
}

app.whenReady().then(async () => {
  ipcMain.handle('agoralar:projects', () => projects());
  ipcMain.handle('agoralar:add-project', () => addProject(window));
  try {
    let baseUrl = await boot();
    // Если в реестре есть проекты — сразу открываем последний: иначе UI
    // запустится в пустом хранилище и «объектов не найдено» (ADR-0029).
    const known = await projects().catch(() => []);
    const last = known.find((item) => item.exists);
    if (last) baseUrl = await boot(last.id);
    window = new BrowserWindow({
      width: 1200,
      height: 800,
      title: 'AgoraLar',
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    window.webContents.on('did-fail-load', (_event, code, description) => {
      showError(new Error(`UI не загрузился: ${description} (${code})`));
    });
    await window.loadURL(baseUrl);
    await refreshMenu();
  } catch (error) {
    showError(error);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (runtime) runtime.stop();
  app.quit();
});

module.exports = { boot, middlewareCommand, uiDirectory };
