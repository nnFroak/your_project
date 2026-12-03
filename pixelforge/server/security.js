/**
 * security.js — пароли, сессии, ограничение частоты запросов.
 *
 * Пароли хранятся только в виде хеша scrypt (функция, специально созданная
 * «медленной» и требовательной к памяти, чтобы замедлить подбор). Для каждого
 * пароля генерируется случайная соль. Формат строки:
 *     scrypt$N$r$p$<соль base64>$<хеш base64>
 * Параметры хранятся внутри строки, поэтому их можно усилить позже, не ломая
 * старые пароли.
 *
 * Сессионные токены — 32 случайных байта. В базе лежит только их SHA-256:
 * даже при утечке базы по хешу нельзя войти в систему.
 */
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

function scryptAsync(password, salt, n, r, p) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEYLEN, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scryptAsync(password, Buffer.from(saltB64, 'base64'), Number(n), Number(r), Number(p));
  return expected.length === actual.length && timingSafeEqual(expected, actual); // сравнение за постоянное время
}

/** Хеш для «пустой» проверки: чтобы время ответа не выдавало, существует ли email. */
export const DUMMY_HASH = await hashPassword('dummy-password-for-timing');

export function newToken() {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Простой ограничитель частоты в памяти: не более max попыток за окно windowMs
 * на ключ (IP + действие). Защита от подбора паролей и массовой регистрации.
 */
export class RateLimiter {
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  /** Вернёт true, если запрос разрешён, и учтёт его. */
  allow(key, now = Date.now()) {
    const list = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10000) this.hits.clear(); // защита от разрастания памяти
    return true;
  }

  reset() {
    this.hits.clear();
  }
}
