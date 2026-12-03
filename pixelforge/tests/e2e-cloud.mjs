/**
 * Сквозная проверка серверных функций в настоящем браузере:
 * регистрация, вход, роли, облачное сохранение (CRUD), галерея, админ-панель, защита от XSS, CSP.
 *
 * Перед запуском: чистая база с тестовыми данными и запущенный сервер, например
 *   DB_PATH=/tmp/e2e.db node server/seed.js && DB_PATH=/tmp/e2e.db PORT=8080 node server/index.js
 *   URL=http://127.0.0.1:8080/ node tests/e2e-cloud.mjs
 * Переменная SHOTS=папка — сохранить скриншоты ключевых сценариев (для отчёта).
 */
import { launch, sleep } from './cdp.mjs';

const BASE = (process.env.URL || 'http://127.0.0.1:8080/').replace(/\/$/, '');
const SHOTS = process.env.SHOTS;
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

const b = await launch();
const { evaluate: ev, waitFor, goto } = b;
const shot = async (name) => SHOTS && b.shot(`${SHOTS}/${name}.png`);

// Помощники внутри страницы
const helpers = `
  window.confirm = () => true;
  window.__pt = (type, x, y) => { const el = document.getElementById('canvas-overlay'); const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: r.left + x * r.width / editor.width, clientY: r.top + y * r.height / editor.height })); };
  window.__drag = (a, c) => { __pt('pointerdown', a[0], a[1]); __pt('pointermove', (a[0]+c[0])/2, (a[1]+c[1])/2); __pt('pointermove', c[0], c[1]); __pt('pointerup', c[0], c[1]); };
  window.__set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
  window.__color = (hex) => __set('prop-color', hex);
  window.__tool = (t) => document.querySelector('[data-tool=' + t + ']').click();
  window.__px = (x, y) => Array.from(editor.activeLayer.ctx.getImageData(x, y, 1, 1).data);
  window.__click = (sel) => document.querySelector(sel).click();
  window.__text = (sel) => (document.querySelector(sel)?.textContent || '').trim();
  window.__go = (hash) => { location.hash = hash; return new Promise((r) => setTimeout(r, 400)); };
  true;
`;
const rowWith = (text) => waitFor(`(document.querySelector('#admin-users tbody tr td:nth-child(2)')?.textContent || '').includes(${JSON.stringify(text)}) && document.querySelectorAll('#admin-users tbody tr').length === 1`);
const fresh = async () => { await goto(BASE + '/'); await ev(helpers); await b.waitFor('typeof editor === "object"'); };

async function login(email, password) {
  await ev(`__click('#btn-login')`);
  await ev(`__set('auth-email', ${JSON.stringify(email)}); __set('auth-password', ${JSON.stringify(password)}); document.getElementById('form-auth').requestSubmit();`);
  return waitFor(`document.getElementById('btn-logout').hidden === false`);
}
async function logout() {
  await ev(`__click('#btn-logout')`);
  return waitFor(`document.getElementById('btn-login').hidden === false`);
}

await fresh();

/* ---------- Гость ---------- */
check('гость: видна кнопка «Войти», админ-раздела нет',
  (await ev(`document.getElementById('btn-login').hidden === false && document.getElementById('nav-admin').hidden === true`)) === true);
await ev(`__go('#/admin')`);
await sleep(300);
check('гость: #/admin перенаправляет в редактор',
  (await ev(`location.hash === '#/editor' && document.getElementById('view-editor').hidden === false`)) === true);
await ev(`__click('#btn-save-cloud')`);
check('гость: «В облако» открывает окно входа', (await ev(`document.getElementById('dlg-auth').open`)) === true);
await ev(`document.getElementById('auth-cancel').click()`);

