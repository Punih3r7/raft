// Ambient traffic. AI cars drive the right-hand lane of the road graph,
// obey the signals, keep a gap to the car ahead and panic when shots are
// fired nearby. Every car is a real RaycastVehicle, so the player can ram
// them, and they can be stolen.

import { TRAFFIC, TRAFFIC_MIX, CARS, GRID } from '../config.js';
import { angleDiff, clamp, rng } from '../core/math.js';
import { lanePoint, onLand, nearestNode } from '../world/city.js';
import { Car } from '../entities/car.js';

export class TrafficCar {
  constructor(car, edge, fromNode, along) {
    this.car = car;
    this.edge = edge;
    this.from = fromNode;      // node id we are travelling away from
    this.to = edge.a === fromNode ? edge.b : edge.a;
    this.along = along;
    this.stuck = 0;
    this.panic = 0;
    this.state = 'drive';
    this.wait = 0;
  }

  get axis() { return this.edge.axis; }
}

export class Traffic {
  constructor(game) {
    this.game = game;
    this.city = game.city;
    this.list = [];
    this.rnd = rng(game.city.seed + 77);
    this.spawnTimer = 0;
    this.max = game.quality.traffic;
  }

  setMax(n) { this.max = n; }

  // Pick an edge and a position on it that is out of the player's view.
  spawnOne(initial = false) {
    const g = this.city.graph;
    const p = this.game.player.position;
    const focus = this.game.focusPoint();
    for (let tries = 0; tries < 12; tries++) {
      const e = g.edges[Math.floor(this.rnd() * g.edges.length)];
      if (e.bridge && this.rnd() < 0.6) continue;
      const from = this.rnd() < 0.5 ? e.a : e.b;
      const along = initial ? this.rnd.range(8, e.len - 8) : this.rnd.range(6, e.len - 6);
      const lp = lanePoint(g, e, from, along);
      const d = Math.hypot(lp.x - focus.x, lp.z - focus.z);
      if (!initial && (d < TRAFFIC.spawnMin || d > TRAFFIC.spawnMax)) continue;
      if (initial && d < 25) continue;
      if (!onLand(lp.x, lp.z)) continue;
      for (const other of this.game.cars) {
        if (Math.hypot(other.body.position.x - lp.x, other.body.position.z - lp.z) < 9) return;
      }
      const type = this.rnd.pick(TRAFFIC_MIX);
      const color = this.rnd.pick(CARS[type].colors);
      const heading = Math.atan2(-lp.dx, -lp.dz);
      const car = new Car(this.game, type, color, lp.x, lp.z, heading);
      car.driver = 'ai';
      this.game.cars.push(car);
      const t = new TrafficCar(car, e, from, along);
      car.ai = t;
      this.list.push(t);
      return t;
    }
    return null;
  }

  populate(n) {
    for (let i = 0; i < n; i++) this.spawnOne(true);
  }

  panicNear(x, z, radius = 60) {
    for (const t of this.list) {
      const p = t.car.body.position;
      if (Math.hypot(p.x - x, p.z - z) < radius) t.panic = TRAFFIC.panicTime;
    }
  }

  remove(t, dispose = true) {
    const i = this.list.indexOf(t);
    if (i >= 0) this.list.splice(i, 1);
    const j = this.game.cars.indexOf(t.car);
    if (j >= 0) this.game.cars.splice(j, 1);
    if (dispose) t.car.dispose();
  }

