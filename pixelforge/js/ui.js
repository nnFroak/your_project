/**
 * ui.js — панели интерфейса: инструменты, свойства, слои, фильтры, диалоги.
 *
 * Здесь нет логики рисования — только связывание элементов страницы с
 * состоянием (state.js) и ядром (Editor). Названия слоёв и другие строки
 * выводятся через textContent, а не innerHTML: данные из файла проекта
 * недоверенные, и так исключается внедрение HTML-кода (XSS).
 */
import { state, set, on } from './state.js';
import { FILTERS } from './filters.js';
import { BLEND_MODES } from './layers.js';
import { getTool } from './tools.js';

const $ = (id) => document.getElementById(id);

const SWATCHES = [
  '#1e1e1e', '#ffffff', '#e5484d', '#f76b15', '#f5d90a', '#30a46c',
  '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#e93d82', '#8b5e3c',
];

export function initUI(editor) {
  initTools();
  initProps();
  initLayers(editor);
  initFilters(editor);
  initActions(editor);
  initNewDialog(editor);
  initStatus(editor);
  initToast();
}

/* ---------- Инструменты ---------- */

function initTools() {
  const buttons = document.querySelectorAll('#toolbar [data-tool]');
  buttons.forEach((b) => b.addEventListener('click', () => set({ tool: b.dataset.tool })));

  const sync = () => {
    buttons.forEach((b) => {
      const active = b.dataset.tool === state.tool;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    // Показываем только те настройки, которые нужны текущему инструменту.
    document.querySelectorAll('.row[data-for]').forEach((row) => {
      row.hidden = !row.dataset.for.split(' ').includes(state.tool);
    });
  };
  on('state', sync);
  sync();
}

/* ---------- Свойства инструмента ---------- */

function initProps() {
  const bindRange = (rangeId, outId, key, suffix = '') => {
    const range = $(rangeId);
    const out = $(outId);
    const sync = () => {
      range.value = state[key];
      out.textContent = state[key] + suffix;
    };
    range.addEventListener('input', () => set({ [key]: Number(range.value) }));
    on('state', sync);
    sync();
  };
  bindRange('prop-size', 'prop-size-val', 'size');
  bindRange('prop-opacity', 'prop-opacity-val', 'opacity', '%');
  bindRange('prop-tolerance', 'prop-tolerance-val', 'tolerance');

  const color = $('prop-color');
  color.addEventListener('input', () => set({ color: color.value }));
  on('state', () => {
    color.value = state.color;
  });
  color.value = state.color;

  const fillShapes = $('prop-fill-shapes');
  fillShapes.addEventListener('change', () => set({ fillShapes: fillShapes.checked }));

  const box = $('swatches');
  SWATCHES.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.background = c;
    b.title = c;
    b.setAttribute('aria-label', `Цвет ${c}`);
    b.addEventListener('click', () => set({ color: c }));
    box.appendChild(b);
  });
}

/* ---------- Слои ---------- */

