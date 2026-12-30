// The player on foot: a cannon sphere body driven by input, plus the animated
// humanoid mesh. Also handles being inside a car (the body is parked) and the
// health / armour / regeneration rules.

import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { PLAYER, PHYSICS } from '../config.js';
import { clamp } from '../core/math.js';
import { GROUP } from '../core/physics.js';
import { Humanoid, OUTFITS } from './humanoid.js';

export class Player {
  constructor(game) {
    this.game = game;
    this.radius = PLAYER.radius;

    this.body = new CANNON.Body({
      mass: 80,
      material: game.physics.mat.player,
      shape: new CANNON.Sphere(this.radius),
      collisionFilterGroup: GROUP.PLAYER,
      collisionFilterMask: GROUP.STATIC | GROUP.CAR,
      fixedRotation: true,
      linearDamping: 0.0,
      allowSleep: false,
    });
    this.body.position.set(0, this.radius + 0.2, 0);
    game.physics.world.addBody(this.body);

    this.model = new Humanoid(OUTFITS.player, 1);
    game.world.scene.add(this.model.root);

    this.heading = Math.PI;
    this.health = PLAYER.maxHealth;
    this.armor = 0;
    this.cash = PLAYER.startCash;
    this.dead = false;
    this.deadTime = 0;
    this.inCar = null;
    this.grounded = false;
    this.sinceDamage = 99;
    this.airTime = 0;
    this.speed = 0;
    this.crouch = false;
    this.stepPhase = 0;
  }

  get position() { return this.body.position; }
  get centre() { return { x: this.body.position.x, y: this.body.position.y, z: this.body.position.z }; }
  get aimPoint() { return { x: this.body.position.x, y: this.body.position.y + 0.75, z: this.body.position.z }; }

  spawn(x, z, heading = Math.PI) {
    this.body.position.set(x, this.radius + 0.05, z);
    this.body.velocity.set(0, 0, 0);
    this.heading = heading;
    this.model.root.visible = true;
  }

  damage(amount, source = 'unknown') {
    if (this.dead) return;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, amount * 0.7);
      this.armor -= absorbed;
      amount -= absorbed;
    }
    this.health = Math.max(0, this.health - amount);
    this.sinceDamage = 0;
    this.game.onPlayerDamaged(amount, source);
    if (this.health <= 0) this.die();
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.deadTime = 0;
    this.game.onPlayerDied();
  }

  revive() {
    this.dead = false;
    this.health = PLAYER.maxHealth;
    this.armor = 0;
    this.sinceDamage = 99;
    this.model.root.rotation.set(0, this.heading, 0);
  }

  update(dt, input, camera) {
    this.sinceDamage += dt;
    if (this.inCar) { this.syncToCar(); return; }

    const b = this.body;
    const pos = b.position;
    const vel = b.velocity;

    this.grounded = pos.y <= this.radius + 0.06 && Math.abs(vel.y) < 2.5;
    if (this.grounded) this.airTime = 0; else this.airTime += dt;

    // Regenerate to half health after a few seconds without taking damage.
    if (!this.dead && this.sinceDamage > PLAYER.regenDelay && this.health < PLAYER.maxHealth * PLAYER.regenCap) {
      this.health = Math.min(PLAYER.maxHealth * PLAYER.regenCap, this.health + PLAYER.regenRate * dt);
    }

    if (this.dead) {
      this.deadTime += dt;
      vel.x *= 0.85; vel.z *= 0.85;
      // Fall over.
      const t = Math.min(1, this.deadTime * 3);
      this.model.root.rotation.set(-t * Math.PI / 2, this.heading, 0, 'YXZ');
      this.model.animate(dt, 0);
      this.syncModel();
      return;
    }

    const f = camera.forward;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const strafe = input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const aiming = input.mouse.right;
    const sprinting = input.isDown('ShiftLeft', 'ShiftRight') && !aiming && !this.crouch;
    const maxSpeed = aiming ? PLAYER.walk * 0.6 : sprinting ? PLAYER.sprint : this.crouch ? PLAYER.walk * 0.45 : PLAYER.walk;

    let wx = f.x * fwd + -f.z * strafe;
    let wz = f.z * fwd + f.x * strafe;
    const len = Math.hypot(wx, wz);
    if (len > 1e-4) { wx /= len; wz /= len; }

    const control = this.grounded ? 1 : PLAYER.airControl;
    const targetVx = wx * maxSpeed * (len > 1e-4 ? 1 : 0);
    const targetVz = wz * maxSpeed * (len > 1e-4 ? 1 : 0);
    const a = PLAYER.accel * control * dt;
    const dvx = targetVx - vel.x, dvz = targetVz - vel.z;
    const dv = Math.hypot(dvx, dvz);
    if (dv > a) { vel.x += (dvx / dv) * a; vel.z += (dvz / dv) * a; }
    else { vel.x = targetVx; vel.z = targetVz; }

    if (this.grounded && input.wasPressed('Space')) {
      vel.y = PLAYER.jump;
      this.grounded = false;
      this.game.audio?.jump();
    }
    if (this.grounded && vel.y < 0) vel.y = -1;

    this.speed = Math.hypot(vel.x, vel.z);
    // The model faces +z at heading 0, the camera faces -z at yaw 0.
    if (aiming) this.heading = camera.yaw + Math.PI;
    else if (len > 1e-4) {
      const want = Math.atan2(wx, wz);
      let d = want - this.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.heading += d * Math.min(1, dt * 12);
    }

    this.model.aim = aiming ? 1 : 0;
    this.model.setGun(this.game.weapons?.drawn ?? false);
    this.model.animate(dt, this.speed, !this.grounded && this.airTime > 0.12);
    this.model.root.rotation.set(0, this.heading, 0);
    this.syncModel();

    // Out of the world: treat as death.
    if (pos.y < -30) this.damage(999, 'fall');
  }

  syncToCar() {
    const c = this.inCar;
    this.body.position.copy(c.body.position);
    this.body.velocity.set(0, 0, 0);
    this.body.collisionResponse = false;
    this.model.root.visible = false;
    this.speed = 0;
  }

  enterCar(car) {
    this.inCar = car;
    this.body.collisionResponse = false;
    this.body.collisionFilterMask = 0;
    this.model.root.visible = false;
    this.model.setGun(false);
  }

  exitCar() {
    const car = this.inCar;
    this.inCar = null;
    this.body.collisionResponse = true;
    this.body.collisionFilterMask = GROUP.STATIC | GROUP.CAR;
    const side = car.exitPoint();
    this.body.position.set(side.x, Math.max(this.radius + 0.05, side.y), side.z);
    this.body.velocity.set(car.body.velocity.x * 0.4, 0, car.body.velocity.z * 0.4);
    this.heading = car.heading() + Math.PI;
    this.model.root.visible = true;
    this.model.root.rotation.set(0, this.heading, 0);
    this.syncModel();
  }

  syncModel() {
    const p = this.body.position;
    this.model.root.position.set(p.x, p.y - this.radius, p.z);
  }

  dispose() {
    this.game.physics.world.removeBody(this.body);
    this.game.world.scene.remove(this.model.root);
    this.model.dispose();
  }
}

export { PHYSICS, clamp, THREE };
