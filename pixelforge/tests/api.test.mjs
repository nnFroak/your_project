// Интеграционные тесты сервера: настоящий HTTP, база SQLite в памяти.  npm test
import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { start } from '../server/index.js';
import { openDb } from '../server/db.js';
import { makePng, seed } from '../server/seed.js';
import { hashPassword, verifyPassword, RateLimiter } from '../server/security.js';

const png = (w = 4, h = 4) => `data:image/png;base64,${makePng(w, h, () => [200, 30, 30, 255]).toString('base64')}`;
const project = (over = {}) => ({
  title: 'Моя работа',
  thumbnail: png(),
  is_public: false,
  data: {
    app: 'PixelForge', version: 1, width: 4, height: 4, activeIndex: 0,
    layers: [{ name: 'Фон', visible: true, opacity: 1, blend: 'source-over', data: png() }],
  },
  ...over,
});

/** Маленький HTTP-клиент с хранилищем cookie (как браузер). */
function client(base) {
  let cookie = '';
  async function call(method, path, body, headers = {}) {
    const h = { 'X-Requested-With': 'PixelForge', ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* не JSON */ }
    return { status: res.status, json, headers: res.headers, text, setCookie: set };
  }
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p), patch: (p, b) => call('PATCH', p, b) };
}

let main, base, db;
before(async () => {
  main = await start({ port: 0, dbPath: ':memory:', rateLimitMax: 1000, adminEmail: 'admin@example.com', adminPassword: 'Admin12345' });
  base = `http://127.0.0.1:${main.server.address().port}`;
  db = main.db;
});
after(() => main.server.close());

