/**
 * history.js — история действий (отмена / повтор).
 *
 * Реализует паттерн «Команда» (Command): каждое действие пользователя
 * записывается как объект { label, undo(), redo() }. Действие уже выполнено
 * к моменту push(), поэтому push() его повторно не вызывает.
 *
 * Модуль не зависит от DOM, поэтому покрыт модульными тестами.
 */
export class History {
  /** @param {number} limit максимум хранимых действий */
  constructor(limit = 50) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** Подпись последнего действия, которое можно отменить. */
  get undoLabel() {
    const c = this.undoStack[this.undoStack.length - 1];
    return c ? c.label : '';
  }

  get redoLabel() {
    const c = this.redoStack[this.redoStack.length - 1];
    return c ? c.label : '';
  }

  /** Записать уже выполненное действие. Любое новое действие обнуляет «повтор». */
  push(command) {
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this._notify();
  }

  undo() {
    const command = this.undoStack.pop();
    if (!command) return false;
    command.undo();
    this.redoStack.push(command);
    this._notify();
    return true;
  }

  redo() {
    const command = this.redoStack.pop();
    if (!command) return false;
    command.redo();
    this.undoStack.push(command);
    this._notify();
    return true;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this._notify();
  }

  /** Подписка на любые изменения истории (для кнопок «Отмена/Повтор»). */
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _notify() {
    this.listeners.forEach((fn) => fn(this));
  }
}