function initLayers(editor) {
  const list = $('layers-list');
  const opacity = $('layer-opacity');
  const opacityOut = $('layer-opacity-val');
  const blend = $('layer-blend');

  BLEND_MODES.forEach(([value, label]) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    blend.appendChild(o);
  });

  function thumb(layer) {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 30;
    const ctx = c.getContext('2d');
    const k = Math.min(c.width / layer.width, c.height / layer.height);
    const w = layer.width * k;
    const h = layer.height * k;
    ctx.drawImage(layer.canvas, (c.width - w) / 2, (c.height - h) / 2, w, h);
    return c;
  }

  function render() {
    list.replaceChildren();
    const layers = editor.stack.layers;
    // Верхний слой — в начале списка
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const li = document.createElement('li');
      li.className = 'layer' + (layer.id === editor.stack.activeId ? ' active' : '');

      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'eye';
      eye.textContent = layer.visible ? '●' : '○';
      eye.title = layer.visible ? 'Скрыть слой' : 'Показать слой';
      eye.setAttribute('aria-label', eye.title);
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        const old = layer.visible;
        editor.setLayerProp(layer, 'visible', !old);
        editor.commitLayerProp(layer, 'visible', old, 'Видимость слоя');
      });

      const t = document.createElement('span');
      t.className = 'thumb';
      t.appendChild(thumb(layer));

      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = layer.name;
      name.title = 'Двойной щелчок — переименовать';
      name.addEventListener('dblclick', () => {
        const value = window.prompt('Название слоя', layer.name);
        if (value && value.trim()) {
          const old = layer.name;
          editor.setLayerProp(layer, 'name', value.trim().slice(0, 40));
          editor.commitLayerProp(layer, 'name', old, 'Переименование слоя');
        }
      });

      li.append(eye, t, name);
      li.addEventListener('click', () => editor.selectLayer(layer));
      list.appendChild(li);
    }
    syncProps();
  }

  function syncProps() {
    const layer = editor.activeLayer;
    opacity.disabled = blend.disabled = !layer;
    if (!layer) return;
    opacity.value = Math.round(layer.opacity * 100);
    opacityOut.textContent = `${opacity.value}%`;
    blend.value = layer.blend;
  }

  // Прозрачность: «живое» изменение при перетаскивании, в историю — по отпусканию.
  let oldOpacity = null;
  opacity.addEventListener('input', () => {
    const layer = editor.activeLayer;
    if (!layer) return;
    if (oldOpacity === null) oldOpacity = layer.opacity;
    editor.setLayerProp(layer, 'opacity', Number(opacity.value) / 100);
    opacityOut.textContent = `${opacity.value}%`;
  });
  opacity.addEventListener('change', () => {
    const layer = editor.activeLayer;
    if (layer && oldOpacity !== null) editor.commitLayerProp(layer, 'opacity', oldOpacity, 'Прозрачность слоя');
    oldOpacity = null;
  });

  blend.addEventListener('change', () => {
    const layer = editor.activeLayer;
    if (!layer) return;
    const old = layer.blend;
    editor.setLayerProp(layer, 'blend', blend.value);
    editor.commitLayerProp(layer, 'blend', old, 'Режим смешивания');
  });

  const withLayer = (fn) => () => {
    const layer = editor.activeLayer;
    if (layer) fn(layer);
  };
  $('btn-layer-add').addEventListener('click', () => editor.addLayer());
  $('btn-layer-dup').addEventListener('click', withLayer((l) => editor.duplicateLayer(l)));
  $('btn-layer-del').addEventListener('click', withLayer((l) => editor.removeLayer(l)));
  $('btn-layer-up').addEventListener('click', withLayer((l) => editor.moveLayer(l, 1)));
  $('btn-layer-down').addEventListener('click', withLayer((l) => editor.moveLayer(l, -1)));
  $('btn-layer-merge').addEventListener('click', withLayer((l) => editor.mergeDown(l)));

  on('change', render);
  on('document', render);
}

/* ---------- Фильтры ---------- */

function initFilters(editor) {
  const box = $('filters-list');
  FILTERS.forEach((def) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = def.name;
    b.addEventListener('click', () => {
      const layer = editor.activeLayer;
      if (!layer) return;
      if (!layer.visible) {
        editor.toast('Слой скрыт — включите его видимость');
        return;
      }
      if (def.params.length === 0) editor.applyFilter(def);
      else openFilterDialog(editor, def);
    });
    box.appendChild(b);
  });
  $('btn-flip-h').addEventListener('click', () => editor.flipLayer(true));
  $('btn-flip-v').addEventListener('click', () => editor.flipLayer(false));
}

