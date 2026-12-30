// Police: pursuit cars that chase and ram, officers on foot who shoot, and
// roadblocks at three stars and above. Officers are simple kinematic
// characters (the same shape the bullet tracer tests against), not physics
// bodies, so they never trip over themselves.

import * as THREE from 'three';
import { WANTED, COP, CARS, PLAYER, GRID } from '../config.js';
import { angleDiff, clamp, rng } from '../core/math.js';
import { Humanoid, OUTFITS } from '../entities/humanoid.js';
import { Car } from '../entities/car.js';
import { onLand, onRoad, nearestNode, roadAt } from '../world/city.js';

export class Officer {
  constructor(game, x, z) {
    this.game = game;
    this.isCop = true;
    this.alive = true;
    this.health = COP.health;
    this.model = new Humanoid(OUTFITS.police, 1);
    this.model.setGun(true);
    game.world.scene.add(this.model.root);
    this.x = x; this.z = z; this.y = 0.1;
    this.heading = 0;
    this.cooldown = Math.random();
    this.fireTimer = 0;
    this.sees = false;
    this.deadTime = 0;
    this.fallen = 0;
    this.speed = 0;
    this.model.root.position.set(x, this.y, z);
  }

  get position() { return { x: this.x, y: this.y, z: this.z }; }

  damage(amount, source) {
    if (!this.alive) return;
    this.health -= amount;
    if (this.health <= 0) {
      this.alive = false;
      this.deadTime = 0;
      this.model.setGun(false);
      this.game.onCopKilled?.(this, source);
    }
  }

  update(dt, target, wantArrest) {
    if (!this.alive) {
      this.deadTime += dt;
      this.fallen = Math.min(1, this.fallen + dt * 3);
      this.model.root.rotation.set(-this.fallen * Math.PI / 2, this.heading, 0, 'YXZ');
      this.model.animate(dt, 0);
      return;
    }
    const dx = target.x - this.x, dz = target.z - this.z;
    const d = Math.hypot(dx, dz);
    this.sees = d < WANTED.seenRange;

    const stopAt = wantArrest ? 2.0 : 9;
    let speed = 0;
    if (d > stopAt) {
      speed = COP.speed * clamp((d - stopAt) / 3, 0.3, 1);
      const want = Math.atan2(dx, dz);
      this.heading += angleDiff(this.heading, want) * Math.min(1, dt * 8);
      this.x += Math.sin(this.heading) * speed * dt;
      this.z += Math.cos(this.heading) * speed * dt;
    } else {
      const want = Math.atan2(dx, dz);
      this.heading += angleDiff(this.heading, want) * Math.min(1, dt * 10);
    }
    this.speed = speed;

    // Shoot when the player is in range and roughly in front.
    this.fireTimer -= dt;
    this.model.aim = d < COP.range ? 1 : 0;
    if (d < COP.range && this.fireTimer <= 0 && !target.dead) {
      this.fireTimer = COP.fireInterval * (0.8 + Math.random() * 0.5);
      this.game.copFire(this, target, d);
    }

    this.model.animate(dt, speed, false);
    this.model.root.rotation.set(0, this.heading, 0);
    this.model.root.position.set(this.x, this.y, this.z);
  }

  dispose() {
    this.game.world.scene.remove(this.model.root);
    this.model.dispose();
  }
}

export class Police {
  constructor(game) {
    this.game = game;
    this.cars = [];      // { car, officers, state, timer }
    this.officers = [];  // every officer on foot, including those from cars
    this.units = [];
    this.roadblocks = [];
    this.rnd = rng(game.city.seed + 4242);
    this.spawnTimer = 0;
    this.blockTimer = 6;
    this.seen = false;
  }

  get count() { return this.cars.length; }

  // Where the player effectively is for spawning and visibility.
  target() {
    const p = this.game.player;
    return p.inCar ? p.inCar.body.position : p.position;
  }

  spawnCar(initial = false) {
    const g = this.game.city.graph;
    const t = this.target();
    for (let tries = 0; tries < 16; tries++) {
      const node = this.rnd.pick(g.nodes);
      const d = Math.hypot(node.x - t.x, node.z - t.z);
      if (d < (initial ? 45 : 70) || d > 190) continue;
      // Put the car on a road next to the junction, not in the junction.
      const edge = g.edges[this.rnd.pick(node.links)];
      if (!edge) continue;
      const other = g.nodes[edge.a === node.id ? edge.b : edge.a];
      const dx = (other.x - node.x) / edge.len, dz = (other.z - node.z) / edge.len;
      const x = node.x + dx * (GRID.road / 2 + 7) - dz * 2.7;
      const z = node.z + dz * (GRID.road / 2 + 7) + dx * 2.7;
      if (!onLand(x, z) || !onRoad(x, z)) continue;
      if (this.game.cars.some((c) => Math.hypot(c.body.position.x - x, c.body.position.z - z) < 9)) continue;

      const car = new Car(this.game, 'police', CARS.police.colors[0], x, z, Math.atan2(-dx, -dz));
      car.driver = 'police';
      car.sirenOn = true;
      this.game.cars.push(car);
      const unit = { car, officers: [], state: 'chase', timer: 0, deploy: 0, stuck: 0 };
      this.cars.push(unit);
      return unit;
    }
    return null;
  }

