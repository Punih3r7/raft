// Traffic lights. Every junction alternates between two phases with an
// all-red gap in between; the phase is a pure function of time so every car
// and pedestrian agrees on which way is green.
//
// The poles and lamp heads are two InstancedMeshes; only the per-instance
// lamp colour changes during play.

import * as THREE from 'three';
import { TRAFFIC, GRID } from '../config.js';

export class Signals {
  constructor(city, scene) {
    this.city = city;
    this.scene = scene;
    this.cycle = TRAFFIC.signalCycle * 2 + TRAFFIC.allRed * 2;
    this.time = 0;
    this.lamps = [];
    this.build();
  }

  // A per-junction offset keeps neighbouring junctions from being in step.
  phase(node, axis, t = this.time) {
    const off = (node.i * 3 + node.j * 5) % 5;
    const x = (t + off) % this.cycle;
    const green = TRAFFIC.signalCycle, red = TRAFFIC.allRed;
    if (x < green) return axis === 'x' ? 'green' : 'red';
    if (x < green + red) return 'red';
    if (x < green * 2 + red) return axis === 'z' ? 'green' : 'red';
    return 'red';
  }

  // May a car on an edge with the given axis continue into `node`?
  canEnter(node, axis) {
    return this.phase(node, axis) === 'green';
  }

  build() {
    const N = GRID.blocks;
    const nodes = this.city.graph.nodes;
    const d = GRID.road / 2 - 0.8;
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const node = nodes[i * (N + 1) + j];
        if (!node) continue;
        for (const [sx, sz, axis] of [[-1, -1, 'x'], [1, 1, 'x'], [-1, 1, 'z'], [1, -1, 'z']]) {
          this.lamps.push({ node, axis, x: node.x + sx * d, z: node.z + sz * d, state: '' });
        }
      }
    }

    this.poleGeo = new THREE.BoxGeometry(0.28, 6, 0.28);
    this.poleGeo.translate(0, 3, 0);
    this.headGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    this.poleMat = new THREE.MeshLambertMaterial({ color: 0x23262b });
    this.headMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    this.poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, this.lamps.length);
    this.heads = new THREE.InstancedMesh(this.headGeo, this.headMat, this.lamps.length);
    const o = new THREE.Object3D();
    const c = new THREE.Color(0xff2b1c);
    this.lamps.forEach((l, i) => {
      o.position.set(l.x, 0, l.z);
      o.updateMatrix();
      this.poles.setMatrixAt(i, o.matrix);
      o.position.set(l.x, 6.2, l.z);
      o.updateMatrix();
      this.heads.setMatrixAt(i, o.matrix);
      this.heads.setColorAt(i, c);
    });
    this.poles.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    this.poles.frustumCulled = false;
    this.heads.frustumCulled = false;
    this.scene.add(this.poles, this.heads);
  }

  update(dt) {
    this.time += dt;
    const c = new THREE.Color();
    let changed = false;
    for (let i = 0; i < this.lamps.length; i++) {
      const l = this.lamps[i];
      const p = this.phase(l.node, l.axis);
      if (p === l.state) continue;
      l.state = p;
      changed = true;
      this.heads.setColorAt(i, c.setHex(p === 'green' ? 0x1fd14a : 0xff2b1c));
    }
    if (changed && this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.poles, this.heads);
    this.poles.dispose();
    this.heads.dispose();
    this.poleGeo.dispose();
    this.headGeo.dispose();
    this.poleMat.dispose();
    this.headMat.dispose();
  }
}