function openFilterDialog(editor, def) {
  const dlg = $('dlg-filter');
  const box = $('filter-params');
  const session = editor.startFilterSession();
  if (!session) return;

  $('filter-title').textContent = def.name;
  box.replaceChildren();

  const params = {};
  let raf = 0;
  const refresh = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => session.update(def, { ...params }));
  };

  def.params.forEach((p) => {
    params[p.key] = p.value;
    const row = document.createElement('div');
    row.className = 'row';
    const label = document.createElement('label');
    label.textContent = p.label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = p.min;
    input.max = p.max;
    input.value = p.value;
    const out = document.createElement('output');
    out.textContent = p.value;
    input.addEventListener('input', () => {
      params[p.key] = Number(input.value);
      out.textContent = input.value;
      refresh(); // предпросмотр обновляется не чаще одного раза за кадр
    });
    row.append(label, input, out);
    box.appendChild(row);
  });

  let finished = false;
  const finish = (apply) => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    if (apply) {
      session.update(def, { ...params });
      session.commit(def.name);
    } else {
      session.cancel();
    }
    if (dlg.open) dlg.close();
  };
  $('filter-ok').onclick = () => finish(true);
  $('filter-cancel').onclick = () => finish(false);
  dlg.oncancel = (e) => {
    e.preventDefault(); // Esc
    finish(false);
  };

  dlg.showModal();
  refresh();
}

/* ---------- Кнопки действий, масштаб, история ---------- */

function initActions(editor) {
  const undo = $('btn-undo');
  const redo = $('btn-redo');
  undo.addEventListener('click', () => editor.history.undo());
  redo.addEventListener('click', () => editor.history.redo());
  const syncHistory = () => {
    const h = editor.history;
    undo.disabled = !h.canUndo;
    redo.disabled = !h.canRedo;
    undo.title = h.canUndo ? `Отменить: ${h.undoLabel}` : 'Нечего отменять';
    redo.title = h.canRedo ? `Повторить: ${h.redoLabel}` : 'Нечего повторять';
  };
  editor.history.onChange(syncHistory);
  syncHistory();

  $('btn-zoom-in').addEventListener('click', () => editor.setZoom(state.zoom * 1.25));
  $('btn-zoom-out').addEventListener('click', () => editor.setZoom(state.zoom / 1.25));
  $('btn-zoom-fit').addEventListener('click', () => editor.fitToView());
  on('state', () => {
    $('zoom-label').textContent = `${Math.round(state.zoom * 100)}%`;
  });
}

/* ---------- Диалог «Новый документ» ---------- */

function initNewDialog(editor) {
  const dlg = $('dlg-new');
  $('btn-new').addEventListener('click', () => {
    if (editor.dirty && !window.confirm('Несохранённые изменения будут потеряны. Продолжить?')) return;
    dlg.showModal();
  });
  $('form-new').addEventListener('submit', (e) => {
    if (e.submitter && e.submitter.value === 'ok') {
      const w = Number($('new-width').value);
      const h = Number($('new-height').value);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1 || w > 4096 || h > 4096) {
        e.preventDefault(); // оставляем диалог открытым
        editor.toast('Размер должен быть от 1 до 4096 пикселей');
        return;
      }
      editor.newDocument(w, h, $('new-bg').value || null);
      editor.fitToView();
    }
  });
}

/* ---------- Строка состояния ---------- */

function initStatus(editor) {
  const syncTool = () => {
    const tool = getTool(state.tool);
    $('status-tool').textContent = tool.name;
    $('status-hint').textContent = tool.hint || '';
    editor.clearOverlay();
  };
  on('state', syncTool);
  syncTool();

  on('pointer', (p) => {
    $('status-pos').textContent = p ? `${Math.floor(p.x)}, ${Math.floor(p.y)}` : '—';
  });
  const syncSize = () => {
    $('status-size').textContent = `${editor.width} × ${editor.height} px`;
  };
  on('document', syncSize);
  syncSize();
}

/* ---------- Всплывающие сообщения ---------- */

function initToast() {
  const el = $('toast');
  let timer = 0;
  on('toast', (message) => {
    el.textContent = message;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  });
}

