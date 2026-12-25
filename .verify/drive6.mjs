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

// Play -> leader -> kill -> step: exactly the sequence that produced no attack marker before.
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
await ev('window.__v.click("Defender policy: on")');
await sleep(150);
const leader = await ev('return window.__v.leader()');
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Step")');
await sleep(200);
const marks = await ev('return [...document.querySelectorAll(".marker-list li button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim())');
console.log('markers: ' + JSON.stringify(marks));
console.log('attack marker present: ' + marks.some((m) => m.startsWith('A')));

// Human actions of every kind should each produce an attack marker on the next tick.
await ev('window.__v.click("Send command to leader")');
await sleep(120);
await ev('window.__v.click("Step")');
await sleep(200);
await ev('window.__v.setSlider(50)');
await sleep(120);
await ev('window.__v.click("Step")');
await sleep(200);
await ev('window.__v.click("Partition")');
await sleep(120);
await ev('window.__v.click("Step")');
await sleep(200);
const later = await ev('return [...document.querySelectorAll(".marker-list li button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim())');
console.log('all markers: ' + JSON.stringify(later));
console.log('attack markers: ' + later.filter((m) => m.startsWith('A')).length);

// Replay must reproduce the same markers.
await ev('window.__v.click("Finish run")');
await sleep(150);
await ev('window.__v.click("Replay last run")');
await sleep(250);
await ev('window.__v.click("Play")');
await until('window.__v.tick() >= 20', 20000);
await sleep(300);
const replayMarks = await ev('return [...document.querySelectorAll(".marker-list li button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim())');
console.log('replay markers: ' + JSON.stringify(replayMarks));
console.log('replay has attack markers: ' + replayMarks.some((m) => m.startsWith('A')));

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
