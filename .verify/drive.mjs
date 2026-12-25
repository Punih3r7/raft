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

log('=== A. initial render, desktop 1280 ===');
log('arena: ' + (await ev('return window.__v.arenaLabel()')));
log('boxes: ' + JSON.stringify(await ev('return window.__v.boxes()')));
log('overflow: ' + JSON.stringify(await ev('return window.__v.overflow()')));
log('counts: ' + JSON.stringify(await ev('return window.__v.counts()')));

log('=== B. Play ===');
log('play click: ' + (await ev('return window.__v.click("Play")')));
await sleep(2500);
const afterPlay = await ev('return { tick: window.__v.tick(), leader: window.__v.leader(), label: window.__v.arenaLabel() }');
log('after 2.5s playing: ' + JSON.stringify(afterPlay));
log('pause click: ' + (await ev('return window.__v.click("Pause")')));
const t1 = await ev('return window.__v.tick()');
await sleep(600);
const t2 = await ev('return window.__v.tick()');
log(`paused tick stable: ${t1} -> ${t2} (${t1 === t2 ? 'PAUSE WORKS' : 'PAUSE BROKEN'})`);
log('step disabled while paused? ' + (await ev('return window.__v.disabled("Step")')));

log('=== C. Step ===');
const before = await ev('return window.__v.tick()');
await ev('window.__v.click("Step")');
const afterStep = await ev('return window.__v.tick()');
log(`step: ${before} -> ${afterStep} (${afterStep === before + 1 ? 'STEP WORKS' : 'STEP BROKEN'})`);

log('=== D. Speed select ===');
log('speed set to 1: ' + (await ev('return window.__v.setSelect(1)')));
log('speed set to 16: ' + (await ev('return window.__v.setSelect(16)')));

log('=== E. Reset ===');
await ev('window.__v.click("Reset")');
log('after reset: ' + (await ev('return window.__v.arenaLabel()')));
log('counts after reset: ' + JSON.stringify(await ev('return window.__v.counts()')));

log('=== F. Play until a leader exists ===');
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
let leader = null;
for (let i = 0; i < 40 && leader === null; i += 1) {
  await sleep(250);
  leader = await ev('return window.__v.leader()');
}
await ev('window.__v.click("Pause")');
log('leader elected: ' + JSON.stringify({ leader, tick: await ev('return window.__v.tick()') }));

log('=== G. Send command to leader ===');
const cellsBefore = (await ev('return window.__v.counts()')).logCells;
const writeResult = await ev('return window.__v.click("Send command to leader")');
await sleep(200);
await ev('window.__v.click("Play")');
await sleep(1200);
await ev('window.__v.click("Pause")');
const cellsAfter = (await ev('return window.__v.counts()')).logCells;
log(`client write: ${writeResult}; log cells ${cellsBefore} -> ${cellsAfter}`);
log('status line: ' + (await ev('return window.__v.text(".controls .status.error, .controls .control-row:last-child .status")')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== H. Kill the leader ===');
leader = await ev('return window.__v.leader()');
log(`killing leader N${leader}: ` + (await ev(`return window.__v.click("Kill N${leader}")`)));
await sleep(200);
const labelAfterKill = await ev('return window.__v.arenaLabel()');
log('arena after kill: ' + labelAfterKill);
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));
await ev('window.__v.click("Play")');
await sleep(1500);
await ev('window.__v.click("Pause")');
log('new leader: ' + JSON.stringify({ leader: await ev('return window.__v.leader()'), tick: await ev('return window.__v.tick()') }));

