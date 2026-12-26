import { launch, HELPERS } from './cdp.mjs';
const v = await launch();
await v.goto('http://127.0.0.1:4183/');
await v.evaluate(HELPERS);
const ev = (e) => v.evaluate(`(() => { ${e} })()`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (expr, ms = 20000) => { const s = Date.now(); while (Date.now() - s < ms) { if (await ev(`return ${expr}`)) return true; await sleep(120); } return false; };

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
await sleep(600);
await ev('window.__v.click("Pause")');
const leader = await ev('return window.__v.leader()');
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Play")');
await sleep(900);
await ev('window.__v.click("Pause")');
await sleep(300);

console.log(await ev(`
  const arena = window.__v.arenaLabel();
  const head = window.__v.text('.timeline-head');
  const ticks = [...document.querySelectorAll('.timeline-strip .tick')];
  const lastTick = ticks[ticks.length - 1].querySelector('.tick-number').textContent;
  // Last lane cell of each node, and its tooltip, which records the tick it describes.
  const lanes = [...document.querySelectorAll('.lane')].map((lane) => {
    const cells = [...lane.querySelectorAll('.lane-cell')];
    const last = cells[cells.length - 1];
    return lane.querySelector('.lane-id').textContent + '=' + last.className.replace('lane-cell ', '') + '@' + last.title;
  });
  return JSON.stringify({ arena, head, lastTick, tickCount: ticks.length, lanes }, null, 1);
`));
await v.close();
