/** users.js — создание пользователей (общий код для регистрации, seed и первого администратора). */
import { hashPassword } from './security.js';

export async function createUser(db, { email, name, password, role = 'user' }) {
  const hash = await hashPassword(password);
  const info = db
    .prepare('INSERT INTO users(email, name, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(email, name, hash, role);
  return Number(info.lastInsertRowid);
}

/** Создать первого администратора из переменных окружения, если администраторов ещё нет. */
export async function ensureAdmin(db, { adminEmail, adminPassword }) {
  if (!adminEmail || !adminPassword) return false;
  const exists = db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get();
  if (exists) return false;
  await createUser(db, { email: adminEmail.toLowerCase(), name: 'Администратор', password: adminPassword, role: 'admin' });
  return true;
}