/* ---------- Регистрация ---------- */
const email = `user${Date.now()}@example.com`;
await ev(`__click('#btn-login'); document.querySelector('#dlg-auth [data-mode=register]').click();`);
await shot('04-register');
await ev(`__set('auth-name', 'Мария'); __set('auth-email', ${JSON.stringify(email)}); __set('auth-password', 'слабый'); document.getElementById('form-auth').requestSubmit();`);
await waitFor(`document.getElementById('auth-error').hidden === false`);
check('регистрация: слабый пароль отклонён с сообщением', /Пароль/.test(await ev(`__text('#auth-error')`)), await ev(`__text('#auth-error')`));
await ev(`__set('auth-password', 'Strong123'); document.getElementById('form-auth').requestSubmit();`);
check('регистрация: успех, имя в шапке', await waitFor(`document.getElementById('auth-user').textContent.startsWith('Мария')`));
check('регистрация: диалог закрыт', (await ev(`document.getElementById('dlg-auth').open`)) === false);

/* ---------- Создание (Create) ---------- */
await ev(`__tool('ellipse'); document.getElementById('prop-fill-shapes').checked = true; document.getElementById('prop-fill-shapes').dispatchEvent(new Event('change')); __color('#3e63dd'); __drag([100,100],[400,400]);
          __tool('brush'); __color('#e5484d'); __set('prop-size', 14); __drag([150,450],[650,450]);`);
await ev(`__click('#btn-save-cloud')`);
await ev(`__set('cloud-title', 'Синий круг'); document.getElementById('form-cloud').requestSubmit();`);
check('CRUD Create: работа сохранена, подпись в панели', await waitFor(`document.getElementById('cloud-label').textContent.includes('Синий круг')`));
await shot('05-editor-cloud');

/* ---------- Чтение и галерея (Read) ---------- */
await ev(`__go('#/gallery')`);
check('CRUD Read: в «Моих работах» одна карточка', await waitFor(`document.querySelectorAll('#gallery-grid .card').length === 1`));
await ev(`__set('gallery-q', 'нет такой'); document.getElementById('gallery-search').requestSubmit()`);
check('поиск: ничего не найдено', await waitFor(`document.getElementById('gallery-msg').textContent === 'Ничего не найдено.'`));
await ev(`__set('gallery-q', 'круг'); document.getElementById('gallery-search').requestSubmit()`);
check('поиск: найдена по части названия', await waitFor(`document.querySelectorAll('#gallery-grid .card').length === 1`));
await ev(`__set('gallery-q', ''); document.getElementById('gallery-search').requestSubmit()`);
// Список перерисовывается: ждём, пока карточка снова появится (иначе клик придётся по удалённому элементу).
await waitFor(`document.getElementById('gallery-msg').textContent === '' && document.querySelectorAll('#gallery-grid .card').length === 1`);

/* ---------- Открыть и обновить (Update) ---------- */
await ev(`document.querySelector('#gallery-grid .card button').click()`);
await waitFor(`location.hash === '#/editor'`);
await sleep(500);
check('открытие из облака: пиксели на месте (синий круг)', JSON.stringify(await ev(`__px(250,250)`)) === '[62,99,221,255]', JSON.stringify(await ev(`__px(250,250)`)));
await ev(`__tool('line'); __color('#30a46c'); __drag([50,50],[750,60]); __click('#btn-save-cloud')`);
check('Update: у существующей работы есть «Как копию»', (await ev(`document.getElementById('cloud-copy-row').hidden`)) === false);
await ev(`document.getElementById('form-cloud').requestSubmit()`);
await waitFor(`document.getElementById('dlg-cloud').open === false`);
const count = await ev(`fetch('/api/projects?scope=mine', {credentials:'same-origin'}).then(r=>r.json()).then(j=>j.total)`);
check('Update: работа обновлена, а не продублирована', count === 1, `работ: ${count}`);

