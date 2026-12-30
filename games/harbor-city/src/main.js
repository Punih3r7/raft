// Harbor City Demo: entry point and the Game object that owns every system.

import * as THREE from 'three';
import { PLAYER, PHYSICS, QUALITY, TIME, CARS, MISSION, GRID } from './config.js';
import { generateCity, nearestNode, onLand } from './world/city.js';
import { WorldRender } from './world/render.js';
import { Signals } from './world/signals.js';
import { Loop } from './core/loop.js';
import { Input } from './core/input.js';
import { Physics } from './core/physics.js';
import { ChaseCamera } from './core/camera.js';
import { disposeTextures } from './core/assets.js';
import { Player } from './entities/player.js';
import { Car, disposeCarAssets } from './entities/car.js';
import { disposeHumanoidGeometry } from './entities/humanoid.js';
import { Effects } from './systems/effects.js';
import { AudioSystem } from './systems/audio.js';
import { Weapons, traceShot } from './systems/weapons.js';
import { Traffic } from './systems/traffic.js';
import { Pedestrians } from './systems/pedestrians.js';
import { Wanted } from './systems/wanted.js';
import { Police } from './systems/police.js';
import { Mission } from './systems/mission.js';
import { Hud } from './systems/hud.js';
import { Menu } from './ui/menu.js';
import { clamp } from './core/math.js';

const $ = (id) => document.getElementById(id);

export class Game {
  constructor() {
    this.state = 'loading';       // loading | title | playing | paused | wasted | passed
    this.qualityName = 'medium';
    this.quality = QUALITY[this.qualityName];
    this.hour = TIME.startHour;
    this.cars = [];
    this.promptText = '';
    this.showCrosshair = false;
    this.respawnTimer = 0;
    this.wastedShown = false;

    this.city = generateCity();
    this.physics = new Physics();
    this.physics.buildCityColliders(this.city);
    this.world = new WorldRender($('view'), this.city, this.quality);
    this.signals = new Signals(this.city, this.world.scene);
    this.input = new Input($('view'));
    this.camera = new ChaseCamera(this.world.camera, this.physics);
    this.effects = new Effects(this.world.scene, this.quality);
    this.audio = new AudioSystem();

    this.player = new Player(this);
    this.weapons = new Weapons(this);
    this.wanted = new Wanted(this);
    this.traffic = new Traffic(this);
    this.peds = new Pedestrians(this);
    this.police = new Police(this);
    this.mission = new Mission(this);
    this.hud = new Hud(this);
    this.menu = new Menu(this);

    this.placePlayer();
    this.spawnParkedCars();
    this.traffic.populate(this.quality.traffic);
    this.peds.populate(this.quality.peds);

    this.loop = new Loop({ update: (dt) => this.update(dt), render: (dt, alpha) => this.render(dt, alpha) });
    this.state = 'title';
    $('loading').classList.add('hidden');
    this.loop.start();
  }

  // The player starts on the pavement in front of the depot.
  placePlayer() {
    const d = this.city.pois.depot;
    this.player.spawn(d.x, d.z, 0);
    this.camera.yaw = Math.PI * 0.75;
    this.camera.pitch = -0.15;
  }

  // Four cars parked at the kerb of the road north of the depot block.
  spawnParkedCars() {
    const block = this.city.blocks.find((b) => b.kind === 'depot');
    const z = block.cz - GRID.block / 2 - 2.4;   // inside the carriageway, by the kerb
    const spots = [
      { type: 'sedan', dx: -18, heading: -Math.PI / 2 },
      { type: 'sports', dx: -6, heading: -Math.PI / 2 },
      { type: 'van', dx: 7, heading: Math.PI / 2 },
      { type: 'taxi', dx: 19, heading: Math.PI / 2 },
    ];
    for (const s of spots) {
      const car = new Car(this, s.type, CARS[s.type].colors[0], block.cx + s.dx, z, s.heading);
      car.parked = true;
      this.cars.push(car);
    }
  }

  // Where the camera and the spawning systems should look.
  focusPoint() {
    return this.player.inCar ? this.player.inCar.body.position : this.player.position;
  }

  setPrompt(text) { this.promptText = text; }
  toast(text, seconds) { this.hud.toast(text, seconds); }

