import { writeFileSync } from 'node:fs';
import { launch, HELPERS } from './cdp.mjs';

const out = [];
const log = (line) => {
  out.push(line);
  console.log(line);
};

const v = await launch();
await v.goto('http://127.0.0.1:4183/');
await v.evaluate(HELPERS);
const ev = (expr) => v.evaluate(`(() => { ${expr} })()`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (expr, ms = 15000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await ev(`return ${expr}`)) return true;
    await sleep(120);
  }
  return false;
};

// Build a run with traffic in flight so both motion modes have something to draw.
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
await ev('window.__v.click("Send command to leader")');
await sleep(150);
await ev('window.__v.click("Step")');
await sleep(150);

const probe = () =>
  ev(`
    const status = [...document.querySelectorAll('.controls .status')].map((p) => p.innerText).join(' ');
    const inFlight = /in flight (\\d+)/.exec(status);
    return {
      inFlight: inFlight ? Number(inFlight[1]) : null,
      animateMotion: document.querySelectorAll('.arena animateMotion').length,
      dots: document.querySelectorAll('.arena circle').length,
      tick: window.__v.tick(),
    };
  `);

log('=== motion, normal preference ===');
log('matches media query: ' + (await ev('return window.matchMedia("(prefers-reduced-motion: reduce)").matches')));
for (let i = 0; i < 4; i += 1) {
  await ev('window.__v.click("Step")');
  await sleep(120);
  log('probe: ' + JSON.stringify(await probe()));
}

log('=== motion, reduced preference ===');
await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await sleep(300);
log('matches media query: ' + (await ev('return window.matchMedia("(prefers-reduced-motion: reduce)").matches')));
for (let i = 0; i < 4; i += 1) {
  await ev('window.__v.click("Step")');
  await sleep(120);
  log('probe: ' + JSON.stringify(await probe()));
}
log('CSS transition duration under reduce: ' + (await ev('return getComputedStyle(document.querySelector(".tick")).transitionDuration')));
await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await sleep(300);
for (let i = 0; i < 4; i += 1) {
  await ev('window.__v.click("Step")');
  await sleep(120);
  log('back to normal probe: ' + JSON.stringify(await probe()));
}

log('=== narrow 400px, populated run ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 800, deviceScaleFactor: 2, mobile: true });
await ev('window.__v.click("Play")');
await sleep(900);
await ev('window.__v.click("Pause")');
await sleep(300);
log('boxes: ' + JSON.stringify(await ev('return window.__v.boxes()')));
log('overflow: ' + JSON.stringify(await ev('return window.__v.overflow()')));
log('arena rendered width: ' + (await ev('return Math.round(document.querySelector(".arena").getBoundingClientRect().width)')));
log('node-id font px on screen: ' + (await ev(`
  const t = document.querySelector('.node-id');
  const r = t.getBoundingClientRect();
  const scale = r.width / t.getComputedTextLength();
  return Math.round(parseFloat(getComputedStyle(t).fontSize) * scale * 10) / 10;
`)));
log('log strip cell px on screen: ' + (await ev(`
  const c = document.querySelector('.arena rect');
  return c ? Math.round(c.getBoundingClientRect().width * 10) / 10 : null;
`)));
log('smallest tap target: ' + (await ev(`
  const sizes = [...document.querySelectorAll('button, select, input')].map((b) => { const r = b.getBoundingClientRect(); return { t: (b.innerText || b.getAttribute('aria-label') || b.type).trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }; });
  sizes.sort((a, b) => a.h - b.h);
  return JSON.stringify(sizes.slice(0, 4));
`)));
log('anything wider than viewport: ' + (await ev(`
  return [...document.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.tagName + '.' + e.className).slice(0, 6);
`)));
writeFileSync(new URL('./narrow-400.png', import.meta.url), await v.screenshot());

log('=== desktop 1280, populated run ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
await sleep(400);
log('boxes: ' + JSON.stringify(await ev('return window.__v.boxes()')));
log('overflow: ' + JSON.stringify(await ev('return window.__v.overflow()')));
log('grid columns: ' + (await ev('return getComputedStyle(document.querySelector(".console-grid")).gridTemplateColumns')));
log('feed below arena? ' + (await ev('return document.querySelector(".console-side .feed").getBoundingClientRect().top > document.querySelector(".arena-panel").getBoundingClientRect().bottom ? "yes (stacked)" : "no (side by side)"')));
writeFileSync(new URL('./desktop-1280.png', import.meta.url), await v.screenshot());

log('=== page errors ===');
log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));

await v.close();
writeFileSync(new URL('./drive4-log.txt', import.meta.url), out.join('\n') + '\n');
console.log('DONE');
