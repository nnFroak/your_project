/**
 * gallery.js — раздел «Работы»: свои работы и публичная галерея (поиск, пагинация, удаление).
 *
 * Весь текст из ответов сервера (названия, имена) вставляется через textContent,
 * а миниатюры — через img.src (сервер пропускает только PNG/JPEG data-URL),
 * поэтому внедрить HTML или скрипт через название работы нельзя.
 */
import { api, ApiError } from './api.js';
import { session, openAuthDialog } from './auth.js';
import { on } from './state.js';

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const fmtDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Карточка работы. actions — массив { label, onClick, danger }. */
export function buildCard(p, actions) {
  const card = el('article', 'card');
  const img = el('img');
  img.src = p.thumbnail;
  img.alt = `Миниатюра: ${p.title}`;
  img.loading = 'lazy';
  const body = el('div', 'card-body');
  const title = el('h3', 'card-title', p.title);
  title.title = p.title;
  const meta = el('p', 'card-meta', `${p.owner.name} · ${p.width}×${p.height} · ${fmtDate(p.updated_at)}`);
  body.append(title, meta);
  if (p.is_public) body.append(el('span', 'badge', 'публичная'));
  const row = el('div', 'card-actions');
  for (const a of actions) {
    const b = el('button', a.danger ? 'danger' : '', a.label);
    b.type = 'button';
    b.addEventListener('click', a.onClick);
    row.append(b);
  }
  card.append(img, body, row);
  return card;
}

/** Постраничная навигация. */
export function buildPager(container, { page, pages, total }, go) {
  container.replaceChildren();
  if (total === 0) return;
  const prev = el('button', '', '← Назад');
  const next = el('button', '', 'Вперёд →');
  prev.type = next.type = 'button';
  prev.disabled = page <= 1;
  next.disabled = page >= pages;
  prev.addEventListener('click', () => go(page - 1));
  next.addEventListener('click', () => go(page + 1));
  container.append(prev, el('span', 'muted', `Страница ${page} из ${pages} · всего ${total}`), next);
}

export function initGallery(editor, cloud) {
  const view = { scope: 'mine', page: 1, q: '' };
  const grid = $('gallery-grid');
  const msg = $('gallery-msg');

  async function open(id) {
    try {
      if (await cloud.openProject(id)) location.hash = '#/editor';
    } catch (err) {
      editor.toast(err.message);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Удалить работу «${p.title}»? Это действие нельзя отменить.`)) return;
    try {
      await api.deleteProject(p.id);
      if (editor.cloud && editor.cloud.id === p.id) editor.setCloud(null);
      editor.toast('Работа удалена');
      refresh();
    } catch (err) {
      editor.toast(err.message);
    }
  }

  let seq = 0; // номер запроса: ответ на устаревший запрос игнорируется

  async function refresh() {
    const mySeq = ++seq;
    grid.replaceChildren();
    $('gallery-pager').replaceChildren();
    if (view.scope === 'mine' && !session.user) {
      msg.textContent = '';
      const box = el('div', 'empty');
      box.append(el('p', '', 'Войдите, чтобы сохранять работы и видеть их здесь.'));
      const b = el('button', 'primary', 'Войти или зарегистрироваться');
      b.type = 'button';
      b.addEventListener('click', () => openAuthDialog('login'));
      box.append(b);
      grid.append(box);
      return;
    }
    msg.textContent = 'Загрузка…';
    try {
      const res = await api.listProjects({ scope: view.scope, q: view.q, page: view.page, limit: 12 });
      if (mySeq !== seq) return;
      if (res.items.length === 0) {
        msg.textContent = view.q ? 'Ничего не найдено.' : view.scope === 'mine' ? 'У вас пока нет сохранённых работ. Нарисуйте что-нибудь и нажмите «☁ В облако».' : 'В публичной галерее пока пусто.';
      } else {
        msg.textContent = '';
      }
      for (const p of res.items) {
        const mine = session.user && p.owner.id === session.user.id;
        const actions = [{ label: 'Открыть', onClick: () => open(p.id) }];
        if (mine) actions.push({ label: 'Удалить', danger: true, onClick: () => remove(p) });
        grid.append(buildCard(p, actions));
      }
      buildPager($('gallery-pager'), res, (n) => {
        view.page = n;
        refresh();
      });
    } catch (err) {
      if (mySeq !== seq) return;
      msg.textContent = err instanceof ApiError && err.status === 401 ? 'Сессия истекла — войдите снова.' : err.message;
    }
  }

  document.querySelectorAll('#view-gallery [data-scope]').forEach((b) =>
    b.addEventListener('click', () => {
      view.scope = b.dataset.scope;
      view.page = 1;
      document.querySelectorAll('#view-gallery [data-scope]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      refresh();
    }),
  );
  $('gallery-search').addEventListener('submit', (e) => {
    e.preventDefault();
    view.q = $('gallery-q').value.trim();
    view.page = 1;
    refresh();
  });
  on('auth', () => {
    if (!$('view-gallery').hidden) refresh();
  });

  return { refresh };
}
