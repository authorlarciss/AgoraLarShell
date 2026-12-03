# AgoraLar Shell

Electron-оболочка [AgoraLar](https://github.com/authorlarciss/AgoraLar):
окно, переключатель проектов и запуск middleware. Пользовательский вход —
`agoralar`; middleware остаётся отдельным пакетом (ADR-0027).

## Что делает shell

- запускает `agoralar serve --ready-json --port 0 --token … --session-auth
  --ui <agoralar-ui>`, читает порт из JSON-строки и ждёт `/health`;
- обменивает токен на HttpOnly cookie через `POST /api/v1/pair` и дальше
  работает по cookie (ADR-0028);
- открывает окно с UI, добавляет проекты через диалог папки и реестр
  `/api/v1/projects` (ADR-0029), помечает открытие (`touch`).

В папке проекта ничего не создаётся: данные живут в
`~/.local/share/agoralar/projects/<id>/`.

## Разработка

```bash
npm install            # Electron (для запуска окна)
AGORALAR_BIN=$(command -v agoralar) npm start
# UI не передаём: middleware сам находит установленный agoralar-ui
# (entry point agoralar.ui). AGORALAR_UI_DIR нужен только для локальной сборки UI.
npm run check          # синтаксис + node --test на фейковом middleware
```

`AGORALAR_BIN` и `AGORALAR_UI_DIR` — пути для разработки; в дистрибутиве
бинарь и UI лежат внутри пакета.

## 0.2.0: источники и импорт

Меню оболочки повторяет модель продукта (ADR-0046):

- **Источники → Добавить источник…** — системный диалог папки и выбор
  шаблона осей (`obsidian-vault`, `video-archive`, `skill-tree`);
- **Источники → <имя> → Сканировать** — `agoralar source scan` (индекс в
  кэш, вывод в окне);
- **Источники → <имя> → Импортировать в проект…** — предупреждение
  «источник становится легаси» и только потом импорт;
- **Проекты → Синхронизировать с источником (опасно)…** — сначала план
  (dry run), затем отдельное подтверждение `--apply`.

Скан и синхронизация вызывают CLI middleware (`lib/cli.js`): флаги и тексты
живут в продукте, оболочка только оркестрирует запуск (ADR-0027).

## Упаковка: AppImage с Electron (ADR-0031)

```bash
# middleware-архив берётся из релиза продукта (уже проверенный)
curl -LO https://github.com/authorlarciss/AgoraLar/releases/download/v0.86.0/agoralar-0.86.0-linux.tar.zst
npm install
scripts/build_appimage.sh agoralar-0.86.0-linux.tar.zst
# → dist/agoralar-app-0.2.0-x86_64.AppImage (~181 МБ: Chromium внутри)
```

Скрипт собирает AppDir (`usr/lib/agoralar-shell` + `usr/share/agoralar-X`),
кладёт `AppRun` с `AGORALAR_BIN` на внутренний middleware и **сам себя
проверяет** без дисплея: распаковка AppImage, `agoralar --help`,
`electron --version`. Окно проверяется человеком: headless-раннер GUI не
поднимает.

## Меню на Wayland

Строка меню (Проекты/Источники/Вид) иногда исчезает после системного диалога:
Chromium не перерисовывает меню-бар, пока не изменится раскладка окна.
`restoreMenuBar()` переустанавливает меню и, если оно было невидимо, смещает
размер окна на 1px — это заставляет перерисовать меню-бар.

Диагностика пишется в `~/.cache/agoralar/shell.log` (платформа, состояние
меню до/после). Если проблема остаётся, можно уйти в XWayland:

```bash
AGORALAR_OZONE=x11 ./agoralar-app-X.Y.Z-x86_64.AppImage
```

## Статус

0.2.0: окно, запуск middleware, pairing по cookie, проекты, источники,
импорт, синхронизация-опция, AppImage. Дальше: PKGBUILD `agoralar-app`
(после AUR), CI-сборка AppImage на теге.
