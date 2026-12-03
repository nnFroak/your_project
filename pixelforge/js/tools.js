/**
 * tools.js — инструменты рисования.
 *
 * Каждый инструмент — объект с обработчиками, которые вызывает input.js:
 *   onDown(editor, point, event) — кнопка нажата
 *   onMove(editor, point, event) — указатель двигается при зажатой кнопке
 *   onUp(editor, point, event)   — кнопка отпущена
 * point = { x, y } в пикселях документа.
 *
 * Все инструменты работают с активным слоем и по завершении записывают
 * действие в историю через editor.beginChange() / commitChange().
 */
import { state, set } from './state.js';
import { floodFill, hexToRgb, rgbToHex } from './raster.js';

/** Вернуть активный слой, если его можно редактировать, иначе показать подсказку. */
function editableLayer(ed) {
  const layer = ed.activeLayer;
  if (!layer) {
    ed.toast('Нет активного слоя');
    return null;
  }
  if (!layer.visible) {
    ed.toast('Слой скрыт — включите его видимость');
    return null;
  }
  return layer;
}

/* ---------- Кисть и ластик ---------- */

/**
 * Мазок рисуется в два этапа, чтобы прозрачность работала правильно:
 *  1. Сегменты мазка рисуются полностью непрозрачным цветом на временном холсте.
 *  2. Слой = копия «до мазка» + временный холст с общей прозрачностью.
 * Так перекрывающиеся части одного мазка не «темнеют» при прозрачности < 100%.
 * Перерисовывается только небольшой прямоугольник вокруг нового сегмента.
 */
function createStrokeTool(id, name, key, erase) {
  let s = null;

  const recomposite = (ed, x, y, w, h) => {
    const X = Math.max(0, Math.floor(x));
    const Y = Math.max(0, Math.floor(y));
    const W = Math.min(ed.width, Math.ceil(x + w)) - X;
    const H = Math.min(ed.height, Math.ceil(y + h)) - Y;
    if (W <= 0 || H <= 0) return;
    const ctx = s.layer.ctx;
    ctx.save();
    ctx.clearRect(X, Y, W, H);
    ctx.drawImage(s.base.canvas, X, Y, W, H, X, Y, W, H);
    ctx.globalAlpha = s.alpha;
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    ctx.drawImage(s.stroke.canvas, X, Y, W, H, X, Y, W, H);
    ctx.restore();
    ed.touch(s.change, X, Y, W, H);
    ed.render();
  };

  const segment = (ed, a, b) => {
    const ctx = s.stroke.ctx;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = state.size;
    ctx.strokeStyle = ctx.fillStyle = erase ? '#000' : state.color;
    ctx.beginPath();
    if (a.x === b.x && a.y === b.y) {
      ctx.arc(a.x, a.y, state.size / 2, 0, Math.PI * 2); // одиночный клик — точка
      ctx.fill();
    } else {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const pad = state.size / 2 + 2;
    const x = Math.min(a.x, b.x) - pad;
    const y = Math.min(a.y, b.y) - pad;
    recomposite(ed, x, y, Math.abs(a.x - b.x) + pad * 2, Math.abs(a.y - b.y) + pad * 2);
  };

  return {
    id, name, key,
    hint: erase ? 'Ластик стирает пиксели активного слоя' : 'Кисть рисует выбранным цветом',
    ring: true,
    onDown(ed, p) {
      const layer = editableLayer(ed);
      if (!layer) return false;
      const change = ed.beginChange(layer);
      const base = ed.getScratch('base');
      base.ctx.putImageData(change.before, 0, 0); // копия слоя до мазка
      s = { layer, change, base, stroke: ed.getScratch('stroke'), alpha: state.opacity / 100, last: p };
      segment(ed, p, p);
    },
    onMove(ed, p) {
      if (!s) return;
      segment(ed, s.last, p);
      s.last = p;
    },
    onUp(ed) {
      if (!s) return;
      ed.commitChange(s.change, name);
      s = null;
    },
  };
}

/* ---------- Заливка ---------- */

const fillTool = {
  id: 'fill', name: 'Заливка', key: 'g',
  hint: 'Заливка закрашивает область похожего цвета на активном слое (допуск — в панели справа)',
  onDown(ed, p) {
    const layer = editableLayer(ed);
    if (!layer) return;
    const img = layer.ctx.getImageData(0, 0, layer.width, layer.height);
    const [r, g, b] = hexToRgb(state.color);
    const a = Math.round((state.opacity / 100) * 255);
    const change = ed.beginChange(layer);
    const rect = floodFill(img, p.x, p.y, [r, g, b, a], state.tolerance);
    if (!rect) return;
    layer.ctx.putImageData(img, 0, 0);
    ed.touch(change, rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
    ed.commitChange(change, 'Заливка');
  },
};

/* ---------- Пипетка ---------- */

function sampleColor(ed, p) {
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= ed.width || y >= ed.height) return;
  const d = ed.mctx.getImageData(x, y, 1, 1).data; // цвет берётся с итогового изображения
  if (d[3] === 0) return;
  set({ color: rgbToHex(d[0], d[1], d[2]) });
}

const eyedropperTool = {
  id: 'eyedropper', name: 'Пипетка', key: 'i',
  hint: 'Пипетка берёт цвет с изображения',
  onDown: sampleColor,
  onMove: sampleColor,
};

/* ---------- Линия, прямоугольник, эллипс ---------- */

export function drawShape(ctx, kind, a, b, { color, size, alpha, fill }) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'line') {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  } else if (kind === 'rect') {
    ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    if (fill) ctx.fill(); else ctx.stroke();
  } else {
    ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    if (fill) ctx.fill(); else ctx.stroke();
  }
  ctx.restore();
}

