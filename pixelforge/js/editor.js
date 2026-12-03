/**
 * editor.js — ядро редактора.
 *
 * Editor связывает воедино:
 *   - LayerStack (слои),
 *   - History (отмена/повтор),
 *   - два canvas на странице: основной (результат) и накладной (превью).
 *
 * Все операции, меняющие документ, записываются в историю как команды.
 * Для пиксельных изменений хранится только изменённый прямоугольник
 * (до и после), а не весь слой — это экономит память.
 */
import { LayerStack } from './layers.js';
import { History } from './history.js';
import { state, set, emit } from './state.js';
import { clamp } from './raster.js';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const MAX_SIDE = 4096;   // максимальный размер документа по стороне
const PROJECT_APP = 'PixelForge';

/** Вырезать прямоугольник из ImageData (копия строк). */
function cropImageData(img, x, y, w, h) {
  const out = new ImageData(w, h);
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * img.width + x) * 4;
    out.data.set(img.data.subarray(from, from + w * 4), row * w * 4);
  }
  return out;
}

/** Загрузить изображение по URL/dataURL. */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось загрузить изображение'));
    img.src = src;
  });
}

export class Editor {
  constructor({ main, overlay, stage, workspace }) {
    this.main = main;
    this.overlay = overlay;
    this.stage = stage;
    this.workspace = workspace;
    this.mctx = main.getContext('2d', { willReadFrequently: true });
    this.octx = overlay.getContext('2d');
    this.stack = new LayerStack();
    this.history = new History(50);
    this.scratchCanvases = {};
    this.dirty = false;
    this.cloud = null; // { id, title, is_public, mine } — если документ открыт из облака

    // Любое действие в истории означает «есть несохранённые изменения».
    this.history.onChange(() => {
      this.dirty = true;
    });
  }

  /* ---------- Свойства ---------- */

  get width() {
    return this.stack.width;
  }

  get height() {
    return this.stack.height;
  }

  get activeLayer() {
    return this.stack.active;
  }

  toast(message) {
    emit('toast', message);
  }

  markSaved() {
    this.dirty = false;
  }

  /** Связать документ с записью в облаке (или null) и сообщить интерфейсу. */
  setCloud(cloud) {
    this.cloud = cloud;
    emit('cloud', cloud);
  }

