// Fixed-timestep game loop. Physics and game logic always advance in whole
// 1/60 s steps; rendering runs once per animation frame with the leftover
// time as an interpolation factor. Pausing simply stops consuming time.

import { PHYSICS } from '../config.js';

export class Loop {
  constructor({ update, render }) {
    this.update = update;
    this.render = render;
    this.step = 1 / PHYSICS.hz;
    this.acc = 0;
    this.last = 0;
    this.paused = false;
    this.running = false;
    this.raf = 0;
    this.fps = 0;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.frame = this.frame.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  frame(now) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    if (!this.paused) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= this.step && n < PHYSICS.maxSubSteps) {
        this.update(this.step);
        this.acc -= this.step;
        n++;
      }
      if (n === PHYSICS.maxSubSteps) this.acc = 0; // spiral-of-death guard
    }
    this.render(dt, this.paused ? 0 : this.acc / this.step);
  }
}
