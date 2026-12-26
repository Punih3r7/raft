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

await v.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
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
await sleep(300);

const clip = await ev(`
  const e = document.querySelector('.app');
  const r = e.getBoundingClientRect();
  return { x: 0, y: 0, width: 1280, height: Math.ceil(r.bottom + 12), scale: 1 };
`);
const reply = await v.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
writeFileSync(new URL('./v3-desktop-full.png', import.meta.url), Buffer.from(reply.result.data, 'base64'));
console.log('clip ' + JSON.stringify(clip));
console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