  // Unit vector the crosshair is looking along.
  cameraAimDir() {
    const v = new THREE.Vector3();
    this.world.camera.getWorldDirection(v);
    return v;
  }

  muzzlePoint() {
    const p = this.player;
    const cam = this.world.camera;
    const dir = this.cameraAimDir();
    if (p.inCar) {
      const b = p.inCar.body.position;
      const f = p.inCar.forward();
      return { x: b.x + f.x * 0.4, y: b.y + 0.6, z: b.z + f.z * 0.4 };
    }
    return { x: cam.position.x + dir.x * 0.4, y: p.position.y + 1.1, z: cam.position.z + dir.z * 0.4 };
  }

  traceShot(origin, dir, range, ignore) { return traceShot(this, origin, dir, range, ignore); }

  // --- events from the systems ----------------------------------------------

  onPlayerDamaged(amount) {
    this.audio.hurt();
    this.camera.shake = Math.max(this.camera.shake, 0.12);
    void amount;
  }

  onPlayerDied() {
    this.state = 'wasted';
    this.respawnTimer = 4.5;
    this.audio.wasted();
    if (this.player.inCar) this.player.exitCar();
    this.player.model.root.visible = true;
    $('wasted').classList.add('show');
    $('wasted-sub').textContent = `Patched up at the hospital. ${Math.round(PLAYER.respawnCost * 100)}% of your cash goes to the bill.`;
  }

  onBusted() {
    this.wanted.clear();
    this.police.clear();
    this.toast('Busted. The officers let you off with a warning.', 4);
  }

  onWantedChanged(stars, before) {
    if (stars > before) this.toast(`${'★'.repeat(stars)}  The police are looking for you`, 2.5);
    else if (stars === 0) this.toast('You lost them', 2.5);
  }

  onShotFired(p) {
    this.traffic.panicNear(p.x, p.z, 70);
    this.peds.scare(p.x, p.z, 45);
  }

  onPedHit(ped, car) {
    if (car === this.player.inCar || car.driver === 'police') this.wanted.crime('hitPed');
    this.audio.crash(0.6);
  }

  onPedKilled(ped, source) {
    if (source === 'player' || source === 'car') this.wanted.crime('killPed');
  }

  onCopKilled(officer, source) {
    if (source === 'player') this.wanted.crime('killCop');
    void officer;
  }

  onCarCrash(car, other, speed) {
    const mine = car === this.player.inCar;
    this.audio.crash(speed);
    if (mine || other === this.player.inCar) this.camera.shake = Math.max(this.camera.shake, Math.min(0.5, speed * 0.03));
    if (other && other.__car && (mine || other.__car === this.player.inCar)) {
      const theirs = mine ? other.__car : car;
      if (theirs.type === 'police') this.wanted.crime('ramPolice');
    }
  }

  onCarDamaged() { /* reserved for per-car hit feedback */ }

