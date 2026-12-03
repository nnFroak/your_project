/**
 * state.js — глобальное состояние интерфейса и простая шина событий.
 *
 * Здесь хранятся только настройки инструментов (цвет, размер, активный
 * инструмент, масштаб). Пиксели и слои живут в Editor/LayerStack.
 *
 * Модули не знают друг о друге напрямую: они подписываются на события
 * через on() и сообщают о изменениях через emit() / set().
 */

export const state = {
  tool: 'brush',     // id активного инструмента
  color: '#1e1e1e',  // текущий цвет (hex)
  size: 12,          // толщина кисти / линии, px
  opacity: 100,      // непрозрачность инструмента, %
  tolerance: 32,     // допуск заливки, 0..128
  fillShapes: false, // заливать ли прямоугольник/эллипс
  zoom: 1,           // масштаб отображения холста
};

const listeners = new Map();

/** Подписаться на событие. Возвращает функцию отписки. */
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

/** Отправить событие всем подписчикам. */
export function emit(event, payload) {
  const subs = listeners.get(event);
  if (subs) subs.forEach((fn) => fn(payload));
}

/** Изменить состояние и уведомить подписчиков событием 'state'. */
export function set(patch) {
  Object.assign(state, patch);
  emit('state', patch);
}
