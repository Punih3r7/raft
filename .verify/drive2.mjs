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
const until = async (expr, ms = 15000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await ev(`return ${expr}`)) return true;
    await sleep(150);
  }
  return false;
};

log('=== elect a leader ===');
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
log('leader elected: ' + (await until('window.__v.leader() !== null')));
await ev('window.__v.click("Pause")');
log('leader: ' + JSON.stringify(await ev('return { leader: window.__v.leader(), tick: window.__v.tick() }')));

log('=== partition (add N2 to the default Group A of N0,N1) ===');
const pressed = await ev(`
  const b = window.__v.byText('N2');
  if (!b) return 'NOT_FOUND';
  const was = b.getAttribute('aria-pressed');
  b.click();
  return 'aria-pressed ' + was + ' -> ' + b.getAttribute('aria-pressed');
`);
log('N2 toggle: ' + pressed);
log('partition click: ' + (await ev('return window.__v.click("Partition")')));
await sleep(300);
log('cut links drawn: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('partition status: ' + (await ev('return window.__v.text(".controls .control-row:last-of-type .status")')));
log('heal disabled now? ' + (await ev('return window.__v.disabled("Heal")')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));
log('attack marker present? ' + (await ev('return [...document.querySelectorAll(".marker-list .mark")].map((m) => m.className).join(",")')));

log('=== partition takes effect after ticking ===');
await ev('window.__v.click("Play")');
await sleep(1200);
await ev('window.__v.click("Pause")');
log('cut links still drawn: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('arena: ' + (await ev('return window.__v.arenaLabel()')));

log('=== heal ===');
log('heal click: ' + (await ev('return window.__v.click("Heal")')));
await sleep(300);
log('cut links after heal: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('heal disabled again? ' + (await ev('return window.__v.disabled("Heal")')));
log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));

log('=== revive the dead node, then kill/revive round trip ===');
const dead = await ev(`
  const m = /N(\\d) down/.exec(window.__v.arenaLabel() || '');
  return m ? Number(m[1]) : null;
`);
log('dead node: ' + dead);
if (dead !== null) {
  log(`revive N${dead}: ` + (await ev(`return window.__v.click("Revive N${dead}")`)));
  await sleep(250);
  log('feed head: ' + (await ev('return (document.querySelector(".feed-item") || {}).innerText || "NONE"')));
}

log('=== marker-list scrub ===');
const markerCount = await ev('return document.querySelectorAll(".marker-list li button").length');
log('marker buttons: ' + markerCount);
if (markerCount > 0) {
  await ev('document.querySelectorAll(".marker-list li button")[0].click()');
  await sleep(250);
  log('viewed after marker click: ' + (await ev('return window.__v.arenaLabel()')));
  log('timeline head: ' + (await ev('return window.__v.text(".timeline-head")')));
  log('back to live: ' + (await ev('return window.__v.click("Back to live")')));
  await sleep(200);
  log('viewed after back-to-live: ' + (await ev('return window.__v.arenaLabel()')));
}

log('=== finish run, then replay to completion ===');
await ev('window.__v.click("Play")');
await sleep(600);
await ev('window.__v.click("Pause")');
const liveLabel = await ev('return window.__v.arenaLabel()');
const liveTick = await ev('return window.__v.tick()');
const liveScore = await ev('return window.__v.text(".score-grid")');
log(`live end: tick ${liveTick} · ${liveScore}`);
log('live label: ' + liveLabel);
log('finish run: ' + (await ev('return window.__v.click("Finish run")')));
await sleep(200);
log('last-run line: ' + (await ev('return window.__v.text(".scoreboard .status:last-of-type")')));

log('replay click: ' + (await ev('return window.__v.click("Replay last run")')));
await sleep(300);
log('replay start tick: ' + (await ev('return window.__v.tick()')));
await ev('window.__v.click("Play")');
const finished = await until(`document.querySelectorAll('.timeline-strip .tick').length >= ${liveTick}`, 30000);
await sleep(500);
const replayLabel = await ev('return window.__v.arenaLabel()');
const replayTick = await ev('return window.__v.tick()');
const replayScore = await ev('return window.__v.text(".score-grid")');
log(`replay reached ${replayTick} of ${liveTick} (complete: ${finished})`);
log('replay score: ' + replayScore);
log('replay label: ' + replayLabel);
log('LABEL MATCH: ' + (replayLabel === liveLabel));
log('SCORE MATCH: ' + (replayScore === liveScore));
log('playing still? ' + (await ev('return (window.__v.byText("Pause") ? "playing" : "stopped")')));
log('feed entries after replay: ' + (await ev('return document.querySelectorAll(".feed-item").length')));

log('=== page errors ===');
log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));

writeFileSync(new URL('./desktop-after.png', import.meta.url), await v.screenshot());
await v.close();
writeFileSync(new URL('./drive2-log.txt', import.meta.url), out.join('\n') + '\n');
console.log('DONE');
