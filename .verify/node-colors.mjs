import { writeFileSync } from 'node:fs';
import { launch, HELPERS } from './cdp.mjs';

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

const clipOf = (selector) =>
  ev(`
    const e = document.querySelector('${selector}');
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.x + window.scrollX), y: Math.round(r.y + window.scrollY), width: Math.round(r.width), height: Math.round(r.height), scale: 1 };
  `);

const shoot = async (selector, file) => {
  const clip = await clipOf(selector);
  const reply = await v.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
  writeFileSync(new URL(file, import.meta.url), Buffer.from(reply.result.data, 'base64'));
  console.log(`${file} ${clip.width}x${clip.height}`);
};

await v.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
await sleep(200);

// Leader elected, one command committed, then kill the leader so the next
// frame shows a down node next to live ones.
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
await ev('window.__v.click("Defender policy: on")');
await sleep(150);
await ev('window.__v.click("Send command to leader")');
await sleep(150);
await ev('window.__v.click("Play")');
await until(`[...document.querySelectorAll('.arena rect')].some((r) => r.getAttribute('fill') === '#3ddc97')`);
await sleep(500);
await ev('window.__v.click("Pause")');
await sleep(200);

console.log('leader frame: ' + (await ev('return window.__v.arenaLabel()')));
await shoot('.arena-panel', './node-leader.png');

// Kill the leader and stop on the first tick where a candidate is standing, so
// leader / candidate / follower / down can all be compared in one picture.
const leader = await ev('return window.__v.leader()');
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Play")');
await until(`/N\\d candidate/.test(window.__v.arenaLabel() || "")`, 20000);
await ev('window.__v.click("Pause")');
await sleep(250);
console.log('mixed frame: ' + (await ev('return window.__v.arenaLabel()')));
await shoot('.arena-panel', './node-mixed.png');

// Report the resolved fills and label colours actually rendered.
console.log('rendered: ' + (await ev(`
  const out = [];
  for (const g of document.querySelectorAll('.arena > g')) {
    const id = g.querySelector('.node-id');
    if (!id) continue;
    const disc = g.querySelector('circle[fill^="url(#disc-"]');
    const grad = disc ? document.getElementById(disc.getAttribute('fill').slice(5, -1)) : null;
    const stops = grad ? [...grad.querySelectorAll('stop')].map((s) => s.getAttribute('stop-color')) : [];
    const role = g.querySelector('.node-role')?.textContent;
    out.push({ node: id.textContent, role, stops, opacity: g.getAttribute('opacity'), ink: getComputedStyle(id).fill });
  }
  return JSON.stringify(out);
`)));

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
