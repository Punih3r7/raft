// Wanted level: heat, stars, visibility and the lose-the-cops timer.
//
// Crimes add heat. Stars are heat thresholds. While any police unit or
// officer can see the player the heat holds; out of sight for WANTED.loseAfter
// seconds the stars drop, and heat decays once nobody has seen anything.

import { WANTED } from '../config.js';
import { clamp } from '../core/math.js';

export class Wanted {
  constructor(game) {
    this.game = game;
    this.heat = 0;
    this.stars = 0;
    this.unseen = 0;
    this.seen = false;
    this.lastSeen = { x: 0, z: 0 };
    this.bustedTimer = 0;
  }

  crime(kind) {
    const amount = WANTED.crimes[kind];
    if (!amount) return;
    this.addHeat(amount);
  }

  addHeat(amount) {
    const before = this.stars;
    this.heat = Math.min(WANTED.thresholds[4] + 40, this.heat + amount);
    this.stars = this.starsFor(this.heat);
    this.unseen = 0;
    if (this.stars > before) {
      this.game.audio?.wantedUp();
      this.game.onWantedChanged?.(this.stars, before);
    }
  }

  // Jump straight to a star level (used by the mission and the tests).
  setStars(n) {
    const before = this.stars;
    this.stars = clamp(n, 0, 5);
    this.heat = this.stars === 0 ? 0 : WANTED.thresholds[this.stars - 1];
    this.unseen = 0;
    if (this.stars > before) this.game.audio?.wantedUp();
    if (this.stars !== before) this.game.onWantedChanged?.(this.stars, before);
  }

  starsFor(heat) {
    let s = 0;
    for (let i = 0; i < WANTED.thresholds.length; i++) if (heat >= WANTED.thresholds[i]) s = i + 1;
    return s;
  }

  // Report whether anyone can see the player right now.
  updateVisibility(seen, x, z) {
    this.seen = seen;
    if (seen) {
      this.unseen = 0;
      this.lastSeen.x = x;
      this.lastSeen.z = z;
    }
  }

  clear() {
    const before = this.stars;
    this.heat = 0;
    this.stars = 0;
    this.unseen = 0;
    this.bustedTimer = 0;
    if (before) this.game.onWantedChanged?.(0, before);
  }

  update(dt) {
    if (this.stars === 0) { this.heat = Math.max(0, this.heat - dt * 2); return; }
    if (this.seen) {
      this.unseen = 0;
    } else {
      this.unseen += dt;
      if (this.unseen >= WANTED.loseAfter) {
        const before = this.stars;
        this.unseen = 0;
        // Drop the heat to just below the current star's threshold.
        const floor = this.stars > 1 ? WANTED.thresholds[this.stars - 2] : 0;
        this.heat = floor;
        this.stars = this.starsFor(this.heat);
        this.game.onWantedChanged?.(this.stars, before);
        return;
      }
    }
    if (!this.seen) this.heat = Math.max(WANTED.thresholds[Math.max(0, this.stars - 1)] - 0.01, this.heat - WANTED.decay * dt);
  }
}
