// Throwaway verification driver: real headless Chromium over CDP, no dependencies.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 9333;
const URL = process.argv[2] ?? 'http://127.0.0.1:4183/';

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'arena-verify-'));
  const chrome = spawn(
    '/usr/bin/chromium',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let target = null;
  for (let i = 0; i < 80 && !target; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      /* not up yet */
    }
  }
  if (!target) {
    chrome.kill();
    throw new Error('chromium did not expose a page target');
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const pageErrors = [];
  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data);
      pending.delete(data.id);
      return;
    }
    if (data.method === 'Runtime.exceptionThrown') {
      pageErrors.push(data.params.exceptionDetails?.exception?.description ?? 'exception');
    }
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
      pageErrors.push(data.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = (nextId += 1);
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.result?.exceptionDetails) {
      throw new Error(JSON.stringify(reply.result.exceptionDetails).slice(0, 600));
    }
    return reply.result?.result?.value;
  };

  const goto = async (url) => {
    await send('Page.navigate', { url });
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, 150));
      if (await evaluate('document.readyState === "complete" && !!document.querySelector(".arena")')) {
        return;
      }
    }
    throw new Error('page did not finish loading');
  };

  const screenshot = async () => {
    const reply = await send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(reply.result.data, 'base64');
  };

  const close = async () => {
    ws.close();
    chrome.kill();
  };

  return { send, evaluate, goto, screenshot, close, pageErrors, URL };
}

export const HELPERS = `
window.__v = {
  byText(text, sel) {
    const all = [...document.querySelectorAll(sel || 'button')];
    return all.find((b) => (b.innerText || '').replace(/\\s+/g, ' ').trim() === text) || null;
  },
  click(text, sel) {
    const b = window.__v.byText(text, sel);
    if (!b) return 'NOT_FOUND';
    if (b.disabled) return 'DISABLED';
    b.click();
    return 'CLICKED';
  },
  text(sel) {
    const e = document.querySelector(sel);
    // innerText is undefined on SVG elements, so fall back to textContent.
    return e ? String(e.innerText ?? e.textContent ?? '').replace(/\\s+/g, ' ').trim() : null;
  },
  arenaLabel() {
    const e = document.querySelector('.arena');
    return e ? e.getAttribute('aria-label') : null;
  },
  leader() {
    const m = /N(\\d) leader/.exec(window.__v.arenaLabel() || '');
    return m ? Number(m[1]) : null;
  },
  tick() {
    const m = /tick (\\d+)/.exec(window.__v.arenaLabel() || '');
    return m ? Number(m[1]) : null;
  },
  setSlider(value) {
    const input = document.querySelector('.slider input');
    if (!input) return 'NO_SLIDER';
    if (input.disabled) return 'DISABLED';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'SET';
  },
  setSelect(value) {
    const select = document.querySelector('.speed select');
    if (!select) return 'NO_SELECT';
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, String(value));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.value;
  },
  disabled(name) {
    const b = window.__v.byText(name);
    return b ? b.disabled : 'NOT_FOUND';
  },
  counts() {
    return {
      ticks: document.querySelectorAll('.timeline-strip .tick').length,
      feed: document.querySelectorAll('.feed-list .feed-item').length,
      marks: document.querySelectorAll('.timeline-strip .mark').length,
      animate: document.querySelectorAll('.arena animateMotion').length,
      dots: document.querySelectorAll('.arena circle').length,
      incident: document.querySelectorAll('.incident').length,
      logCells: document.querySelectorAll('.arena rect').length,
    };
  },
  overflow() {
    const de = document.documentElement;
    return { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth };
  },
  boxes() {
    const rect = (sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    return { arena: rect('.arena-panel'), feed: rect('.console-side .feed'), timeline: rect('.timeline') };
  },
};
'ready';
`;
