// Headless smoke test: builds are served by `vite preview`, the game boots in
// Chromium with software WebGL, and the checks below must all pass.
//
//   npm test          (build + this file)
//   node test/smoke.mjs
//
// Checks: the canvas renders something, the player can walk, a car can be
// entered, driven and left, a shot can be fired, and there are no page or
// console errors.

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '..');
const PORT = Number(process.env.PORT || 4179);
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

// Runs inside the page. Returns { name, ok, info } records.
function runChecks() {
  const out = [];
  const g = window.__game;
  const check = async (name, fn) => {
    try { out.push({ name, ok: true, info: String((await fn()) ?? '') }); }
    catch (err) { out.push({ name, ok: false, info: err.message }); }
  };
  const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
  // Software WebGL in headless Chromium renders at a few frames per second, so
  // the tests advance the fixed-step simulation directly instead of waiting.
  const wait = (ms) => { g.advance(ms / 1000); return Promise.resolve(); };

  return (async () => {
    // --- canvas renders ---
    check('canvas has a WebGL context and a size', () => {
      const c = document.getElementById('view');
      assert(c && c.width > 0 && c.height > 0, 'canvas is missing or has no size');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      assert(!!gl, 'no WebGL context');
      return `${c.width}x${c.height}`;
    });

    check('scene has buildings, roads and a camera', () => {
      assert(g.city.buildings.length > 100, 'too few buildings');
      assert(g.city.graph.edges.length > 100, 'road graph is too small');
      assert(g.world.scene.children.length > 10, 'scene is empty');
      return `${g.city.buildings.length} buildings, ${g.city.graph.edges.length} road edges`;
    });

    check('a frame was rendered with non-uniform pixels', () => {
      g.world.render();
      const c = document.getElementById('view');
      const probe = document.createElement('canvas');
      probe.width = 64; probe.height = 36;
      const ctx = probe.getContext('2d');
      ctx.drawImage(c, 0, 0, 64, 36);
      const d = ctx.getImageData(0, 0, 64, 36).data;
      const seen = new Set();
      for (let i = 0; i < d.length; i += 4) seen.add(`${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`);
      assert(seen.size > 6, `picture looks blank (${seen.size} colours)`);
      return `${seen.size} colour buckets`;
    });

    // --- player can move ---
    await check('player walks forward with W', async () => {
      const start = { x: g.player.position.x, z: g.player.position.z };
      g.camera.yaw = Math.PI; // facing -z
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      await wait(900);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      const moved = Math.hypot(g.player.position.x - start.x, g.player.position.z - start.z);
      assert(moved > 1, `moved only ${moved.toFixed(2)} m`);
      return `${moved.toFixed(2)} m`;
    });

    await check('player sprints faster than walking', async () => {
      // Start on the depot pavement and run along it (east).
      const d = g.city.pois.depot;
      g.player.spawn(d.x, d.z, 0);
      g.camera.yaw = -Math.PI / 2;
      const a = { x: g.player.position.x, z: g.player.position.z };
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      await wait(700);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
      const moved = Math.hypot(g.player.position.x - a.x, g.player.position.z - a.z);
      assert(moved > 3, `sprinted only ${moved.toFixed(2)} m`);
      return `${moved.toFixed(2)} m`;
    });

    await check('player collides with buildings', async () => {
      const b = g.city.buildings.find((x) => x.block && x.h > 20 && Math.abs(x.x) < 200 && Math.abs(x.z) < 200);
      // Drop the player inside the footprint and push towards the centre.
      g.player.spawn(b.x - b.w / 2 - 1.2, b.z, 0);
      g.camera.yaw = -Math.PI / 2; // facing +x, into the wall
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      await wait(900);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      const inside = Math.abs(g.player.position.x - b.x) < b.w / 2 && Math.abs(g.player.position.z - b.z) < b.d / 2;
      assert(!inside, 'player ended up inside a building');
      return `stopped at x=${g.player.position.x.toFixed(1)} (wall at ${(b.x - b.w / 2).toFixed(1)})`;
    });

    // --- entering a car ---
    await check('F enters the nearest car', async () => {
      const car = g.cars.find((c) => c.parked && !c.destroyed);
      assert(car, 'no parked car');
      g.player.spawn(car.body.position.x + 2.2, car.body.position.z, 0);
      await wait(120);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
      await wait(120);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
      assert(g.player.inCar === car, 'player did not enter the car');
      return car.cfg.name;
    });

    await check('car settles on four wheels', async () => {
      await wait(1200);
      const car = g.player.inCar;
      assert(car, 'not in a car');
      assert(car.vehicle.numWheelsOnGround === 4, `only ${car.vehicle.numWheelsOnGround} wheels on the ground`);
      return `y=${car.body.position.y.toFixed(2)}`;
    });

    await check('car drives forward with W', async () => {
      const car = g.player.inCar;
      const z0 = car.body.position.z;
      g.camera.yaw = car.heading();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      await wait(1600);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      const f = car.forward();
      const moved = (car.body.position.z - z0) * f.z + (car.body.position.x - car.body.position.x) * f.x;
      assert(car.speed > 2 || Math.abs(moved) > 1, `speed ${car.speed.toFixed(2)}`);
      return `speed ${car.speed.toFixed(1)} m/s`;
    });

    await check('steering changes the heading', async () => {
      const car = g.player.inCar;
      const h0 = car.heading();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
      await wait(700);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA' }));
      const d = Math.abs(car.heading() - h0);
      assert(d > 0.05, `heading changed by ${d.toFixed(3)}`);
      return `${d.toFixed(2)} rad`;
    });

    await check('handbrake slows the car', async () => {
      const car = g.player.inCar;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      await wait(1400);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      assert(car.speed < 3, `still going ${car.speed.toFixed(1)} m/s`);
      return `${car.speed.toFixed(1)} m/s`;
    });

    await check('F leaves the car', async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
      await wait(150);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
      assert(!g.player.inCar, 'still in the car');
      assert(g.player.model.root.visible, 'player model is hidden');
      return 'on foot';
    });

    // --- combat ---
    await check('weapon fires and spends ammo', async () => {
      const before = g.weapons.state.mag;
      g.input.mouse.left = true;
      g.input.mouse.leftPressed = true;
      await wait(200);
      g.input.mouse.left = false;
      assert(g.weapons.state.mag < before, 'no round was spent');
      return `${before} -> ${g.weapons.state.mag}`;
    });

    await check('shooting raises the wanted level', async () => {
      g.wanted.clear();
      g.wanted.crime('shoot');
      g.wanted.crime('shoot');
      assert(g.wanted.stars >= 1, `stars ${g.wanted.stars}`);
      return `${g.wanted.stars} stars`;
    });

    await check('police respond', async () => {
      g.wanted.setStars(2);
      // The first unit is sent after the spawn timer, and placement can fail
      // several times before a free road spot is found.
      for (let i = 0; i < 20 && g.police.cars.length === 0; i++) await wait(500);
      assert(g.police.cars.length > 0, 'no police car was sent');
      return `${g.police.cars.length} unit(s)`;
    });

    await check('wanted level clears', async () => {
      g.wanted.clear();
      await wait(300);
      assert(g.wanted.stars === 0, 'stars did not clear');
      return '0 stars';
    });

    // --- mission ---
    await check('mission starts, pays out and resets', async () => {
      const cash = g.player.cash;
      g.mission.begin();
      assert(g.mission.state === 'pickup', 'mission did not start');
      g.player.spawn(g.mission.pickup.x, g.mission.pickup.z, 0);
      await wait(250);
      assert(g.mission.state === 'deliver', 'pickup was not registered');
      g.player.spawn(g.mission.drop.x, g.mission.drop.z, 0);
      await wait(250);
      assert(g.player.cash === cash + 1200, `cash went ${cash} -> ${g.player.cash}`);
      assert(g.mission.state === 'idle', 'mission did not reset');
      assert(g.state === 'passed', `state ${g.state}`);
      document.getElementById('btn-passed').click();
      assert(g.state === 'playing', 'Mission passed screen did not close');
      return `+${g.player.cash - cash}`;
    });

    // --- death and respawn ---
    await check('death shows Wasted and respawns at the hospital', async () => {
      g.player.damage(999, 'test');
      await wait(200);
      assert(g.state === 'wasted', `state ${g.state}`);
      assert(document.getElementById('wasted').classList.contains('show'), 'Wasted screen is hidden');
      await wait(5000);
      assert(g.state === 'playing', `state ${g.state}`);
      const h = g.city.pois.hospital;
      assert(Math.hypot(g.player.position.x - h.x, g.player.position.z - h.z) < 3, 'not at the hospital');
      assert(g.player.health === 100, 'health not restored');
      return 'respawned';
    });

    // --- pause ---
    await check('pause stops the simulation', async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
      await wait(150);
      assert(g.state === 'paused', `state ${g.state}`);
      const h = g.hour;
      await new Promise((r) => setTimeout(r, 400));
      assert(g.hour === h, 'clock advanced while paused');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
      await wait(150);
      assert(g.state === 'playing', `state ${g.state}`);
      return 'paused and resumed';
    });

    // --- quality ---
    await check('quality setting applies', async () => {
      g.setQuality('low');
      await wait(200);
      assert(g.quality.traffic === 6, 'traffic cap did not change');
      g.setQuality('medium');
      return 'low -> medium';
    });

    return out;
  })();
}