async function registered(name, email = `${name}@example.com`) {
  const c = client(base);
  const r = await c.post('/api/auth/register', { email, name, password: 'Passw0rd1' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return c;
}
async function admin() {
  const c = client(base);
  const r = await c.post('/api/auth/login', { email: 'admin@example.com', password: 'Admin12345' });
  assert.equal(r.status, 200);
  return c;
}

describe('Общее и статические файлы', () => {
  test('health и заголовки безопасности', async () => {
    const r = await client(base).get('/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { status: 'ok' });
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });

  test('отдаётся клиент, но не серверный код и не база', async () => {
    const c = client(base);
    assert.equal((await c.get('/')).status, 200);
    assert.equal((await c.get('/js/editor.js')).status, 200);
    for (const p of ['/server/app.js', '/db/migrations/001_init.sql', '/data/pixelforge.db', '/package.json', '/tests/api.test.mjs', '/js/../server/app.js', '/%2e%2e/server/app.js']) {
      const r = await c.get(p);
      assert.equal(r.status, 404, p);
    }
  });

  test('неизвестный маршрут API и неподдерживаемый метод', async () => {
    const c = client(base);
    assert.equal((await c.get('/api/nope')).status, 404);
    assert.equal((await c.call('PATCH', '/api/health', {})).status, 405);
  });
});

describe('Регистрация и вход', () => {
  test('валидация полей регистрации', async () => {
    const c = client(base);
    const bad = [
      [{ email: 'не-email', name: 'Аня', password: 'Passw0rd1' }, 'email'],
      [{ email: 'a@b.ru', name: 'А', password: 'Passw0rd1' }, 'name'],
      [{ email: 'a@b.ru', name: 'Аня', password: 'short1' }, 'password'],
      [{ email: 'a@b.ru', name: 'Аня', password: 'onlyletters' }, 'password'],
      [{ email: 'a@b.ru', name: 'Аня', password: '12345678' }, 'password'],
      [{ email: 'a@b.ru', name: 'Аня', password: 'x'.repeat(80) + '1' }, 'password'],
    ];
    for (const [body, field] of bad) {
      const r = await c.post('/api/auth/register', body);
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.equal(r.json.error.details.field, field);
    }
  });

  test('успешная регистрация: cookie HttpOnly + SameSite, пароль хранится хешем', async () => {
    const c = client(base);
    const r = await c.post('/api/auth/register', { email: 'Hash@Example.com', name: 'Хеш', password: 'Secret123' });
    assert.equal(r.status, 201);
    assert.equal(r.json.user.email, 'hash@example.com');
    assert.equal(r.json.user.role, 'user');
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Strict/);
    assert.ok(!('password_hash' in r.json.user));
    const row = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('hash@example.com');
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes('Secret123'));
    const token = r.setCookie.split(';')[0].split('=')[1];
    const sess = db.prepare('SELECT token_hash FROM sessions').all().map((s) => s.token_hash);
    assert.ok(!sess.includes(token), 'в БД не должно быть самого токена');
  });

  test('повторная регистрация того же email (в другом регистре) — 409', async () => {
    await registered('dup');
    const r = await client(base).post('/api/auth/register', { email: 'DUP@example.com', name: 'Дубль', password: 'Passw0rd1' });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'email_taken');
  });

  test('вход: успех, неверный пароль и неизвестный email дают одинаковый ответ', async () => {
    await registered('login');
    const ok = await client(base).post('/api/auth/login', { email: 'login@example.com', password: 'Passw0rd1' });
    assert.equal(ok.status, 200);
    const wrongPass = await client(base).post('/api/auth/login', { email: 'login@example.com', password: 'WrongPass1' });
    const noUser = await client(base).post('/api/auth/login', { email: 'ghost@example.com', password: 'WrongPass1' });
    assert.equal(wrongPass.status, 401);
    assert.equal(noUser.status, 401);
    assert.deepEqual(wrongPass.json, noUser.json);
  });

  test('me и выход: после logout сессия недействительна', async () => {
    const c = await registered('logout');
    assert.equal((await c.get('/api/auth/me')).json.user.name, 'logout');
    const old = (await c.call('GET', '/api/auth/me')).status;
    assert.equal(old, 200);
    assert.equal((await c.post('/api/auth/logout', {})).status, 200);
    assert.equal((await c.get('/api/auth/me')).json.user, null);
  });

  test('гость: me возвращает user = null', async () => {
    assert.equal((await client(base).get('/api/auth/me')).json.user, null);
  });

  test('подделанный токен не даёт доступа', async () => {
    const r = await client(base).call('GET', '/api/projects', undefined, { Cookie: 'pf_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    assert.equal(r.status, 401);
  });
});

describe('Защита запросов', () => {
  test('CSRF: изменяющий запрос без заголовка и с чужим Origin отклоняется', async () => {
    const c = client(base);
    const noHeader = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(noHeader.status, 403);
    const foreign = await c.call('POST', '/api/auth/login', {}, { Origin: 'https://evil.example' });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.json.error.code, 'csrf');
  });

  test('Content-Type не JSON — 415, битый JSON — 400', async () => {
    const c = client(base);
    assert.equal((await c.call('POST', '/api/auth/login', 'a=b', { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await c.call('POST', '/api/auth/login', '{oops')).status, 400);
  });

  test('SQL-инъекция в логине и в поиске не срабатывает', async () => {
    const c = await registered('sqli');
    const r = await client(base).post('/api/auth/login', { email: "' OR 1=1 --", password: "' OR '1'='1" });
    assert.ok([401, 422].includes(r.status));
    await c.post('/api/projects', project({ title: 'обычная' }));
    const s = await c.get('/api/projects?scope=mine&q=' + encodeURIComponent("%' OR '1'='1"));
    assert.equal(s.status, 200);
    assert.equal(s.json.total, 0);
    const wildcard = await c.get('/api/projects?scope=mine&q=' + encodeURIComponent('%'));
    assert.equal(wildcard.json.total, 0, 'символ % в поиске — обычный символ');
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 1, 'таблица users цела');
  });

  test('ограничение размера тела — 413', async () => {
    const small = await start({ port: 0, dbPath: ':memory:', maxBody: 5000, rateLimitMax: 1000 });
    try {
      const c = client(`http://127.0.0.1:${small.server.address().port}`);
      const r = await c.post('/api/auth/register', { email: 'a@b.ru', name: 'Аня', password: 'Passw0rd1', junk: 'x'.repeat(20000) });
      assert.equal(r.status, 413);
    } finally {
      small.server.closeAllConnections();
      small.server.close();
    }
  });

  test('ограничение частоты входа — 429', async () => {
    const lim = await start({ port: 0, dbPath: ':memory:', rateLimitMax: 3 });
    try {
      const c = client(`http://127.0.0.1:${lim.server.address().port}`);
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await c.post('/api/auth/login', { email: 'a@b.ru', password: 'x' })).status);
      assert.deepEqual(codes, [401, 401, 401, 429, 429]);
    } finally {
      lim.server.close();
    }
  });
});

