// E2E-проверка через Chrome DevTools Protocol (без зависимостей).
/**
 * Сквозная (E2E) проверка приложения в настоящем браузере через Chrome DevTools Protocol.
 * Зависимостей нет: нужны только Node.js 22+ и установленный Chrome/Chromium.
 *
 * Запуск (в соседнем терминале должен работать `npm start`):
 *   URL=http://127.0.0.1:8080/index.html node tests/e2e.mjs
 * Переменные: URL — адрес приложения, CHROME — путь к браузеру (по умолчанию google-chrome).
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRATCH = mkdtempSync(join(tmpdir(), 'pixelforge-e2e-'));
const APP_URL = process.env.URL || 'http://127.0.0.1:8080/index.html';
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333',
  '--window-size=1400,900', `--user-data-dir=${SCRATCH}/profile`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 50; i++) {
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json')).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch { /* ещё не запустился */ }
  await sleep(200);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));

let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const myId = ++id;
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || 'exception' };
  return r.result.result.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: APP_URL });
await sleep(1500);

const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'OK  ' : 'FAIL'} ${name} ${extra}`);

// Вспомогательные функции в странице
await evaluate(`
  window.__pt = (type, x, y, extra = {}) => {
    const el = document.getElementById('canvas-overlay');
    const r = el.getBoundingClientRect();
    const sx = r.width / editor.width, sy = r.height / editor.height;
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: r.left + x * sx, clientY: r.top + y * sy, ...extra }));
  };
  window.__drag = (a, b) => { __pt('pointerdown', a[0], a[1]); __pt('pointermove', (a[0]+b[0])/2, (a[1]+b[1])/2); __pt('pointermove', b[0], b[1]); __pt('pointerup', b[0], b[1]); };
  window.__px = (x, y, layer = editor.activeLayer) => Array.from(layer.ctx.getImageData(x, y, 1, 1).data);
  window.__click = (sel) => document.querySelector(sel).click();
  window.__btn = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text).click();
  true;
