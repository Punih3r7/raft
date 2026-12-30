// The one mission: "Pick up the package".
//
// Walk into the depot marker and press M (or just stand in it) to start.
// Drive to the pickup, then to the drop-off before the timer runs out. The
// job starts with a two-star wanted level: the police are already looking.

import * as THREE from 'three';
import { MISSION, PLAYER } from '../config.js';
import { formatMoney } from '../core/math.js';

const RADIUS = 5.5;

function ringMesh(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(RADIUS - 0.55, RADIUS, 40), mat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.22;
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(RADIUS - 0.55, RADIUS - 0.55, 14, 28, 1, true), beamMat);
  beam.position.y = 7;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshLambertMaterial({ color: 0xb98b4a }));
  box.position.y = 1.1;
  box.castShadow = true;
  g.add(ring, beam, box);
  g.userData = { box, mat, beamMat };
  return g;
}

export class Mission {
  constructor(game) {
    this.game = game;
    this.state = 'idle';       // idle | pickup | deliver | done
    this.timeLeft = 0;
    this.result = null;
    this.completed = 0;
    this.pickup = game.city.pois.pickup;
    this.drop = game.city.pois.drop;
    this.start = game.city.pois.depot || MISSION.start;

    this.startMarker = ringMesh(0xffd24a);
    this.startMarker.position.set(this.start.x, 0, this.start.z);
    this.startMarker.userData.box.visible = false;
    this.marker = ringMesh(0x4ad1ff);
    this.marker.visible = false;
    game.world.scene.add(this.startMarker, this.marker);
  }

  get active() { return this.state === 'pickup' || this.state === 'deliver'; }
  get target() { return this.state === 'pickup' ? this.pickup : this.state === 'deliver' ? this.drop : this.start; }

  objective() {
    if (this.state === 'idle') return 'Go to the depot marker (yellow) and press M to start the job.';
    if (this.state === 'pickup') return `Pick up the package — ${Math.ceil(this.timeLeft)}s left.`;
    if (this.state === 'deliver') return `Deliver the package to the drop-off — ${Math.ceil(this.timeLeft)}s left.`;
    return '';
  }

  begin() {
    if (this.state !== 'idle') return;
    this.state = 'pickup';
    this.timeLeft = MISSION.timeLimit;
    this.startMarker.visible = false;
    this.marker.visible = true;
    this.marker.position.set(this.pickup.x, 0, this.pickup.z);
    this.game.wanted.setStars(Math.max(this.game.wanted.stars, MISSION.stars));
    this.game.toast('Pick up the package');
    this.game.audio?.pickup();
  }

  fail(reason) {
    if (!this.active) return;
    this.state = 'idle';
    this.marker.visible = false;
    this.startMarker.visible = true;
    this.game.audio?.fail();
    this.game.toast(`Mission failed: ${reason}`, 4);
  }

  update(dt) {
    const game = this.game;
    const p = game.player;
    const pos = p.inCar ? p.inCar.body.position : p.position;
    const t = this.target;
    const d = Math.hypot(pos.x - t.x, pos.z - t.z);

    // Marker animation.
    for (const m of [this.startMarker, this.marker]) {
      if (!m.visible) continue;
      m.userData.box.rotation.y += dt * 1.6;
      m.userData.box.position.y = 1.1 + Math.sin(performance.now() / 400) * 0.15;
    }

    if (p.dead) { if (this.active) this.fail('you were wasted'); return; }

    if (this.state === 'idle') {
      const near = Math.hypot(pos.x - this.start.x, pos.z - this.start.z) < RADIUS;
      game.setPrompt(near ? 'Press M to start: Pick up the package' : '');
      if (near && game.input.wasPressed('KeyM')) this.begin();
      return;
    }

    this.timeLeft -= dt;
    if (this.timeLeft <= 0) { this.fail('out of time'); return; }
    game.setPrompt('');

    if (d < RADIUS + (p.inCar ? 1.5 : 0)) {
      if (this.state === 'pickup') {
        this.state = 'deliver';
        this.marker.position.set(this.drop.x, 0, this.drop.z);
        this.marker.userData.mat.color.setHex(0x7dff6a);
        this.marker.userData.beamMat.color.setHex(0x7dff6a);
        game.audio?.pickup();
        game.toast('Package secured. Deliver it.');
      } else {
        this.state = 'done';
        this.completed++;
        this.marker.visible = false;
        p.cash += MISSION.reward;
        game.wanted.clear();
        game.audio?.missionPassed();
        game.showPassed(`Package delivered. ${formatMoney(MISSION.reward)}`);
        this.state = 'idle';
        this.startMarker.visible = true;
      }
    }
  }
}

export { PLAYER };
