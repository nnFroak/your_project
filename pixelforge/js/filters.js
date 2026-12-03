/**
 * filters.js — фильтры изображения (попиксельные и свёрточные).
 *
 * Каждый фильтр — чистая функция apply(img, params), изменяющая img.data
 * на месте. img = { data: Uint8ClampedArray (RGBA), width, height }.
 * Благодаря Uint8ClampedArray значения автоматически округляются и
 * ограничиваются диапазоном 0..255, поэтому ручной clamp не нужен.
 *
 * Прозрачность (альфа-канал) цветовые фильтры не меняют.
 */

/* ---------- Попиксельные фильтры ---------- */

/** Яркость: прибавляем одно и то же значение к R, G, B. amount: -100..100. */
export function brightness(img, { amount = 0 } = {}) {
  const d = img.data;
  const add = amount * 2.55;
  for (let i = 0; i < d.length; i += 4) {
    d[i] += add;
    d[i + 1] += add;
    d[i + 2] += add;
  }
}

/**
 * Контраст: растягиваем значения относительно середины (128).
 * Формула: f = 259(c + 255) / (255(259 - c)), новое = f * (старое - 128) + 128.
 * amount: -100..100.
 */
export function contrast(img, { amount = 0 } = {}) {
  const d = img.data;
  const c = amount * 2.55;
  const f = (259 * (c + 255)) / (255 * (259 - c));
  for (let i = 0; i < d.length; i += 4) {
    d[i] = f * (d[i] - 128) + 128;
    d[i + 1] = f * (d[i + 1] - 128) + 128;
    d[i + 2] = f * (d[i + 2] - 128) + 128;
  }
}

/** Насыщенность: смешиваем цвет с его яркостью (серым). amount: -100..100. */
export function saturation(img, { amount = 0 } = {}) {
  const d = img.data;
  const k = 1 + amount / 100;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = gray + (d[i] - gray) * k;
    d[i + 1] = gray + (d[i + 1] - gray) * k;
    d[i + 2] = gray + (d[i + 2] - gray) * k;
  }
}

/** Чёрно-белое: взвешенная яркость (коэффициенты ITU-R BT.601). */
export function grayscale(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
}

/** Негатив: 255 - значение. */
export function invert(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 255 - d[i];
    d[i + 1] = 255 - d[i + 1];
    d[i + 2] = 255 - d[i + 2];
  }
}

/** Сепия: стандартная матрица тонирования. */
export function sepia(img) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    d[i] = 0.393 * r + 0.769 * g + 0.189 * b;
    d[i + 1] = 0.349 * r + 0.686 * g + 0.168 * b;
    d[i + 2] = 0.272 * r + 0.534 * g + 0.131 * b;
  }
}

/** Порог: каждый пиксель становится чёрным или белым. level: 0..255. */
export function threshold(img, { level = 128 } = {}) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y >= level ? 255 : 0;
  }
}

/* ---------- Свёртка 3x3 ---------- */

/**
 * Свёртка с ядром 3x3. Для каждого пикселя берём сумму произведений
 * соседей на веса ядра, делим на divisor и прибавляем bias.
 * На краях изображения координаты «прижимаются» к границе.
 */
export function convolve3x3(img, kernel, divisor = 1, bias = 0) {
  const { data, width, height } = img;
  const src = new Uint8ClampedArray(data); // копия исходных значений
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      let k = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const yy = Math.min(height - 1, Math.max(0, y + ky));
        for (let kx = -1; kx <= 1; kx++) {
          const xx = Math.min(width - 1, Math.max(0, x + kx));
          const i = (yy * width + xx) * 4;
          const w = kernel[k++];
          r += src[i] * w;
          g += src[i + 1] * w;
          b += src[i + 2] * w;
        }
      }
      const o = (y * width + x) * 4;
      data[o] = r / divisor + bias;
      data[o + 1] = g / divisor + bias;
      data[o + 2] = b / divisor + bias;
    }
  }
}

export const sharpen = (img) => convolve3x3(img, [0, -1, 0, -1, 5, -1, 0, -1, 0]);
export const emboss = (img) => convolve3x3(img, [-2, -1, 0, -1, 1, 1, 0, 1, 2], 1, 128);
export const edges = (img) => convolve3x3(img, [-1, -1, -1, -1, 8, -1, -1, -1, -1]);