`);

check('приложение загрузилось', (await evaluate('typeof editor')) === 'object');
check('документ 800x600', (await evaluate('editor.width + "x" + editor.height')) === '800x600');
check('один слой «Фон»', (await evaluate('editor.stack.layers.length + ":" + editor.stack.layers[0].name')) === '1:Фон');

// Кисть
await evaluate(`document.querySelector('[data-tool=brush]').click(); document.getElementById('prop-color').value='#ff0000'; document.getElementById('prop-color').dispatchEvent(new Event('input'));`);
await evaluate('__drag([100,100],[300,100])');
check('кисть рисует красным', JSON.stringify(await evaluate('__px(200,100)')) === '[255,0,0,255]', JSON.stringify(await evaluate('__px(200,100)')));
check('в истории 1 действие', (await evaluate('editor.history.undoStack.length')) === 1);
await evaluate('editor.history.undo()');
check('undo вернул белый', JSON.stringify(await evaluate('__px(200,100)')) === '[255,255,255,255]');
await evaluate('editor.history.redo()');
check('redo вернул красный', JSON.stringify(await evaluate('__px(200,100)')) === '[255,0,0,255]');

// Ластик со 100% непрозрачностью на новом слое
await evaluate('__btn("＋")');
check('добавлен слой', (await evaluate('editor.stack.layers.length')) === 2);
await evaluate(`document.querySelector('[data-tool=rect]').click(); document.getElementById('prop-fill-shapes').checked=true; document.getElementById('prop-fill-shapes').dispatchEvent(new Event('change')); document.getElementById('prop-color').value='#0000ff'; document.getElementById('prop-color').dispatchEvent(new Event('input'));`);
await evaluate('__drag([400,200],[600,400])');
check('прямоугольник залит синим', JSON.stringify(await evaluate('__px(500,300)')) === '[0,0,255,255]');
check('вне прямоугольника прозрачно', JSON.stringify(await evaluate('__px(100,100)')) === '[0,0,0,0]');

// Ластик
await evaluate(`document.querySelector('[data-tool=eraser]').click(); document.getElementById('prop-size').value=40; document.getElementById('prop-size').dispatchEvent(new Event('input'));`);
await evaluate('__drag([450,300],[550,300])');
check('ластик стёр центр', (await evaluate('__px(500,300)'))[3] === 0);

// Заливка на нижнем слое
await evaluate(`editor.selectLayer(editor.stack.layers[0]); document.querySelector('[data-tool=fill]').click(); document.getElementById('prop-color').value='#00ff00'; document.getElementById('prop-color').dispatchEvent(new Event('input'));`);
await evaluate('__pt("pointerdown", 700, 500); __pt("pointerup", 700, 500)');
check('заливка зелёным', JSON.stringify(await evaluate('__px(700,500)')) === '[0,255,0,255]');
check('красная линия не залита', JSON.stringify(await evaluate('__px(200,100)')) === '[255,0,0,255]');

// Пипетка
await evaluate(`document.querySelector('[data-tool=eyedropper]').click()`);
await evaluate('__pt("pointerdown", 200, 100); __pt("pointerup", 200, 100)');
check('пипетка взяла красный', (await evaluate('document.getElementById("prop-color").value')) === '#ff0000');

// Фильтр без параметров
await evaluate('__btn("Негатив")');
check('негатив применён (красный→голубой)', JSON.stringify(await evaluate('__px(200,100)')) === '[0,255,255,255]', JSON.stringify(await evaluate('__px(200,100)')));
await evaluate('editor.history.undo()');
check('undo фильтра', JSON.stringify(await evaluate('__px(200,100)')) === '[255,0,0,255]');

// Фильтр с диалогом
await evaluate('__btn("Яркость")');
check('диалог фильтра открыт', (await evaluate('document.getElementById("dlg-filter").open')) === true);
await evaluate(`const i = document.querySelector('#filter-params input'); i.value = 100; i.dispatchEvent(new Event('input'));`);
await sleep(200);
await evaluate('document.getElementById("filter-ok").click()');
check('диалог закрыт после «Применить»', (await evaluate('document.getElementById("dlg-filter").open')) === false);
check('яркость применена к зелёному', JSON.stringify(await evaluate('__px(700,500)')) === '[255,255,255,255]', JSON.stringify(await evaluate('__px(700,500)')));
await evaluate('editor.history.undo()');
// Отмена в диалоге
await evaluate('__btn("Размытие")');
await evaluate(`document.getElementById("filter-cancel").click()`);
check('отмена диалога не меняет пиксели', JSON.stringify(await evaluate('__px(700,500)')) === '[0,255,0,255]');

// Слои: непрозрачность, слияние, дублирование
await evaluate(`const o = document.getElementById('layer-opacity'); o.value = 50; o.dispatchEvent(new Event('input')); o.dispatchEvent(new Event('change'));`);
check('непрозрачность слоя 0.5', (await evaluate('editor.activeLayer.opacity')) === 0.5);
await evaluate('editor.history.undo()');
check('undo непрозрачности', (await evaluate('editor.activeLayer.opacity')) === 1);
await evaluate('__btn("⧉")');
check('дубль слоя', (await evaluate('editor.stack.layers.length')) === 3);
await evaluate('editor.history.undo()');
check('undo дубля', (await evaluate('editor.stack.layers.length')) === 2);
await evaluate('editor.stack.activeId = editor.stack.layers[1].id; __btn("⤓")');
check('слияние слоёв', (await evaluate('editor.stack.layers.length')) === 1);
check('после слияния синий прямоугольник виден', (await evaluate('__px(430,230)'))[2] === 255);
await evaluate('editor.history.undo()');
check('undo слияния', (await evaluate('editor.stack.layers.length')) === 2);

// Отражение
await evaluate('editor.selectLayer(editor.stack.layers[0]); __btn("Отразить ↔")');
check('отражение: красная линия слева направо → зеркально', JSON.stringify(await evaluate('__px(600,100)')) === '[255,0,0,255]');

// Экспорт и проект
const pngSize = await evaluate('editor.exportBlob("image/png").then(b => b.type + ":" + (b.size > 500))');
check('экспорт PNG', pngSize === 'image/png:true', pngSize);
const jpgType = await evaluate('editor.exportBlob("image/jpeg").then(b => b.type)');
check('экспорт JPG', jpgType === 'image/jpeg', jpgType);
const roundtrip = await evaluate(`(async () => {
  const before = JSON.stringify(editor.toProject());
  const p = JSON.parse(before);
  await editor.loadProject(p);
  return JSON.stringify(editor.toProject()) === before;
})()`);
check('проект: сохранение → загрузка → идентично', roundtrip === true, String(roundtrip));
const bad = await evaluate(`editor.loadProject({app:'x'}).then(()=>'принято').catch(e=>'отклонено')`);
check('чужой JSON отклонён', bad === 'отклонено', bad);
const evil = await evaluate(`editor.loadProject({app:'PixelForge',width:10,height:10,layers:[{name:'<img src=x onerror=alert(1)>',data:'http://evil/x.png'}]}).then(()=>'принято').catch(e=>'отклонено')`);
check('слой с внешним URL отклонён', evil === 'отклонено', evil);

// Новый документ через диалог
await evaluate('__click("#btn-new")');
check('диалог «Новый» открыт', (await evaluate('document.getElementById("dlg-new").open')) === true);
await evaluate(`document.getElementById('new-width').value = 320; document.getElementById('new-height').value = 200; document.getElementById('new-bg').value=''; document.querySelector('#form-new button[value=ok]').click();`);
await sleep(100);
check('новый документ 320x200 прозрачный', (await evaluate('editor.width + "x" + editor.height + ":" + __px(5,5)[3]')) === '320x200:0');
await evaluate('editor.history.undoStack.length');

// Маршрутизация
await evaluate('location.hash = "#/help"');
await sleep(200);
check('маршрут #/help', (await evaluate('document.getElementById("view-help").hidden === false && document.getElementById("view-editor").hidden === true')) === true);
await evaluate('location.hash = "#/editor"');
await sleep(200);
check('возврат в редактор', (await evaluate('document.getElementById("view-editor").hidden')) === false);

// Скриншот с рисунком
await evaluate(`
  editor.newDocument(800, 600, '#ffffff');
  document.querySelector('[data-tool=brush]').click();
  const c = (hex) => { const e = document.getElementById('prop-color'); e.value = hex; e.dispatchEvent(new Event('input')); };
  c('#3e63dd'); document.querySelector('[data-tool=ellipse]').click();
  document.getElementById('prop-fill-shapes').checked = true; document.getElementById('prop-fill-shapes').dispatchEvent(new Event('change'));
  __drag([120,120],[420,420]);
  editor.addLayer();
  c('#f76b15'); document.querySelector('[data-tool=rect]').click(); __drag([300,200],[620,460]);
  editor.activeLayer.opacity = 0.8; editor.changed();
  document.querySelector('[data-tool=brush]').click(); c('#1e1e1e'); document.getElementById('prop-size').value=8; document.getElementById('prop-size').dispatchEvent(new Event('input'));
  __drag([150,500],[650,540]);
  editor.fitToView();
  true;
`);
await sleep(300);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(`${SCRATCH}/screenshot.png`, Buffer.from(shot.result.data, 'base64'));

check('нет ошибок JavaScript', errors.length === 0, errors.join(' | '));
console.log(results.join('\n'));
console.log(`\nИтого: ${results.filter((r) => r.startsWith('OK')).length} / ${results.length}`);
chrome.kill();
process.exit(0);
