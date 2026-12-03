-- Миграция 001: начальная схема PixelForge.
-- Применяется автоматически при запуске сервера (server/db.js).

PRAGMA foreign_keys = ON;

-- Пользователи. Роли: 'user' и 'admin' (гость — это посетитель без записи в таблице).
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT    NOT NULL CHECK (length(name) BETWEEN 2 AND 50),
  password_hash TEXT    NOT NULL,                       -- scrypt, соль внутри строки
  role          TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  blocked       INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Сессии входа. В базе хранится только SHA-256 от токена, а не сам токен.
CREATE TABLE sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT    NOT NULL UNIQUE,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_sessions_user    ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- Сохранённые работы (проекты редактора).
CREATE TABLE projects (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  width      INTEGER NOT NULL CHECK (width  BETWEEN 1 AND 4096),
  height     INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
  data       TEXT    NOT NULL,                          -- JSON проекта: слои как PNG data-URL
  thumbnail  TEXT    NOT NULL,                          -- миниатюра для галереи
  is_public  INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_projects_user   ON projects(user_id, updated_at DESC);
CREATE INDEX idx_projects_public ON projects(is_public, updated_at DESC);
CREATE INDEX idx_projects_title  ON projects(title);
