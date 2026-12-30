// HUD: minimap, bars, money, stars, weapon, speedometer, objective and the
// prompts. DOM writes only happen when a value actually changes.

import { GRID, WANTED } from '../config.js';
import { HALF, SHORE, roadAt, onLand } from '../world/city.js';
import { formatClock, formatMoney } from '../core/math.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'), clock: $('clock'), fps: $('fps'), money: $('money'), stars: $('stars'),
      weapon: $('weapon'), health: $('health'), armor: $('armor'), speedo: $('speedo'),
      speed: $('speed'), carname: $('carname'), cardmg: $('cardmg'), objective: $('objective'),
      prompt: $('prompt'), toast: $('toast'), crosshair: $('crosshair'),
    };
    this.map = $('minimap');
    this.ctx = this.map.getContext('2d');
    this.cache = {};
    this.toastTimer = 0;
    this.fpsShown = false;

    // The static road picture is drawn once into an offscreen canvas.
    this.roadLayer = document.createElement('canvas');
    this.roadLayer.width = 512;
    this.roadLayer.height = 512;
    this.drawRoads();
  }

  set(key, value, apply) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    apply(value);
  }

  show(on) { this.el.hud.classList.toggle('hidden', !on); }

  toggleFps() {
    this.fpsShown = !this.fpsShown;
    this.el.fps.classList.toggle('hidden', !this.fpsShown);
  }

  toast(text, seconds = 3) {
    this.el.toast.textContent = text;
    this.toastTimer = seconds;
  }

  drawRoads() {
    const c = this.roadLayer.getContext('2d');
    const S = this.roadLayer.width;
    const span = 900; // world units covered by the layer
    this.mapScale = S / span;
    this.mapOrigin = S / 2;
    const toPx = (v) => this.mapOrigin + v * this.mapScale;
    c.fillStyle = '#16283a';
    c.fillRect(0, 0, S, S);
    // Land.
    c.fillStyle = '#39424c';
    c.fillRect(toPx(SHORE.west), toPx(SHORE.north), (SHORE.east - SHORE.west) * this.mapScale, (SHORE.south - SHORE.north) * this.mapScale);
    const I = this.game.city.island;
    c.fillRect(toPx(I.islandMinX), toPx(I.islandMinZ), (I.islandMaxX - I.islandMinX) * this.mapScale, (I.islandMaxZ - I.islandMinZ) * this.mapScale);
    c.fillRect(toPx(I.bridgeX - I.bridgeWidth / 2), toPx(SHORE.south), I.bridgeWidth * this.mapScale, (I.islandMinZ - SHORE.south) * this.mapScale);
    // Blocks.
    for (const b of this.game.city.blocks) {
      c.fillStyle = b.kind === 'park' ? '#3d6b3a' : '#4a545f';
      c.fillRect(toPx(b.cx - GRID.block / 2), toPx(b.cz - GRID.block / 2), GRID.block * this.mapScale, GRID.block * this.mapScale);
    }
    // Roads.
    c.strokeStyle = '#9aa3ad';
    c.lineWidth = Math.max(1.5, GRID.road * this.mapScale * 0.9);
    c.beginPath();
    for (let i = 0; i <= GRID.blocks; i++) {
      const p = toPx(roadAt(i));
      c.moveTo(p, toPx(-HALF)); c.lineTo(p, toPx(HALF));
      c.moveTo(toPx(-HALF), p); c.lineTo(toPx(HALF), p);
    }
    c.stroke();
    // Island loop and bridge.
    c.beginPath();
    c.moveTo(toPx(I.bridgeX), toPx(HALF)); c.lineTo(toPx(I.bridgeX), toPx(I.loopMinZ));
    c.rect(toPx(I.loopMinX), toPx(I.loopMinZ), (I.loopMaxX - I.loopMinX) * this.mapScale, (I.loopMaxZ - I.loopMinZ) * this.mapScale);
    c.stroke();
    // Landmark dots.
    c.fillStyle = '#ffd24a';
    for (const [name, p] of Object.entries(this.game.city.pois)) {
      if (name === 'hospital') c.fillStyle = '#ff6b6b';
      else if (name === 'police') c.fillStyle = '#6aa8ff';
      else c.fillStyle = '#ffd24a';
      c.fillRect(toPx(p.x) - 2, toPx(p.z) - 2, 4, 4);
    }
  }

  drawMinimap() {
    const game = this.game;
    const c = this.ctx;
    const W = this.map.width;
    const p = game.player;
    const car = p.inCar;
    const pos = car ? car.body.position : p.position;
    const heading = car ? car.heading() : game.camera.yaw;

    c.save();
    c.clearRect(0, 0, W, W);
    c.translate(W / 2, W / 2);
    // View direction (-sin h, -cos h) must point up (canvas -y): rotate by h.
    c.rotate(heading);
    const zoom = 0.62;
    c.scale(zoom, zoom);
    // Layer pixel of the player: origin + world * scale.
    c.translate(-(this.mapOrigin + pos.x * this.mapScale), -(this.mapOrigin + pos.z * this.mapScale));
    c.drawImage(this.roadLayer, 0, 0);
    c.restore();

    // World -> minimap pixel for a point near the player.
    const project = (wx, wz) => {
      const dx = (wx - pos.x) * this.mapScale * zoom;
      const dz = (wz - pos.z) * this.mapScale * zoom;
      const cos = Math.cos(heading), sin = Math.sin(heading);
      return { x: W / 2 + dx * cos - dz * sin, y: W / 2 + dx * sin + dz * cos };
    };

    // Police cars and officers.
    for (const u of game.police.cars) {
      const q = project(u.car.body.position.x, u.car.body.position.z);
      c.fillStyle = u.car.sirenOn && Math.sin(performance.now() / 150) > 0 ? '#ff4040' : '#4a7dff';
      c.beginPath(); c.arc(q.x, q.y, 3.5, 0, Math.PI * 2); c.fill();
    }
    for (const o of game.police.officers) {
      if (!o.alive) continue;
      const q = project(o.x, o.z);
      c.fillStyle = '#4a7dff';
      c.beginPath(); c.arc(q.x, q.y, 2.2, 0, Math.PI * 2); c.fill();
    }

    // Mission marker, clamped to the rim when out of range.
    const t = game.mission.target;
    if (game.mission.state !== 'done') {
      const q = project(t.x, t.z);
      const mx = W / 2 - 9, my = W / 2 - 9;
      const cx = Math.max(8, Math.min(W - 8, q.x)), cy = Math.max(8, Math.min(W - 8, q.y));
      const clamped = cx !== q.x || cy !== q.y;
      c.fillStyle = game.mission.state === 'idle' ? '#ffd24a' : game.mission.state === 'pickup' ? '#4ad1ff' : '#7dff6a';
      c.strokeStyle = '#000';
      c.lineWidth = 1.5;
      c.beginPath();
      if (clamped) {
        const ang = Math.atan2(q.y - W / 2, q.x - W / 2);
        c.moveTo(cx + Math.cos(ang) * 6, cy + Math.sin(ang) * 6);
        c.lineTo(cx + Math.cos(ang + 2.4) * 5, cy + Math.sin(ang + 2.4) * 5);
        c.lineTo(cx + Math.cos(ang - 2.4) * 5, cy + Math.sin(ang - 2.4) * 5);
      } else {
        c.arc(cx, cy, 4.5, 0, Math.PI * 2);
      }
      c.closePath();
      c.fill();
      c.stroke();
      void mx; void my;
    }

    // North indicator on the rim.
    const nx = W / 2 + Math.sin(heading) * (W / 2 - 10);
    const ny = W / 2 - Math.cos(heading) * (W / 2 - 10);
    c.fillStyle = '#fff';
    c.font = 'bold 11px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', nx, ny);

    // Player arrow.
    c.save();
    c.translate(W / 2, W / 2);
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#000';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, -8); c.lineTo(6, 7); c.lineTo(0, 3.5); c.lineTo(-6, 7);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }

  update(dt, fps) {
    const game = this.game;
    const p = game.player;
    const e = this.el;

    this.set('clock', formatClock(game.hour), (v) => { e.clock.textContent = v; });
    if (this.fpsShown) this.set('fps', fps, (v) => { e.fps.textContent = `${v} FPS`; });
    this.set('money', formatMoney(p.cash), (v) => { e.money.textContent = v; });
    this.set('stars', game.wanted.stars, (n) => {
      e.stars.innerHTML = Array.from({ length: 5 }, (_, i) => (i < n ? '<b>&#9733;</b>' : '&#9733;')).join('');
    });
    this.set('health', Math.round(p.health), (v) => { e.health.style.width = `${v}%`; });
    this.set('armor', Math.round(p.armor), (v) => { e.armor.style.width = `${v}%`; });

    const w = game.weapons;
    this.set('weapon', `${w.current}|${w.state.mag}|${w.state.reserve}|${w.reloading > 0}`, () => {
      e.weapon.innerHTML = `${w.cfg.name} &nbsp;<small>${w.reloading > 0 ? 'reloading…' : `${w.state.mag} / ${w.state.reserve}`}</small>`;
    });

    const car = p.inCar;
    this.set('driving', !!car, (on) => { e.speedo.style.display = on ? 'block' : 'none'; });
    if (car) {
      this.set('speed', Math.round(car.speed * 3.6), (v) => { e.speed.textContent = v; });
      this.set('carname', car.cfg.name, (v) => { e.carname.textContent = v; });
      this.set('cardmg', Math.round((car.health / car.cfg.health) * 100), (v) => { e.cardmg.style.width = `${v}%`; });
    }

    this.set('objective', game.mission.objective(), (v) => { e.objective.textContent = v; });
    this.set('prompt', game.promptText || '', (v) => { e.prompt.textContent = v; });
    this.set('crosshair', game.showCrosshair, (on) => { e.crosshair.style.display = on ? 'block' : 'none'; });

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) e.toast.textContent = '';
    }
    this.drawMinimap();
    void WANTED; void onLand;
  }
}