  /** Миниатюра документа (JPEG data-URL) для галереи. */
  makeThumbnail(maxW = 240, maxH = 180) {
    const full = this.stack.flatten('#ffffff');
    const k = Math.min(1, maxW / full.width, maxH / full.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(full.width * k));
    c.height = Math.max(1, Math.round(full.height * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(full, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.75);
  }

  /* ---------- Отрисовка ---------- */

  /** Перерисовать основной canvas из слоёв (без записи в историю). */
  render() {
    this.stack.composite(this.mctx);
  }

  /** Перерисовать и сообщить интерфейсу, что документ изменился. */
  changed() {
    this.render();
    emit('change');
  }

  clearOverlay() {
    this.octx.clearRect(0, 0, this.overlay.width, this.overlay.height);
  }

  /** Кольцо-курсор, показывающее размер кисти. */
  showBrushRing(p, size) {
    const ctx = this.octx;
    this.clearOverlay();
    const lw = 1 / state.zoom;
    ctx.save();
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0, size / 2 - lw), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Временный canvas размера документа (для мазков, сдвига и т.п.). Очищается при выдаче. */
  getScratch(name) {
    let s = this.scratchCanvases[name];
    if (!s || s.canvas.width !== this.width || s.canvas.height !== this.height) {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.height;
      s = { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
      this.scratchCanvases[name] = s;
    }
    s.ctx.setTransform(1, 0, 0, 1, 0, 0);
    s.ctx.globalAlpha = 1;
    s.ctx.globalCompositeOperation = 'source-over';
    s.ctx.clearRect(0, 0, this.width, this.height);
    return s;
  }

  /** Координаты события мыши/касания -> координаты пикселей документа. */
  pointToDoc(e) {
    const r = this.overlay.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * this.width) / r.width,
      y: ((e.clientY - r.top) * this.height) / r.height,
    };
  }

  /* ---------- Масштаб ---------- */

  setZoom(zoom) {
    set({ zoom: clamp(Math.round(zoom * 100) / 100, MIN_ZOOM, MAX_ZOOM) });
    this.applyZoom();
  }

  applyZoom() {
    const w = Math.round(this.width * state.zoom);
    const h = Math.round(this.height * state.zoom);
    this.stage.style.width = `${w}px`;
    this.stage.style.height = `${h}px`;
    // При большом увеличении показываем чёткие пиксели, а не размытие.
    this.stage.classList.toggle('pixelated', state.zoom >= 2);
  }

  /** Подогнать масштаб так, чтобы документ целиком помещался в рабочую область. */
  fitToView() {
    const availW = this.workspace.clientWidth - 48;
    const availH = this.workspace.clientHeight - 48;
    if (availW <= 0 || availH <= 0 || !this.width) return;
    const z = Math.min(1, availW / this.width, availH / this.height);
    this.setZoom(Math.floor(z * 100) / 100);
  }

  /* ---------- Документ ---------- */

  /** Создать новый документ. background — цвет заливки фона или null (прозрачный). */
  newDocument(width, height, background = '#ffffff') {
    width = clamp(Math.round(width), 1, MAX_SIDE);
    height = clamp(Math.round(height), 1, MAX_SIDE);
    this.stack.reset(width, height);
    for (const c of [this.main, this.overlay]) {
      c.width = width;
      c.height = height;
    }
    this.scratchCanvases = {};

    const bg = this.stack.create('Фон');
    if (background) {
      bg.ctx.fillStyle = background;
      bg.ctx.fillRect(0, 0, width, height);
    }
    this.stack.insert(bg);

    this.history.clear();
    this.dirty = false;
    this.setCloud(null);
    this.applyZoom();
    this.changed();
    emit('document');
  }

  /* ---------- Пиксельные изменения с историей ---------- */

  /** Начать изменение слоя: запоминаем состояние «до». */
  beginChange(layer) {
    return {
      layer,
      before: layer.ctx.getImageData(0, 0, layer.width, layer.height),
      rect: null,
    };
  }

  /** Отметить изменённую область (расширяет общий прямоугольник). */
  touch(change, x, y, w, h) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.ceil(x + w);
    const y1 = Math.ceil(y + h);
    const r = change.rect;
    if (!r) {
      change.rect = { x0, y0, x1, y1 };
    } else {
      r.x0 = Math.min(r.x0, x0);
      r.y0 = Math.min(r.y0, y0);
      r.x1 = Math.max(r.x1, x1);
      r.y1 = Math.max(r.y1, y1);
    }
  }

  /** Завершить изменение: сохранить в историю «до» и «после» для изменённой области. */
  commitChange(change, label) {
    const { layer, before, rect } = change;
    if (!rect) return;
    const x0 = Math.max(0, rect.x0);
    const y0 = Math.max(0, rect.y0);
    const x1 = Math.min(layer.width, rect.x1);
    const y1 = Math.min(layer.height, rect.y1);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) return;

    const beforeCrop = cropImageData(before, x0, y0, w, h);
    const afterCrop = layer.ctx.getImageData(x0, y0, w, h);

