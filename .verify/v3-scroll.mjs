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
await sleep(2500);
await ev('window.__v.click("Pause")');
await sleep(400);

console.log('live end pinned: ' + (await ev(`
  const s = document.querySelector('.timeline-scroll');
  const last = [...document.querySelectorAll('.timeline-strip .tick')].pop();
  const visible = last.getBoundingClientRect().right <= s.getBoundingClientRect().right + 1;
  return JSON.stringify({ scrollLeft: Math.round(s.scrollLeft), maxScroll: s.scrollWidth - s.clientWidth, lastTickVisible: visible });
`)));

// Scrub back: the strip must stay where the user put it, not jump to the end.
await ev('document.querySelectorAll(".marker-list li button")[0].click()');
await sleep(300);
console.log('after scrubbing to the first marker: ' + (await ev(`
  const s = document.querySelector('.timeline-scroll');
  return JSON.stringify({ scrollLeft: Math.round(s.scrollLeft), maxScroll: s.scrollWidth - s.clientWidth, head: window.__v.text(".timeline-head") });
`)));

await ev('window.__v.click("Back to live")');
await sleep(300);
console.log('after back to live: ' + (await ev(`
  const s = document.querySelector('.timeline-scroll');
  return JSON.stringify({ scrollLeft: Math.round(s.scrollLeft), maxScroll: s.scrollWidth - s.clientWidth });
`)));

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
