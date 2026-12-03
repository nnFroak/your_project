/**
 * raster.js — чистые функции для работы с пикселями (без DOM).
 *
 * «Картинка» здесь — любой объект вида { data, width, height },
 * где data — Uint8ClampedArray в формате RGBA (как у ImageData).
 * Благодаря этому код можно тестировать в Node.js без браузера.
 */

/** Ограничить число диапазоном [min, max]. */
export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/** '#ff8800' -> [255, 136, 0]. Некорректная строка даёт чёрный цвет. */
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** (255, 136, 0) -> '#ff8800'. */
export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

/**
 * Заливка областью (flood fill) методом построчных отрезков (scanline).
 *
 * Идея: из начальной точки расширяем отрезок влево и вправо, пока цвет
 * похож на исходный, затем смотрим строки выше и ниже и кладём в стек
 * по одной точке-затравке на каждый найденный соседний отрезок.
 * Это быстрее и экономнее по памяти, чем заливка по пикселю с рекурсией.
 *
 * @param {{data:Uint8ClampedArray,width:number,height:number}} img изменяется на месте
 * @param {number} sx начальная точка X
 * @param {number} sy начальная точка Y
 * @param {number[]} fill цвет заливки [r,g,b,a]
 * @param {number} tolerance допуск: максимально допустимая разница по любому каналу
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null} границы изменённой области (x1,y1 — не включительно)
 */
export function floodFill(img, sx, sy, fill, tolerance = 0) {
  const { data, width, height } = img;
  sx = Math.floor(sx);
  sy = Math.floor(sy);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return null;

  const start = (sy * width + sx) * 4;
  const tr = data[start];
  const tg = data[start + 1];
  const tb = data[start + 2];
  const ta = data[start + 3];

  const visited = new Uint8Array(width * height);

  // Подходит ли пиксель p под «целевой» цвет с учётом допуска.
  const matches = (p) => {
    const i = p * 4;
    return (
      Math.abs(data[i] - tr) <= tolerance &&
      Math.abs(data[i + 1] - tg) <= tolerance &&
      Math.abs(data[i + 2] - tb) <= tolerance &&
      Math.abs(data[i + 3] - ta) <= tolerance
    );
  };

  const stack = [[sx, sy]];
  let minX = sx, maxX = sx, minY = sy, maxY = sy;

  while (stack.length) {
    const [px, y] = stack.pop();
    const row = y * width;

    // Затравка могла быть уже закрашена другим отрезком.
    if (visited[row + px] || !matches(row + px)) continue;

    // 1. Идём влево до границы области.
    let x = px;
    while (x >= 0 && !visited[row + x] && matches(row + x)) x--;
    x++;

    // 2. Идём вправо, закрашивая пиксели и проверяя строки сверху и снизу.
    let spanUp = false;
    let spanDown = false;
    while (x < width && !visited[row + x] && matches(row + x)) {
      const p = row + x;
      visited[p] = 1;
      const i = p * 4;
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (y > 0) {
        const up = p - width;
        const ok = !visited[up] && matches(up);
        if (ok && !spanUp) {
          stack.push([x, y - 1]);
          spanUp = true;
        } else if (!ok) {
          spanUp = false;
        }
      }
      if (y < height - 1) {
        const down = p + width;
        const ok = !visited[down] && matches(down);
        if (ok && !spanDown) {
          stack.push([x, y + 1]);
          spanDown = true;
        } else if (!ok) {
          spanDown = false;
        }
      }
      x++;
    }
  }

  return { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 };
}
