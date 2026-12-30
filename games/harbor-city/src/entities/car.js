// A car: cannon-es RaycastVehicle + a low-poly body built from boxes.
//
// Conventions verified by probe (see README, "RaycastVehicle and the ground"):
//   * chassis box body, forward = -z, up = +y, right = +x
//   * wheels 0/1 are the front pair, 2/3 the rear pair
//   * positive engine force on the rear wheels drives forward (-z)
//   * positive steering value turns left
//   * the ground must be a box body, not an infinite CANNON.Plane

import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { CARS, CAR } from '../config.js';
import { clamp } from '../core/math.js';
import { GROUP } from '../core/physics.js';
import { chequerTexture } from '../core/assets.js';

const WHEEL_ORDER = [
  { x: -1, z: -1, front: true },
  { x: 1, z: -1, front: true },
  { x: -1, z: 1, front: false },
  { x: 1, z: 1, front: false },
];

function wheelGeometry() {
  const g = new THREE.CylinderGeometry(CAR.wheelRadius, CAR.wheelRadius, 0.26, 14);
  g.rotateZ(Math.PI / 2);
  return g;
}
let WHEEL_GEO = null;
const wheelMat = new THREE.MeshLambertMaterial({ color: 0x15171a });
const hubMat = new THREE.MeshLambertMaterial({ color: 0x9aa0a8 });

function buildBodyMesh(type, color) {
  const cfg = CARS[type];
  const group = new THREE.Group();
  const paint = new THREE.MeshLambertMaterial({ color });
  const dark = new THREE.MeshLambertMaterial({ color: 0x15181c });
  const glass = new THREE.MeshLambertMaterial({ color: 0x26323f, transparent: true, opacity: 0.85 });
  const w = cfg.w, l = cfg.l, h = cfg.h;
  const ride = 0.32;

  // Lower body.
  const lowerH = cfg.boxy ? h * 0.55 : h * 0.5;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(w, lowerH, l), paint);
  lower.position.y = ride + lowerH / 2;
  lower.castShadow = true;
  group.add(lower);

  // Cabin.
  const cabH = h - lowerH;
  const cabL = cfg.boxy ? l * 0.78 : l * 0.5;
  const cabZ = cfg.boxy ? 0.1 : 0.15;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, cabH, cabL), cfg.boxy ? paint : glass);
  cabin.position.set(0, ride + lowerH + cabH / 2, cabZ);
  cabin.castShadow = true;
  group.add(cabin);
  if (!cfg.boxy) {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.08, cabL * 0.82), paint);
    roof.position.set(0, ride + lowerH + cabH, cabZ);
    group.add(roof);
  }

  // Bumpers.
  const bump = new THREE.Mesh(new THREE.BoxGeometry(w * 1.02, 0.22, 0.18), dark);
  bump.position.set(0, ride + 0.16, -l / 2 - 0.04);
  const bump2 = bump.clone();
  bump2.position.z = l / 2 + 0.04;
  group.add(bump, bump2);

  // Lights.
  const headMat = new THREE.MeshBasicMaterial({ color: 0x8a8a70 });
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x5a0d0d });
  const head = new THREE.Mesh(new THREE.BoxGeometry(w * 0.24, 0.14, 0.06), headMat);
  head.position.set(-w * 0.33, ride + lowerH * 0.72, -l / 2 - 0.02);
  const head2 = head.clone();
  head2.position.x = w * 0.33;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(w * 0.24, 0.14, 0.06), brakeMat);
  tail.position.set(-w * 0.33, ride + lowerH * 0.72, l / 2 + 0.02);
  const tail2 = tail.clone();
  tail2.position.x = w * 0.33;
  group.add(head, head2, tail, tail2);

  if (cfg.sign) {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 0.28), new THREE.MeshBasicMaterial({ color: 0xfff3b0 }));
    sign.position.set(0, ride + h + 0.1, cabZ);
    group.add(sign);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.16, l * 0.6), new THREE.MeshLambertMaterial({ map: chequerTexture() }));
    stripe.position.set(0, ride + lowerH * 0.55, 0);
    group.add(stripe);
  }
  if (cfg.police) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, lowerH * 0.7, l * 0.42), new THREE.MeshLambertMaterial({ color: 0xe8ebef }));
    door.position.set(0, ride + lowerH * 0.5, 0.1);
    group.add(door);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.24), new THREE.MeshBasicMaterial({ color: 0x30363f }));
    bar.position.set(0, ride + h + 0.08, cabZ);
    group.add(bar);
    const red = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.26), new THREE.MeshBasicMaterial({ color: 0x551010 }));
    red.position.set(-0.28, ride + h + 0.1, cabZ);
    const blue = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.26), new THREE.MeshBasicMaterial({ color: 0x102455 }));
    blue.position.set(0.28, ride + h + 0.1, cabZ);
    group.add(red, blue);
    group.userData.siren = { red, blue };
  }

  group.userData.paint = paint;
  group.userData.lights = { headMat, brakeMat };
  group.userData.baseColor = new THREE.Color(color);
  return group;
}

