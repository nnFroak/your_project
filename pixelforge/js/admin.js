/**
 * admin.js — панель администратора: статистика, пользователи (роль, блокировка, удаление),
 * модерация любых работ. Доступна только роли admin; сервер проверяет это на каждом запросе.
 */
import { api } from './api.js';
import { session } from './auth.js';
import { buildCard, buildPager } from './gallery.js';

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU');
const fmtBytes = (n) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`);

export function initAdmin(editor, cloud) {
  const usersView = { page: 1, q: '' };
  const projView = { page: 1 };

  async function guarded(fn) {
    try {
      await fn();
    } catch (err) {
      editor.toast(err.message);
      refresh();
    }
  }

  async function loadStats() {
    const s = await api.adminStats();
    const items = [
      ['Пользователей', s.users],
      ['Администраторов', s.admins],
      ['Заблокировано', s.blocked],
      ['Новых за 7 дней', s.newUsersWeek],
      ['Работ', s.projects],
      ['Публичных', s.publicProjects],
      ['Занято в БД', fmtBytes(s.storageBytes)],
    ];
    const box = $('admin-stats');
    box.replaceChildren();
    for (const [label, value] of items) {
      const c = el('div', 'stat');
      c.append(el('div', 'stat-value', String(value)), el('div', 'stat-label', label));
      box.append(c);
    }
  }

  async function loadUsers() {
    const res = await api.adminUsers({ q: usersView.q, page: usersView.page, limit: 10 });
    const tbody = document.querySelector('#admin-users tbody');
    tbody.replaceChildren();
    for (const u of res.items) {
      const self = u.id === session.user.id;
      const tr = el('tr');
      const cell = (content) => {
        const td = el('td');
        if (content instanceof Node) td.append(content);
        else td.textContent = content;
        return td;
      };

      const select = el('select');
      select.setAttribute('aria-label', `Роль пользователя ${u.email}`);
      for (const [value, label] of [['user', 'Пользователь'], ['admin', 'Администратор']]) {
        const o = el('option', '', label);
        o.value = value;
        select.append(o);
      }
      select.value = u.role;
      select.disabled = self;
      select.addEventListener('change', () =>
        guarded(async () => {
          await api.adminPatchUser(u.id, { role: select.value });
          editor.toast('Роль изменена');
          refresh();
        }),
      );

      const status = el('span', u.blocked ? 'badge bad' : 'badge ok', u.blocked ? 'заблокирован' : 'активен');

      const actions = el('div', 'row-actions');
      const block = el('button', '', u.blocked ? 'Разблокировать' : 'Заблокировать');
      block.type = 'button';
      block.disabled = self;
      block.addEventListener('click', () =>
        guarded(async () => {
          await api.adminPatchUser(u.id, { blocked: !u.blocked });
          editor.toast(u.blocked ? 'Пользователь разблокирован' : 'Пользователь заблокирован');
          refresh();
        }),
      );
      const del = el('button', 'danger', 'Удалить');
      del.type = 'button';
      del.disabled = self;
      del.addEventListener('click', () => {
        if (!window.confirm(`Удалить пользователя ${u.email} вместе со всеми его работами?`)) return;
        guarded(async () => {
          await api.adminDeleteUser(u.id);
          editor.toast('Пользователь удалён');
          refresh();
        });
      });
      actions.append(block, del);

      tr.append(cell(String(u.id)), cell(u.email), cell(u.name), cell(select), cell(status), cell(String(u.projects)), cell(fmtDate(u.created_at)), cell(actions));
      tbody.append(tr);
    }
    buildPager($('admin-pager'), res, (n) => {
      usersView.page = n;
      loadUsers();
    });
  }

  async function loadProjects() {
    const res = await api.listProjects({ scope: 'all', page: projView.page, limit: 6 });
    const box = $('admin-projects');
    box.replaceChildren();
    for (const p of res.items) {
      box.append(
        buildCard(p, [
          {
            label: 'Открыть',
            onClick: () =>
              guarded(async () => {
                if (await cloud.openProject(p.id)) location.hash = '#/editor';
              }),
          },
          {
            label: 'Удалить',
            danger: true,
            onClick: () => {
              if (!window.confirm(`Удалить работу «${p.title}» пользователя ${p.owner.name}?`)) return;
              guarded(async () => {
                await api.deleteProject(p.id);
                editor.toast('Работа удалена');
                refresh();
              });
            },
          },
        ]),
      );
    }
    buildPager($('admin-projects-pager'), res, (n) => {
      projView.page = n;
      loadProjects();
    });
  }

  async function refresh() {
    if (!session.user || session.user.role !== 'admin') return;
    await guarded(async () => {
      await Promise.all([loadStats(), loadUsers(), loadProjects()]);
    });
  }

  $('admin-search').addEventListener('submit', (e) => {
    e.preventDefault();
    usersView.q = $('admin-q').value.trim();
    usersView.page = 1;
    guarded(loadUsers);
  });

  return { refresh };
}
