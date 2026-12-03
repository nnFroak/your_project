/**
 * input.js — обработка указателя (мышь, сенсорный экран, перо) и клавиатуры.
 *
 * Используются Pointer Events: один набор событий для мыши, пальца и стилуса.
 * setPointerCapture гарантирует, что мазок не прервётся, если курсор
 * на секунду выйдет за границы холста.
 */
import { state, set, emit } from './state.js';
import { getTool, TOOLS } from './tools.js';

const isTypingTarget = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') &&
  !(el.tagName === 'INPUT' && (el.type === 'range' || el.type === 'color' || el.type === 'checkbox'));

export function initInput(editor, { saveAs }) {
  const el = editor.overlay;
  let activeTool = null;

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const tool = getTool(state.tool);
    const result = tool.onDown ? tool.onDown(editor, editor.pointToDoc(e), e) : undefined;
    if (result === false) return; // инструмент отказался (например, слой скрыт)
    activeTool = tool;
    try {
      el.setPointerCapture(e.pointerId); // мазок не прервётся, если курсор выйдет за холст
    } catch {
      /* некоторые устройства/эмуляторы не поддерживают захват — не критично */
    }
  });

  el.addEventListener('pointermove', (e) => {
    const p = editor.pointToDoc(e);
    emit('pointer', p);
    if (activeTool) {
      if (activeTool.onMove) activeTool.onMove(editor, p, e);
    } else if (getTool(state.tool).ring) {
      editor.showBrushRing(p, state.size); // кольцо-курсор
    }
  });

  const finish = (e) => {
    if (!activeTool) return;
    const tool = activeTool;
    activeTool = null;
    if (tool.onUp) tool.onUp(editor, editor.pointToDoc(e), e);
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);

  el.addEventListener('pointerleave', () => {
    if (!activeTool) editor.clearOverlay();
    emit('pointer', null);
  });

  // Ctrl + колесо мыши — масштаб.
  editor.workspace.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      editor.setZoom(state.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    },
    { passive: false },
  );

  // Горячие клавиши
  document.addEventListener('keydown', (e) => {
    if (document.getElementById('view-editor').hidden) return;
    if (document.querySelector('dialog[open]')) return;
    if (isTypingTarget(e.target)) return;

    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;

    if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      editor.history.undo();
    } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      editor.history.redo();
    } else if (mod && key === 's') {
      e.preventDefault();
      saveAs('png');
    } else if (!mod && !e.altKey) {
      const tool = TOOLS.find((t) => t.key === key);
      if (tool) set({ tool: tool.id });
      else if (key === '[') set({ size: Math.max(1, state.size - (state.size > 20 ? 5 : 1)) });
      else if (key === ']') set({ size: Math.min(100, state.size + (state.size >= 20 ? 5 : 1)) });
      else if (key === '+' || key === '=') editor.setZoom(state.zoom * 1.25);
      else if (key === '-') editor.setZoom(state.zoom / 1.25);
      else if (key === '0') editor.fitToView();
    }
  });
}
