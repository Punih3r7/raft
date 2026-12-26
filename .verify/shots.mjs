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
  const reply = await v.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip,
  });
  writeFileSync(new URL(file, import.meta.url), Buffer.from(reply.result.data, 'base64'));
  console.log(`${file} ${clip.width}x${clip.height}`);
};

await v.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1000, deviceScaleFactor: 1, mobile: false });
await sleep(200);

// --- shot 1: healthy cluster, leader elected, one command committed ---
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
await ev('window.__v.click("Send command to leader")');
await sleep(150);
await ev('window.__v.click("Play")');
await until(
  `[...document.querySelectorAll('.arena rect')].some((r) => r.getAttribute('fill') === '#3ddc97')`,
  20000,
);
await sleep(900);
await ev('window.__v.click("Pause")');
await sleep(250);
console.log('shot1 state: ' + (await ev('return window.__v.arenaLabel()')));
console.log('shot1 status: ' + (await ev('return window.__v.text(".controls .status:last-of-type")')));
console.log('shot1 filled log cells: ' + (await ev('return [...document.querySelectorAll(".arena rect")].filter((r) => r.getAttribute("fill") !== "#18222e").length')));
await shoot('.console-main', './../docs/img/arena-v3-leader.png');

// --- shot 2: leader killed, a new leader elected in a later term ---
const leader = await ev('return window.__v.leader()');
console.log('killing leader N' + leader);
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Play")');
await until(`window.__v.leader() !== null && window.__v.leader() !== ${leader}`, 20000);
await sleep(500);
await ev('window.__v.click("Pause")');
await sleep(250);
console.log('shot2 state: ' + (await ev('return window.__v.arenaLabel()')));
console.log('shot2 score: ' + (await ev('return window.__v.text(".score-grid")')));
await shoot('.console-main', './../docs/img/arena-v3-chaos.png');

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