const viteBin = resolve(project, 'node_modules/vite/bin/vite.js');
const server = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: project, stdio: 'ignore',
});
server.unref();

let browser;
try {
  await waitForServer(URL);
  browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 30000 });
  await page.click('#btn-start');
  await page.waitForFunction(() => window.__game.state === 'playing', null, { timeout: 10000 });
  await page.waitForTimeout(600);

  const results = await page.evaluate(runChecks);
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
  }

  // The build must also run when dist/index.html is opened straight from disk.
  // The first page is closed first: two software-GL games at once starve each other.
  await page.close();
  const disk = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  disk.setDefaultTimeout(45000);
  disk.on('pageerror', (e) => errors.push(`file:// pageerror: ${e.message}`));
  disk.on('console', (m) => { if (m.type() === 'error') errors.push(`file:// console: ${m.text()}`); });
  try {
    await disk.goto(`file://${resolve(project, 'dist/index.html')}`, { waitUntil: 'domcontentloaded' });
    await disk.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 30000 });
    await disk.click('#btn-start');
    await disk.waitForFunction(() => window.__game.state === 'playing', null, { timeout: 10000 });
    await disk.waitForTimeout(800);
    const info = await disk.evaluate(() => ({ cars: window.__game.cars.length, peds: window.__game.peds.list.length }));
    console.log(`PASS  dist/index.html runs from file://  (${info.cars} cars, ${info.peds} pedestrians)`);
  } catch (err) {
    failed++;
    console.log(`FAIL  dist/index.html runs from file://  (${err.message.split('\n')[0]})`);
  }
  await disk.close();
  if (errors.length) {
    failed += errors.length;
    for (const e of errors) console.log(`FAIL  ${e}`);
  } else {
    console.log('PASS  no page or console errors');
  }
  console.log(`\n${results.length + 2 - failed}/${results.length + 2} checks passed`);
  process.exitCode = failed ? 1 : 0;
} catch (err) {
  console.error('smoke test could not run:', err.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill('SIGKILL');
  process.exit(process.exitCode || 0);
}