    this.history.push({
      label,
      undo: () => {
        layer.ctx.putImageData(beforeCrop, x0, y0);
        this.changed();
      },
      redo: () => {
        layer.ctx.putImageData(afterCrop, x0, y0);
        this.changed();
      },
    });
    this.changed();
  }

  /* ---------- Операции со слоями ---------- */

  selectLayer(layer) {
    this.stack.activeId = layer.id;
    emit('change');
  }

  addLayer(name) {
    const prevActive = this.stack.activeId;
    const layer = this.stack.create(name || `Слой ${this.stack.layers.length + 1}`);
    const above = this.activeLayer ? this.stack.layers.indexOf(this.activeLayer) + 1 : this.stack.layers.length;
    this.stack.insert(layer, above);
    this.history.push({
      label: 'Новый слой',
      undo: () => {
        this.stack.remove(layer);
        if (this.stack.layers.some((l) => l.id === prevActive)) this.stack.activeId = prevActive;
        this.changed();
      },
      redo: () => {
        this.stack.insert(layer, above);
        this.changed();
      },
    });
    this.changed();
    return layer;
  }

  removeLayer(layer) {
    if (this.stack.layers.length <= 1) {
      this.toast('Нельзя удалить единственный слой');
      return;
    }
    const index = this.stack.remove(layer);
    this.history.push({
      label: 'Удаление слоя',
      undo: () => {
        this.stack.insert(layer, index);
        this.changed();
      },
      redo: () => {
        this.stack.remove(layer);
        this.changed();
      },
    });
    this.changed();
  }

  duplicateLayer(layer) {
    const copy = this.stack.create(`${layer.name} копия`);
    copy.ctx.drawImage(layer.canvas, 0, 0);
    copy.opacity = layer.opacity;
    copy.blend = layer.blend;
    copy.visible = layer.visible;
    const index = this.stack.layers.indexOf(layer) + 1;
    this.stack.insert(copy, index);
    this.history.push({
      label: 'Дублирование слоя',
      undo: () => {
        this.stack.remove(copy);
        this.stack.activeId = layer.id;
        this.changed();
      },
      redo: () => {
        this.stack.insert(copy, index);
        this.changed();
      },
    });
    this.changed();
  }

  moveLayer(layer, delta) {
    if (!this.stack.move(layer, delta)) return;
    this.history.push({
      label: 'Порядок слоёв',
      undo: () => {
        this.stack.move(layer, -delta);
        this.changed();
      },
      redo: () => {
        this.stack.move(layer, delta);
        this.changed();
      },
    });
    this.changed();
  }

  /** Слить слой с нижележащим (с учётом прозрачности и режима смешивания). */
  mergeDown(layer) {
    const index = this.stack.layers.indexOf(layer);
    if (index <= 0) {
      this.toast('Под этим слоем нет слоя для слияния');
      return;
    }
    const lower = this.stack.layers[index - 1];
    const w = lower.width;
    const h = lower.height;
    const beforeLower = lower.ctx.getImageData(0, 0, w, h);

    if (layer.visible) {
      lower.ctx.save();
      lower.ctx.globalAlpha = layer.opacity;
      lower.ctx.globalCompositeOperation = layer.blend;
      lower.ctx.drawImage(layer.canvas, 0, 0);
      lower.ctx.restore();
    }
    const afterLower = lower.ctx.getImageData(0, 0, w, h);
    this.stack.remove(layer);
    this.stack.activeId = lower.id;

    this.history.push({
      label: 'Слияние слоёв',
      undo: () => {
        lower.ctx.putImageData(beforeLower, 0, 0);
        this.stack.insert(layer, index);
        this.changed();
      },
      redo: () => {
        lower.ctx.putImageData(afterLower, 0, 0);
        this.stack.remove(layer);
        this.stack.activeId = lower.id;
        this.changed();
      },
    });
    this.changed();
  }

  /**
   * Изменить свойство слоя (name, visible, opacity, blend) без записи в историю —
   * для «живого» перетаскивания ползунка. Итог фиксируется commitLayerProp().
   */
  setLayerProp(layer, key, value) {
    layer[key] = value;
    this.render();
  }

  commitLayerProp(layer, key, oldValue, label) {
    const newValue = layer[key];
    if (oldValue === newValue) return;
    this.history.push({
      label,
      undo: () => {
        layer[key] = oldValue;
        this.changed();
      },
      redo: () => {
        layer[key] = newValue;
        this.changed();
      },
    });
    this.changed();
  }

  /** Зеркальное отражение содержимого активного слоя. */
  flipLayer(horizontal) {
    const layer = this.activeLayer;
    if (!layer) return;
    const change = this.beginChange(layer);
    const tmp = this.getScratch('flip');
    tmp.ctx.drawImage(layer.canvas, 0, 0);
    const ctx = layer.ctx;
    ctx.save();
    ctx.clearRect(0, 0, layer.width, layer.height);
    if (horizontal) {
      ctx.translate(layer.width, 0);
      ctx.scale(-1, 1);
    } else {
      ctx.translate(0, layer.height);
      ctx.scale(1, -1);
    }
    ctx.drawImage(tmp.canvas, 0, 0);
    ctx.restore();
    this.touch(change, 0, 0, layer.width, layer.height);
    this.commitChange(change, horizontal ? 'Отражение по горизонтали' : 'Отражение по вертикали');
  }

  /* ---------- Фильтры ---------- */

  /**
   * Сессия применения фильтра с предпросмотром: update() показывает результат,
   * commit() записывает его в историю, cancel() возвращает исходные пиксели.
   */
  startFilterSession() {
    const layer = this.activeLayer;
    if (!layer) return null;
    const w = layer.width;
    const h = layer.height;
    const original = layer.ctx.getImageData(0, 0, w, h);
    const editor = this;
    return {
      update(def, params) {
        const work = new ImageData(new Uint8ClampedArray(original.data), w, h);
        def.apply(work, params);
        layer.ctx.putImageData(work, 0, 0);
        editor.render();
      },
      commit(label) {
        editor.commitChange({ layer, before: original, rect: { x0: 0, y0: 0, x1: w, y1: h } }, label);
      },
      cancel() {
        layer.ctx.putImageData(original, 0, 0);
        editor.changed();
      },
    };
  }

  applyFilter(def, params = {}) {
    const session = this.startFilterSession();
    if (!session) return;
    session.update(def, params);
    session.commit(def.name);
  }

  /* ---------- Импорт изображений ---------- */

  /** Открыть изображение как новый документ (размер документа = размер картинки). */
  openImage(img) {
    const scale = Math.min(1, MAX_SIDE / img.naturalWidth, MAX_SIDE / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    this.newDocument(w, h, null);
    const layer = this.activeLayer;
    layer.name = 'Изображение';
    layer.ctx.drawImage(img, 0, 0, w, h);
    this.changed();
    this.fitToView();
  }

  /** Вставить изображение новым слоем по центру (уменьшив, если не помещается). */
  addImageLayer(img) {
    const scale = Math.min(1, this.width / img.naturalWidth, this.height / img.naturalHeight);
    const dw = Math.round(img.naturalWidth * scale);
    const dh = Math.round(img.naturalHeight * scale);
    const layer = this.stack.create('Изображение');
    layer.ctx.drawImage(img, Math.round((this.width - dw) / 2), Math.round((this.height - dh) / 2), dw, dh);
    const prevActive = this.stack.activeId;
    const index = this.stack.layers.length;
    this.stack.insert(layer, index);
    this.history.push({
      label: 'Вставка изображения',
      undo: () => {
        this.stack.remove(layer);
        if (this.stack.layers.some((l) => l.id === prevActive)) this.stack.activeId = prevActive;
        this.changed();
      },
      redo: () => {
        this.stack.insert(layer, index);
        this.changed();
      },
    });
    this.changed();
  }

  /* ---------- Экспорт и проекты ---------- */

  /** Склеить слои и получить Blob (PNG или JPEG). */
  exportBlob(type = 'image/png', quality = 0.92) {
    const canvas = this.stack.flatten(type === 'image/jpeg' ? '#ffffff' : null);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Не удалось создать файл'))), type, quality);
    });
  }

  /** Сериализация проекта (все слои как PNG в dataURL) для сохранения в JSON. */
  toProject() {
    return {
      app: PROJECT_APP,
      version: 1,
      width: this.width,
      height: this.height,
      activeIndex: this.stack.layers.indexOf(this.activeLayer),
      layers: this.stack.layers.map((l) => ({
        name: l.name,
        visible: l.visible,
        opacity: l.opacity,
        blend: l.blend,
        data: l.canvas.toDataURL('image/png'),
      })),
    };
  }

  /** Загрузка проекта. Данные из файла считаются недоверенными и проверяются. */
  async loadProject(obj) {
    const ok =
      obj && obj.app === PROJECT_APP && Array.isArray(obj.layers) && obj.layers.length > 0 &&
      Number.isInteger(obj.width) && Number.isInteger(obj.height) &&
      obj.width >= 1 && obj.height >= 1 && obj.width <= MAX_SIDE && obj.height <= MAX_SIDE;
    if (!ok) throw new Error('Файл не является проектом PixelForge');

    const images = [];
    for (const item of obj.layers) {
      if (typeof item.data !== 'string' || !item.data.startsWith('data:image/png;base64,')) {
        throw new Error('Повреждённые данные слоя');
      }
      images.push(await loadImage(item.data));
    }

    this.newDocument(obj.width, obj.height, null);
    this.stack.layers = [];
    obj.layers.forEach((item, i) => {
      const layer = this.stack.create(String(item.name || `Слой ${i + 1}`).slice(0, 60));
      layer.visible = item.visible !== false;
      layer.opacity = Number.isFinite(Number(item.opacity)) ? clamp(Number(item.opacity), 0, 1) : 1;
      layer.blend = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference']
        .includes(item.blend) ? item.blend : 'source-over';
      layer.ctx.drawImage(images[i], 0, 0);
      this.stack.layers.push(layer);
    });
    const active = this.stack.layers[clamp(obj.activeIndex ?? 0, 0, this.stack.layers.length - 1)];
    this.stack.activeId = active.id;
    this.history.clear();
    this.dirty = false;
    this.changed();
    this.fitToView();
  }
}
