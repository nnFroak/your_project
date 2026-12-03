/**
 * app.js — HTTP-приложение: REST API и раздача статических файлов клиента.
 *
 * createApp({db, config}) возвращает обработчик запросов для http.createServer().
 * Благодаря этому в тестах можно поднять сервер на любом порту с базой в памяти.
 *
 * Слои обработки запроса:
 *   1. заголовки безопасности и проверка CSRF для изменяющих методов;
 *   2. определение пользователя по cookie сессии;
 *   3. маршрутизация и проверка роли (гость / пользователь / администратор);
 *   4. валидация тела запроса (validate.js) и параметризованные SQL-запросы;
 *   5. единый формат ошибок { error: { code, message, details } }.
 */
import { readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, SECURITY_HEADERS, parseCookies, readJson, sendJson } from './http.js';
import { DUMMY_HASH, RateLimiter, newToken, tokenHash, verifyPassword } from './security.js';
import { intParam, validateLogin, validateProject, validateRegistration, validateUserPatch } from './validate.js';
import { createUser } from './users.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COOKIE = 'pf_session';
const SESSION_DAYS = 7;
const CSRF_HEADER = 'pixelforge';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
// В раздачу попадают только файлы клиента. server/, db/, data/, tests/ недоступны.
const STATIC_RE = /^\/(index\.html|css\/[\w.-]+\.css|js\/[\w.-]+\.js)$/;