log('=== I. Partition ===');
await ev('window.__v.click("N0")');
await ev('window.__v.click("N1")');
log('partition click: ' + (await ev('return window.__v.click("Partition")')));
await sleep(200);
log('heal disabled now? ' + (await ev('return window.__v.disabled("Heal")')));
log('status: ' + (await ev('return window.__v.text(".controls .control-row:nth-of-type(6) .status")')));
const cutLines = await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length');
log('cut links drawn: ' + cutLines);
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== J. Heal ===');
log('heal click: ' + (await ev('return window.__v.click("Heal")')));
await sleep(200);
log('cut links after heal: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('heal disabled again? ' + (await ev('return window.__v.disabled("Heal")')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== K. Drop-rate slider ===');
log('slider set 35: ' + (await ev('return window.__v.setSlider(35)')));
await sleep(200);
log('slider label: ' + (await ev('return window.__v.text(".slider")')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== L. Timeline scrub ===');
const countsLive = await ev('return window.__v.counts()');
log('live counts: ' + JSON.stringify(countsLive));
const scrub = await ev(`
  const ticks = [...document.querySelectorAll('.timeline-strip .tick')];
  if (ticks.length < 3) return 'TOO_FEW_TICKS';
  ticks[1].click();
  return 'CLICKED tick index 1';
`);
await sleep(300);
log('scrub: ' + scrub);
log('viewed label: ' + (await ev('return window.__v.arenaLabel()')));
log('timeline head: ' + (await ev('return window.__v.text(".timeline-head")')));
log('chaos buttons disabled while scrubbed? ' + (await ev('return window.__v.disabled("Send command to leader")')));
log('back to live: ' + (await ev('return window.__v.click("Back to live")')));
await sleep(200);
log('viewed label after back-to-live: ' + (await ev('return window.__v.arenaLabel()')));
log('marker list rows: ' + (await ev('return document.querySelectorAll(".marker-list li").length')));
log('first marker: ' + (await ev('return (document.querySelector(".marker-list li button") || {}).innerText || "NONE"')));

log('=== M. Finish run + Replay last run ===');
log('finish run: ' + (await ev('return window.__v.click("Finish run")')));
await sleep(200);
log('last-run line: ' + (await ev('return window.__v.text(".scoreboard .status:last-of-type")')));
const liveEnd = await ev('return window.__v.tick()');
log('replay click: ' + (await ev('return window.__v.click("Replay last run")')));
await sleep(300);
log('after replay start: ' + JSON.stringify(await ev('return { tick: window.__v.tick(), counts: window.__v.counts(), replayBtn: window.__v.text(".scoreboard") }')));
log('replay button disabled while replaying? ' + (await ev('return window.__v.disabled("Replaying…")')));
log('chaos disabled while replaying? ' + (await ev('return window.__v.disabled("Send command to leader")')));
await ev('window.__v.click("Play")');
await sleep(3000);
await ev('window.__v.click("Pause")');
const replayEnd = await ev('return window.__v.tick()');
log(`replay advanced to tick ${replayEnd} (live end was ${liveEnd}) -> ${replayEnd === liveEnd ? 'REPLAY REPRODUCES THE RUN' : 'MISMATCH'}`);
log('replay scoreboard: ' + (await ev('return window.__v.text(".score-grid")')));

log('=== N. Random mode ===');
log('random click: ' + (await ev('return window.__v.click("Random attacker")')));
await sleep(200);
log('chaos disabled in random mode? ' + (await ev('return window.__v.disabled("Send command to leader")')));
await ev('window.__v.click("Play")');
await sleep(3000);
await ev('window.__v.click("Pause")');
log('random mode after 3s: ' + JSON.stringify(await ev('return { tick: window.__v.tick(), counts: window.__v.counts() }')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));
log('score: ' + (await ev('return window.__v.text(".score-grid")')));

log('=== O. Scripted mode ===');
log('scripted click: ' + (await ev('return window.__v.click("Scripted attacker")')));
await sleep(200);
await ev('window.__v.click("Play")');
await sleep(3000);
await ev('window.__v.click("Pause")');
log('scripted mode after 3s: ' + JSON.stringify(await ev('return { tick: window.__v.tick(), counts: window.__v.counts() }')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== P. Defender toggle ===');
log('defender toggle: ' + (await ev('return window.__v.click("Defender policy: on")')));
await sleep(150);
log('defender label now: ' + (await ev('return (window.__v.byText("Defender policy: off") || {}).innerText || "NOT_FOUND"')));

log('=== Q. page errors ===');
log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));

log('=== R. narrow 400px ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: true });
await ev('window.__v.click("Human")');
await sleep(400);
log('boxes: ' + JSON.stringify(await ev('return window.__v.boxes()')));
log('overflow: ' + JSON.stringify(await ev('return window.__v.overflow()')));
log('grid columns: ' + (await ev('return getComputedStyle(document.querySelector(".console-grid")).gridTemplateColumns')));
log('smallest button: ' + (await ev(`
  const sizes = [...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { t: b.innerText.trim().slice(0,18), w: Math.round(r.width), h: Math.round(r.height) }; });
  sizes.sort((a,b) => a.h - b.h);
  return JSON.stringify(sizes[0]);
`)));
writeFileSync(new URL('./desktop.png', import.meta.url), await v.screenshot());

log('=== S. desktop screenshot ===');
await v.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1400, deviceScaleFactor: 1, mobile: false });
await sleep(400);
writeFileSync(new URL('./desktop.png', import.meta.url), await v.screenshot());
log('boxes desktop: ' + JSON.stringify(await ev('return window.__v.boxes()')));

await v.close();
writeFileSync(new URL('./drive-log.txt', import.meta.url), out.join('\n') + '\n');
console.log('DONE');
