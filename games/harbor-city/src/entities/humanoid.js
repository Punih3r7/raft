// A low-poly humanoid made of boxes and a head sphere, with swinging limbs.
// Used for the player, pedestrians and police officers. The geometry is shared
// between instances; only materials and Object3Ds are per-instance.

import * as THREE from 'three';

const GEO = {};
function geos() {
  if (GEO.ready) return GEO;
  GEO.torso = new THREE.BoxGeometry(0.46, 0.62, 0.26);
  GEO.head = new THREE.SphereGeometry(0.15, 10, 8);
  GEO.limb = new THREE.BoxGeometry(0.14, 0.56, 0.14);
  GEO.limb.translate(0, -0.28, 0);
  GEO.gun = new THREE.BoxGeometry(0.06, 0.1, 0.3);
  GEO.ready = true;
  return GEO;
}

const SKIN = [0xe8b796, 0xc98d6a, 0x8d5a3b, 0xf1c9a8];
const TOPS = [0x2d5d8f, 0x8f2d3a, 0x3a7d52, 0xd9d2c0, 0x444a52, 0x9a6a2f, 0x5b3f8a, 0x1f8a8a];
const BOTTOMS = [0x23272e, 0x38424f, 0x4a3b2c, 0x2b2f45];

export const OUTFITS = {
  player: { skin: 0xe8b796, top: 0x2f6f9f, bottom: 0x23272e, hair: 0x1c1712 },
  police: { skin: 0xd9a987, top: 0x1b2a44, bottom: 0x12161f, hair: 0x101216, cap: true },
};

export function randomOutfit(rnd) {
  return { skin: rnd.pick(SKIN), top: rnd.pick(TOPS), bottom: rnd.pick(BOTTOMS), hair: rnd.pick([0x1c1712, 0x5a3b22, 0xb08a4a, 0x2b2b2b]) };
}

export class Humanoid {
  constructor(outfit = OUTFITS.player, scale = 1) {
    const g = geos();
    const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
    this.materials = {
      skin: mat(outfit.skin), top: mat(outfit.top), bottom: mat(outfit.bottom), hair: mat(outfit.hair),
    };
    this.root = new THREE.Group();
    this.root.scale.setScalar(scale);

    this.torso = new THREE.Mesh(g.torso, this.materials.top);
    this.torso.position.y = 1.12;
    this.torso.castShadow = true;

    this.head = new THREE.Mesh(g.head, this.materials.skin);
    this.head.position.y = 1.6;
    this.head.castShadow = true;
    const hair = new THREE.Mesh(g.head, this.materials.hair);
    hair.scale.set(1.06, 0.72, 1.06);
    hair.position.y = 0.05;
    this.head.add(hair);
    if (outfit.cap) {
      const cap = new THREE.Mesh(g.torso, this.materials.top);
      cap.scale.set(0.42, 0.12, 0.44);
      cap.position.set(0, 0.15, 0.03);
      this.head.add(cap);
    }

    const limb = (m, x, y) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      const mesh = new THREE.Mesh(g.limb, m);
      mesh.castShadow = true;
      pivot.add(mesh);
      this.root.add(pivot);
      return pivot;
    };
    this.armL = limb(this.materials.top, -0.31, 1.4);
    this.armR = limb(this.materials.top, 0.31, 1.4);
    this.legL = limb(this.materials.bottom, -0.13, 0.82);
    this.legR = limb(this.materials.bottom, 0.13, 0.82);

    this.gun = new THREE.Mesh(g.gun, new THREE.MeshLambertMaterial({ color: 0x16181c }));
    this.gun.position.set(0, -0.5, 0.14);
    this.gun.visible = false;
    this.armR.add(this.gun);

    this.root.add(this.torso, this.head);
    this.phase = Math.random() * 6;
    this.aim = 0;      // 0..1 blend into the aiming pose
  }

  // speed: horizontal speed in m/s. dt in seconds.
  animate(dt, speed, airborne = false) {
    const rate = Math.min(1, speed / 6);
    this.phase += dt * (4 + speed * 1.6);
    const swing = Math.sin(this.phase) * (0.15 + rate * 0.85);
    if (airborne) {
      this.legL.rotation.x = -0.5; this.legR.rotation.x = 0.35;
      this.armL.rotation.x = -0.9; this.armR.rotation.x = -0.9;
    } else {
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.armL.rotation.x = -swing * 0.8;
      this.armR.rotation.x = swing * 0.8 * (1 - this.aim) - this.aim * Math.PI / 2;
    }
    this.torso.position.y = 1.12 + Math.abs(Math.cos(this.phase)) * 0.035 * rate;
    this.armR.rotation.z = this.aim * 0.02;
  }

  setGun(visible) { this.gun.visible = visible; }

  dispose() {
    for (const m of Object.values(this.materials)) m.dispose();
    this.gun.material.dispose();
  }
}

export function disposeHumanoidGeometry() {
  if (!GEO.ready) return;
  for (const k of Object.keys(GEO)) if (GEO[k] && GEO[k].dispose) GEO[k].dispose();
  GEO.ready = false;
}
