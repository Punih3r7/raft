// Third-person camera: mouse orbit on foot, chase camera in a car, and an
// over-the-shoulder aim mode. The boom is shortened when a wall is in the way.

import * as THREE from 'three';
import { CAMERA } from '../config.js';
import { clamp, lerpAngle } from '../core/math.js';

export class ChaseCamera {
  constructor(camera, physics) {
    this.camera = camera;
    this.physics = physics;
    this.yaw = Math.PI;      // looking towards -z
    this.pitch = -0.12;
    this.aim = 0;
    this.dist = CAMERA.distance;
    this.carYaw = 0;
    this.carTimer = 0;
    this.target = new THREE.Vector3();
    this.from = new THREE.Vector3();
    this.to = new THREE.Vector3();
    this.shake = 0;
  }

  addLook(dx, dy) {
    const k = CAMERA.sensitivity * (this.aim > 0.5 ? 0.6 : 1);
    this.yaw -= dx * k;
    this.pitch = clamp(this.pitch - dy * k, CAMERA.minPitch, CAMERA.maxPitch);
  }

  // Direction the camera is looking, flattened to the ground plane.
  get forward() {
    return { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
  }

  update(dt, focus, mode, opts = {}) {
    const aiming = opts.aiming && mode === 'foot';
    this.aim += ((aiming ? 1 : 0) - this.aim) * Math.min(1, dt * 12);

    let wantDist, height;
    if (mode === 'car') {
      // Follow the car's heading; the mouse can look around for a moment.
      this.carTimer -= dt;
      if (opts.carHeading !== undefined) {
        const diff = Math.abs(lerpAngle(0, this.yaw - opts.carHeading, 1));
        if (this.carTimer <= 0 && diff > 0.001) {
          this.yaw = lerpAngle(this.yaw, opts.carHeading, Math.min(1, dt * (opts.speed > 4 ? 3.2 : 1.2)));
        }
      }
      wantDist = CAMERA.carDistance;
      height = CAMERA.carHeight;
      this.pitch += (-0.2 - this.pitch) * Math.min(1, dt * 1.5);
    } else {
      wantDist = CAMERA.distance;
      height = CAMERA.height;
    }

    this.target.set(focus.x, focus.y + height - (opts.crouch ? 0.45 : 0), focus.z);
    const shoulder = mode === 'foot' ? CAMERA.shoulder * (0.35 + this.aim * 0.65) : 0;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    this.target.x += rx * shoulder;
    this.target.z += rz * shoulder;

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dx = Math.sin(this.yaw) * cp, dy = -sp, dz = Math.cos(this.yaw) * cp;

    // Keep the camera out of walls and the ground.
    this.from.copy(this.target);
    this.to.set(this.target.x + dx * wantDist, this.target.y + dy * wantDist, this.target.z + dz * wantDist);
    let max = wantDist;
    const hit = this.physics.raycastStatic(this.from, this.to);
    if (hit) max = Math.max(0.6, hit.distance - 0.35);
    this.dist = max < this.dist ? max : Math.min(max, this.dist + dt * 6);

    const cam = this.camera;
    cam.position.set(this.target.x + dx * this.dist, Math.max(0.45, this.target.y + dy * this.dist), this.target.z + dz * this.dist);
    if (this.shake > 0.001) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.max(0, 1 - dt * 6);
    }
    cam.lookAt(this.target.x - dx * 6, this.target.y - dy * 6, this.target.z - dz * 6);

    const fov = THREE.MathUtils.lerp(CAMERA.fov, CAMERA.aimFov, this.aim) + (opts.fovBoost || 0);
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 8); cam.updateProjectionMatrix(); }
  }
}