describe('Проекты: CRUD и права доступа', () => {
  test('гость не может создавать и читать «мои» работы', async () => {
    const c = client(base);
    assert.equal((await c.post('/api/projects', project())).status, 401);
    assert.equal((await c.get('/api/projects?scope=mine')).status, 401);
    assert.equal((await c.get('/api/projects?scope=all')).status, 401);
  });

  test('полный цикл: создать → прочитать → изменить → удалить', async () => {
    const c = await registered('crud');
    const created = await c.post('/api/projects', project({ title: 'Первая' }));
    assert.equal(created.status, 201);
    const id = created.json.id;

    const got = await c.get(`/api/projects/${id}`);
    assert.equal(got.status, 200);
    assert.equal(got.json.title, 'Первая');
    assert.equal(got.json.data.layers.length, 1);
    assert.equal(got.json.owner.name, 'crud');

    const upd = await c.put(`/api/projects/${id}`, project({ title: 'Переименована', is_public: true }));
    assert.equal(upd.status, 200);
    const after = await c.get(`/api/projects/${id}`);
    assert.equal(after.json.title, 'Переименована');
    assert.equal(after.json.is_public, true);

    assert.equal((await c.del(`/api/projects/${id}`)).status, 200);
    assert.equal((await c.get(`/api/projects/${id}`)).status, 404);
    assert.equal((await c.del(`/api/projects/${id}`)).status, 404);
  });

  test('список: пагинация, поиск, сортировка по дате; данные слоёв в список не попадают', async () => {
    const c = await registered('lister');
    for (let i = 1; i <= 5; i++) await c.post('/api/projects', project({ title: `Работа ${i}${i === 3 ? ' котик' : ''}` }));
    const p1 = await c.get('/api/projects?scope=mine&limit=2&page=1');
    assert.equal(p1.json.total, 5);
    assert.equal(p1.json.pages, 3);
    assert.equal(p1.json.items.length, 2);
    assert.ok(!('data' in p1.json.items[0]));
    const p3 = await c.get('/api/projects?scope=mine&limit=2&page=3');
    assert.equal(p3.json.items.length, 1);
    const found = await c.get('/api/projects?scope=mine&q=' + encodeURIComponent('котик'));
    assert.equal(found.json.total, 1);
    const ids = p1.json.items.map((p) => p.id);
    assert.ok(ids[0] > ids[1], 'новые работы идут первыми');
  });

  test('чужую приватную работу нельзя ни прочитать, ни изменить, ни удалить (404)', async () => {
    const owner = await registered('owner');
    const other = await registered('other');
    const id = (await owner.post('/api/projects', project())).json.id;
    assert.equal((await other.get(`/api/projects/${id}`)).status, 404);
    assert.equal((await other.put(`/api/projects/${id}`, project({ title: 'взлом' }))).status, 404);
    assert.equal((await other.del(`/api/projects/${id}`)).status, 404);
    assert.equal((await owner.get(`/api/projects/${id}`)).json.title, 'Моя работа');
  });

  test('публичная работа доступна гостю только для чтения; в публичной галерее есть только публичные', async () => {
    const owner = await registered('pubowner');
    const pub = (await owner.post('/api/projects', project({ title: 'Открытая', is_public: true }))).json.id;
    const priv = (await owner.post('/api/projects', project({ title: 'Закрытая' }))).json.id;
    const guest = client(base);
    assert.equal((await guest.get(`/api/projects/${pub}`)).status, 200);
    assert.equal((await guest.get(`/api/projects/${priv}`)).status, 401);
    assert.equal((await guest.put(`/api/projects/${pub}`, project())).status, 401);
    const gallery = await guest.get('/api/projects?scope=public&limit=50');
    const titles = gallery.json.items.map((p) => p.title);
    assert.ok(titles.includes('Открытая'));
    assert.ok(!titles.includes('Закрытая'));
  });

  test('администратор может читать, менять и удалять любые работы', async () => {
    const owner = await registered('adm_target');
    const id = (await owner.post('/api/projects', project())).json.id;
    const a = await admin();
    assert.equal((await a.get(`/api/projects/${id}`)).status, 200);
    assert.equal((await a.put(`/api/projects/${id}`, project({ title: 'Правка админа' }))).status, 200);
    assert.equal((await a.get('/api/projects?scope=all&limit=50')).status, 200);
    assert.equal((await a.del(`/api/projects/${id}`)).status, 200);
  });

  test('валидация проекта: не-PNG, внешний URL, много слоёв, размеры, миниатюра', async () => {
    const c = await registered('validator');
    const layer = (data) => ({ name: 'x', visible: true, opacity: 1, blend: 'source-over', data });
    const cases = {
      'слой не PNG': project({ data: { ...project().data, layers: [layer('data:text/html;base64,PHNjcmlwdD4=')] } }),
      'слой с внешним URL': project({ data: { ...project().data, layers: [layer('https://evil.example/x.png')] } }),
      'слой javascript:': project({ data: { ...project().data, layers: [layer('javascript:alert(1)')] } }),
      'нет слоёв': project({ data: { ...project().data, layers: [] } }),
      '31 слой': project({ data: { ...project().data, layers: Array.from({ length: 31 }, () => layer(png())) } }),
      'огромный размер': project({ data: { ...project().data, width: 99999 } }),
      'дробный размер': project({ data: { ...project().data, width: 3.5 } }),
      'чужое приложение': project({ data: { ...project().data, app: 'Other' } }),
      'пустое название': project({ title: '   ' }),
      'длинное название': project({ title: 'я'.repeat(81) }),
      'миниатюра — svg': project({ thumbnail: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }),
      'нет миниатюры': project({ thumbnail: undefined }),
    };
    for (const [name, body] of Object.entries(cases)) {
      const r = await c.post('/api/projects', body);
      assert.equal(r.status, 422, name);
    }
    const noBody = await c.post('/api/projects', 'null');
    assert.equal(noBody.status, 422);
  });

  test('лишние поля проекта отбрасываются, значения приводятся к допустимым', async () => {
    const c = await registered('sanitize');
    const body = project();
    body.data.evil = '<script>alert(1)</script>';
    body.data.layers[0].blend = 'hax';
    body.data.layers[0].opacity = 7;
    body.data.layers[0].extra = 'x';
    body.data.layers[0].name = 'я'.repeat(100);
    const id = (await c.post('/api/projects', body)).json.id;
    const got = (await c.get(`/api/projects/${id}`)).json.data;
    assert.ok(!('evil' in got));
    assert.ok(!('extra' in got.layers[0]));
    assert.equal(got.layers[0].blend, 'source-over');
    assert.equal(got.layers[0].opacity, 1);
    assert.equal(got.layers[0].name.length, 40);
  });

  test('неверные параметры списка', async () => {
    const c = await registered('badscope');
    assert.equal((await c.get('/api/projects?scope=hack')).status, 400);
    const r = await c.get('/api/projects?scope=mine&limit=99999&page=-5');
    assert.equal(r.status, 200);
    assert.equal(r.json.limit, 50);
    assert.equal(r.json.page, 1);
  });
});

