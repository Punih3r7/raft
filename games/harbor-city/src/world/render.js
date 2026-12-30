// Turns the plain city data into three.js objects: instanced buildings with a
// procedural window shader, roads, pavements, water, sky dome, fog, street
// lights and a six-minute day/night cycle.
//
// Everything here is created once and disposed in dispose(); nothing is
// allocated per frame.

import * as THREE from 'three';
import { GRID, HARBOR, TIME } from '../config.js';
import { HALF, SHORE, roadAt, PITCH } from './city.js';

const C = {
  asphalt: 0x2a2d32,
  pave: 0x8c9095,
  grass: 0x4a7a3d,
  plaza: 0xb9ad9a,
  quay: 0x777b80,
  wall: 0x9b9da1,
  mark: 0xcfcfc6,
  water: 0x1d4e6b,
  trunk: 0x4d3a2b,
  leaf: 0x3d6f35,
};

const SKY = {
  dayTop: new THREE.Color(0x3f7fd0),
  dayHorizon: new THREE.Color(0xb9d6ee),
  duskTop: new THREE.Color(0x27375f),
  duskHorizon: new THREE.Color(0xe08a55),
  nightTop: new THREE.Color(0x05070f),
  nightHorizon: new THREE.Color(0x121a2c),
};

function makeDummy() {
  return new THREE.Object3D();
}

