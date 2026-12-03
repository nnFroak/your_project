-- Тестовые данные (seed) для PixelForge.
-- Применять ПОСЛЕ db/schema.sql:   sqlite3 data/pixelforge.db < db/schema.sql < db/seed.sql
-- (или просто: npm run seed — он создаёт те же записи с более «живыми» миниатюрами).
--
-- Учётные записи (ТОЛЬКО для разработки, в рабочей системе удалить!):
--   admin@example.com / Admin12345  — администратор
--   anna@example.com  / Anna12345   — пользователь
--   ivan@example.com  / Ivan12345   — пользователь
-- Пароли хранятся хешами scrypt, как и в рабочем режиме.

PRAGMA foreign_keys = ON;
BEGIN;

INSERT INTO users (id, email, name, password_hash, role) VALUES
  (1, 'admin@example.com', 'Администратор', 'scrypt$16384$8$1$oFT7Ct7AffsiHBwBuDEpuw==$wW3Gxy7LbCdFbK8crAWJyFmQq7b+yFF2BGJlRC6E4l9/BPOwcCjQAbO+1YVCrb1KpXPZ0jIILtTAtCvp0cj04w==', 'admin'),
  (2, 'anna@example.com', 'Анна', 'scrypt$16384$8$1$1WRhp/dXjKEznp85iDSWZA==$8Y5qaf+OGWCzY25AgXwYsLCIeOjyfSQ/LUI0PTiufXxoyQJaGekl7KG31tmAEYrUEOe+Y2eg/k0oZ2ILRW+Dfw==', 'user'),
  (3, 'ivan@example.com', 'Иван', 'scrypt$16384$8$1$/Y8BqM/g7MIC8Zdos/GNIA==$w56YNZLIV0LV73tpefAOJ2Cgq8Qhq7d9UV2A1+gnDZXPOFluvkPa+7yNsx0V1WvobhrVk4TyoBbpnyqNlCNCgw==', 'user');

INSERT INTO projects (user_id, title, width, height, data, thumbnail, is_public) VALUES
  (2, 'Рассвет', 1, 1, '{"app":"PixelForge","version":1,"width":1,"height":1,"activeIndex":0,"layers":[{"name":"Рассвет","visible":true,"opacity":1,"blend":"source-over","data":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="}]}', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 1),
  (2, 'Эскиз (черновик)', 1, 1, '{"app":"PixelForge","version":1,"width":1,"height":1,"activeIndex":0,"layers":[{"name":"Эскиз (черновик)","visible":true,"opacity":1,"blend":"source-over","data":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="}]}', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 0),
  (3, 'Закат', 1, 1, '{"app":"PixelForge","version":1,"width":1,"height":1,"activeIndex":0,"layers":[{"name":"Закат","visible":true,"opacity":1,"blend":"source-over","data":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="}]}', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 1);

COMMIT;
