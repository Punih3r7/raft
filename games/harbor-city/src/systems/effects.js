// Particles: smoke, fire, sparks, muzzle flashes, blood, explosion debris.
// One pooled Points cloud per blend mode; nothing is allocated while playing.

import * as THREE from 'three';
import { blobTexture } from '../core/assets.js';

const MAX = 700;

class Pool {
  constructor(scene, texture, additive) {
    this.n = MAX;
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 4);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.max = new Float32Array(MAX);
    this.size = new Float32Array(MAX);
    this.grow = new Float32Array(MAX);
    this.grav = new Float32Array(MAX);
    this.base = new Float32Array(MAX * 3);
    this.cursor = 0;
    this.alive = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    geo.setAttribute('psize', new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: texture }, scale: { value: 600 } },
      vertexShader: `
        attribute float psize; attribute vec4 color; varying vec4 vColor; uniform float scale;
        void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = psize * scale / max(1.0, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `
        uniform sampler2D map; varying vec4 vColor;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vColor.rgb, vColor.a * t.a); }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, grav = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.max[i] = life; this.size[i] = size; this.grow[i] = grow; this.grav[i] = grav;
    this.base[i * 3] = r; this.base[i * 3 + 1] = g; this.base[i * 3 + 2] = b;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = a;
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { if (this.col[i * 4 + 3] !== 0) this.col[i * 4 + 3] = 0; continue; }
      this.life[i] -= dt;
      alive++;
      this.vel[i * 3 + 1] += this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.05 && this.grav[i] < 0) { this.pos[i * 3 + 1] = 0.05; this.vel[i * 3 + 1] *= -0.3; }
      this.size[i] += this.grow[i] * dt;
      const t = Math.max(0, this.life[i] / this.max[i]);
      this.col[i * 4 + 3] = t;
    }
    this.alive = alive;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.psize.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.points.parent?.remove(this.points);
  }
}

export class Effects {
  constructor(scene, quality) {
    const tex = blobTexture();
    this.scale = quality.particles;
    this.normal = new Pool(scene, tex, false);
    this.additive = new Pool(scene, tex, true);
    this.acc = new Map();
  }

  get count() { return this.normal.alive + this.additive.alive; }

  // Smoke / fire from a car bonnet, rate-limited per car.
  carSmoke(car, fire) {
    const key = car;
    let t = this.acc.get(key) || 0;
    t += 1 / 60;
    if (t < 0.06 / this.scale) return;
    this.acc.set(key, t + 0);
    this.acc.set(key, 0);
    const f = car.forward();
    const p = car.body.position;
    const x = p.x + f.x * car.cfg.l * 0.38, y = p.y + car.cfg.h * 0.42, z = p.z + f.z * car.cfg.l * 0.38;
    if (fire) {
      this.additive.spawn(x + rnd(0.3), y, z + rnd(0.3), rnd(0.4), 2.2 + rnd(0.8), rnd(0.4), 0.45, 1.3, 1.6, 1, 0.55, 0.15, 0.85);
      this.normal.spawn(x, y + 0.5, z, rnd(0.4), 2.6, rnd(0.4), 1.6, 1.6, 2.4, 0.12, 0.12, 0.12, 0.6);
    } else {
      this.normal.spawn(x, y, z, rnd(0.3), 1.6, rnd(0.3), 1.3, 1.0, 1.8, 0.35, 0.35, 0.37, 0.5);
    }
  }

  smoke(x, y, z) {
    this.normal.spawn(x, y, z, rnd(0.4), 1.4 + rnd(0.5), rnd(0.4), 1.2, 0.9, 1.6, 0.3, 0.3, 0.32, 0.55);
  }

  muzzle(x, y, z, dx, dy, dz) {
    this.additive.spawn(x + dx * 0.3, y + dy * 0.3, z + dz * 0.3, dx * 3, dy * 3, dz * 3, 0.06, 1.5, -6, 1, 0.85, 0.45, 1);
    this.normal.spawn(x + dx * 0.5, y + dy * 0.5, z + dz * 0.5, dx, 0.6, dz, 0.5, 0.5, 1.2, 0.6, 0.6, 0.6, 0.3);
  }

  sparks(x, y, z, n = 6) {
    for (let i = 0; i < n * this.scale; i++) {
      this.additive.spawn(x, y, z, rnd(5), 1 + Math.random() * 4, rnd(5), 0.35 + Math.random() * 0.3, 0.35, -0.4, 1, 0.8, 0.35, 1, -14);
    }
  }

  dust(x, y, z, n = 1) {
    for (let i = 0; i < n * this.scale; i++) {
      this.normal.spawn(x + rnd(0.5), y, z + rnd(0.5), rnd(0.8), 0.5, rnd(0.8), 0.7, 0.8, 2.2, 0.75, 0.75, 0.75, 0.28);
    }
  }

  blood(x, y, z) {
    for (let i = 0; i < 6 * this.scale; i++) {
      this.normal.spawn(x, y, z, rnd(2), Math.random() * 2.4, rnd(2), 0.5, 0.3, -0.2, 0.55, 0.03, 0.03, 0.9, -12);
    }
  }

  explosion(x, y, z) {
    for (let i = 0; i < 26 * this.scale; i++) {
      this.additive.spawn(x + rnd(1.2), y + rnd(0.8), z + rnd(1.2), rnd(9), 2 + Math.random() * 7, rnd(9), 0.6 + Math.random() * 0.5, 3.2, 5, 1, 0.5 + Math.random() * 0.3, 0.12, 0.9);
    }
    for (let i = 0; i < 20 * this.scale; i++) {
      this.normal.spawn(x + rnd(1.5), y + rnd(1), z + rnd(1.5), rnd(5), 2 + Math.random() * 4, rnd(5), 2.2 + Math.random(), 3, 4, 0.13, 0.12, 0.12, 0.75);
    }
    for (let i = 0; i < 14 * this.scale; i++) {
      this.additive.spawn(x, y, z, rnd(14), 4 + Math.random() * 10, rnd(14), 1.2, 0.4, -0.2, 1, 0.7, 0.3, 1, -18);
    }
  }

  update(dt) {
    this.normal.update(dt);
    this.additive.update(dt);
  }

  dispose() {
    this.normal.dispose();
    this.additive.dispose();
  }
}

function rnd(s) { return (Math.random() - 0.5) * 2 * s; }
