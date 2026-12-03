/**
 * index.js — запуск сервера PixelForge.
 *
 * Переменные окружения (все необязательные):
 *   PORT              порт (по умолчанию 8080)
 *   DB_PATH           путь к файлу SQLite (по умолчанию data/pixelforge.db)
 *   ADMIN_EMAIL, ADMIN_PASSWORD  создать первого администратора, если его ещё нет
 *   COOKIE_SECURE=1   ставить флаг Secure на cookie (за HTTPS-прокси)
 *   MAX_BODY_MB       максимальный размер тела запроса (по умолчанию 12)
 *   RATE_LIMIT_MAX    попыток входа/регистрации за 15 минут с одного IP (по умолчанию 20)
 *   LOG=1             печатать журнал запросов
 */
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { ensureAdmin } from './users.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

export function loadConfig(overrides = {}) {
  return {
    port: Number(env.PORT) || 8080,
    dbPath: env.DB_PATH || join(ROOT, 'data', 'pixelforge.db'),
    cookieSecure: env.COOKIE_SECURE === '1',
    maxBody: (Number(env.MAX_BODY_MB) || 12) * 1024 * 1024,
    rateLimitMax: Number(env.RATE_LIMIT_MAX) || 20,
    maxProjectsPerUser: 100,
    adminEmail: env.ADMIN_EMAIL,
    adminPassword: env.ADMIN_PASSWORD,
    log: env.LOG === '1',
    ...overrides,
  };
}

/** Запустить сервер; используется и тестами. Возвращает { server, db, config }. */
export async function start(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config.dbPath);
  if (await ensureAdmin(db, config)) console.log(`Создан администратор ${config.adminEmail}`);
  const server = createServer(createApp({ db, config }));
  await new Promise((resolve) => server.listen(config.port, resolve));
  return { server, db, config };
}

// Запуск из командной строки: node server/index.js
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, config } = await start();
  console.log(`PixelForge: http://localhost:${server.address().port}  (БД: ${config.dbPath})`);
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
