/**
 * bench.mjs — замер времени отклика API (среднее, медиана, 95-й перцентиль).
 * Запуск: node --disable-warning=ExperimentalWarning tests/bench.mjs
 * Сервер поднимается внутри процесса, база — в памяти, клиент — fetch по настоящему HTTP.
 */
import { start } from '../server/index.js';
import { makePng } from '../server/seed.js';

const N = Number(process.env.N) || 200;
const { server } = await start({ port: 0, dbPath: ':memory:', rateLimitMax: 1e9 });
const base = `http://127.0.0.1:${server.address().port}`;
let cookie = '';

async function call(method, path, body) {
  const t0 = performance.now();
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'PixelForge', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const ms = performance.now() - t0;
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { ms, status: res.status, json: text ? JSON.parse(text) : null };
}

// Реалистичный проект: 800×600, два слоя с узором (PNG ≈ десятки КБ)
const pattern = (k) => makePng(800, 600, (x, y) => [(x * k) & 255, (y * 3) & 255, ((x ^ y) * 2) & 255, 255]);
const layer = (name, k) => ({ name, visible: true, opacity: 1, blend: 'source-over', data: `data:image/png;base64,${pattern(k).toString('base64')}` });
const project = (title) => ({
  title,
  thumbnail: `data:image/png;base64,${makePng(240, 180, (x, y) => [x, y, 128, 255]).toString('base64')}`,
  is_public: true,
  data: { app: 'PixelForge', version: 1, width: 800, height: 600, activeIndex: 0, layers: [layer('Фон', 1), layer('Слой 2', 2)] },
});

const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))];
const rows = [];
async function measure(name, fn, n = N) {
  const times = [];
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const r = await fn(i);
    if (r.status >= 400) bad++;
    times.push(r.ms);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((s, t) => s + t, 0) / times.length;
  rows.push({ name, n, mean, p50: pct(times, 50), p95: pct(times, 95), max: times[times.length - 1], bad });
}

await call('POST', '/api/auth/register', { email: 'bench@example.com', name: 'Бенч', password: 'Passw0rd1' });
const size = JSON.stringify(project('x')).length;

await measure('POST /api/projects (создание, 2 слоя 800×600)', (i) => call('POST', '/api/projects', project(`Работа ${i}`)), 60);
const first = (await call('GET', '/api/projects?scope=mine&limit=1')).json.items[0].id;

await measure('GET /api/health', () => call('GET', '/api/health'));
await measure('GET /api/auth/me', () => call('GET', '/api/auth/me'));
await measure('GET /api/projects (список, 12 из 60)', () => call('GET', '/api/projects?scope=mine&limit=12'));
await measure('GET /api/projects?q=… (поиск по названию)', () => call('GET', '/api/projects?scope=mine&q=%D0%A0%D0%B0%D0%B1%D0%BE%D1%82%D0%B0+5'));
await measure('GET /api/projects/:id (полные данные слоёв)', () => call('GET', `/api/projects/${first}`));
await measure('PUT /api/projects/:id (обновление)', () => call('PUT', `/api/projects/${first}`, project('Обновлённая')), 60);
await measure('POST /api/auth/login (хеш scrypt)', () => call('POST', '/api/auth/login', { email: 'bench@example.com', password: 'Passw0rd1' }), 40);

console.log(`Размер тела запроса проекта: ${(size / 1024).toFixed(0)} КБ\n`);
console.log('| Запрос | Выборка | Среднее, мс | Медиана, мс | p95, мс | Макс., мс | Ошибок |');
console.log('|---|---:|---:|---:|---:|---:|---:|');
for (const r of rows) console.log(`| ${r.name} | ${r.n} | ${r.mean.toFixed(1)} | ${r.p50.toFixed(1)} | ${r.p95.toFixed(1)} | ${r.max.toFixed(1)} | ${r.bad} |`);
server.closeAllConnections();
server.close();
