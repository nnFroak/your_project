/**
 * auth.js — вход, регистрация, выход и отображение текущего пользователя.
 *
 * Роли на клиенте: гость (user === null), пользователь ('user'), администратор ('admin').
 * Скрытие кнопок — только удобство: реальные права проверяет сервер на каждом запросе.
 */
import { api } from './api.js';
import { emit } from './state.js';

const $ = (id) => document.getElementById(id);

export const session = { user: null };

function render() {
  const u = session.user;
  $('auth-user').hidden = !u;
  $('auth-user').textContent = u ? `${u.name}${u.role === 'admin' ? ' · админ' : ''}` : '';
  $('btn-login').hidden = !!u;
  $('btn-logout').hidden = !u;
  $('nav-admin').hidden = !(u && u.role === 'admin');
  emit('auth', u);
}

export function setUser(user) {
  session.user = user;
  render();
}

/** Открыть окно входа. mode: 'login' | 'register'. */
export function openAuthDialog(mode = 'login') {
  setMode(mode);
  $('auth-error').hidden = true;
  $('auth-password').value = '';
  const dlg = $('dlg-auth');
  if (!dlg.open) dlg.showModal();
  $('auth-email').focus();
}

let mode = 'login';
function setMode(m) {
  mode = m;
  const reg = m === 'register';
  document.querySelectorAll('#dlg-auth [data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === m)));
  $('auth-title').textContent = reg ? 'Регистрация' : 'Вход';
  $('auth-submit').textContent = reg ? 'Создать аккаунт' : 'Войти';
  $('auth-name-row').hidden = !reg;
  $('auth-hint').hidden = !reg;
  $('auth-password').autocomplete = reg ? 'new-password' : 'current-password';
}

function showError(message) {
  const el = $('auth-error');
  el.textContent = message;
  el.hidden = false;
}

/** Узнать, вошёл ли пользователь (cookie сессии). Ошибки сети не критичны: редактор работает и без сервера. */
export async function initAuth(editor) {
  try {
    setUser((await api.me()).user);
  } catch {
    setUser(null);
  }

  $('btn-login').addEventListener('click', () => openAuthDialog('login'));
  $('btn-logout').addEventListener('click', async () => {
    try {
      await api.logout();
    } catch {
      /* сессия всё равно будет сброшена на клиенте */
    }
    setUser(null);
    editor.setCloud(null);
    editor.toast('Вы вышли из системы');
    if (location.hash === '#/admin') location.hash = '#/editor';
  });

  document.querySelectorAll('#dlg-auth [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('auth-cancel').addEventListener('click', () => $('dlg-auth').close());

  $('form-auth').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('auth-error').hidden = true;
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    const submit = $('auth-submit');
    submit.disabled = true;
    try {
      const body = mode === 'register' ? { email, name: $('auth-name').value.trim(), password } : { email, password };
      const { user } = await (mode === 'register' ? api.register(body) : api.login(body));
      setUser(user);
      $('dlg-auth').close();
      $('auth-password').value = '';
      editor.toast(mode === 'register' ? 'Аккаунт создан, вы вошли в систему' : `Здравствуйте, ${user.name}!`);
    } catch (err) {
      showError(err.message);
    } finally {
      submit.disabled = false;
    }
  });
}
