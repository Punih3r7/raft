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
const until = async (expr, ms = 20000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await ev(`return ${expr}`)) return true;
    await sleep(120);
  }
  return false;
};

// Build a realistic populated run: leader elected, a command committed, one kill.
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
await ev('window.__v.click("Defender policy: on")');
await sleep(150);
await ev('window.__v.click("Send command to leader")');
await sleep(150);
await ev('window.__v.click("Play")');
await until(
  `[...document.querySelectorAll('.arena rect')].some((r) => r.getAttribute('fill') === '#3ddc97')`,
);
await sleep(600);
await ev('window.__v.click("Pause")');
const leader = await ev('return window.__v.leader()');
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Play")');
await sleep(900);
await ev('window.__v.click("Pause")');
await sleep(250);

const measure = () =>
  ev(`
    const rect = (sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) };
    };
    const svg = document.querySelector('.arena');
    const sr = svg.getBoundingClientRect();
    const box = svg.viewBox.baseVal;
    return {
      viewport: window.innerWidth,
      page: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      arenaPanel: rect('.console-main .arena-panel'),
      svg: { w: Math.round(sr.width), h: Math.round(sr.height), viewBox: box.width + 'x' + box.height },
      timeline: rect('.console-main .timeline'),
      side: rect('.console-side'),
      controls: rect('.console-side .controls'),
      scoreboard: rect('.console-side .scoreboard'),
      feed: rect('.console-side .feed'),
      columns: getComputedStyle(document.querySelector('.console-grid')).gridTemplateColumns,
      areas: getComputedStyle(document.querySelector('.console-grid')).gridTemplateAreas,
    };
  `);

log('=== desktop 1280 ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(400);
const d = await measure();
log(JSON.stringify(d, null, 1));
log('feed beside arena? ' + (d.feed.x > d.arenaPanel.x + d.arenaPanel.w - 1 ? 'yes' : 'no'));
log('side column shorter than arena+timeline? ' + (d.side.h <= d.arenaPanel.h + d.timeline.h ? 'yes' : `no (side ${d.side.h} vs ${d.arenaPanel.h + d.timeline.h})`));
log('dead space below ring inside panel: ' + (await ev(`
  const p = document.querySelector('.console-main .arena-panel').getBoundingClientRect();
  const s = document.querySelector('.arena').getBoundingClientRect();
  return Math.round(p.bottom - s.bottom);
`)));
writeFileSync(new URL('./v3-desktop-1280.png', import.meta.url), await v.screenshot());

log('=== desktop 1440 ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await sleep(400);
const d2 = await measure();
log(JSON.stringify({ page: d2.page, svg: d2.svg, columns: d2.columns, feed: d2.feed, arenaPanel: d2.arenaPanel }, null, 1));
writeFileSync(new URL('./v3-desktop-1440.png', import.meta.url), await v.screenshot());

log('=== desktop 1024 ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(400);
const d3 = await measure();
log(JSON.stringify({ page: d3.page, columns: d3.columns, feed: d3.feed, arenaPanel: d3.arenaPanel, timeline: d3.timeline }, null, 1));
log('overflow at 1024: ' + (d3.page.scrollWidth > d3.viewport ? 'YES' : 'no'));

log('=== narrow 400 ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 800, deviceScaleFactor: 2, mobile: true });
await sleep(400);
const n = await measure();
log(JSON.stringify(n, null, 1));
log('overflow at 400: ' + (n.page.scrollWidth > n.viewport ? 'YES' : 'no'));
log('order arena -> timeline -> side: ' + (n.arenaPanel.y < n.timeline.y && n.timeline.y < n.side.y ? 'yes' : 'no'));
log('node-id px: ' + (await ev(`
  const t = document.querySelector('.node-id');
  const r = t.getBoundingClientRect();
  const scale = r.width / t.getComputedTextLength();
  return Math.round(parseFloat(getComputedStyle(t).fontSize) * scale * 10) / 10;
`)));
writeFileSync(new URL('./v3-narrow-400.png', import.meta.url), await v.screenshot());

log('=== page errors ===');
log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));

await v.close();
writeFileSync(new URL('./v3-log.txt', import.meta.url), out.join('\n') + '\n');
console.log('DONE');
