// Pedestrians walk loops around the pavement of a block, flee when shots are
// fired or a car comes close, and die into a simple ragdoll: a physics body
// carrying the humanoid mesh, limbs flailing, then coming to rest.

import * as CANNON from 'cannon-es';
import { PEDESTRIANS, GRID, CAR, PLAYER } from '../config.js';
import { angleDiff, clamp, rng } from '../core/math.js';
import { GROUP } from '../core/physics.js';
import { onLand } from '../world/city.js';
import { Humanoid, randomOutfit } from '../entities/humanoid.js';

const RING = GRID.block / 2 - GRID.sidewalk / 2;   // pavement centre line

export class Pedestrian {
  constructor(game, rnd, x, z, block) {
    this.game = game;
    this.isCop = false;
    this.alive = true;
    this.health = PEDESTRIANS.health;
    this.model = new Humanoid(randomOutfit(rnd), rnd.range(0.94, 1.06));
    game.world.scene.add(this.model.root);
    this.x = x; this.z = z; this.y = 0.16;
    this.vx = 0; this.vz = 0;
    this.heading = rnd.range(-Math.PI, Math.PI);
    this.block = block;
    this.corner = 0;
    this.dir = rnd() < 0.5 ? 1 : -1;
    this.flee = 0;
    this.fleeAngle = 0;
    this.ragdoll = null;
    this.deadTime = 0;
    this.speed = 0;
    this.seed = rnd() * 100;
    this.model.root.position.set(x, this.y, z);
  }

  get position() { return this.ragdoll ? this.ragdoll.body.position : { x: this.x, y: this.y, z: this.z }; }

  damage(amount, source) {
    if (!this.alive) return;
    this.health -= amount;
    if (this.health <= 0) this.die(source);
    else this.scare(this.x + Math.random() - 0.5, this.z + Math.random() - 0.5);
  }

  scare(fromX, fromZ) {
    this.flee = PEDESTRIANS.fleeTime;
    this.fleeAngle = Math.atan2(this.x - fromX, this.z - fromZ) + (Math.random() - 0.5) * 0.9;
  }

  die(source, impulse) {
    if (!this.alive) return;
    this.alive = false;
    this.deadTime = 0;
    const body = new CANNON.Body({
      mass: 60,
      shape: new CANNON.Box(new CANNON.Vec3(0.25, 0.75, 0.14)),
      collisionFilterGroup: GROUP.PLAYER,
      collisionFilterMask: GROUP.STATIC | GROUP.CAR,
      linearDamping: 0.15,
      angularDamping: 0.25,
    });
    body.position.set(this.x, this.y + 0.8, this.z);
    body.quaternion.setFromEuler(0, this.heading, 0);
    if (impulse) body.velocity.set(impulse.x, impulse.y, impulse.z);
    this.game.physics.world.addBody(body);
    this.ragdoll = { body, spin: (Math.random() - 0.5) * 6, settle: 0 };
    this.model.aim = 0;
    this.model.setGun(false);
    this.game.onPedKilled?.(this, source);
  }

  update(dt) {
    if (!this.alive) { this.updateRagdoll(dt); return; }

    if (this.flee > 0) {
      this.flee -= dt;
      const s = PEDESTRIANS.run;
      this.vx = Math.sin(this.fleeAngle) * s;
      this.vz = Math.cos(this.fleeAngle) * s;
      // Do not run into buildings: slide back to the pavement ring if needed.
      if (!onLand(this.x + this.vx * dt * 4, this.z + this.vz * dt * 4) || this.insideBuilding(this.x + this.vx * dt * 3, this.z + this.vz * dt * 3)) {
        this.fleeAngle += Math.PI * 0.6;
      }
    } else {
      const target = this.ringTarget();
      const dx = target.x - this.x, dz = target.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.2) this.corner = (this.corner + this.dir + 4) % 4;
      else {
        this.vx = (dx / d) * PEDESTRIANS.walk;
        this.vz = (dz / d) * PEDESTRIANS.walk;
      }
    }

