// cannon-es world plus every static collider derived from the city data.
//
// The whole world is one flat static box at y = 0 (the visual land, bridge and
// island meshes sit on top of it and the water plane is drawn below it). Cars
// use cannon's RaycastVehicle; a note on why the ground is a box and not an
// infinite plane is in README ("RaycastVehicle and the ground").

import * as CANNON from 'cannon-es';
import { PHYSICS, GRID, HARBOR } from '../config.js';
import { SHORE, HALF, roadAt } from '../world/city.js';

export const GROUP = { STATIC: 1, CAR: 2, PLAYER: 4 };

export class Physics {
  constructor() {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, PHYSICS.gravity, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = false;
    this.world.solver.iterations = 8;

    this.mat = {
      ground: new CANNON.Material('ground'),
      player: new CANNON.Material('player'),
      car: new CANNON.Material('car'),
    };
    this.world.defaultContactMaterial.friction = 0.25;
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.mat.ground, this.mat.player, { friction: 0, restitution: 0 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.mat.player, this.mat.car, { friction: 0, restitution: 0.05 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.mat.car, this.mat.car, { friction: 0.12, restitution: 0.12 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.mat.ground, this.mat.car, { friction: 0.18, restitution: 0.05 }));
  }

  // Static axis-aligned box given its centre and half extents.
  addStaticBox(cx, cy, cz, hx, hy, hz, material = this.mat.ground) {
    const body = new CANNON.Body({
      type: CANNON.Body.STATIC,
      mass: 0,
      material,
      shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
      position: new CANNON.Vec3(cx, cy, cz),
      collisionFilterGroup: GROUP.STATIC,
      collisionFilterMask: GROUP.CAR | GROUP.PLAYER,
    });
    this.world.addBody(body);
    return body;
  }

  buildCityColliders(city) {
    // Ground slab, top face at y = 0.
    this.addStaticBox(0, -1, 0, 3000, 1, 3000);

    for (const b of city.buildings) {
      this.addStaticBox(b.x, b.h / 2, b.z, b.w / 2, b.h / 2, b.d / 2);
    }
    for (const t of city.trees) {
      this.addStaticBox(t.x, 2, t.z, 0.3, 2, 0.3);
    }
    for (const l of city.lamps) {
      this.addStaticBox(l.x, 3, l.z, 0.12, 3, 0.12);
    }

    // Seawalls. The collision wall is taller than the visible one so nothing
    // can be launched into the water.
    const wallH = 6;
    const th = 0.5;
    const span = (x0, z0, x1, z1) => {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      this.addStaticBox(cx, wallH / 2, cz, Math.abs(x1 - x0) / 2 + th, wallH / 2, Math.abs(z1 - z0) / 2 + th);
    };
    span(SHORE.west - th, SHORE.north, SHORE.west - th, SHORE.south);
    span(SHORE.east + th, SHORE.north, SHORE.east + th, SHORE.south);
    span(SHORE.west, SHORE.north - th, SHORE.east, SHORE.north - th);
    const half = HARBOR.bridgeWidth / 2;
    span(SHORE.west, SHORE.south + th, -half, SHORE.south + th);
    span(half, SHORE.south + th, SHORE.east, SHORE.south + th);
    // Bridge railings.
    span(-half - th, SHORE.south, -half - th, HARBOR.islandMinZ);
    span(half + th, SHORE.south, half + th, HARBOR.islandMinZ);
    // Island seawall, open where the bridge lands.
    span(HARBOR.islandMinX - th, HARBOR.islandMinZ, HARBOR.islandMinX - th, HARBOR.islandMaxZ);
    span(HARBOR.islandMaxX + th, HARBOR.islandMinZ, HARBOR.islandMaxX + th, HARBOR.islandMaxZ);
    span(HARBOR.islandMinX, HARBOR.islandMaxZ + th, HARBOR.islandMaxX, HARBOR.islandMaxZ + th);
    span(HARBOR.islandMinX, HARBOR.islandMinZ - th, -half, HARBOR.islandMinZ - th);
    span(half, HARBOR.islandMinZ - th, HARBOR.islandMaxX, HARBOR.islandMinZ - th);
  }

  step(dt) {
    this.world.step(dt);
  }

  // First hit of a ray against buildings, walls and car chassis.
  raycast(from, to) {
    const result = new CANNON.RaycastResult();
    this.world.raycastClosest(from, to, { collisionFilterMask: GROUP.STATIC | GROUP.CAR, skipBackfaces: true }, result);
    if (!result.hasHit) return null;
    return { body: result.body, point: result.hitPointWorld, normal: result.hitNormalWorld, distance: result.distance };
  }

  // Same, but only against static geometry (used to keep the camera out of walls).
  raycastStatic(from, to) {
    const result = new CANNON.RaycastResult();
    this.world.raycastClosest(from, to, { collisionFilterMask: GROUP.STATIC, skipBackfaces: true }, result);
    if (!result.hasHit) return null;
    return { distance: result.distance, point: result.hitPointWorld };
  }
}

export { HALF, roadAt, GRID };
