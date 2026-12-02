'use strict';

// Запуск CLI middleware из shell: скан источника и синхронизация проекта.
// Это не бизнес-логика оболочки (ADR-0027), а оркестрация: флаги и тексты
// предупреждений живут в продукте, shell только вызывает и показывает вывод.

const { execFile } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

function runCli(command, args, options = {}) {
  const timeout = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, ...(options.env || {}) } },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message).trim();
          reject(new Error(detail || error.message));
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

module.exports = { runCli };
