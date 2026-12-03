/**
 * validate.js — проверка и очистка входных данных.
 *
 * Правило проекта: данные от клиента никогда не считаются доверенными.
 * Каждое поле проверяется по типу, длине и допустимым значениям, а лишние
 * поля отбрасываются (проект пересобирается из проверенных частей).
 */
import { ApiError } from './http.js';

export const BLEND_MODES = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference'];
const MAX_SIDE = 4096;
const MAX_LAYERS = 30;
const EMAIL_RE = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]{2,}$/;
const PNG_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const THUMB_URL_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

function fail(field, message) {
  throw new ApiError(422, 'validation_error', message, { field });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateRegistration(body) {
  if (!isObject(body)) fail('body', 'Ожидается JSON-объект');
  const email = String(body.email ?? '').trim().toLowerCase();
  const name = String(body.name ?? '').trim();
  const password = String(body.password ?? '');
  if (email.length > 254 || !EMAIL_RE.test(email)) fail('email', 'Введите корректный email');
  if (name.length < 2 || name.length > 50) fail('name', 'Имя должно содержать от 2 до 50 символов');
  if (password.length < 8 || password.length > 72) fail('password', 'Пароль должен содержать от 8 до 72 символов');
  if (!/[A-Za-zА-Яа-яЁё]/.test(password) || !/\d/.test(password)) fail('password', 'Пароль должен содержать буквы и цифры');
  return { email, name, password };
}

export function validateLogin(body) {
  if (!isObject(body)) fail('body', 'Ожидается JSON-объект');
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!email || email.length > 254) fail('email', 'Введите email');
  if (!password || password.length > 200) fail('password', 'Введите пароль');
  return { email, password };
}

/** Проверка и «очистка» проекта редактора. Возвращает объект, безопасный для хранения. */
export function sanitizeProjectData(data) {
  if (!isObject(data) || data.app !== 'PixelForge') fail('data', 'Данные не являются проектом PixelForge');
  const { width, height } = data;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    fail('data.size', `Размер документа должен быть от 1 до ${MAX_SIDE} пикселей`);
  }
  if (!Array.isArray(data.layers) || data.layers.length < 1 || data.layers.length > MAX_LAYERS) {
    fail('data.layers', `Число слоёв должно быть от 1 до ${MAX_LAYERS}`);
  }
  const layers = data.layers.map((l, i) => {
    if (!isObject(l)) fail(`data.layers[${i}]`, 'Некорректный слой');
    if (typeof l.data !== 'string' || !PNG_URL_RE.test(l.data)) fail(`data.layers[${i}].data`, 'Слой должен быть PNG в формате data-URL');
    const opacity = Number(l.opacity);
    return {
      name: String(l.name ?? `Слой ${i + 1}`).slice(0, 40),
      visible: l.visible !== false,
      opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1,
      blend: BLEND_MODES.includes(l.blend) ? l.blend : 'source-over',
      data: l.data,
    };
  });
  const activeIndex = Number.isInteger(data.activeIndex) ? Math.min(layers.length - 1, Math.max(0, data.activeIndex)) : 0;
  return { app: 'PixelForge', version: 1, width, height, activeIndex, layers };
}

/** Тело POST/PUT /api/projects. */
export function validateProject(body) {
  if (!isObject(body)) fail('body', 'Ожидается JSON-объект');
  const title = String(body.title ?? '').trim();
  if (title.length < 1 || title.length > 80) fail('title', 'Название должно содержать от 1 до 80 символов');
  const thumbnail = body.thumbnail;
  if (typeof thumbnail !== 'string' || thumbnail.length > 150000 || !THUMB_URL_RE.test(thumbnail)) {
    fail('thumbnail', 'Миниатюра должна быть PNG или JPEG в формате data-URL (до 150 КБ)');
  }
  const isPublic = body.is_public === true || body.is_public === 1;
  const data = sanitizeProjectData(body.data);
  return { title, thumbnail, isPublic, data };
}

/** Целое число из строки запроса в пределах [min, max]. */
export function intParam(value, def, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

export function validateUserPatch(body) {
  if (!isObject(body)) fail('body', 'Ожидается JSON-объект');
  const patch = {};
  if ('role' in body) {
    if (!['user', 'admin'].includes(body.role)) fail('role', 'Роль должна быть user или admin');
    patch.role = body.role;
  }
  if ('blocked' in body) {
    if (typeof body.blocked !== 'boolean') fail('blocked', 'Поле blocked должно быть true или false');
    patch.blocked = body.blocked ? 1 : 0;
  }
  if (Object.keys(patch).length === 0) fail('body', 'Нет полей для изменения');
  return patch;
}