/* ---------- Размытие ---------- */

/**
 * Один проход «блочного» размытия вдоль строк (horizontal=true)
 * или столбцов. Используются префиксные суммы: среднее по окну
 * считается за O(1) на пиксель независимо от радиуса.
 */
function boxPass(src, dst, width, height, r, horizontal) {
  const lines = horizontal ? height : width;
  const len = horizontal ? width : height;
  const step = horizontal ? 4 : width * 4;
  const prefix = new Float64Array((len + 1) * 4);

  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * width * 4 : l * 4;
    for (let i = 0; i < len; i++) {
      const p = base + i * step;
      for (let c = 0; c < 4; c++) prefix[(i + 1) * 4 + c] = prefix[i * 4 + c] + src[p + c];
    }
    for (let i = 0; i < len; i++) {
      const lo = Math.max(0, i - r);
      const hi = Math.min(len, i + r + 1);
      const count = hi - lo;
      const p = base + i * step;
      for (let c = 0; c < 4; c++) dst[p + c] = (prefix[hi * 4 + c] - prefix[lo * 4 + c]) / count;
    }
  }
}

/**
 * Размытие: два прохода блочного размытия (по горизонтали и вертикали)
 * дважды — результат близок к гауссову. Работаем с «предумноженной»
 * прозрачностью, чтобы края прозрачных областей не темнели.
 * radius: 1..20 пикселей.
 */
export function blur(img, { radius = 3 } = {}) {
  const r = Math.round(radius);
  if (r < 1) return;
  const { data, width, height } = img;
  const n = width * height;

  let a = new Float32Array(n * 4);
  let b = new Float32Array(n * 4);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const alpha = data[i + 3] / 255;
    a[i] = data[i] * alpha;
    a[i + 1] = data[i + 1] * alpha;
    a[i + 2] = data[i + 2] * alpha;
    a[i + 3] = data[i + 3];
  }

  for (let pass = 0; pass < 2; pass++) {
    boxPass(a, b, width, height, r, true);
    boxPass(b, a, width, height, r, false);
  }

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const alpha = a[i + 3];
    if (alpha > 0) {
      const k = 255 / alpha;
      data[i] = a[i] * k;
      data[i + 1] = a[i + 1] * k;
      data[i + 2] = a[i + 2] * k;
    } else {
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
    data[i + 3] = alpha;
  }
}

/* ---------- Реестр фильтров для интерфейса ---------- */

/**
 * Интерфейс строится по этому списку: фильтры без params применяются
 * сразу, с params — открывают диалог с ползунками и предпросмотром.
 */
export const FILTERS = [
  { id: 'brightness', name: 'Яркость', apply: brightness,
    params: [{ key: 'amount', label: 'Яркость', min: -100, max: 100, value: 20 }] },
  { id: 'contrast', name: 'Контраст', apply: contrast,
    params: [{ key: 'amount', label: 'Контраст', min: -100, max: 100, value: 25 }] },
  { id: 'saturation', name: 'Насыщенность', apply: saturation,
    params: [{ key: 'amount', label: 'Насыщенность', min: -100, max: 200, value: 40 }] },
  { id: 'blur', name: 'Размытие', apply: blur,
    params: [{ key: 'radius', label: 'Радиус, px', min: 1, max: 20, value: 3 }] },
  { id: 'threshold', name: 'Порог', apply: threshold,
    params: [{ key: 'level', label: 'Уровень', min: 0, max: 255, value: 128 }] },
  { id: 'grayscale', name: 'Чёрно-белый', apply: grayscale, params: [] },
  { id: 'invert', name: 'Негатив', apply: invert, params: [] },
  { id: 'sepia', name: 'Сепия', apply: sepia, params: [] },
  { id: 'sharpen', name: 'Резкость', apply: sharpen, params: [] },
  { id: 'emboss', name: 'Рельеф', apply: emboss, params: [] },
  { id: 'edges', name: 'Контуры', apply: edges, params: [] },
];