// Adds a world-position varying to a built-in material.
function withWorldPos(material, patch) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        vWPos = (modelMatrix * wp4).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch}`);
  };
  return material;
}

export class WorldRender {
  constructor(canvas, city, quality) {
    this.city = city;
    this.canvas = canvas;
    this.disposables = [];
    this.night = 0;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x0b0f14);
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xb9d6ee, 40, quality.fogFar);

    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.25, 3200);
    this.camera.position.set(0, 40, 0);

    this.uNight = { value: 0 };
    this.uTime = { value: 0 };

    this.buildLights(quality);
    this.buildSky();
    this.buildGround();
    this.buildBuildings();
    this.buildStreetFurniture();
    this.buildWater();

    this.applyQuality(quality);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  buildLights(quality) {
    this.hemi = new THREE.HemisphereLight(0xcfe4ff, 0x4a4f55, 1.0);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
    this.sun.castShadow = quality.shadows;
    const s = this.sun.shadow;
    s.mapSize.set(quality.shadowSize || 512, quality.shadowSize || 512);
    s.camera.near = 1;
    s.camera.far = 420;
    s.camera.left = -95; s.camera.right = 95; s.camera.top = 95; s.camera.bottom = -95;
    s.bias = -0.0006;
    s.normalBias = 0.05;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // One real spotlight, shared by whichever car the player is driving.
    this.headlight = new THREE.SpotLight(0xfff0cf, 0, 70, 0.55, 0.6, 1.4);
    this.headlight.castShadow = false;
    this.scene.add(this.headlight, this.headlight.target);
    this.sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  }

  buildSky() {
    const mat = this.track(new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uNight: this.uNight,
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uNight;
        varying vec3 vDir;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        void main(){
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 col = mix(uHorizon, uTop, pow(h, 0.5));
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (pow(s, 900.0) * 6.0 + pow(s, 14.0) * 0.22) * (1.0 - uNight * 0.7);
          // stars
          vec2 g = floor(d.xz / max(0.15, abs(d.y) + 0.35) * 90.0);
          float star = step(0.9965, h21(g)) * smoothstep(0.05, 0.5, d.y);
          col += vec3(star) * uNight * 0.9;
          col = mix(col, uHorizon * 0.55, smoothstep(0.0, -0.25, d.y));
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
    this.sky = new THREE.Mesh(this.track(new THREE.SphereGeometry(2600, 24, 14)), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  buildGround() {
    const slabs = [];   // {x,y,z,sx,sy,sz,color}
    const box = (x, z, sx, sz, h, color, y = 0) => slabs.push({ x, z, sx, sz, h, color, y });
    const N = GRID.blocks;
    const lot = GRID.block - GRID.sidewalk * 2;

    for (const b of this.city.blocks) {
      box(b.cx, b.cz, GRID.block, GRID.block, 0.16, C.pave);
      if (b.kind === 'park') box(b.cx, b.cz, lot, lot, 0.02, C.grass, 0.16);
      else if (b.kind === 'plaza') box(b.cx, b.cz, lot, lot, 0.02, C.plaza, 0.16);
      else if (b.kind === 'depot') box(b.cx, b.cz, lot, lot, 0.02, C.quay, 0.16);
    }

    // Promenade (W/N/E) and quay (S) strips between the outer road and the seawall.
    const w = SHORE.west, e = SHORE.east, n = SHORE.north, s = SHORE.south;
    box((w + e) / 2, (n - HALF) / 2, e - w, HALF - n, 0.16, C.quay);
    box((w + e) / 2, (s + HALF) / 2, e - w, s - HALF, 0.16, C.quay);
    box((w - HALF) / 2, 0, HALF - w, 2 * HALF, 0.16, C.quay);
    box((e + HALF) / 2, 0, e - HALF, 2 * HALF, 0.16, C.quay);

    // Island: inner yard and outer aprons.
    const I = HARBOR;
    const ix = (I.islandMinX + I.islandMaxX) / 2, iz = (I.islandMinZ + I.islandMaxZ) / 2;
    const iw = I.islandMaxX - I.islandMinX, id = I.islandMaxZ - I.islandMinZ;
    box(ix, iz, iw, id, 0.02, C.quay, 0);
    const half = GRID.road / 2;
    box(ix, iz, (I.loopMaxX - I.loopMinX) - GRID.road, (I.loopMaxZ - I.loopMinZ) - GRID.road, 0.03, C.pave, 0.02);
    void half;

    const slabGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    const slabMat = this.track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const mesh = new THREE.InstancedMesh(slabGeo, slabMat, slabs.length);
    const d = makeDummy();
    const col = new THREE.Color();
    slabs.forEach((sl, i) => {
      d.position.set(sl.x, sl.y + sl.h / 2, sl.z);
      d.scale.set(sl.sx, sl.h, sl.sz);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      mesh.setColorAt(i, col.setHex(sl.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    // Base land (asphalt), bridge deck and island base.
    const landMat = this.track(new THREE.MeshLambertMaterial({ color: C.asphalt }));
    const land = new THREE.Mesh(this.track(new THREE.BoxGeometry(e - w, 2, s - n)), landMat);
    land.position.set((w + e) / 2, -1, (n + s) / 2);
    land.receiveShadow = true;
    this.scene.add(land);

    const deckLen = I.islandMinZ - s;
    const deck = new THREE.Mesh(this.track(new THREE.BoxGeometry(I.bridgeWidth, 1.2, deckLen)), landMat);
    deck.position.set(I.bridgeX, -0.6, s + deckLen / 2);
    deck.receiveShadow = true;
    this.scene.add(deck);

    const island = new THREE.Mesh(this.track(new THREE.BoxGeometry(iw, 2, id)), landMat);
    island.position.set(ix, -1, iz);
    island.receiveShadow = true;
    this.scene.add(island);

    // Seawalls and bridge railings (visual; collision walls are taller).
    const wallMat = this.track(new THREE.MeshLambertMaterial({ color: C.wall }));
    const walls = [];
    const wall = (x0, z0, x1, z1, h = GRID.seawall) => walls.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, sx: Math.abs(x1 - x0) + 0.6, sz: Math.abs(z1 - z0) + 0.6, h });
    wall(w, n, w, s); wall(e, n, e, s); wall(w, n, e, n);
    const bh = I.bridgeWidth / 2;
    wall(w, s, -bh, s); wall(bh, s, e, s);
    wall(-bh, s, -bh, I.islandMinZ, 1.0); wall(bh, s, bh, I.islandMinZ, 1.0);
    wall(I.islandMinX, I.islandMinZ, I.islandMinX, I.islandMaxZ);
    wall(I.islandMaxX, I.islandMinZ, I.islandMaxX, I.islandMaxZ);
    wall(I.islandMinX, I.islandMaxZ, I.islandMaxX, I.islandMaxZ);
    wall(I.islandMinX, I.islandMinZ, -bh, I.islandMinZ); wall(bh, I.islandMinZ, I.islandMaxX, I.islandMinZ);
    const wallMesh = new THREE.InstancedMesh(this.track(new THREE.BoxGeometry(1, 1, 1)), wallMat, walls.length);
    walls.forEach((wl, i) => {
      d.position.set(wl.x, wl.h / 2, wl.z);
      d.scale.set(wl.sx, wl.h, wl.sz);
      d.updateMatrix();
      wallMesh.setMatrixAt(i, d.matrix);
    });
    wallMesh.castShadow = true;
    wallMesh.frustumCulled = false;
    this.scene.add(wallMesh);

    // Lane dashes on the centre line of every road segment.
    const marks = [];
    for (let i = 0; i <= N; i++) {
      const p = roadAt(i);
      for (let k = 0; k < N; k++) {
        const a = roadAt(k) + GRID.road / 2 + 4;
        const b = roadAt(k + 1) - GRID.road / 2 - 4;
        for (let t = a; t < b - 2; t += 6.5) {
          marks.push({ x: t + 1.5, z: p, rot: Math.PI / 2 });
          marks.push({ x: p, z: t + 1.5, rot: 0 });
        }
      }
    }
    const markMesh = new THREE.InstancedMesh(
      this.track(new THREE.BoxGeometry(0.22, 0.02, 3)),
      this.track(new THREE.MeshLambertMaterial({ color: C.mark })), marks.length);
    marks.forEach((m, i) => {
      d.position.set(m.x, 0.015, m.z);
      d.rotation.set(0, m.rot, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      markMesh.setMatrixAt(i, d.matrix);
    });
    markMesh.frustumCulled = false;
    markMesh.receiveShadow = true;
    this.scene.add(markMesh);
    this.pitch = PITCH;
  }

  buildBuildings() {
    const list = this.city.buildings;
    const geo = this.track(new THREE.BoxGeometry(1, 1, 1));
    geo.translate(0, 0.5, 0);
    const mat = this.track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const uNight = this.uNight;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = uNight;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWPos; varying vec3 vObjN; flat varying float vSeed;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 wp4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp4 = instanceMatrix * wp4;
            vSeed = floor(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
          #else
            vSeed = 0.0;
          #endif
          vWPos = (modelMatrix * wp4).xyz;
          vObjN = normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWPos; varying vec3 vObjN; flat varying float vSeed; uniform float uNight;
          float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 an = abs(vObjN);
          vec2 fuv = an.x > 0.5 ? vec2(vWPos.z, vWPos.y) : vec2(vWPos.x, vWPos.y);
          vec2 cell = floor(fuv / vec2(3.2, 3.4));
          vec2 f = fract(fuv / vec2(3.2, 3.4));
          float wallMask = step(an.y, 0.5) * step(0.6, vWPos.y);
          float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.24, f.y) * step(f.y, 0.78) * wallMask;
          vec3 glass = mix(vec3(0.09, 0.12, 0.16), vec3(0.32, 0.42, 0.52), 0.3);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.85);
          if (an.y > 0.5) diffuseColor.rgb *= 0.6;
          float rnd = h21(cell + vSeed);
          float lit = step(rnd, 0.4 * uNight) * win;
          vec3 warm = mix(vec3(1.0, 0.8, 0.48), vec3(0.72, 0.86, 1.0), step(0.72, h21(cell * 1.7 + vSeed)));
          vec3 winGlow = warm * lit * 1.25;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += winGlow;`);
    };

    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    const d = makeDummy();
    const col = new THREE.Color();
    list.forEach((b, i) => {
      d.position.set(b.x, 0, b.z);
      d.scale.set(b.w, b.h, b.d);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      mesh.setColorAt(i, col.setHex(b.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.buildingMesh = mesh;
  }

  buildStreetFurniture() {
    const d = makeDummy();
    const lamps = this.city.lamps;
    const poleGeo = this.track(new THREE.BoxGeometry(0.18, 1, 0.18));
    poleGeo.translate(0, 0.5, 0);
    const poleMat = this.track(new THREE.MeshLambertMaterial({ color: 0x2c3036 }));
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length);
    const armGeo = this.track(new THREE.BoxGeometry(1, 0.12, 0.14));
    const arms = new THREE.InstancedMesh(armGeo, poleMat, lamps.length);
    const bulbGeo = this.track(new THREE.BoxGeometry(0.5, 0.14, 0.3));
    this.bulbMat = this.track(new THREE.MeshBasicMaterial({ color: 0x555555, fog: true }));
    const bulbs = new THREE.InstancedMesh(bulbGeo, this.bulbMat, lamps.length);
    const poolGeo = this.track(new THREE.CircleGeometry(7.5, 20));
    poolGeo.rotateX(-Math.PI / 2);
    this.poolMat = this.track(new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
    }));
    const pools = new THREE.InstancedMesh(poolGeo, this.poolMat, lamps.length);

    lamps.forEach((l, i) => {
      const len = Math.hypot(l.dx, l.dz) || 1;
      const ax = l.dx / len, az = l.dz / len;
      d.rotation.set(0, Math.atan2(-az, ax), 0);
      d.scale.set(1, l.h, 1);
      d.position.set(l.x, 0, l.z);
      d.updateMatrix();
      poles.setMatrixAt(i, d.matrix);
      d.scale.set(2.4, 1, 1);
      d.position.set(l.x + ax * 1.2, l.h, l.z + az * 1.2);
      d.updateMatrix();
      arms.setMatrixAt(i, d.matrix);
      d.scale.set(1, 1, 1);
      d.position.set(l.x + ax * 2.3, l.h - 0.12, l.z + az * 2.3);
      d.updateMatrix();
      bulbs.setMatrixAt(i, d.matrix);
      d.rotation.set(0, 0, 0);
      d.position.set(l.x + ax * 2.3, 0.2, l.z + az * 2.3);
      d.updateMatrix();
      pools.setMatrixAt(i, d.matrix);
    });
    for (const m of [poles, arms, bulbs, pools]) { m.frustumCulled = false; this.scene.add(m); }
    poles.castShadow = true;
    pools.renderOrder = 2;

    // Trees.
    const trees = this.city.trees;
    if (trees.length) {
      const trunkGeo = this.track(new THREE.CylinderGeometry(0.22, 0.3, 1, 6));
      trunkGeo.translate(0, 0.5, 0);
      const trunks = new THREE.InstancedMesh(trunkGeo, this.track(new THREE.MeshLambertMaterial({ color: C.trunk })), trees.length);
      const leafGeo = this.track(new THREE.IcosahedronGeometry(1, 0));
      const leaves = new THREE.InstancedMesh(leafGeo, this.track(new THREE.MeshLambertMaterial({ color: C.leaf, flatShading: true })), trees.length);
      trees.forEach((t, i) => {
        d.rotation.set(0, i, 0);
        d.position.set(t.x, 0.16, t.z);
        d.scale.set(1, t.h * 0.45, 1);
        d.updateMatrix();
        trunks.setMatrixAt(i, d.matrix);
        d.position.set(t.x, t.h - t.r * 0.8, t.z);
        d.scale.set(t.r, t.r * 0.9, t.r);
        d.updateMatrix();
        leaves.setMatrixAt(i, d.matrix);
      });
      trunks.castShadow = true;
      leaves.castShadow = true;
      trunks.frustumCulled = false;
      leaves.frustumCulled = false;
      this.scene.add(trunks, leaves);
    }
  }

  buildWater() {
    const geo = this.track(new THREE.PlaneGeometry(7000, 7000, 1, 1));
    geo.rotateX(-Math.PI / 2);
    const mat = this.track(new THREE.MeshLambertMaterial({ color: C.water }));
    const uTime = this.uTime;
    withWorldPos(mat, `
      float w = sin(vWPos.x * 0.09 + uTime * 1.3) * sin(vWPos.z * 0.11 - uTime * 1.1);
      float w2 = sin((vWPos.x + vWPos.z) * 0.31 + uTime * 2.1);
      diffuseColor.rgb *= 0.82 + 0.14 * w + 0.06 * w2;`);
    mat.onBeforeCompile = ((prev) => (shader) => {
      prev(shader);
      shader.uniforms.uTime = uTime;
      shader.fragmentShader = shader.fragmentShader.replace('varying vec3 vWPos;', 'varying vec3 vWPos;\nuniform float uTime;');
    })(mat.onBeforeCompile);
    const water = new THREE.Mesh(geo, mat);
    water.position.y = -1.6;
    this.scene.add(water);
    this.water = water;
  }

  applyQuality(q) {
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * q.pixelRatio);
    this.scene.fog.far = q.fogFar;
    this.scene.fog.near = q.fogFar * 0.09;
    this.sun.castShadow = q.shadows;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    if (q.shadows && this.sun.shadow.mapSize.x !== q.shadowSize) {
      this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // hour: 0..24. focus: where the player is, so shadows and the sky follow.
  update(dt, hour, focus) {
    this.uTime.value += dt;
    const phase = ((hour - 6) / 12) * Math.PI; // sunrise 06:00, sunset 18:00
    const elev = Math.sin(phase);              // 1 at noon, -1 at midnight
    const night = THREE.MathUtils.clamp(-elev * 2.2 + 0.15, 0, 1);
    const dusk = Math.pow(1 - Math.min(1, Math.abs(elev) * 2.4), 2);
    this.night = night;
    this.uNight.value = night;

    this.sunDir.set(Math.cos(phase) * 0.75, Math.max(0.12, Math.abs(elev)), 0.35).normalize();
    if (elev < 0) this.sunDir.set(-Math.cos(phase) * 0.6, 0.55, -0.3).normalize(); // moonlight

    const top = SKY.dayTop.clone().lerp(SKY.duskTop, dusk).lerp(SKY.nightTop, night);
    const hor = SKY.dayHorizon.clone().lerp(SKY.duskHorizon, dusk).lerp(SKY.nightHorizon, night);
    const u = this.sky.material.uniforms;
    u.uTop.value.copy(top);
    u.uHorizon.value.copy(hor);
    u.uSunDir.value.copy(this.sunDir);
    this.scene.fog.color.copy(hor);
    this.renderer.setClearColor(hor);

    const dayLight = Math.max(0, elev);
    this.sun.intensity = THREE.MathUtils.lerp(0.55, 2.3, dayLight) * (1 - night * 0.35);
    if (night > 0.5) this.sun.color.setRGB(0.62, 0.72, 1.0); // moonlight
    else this.sun.color.setRGB(1, 0.95 - dusk * 0.35, 0.88 - dusk * 0.55);
    this.hemi.intensity = THREE.MathUtils.lerp(0.62, 1.0, dayLight);
    this.hemi.color.copy(top).lerp(new THREE.Color(0xffffff), 0.45);

    this.bulbMat.color.setRGB(0.33 + night * 0.67, 0.33 + night * 0.52, 0.33 + night * 0.3);
    this.poolMat.opacity = night * 0.22;

    this.sun.position.copy(focus).addScaledVector(this.sunDir, 190);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    this.sky.position.copy(this.camera.position);

    // Headlights: a real light when the player drives with them on.
    const car = this.litCar;
    if (car && car.lightsOn && !car.destroyed) {
      const p = car.body.position;
      const f = car.forward();
      this.headlight.intensity = 260;
      this.headlight.position.set(p.x + f.x * 2, p.y + 0.4, p.z + f.z * 2);
      this.headlight.target.position.set(p.x + f.x * 24, 0.2, p.z + f.z * 24);
      this.headlight.target.updateMatrixWorld();
    } else {
      this.headlight.intensity = 0;
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const d of this.disposables) d.dispose?.();
    this.disposables.length = 0;
    this.renderer.dispose();
  }
}

export { TIME };