  deployOfficers(unit, n) {
    const car = unit.car;
    for (let i = 0; i < n; i++) {
      const e = car.exitPoint();
      const o = new Officer(this.game, e.x + (i - 0.5) * 0.9, e.z + (i - 0.5) * 0.6);
      o.heading = car.heading();
      unit.officers.push(o);
      this.officers.push(o);
    }
  }

  clear() {
    for (const u of this.cars) {
      if (u.car.driver === 'police') { u.car.driver = null; u.car.sirenOn = false; u.car.controls.throttle = 0; u.car.controls.handbrake = true; }
      for (const o of u.officers) o.dispose();
      this.game.cars.splice(this.game.cars.indexOf(u.car), 1);
      u.car.dispose();
    }
    this.cars.length = 0;
    for (const o of this.officers) o.dispose();
    this.officers.length = 0;
    this.roadblocks.length = 0;
    this.seen = false;
  }

  placeRoadblock() {
    const game = this.game;
    const p = game.player;
    const car = p.inCar;
    if (!car || car.speed < 6) return;
    const f = car.forward();
    const t = car.body.position;
    for (let dist = WANTED.roadblockDistance; dist < WANTED.roadblockDistance + 90; dist += 14) {
      const x = t.x + f.x * dist, z = t.z + f.z * dist;
      if (!onLand(x, z) || !onRoad(x, z)) continue;
      // Skip junctions: find the nearest node and step back along our heading.
      const g = game.city.graph;
      const n = g.nodes[nearestNode(g, x, z)];
      const dx = n.x - t.x, dz = n.z - t.z;
      const along = dx * f.x + dz * f.z;
      const side = dx * f.z - dz * f.x;
      if (Math.abs(side) > GRID.road * 0.8 || along < 30) continue;
      const heading = car.heading();
      const cars = [];
      for (const s of [-1, 1]) {
        const px = n.x - f.x * 16 + f.z * s * 3.4;
        const pz = n.z - f.z * 16 - f.x * s * 3.4;
        if (!onRoad(px, pz) || game.cars.some((c) => Math.hypot(c.body.position.x - px, c.body.position.z - pz) < 8)) { continue; }
        const c = new Car(game, 'police', CARS.police.colors[0], px, pz, heading + s * 0.9);
        c.driver = 'roadblock';
        c.sirenOn = true;
        c.controls.handbrake = true;
        game.cars.push(c);
        cars.push(c);
      }
      if (!cars.length) return;
      const officers = [];
      for (const c of cars) {
        const o = new Officer(game, c.body.position.x - f.x * 2.5 + (this.rnd() - 0.5) * 3, c.body.position.z - f.z * 2.5 + (this.rnd() - 0.5) * 3);
        officers.push(o);
        this.officers.push(o);
      }
      this.roadblocks.push({ cars, officers, life: 45 });
      return;
    }
  }

