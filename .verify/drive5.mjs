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

console.log('=== is a planted bug reachable from the UI? ===');
console.log('any bug toggle in the DOM: ' + (await ev(`
  const hit = [...document.querySelectorAll('button, select, input, label')].filter((e) => /bug|skipLog|commitOldTerm/i.test(e.innerText || e.value || ''));
  return hit.length;
`)));
console.log('incident card in DOM at start: ' + (await ev('return document.querySelectorAll(".incident").length')));

console.log('=== attack markers on the timeline ===');
await ev('window.__v.setSelect(16)');
await ev('window.__v.click("Play")');
await until('window.__v.leader() !== null');
await ev('window.__v.click("Pause")');
// Defender off so the human action survives the tick it lands on.
await ev('window.__v.click("Defender policy: on")');
await sleep(150);
const leader = await ev('return window.__v.leader()');
await ev(`window.__v.click("Kill N${leader}")`);
await sleep(150);
await ev('window.__v.click("Step")');
await sleep(250);
console.log('markers after a kill + step: ' + (await ev('return [...document.querySelectorAll(".marker-list .mark")].map((m) => m.className).join(", ")')));
console.log('marker labels: ' + (await ev('return [...document.querySelectorAll(".marker-list li button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim()).join(" || ")')));
console.log('legend kinds: ' + (await ev('return [...document.querySelectorAll(".timeline .legend li")].map((b) => b.innerText.trim()).join(", ")')));
console.log('violation markers anywhere: ' + (await ev('return document.querySelectorAll(".mark.violation").length')));
console.log('violations in scoreboard: ' + (await ev('return window.__v.text(".score-grid")')));

console.log('=== feed entries with tick + actor + tool + effect ===');
console.log(await ev('return [...document.querySelectorAll(".feed-item")].map((p) => p.innerText.replace(/\\s+/g, " ").trim()).join(" || ")'));

console.log('=== scrub to a tick before an attack: is the feed entry dimmed? ===');
await ev('document.querySelectorAll(".timeline-strip .tick")[0].click()');
await sleep(250);
console.log('future feed items: ' + (await ev('return document.querySelectorAll(".feed-item.future").length')));
console.log('back to live: ' + (await ev('return window.__v.click("Back to live")')));

console.log('page errors: ' + (v.pageErrors.length ? JSON.stringify(v.pageErrors) : 'none'));
await v.close();
console.log('DONE');
