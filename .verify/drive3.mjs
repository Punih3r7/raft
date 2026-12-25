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
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
log('leader: ' + JSON.stringify(await ev('return { leader: window.__v.leader(), tick: window.__v.tick() }')));

log('=== defender ON in human mode: does it undo the human? ===');
await ev('window.__v.click("Partition")');
await sleep(250);
log('cut links right after partition: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('controls notice: ' + (await ev('return [...document.querySelectorAll(".controls .status")].map((p) => p.innerText.trim()).join(" | ")')));
await ev('window.__v.click("Step")');
await sleep(250);
log('cut links after one tick (defender on): ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('feed: ' + (await ev('return [...document.querySelectorAll(".feed-item")].map((p) => p.innerText.replace(/\\s+/g, " ").trim()).join(" || ")')));
await ev('window.__v.setSlider(40)');
await sleep(200);
log('slider label after set: ' + (await ev('return window.__v.text(".slider")')));
await ev('window.__v.click("Step")');
await sleep(200);
log('slider label after one tick (defender on): ' + (await ev('return window.__v.text(".slider")')));

log('=== defender OFF: do partition and drop rate hold? ===');
log('defender toggle: ' + (await ev('return window.__v.click("Defender policy: on")')));
await sleep(150);
log('defender label: ' + (await ev('return (window.__v.byText("Defender policy: off") || {}).innerText || "NOT_FOUND"')));
await ev('window.__v.click("Partition")');
await sleep(250);
log('cut links right after partition: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
for (let i = 0; i < 5; i += 1) {
  await ev('window.__v.click("Step")');
  await sleep(120);
}
log('cut links after 5 ticks (defender off): ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));
log('partition status: ' + (await ev('return window.__v.text(".controls .control-row:last-of-type .status")')));
await ev('window.__v.setSlider(40)');
await sleep(200);
for (let i = 0; i < 3; i += 1) {
  await ev('window.__v.click("Step")');
  await sleep(120);
}
log('slider label after 3 ticks (defender off): ' + (await ev('return window.__v.text(".slider")')));
log('feed: ' + (await ev('return [...document.querySelectorAll(".feed-item")].map((p) => p.innerText.replace(/\\s+/g, " ").trim()).join(" || ")')));
log('heal enabled? ' + (await ev('return !window.__v.disabled("Heal")')));
log('heal click: ' + (await ev('return window.__v.click("Heal")')));
await sleep(250);
log('cut links after heal: ' + (await ev('return document.querySelectorAll(".arena line[stroke-dasharray]").length')));

log('=== kill + revive with defender off ===');
const leader = await ev('return window.__v.leader()');
log(`kill N${leader}: ` + (await ev(`return window.__v.click("Kill N${leader}")`)));
await sleep(200);
log('arena: ' + (await ev('return window.__v.arenaLabel()')));
log(`revive N${leader}: ` + (await ev(`return window.__v.click("Revive N${leader}")`)));
await sleep(200);
log('arena: ' + (await ev('return window.__v.arenaLabel()')));
log('kill button back? ' + (await ev(`return window.__v.byText("Kill N${leader}") ? "yes" : "no"`)));

log('=== reduced motion ===');
await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await ev('window.__v.click("Play")');
await sleep(1500);
const rm = await ev('return { animate: document.querySelectorAll(".arena animateMotion").length, dots: document.querySelectorAll(".arena circle").length, tick: window.__v.tick() }');
log('reduced motion while playing: ' + JSON.stringify(rm));
await ev('window.__v.click("Pause")');
await v.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await ev('window.__v.click("Play")');
await sleep(1200);
const fm = await ev('return { animate: document.querySelectorAll(".arena animateMotion").length, tick: window.__v.tick() }');
log('normal motion while playing: ' + JSON.stringify(fm));
await ev('window.__v.click("Pause")');

log('=== page errors ===');
log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));

await v.close();
writeFileSync(new URL('./drive3-log.txt', import.meta.url), out.join('\n') + '\n');
console.log('DONE');
