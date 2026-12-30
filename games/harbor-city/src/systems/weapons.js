// Weapons: pistol and SMG. Bullets are hitscan rays tested against the
// characters, the cars and the static world; nothing is simulated as a body.

import * as CANNON from 'cannon-es';
import { WEAPONS, WEAPON_ORDER } from '../config.js';
import { raySphere, rayBox } from '../core/math.js';
import { GROUP } from '../core/physics.js';

export class Weapons {
  constructor(game) {
    this.game = game;
    this.ammo = {};
    for (const k of WEAPON_ORDER) this.ammo[k] = { mag: WEAPONS[k].mag, reserve: WEAPONS[k].reserve };
    this.current = 'pistol';
    this.cooldown = 0;
    this.reloading = 0;
    this.drawn = true;
    this.recoil = 0;
  }

  get cfg() { return WEAPONS[this.current]; }
  get state() { return this.ammo[this.current]; }

  select(key) {
    if (key === this.current) return;
    this.current = key;
    this.reloading = 0;
    this.game.audio?.empty();
  }

  reload() {
    const s = this.state;
    if (this.reloading > 0 || s.mag >= this.cfg.mag || s.reserve <= 0) return false;
    this.reloading = this.cfg.reload;
    this.game.audio?.reload();
    return true;
  }

  update(dt, input, canFire) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.recoil = Math.max(0, this.recoil - dt * 4);
    if (input.wasPressed('Digit1')) this.select('pistol');
    if (input.wasPressed('Digit2')) this.select('smg');
    if (input.wasPressed('KeyR')) this.reload();

    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const s = this.state;
        const need = this.cfg.mag - s.mag;
        const take = Math.min(need, s.reserve);
        s.mag += take;
        s.reserve -= take;
      }
      return;
    }
    if (!canFire) return;
    const cfg = this.cfg;
    const trigger = cfg.automatic ? input.mouse.left : input.mouse.leftPressed;
    if (!trigger || this.cooldown > 0) return;
    if (this.state.mag <= 0) {
      if (!this.reload()) { this.game.audio?.empty(); this.cooldown = 0.3; }
      return;
    }
    this.fire();
  }

  fire() {
    const cfg = this.cfg;
    const game = this.game;
    this.state.mag--;
    this.cooldown = cfg.interval;
    this.recoil = 1;

    // Aim from the camera through the crosshair, then trace from the muzzle.
    const cam = game.world.camera;
    const origin = cam.position;
    const dir = game.cameraAimDir();
    const spread = (game.input.mouse.right ? cfg.aimSpread : cfg.spread) * (game.player.inCar ? 2.2 : 1);
    const d = {
      x: dir.x + (Math.random() - 0.5) * spread * 2,
      y: dir.y + (Math.random() - 0.5) * spread * 2,
      z: dir.z + (Math.random() - 0.5) * spread * 2,
    };
    const len = Math.hypot(d.x, d.y, d.z);
    d.x /= len; d.y /= len; d.z /= len;

    const hit = game.traceShot(origin, d, cfg.range);
    const muzzle = game.muzzlePoint();
    game.effects?.muzzle(muzzle.x, muzzle.y, muzzle.z, d.x, d.y, d.z);
    game.audio?.gunshot(cfg.sound);
    game.camera.shake = Math.max(game.camera.shake, cfg.recoil * 5);

    if (hit) {
      if (hit.kind === 'ped' || hit.kind === 'cop') {
        game.effects?.blood(hit.point.x, hit.point.y, hit.point.z);
        hit.target.damage(cfg.damage, 'player');
      } else if (hit.kind === 'car') {
        game.effects?.sparks(hit.point.x, hit.point.y, hit.point.z, 4);
        hit.target.damage(cfg.damage * 0.55, 'player');
      } else {
        game.effects?.dust(hit.point.x, hit.point.y, hit.point.z, 2);
      }
    }
    game.wanted.crime('shoot');
    game.onShotFired?.(muzzle);
  }
}

// --- shared hitscan -----------------------------------------------------------

const _from = new CANNON.Vec3();
const _to = new CANNON.Vec3();

// Returns the nearest hit along a ray: { kind, target, point, distance }.
export function traceShot(game, origin, dir, range, ignore) {
  const to = _to.set(origin.x + dir.x * range, origin.y + dir.y * range, origin.z + dir.z * range);
  _from.set(origin.x, origin.y, origin.z);
  let best = null;

  const world = game.physics.raycast(_from, to);
  if (world && world.body !== ignore?.body) {
    best = { kind: world.body.__car ? 'car' : 'world', target: world.body.__car, point: world.point, distance: world.distance };
  }

  // Characters are tested with cheap analytic shapes rather than bodies.
  for (const list of [game.peds?.list, game.police?.officers]) {
    if (!list) continue;
    for (const ch of list) {
      if (!ch.alive || ch === ignore) continue;
      const p = ch.position;
      const t = raySphere(origin, dir, { x: p.x, y: p.y + 0.95, z: p.z }, 0.62, best ? best.distance : range);
      if (t !== null && (!best || t < best.distance)) {
        best = { kind: ch.isCop ? 'cop' : 'ped', target: ch, point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t }, distance: t };
      }
    }
  }

  const pl = game.player;
  if (!pl.dead && pl !== ignore && !ignore?.isPlayer) {
    const p = pl.position;
    const t = raySphere(origin, dir, { x: p.x, y: p.y + 0.7, z: p.z }, 0.6, best ? best.distance : range);
    if (t !== null && (!best || t < best.distance)) {
      best = { kind: 'player', target: pl, point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t }, distance: t };
    }
  }
  return best;
}

export { rayBox, GROUP };
