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
await sleep(300);

const state = () =>
  ev(`
    const s = document.querySelector('.timeline-scroll');
    const ticks = [...document.querySelectorAll('.timeline-strip .tick')];
    const last = ticks[ticks.length - 1].getBoundingClientRect();
    const box = s.getBoundingClientRect();
    const laneCells = [...document.querySelectorAll('.lane-cell')];
    const lastLane = laneCells[laneCells.length - 1].getBoundingClientRect();
    return JSON.stringify({
      head: window.__v.text('.timeline-head'),
      lastTickVisible: last.right <= box.right + 1 && last.left >= box.left - 1,
      lastLaneVisible: lastLane.right <= box.right + 1 && lastLane.left >= box.left - 1,
      lastLaneUnderLastTick: Math.abs(lastLane.right - last.right) < 2,
      scrolledToEnd: Math.abs(s.scrollLeft - (s.scrollWidth - s.clientWidth)) < 2,
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
    });
  `);

console.log('1280 live: ' + (await state()));

// Shrinking must re-pin, not leave a stale offset.
for (const width of [1024, 820, 400, 360]) {
  await v.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await sleep(400);
  console.log(`${width} after resize: ` + (await state()));
}

// Growing back must not lose the pin either.
await v.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(400);
console.log('1440 after growing back: ' + (await state()));

// Scrubbing pins to the viewed tick.
await ev('document.querySelectorAll(".marker-list li button")[0].click()');
await sleep(350);
console.log('scrubbed to first marker: ' + (await ev(`
  const s = document.querySelector('.timeline-scroll');
  const on = document.querySelector('.timeline-strip .tick.on');
  const b = on.getBoundingClientRect();
  const box = s.getBoundingClientRect();
  return JSON.stringify({ head: window.__v.text('.timeline-head'), selectedVisible: b.left >= box.left - 1 && b.right <= box.right + 1 });
`)));

await ev('window.__v.click("Back to live")');
await sleep(350);
console.log('back to live: ' + (await state()));

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
