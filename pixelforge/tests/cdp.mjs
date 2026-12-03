/**
 * cdp.mjs — минимальный помощник для управления Chrome через DevTools Protocol (без зависимостей).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9340, width = 1400, height = 820, chrome = process.env.CHROME || 'google-chrome' } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'pixelforge-cdp-'));
  const proc = spawn(chrome, [
    '--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--window-size=${width},${height}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
    } catch { /* браузер ещё запускается */ }
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) throw new Error('Не удалось подключиться к Chrome');
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0;
  const pending = new Map();
  const problems = []; // ошибки JS, console.error и нарушения CSP
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method === 'Network.requestWillBeSent' && process.env.DEBUG_NET) {
      console.log('NET', msg.params.request.method, msg.params.request.url.replace(/^https?:\/\/[^/]+/, ''));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      problems.push('exception: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      problems.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      const e = msg.params.entry;
      // Ожидаемые отказы API (4xx) в негативных сценариях — не проблема; CSP и остальное учитываем.
      if (e.source === 'network' && /status of 4\d\d/.test(e.text)) return;
      problems.push(`log(${e.source}): ${e.text} ${e.url || ''}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });

  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) {
      const text = r.result.exceptionDetails.exception?.description || 'exception';
      problems.push('ошибка в тестовом скрипте: ' + text.split('\n')[0]); // молчаливые сбои не допускаются
      return { __error: text };
    }
    return r.result.result.value;
  }

  async function waitFor(expression, timeout = 6000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if ((await evaluate(expression)) === true) return true;
      await sleep(100);
    }
    return false;
  }

  async function shot(path) {
    mkdirSync(dirname(path), { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(r.result.data, 'base64'));
  }

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  if (process.env.DEBUG_NET) await send('Network.enable');

  return {
    send, evaluate, waitFor, shot, problems,
    async goto(url) {
      await send('Page.navigate', { url });
      await sleep(1200);
    },
    close() {
      try { ws.close(); } catch { /* уже закрыт */ }
      proc.kill();
    },
  };
}
