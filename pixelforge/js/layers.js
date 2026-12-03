/**
 * layers.js — слои и их композиция.
 *
 * Каждый слой — отдельный (невидимый на странице) canvas того же размера,
 * что и документ. Видимое изображение собирается накладыванием слоёв
 * снизу вверх с учётом прозрачности и режима смешивания.
 * Слой с индексом 0 — самый нижний.
 */

let nextId = 1;

/** Режимы смешивания: значение globalCompositeOperation -> подпись. */
export const BLEND_MODES = [
  ['source-over', 'Обычный'],
  ['multiply', 'Умножение'],
  ['screen', 'Осветление'],
  ['overlay', 'Перекрытие'],
  ['darken', 'Затемнение'],
  ['lighten', 'Светлее'],
  ['difference', 'Разница'],
];

export class Layer {
  constructor(name, width, height) {
    this.id = nextId++;
    this.name = name;
    this.visible = true;
    this.opacity = 1;          // 0..1
    this.blend = 'source-over';
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    // willReadFrequently: мы часто читаем пиксели (заливка, фильтры, история)
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  get width() {
    return this.canvas.width;
  }

  get height() {
    return this.canvas.height;
  }
}

export class LayerStack {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.layers = [];
    this.activeId = null;
  }

  /** Начать новый документ: удалить все слои и задать размер. */
  reset(width, height) {
    this.width = width;
    this.height = height;
    this.layers = [];
    this.activeId = null;
  }

  get active() {
    return this.layers.find((l) => l.id === this.activeId) || null;
  }

  create(name) {
    return new Layer(name, this.width, this.height);
  }

  /** Вставить слой на позицию index (по умолчанию — наверх) и сделать активным. */
  insert(layer, index = this.layers.length) {
    this.layers.splice(index, 0, layer);
    this.activeId = layer.id;
  }

  /** Удалить слой. Возвращает прежний индекс или -1. Активным станет соседний слой. */
  remove(layer) {
    const index = this.layers.indexOf(layer);
    if (index < 0) return -1;
    this.layers.splice(index, 1);
    if (this.activeId === layer.id) {
      const next = this.layers[Math.min(index, this.layers.length - 1)];
      this.activeId = next ? next.id : null;
    }
    return index;
  }

  /** Сдвинуть слой вверх (+1) или вниз (-1). */
  move(layer, delta) {
    const i = this.layers.indexOf(layer);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.layers.length) return false;
    [this.layers[i], this.layers[j]] = [this.layers[j], this.layers[i]];
    return true;
  }

  /** Нарисовать все видимые слои на контексте ctx (снизу вверх). */
  composite(ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blend;
      ctx.drawImage(layer.canvas, 0, 0);
    }
    ctx.restore();
  }

  /** Склеить слои в новый canvas. background — цвет подложки (для JPG) или null. */
  flatten(background = null) {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d');
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blend;
      ctx.drawImage(layer.canvas, 0, 0);
    }
    return canvas;
  }
}
