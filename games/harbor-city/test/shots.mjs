// Screenshot journeys. Each scenario sets the game up, waits, and saves a
// 1280x720 PNG into docs/img.
//
//   node test/shots.mjs            all scenarios
//   node test/shots.mjs night map  just those

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '..');
const outDir = resolve(project, 'docs/img');
const PORT = Number(process.env.PORT || 4180);
const URL = `http://127.0.0.1:${PORT}/`;

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(process.env.HOME || '', '.cache/ms-playwright');
  try {
    const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const d of dirs) {
      for (const sub of ['chrome-linux64', 'chrome-linux']) {
        const bin = join(cache, d, sub, 'chrome');
        if (existsSync(bin)) return bin;
      }
    }
  } catch { /* no cache */ }
  return undefined;
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start at ${url}`);
}

// Each scenario runs inside the page and returns a small description.
const scenarios = {
  onfoot: () => {
    const g = window.__game;
    g.hour = 10.5;
    const d = g.city.pois.depot;
    g.player.spawn(d.x + 3, d.z + 2, 0);
    g.camera.yaw = Math.PI * 0.8;
    g.camera.pitch = -0.12;
    return { mode: 'on foot' };
  },
  night: () => {
    const g = window.__game;
    g.hour = 22.5;
    const car = g.cars.find((c) => c.parked && !c.destroyed);
    g.player.spawn(car.body.position.x + 2.2, car.body.position.z, 0);
    g.advance(0.2);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    g.advance(0.15);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
    car.setLights(true);
    g.camera.yaw = car.heading();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    g.advance(2.2);
    return { speed: g.player.inCar ? g.player.inCar.speed : 0, lights: car.lightsOn, hour: g.hour };
  },
  chase: () => {
    const g = window.__game;
    g.hour = 15.2;
    const car = g.player.inCar || g.cars.find((c) => c.parked && !c.destroyed);
    if (!g.player.inCar) {
      g.player.spawn(car.body.position.x + 2.2, car.body.position.z, 0);
      g.advance(0.2);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
      g.advance(0.15);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
    }
    g.wanted.setStars(3);
    // Let the units arrive, then put one right behind the player for the shot.
    g.advance(7);
    const u = g.police.cars[0];
    if (u) {
      const c = g.player.inCar;
      const f = c.forward();
      const p = c.body.position;
      u.car.body.position.set(p.x - f.x * 9 + f.z * 2.5, p.y, p.z - f.z * 9 - f.x * 2.5);
      u.car.body.quaternion.setFromEuler(0, c.heading() + 0.25, 0);
      u.car.body.velocity.set(f.x * c.speed, 0, f.z * c.speed);
      g.camera.yaw = c.heading() + Math.PI * 0.86;
      g.camera.carTimer = 5;
    }
    g.advance(0.5);
    return { stars: g.wanted.stars, units: g.police.cars.length };
  },
  minimap: () => {
    const g = window.__game;
    g.hour = 13;
    g.mission.begin();
    g.camera.yaw = g.player.inCar ? g.player.inCar.heading() : Math.PI * 0.3;
    return { mission: g.mission.state };
  },
};

const want = process.argv.slice(2);
const names = want.length ? want : Object.keys(scenarios);

const viteBin = resolve(project, 'node_modules/vite/bin/vite.js');
const server = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: project, stdio: 'ignore',
});

let browser;
try {
  mkdirSync(outDir, { recursive: true });
  await waitForServer(URL);
  browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  for (const name of names) {
    if (!scenarios[name]) { console.log(`unknown scenario ${name}`); continue; }
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 30000 });
    await page.click('#btn-start');
    await page.waitForFunction(() => window.__game.state === 'playing', null, { timeout: 10000 });
    await page.waitForTimeout(500);
    const info = await page.evaluate(scenarios[name]);
    await page.waitForTimeout(1200);
    const file = join(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(`${name}: ${JSON.stringify(info)} -> docs/img/${name}.png`);
  }
  if (errors.length) { for (const e of errors) console.log(`ERROR ${e}`); process.exitCode = 1; }
  else console.log('no page or console errors');
} catch (err) {
  console.error('screenshots could not run:', err.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill('SIGKILL');
  process.exit(process.exitCode || 0);
}