/** Shift: линия — шаг 45°, прямоугольник/эллипс — квадрат/круг. */
function constrain(kind, a, b, shift) {
  if (!shift) return b;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (kind === 'line') {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const len = Math.hypot(dx, dy);
    return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
  }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + (dx < 0 ? -m : m), y: a.y + (dy < 0 ? -m : m) };
}

function createShapeTool(id, name, key, kind, hint) {
  let s = null;
  const style = () => ({ color: state.color, size: state.size, alpha: state.opacity / 100, fill: state.fillShapes });

  return {
    id, name, key, hint,
    onDown(ed, p) {
      const layer = editableLayer(ed);
      if (!layer) return false;
      s = { layer, a: p, b: p };
    },
    onMove(ed, p, e) {
      if (!s) return;
      s.b = constrain(kind, s.a, p, e.shiftKey);
      ed.clearOverlay();
      drawShape(ed.octx, kind, s.a, s.b, style()); // превью на накладном холсте
    },
    onUp(ed, p, e) {
      if (!s) return;
      const b = constrain(kind, s.a, p, e.shiftKey);
      ed.clearOverlay();
      if (Math.hypot(b.x - s.a.x, b.y - s.a.y) >= 1) {
        const change = ed.beginChange(s.layer);
        drawShape(s.layer.ctx, kind, s.a, b, style());
        const pad = state.size / 2 + 2;
        ed.touch(change, Math.min(s.a.x, b.x) - pad, Math.min(s.a.y, b.y) - pad,
          Math.abs(b.x - s.a.x) + pad * 2, Math.abs(b.y - s.a.y) + pad * 2);
        ed.commitChange(change, name);
      }
      s = null;
    },
  };
}

/* ---------- Перемещение слоя ---------- */

const moveTool = {
  id: 'move', name: 'Перемещение', key: 'v',
  hint: 'Перетаскивайте, чтобы сдвинуть содержимое активного слоя',
  _s: null,
  onDown(ed, p) {
    const layer = editableLayer(ed);
    if (!layer) return false;
    const base = ed.getScratch('base');
    base.ctx.drawImage(layer.canvas, 0, 0);
    this._s = { layer, base, start: p, change: ed.beginChange(layer) };
  },
  onMove(ed, p) {
    const s = this._s;
    if (!s) return;
    const dx = Math.round(p.x - s.start.x);
    const dy = Math.round(p.y - s.start.y);
    s.layer.ctx.clearRect(0, 0, s.layer.width, s.layer.height);
    s.layer.ctx.drawImage(s.base.canvas, dx, dy);
    ed.render();
  },
  onUp(ed) {
    const s = this._s;
    if (!s) return;
    ed.touch(s.change, 0, 0, s.layer.width, s.layer.height);
    ed.commitChange(s.change, 'Перемещение');
    this._s = null;
  },
};

/* ---------- Реестр ---------- */

export const TOOLS = [
  createStrokeTool('brush', 'Кисть', 'b', false),
  createStrokeTool('eraser', 'Ластик', 'e', true),
  fillTool,
  eyedropperTool,
  createShapeTool('line', 'Линия', 'l', 'line', 'Линия. Shift — угол кратен 45°'),
  createShapeTool('rect', 'Прямоугольник', 'r', 'rect', 'Прямоугольник. Shift — квадрат'),
  createShapeTool('ellipse', 'Эллипс', 'o', 'ellipse', 'Эллипс. Shift — круг'),
  moveTool,
];

export function getTool(id) {
  return TOOLS.find((t) => t.id === id) || TOOLS[0];
}