/* ---------- XSS ---------- */
await ev(`window.__xss = 0; editor.newDocument(300, 200, '#ffffff'); __click('#btn-save-cloud')`);
await ev(`__set('cloud-title', '<img src=x onerror="window.__xss=1"> <b>жирный</b>'); document.getElementById('form-cloud').requestSubmit();`);
const xssSaved = await waitFor(`document.getElementById('dlg-cloud').open === false`);
if (!xssSaved) check('XSS-сценарий: работа с «опасным» названием сохранена', false, await ev(`__text('#cloud-error')`));
await ev(`__go('#/gallery')`);
await waitFor(`document.querySelectorAll('#gallery-grid .card').length === 2`);
await sleep(300);
const xssOk = (await ev(`[...document.querySelectorAll('#gallery-grid .card-title')].some(e => e.textContent.includes('<img src=x') && !e.querySelector('img,b'))`)) === true;
check('XSS: HTML в названии показан как текст', xssOk, xssOk ? '' : await ev(`fetch('/api/projects?scope=mine',{credentials:'same-origin'}).then(r=>r.json()).then(j=>JSON.stringify(j.items.map(p=>p.title)) + ' | карточек: ' + document.querySelectorAll('#gallery-grid .card').length + ' | msg: ' + document.getElementById('gallery-msg').textContent + ' | cloud: ' + JSON.stringify(editor.cloud) + ' | hash: ' + location.hash + ' | запросы: ' + performance.getEntriesByType('resource').filter(r=>r.name.includes('/api/projects?')).slice(-4).map(r=>decodeURIComponent(r.name.split('/api/')[1])).join(' ; '))`));
check('XSS: обработчик onerror не выполнился', (await ev(`window.__xss`)) === 0);
await shot('06-gallery');

/* ---------- Публичная галерея ---------- */
await ev(`document.querySelector('#view-gallery [data-scope=public]').click()`);
await waitFor(`document.querySelectorAll('#gallery-grid .card').length >= 1`);
check('публичная галерея содержит работы других пользователей', (await ev(`document.querySelectorAll('#gallery-grid .card').length`)) >= 2);
check('в публичной галерее нет приватных работ этого пользователя', (await ev(`![...document.querySelectorAll('#gallery-grid .card-title')].some(e => e.textContent.includes('Синий круг'))`)) === true);

/* ---------- Delete ---------- */
await ev(`document.querySelector('#view-gallery [data-scope=mine]').click()`);
await waitFor(`document.querySelectorAll('#gallery-grid .card').length === 2`);
await ev(`document.querySelector('#gallery-grid .card .danger').click()`);
check('CRUD Delete: карточка удалена', await waitFor(`document.querySelectorAll('#gallery-grid .card').length === 1`));

/* ---------- Роль «пользователь» не пускает в админку ---------- */
await ev(`__go('#/admin')`);
await sleep(300);
check('пользователь: админ-панель недоступна', (await ev(`location.hash === '#/editor'`)) === true);
const apiAsUser = await ev(`fetch('/api/admin/users', {credentials:'same-origin'}).then(r=>r.status)`);
check('пользователь: API админ-панели отвечает 403', apiAsUser === 403, String(apiAsUser));

/* ---------- Выход ---------- */
check('выход из системы', await logout());
const meAfter = await ev(`fetch('/api/auth/me', {credentials:'same-origin'}).then(r=>r.json()).then(j=>j.user)`);
check('после выхода сессия на сервере недействительна', meAfter === null);
await ev(`__go('#/gallery')`);
check('гость: «Мои работы» предлагает войти', await waitFor(`document.querySelector('#gallery-grid .empty') !== null`));

/* ---------- Администратор ---------- */
await ev(`__go('#/editor')`);
check('вход администратора', await login('admin@example.com', 'Admin12345'));
check('админ: виден пункт «Админ-панель»', (await ev(`document.getElementById('nav-admin').hidden`)) === false);
await ev(`__go('#/admin')`);
check('админ: панель открывается', await waitFor(`location.hash === '#/admin' && document.querySelectorAll('#admin-stats .stat').length >= 6`));
check('админ: таблица пользователей заполнена', await waitFor(`document.querySelectorAll('#admin-users tbody tr').length >= 4`));
await sleep(400);
await shot('07-admin');

