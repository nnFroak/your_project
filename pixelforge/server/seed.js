/**
 * seed.js — заполнение базы тестовыми данными: npm run seed
 *
 * Создаёт администратора, двух пользователей и несколько работ с миниатюрами.
 * Картинки генерируются кодом (простой PNG-кодировщик на zlib), чтобы не хранить файлы.
 * Повторный запуск безопасен: уже существующие пользователи пропускаются.
 *
 * Тестовые учётные записи (только для разработки!):
 *   admin@example.com / Admin12345   — администратор
 *   anna@example.com  / Anna12345    — пользователь
 *   ivan@example.com  / Ivan12345    — пользователь
 */
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createUser } from './users.js';
import { loadConfig } from './index.js';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** PNG (RGBA) размером w×h, цвет пикселя задаёт функция fn(x, y) -> [r, g, b, a]. */
export function makePng(w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // фильтр строки: нет
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fn(x, y);
      raw.set([r, g, b, a], y * (w * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8 бит на канал
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;

/** Простая «картина»: градиентное небо и круг-солнце. */
function artwork(w, h, sky, sun) {
  return makePng(w, h, (x, y) => {
    const t = y / h;
    const dx = x - w * 0.7;
    const dy = y - h * 0.3;
    if (dx * dx + dy * dy < (h * 0.18) ** 2) return [...sun, 255];
    return [Math.round(sky[0] * (1 - t) + 255 * t), Math.round(sky[1] * (1 - t) + 255 * t), Math.round(sky[2] * (1 - t) + 255 * t), 255];
  });
}

function projectJson(w, h, title, sky, sun) {
  return {
    app: 'PixelForge',
    version: 1,
    width: w,
    height: h,
    activeIndex: 0,
    layers: [{ name: title, visible: true, opacity: 1, blend: 'source-over', data: dataUrl(artwork(w, h, sky, sun)) }],
  };
}

export async function seed(db) {
  const users = [
    { email: 'admin@example.com', name: 'Администратор', password: 'Admin12345', role: 'admin' },
    { email: 'anna@example.com', name: 'Анна', password: 'Anna12345', role: 'user' },
    { email: 'ivan@example.com', name: 'Иван', password: 'Ivan12345', role: 'user' },
  ];
  const ids = {};
  for (const u of users) {
    const row = db.prepare('SELECT id FROM users WHERE email = ?').get(u.email);
    ids[u.email] = row ? row.id : await createUser(db, u);
  }
  const demo = [
    ['anna@example.com', 'Рассвет', [90, 140, 255], [255, 210, 70], 1],
    ['anna@example.com', 'Эскиз (черновик)', [120, 200, 160], [255, 140, 80], 0],
    ['ivan@example.com', 'Закат', [255, 120, 90], [255, 240, 150], 1],
  ];
  const exists = db.prepare('SELECT 1 FROM projects WHERE user_id = ? AND title = ?');
  const insert = db.prepare('INSERT INTO projects(user_id, title, width, height, data, thumbnail, is_public) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let added = 0;
  for (const [email, title, sky, sun, pub] of demo) {
    if (exists.get(ids[email], title)) continue;
    const data = projectJson(200, 150, title, sky, sun);
    insert.run(ids[email], title, 200, 150, JSON.stringify(data), dataUrl(artwork(80, 60, sky, sun)), pub);
    added++;
  }
  return { users: users.length, projectsAdded: added };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  console.log('Seed выполнен:', await seed(db), `(БД: ${config.dbPath})`);
}