export class Car {
  constructor(game, type, color, x, z, heading = 0) {
    this.game = game;
    this.type = type;
    this.cfg = CARS[type];
    this.color = color;
    this.driver = null;        // 'player' | 'ai' | 'police' | null
    this.controls = { throttle: 0, steer: 0, handbrake: false, horn: false, lights: false };
    this.health = this.cfg.health;
    this.burning = false;
    this.burnTime = 0;
    this.destroyed = false;
    this.wreckTimer = 0;
    this.sirenOn = false;
    this.sirenPhase = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.lightsOn = false;
    this.lastImpact = 0;
    this.skid = 0;

    const cfg = this.cfg;
    const hh = cfg.h * 0.36;
    this.halfExtents = { x: cfg.w / 2, y: hh, z: cfg.l / 2 };
    this.body = new CANNON.Body({
      mass: cfg.mass,
      material: game.physics.mat.car,
      shape: new CANNON.Box(new CANNON.Vec3(cfg.w / 2, hh, cfg.l / 2)),
      collisionFilterGroup: GROUP.CAR,
      collisionFilterMask: GROUP.STATIC | GROUP.CAR | GROUP.PLAYER,
      linearDamping: 0.02,
      angularDamping: 0.25,
    });
    this.body.position.set(x, hh + 0.75, z);
    this.body.quaternion.setFromEuler(0, heading, 0);
    this.body.allowSleep = false;
    this.body.addEventListener('collide', (e) => this.onCollide(e));
    game.physics.world.addBody(this.body);

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody: this.body,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });
    const wx = cfg.w / 2 - 0.12;
    const wz = cfg.l / 2 - 0.85;
    for (const w of WHEEL_ORDER) {
      vehicle.addWheel({
        radius: CAR.wheelRadius,
        directionLocal: new CANNON.Vec3(0, -1, 0),
        axleLocal: new CANNON.Vec3(1, 0, 0),
        chassisConnectionPointLocal: new CANNON.Vec3(w.x * wx, -hh + 0.08, w.z * wz),
        suspensionStiffness: CAR.suspensionStiffness,
        suspensionRestLength: CAR.suspensionRest,
        maxSuspensionTravel: CAR.maxSuspensionTravel,
        dampingCompression: CAR.dampingCompression,
        dampingRelaxation: CAR.dampingRelaxation,
        frictionSlip: cfg.grip,
        rollInfluence: CAR.rollInfluence,
        maxSuspensionForce: 1e5,
        customSlidingRotationalSpeed: -30,
        useCustomSlidingRotationalSpeed: true,
      });
    }
    vehicle.addToWorld(game.physics.world);
    this.vehicle = vehicle;

    // Visuals.
    if (!WHEEL_GEO) WHEEL_GEO = wheelGeometry();
    this.mesh = new THREE.Group();
    this.bodyMesh = buildBodyMesh(type, color);
    this.mesh.add(this.bodyMesh);
    this.wheelMeshes = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(WHEEL_GEO, wheelMat);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.27, 8).rotateZ(Math.PI / 2), hubMat);
      m.add(hub);
      m.castShadow = true;
      this.mesh.add(m);
      this.wheelMeshes.push(m);
    }
    // Headlight beams: a pair of additive cones, plus a ground pool.
    const beamGeo = new THREE.ConeGeometry(2.4, 16, 12, 1, true);
    beamGeo.translate(0, -8, 0);
    beamGeo.rotateX(Math.PI / 2);
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xfff2c8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true });
    this.beams = [];
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(beamGeo, this.beamMat);
      b.position.set(sx * cfg.w * 0.33, 0.1, -cfg.l / 2);
      this.bodyMesh.add(b);
      this.beams.push(b);
    }
    game.world.scene.add(this.mesh);
    this.syncMesh(1);
  }

  // Yaw such that the forward vector is (-sin yaw, 0, -cos yaw): yaw 0 faces
  // north (-z) and a positive yaw turns left. Matches ChaseCamera.yaw.
  heading() {
    const f = new CANNON.Vec3(0, 0, -1);
    this.body.quaternion.vmult(f, f);
    return Math.atan2(-f.x, -f.z);
  }

  forward(out = new CANNON.Vec3()) {
    return this.body.quaternion.vmult(new CANNON.Vec3(0, 0, -1), out);
  }

  get position() { return this.body.position; }

  // Where the driver steps out: on the left side, or the right if blocked.
  exitPoint() {
    const p = this.body.position;
    const left = this.body.quaternion.vmult(new CANNON.Vec3(-1, 0, 0));
    const tryPoints = [left, left.clone().scale(-1), new CANNON.Vec3(0, 0, 1)];
    for (const d of tryPoints) {
      const x = p.x + d.x * (this.cfg.w / 2 + 0.9);
      const z = p.z + d.z * (this.cfg.w / 2 + 0.9);
      const from = new CANNON.Vec3(x, p.y, z);
      const hit = this.game.physics.raycastStatic(from, new CANNON.Vec3(x, p.y + 1.6, z));
      if (!hit) return { x, y: Math.max(0.4, p.y - 0.1), z };
    }
    return { x: p.x, y: p.y + 1.2, z: p.z };
  }

  onCollide(e) {
    const other = e.body;
    const rel = e.contact ? Math.abs(e.contact.getImpactVelocityAlongNormal()) : 0;
    this.lastImpact = rel;
    if (rel > CAR.crashThreshold) {
      const dmg = (rel - CAR.crashThreshold) * CAR.crashDamage;
      this.damage(dmg * 0.5, 'crash');
      this.game.onCarCrash?.(this, other, rel);
    }
  }

  damage(amount, source = 'unknown') {
    if (this.destroyed) return;
    this.health = Math.max(0, this.health - amount);
    this.game.onCarDamaged?.(this, amount, source);
    if (this.health <= 0) this.explode();
  }

  explode() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.burning = true;
    this.burnTime = CAR.burnTime;
    this.health = 0;
    this.controls = { throttle: 0, steer: 0, handbrake: true, horn: false, lights: false };
    this.setLights(false);
    this.bodyMesh.userData.paint.color.setHex(0x1a1a1a);
    this.game.onCarExploded?.(this);
  }

  setLights(on) {
    this.lightsOn = on;
    const { headMat, brakeMat } = this.bodyMesh.userData.lights;
    headMat.color.setHex(on ? 0xfff6d0 : 0x8a8a70);
    void brakeMat;
  }

  update(dt) {
    const b = this.body;
    const f = this.forward();
    this.forwardSpeed = b.velocity.x * f.x + b.velocity.y * f.y + b.velocity.z * f.z;
    this.speed = Math.hypot(b.velocity.x, b.velocity.z);

    const c = this.controls;
    const v = this.vehicle;
    const absSpeed = Math.abs(this.forwardSpeed);
    const dead = this.destroyed;

    // Speed-sensitive steering.
    const maxSteer = this.cfg.steer * clamp(1 - (absSpeed / this.cfg.topSpeed) * CAR.steerSpeedFalloff, 0.22, 1);
    const steer = clamp(c.steer, -1, 1) * maxSteer;
    v.setSteeringValue(steer, 0);
    v.setSteeringValue(steer, 1);

    // Engine.
    let force = 0;
    if (!dead && c.throttle !== 0) {
      const reversing = c.throttle < 0;
      const cap = reversing ? this.cfg.topSpeed * CAR.reverseFactor : this.cfg.topSpeed;
      const room = clamp(1 - absSpeed / cap, -0.2, 1);
      force = this.cfg.engine * c.throttle * (reversing ? CAR.reverseFactor : 1) * (this.forwardSpeed * (reversing ? -1 : 1) >= cap ? 0 : room);
      if (reversing && this.forwardSpeed > 2) force = this.cfg.engine * 0.8; // braking
    }
    v.applyEngineForce(force, 2);
    v.applyEngineForce(force, 3);

    // Brakes: handbrake locks the rears hard, no throttle means gentle drag.
    const braking = c.handbrake || (c.throttle === 0 && absSpeed > 0.5);
    const brake = c.handbrake ? this.cfg.brake * 2.2 : braking ? CAR.engineBrake : 0;
    v.setBrake(brake, 0);
    v.setBrake(brake, 1);
    v.setBrake(c.handbrake ? this.cfg.brake * 2.5 : braking ? CAR.engineBrake : 0, 2);
    v.setBrake(c.handbrake ? this.cfg.brake * 2.5 : braking ? CAR.engineBrake : 0, 3);

    // Sliding tyres for the skid sound and smoke.
    let sliding = 0;
    for (let i = 0; i < 4; i++) {
      const w = v.wheelInfos[i];
      if (w.isInContact && (w.sliding || (i >= 2 && c.handbrake && absSpeed > 3))) sliding++;
    }
    this.skid += ((sliding > 0 && absSpeed > 4 ? 1 : 0) - this.skid) * Math.min(1, dt * 8);

    // Lights.
    const { brakeMat } = this.bodyMesh.userData.lights;
    const brakingNow = c.handbrake || (c.throttle < 0 && this.forwardSpeed > 1);
    brakeMat.color.setHex(this.lightsOn ? (brakingNow ? 0xff2a1a : 0xa01414) : (brakingNow ? 0xc21a12 : 0x5a0d0d));
    this.beamMat.opacity += ((this.lightsOn ? 0.07 * (0.4 + this.game.world.night) : 0) - this.beamMat.opacity) * Math.min(1, dt * 6);
    for (const bm of this.beams) bm.visible = this.beamMat.opacity > 0.004;

    // Siren.
    if (this.bodyMesh.userData.siren) {
      const s = this.bodyMesh.userData.siren;
      if (this.sirenOn) {
        this.sirenPhase += dt * 6;
        const on = Math.sin(this.sirenPhase) > 0;
        s.red.material.color.setHex(on ? 0xff2020 : 0x551010);
        s.blue.material.color.setHex(on ? 0x102455 : 0x2060ff);
      } else {
        s.red.material.color.setHex(0x551010);
        s.blue.material.color.setHex(0x102455);
      }
    }

    // Damage tint: the paint darkens and the body sags as health drops.
    const k = clamp(this.health / this.cfg.health, 0, 1);
    if (!dead) {
      const paint = this.bodyMesh.userData.paint;
      const base = this.bodyMesh.userData.baseColor;
      const soot = 1 - k;
      paint.color.copy(base).multiplyScalar(1 - soot * 0.72);
      this.bodyMesh.rotation.z = (1 - k) * 0.045;
      this.bodyMesh.rotation.x = (1 - k) * -0.03;
      this.bodyMesh.scale.set(1 - (1 - k) * 0.05, 1 - (1 - k) * 0.06, 1 - (1 - k) * 0.04);
    }

    // Fire and smoke.
    const ratio = this.health / this.cfg.health;
    if (dead) {
      this.burnTime -= dt;
      this.wreckTimer += dt;
      if (this.burnTime <= 0) this.burning = false;
    } else {
      this.burning = ratio < CAR.fireBelow;
    }

    if (this.burning || (!dead && ratio < CAR.smokeBelow)) {
      this.game.effects?.carSmoke(this, dead || ratio < CAR.fireBelow);
    }

    if (this.body.position.y < -25 && !this.destroyed) this.explode();
  }

  syncMesh() {
    this.mesh.position.copy(this.body.position);
    this.mesh.quaternion.copy(this.body.quaternion);
    for (let i = 0; i < 4; i++) {
      this.vehicle.updateWheelTransform(i);
      const t = this.vehicle.wheelInfos[i].worldTransform;
      this.wheelMeshes[i].position.copy(t.position);
      this.wheelMeshes[i].quaternion.copy(t.quaternion);
    }
  }

  dispose() {
    this.game.physics.world.removeBody(this.body);
    this.vehicle.removeFromWorld(this.game.physics.world);
    this.game.world.scene.remove(this.mesh);
    this.mesh.traverse((o) => {
      if (o.geometry && o.geometry !== WHEEL_GEO) o.geometry.dispose();
      if (o.material && o.material !== wheelMat && o.material !== hubMat) {
        if (o.material.map) o.material.map = null;
        o.material.dispose();
      }
    });
    this.beamMat.dispose();
  }
}

export function disposeCarAssets() {
  if (WHEEL_GEO) { WHEEL_GEO.dispose(); WHEEL_GEO = null; }
  wheelMat.dispose();
  hubMat.dispose();
}