  update(dt) {
    const game = this.game;
    const wanted = game.wanted;
    const p = game.player;
    const target = this.target();
    const playerPos = { x: target.x, y: target.y, z: target.z, dead: p.dead };

    // --- unit management ---
    if (wanted.stars > 0 && !p.dead) {
      const want = WANTED.unitCounts[wanted.stars - 1];
      this.spawnTimer -= dt;
      if (this.cars.length < want && this.spawnTimer <= 0) {
        this.spawnCar();
        this.spawnTimer = 2.2;
      }
      if (wanted.stars >= WANTED.roadblockStars) {
        this.blockTimer -= dt;
        if (this.blockTimer <= 0 && this.roadblocks.length < 2) {
          this.placeRoadblock();
          this.blockTimer = WANTED.roadblockEvery;
        }
      }
    } else if (this.cars.length || this.officers.length) {
      this.clear();
    }

    let seen = false;
    const lowSpeed = p.inCar ? p.inCar.speed < 2.5 : true;

    // --- pursuit cars ---
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const u = this.cars[i];
      const car = u.car;
      const pos = car.body.position;
      const dist = Math.hypot(pos.x - target.x, pos.z - target.z);

      if (car.driver !== 'police') { // the player stole it
        for (const o of u.officers) o.dispose();
        this.cars.splice(i, 1);
        continue;
      }
      if (car.destroyed || pos.y < -20) {
        if (car.destroyed) this.deployOfficers(u, 0);
        game.cars.splice(game.cars.indexOf(car), 1);
        car.dispose();
        this.cars.splice(i, 1);
        continue;
      }
      if (dist > 260 && wanted.stars === 0) {
        for (const o of u.officers) o.dispose();
        game.cars.splice(game.cars.indexOf(car), 1);
        car.dispose();
        this.cars.splice(i, 1);
        continue;
      }

      const hasOfficersOut = u.officers.some((o) => o.alive);
      const c = car.controls;

      if (u.state === 'chase') {
        // Aim a little ahead of the player so a moving car gets rammed.
        const lead = p.inCar ? clamp(dist / 22, 0, 1.2) : 0;
        const pv = p.inCar ? p.inCar.body.velocity : { x: 0, z: 0 };
        const tx = target.x + pv.x * lead, tz = target.z + pv.z * lead;
        const heading = car.heading();
        const err = angleDiff(heading, Math.atan2(-(tx - pos.x), -(tz - pos.z)));
        c.steer = clamp(err * 1.8, -1, 1);

        let throttle = clamp(0.55 + Math.abs(err) * 0.5, 0.3, 1);
        if (Math.abs(err) > 1.9 && dist < 22) throttle = -0.6;       // target is behind: back up
        if (!p.inCar && dist < 14 && lowSpeed) throttle = 0;          // stop and get out
        c.handbrake = !p.inCar && dist < 12 && car.speed < 3;
        c.throttle = throttle;

        // Brake if about to hit something that is not the player.
        const f = car.forward();
        const from = new THREE.Vector3(pos.x, pos.y + 0.3, pos.z);
        const to = new THREE.Vector3(pos.x + f.x * 9, pos.y + 0.3, pos.z + f.z * 9);
        const wall = game.physics.raycastStatic(from, to);
        if (wall && dist > 12 && car.speed > 7) { c.throttle = -0.5; c.steer = clamp(err * 1.8 + (err > 0 ? 0.8 : -0.8), -1, 1); }

        if (!p.inCar && dist < 16 && car.speed < 3.5 && wanted.stars > 0) {
          u.state = 'deployed';
          u.timer = 0;
          c.throttle = 0;
          c.handbrake = true;
          this.deployOfficers(u, WANTED.officersPerCar[wanted.stars - 1]);
        }
        if (dist < 45 && !hasOfficersOut) seen = true;
      } else {
        c.throttle = 0;
        c.handbrake = true;
        c.steer = 0;
        u.timer += dt;
        // Drive again if the player gets away in a car.
        if (p.inCar && dist > 40 && !hasOfficersOut) { u.state = 'chase'; }
        if (hasOfficersOut) seen = true;
      }

      // Stuck or flipped: turn the car back onto its wheels.
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(car.mesh.quaternion);
      if (up.y < 0.3 || (Math.abs(car.forwardSpeed) < 0.5 && u.state === 'chase' && c.throttle > 0.3)) u.stuck += dt; else u.stuck = Math.max(0, u.stuck - dt);
      if (u.stuck > 2.5) {
        car.body.position.y += 0.6;
        car.body.quaternion.setFromEuler(0, car.heading(), 0);
        car.body.velocity.set(0, 0, 0);
        car.body.angularVelocity.set(0, 0, 0);
        u.stuck = 0;
      }

      for (const o of u.officers) {
        if (o.alive) o.update(dt, playerPos, wanted.stars <= 2);
      }
    }

    // --- roadblocks ---
    for (let i = this.roadblocks.length - 1; i >= 0; i--) {
      const rb = this.roadblocks[i];
      rb.life -= dt;
      const far = rb.cars.some((c) => Math.hypot(c.body.position.x - target.x, c.body.position.z - target.z) > 230);
      for (const o of rb.officers) o.update(dt, playerPos, false);
      if (rb.officers.some((o) => o.alive && o.sees)) seen = true;
      if (rb.life <= 0 || far || wanted.stars === 0) {
        for (const o of rb.officers) o.dispose();
        for (const c of rb.cars) {
          game.cars.splice(game.cars.indexOf(c), 1);
          c.dispose();
        }
        this.roadblocks.splice(i, 1);
      }
    }

    // --- officers left over from destroyed cars ---
    for (let i = this.officers.length - 1; i >= 0; i--) {
      const o = this.officers[i];
      if (!o.alive) { if (o.deadTime > 20) { o.dispose(); this.officers.splice(i, 1); } continue; }
      if (!this.cars.some((u) => u.officers.includes(o)) && !this.roadblocks.some((r) => r.officers.includes(o))) {
        o.update(dt, playerPos, wanted.stars <= 2);
        if (o.sees) seen = true;
        const d = Math.hypot(o.x - target.x, o.z - target.z);
        if (d > 200) { o.dispose(); this.officers.splice(i, 1); }
      }
    }

    // --- busted ---
    if (wanted.stars > 0 && wanted.stars <= 2 && !p.dead) {
      let near = false;
      for (const o of this.officers) {
        if (o.alive && Math.hypot(o.x - target.x, o.z - target.z) < WANTED.bustedRange) { near = true; break; }
      }
      if (near && lowSpeed) wanted.bustedTimer += dt; else wanted.bustedTimer = Math.max(0, wanted.bustedTimer - dt * 2);
      if (wanted.bustedTimer > WANTED.bustedTime) game.onBusted?.();
    } else {
      wanted.bustedTimer = 0;
    }

    this.seen = seen;
    wanted.updateVisibility(seen || (wanted.stars > 0 && this.cars.some((u) => Math.hypot(u.car.body.position.x - target.x, u.car.body.position.z - target.z) < 30)), target.x, target.z);
  }

  // Officers of destroyed units that still need updating.
  updateLooseOfficers(dt) {
    void dt;
  }
}

export { roadAt, PLAYER };