  update(dt) {
    const g = this.city.graph;
    const focus = this.game.focusPoint();
    this.spawnTimer -= dt;
    if (this.list.length < this.max && this.spawnTimer <= 0) {
      this.spawnOne();
      this.spawnTimer = 0.6;
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      const car = t.car;
      const pos = car.body.position;
      const dist = Math.hypot(pos.x - focus.x, pos.z - focus.z);

      // The player took this car, or it is a wreck: hand it over.
      if (car.driver !== 'ai') { this.list.splice(i, 1); continue; }
      if (car.destroyed) { if (car.wreckTimer > 30) this.remove(t); continue; }
      if (dist > TRAFFIC.despawn) { this.remove(t); continue; }

      // Progress along the current edge, measured by projecting onto it.
      const a = g.nodes[t.from];
      const b = g.nodes[t.to];
      const dx = (b.x - a.x) / t.edge.len, dz = (b.z - a.z) / t.edge.len;
      t.along = clamp((pos.x - a.x) * dx + (pos.z - a.z) * dz, 0, t.edge.len);

      // Crossed the junction centre: move on to the next edge.
      if (t.along >= t.edge.len - 0.6) {
        if (this.advance(t)) {
          const na = g.nodes[t.from], nb = g.nodes[t.to];
          const ndx = (nb.x - na.x) / t.edge.len, ndz = (nb.z - na.z) / t.edge.len;
          t.along = clamp((pos.x - na.x) * ndx + (pos.z - na.z) * ndz, 0, t.edge.len);
        }
      }

      // Look-ahead target in the right-hand lane.
      const look = 7 + car.speed * 0.55;
      let target;
      const toNode = g.nodes[t.to];
      if (t.along + look <= t.edge.len) {
        target = lanePoint(g, t.edge, t.from, t.along + look);
      } else {
        // Into the junction: aim at the start of the next edge.
        const next = this.chooseNext(t);
        if (next) {
          const nt = lanePoint(g, next.edge, t.to, Math.max(0, t.along + look - t.edge.len));
          target = nt;
        } else {
          target = lanePoint(g, t.edge, t.from, t.edge.len);
        }
      }

      const heading = car.heading();
      const want = Math.atan2(-(target.x - pos.x), -(target.z - pos.z));
      const err = angleDiff(heading, want);

      // Speed target: cruise, slower in turns, stop for red lights and gaps.
      let speedTarget = TRAFFIC.cruise * (t.panic > 0 ? 1.7 : 1);
      speedTarget *= clamp(1 - Math.abs(err) * 1.3, 0.35, 1);

      const remaining = t.edge.len - t.along;
      const stopAt = TRAFFIC.stopLine;
      if (remaining < 26 && remaining > stopAt - 0.5) {
        const green = this.game.signals.canEnter(toNode, t.axis);
        if (!green && !toNode.island) {
          speedTarget = Math.min(speedTarget, Math.max(0, (remaining - stopAt) * 0.55));
          if (remaining < stopAt + 0.8) speedTarget = 0;
        }
      }
      // The junction itself: never stop in the middle of it.
      if (remaining <= stopAt - 0.5) speedTarget = Math.max(speedTarget, TRAFFIC.turnSpeed * 0.6);

      // Gap to whatever is ahead in our lane.
      const ahead = this.vehicleAhead(t, pos, heading);
      if (ahead < 40) {
        const gapSpeed = clamp((ahead - TRAFFIC.followGap) * 0.9, 0, speedTarget);
        speedTarget = Math.min(speedTarget, gapSpeed);
      }

      const c = car.controls;
      const fwdSpeed = car.forwardSpeed;
      c.steer = clamp(err * 1.9, -1, 1);
      c.handbrake = false;
      if (speedTarget <= 0.15) {
        c.throttle = 0;
        c.handbrake = fwdSpeed < 1.2;
      } else if (fwdSpeed < speedTarget - 0.5) {
        c.throttle = clamp((speedTarget - fwdSpeed) * 0.25, 0.18, 0.75);
      } else if (fwdSpeed > speedTarget + 1.5) {
        c.throttle = -0.35;
      } else {
        c.throttle = 0.05;
      }

      // Stuck recovery: a car that cannot move for a while is despawned.
      if (speedTarget > 1 && Math.abs(fwdSpeed) < 0.4) t.stuck += dt; else t.stuck = Math.max(0, t.stuck - dt * 2);
      if (t.stuck > 5) { this.remove(t); continue; }
      if (t.panic > 0) t.panic -= dt;

      // Fell off the world.
      if (pos.y < -20) this.remove(t);
    }
  }

  chooseNext(t) {
    const g = this.city.graph;
    const node = g.nodes[t.to];
    const options = node.links
      .map((id) => g.edges[id])
      .filter((e) => e !== t.edge);
    if (!options.length) return null;
    // Prefer going straight.
    const straight = options.find((e) => e.axis === t.axis);
    if (straight && this.rnd() < 0.6) return { edge: straight };
    return { edge: this.rnd.pick(options) };
  }

  // Distance to the nearest vehicle in front of `pos` inside a narrow cone.
  vehicleAhead(t, pos, heading) {
    let best = Infinity;
    const fx = -Math.sin(heading), fz = -Math.cos(heading);
    for (const other of this.game.cars) {
      if (other === t.car) continue;
      const o = other.body.position;
      const rx = o.x - pos.x, rz = o.z - pos.z;
      const along = rx * fx + rz * fz;
      if (along < 0.5 || along > 40) continue;
      const side = Math.abs(rx * fz - rz * fx);
      if (side > 2.2) continue;
      if (along < best) best = along;
    }
    // Pedestrians and the player on foot count too.
    const pl = this.game.player;
    if (!pl.inCar && !pl.dead) {
      const rx = pl.position.x - pos.x, rz = pl.position.z - pos.z;
      const along = rx * fx + rz * fz;
      const side = Math.abs(rx * fz - rz * fx);
      if (along > 0.5 && along < 30 && side < 1.8) best = Math.min(best, along - 1.5);
    }
    return best;
  }

  // Called when a car changes edge (junction crossed).
  advance(t) {
    const next = this.chooseNext(t);
    if (!next) return false;
    t.edge = next.edge;
    t.from = t.to;
    t.to = next.edge.a === t.from ? next.edge.b : next.edge.a;
    t.along = 0;
    return true;
  }
}

export { nearestNode, GRID };