  onCarExploded(car) {
    this.effects.explosion(car.body.position.x, car.body.position.y, car.body.position.z);
    this.audio.explosion();
    this.camera.shake = Math.max(this.camera.shake, 0.8);
    const p = car.body.position;
    if (this.player.inCar === car) {
      this.player.exitCar();
      this.player.damage(80, 'explosion');
    }
    if (car.type === 'police' || car.driver === 'police') this.wanted.crime('destroyCar');
    // Blast damage to anything nearby.
    for (const other of this.cars) {
      if (other === car) continue;
      const o = other.body.position;
      const d = Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z);
      if (d < 9) other.damage((1 - d / 9) * 180, 'explosion');
    }
    for (const ped of this.peds.list) {
      if (!ped.alive) continue;
      const d = Math.hypot(ped.x - p.x, ped.z - p.z);
      if (d < 7) ped.damage((1 - d / 7) * 200, 'explosion');
    }
    for (const o of this.police.officers) {
      if (!o.alive) continue;
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      if (d < 7) o.damage((1 - d / 7) * 200, 'explosion');
    }
    const pl = this.player;
    if (!pl.inCar && !pl.dead) {
      const d = Math.hypot(pl.position.x - p.x, pl.position.z - p.z);
      if (d < 7) pl.damage((1 - d / 7) * 120, 'explosion');
    }
    this.peds.scare(p.x, p.z, 60);
  }

  copFire(officer, target, distance) {
    const from = { x: officer.x, y: officer.y + 1.35, z: officer.z };
    const aim = { x: target.x - officer.x, y: (target.y + 0.6) - from.y, z: target.z - officer.z };
    const len = Math.hypot(aim.x, aim.y, aim.z) || 1;
    const spread = 0.06;
    const dir = {
      x: aim.x / len + (Math.random() - 0.5) * spread,
      y: aim.y / len + (Math.random() - 0.5) * spread,
      z: aim.z / len + (Math.random() - 0.5) * spread,
    };
    const hit = traceShot(this, from, dir, COP_RANGE);
    this.effects.muzzle(from.x, from.y, from.z, dir.x, dir.y, dir.z);
    this.audio.distantShot(distance);
    if (!hit) return;
    if (hit.kind === 'player') {
      if (Math.random() < 0.55) this.player.damage(7, 'cop');
    } else if (hit.kind === 'car') {
      hit.target.damage(9, 'cop');
      this.effects.sparks(hit.point.x, hit.point.y, hit.point.z, 3);
    } else if (hit.kind === 'ped') {
      hit.target.damage(30, 'cop');
    }
  }

  showPassed(text) {
    this.state = 'passed';
    $('passed-sub').textContent = text;
    $('passed').classList.add('show');
    this.input.releaseLock();
  }

  respawn() {
    const h = this.city.pois.hospital;
    const p = this.player;
    p.cash = Math.max(0, p.cash - Math.round(p.cash * PLAYER.respawnCost));
    p.revive();
    p.spawn(h.x, h.z, 0);
    this.camera.yaw = Math.PI;
    this.wanted.clear();
    this.police.clear();
    this.state = 'playing';
    $('wasted').classList.remove('show');
  }

  setQuality(name) {
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.world.applyQuality(this.quality);
    this.traffic.setMax(this.quality.traffic);
    this.peds.setMax(this.quality.peds);
  }

  // Run the simulation forward without rendering. Used by the headless tests,
  // where software WebGL renders far too slowly to wait on wall-clock time.
  advance(seconds) {
    const n = Math.max(1, Math.round(seconds * PHYSICS.hz));
    for (let i = 0; i < n; i++) this.update(1 / PHYSICS.hz);
  }

  // --- frame ------------------------------------------------------------------

  update(dt) {
    const input = this.input;
    if (this.state === 'wasted') {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.respawn();
    }
    if (this.state !== 'playing' && this.state !== 'wasted') { input.endStep(); return; }

    this.hour = (this.hour + (dt * 24) / TIME.dayLength) % 24;

    const m = input.takeMouse();
    this.camera.addLook(m.dx, m.dy);

    this.updatePlayerControl(dt);
    this.signals.update(dt);
    this.traffic.update(dt);
    this.police.update(dt);
    this.peds.update(dt);
    this.peds.checkCarHits();
    this.wanted.update(dt);
    this.mission.update(dt);

    for (const car of this.cars) car.update(dt);
    this.physics.step(dt);

    for (const car of this.cars) {
      car.body.__car = car;
      car.syncMesh();
    }
    this.player.syncModel();

    // Remove wrecks that have been lying around for a while.
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.destroyed && c.wreckTimer > 60 && c !== this.player.inCar) { c.dispose(); this.cars.splice(i, 1); }
    }

    this.effects.update(dt);
    this.updateAudio(dt);
    input.endStep();
  }

  updatePlayerControl(dt) {
    const input = this.input;
    const p = this.player;
    if (p.dead) { p.update(dt, input, this.camera); return; }

    // Enter / exit a car.
    const near = this.nearestCar(p.position, PLAYER.enterRange);
    if (!p.inCar) {
      this.setPrompt(near && near.alive !== false ? `Press F to enter the ${near.cfg.name}` : '');
      if (near && input.wasPressed('KeyF')) this.enterCar(near);
    } else if (input.wasPressed('KeyF')) {
      const car = p.inCar;
      if (car.speed < 6) { p.exitCar(); this.audio.door(); }
      else this.toast('Slow down to get out', 1.5);
    }

    p.update(dt, input, this.camera);

    if (p.inCar) {
      const car = p.inCar;
      const c = car.controls;
      c.throttle = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
      c.steer = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
      c.handbrake = input.isDown('Space');
      if (input.wasPressed('KeyL')) car.setLights(!car.lightsOn);
      if (input.wasPressed('KeyH')) this.audio.horn();
      if (input.wasPressed('Space') && car.speed > 14) this.audio.crash(0.2);
      // Drive-by shooting is not in the first demo: keep the weapon holstered.
      this.showCrosshair = false;
      this.weapons.update(dt, input, false);
      this.promptText = '';
    } else {
      const aiming = input.mouse.right;
      this.showCrosshair = aiming || input.mouse.left;
      this.weapons.update(dt, input, true);
      if (input.wasPressed('KeyL')) void 0;
    }
  }

  nearestCar(pos, range) {
    let best = null, bd = range;
    for (const car of this.cars) {
      if (car.destroyed) continue;
      const p = car.body.position;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d < bd) { bd = d; best = car; }
    }
    return best;
  }

  enterCar(car) {
    const p = this.player;
    // Taking an occupied car or a police car is theft; an empty parked car is not.
    const stolen = car.driver === 'ai' || car.driver === 'police';
    if (car.driver === 'ai' && car.ai) this.traffic.remove(car.ai, false);
    if (car.driver === 'police') car.sirenOn = false;
    car.driver = 'player';
    car.parked = false;
    car.controls.handbrake = false;
    car.controls.throttle = 0;
    car.setLights(this.world.night > 0.4);
    p.enterCar(car);
    this.audio.door();
    this.camera.yaw = car.heading();
    if (stolen) this.wanted.crime('stealCar');
  }

  updateAudio(dt) {
    const car = this.player.inCar;
    if (car) {
      const rpm = clamp(Math.abs(car.forwardSpeed) / car.cfg.topSpeed, 0, 1);
      this.audio.updateEngine(true, rpm, Math.abs(car.controls.throttle));
      this.audio.updateSkid(car.skid);
    } else {
      this.audio.updateEngine(false, 0, 0);
      this.audio.updateSkid(0);
    }
    let nearest = null;
    for (const u of this.police.cars) {
      if (!u.car.sirenOn) continue;
      const d = Math.hypot(u.car.body.position.x - this.focusPoint().x, u.car.body.position.z - this.focusPoint().z);
      if (nearest === null || d < nearest) nearest = d;
    }
    this.audio.updateSiren(nearest);
    void dt;
  }

  render(dt, alpha) {
    void alpha;
    const p = this.player;
    const car = p.inCar;
    const focus = car ? car.body.position : p.position;
    const fps = this.loop ? this.loop.fps : 0;

    this.camera.update(dt, focus, car ? 'car' : 'foot', {
      aiming: this.input.mouse.right,
      carHeading: car ? car.heading() : undefined,
      speed: car ? car.speed : 0,
      crouch: false,
      fovBoost: car ? clamp(car.speed * 0.18, 0, 10) : 0,
    });
    this.world.litCar = car;
    this.world.update(dt, this.hour, focus);
    this.hud.update(dt, fps);
    this.world.render();
    this.menu.frame();
  }

  dispose() {
    this.loop.stop();
    this.menu.dispose();
    for (const c of this.cars) c.dispose();
    this.cars.length = 0;
    this.peds.dispose();
    for (const o of this.police.officers) o.dispose();
    this.player.dispose();
    this.effects.dispose();
    this.signals.dispose();
    this.world.dispose();
    this.audio.dispose();
    disposeTextures();
    disposeCarAssets();
    disposeHumanoidGeometry();
  }
}

const COP_RANGE = 60;

window.addEventListener('DOMContentLoaded', () => {
  let game;
  try {
    game = new Game();
  } catch (err) {
    console.error(err);
    const l = $('loading');
    l.classList.remove('hidden');
    const webgl = /webgl/i.test(err.message);
    l.innerHTML = webgl
      ? 'Harbor City needs WebGL, and this browser could not create a WebGL context.<br>Turn on hardware acceleration in the browser settings, or try another browser, then reload.'
      : `Could not start: ${String(err.message).replace(/</g, '&lt;')}`;
    return;
  }
  // Exposed for the headless tests and for poking at the game from the console.
  window.__game = game;
  void PHYSICS; void MISSION; void nearestNode; void onLand;
});