describe('Администрирование', () => {
  test('доступ: гость 401, пользователь 403, админ 200', async () => {
    const guest = client(base);
    const user = await registered('plain');
    const a = await admin();
    for (const path of ['/api/admin/stats', '/api/admin/users']) {
      assert.equal((await guest.get(path)).status, 401);
      assert.equal((await user.get(path)).status, 403);
      assert.equal((await a.get(path)).status, 200);
    }
  });

  test('статистика и список пользователей с поиском и счётчиком работ', async () => {
    const u = await registered('statuser');
    await u.post('/api/projects', project());
    const a = await admin();
    const s = (await a.get('/api/admin/stats')).json;
    assert.ok(s.users >= 2 && s.projects >= 1 && s.storageBytes > 0);
    assert.ok(Array.isArray(s.topUsers));
    const list = (await a.get('/api/admin/users?q=statuser')).json;
    assert.equal(list.total, 1);
    assert.equal(list.items[0].projects, 1);
    assert.ok(!('password_hash' in list.items[0]));
  });

  test('смена роли, блокировка (сессия сбрасывается, вход закрыт), разблокировка', async () => {
    const u = await registered('victim');
    const id = (await u.get('/api/auth/me')).json.user.id;
    const a = await admin();

    assert.equal((await a.patch(`/api/admin/users/${id}`, { role: 'admin' })).json.role, 'admin');
    assert.equal((await u.get('/api/admin/stats')).status, 200);
    await a.patch(`/api/admin/users/${id}`, { role: 'user' });

    const blocked = await a.patch(`/api/admin/users/${id}`, { blocked: true });
    assert.equal(blocked.json.blocked, true);
    assert.equal((await u.get('/api/auth/me')).json.user, null, 'сессия заблокированного пользователя сброшена');
    const login = await client(base).post('/api/auth/login', { email: 'victim@example.com', password: 'Passw0rd1' });
    assert.equal(login.status, 403);
    assert.equal(login.json.error.code, 'blocked');

    await a.patch(`/api/admin/users/${id}`, { blocked: false });
    assert.equal((await client(base).post('/api/auth/login', { email: 'victim@example.com', password: 'Passw0rd1' })).status, 200);
  });

  test('админ не может изменить или удалить себя; неверные значения отклоняются', async () => {
    const a = await admin();
    const me = (await a.get('/api/auth/me')).json.user.id;
    assert.equal((await a.patch(`/api/admin/users/${me}`, { role: 'user' })).status, 409);
    assert.equal((await a.del(`/api/admin/users/${me}`)).status, 409);
    const any = db.prepare("SELECT id FROM users WHERE role = 'user' LIMIT 1").get().id;
    assert.equal((await a.patch(`/api/admin/users/${any}`, { role: 'superuser' })).status, 422);
    assert.equal((await a.patch(`/api/admin/users/${any}`, { blocked: 'yes' })).status, 422);
    assert.equal((await a.patch(`/api/admin/users/${any}`, {})).status, 422);
    assert.equal((await a.patch('/api/admin/users/999999', { blocked: true })).status, 404);
  });

  test('удаление пользователя каскадно удаляет его работы и сессии', async () => {
    const u = await registered('doomed');
    const uid = (await u.get('/api/auth/me')).json.user.id;
    await u.post('/api/projects', project());
    await u.post('/api/projects', project());
    const a = await admin();
    assert.equal((await a.del(`/api/admin/users/${uid}`)).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projects WHERE user_id = ?').get(uid).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(uid).n, 0);
    assert.equal((await u.get('/api/auth/me')).json.user, null);
  });
});

describe('База данных, пароли, служебные модули', () => {
  test('ограничения БД: роль, уникальность email, размеры', () => {
    assert.throws(() => db.prepare("INSERT INTO users(email, name, password_hash, role) VALUES ('r@r.ru', 'Роль', 'x', 'root')").run());
    assert.throws(() => db.prepare("INSERT INTO users(email, name, password_hash) VALUES ('ADMIN@example.com', 'Дубль', 'x')").run());
    assert.throws(() => db.prepare("INSERT INTO projects(user_id, title, width, height, data, thumbnail) VALUES (99999, 't', 1, 1, '{}', 'x')").run(), /FOREIGN KEY/);
  });

  test('миграции идемпотентны', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pf-'));
    try {
      const path = join(dir, 't.db');
      openDb(path).close();
      const again = openDb(path);
      assert.equal(again.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, 1);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('seed создаёт данные и безопасен при повторном запуске', async () => {
    const d = openDb(':memory:');
    const first = await seed(d);
    const second = await seed(d);
    assert.equal(first.projectsAdded, 3);
    assert.equal(second.projectsAdded, 0);
    assert.equal(d.prepare('SELECT COUNT(*) AS n FROM users').get().n, 3);
  });

  test('хеширование: разные соли, проверка верна, мусорный хеш не принимается', async () => {
    const h1 = await hashPassword('Passw0rd1');
    const h2 = await hashPassword('Passw0rd1');
    assert.notEqual(h1, h2);
    assert.equal(await verifyPassword('Passw0rd1', h1), true);
    assert.equal(await verifyPassword('passw0rd1', h1), false);
    assert.equal(await verifyPassword('x', 'мусор'), false);
  });

  test('RateLimiter: окно времени', () => {
    const rl = new RateLimiter(2, 1000);
    assert.equal(rl.allow('k', 0), true);
    assert.equal(rl.allow('k', 10), true);
    assert.equal(rl.allow('k', 20), false);
    assert.equal(rl.allow('other', 20), true);
    assert.equal(rl.allow('k', 1500), true);
  });
});
