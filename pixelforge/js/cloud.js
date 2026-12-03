/**
 * cloud.js — сохранение документа в облако и открытие сохранённых работ.
 *
 * Сохранение: если документ уже связан с работой пользователя — обновляем её (PUT),
 * иначе создаём новую (POST). В запросе уходят проект (слои как PNG), название,
 * миниатюра и признак публичности. Проверку данных повторно выполняет сервер.
 */
import { api, ApiError } from './api.js';
import { session, openAuthDialog } from './auth.js';
import { on } from './state.js';

const $ = (id) => document.getElementById(id);

export function initCloud(editor) {
  const dlg = $('dlg-cloud');
  const label = $('cloud-label');

  const syncLabel = (cloud) => {
    label.hidden = !cloud;
    label.textContent = cloud ? `☁ «${cloud.title}»` : '';
  };
  on('cloud', syncLabel);

  function openSaveDialog() {
    if (!session.user) {
      editor.toast('Войдите в систему, чтобы сохранять работы в облако');
      openAuthDialog('login');
      return;
    }
    const c = editor.cloud;
    $('cloud-title').value = c ? c.title : 'Без названия';
    $('cloud-public').checked = c ? c.is_public : false;
    $('cloud-copy-row').hidden = !(c && c.mine);
    $('cloud-copy').checked = false;
    $('cloud-error').hidden = true;
    dlg.showModal();
    $('cloud-title').select();
  }

  $('btn-save-cloud').addEventListener('click', openSaveDialog);
  $('cloud-cancel').addEventListener('click', () => dlg.close());

  $('form-cloud').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('cloud-title').value.trim();
    const isPublic = $('cloud-public').checked;
    const asCopy = $('cloud-copy').checked;
    const submit = $('cloud-submit');
    submit.disabled = true;
    try {
      const body = { title, is_public: isPublic, thumbnail: editor.makeThumbnail(), data: editor.toProject() };
      const c = editor.cloud;
      const update = c && c.mine && !asCopy;
      const res = update ? await api.updateProject(c.id, body) : await api.createProject(body);
      editor.setCloud({ id: res.id, title: res.title, is_public: isPublic, mine: true });
      editor.markSaved();
      dlg.close();
      editor.toast(update ? 'Работа обновлена' : 'Работа сохранена в облако');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        dlg.close();
        editor.toast('Сессия истекла — войдите снова');
        openAuthDialog('login');
      } else {
        const el = $('cloud-error');
        el.textContent = err.message;
        el.hidden = false;
      }
    } finally {
      submit.disabled = false;
    }
  });

  /** Открыть работу из облака в редакторе. */
  async function openProject(id) {
    if (editor.dirty && !window.confirm('Несохранённые изменения будут потеряны. Продолжить?')) return false;
    const p = await api.getProject(id);
    await editor.loadProject(p.data);
    const mine = !!session.user && (session.user.id === p.owner.id || session.user.role === 'admin');
    editor.setCloud({ id: p.id, title: p.title, is_public: p.is_public, mine });
    return true;
  }

  return { openProject };
}