export function createApp({ db, config }) {
  const authLimiter = new RateLimiter(config.rateLimitMax, 15 * 60 * 1000);
  const q = {
    userById: db.prepare('SELECT id, email, name, role, blocked, created_at FROM users WHERE id = ?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    sessionUser: db.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.blocked FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    ),
    insertSession: db.prepare('INSERT INTO sessions(user_id, token_hash, expires_at) VALUES (?, ?, ?)'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  };

  /* ---------- Вспомогательные функции ---------- */

  const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

  function startSession(req, res, userId, status, body) {
    const token = newToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
    q.purgeSessions.run(new Date().toISOString());
    q.insertSession.run(userId, tokenHash(token), expires.toISOString());
    const secure = config.cookieSecure || req.headers['x-forwarded-proto'] === 'https';
    const cookie = `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
    sendJson(res, status, body, { 'Set-Cookie': cookie });
  }

  function currentUser(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const row = q.sessionUser.get(tokenHash(token), new Date().toISOString());
    return row && !row.blocked ? row : null;
  }

  const requireUser = (ctx) => {
    if (!ctx.user) throw new ApiError(401, 'unauthorized', 'Требуется вход в систему');
  };
  const requireAdmin = (ctx) => {
    requireUser(ctx);
    if (ctx.user.role !== 'admin') throw new ApiError(403, 'forbidden', 'Недостаточно прав');
  };

  const rateLimit = (req, action) => {
    if (!authLimiter.allow(`${req.socket.remoteAddress}:${action}`)) {
      throw new ApiError(429, 'too_many_requests', 'Слишком много попыток. Повторите позже');
    }
  };

  const bool = (v) => v === 1 || v === true;

  function projectSummary(r) {
    return {
      id: r.id,
      title: r.title,
      width: r.width,
      height: r.height,
      thumbnail: r.thumbnail,
      is_public: bool(r.is_public),
      created_at: r.created_at,
      updated_at: r.updated_at,
      owner: { id: r.user_id, name: r.owner_name },
    };
  }

  const likePattern = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

  /* ---------- Обработчики API ---------- */

  const routes = [];
  const route = (method, path, handler) => {
    const names = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, n) => (names.push(n), '(\\d+)')) + '$');
    routes.push({ method, re, names, handler });
  };

  route('GET', '/api/health', (ctx) => sendJson(ctx.res, 200, { status: 'ok' }));

  // --- Аутентификация ---
  route('POST', '/api/auth/register', async (ctx) => {
    rateLimit(ctx.req, 'register');
    const { email, name, password } = validateRegistration(await ctx.body());
    if (q.userByEmail.get(email)) throw new ApiError(409, 'email_taken', 'Этот email уже зарегистрирован');
    let id;
    try {
      id = await createUser(db, { email, name, password });
    } catch (err) {
      if (/UNIQUE/i.test(err.message)) throw new ApiError(409, 'email_taken', 'Этот email уже зарегистрирован');
      throw err;
    }
    startSession(ctx.req, ctx.res, id, 201, { user: publicUser(q.userById.get(id)) });
  });

  route('POST', '/api/auth/login', async (ctx) => {
    rateLimit(ctx.req, 'login');
    const { email, password } = validateLogin(await ctx.body());
    const user = q.userByEmail.get(email);
    // Проверка пароля выполняется всегда (даже если email не найден), чтобы время ответа не выдавало существование аккаунта.
    const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) throw new ApiError(401, 'invalid_credentials', 'Неверный email или пароль');
    if (user.blocked) throw new ApiError(403, 'blocked', 'Учётная запись заблокирована администратором');
    startSession(ctx.req, ctx.res, user.id, 200, { user: publicUser(user) });
  });

  route('POST', '/api/auth/logout', (ctx) => {
    const token = parseCookies(ctx.req.headers.cookie)[COOKIE];
    if (token) q.deleteSession.run(tokenHash(token));
    sendJson(ctx.res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
  });

  route('GET', '/api/auth/me', (ctx) => {
    sendJson(ctx.res, 200, { user: ctx.user ? publicUser(ctx.user) : null });
  });

  // --- Проекты (CRUD) ---
  route('GET', '/api/projects', (ctx) => {
    const scope = ctx.query.get('scope') || 'mine';
    const where = [];
    const params = [];
    if (scope === 'mine') {
      requireUser(ctx);
      where.push('p.user_id = ?');
      params.push(ctx.user.id);
    } else if (scope === 'public') {
      where.push('p.is_public = 1');
    } else if (scope === 'all') {
      requireAdmin(ctx);
    } else {
      throw new ApiError(400, 'bad_request', 'scope должен быть mine, public или all');
    }
    const text = (ctx.query.get('q') || '').trim().slice(0, 80);
    if (text) {
      where.push("p.title LIKE ? ESCAPE '\\'");
      params.push(likePattern(text));
    }
    const limit = intParam(ctx.query.get('limit'), 12, 1, 50);
    const page = intParam(ctx.query.get('page'), 1, 1, 100000);
    const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM projects p ${clause}`).get(...params).n;
    const rows = db
      .prepare(
        `SELECT p.id, p.user_id, p.title, p.width, p.height, p.thumbnail, p.is_public, p.created_at, p.updated_at, u.name AS owner_name
         FROM projects p JOIN users u ON u.id = p.user_id ${clause}
         ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, (page - 1) * limit);
    sendJson(ctx.res, 200, { items: rows.map(projectSummary), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
  });

  route('POST', '/api/projects', async (ctx) => {
    requireUser(ctx);
    const { title, thumbnail, isPublic, data } = validateProject(await ctx.body());
    const count = db.prepare('SELECT COUNT(*) AS n FROM projects WHERE user_id = ?').get(ctx.user.id).n;
    if (count >= config.maxProjectsPerUser) throw new ApiError(409, 'quota_exceeded', `Достигнут лимит: ${config.maxProjectsPerUser} работ`);
    const info = db
      .prepare('INSERT INTO projects(user_id, title, width, height, data, thumbnail, is_public) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(ctx.user.id, title, data.width, data.height, JSON.stringify(data), thumbnail, isPublic ? 1 : 0);
    sendJson(ctx.res, 201, { id: Number(info.lastInsertRowid), title });
  });

  const findProject = (id) =>
    db
      .prepare('SELECT p.*, u.name AS owner_name FROM projects p JOIN users u ON u.id = p.user_id WHERE p.id = ?')
      .get(id);

  route('GET', '/api/projects/:id', (ctx) => {
    const p = findProject(Number(ctx.params.id));
    const allowed = p && (bool(p.is_public) || (ctx.user && (ctx.user.id === p.user_id || ctx.user.role === 'admin')));
    if (!allowed) {
      if (p && !ctx.user) throw new ApiError(401, 'unauthorized', 'Требуется вход в систему');
      throw new ApiError(404, 'not_found', 'Работа не найдена'); // чужую приватную работу не раскрываем
    }
    sendJson(ctx.res, 200, { ...projectSummary(p), data: JSON.parse(p.data) });
  });

  route('PUT', '/api/projects/:id', async (ctx) => {
    requireUser(ctx);
    const p = findProject(Number(ctx.params.id));
    if (!p || (p.user_id !== ctx.user.id && ctx.user.role !== 'admin')) throw new ApiError(404, 'not_found', 'Работа не найдена');
    const { title, thumbnail, isPublic, data } = validateProject(await ctx.body());
    db.prepare(
      `UPDATE projects SET title = ?, width = ?, height = ?, data = ?, thumbnail = ?, is_public = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    ).run(title, data.width, data.height, JSON.stringify(data), thumbnail, isPublic ? 1 : 0, p.id);
    sendJson(ctx.res, 200, { id: p.id, title });
  });

  route('DELETE', '/api/projects/:id', (ctx) => {
    requireUser(ctx);
    const p = findProject(Number(ctx.params.id));
    if (!p || (p.user_id !== ctx.user.id && ctx.user.role !== 'admin')) throw new ApiError(404, 'not_found', 'Работа не найдена');
    db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  // --- Администрирование ---
  route('GET', '/api/admin/stats', (ctx) => {
    requireAdmin(ctx);
    const one = (sql, ...a) => db.prepare(sql).get(...a);
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    sendJson(ctx.res, 200, {
      users: one('SELECT COUNT(*) AS n FROM users').n,
      admins: one("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n,
      blocked: one('SELECT COUNT(*) AS n FROM users WHERE blocked = 1').n,
      newUsersWeek: one('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', weekAgo).n,
      projects: one('SELECT COUNT(*) AS n FROM projects').n,
      publicProjects: one('SELECT COUNT(*) AS n FROM projects WHERE is_public = 1').n,
      storageBytes: one('SELECT COALESCE(SUM(length(data)), 0) AS n FROM projects').n,
      topUsers: db
        .prepare(
          `SELECT u.id, u.name, COUNT(p.id) AS projects FROM users u LEFT JOIN projects p ON p.user_id = u.id
           GROUP BY u.id ORDER BY projects DESC, u.id LIMIT 5`,
        )
        .all(),
    });
  });

  route('GET', '/api/admin/users', (ctx) => {
    requireAdmin(ctx);
    const text = (ctx.query.get('q') || '').trim().slice(0, 80);
    const limit = intParam(ctx.query.get('limit'), 20, 1, 100);
    const page = intParam(ctx.query.get('page'), 1, 1, 100000);
    const where = text ? "WHERE u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\'" : '';
    const params = text ? [likePattern(text), likePattern(text)] : [];
    const total = db.prepare(`SELECT COUNT(*) AS n FROM users u ${where}`).get(...params).n;
    const items = db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.blocked, u.created_at,
                (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects
         FROM users u ${where} ORDER BY u.id LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, (page - 1) * limit)
      .map((u) => ({ ...u, blocked: bool(u.blocked) }));
    sendJson(ctx.res, 200, { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
  });

  route('PATCH', '/api/admin/users/:id', async (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    const patch = validateUserPatch(await ctx.body());
    if (id === ctx.user.id) throw new ApiError(409, 'cannot_modify_self', 'Нельзя изменить собственную учётную запись');
    const user = q.userById.get(id);
    if (!user) throw new ApiError(404, 'not_found', 'Пользователь не найден');
    if ('role' in patch) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(patch.role, id);
    if ('blocked' in patch) {
      db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(patch.blocked, id);
      if (patch.blocked) q.deleteUserSessions.run(id); // заблокированный пользователь немедленно выходит из системы
    }
    const u = q.userById.get(id);
    sendJson(ctx.res, 200, { ...u, blocked: bool(u.blocked) });
  });

  route('DELETE', '/api/admin/users/:id', (ctx) => {
    requireAdmin(ctx);
    const id = Number(ctx.params.id);
    if (id === ctx.user.id) throw new ApiError(409, 'cannot_modify_self', 'Нельзя удалить собственную учётную запись');
    if (!q.userById.get(id)) throw new ApiError(404, 'not_found', 'Пользователь не найден');
    db.prepare('DELETE FROM users WHERE id = ?').run(id); // проекты и сессии удаляются каскадом
    sendJson(ctx.res, 200, { ok: true });
  });

  /* ---------- Диспетчер ---------- */

  async function handleApi(req, res, url) {
    const method = req.method;
    // CSRF: изменяющие запросы должны нести специальный заголовок и приходить с нашего же origin.
    if (!['GET', 'HEAD'].includes(method)) {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new ApiError(403, 'csrf', 'Запрос с чужого источника отклонён');
      if (String(req.headers['x-requested-with'] || '').toLowerCase() !== CSRF_HEADER) {
        throw new ApiError(403, 'csrf', 'Отсутствует заголовок X-Requested-With');
      }
    }
    let matched = null;
    let pathMatched = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      matched = { r, params: Object.fromEntries(r.names.map((n, i) => [n, m[i + 1]])) };
      break;
    }
    if (!matched) {
      if (pathMatched) throw new ApiError(405, 'method_not_allowed', 'Метод не поддерживается');
      throw new ApiError(404, 'not_found', 'Маршрут не найден');
    }
    const ctx = {
      req,
      res,
      params: matched.params,
      query: url.searchParams,
      user: currentUser(req),
      body: () => readJson(req, config.maxBody),
    };
    await matched.r.handler(ctx);
  }

  async function serveStatic(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, 'method_not_allowed', 'Метод не поддерживается');
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!STATIC_RE.test(path)) throw new ApiError(404, 'not_found', 'Файл не найден');
    const file = await readFile(join(ROOT, path)).catch(() => null);
    if (!file) throw new ApiError(404, 'not_found', 'Файл не найден');
    res.writeHead(200, {
      'Content-Type': MIME[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : file);
  }

  return async function handler(req, res) {
    const started = process.hrtime.bigint();
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url);
    } catch (err) {
      if (err instanceof ApiError) {
        const extra = err.status === 413 ? { Connection: 'close' } : {};
        if (!res.headersSent) sendJson(res, err.status, { error: { code: err.code, message: err.message, details: err.details } }, extra);
      } else {
        console.error('Внутренняя ошибка:', err);
        if (!res.headersSent) sendJson(res, 500, { error: { code: 'internal_error', message: 'Внутренняя ошибка сервера' } });
      }
    } finally {
      if (config.log) {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        console.log(`${req.method} ${req.url} -> ${res.statusCode} ${ms.toFixed(1)} мс`);
      }
    }
  };
}

export { CSRF_HEADER };
