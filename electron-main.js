'use strict';

// Electron-оболочка AgoraLar: окно, диалоги папок и запуск middleware.
// Бизнес-логики здесь нет: проект добавляется в реестр через HTTP API.

const { app, BrowserWindow, dialog, ipcMain, Menu, screen, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Диагностика меню: без лога на Wayland невозможно понять, что именно
// происходит — «невидимо» и «скрыто» выглядят одинаково.
function log(line) {
  try {
    const base = process.env.XDG_CACHE_HOME
      ? path.join(process.env.XDG_CACHE_HOME, 'agoralar')
      : path.join(os.homedir(), '.cache', 'agoralar');
    fs.mkdirSync(base, { recursive: true });
    fs.appendFileSync(path.join(base, 'shell.log'), `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* лог не критичен для работы */
  }
}

// Wayland/Plasma: при необходимости можно принудительно уйти в XWayland —
// там меню-бар рисуется предсказуемо. По умолчанию платформа не меняется.
if (process.env.AGORALAR_OZONE) {
  app.commandLine.appendSwitch('ozone-platform', process.env.AGORALAR_OZONE);
}

const { startMiddleware } = require('./lib/middleware');
const client = require('./lib/client');
const { runCli } = require('./lib/cli');

let runtime = null;
let window = null;
let cookie = null;
let currentProjectId = null;
// Пока открыт нативный диалог, меню не пересобираем: на Wayland/Plasma
// setApplicationMenu во время модального окна оставляет окно без строки меню.
let dialogOpen = false;

async function withDialog(action) {
  dialogOpen = true;
  try {
    return await action();
  } finally {
    dialogOpen = false;
    restoreMenuBar('dialog');
  }
}

let nudging = false;

function nudgeLayout() {
  // Сдвиг размера на 1px заставляет Chromium пересчитать раскладку окна:
  // меню-бар, «потерянный» после диалога, перерисовывается. На Wayland это
  // ровно то, что человек делает руками «свернуть-развернуть».
  if (nudging || !window || window.isDestroyed()) return;
  nudging = true;
  const [width, height] = window.getSize();
  window.setSize(width, Math.max(240, height - 1));
  setImmediate(() => {
    if (window && !window.isDestroyed()) window.setSize(width, height);
    nudging = false;
  });
}

function restoreMenuBar(reason = '') {
  if (!window || window.isDestroyed()) return;
  const before = window.isMenuBarVisible();
  window.setAutoHideMenuBar(false);
  window.setMenuBarVisibility(true);
  const current = Menu.getApplicationMenu();
  if (current) window.setMenu(current);
  if (!before) nudgeLayout();
  log(
    `menu restore (${reason}): before=${before} now=${window.isMenuBarVisible()} ` +
      `focus=${window.isFocused()} platform=${process.platform}`,
  );
}

const TEMPLATES = ['obsidian-vault', 'video-archive', 'skill-tree', 'без шаблона'];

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
  currentProjectId = projectId;
  const url = await boot(projectId);
  if (window) await window.loadURL(url);
  await refreshMenu();
}

async function projects() {
  const data = await client.listProjects(runtime.baseUrl, cookie);
  return data.projects;
}

async function addProject(ownerWindow) {
  const picked = await withDialog(() => dialog.showOpenDialog(ownerWindow, {
    title: 'Добавить проект',
    properties: ['openDirectory', 'createDirectory'],
  }));
  if (picked.canceled || picked.filePaths.length === 0) return null;
  const record = await client.addProject(runtime.baseUrl, cookie, picked.filePaths[0]);
  await client.touchProject(runtime.baseUrl, cookie, record.id);
  await openProject(record.id);
  return record;
}

async function sources() {
  const data = await client.listSources(runtime.baseUrl, cookie);
  return data.sources;
}

function cli() {
  return middlewareCommand().command;
}

async function chooseTemplate(ownerWindow) {
  const picked = await withDialog(() => dialog.showMessageBox(ownerWindow, {
    type: 'question',
    title: 'Шаблон осей источника',
    message: 'Какой шаблон применить к источнику?',
    buttons: TEMPLATES,
    defaultId: 0,
    cancelId: TEMPLATES.length - 1,
  }));
  const name = TEMPLATES[picked.response];
  return name === 'без шаблона' ? null : name;
}

async function addSource(ownerWindow) {
  const picked = await withDialog(() => dialog.showOpenDialog(ownerWindow, {
    title: 'Добавить источник',
    properties: ['openDirectory'],
  }));
  if (picked.canceled || picked.filePaths.length === 0) return null;
  const template = await chooseTemplate(ownerWindow);
  const record = await client.addSource(runtime.baseUrl, cookie, picked.filePaths[0], {
    template,
  });
  await refreshMenu();
  return record;
}

async function scanSource(source) {
  if (!source.template) {
    throw new Error('у источника нет шаблона: добавьте его заново с шаблоном');
  }
  const { stdout, stderr } = await runCli(cli(), ['source', 'scan', source.id]);
  dialog.showMessageBox(window, {
    type: 'info',
    title: 'Скан источника',
    message: 'Источник проиндексирован',
    detail: (stdout || stderr).trim() || 'без вывода',
  });
}

async function importSource(source) {
  const answer = await withDialog(() => dialog.showMessageBox(window, {
    type: 'warning',
    title: 'Импортировать в проект',
    message: `Импортировать «${source.name}» в новый проект?`,
    detail:
      'После импорта папка-источник становится легаси: автоматической ' +
      'синхронизации не будет, данные проекта — единственная истина. ' +
      'В папке источника ничего не меняется.',
    buttons: ['Импортировать', 'Отмена'],
    defaultId: 0,
    cancelId: 1,
  }));
  if (answer.response !== 0) return null;
  const record = await client.importProject(runtime.baseUrl, cookie, source.id);
  await refreshMenu();
  await openProject(record.id);
  return record;
}

async function syncCurrentProject() {
  if (!currentProjectId) throw new Error('сначала откройте проект');
  const answer = await withDialog(() => dialog.showMessageBox(window, {
    type: 'warning',
    title: 'Синхронизировать проект',
    message: 'Догнать проект по источнику?',
    detail:
      'Будут перезаписаны данные модели данными источника. Правки, ' +
      'сделанные после импорта, могут быть потеряны. Сначала покажем план ' +
      '(dry run), запись — отдельным подтверждением.',
    buttons: ['Показать план', 'Отмена'],
    defaultId: 0,
    cancelId: 1,
  }));
  if (answer.response !== 0) return;
  const plan = await runCli(cli(), ['project', 'sync', currentProjectId]);
  const confirm = await withDialog(() => dialog.showMessageBox(window, {
    type: 'warning',
    title: 'Применить синхронизацию?',
    message: 'План получен',
    detail: (plan.stdout || '').trim().slice(-1500) || 'план пуст',
    buttons: ['Применить', 'Отмена'],
    defaultId: 1,
    cancelId: 1,
  }));
  if (confirm.response !== 0) return;
  const applied = await runCli(cli(), ['project', 'sync', currentProjectId, '--apply']);
  dialog.showMessageBox(window, {
    type: 'info',
    title: 'Синхронизация',
    message: 'Готово',
    detail: (applied.stdout || '').trim() || 'без вывода',
  });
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
        {
          label: 'Синхронизировать с источником (опасно)…',
          click: () => syncCurrentProject().catch(showError),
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
    {
      label: 'Источники',
      submenu: [
        {
          label: 'Добавить источник…',
          click: () => addSource(window).catch(showError),
        },
        { type: 'separator' },
        ...(globalThis.__sources || []).map((item) => ({
          label: `${item.name} — ${item.path}`,
          submenu: [
            {
              label: 'Сканировать',
              click: () => scanSource(item).catch(showError),
            },
            {
              label: 'Импортировать в проект…',
              enabled: Boolean(item.template),
              click: () => importSource(item).catch(showError),
            },
          ],
        })),
      ],
    },
    { role: 'viewMenu', label: 'Вид' },
    { role: 'help', label: 'Помощь' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function refreshMenu() {
  if (dialogOpen) return;
  try {
    globalThis.__projects = await projects();
  } catch {
    globalThis.__projects = [];
  }
  try {
    globalThis.__sources = await sources();
  } catch {
    globalThis.__sources = [];
  }
  buildMenu();
  restoreMenuBar('refresh');
}

function showError(error) {
  if (window) dialog.showErrorBox('AgoraLar', String(error && error.message ? error.message : error));
}

app.whenReady().then(async () => {
  log(
    `start: session=${process.env.XDG_SESSION_TYPE || '?'} ` +
      `wayland=${process.env.WAYLAND_DISPLAY || '-'} ozone=${process.env.AGORALAR_OZONE || 'default'} ` +
      `display=${JSON.stringify(screen.getAllDisplays().map((d) => d.size))}`,
  );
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
      autoHideMenuBar: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    // Фокус/разворачивание возвращают меню-бар после диалога: то же, что
    // человек делает вручную «свернуть-развернуть».
    window.on('focus', () => restoreMenuBar('focus'));
    window.on('restore', () => restoreMenuBar('restore'));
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