    // Keep clear of the player and of cars that are bearing down on us.
    const pl = this.game.player;
    if (!pl.inCar && !pl.dead) {
      const dx = this.x - pl.position.x, dz = this.z - pl.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.1 && d > 1e-3) { this.x += (dx / d) * (1.1 - d); this.z += (dz / d) * (1.1 - d); }
    }
    for (const car of this.game.cars) {
      if (car.speed < 3) continue;
      const p = car.body.position;
      const dx = this.x - p.x, dz = this.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 2.2 + car.speed * 0.35) { this.scare(p.x, p.z); break; }
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.speed = Math.hypot(this.vx, this.vz);
    if (this.speed > 0.1) {
      const want = Math.atan2(this.vx, this.vz);
      this.heading += angleDiff(this.heading, want) * Math.min(1, dt * 8);
    }
    this.model.animate(dt, this.speed, false);
    this.model.root.rotation.set(0, this.heading, 0);
    this.model.root.position.set(this.x, this.y, this.z);
  }

  insideBuilding(x, z) {
    const b = this.block;
    if (!b) return false;
    const lot = GRID.block / 2 - GRID.sidewalk;
    return Math.abs(x - b.cx) < lot && Math.abs(z - b.cz) < lot;
  }

  ringTarget() {
    const b = this.block;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const [sx, sz] = corners[this.corner];
    return { x: b.cx + sx * RING, z: b.cz + sz * RING };
  }

  updateRagdoll(dt) {
    this.deadTime += dt;
    const r = this.ragdoll;
    const p = r.body.position;
    this.x = p.x; this.z = p.z; this.y = p.y - 0.75;
    this.model.root.position.set(p.x, p.y - 0.78, p.z);
    this.model.root.quaternion.copy(r.body.quaternion);
    // Flail until the body has settled, then lie still.
    const moving = r.body.velocity.length() + r.body.angularVelocity.length();
    if (moving > 0.6 && r.settle < 2.5) {
      r.settle += dt;
      const k = Math.min(1, moving * 0.15);
      r.spin += dt * 4;
      this.model.armL.rotation.x = Math.sin(r.spin * 2.1) * 1.4 * k;
      this.model.armR.rotation.x = Math.cos(r.spin * 1.7) * 1.4 * k;
      this.model.legL.rotation.x = Math.sin(r.spin * 1.3 + 1) * 1.1 * k;
      this.model.legR.rotation.x = Math.cos(r.spin * 1.9) * 1.1 * k;
    } else {
      const t = Math.min(1, dt * 6);
      this.model.armL.rotation.x += (1.2 - this.model.armL.rotation.x) * t;
      this.model.armR.rotation.x += (-0.9 - this.model.armR.rotation.x) * t;
      this.model.legL.rotation.x += (0.35 - this.model.legL.rotation.x) * t;
      this.model.legR.rotation.x += (-0.25 - this.model.legR.rotation.x) * t;
    }
  }

  dispose() {
    this.game.world.scene.remove(this.model.root);
    this.model.dispose();
    if (this.ragdoll) this.game.physics.world.removeBody(this.ragdoll.body);
  }
}

export class Pedestrians {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.rnd = rng(game.city.seed + 991);
    this.timer = 0;
    this.max = game.quality.peds;
  }

  setMax(n) { this.max = n; }

  spawnOne(initial = false) {
    const focus = this.game.focusPoint();
    for (let tries = 0; tries < 10; tries++) {
      const block = this.rnd.pick(this.game.city.blocks);
      const [sx, sz] = this.rnd.pick([[-1, -1], [1, -1], [1, 1], [-1, 1]]);
      const x = block.cx + sx * RING, z = block.cz + sz * RING;
      const d = Math.hypot(x - focus.x, z - focus.z);
      if (initial ? d < 12 : d < PEDESTRIANS.spawnMin || d > PEDESTRIANS.spawnMax) continue;
      const ped = new Pedestrian(this.game, this.rnd, x, z, block);
      ped.corner = this.rnd.int(0, 3);
      this.list.push(ped);
      return ped;
    }
    return null;
  }

  populate(n) { for (let i = 0; i < n; i++) this.spawnOne(true); }

  // Everyone within `radius` of a point runs away from it.
  scare(x, z, radius = 45) {
    for (const p of this.list) if (p.alive && Math.hypot(p.x - x, p.z - z) < radius) p.scare(x, z);
  }

  update(dt) {
    const focus = this.game.focusPoint();
    this.timer -= dt;
    const alive = this.list.filter((p) => p.alive).length;
    if (alive < this.max && this.timer <= 0) { this.spawnOne(); this.timer = 0.4; }

    let ragdolls = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.update(dt);
      if (!p.alive) ragdolls++;
      const d = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (d > PEDESTRIANS.despawn || (!p.alive && p.deadTime > 14) || (!p.alive && ragdolls > PEDESTRIANS.maxRagdolls)) {
        p.dispose();
        this.list.splice(i, 1);
      }
    }
  }

  // Run over: cars hitting a pedestrian at speed.
  checkCarHits() {
    for (const car of this.game.cars) {
      if (car.speed < 2.5) continue;
      const cp = car.body.position;
      for (const p of this.list) {
        if (!p.alive) continue;
        const dx = p.x - cp.x, dz = p.z - cp.z;
        if (dx * dx + dz * dz > 9) continue;
        const f = car.forward();
        const along = dx * f.x + dz * f.z, side = dx * f.z - dz * f.x;
        if (Math.abs(along) < car.cfg.l / 2 + 0.3 && Math.abs(side) < car.cfg.w / 2 + 0.35) {
          const v = car.body.velocity;
          p.damage(car.speed >= CAR.hitPedestrianDamage ? 999 : car.speed * 6, 'car');
          if (!p.alive) p.ragdoll.body.velocity.set(v.x * 0.9, 3 + car.speed * 0.15, v.z * 0.9);
          this.game.onPedHit?.(p, car);
        }
      }
    }
  }

  dispose() {
    for (const p of this.list) p.dispose();
    this.list.length = 0;
  }
}

export { PLAYER, clamp };
