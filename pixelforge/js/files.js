/**
 * files.js — открытие и сохранение файлов.
 *
 * Всё происходит локально в браузере: файлы никуда не отправляются.
 * Поддерживается: открытие изображения, вставка слоем (кнопка, перетаскивание,
 * вставка из буфера обмена), экспорт PNG/JPG, сохранение и загрузка проекта (JSON).
 */
const $ = (id) => document.getElementById(id);

/** Прочитать файл-картинку в HTMLImageElement. */
function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Выберите файл изображения (PNG, JPG, GIF, WebP…)'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать изображение'));
    };
    img.src = url;
  });
}

/** Скачать Blob как файл. */
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function initFiles(editor) {
  const confirmDiscard = () =>
    !editor.dirty || window.confirm('Несохранённые изменения будут потеряны. Продолжить?');

  const wrap = (promise) =>
    promise.catch((err) => editor.toast(err.message || 'Ошибка'));

  /** Сохранение результата: png | jpg | project */
  async function saveAs(kind) {
    try {
      if (kind === 'png') {
        download(await editor.exportBlob('image/png'), 'image.png');
      } else if (kind === 'jpg') {
        download(await editor.exportBlob('image/jpeg', 0.92), 'image.jpg');
      } else {
        const json = JSON.stringify(editor.toProject());
        download(new Blob([json], { type: 'application/json' }), 'project.pixelforge.json');
      }
      editor.markSaved();
      editor.toast('Файл сохранён');
    } catch (err) {
      editor.toast(err.message || 'Ошибка сохранения');
    }
  }

  $('btn-save-png').addEventListener('click', () => saveAs('png'));
  $('btn-save-jpg').addEventListener('click', () => saveAs('jpg'));
  $('btn-save-project').addEventListener('click', () => saveAs('project'));

  // Открыть изображение как новый документ
  $('btn-open').addEventListener('click', () => {
    if (confirmDiscard()) $('file-open-image').click();
  });
  $('file-open-image').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) wrap(loadImageFile(file).then((img) => editor.openImage(img)));
  });

  // Вставить изображение новым слоем
  $('btn-add-image').addEventListener('click', () => $('file-add-image').click());
  $('file-add-image').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) wrap(loadImageFile(file).then((img) => editor.addImageLayer(img)));
  });

  // Открыть проект
  $('btn-open-project').addEventListener('click', () => {
    if (confirmDiscard()) $('file-project').click();
  });
  $('file-project').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    wrap(
      file.text().then((text) => {
        let obj;
        try {
          obj = JSON.parse(text);
        } catch {
          throw new Error('Файл повреждён: это не JSON');
        }
        return editor.loadProject(obj);
      }),
    );
  });

  // Перетаскивание файла на рабочую область — вставка слоем (безопасно: можно отменить)
  const ws = editor.workspace;
  ws.addEventListener('dragover', (e) => {
    e.preventDefault();
    ws.classList.add('dragover');
  });
  ws.addEventListener('dragleave', () => ws.classList.remove('dragover'));
  ws.addEventListener('drop', (e) => {
    e.preventDefault();
    ws.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) wrap(loadImageFile(file).then((img) => editor.addImageLayer(img)));
  });

  // Вставка из буфера обмена (Ctrl+V)
  document.addEventListener('paste', (e) => {
    if (document.getElementById('view-editor').hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) wrap(loadImageFile(item.getAsFile()).then((img) => editor.addImageLayer(img)));
  });

  // Предупреждение при закрытии вкладки с несохранёнными изменениями
  window.addEventListener('beforeunload', (e) => {
    if (editor.dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  return { saveAs };
}
