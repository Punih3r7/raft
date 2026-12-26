import { launch, HELPERS } from './cdp.mjs';
const v = await launch();
await v.goto('http://127.0.0.1:4183/');
await v.evaluate(HELPERS);
const ev = (e) => v.evaluate(`(() => { ${e} })()`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await sleep(2500);
await ev('window.__v.click("Pause")');
await sleep(400);
console.log(await ev(`
  const s = document.querySelector('.timeline-scroll').getBoundingClientRect();
  const ids = [...document.querySelectorAll('.lane-id')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.innerText, x: Math.round(r.x), right: Math.round(r.right), visible: r.right > s.left && r.x < s.right }; });
  return JSON.stringify({ scrollerLeft: Math.round(s.left), scrollerRight: Math.round(s.right), ids });
`));
await v.close();
