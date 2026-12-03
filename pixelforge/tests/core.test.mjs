// Модульные тесты чистых модулей (без браузера): node --test
import test from 'node:test';
import assert from 'node:assert/strict';

import { History } from '../js/history.js';
import { floodFill, hexToRgb, rgbToHex, clamp } from '../js/raster.js';
import {
  brightness, contrast, grayscale, invert, threshold, blur, convolve3x3, sepia, saturation,
} from '../js/filters.js';

/** Создать «картинку» w x h, цвет каждого пикселя задаёт функция fn(x, y). */
function makeImg(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  return { data, width: w, height: h };
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

/* ---------- raster.js ---------- */

test('hexToRgb / rgbToHex взаимно обратны', () => {
  assert.deepEqual(hexToRgb('#ff8800'), [255, 136, 0]);
  assert.equal(rgbToHex(255, 136, 0), '#ff8800');
  assert.deepEqual(hexToRgb('мусор'), [0, 0, 0]);
});

test('clamp ограничивает диапазон', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(7, 0, 10), 7);
});

test('floodFill закрашивает только связную область', () => {
  // Белое поле 5x5 с вертикальной чёрной стеной в колонке x=2.
  const img = makeImg(5, 5, (x) => (x === 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const rect = floodFill(img, 0, 0, [255, 0, 0, 255], 0);
  assert.deepEqual(rect, { x0: 0, y0: 0, x1: 2, y1: 5 });
  assert.deepEqual(px(img, 1, 3), [255, 0, 0, 255]); // левая часть закрашена
  assert.deepEqual(px(img, 2, 3), [0, 0, 0, 255]);   // стена не тронута
  assert.deepEqual(px(img, 4, 3), [255, 255, 255, 255]); // правая часть не тронута
});

test('floodFill учитывает допуск', () => {
  const img = makeImg(4, 1, (x) => [x * 10, 0, 0, 255]); // 0, 10, 20, 30
  floodFill(img, 0, 0, [9, 9, 9, 255], 15); // подходят 0 и 10 (разница ≤ 15)
  assert.deepEqual(px(img, 1, 0), [9, 9, 9, 255]);
  assert.deepEqual(px(img, 2, 0), [20, 0, 0, 255]);
});

test('floodFill вне изображения возвращает null и не падает', () => {
  const img = makeImg(2, 2, () => [0, 0, 0, 255]);
  assert.equal(floodFill(img, -1, 0, [1, 1, 1, 255]), null);
  assert.equal(floodFill(img, 5, 5, [1, 1, 1, 255]), null);
});

test('floodFill: заливка тем же цветом не зацикливается', () => {
  const img = makeImg(30, 30, () => [10, 10, 10, 255]);
  const rect = floodFill(img, 3, 3, [10, 10, 10, 255], 0);
  assert.deepEqual(rect, { x0: 0, y0: 0, x1: 30, y1: 30 });
});

/* ---------- filters.js ---------- */

test('invert инвертирует цвет и не трогает прозрачность', () => {
  const img = makeImg(1, 1, () => [10, 20, 30, 200]);
  invert(img);
  assert.deepEqual(px(img, 0, 0), [245, 235, 225, 200]);
});

test('grayscale даёт равные R, G, B', () => {
  const img = makeImg(1, 1, () => [200, 100, 50, 255]);
  grayscale(img);
  const [r, g, b, a] = px(img, 0, 0);
  assert.equal(r, g);
  assert.equal(g, b);
  assert.equal(a, 255);
});

test('brightness: 0 — без изменений, большое значение — ограничение 255', () => {
  const a = makeImg(1, 1, () => [100, 150, 200, 255]);
  brightness(a, { amount: 0 });
  assert.deepEqual(px(a, 0, 0), [100, 150, 200, 255]);
  const b = makeImg(1, 1, () => [100, 150, 200, 255]);
  brightness(b, { amount: 100 });
  assert.deepEqual(px(b, 0, 0), [255, 255, 255, 255]);
});

test('contrast: 0 — без изменений', () => {
  const img = makeImg(1, 1, () => [100, 150, 200, 255]);
  contrast(img, { amount: 0 });
  assert.deepEqual(px(img, 0, 0), [100, 150, 200, 255]);
});

test('saturation -100 превращает картинку в серую', () => {
  const img = makeImg(1, 1, () => [200, 50, 10, 255]);
  saturation(img, { amount: -100 });
  const [r, g, b] = px(img, 0, 0);
  assert.equal(r, g);
  assert.equal(g, b);
});

test('threshold даёт только чёрный и белый', () => {
  const img = makeImg(2, 1, (x) => (x === 0 ? [250, 250, 250, 255] : [5, 5, 5, 255]));
  threshold(img, { level: 128 });
  assert.deepEqual(px(img, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(px(img, 1, 0), [0, 0, 0, 255]);
});

test('sepia сохраняет прозрачность', () => {
  const img = makeImg(1, 1, () => [100, 100, 100, 77]);
  sepia(img);
  assert.equal(px(img, 0, 0)[3], 77);
});

test('blur: однотонная картинка не меняется', () => {
  const img = makeImg(8, 8, () => [90, 120, 150, 255]);
  blur(img, { radius: 3 });
  assert.deepEqual(px(img, 4, 4), [90, 120, 150, 255]);
  assert.deepEqual(px(img, 0, 0), [90, 120, 150, 255]);
});

test('blur размазывает яркую точку по соседям', () => {
  const img = makeImg(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  blur(img, { radius: 2 });
  assert.ok(px(img, 4, 4)[0] < 255, 'центр потемнел');
  assert.ok(px(img, 5, 4)[0] > 0, 'сосед посветлел');
});

test('blur не окрашивает прозрачные пиксели', () => {
  const img = makeImg(4, 4, () => [0, 0, 0, 0]);
  blur(img, { radius: 2 });
  assert.deepEqual(px(img, 1, 1), [0, 0, 0, 0]);
});

test('convolve3x3 с единичным ядром не меняет изображение', () => {
  const img = makeImg(3, 3, (x, y) => [x * 40, y * 40, 7, 255]);
  const before = Array.from(img.data);
  convolve3x3(img, [0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(img.data), before);
});

/* ---------- history.js ---------- */

test('History: отмена и повтор вызывают команды в правильном порядке', () => {
  const log = [];
  const h = new History();
  h.push({ label: 'A', undo: () => log.push('undo A'), redo: () => log.push('redo A') });
  h.push({ label: 'B', undo: () => log.push('undo B'), redo: () => log.push('redo B') });
  assert.equal(h.undoLabel, 'B');
  h.undo();
  h.undo();
  h.redo();
  assert.deepEqual(log, ['undo B', 'undo A', 'redo A']);
  assert.equal(h.canUndo, true);
  assert.equal(h.canRedo, true);
});

test('History: новое действие очищает стек повтора', () => {
  const h = new History();
  const cmd = (label) => ({ label, undo() {}, redo() {} });
  h.push(cmd('A'));
  h.undo();
  assert.equal(h.canRedo, true);
  h.push(cmd('B'));
  assert.equal(h.canRedo, false);
});

test('History: лимит отбрасывает самые старые действия', () => {
  const h = new History(3);
  for (let i = 0; i < 5; i++) h.push({ label: String(i), undo() {}, redo() {} });
  assert.equal(h.undoStack.length, 3);
  assert.equal(h.undoStack[0].label, '2');
});

test('History: undo/redo на пустой истории безопасны', () => {
  const h = new History();
  assert.equal(h.undo(), false);
  assert.equal(h.redo(), false);
});

test('History: уведомляет подписчиков', () => {
  const h = new History();
  let calls = 0;
  h.onChange(() => calls++);
  h.push({ label: 'A', undo() {}, redo() {} });
  h.undo();
  h.redo();
  h.clear();
  assert.equal(calls, 4);
});
