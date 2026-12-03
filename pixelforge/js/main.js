/**
 * main.js — точка входа приложения. Создаёт редактор и подключает модули.
 */
import { Editor } from './editor.js';
import { initUI } from './ui.js';
import { initInput } from './input.js';
import { initFiles } from './files.js';
import { initRouter } from './router.js';
import { initAuth, session } from './auth.js';
import { initCloud } from './cloud.js';
import { initGallery } from './gallery.js';
import { initAdmin } from './admin.js';

const editor = new Editor({
  main: document.getElementById('canvas-main'),
  overlay: document.getElementById('canvas-overlay'),
  stage: document.getElementById('stage'),
  workspace: document.getElementById('workspace'),
});

initUI(editor);
const { saveAs } = initFiles(editor);
initInput(editor, { saveAs });

// Первый документ: белый холст 800×600.
editor.newDocument(800, 600, '#ffffff');

// Сначала выясняем, вошёл ли пользователь: от этого зависит доступ к разделам.
await initAuth(editor);
const cloud = initCloud(editor);
const gallery = initGallery(editor, cloud);
const admin = initAdmin(editor, cloud);

// Маршрутизатор. Закрытые разделы: админ-панель только для роли admin.
let firstRoute = true;
initRouter((route) => {
  if (route === 'admin' && !(session.user && session.user.role === 'admin')) {
    editor.toast(session.user ? 'Раздел доступен только администратору' : 'Войдите как администратор');
    return 'editor';
  }
  if (route === 'editor') {
    requestAnimationFrame(() => {
      if (firstRoute) editor.fitToView();
      firstRoute = false;
    });
  }
  if (route === 'gallery') gallery.refresh();
  if (route === 'admin') admin.refresh();
  return route;
});

// Доступ из консоли браузера для отладки: window.editor
window.editor = editor;