// Блокировка пользователя Мария
await ev(`__set('admin-q', ${JSON.stringify(email)}); document.getElementById('admin-search').requestSubmit()`);
await rowWith(email);
await ev(`document.querySelector('#admin-users tbody tr .row-actions button').click()`);
check('админ: пользователь заблокирован', await waitFor(`document.querySelector('#admin-users tbody tr .badge').textContent === 'заблокирован'`));
const blockedLogin = await ev(`fetch('/api/auth/login', {method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'PixelForge'}, body: JSON.stringify({email: ${JSON.stringify(email)}, password: 'Strong123'})}).then(r=>r.status)`);
check('заблокированный не может войти (403)', blockedLogin === 403, String(blockedLogin));

// Смена роли
await ev(`__set('admin-q', 'anna'); document.getElementById('admin-search').requestSubmit()`);
await rowWith('anna@');
await ev(`{ const s = document.querySelector('#admin-users tbody tr select'); s.value = 'admin'; s.dispatchEvent(new Event('change', {bubbles:true}));}`);
check('админ: роль пользователя изменена', await waitFor(`document.querySelector('#admin-users tbody tr select').value === 'admin'`));
const annaRole = await ev(`fetch('/api/admin/users?q=anna@',{credentials:'same-origin'}).then(r=>r.json()).then(j=>j.items[0].role)`);
check('роль Анны на сервере изменена (проверка через API)', annaRole === 'admin', annaRole);
await ev(`{ const s = document.querySelector('#admin-users tbody tr select'); s.value = 'user'; s.dispatchEvent(new Event('change', {bubbles:true}));}`);
await waitFor(`document.querySelector('#admin-users tbody tr select').value === 'user'`);

// Защита от самоблокировки
await ev(`__set('admin-q', 'admin@'); document.getElementById('admin-search').requestSubmit()`);
await rowWith('admin@');
check('админ: нельзя изменить собственную учётную запись (кнопки отключены)', (await ev(`[...document.querySelectorAll('#admin-users tbody tr button')].every(x => x.disabled) && document.querySelector('#admin-users tbody tr select').disabled`)) === true);

// Модерация: удаление чужой работы
await ev(`__set('admin-q', ''); document.getElementById('admin-search').requestSubmit()`);
await waitFor(`document.querySelectorAll('#admin-projects .card').length >= 1`);
const before = await ev(`fetch('/api/projects?scope=all&limit=50',{credentials:'same-origin'}).then(r=>r.json()).then(j=>j.total)`);
await ev(`document.querySelector('#admin-projects .card .danger').click()`);
await sleep(700);
const afterDel = await ev(`fetch('/api/projects?scope=all&limit=50',{credentials:'same-origin'}).then(r=>r.json()).then(j=>j.total)`);
check('модерация: админ удалил чужую работу', afterDel === before - 1, `${before} → ${afterDel}`);

// Удаление пользователя
await ev(`__set('admin-q', ${JSON.stringify(email)}); document.getElementById('admin-search').requestSubmit()`);
await rowWith(email);
await ev(`document.querySelector('#admin-users tbody tr .danger').click()`);
check('админ: пользователь удалён', await waitFor(`document.querySelectorAll('#admin-users tbody tr').length === 0`));

/* ---------- Адаптивность ---------- */
await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
await ev(`__go('#/gallery')`);
await sleep(400);
check('мобильная ширина: нет горизонтальной прокрутки страницы', (await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true,
  String(await ev(`document.documentElement.scrollWidth + ' / ' + window.innerWidth`)));
await shot('08-mobile');
await b.send('Emulation.clearDeviceMetricsOverride');

/* ---------- Итоги ---------- */
const real = b.problems.filter((p) => !/^log\(network\).*status of 4\d\d/.test(p)); // 4xx мы вызываем намеренно
check('нет ошибок JS и нарушений CSP', real.length === 0, real.join(' | '));
console.log(results.join('\n'));
const ok = results.filter((r) => r.startsWith('OK')).length;
console.log(`\nИтого: ${ok} / ${results.length}`);
b.close();
process.exit(ok === results.length ? 0 : 1);
