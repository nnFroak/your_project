/**
 * api.js — клиент REST API сервера.
 *
 * Все запросы идут на тот же origin. Сессия хранится в HttpOnly-cookie, которую
 * JavaScript прочитать не может (защита от кражи токена через XSS), а заголовок
 * X-Requested-With защищает от CSRF: чужая страница не сможет добавить его к запросу.
 */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method, path, body) {
  const headers = { 'X-Requested-With': 'PixelForge' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'network', 'Сервер недоступен. Проверьте, что он запущен');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* ответ не JSON */
  }
  if (!res.ok) {
    const e = data && data.error;
    throw new ApiError(res.status, (e && e.code) || 'error', (e && e.message) || `Ошибка ${res.status}`, e && e.details);
  }
  return data;
}

const qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.set(k, v);
  return u.toString();
};

export const api = {
  me: () => request('GET', '/api/auth/me'),
  register: (body) => request('POST', '/api/auth/register', body),
  login: (body) => request('POST', '/api/auth/login', body),
  logout: () => request('POST', '/api/auth/logout', {}),

  listProjects: (params) => request('GET', `/api/projects?${qs(params)}`),
  getProject: (id) => request('GET', `/api/projects/${id}`),
  createProject: (body) => request('POST', '/api/projects', body),
  updateProject: (id, body) => request('PUT', `/api/projects/${id}`, body),
  deleteProject: (id) => request('DELETE', `/api/projects/${id}`),

  adminStats: () => request('GET', '/api/admin/stats'),
  adminUsers: (params) => request('GET', `/api/admin/users?${qs(params)}`),
  adminPatchUser: (id, body) => request('PATCH', `/api/admin/users/${id}`, body),
  adminDeleteUser: (id) => request('DELETE', `/api/admin/users/${id}`),
};
