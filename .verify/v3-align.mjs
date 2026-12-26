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

for (const width of [1280, 400]) {
  await v.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await sleep(350);
  const r = await ev(`
    const scroller = document.querySelector('.timeline-scroll');
    const ticks = [...document.querySelectorAll('.timeline-strip .tick')];
    const lane = [...document.querySelectorAll('.lane-cell')];
    const first = (list) => { const e = list[0]; if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width) }; };
    const at = (list, i) => { const e = list[i]; if (!e) return null; const b = e.getBoundingClientRect(); return Math.round(b.x); };
    return {
      ticks: ticks.length,
      laneCells: lane.length,
      scroller: { clientW: scroller.clientWidth, scrollW: scroller.scrollWidth, canScroll: scroller.scrollWidth > scroller.clientWidth },
      tickCell: first(ticks),
      laneCell: first(lane),
      // A lane has one cell per tick, so index i of the flattened lane cells is
      // lane 0's cell i only when every lane is the same length.
      tickX5: at(ticks, 5),
      laneX5: at(lane, 5),
      laneLen: document.querySelectorAll('.lane').length ? document.querySelectorAll('.lane')[0].querySelectorAll('.lane-cell').length : 0,
      lanesOverflowPanel: (() => {
        const p = document.querySelector('.console-main .timeline').getBoundingClientRect();
        return [...document.querySelectorAll('.lane-cell')].some((c) => c.getBoundingClientRect().right > p.right + 1);
      })(),
    };
  `);
  console.log(`--- ${width}px ---`);
  console.log(JSON.stringify(r, null, 1));
}

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
