// Title screen, pause menu, controls overlay, the Wasted / Mission passed
// screens, and the quality + mute settings.

import { SEED } from '../config.js';

const $ = (id) => document.getElementById(id);

export class Menu {
  constructor(game) {
    this.game = game;
    this.helpOpen = false;
    this.title = $('title');
    this.pause = $('pause');
    this.help = $('help');
    this.passed = $('passed');
    $('seed').textContent = String(SEED);

    const q1 = $('quality-title'), q2 = $('quality');
    q1.value = game.qualityName;
    q2.value = game.qualityName;
    for (const q of [q1, q2]) {
      q.addEventListener('change', () => {
        game.setQuality(q.value);
        q1.value = q.value;
        q2.value = q.value;
      });
    }

    $('btn-start').addEventListener('click', () => this.start());
    $('btn-resume').addEventListener('click', () => this.resume());
    $('btn-help').addEventListener('click', () => this.openHelp());
    $('btn-help-title').addEventListener('click', () => this.openHelp());
    $('btn-help-close').addEventListener('click', () => this.closeHelp());
    $('btn-mute').addEventListener('click', () => this.toggleMute());
    $('btn-passed').addEventListener('click', () => this.closePassed());

    // Any click on the view re-captures the mouse while playing.
    $('view').addEventListener('click', () => {
      if (game.state === 'playing') game.input.requestLock();
    });

    window.addEventListener('keydown', (e) => this.onKey(e));
    // Losing the pointer lock (Esc) pauses the game.
    game.input.onLockChange = (locked) => {
      if (!locked && game.state === 'playing' && !this.suppressAutoPause) this.openPause();
      this.suppressAutoPause = false;
    };
    window.addEventListener('blur', () => { if (game.state === 'playing') this.openPause(); });

    this.title.classList.add('show');
  }

  onKey(e) {
    const g = this.game;
    if (e.code === 'F3') { e.preventDefault(); g.hud.toggleFps(); return; }
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.helpOpen) { this.closeHelp(); return; }
      if (g.state === 'playing') this.openPause();
      else if (g.state === 'paused') this.resume();
      return;
    }
    if (e.code === 'Enter' && g.state === 'title') this.start();
    if (e.code === 'Enter' && g.state === 'passed') this.closePassed();
  }

  start() {
    this.game.audio.unlock();
    this.title.classList.remove('show');
    this.game.hud.show(true);
    this.game.state = 'playing';
    this.game.input.requestLock();
  }

  openPause() {
    if (this.game.state !== 'playing') return;
    this.game.state = 'paused';
    this.game.loop.paused = true;
    this.pause.classList.add('show');
    this.game.input.releaseLock();
  }

  resume() {
    if (this.game.state !== 'paused') return;
    this.pause.classList.remove('show');
    this.game.state = 'playing';
    this.game.loop.paused = false;
    this.suppressAutoPause = true;
    this.game.input.requestLock();
  }

  openHelp() { this.helpOpen = true; this.help.classList.add('show'); }
  closeHelp() { this.helpOpen = false; this.help.classList.remove('show'); }

  closePassed() {
    this.passed.classList.remove('show');
    this.game.state = 'playing';
    this.game.input.requestLock();
  }

  toggleMute() {
    const a = this.game.audio;
    a.setMuted(!a.muted);
    $('btn-mute').textContent = a.muted ? 'Sound: off' : 'Sound: on';
  }

  frame() {
    // The pause overlay is driven by state; nothing to do per frame.
  }

  dispose() {
    // Listeners are attached to elements that live as long as the page.
  }
}
