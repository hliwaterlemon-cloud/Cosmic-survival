// Navigation HUD: on-screen markers for planets, stations and belts, with
// edge arrows for anything off-screen, plus a heading compass.
//
// Without this the game is unnavigable. Planets sit 5-10km from spawn and
// render as a few pixels; there was no radar, no marker and no direction
// indicator, so "I can't land" really meant "I can't find anything to land on".
import * as THREE from 'three';
import { isLandable } from '../../../shared/terrain.js';

const _v = new THREE.Vector3();
const _cam = new THREE.Vector3();

const TYPE_STYLE = {
  landable: { color: '#52f0a8', glyph: '◉' },
  planet:   { color: '#8fa8bf', glyph: '○' },
  station:  { color: '#5ed2ff', glyph: '▣' },
  belt:     { color: '#f6c46a', glyph: '◆' },
  ship:     { color: '#f6c46a', glyph: '▲' },
  player:   { color: '#ff5a5a', glyph: '✦' },
};

export class NavHUD {
  constructor(app) {
    this.app = app;
    this.root = document.createElement('div');
    this.root.id = 'navhud';
    // No z-index, and inserted as the FIRST child of #hud, so the stat panels
    // and prompt that follow it in document order paint on top. With a
    // z-index the markers drew over the resource bars.
    this.root.style.cssText =
      'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
    const hud = document.getElementById('hud');
    hud.insertBefore(this.root, hud.firstChild);
    this.pool = [];
    this.compassStrip = document.getElementById('compass-strip');
  }

  _marker(i) {
    if (!this.pool[i]) {
      const el = document.createElement('div');
      el.style.cssText =
        'position:absolute;transform:translate(-50%,-50%);font-size:11px;' +
        'letter-spacing:1px;white-space:nowrap;text-align:center;' +
        'text-shadow:0 0 6px rgba(0,0,0,0.9);line-height:1.3;';
      this.root.appendChild(el);
      this.pool[i] = el;
    }
    return this.pool[i];
  }

  /** Points of interest for the current mode. */
  _collect() {
    const s = this.app;
    const out = [];
    if (s.mode === 'surface') {
      const sc = s.surfaceScene;
      if (!sc) return out;
      out.push({
        pos: [sc.shipMesh.position.x, sc.shipMesh.position.y + 14, sc.shipMesh.position.z],
        label: 'YOUR SHIP', type: 'ship',
      });
      return out;
    }

    const sys = s.galaxy.find((x) => x.id === s.self.systemId);
    if (!sys) return out;
    for (const p of sys.planets) {
      const landable = isLandable(p);
      out.push({
        pos: p.pos,
        label: landable ? `${p.biome.toUpperCase()} · LANDABLE` : `${p.biome.toUpperCase()} GIANT`,
        short: landable ? 'LAND' : 'GIANT',
        type: landable ? 'landable' : 'planet',
        radius: p.radius,
      });
    }
    for (const st of sys.stations) {
      out.push({ pos: st.pos, label: st.name.toUpperCase(), short: 'DOCK', type: 'station' });
    }
    for (const b of sys.belts) {
      out.push({ pos: b.center, label: 'ORE BELT', short: 'ORE', type: 'belt' });
    }
    for (const [, pl] of s.players) {
      if (pl.landedOn || pl.systemId !== s.self.systemId) continue;
      out.push({ pos: pl.pos, label: (pl.name || 'PILOT').toUpperCase(), type: 'player' });
    }
    return out;
  }

  update() {
    const s = this.app;
    if (!s.self || !s.renderer) return;
    const camera = s.renderer.camera;
    const w = this.root.clientWidth || window.innerWidth;
    const h = this.root.clientHeight || window.innerHeight;
    const me = s.mode === 'surface' ? s.avatar.pos : s.ship.state.pos;

    camera.updateMatrixWorld();
    const pois = this._collect();
    let used = 0;

    for (const poi of pois) {
      _v.set(poi.pos[0], poi.pos[1], poi.pos[2]);
      const dist = _v.distanceTo(me);

      // Camera-space test — project() alone flips points behind the camera.
      _cam.copy(_v).applyMatrix4(camera.matrixWorldInverse);
      const behind = _cam.z > 0;

      _v.project(camera);
      let x = (_v.x * 0.5 + 0.5) * w;
      let y = (-_v.y * 0.5 + 0.5) * h;

      const MARGIN = 64;
      let offscreen = behind || x < MARGIN || x > w - MARGIN || y < MARGIN || y > h - MARGIN;

      if (offscreen) {
        // Clamp to the screen edge in the direction of the target.
        let dx = x - w / 2;
        let dy = y - h / 2;
        if (behind) { dx = -dx; dy = -dy; }
        const scale = Math.max(
          Math.abs(dx) / (w / 2 - MARGIN),
          Math.abs(dy) / (h / 2 - MARGIN),
        ) || 1;
        x = w / 2 + dx / scale;
        y = h / 2 + dy / scale;
      }

      const style = TYPE_STYLE[poi.type] || TYPE_STYLE.planet;
      const el = this._marker(used++);
      el.style.display = 'block';
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.color = style.color;
      // Distant things fade so the view doesn't become a wall of text.
      el.style.opacity = offscreen ? '0.55' : String(Math.max(0.4, Math.min(1, 4000 / dist)));
      const distLabel = dist > 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`;
      // Off-screen markers keep a short type label — a bare glyph tells you
      // something is out there but not whether it's worth turning toward.
      el.innerHTML = offscreen
        ? `<div style="font-size:14px">${style.glyph}</div>` +
          `<div style="font-size:9px">${poi.short || ''}</div>` +
          `<div style="font-size:9px;opacity:.75">${distLabel}</div>`
        : `<div style="font-size:14px">${style.glyph}</div>` +
          `<div style="font-size:9px">${poi.label}</div>` +
          `<div style="font-size:9px;opacity:.75">${distLabel}</div>`;
    }

    for (let i = used; i < this.pool.length; i++) this.pool[i].style.display = 'none';

    this._updateCompass(camera);
  }

  /** Heading strip — the markup existed but nothing ever drew into it. */
  _updateCompass(camera) {
    if (!this.compassStrip) return;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    // Bearing around the system's vertical axis.
    let bearing = Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI;
    if (bearing < 0) bearing += 360;

    const marks = [];
    for (let d = -60; d <= 60; d += 15) {
      let b = Math.round((bearing + d) % 360);
      if (b < 0) b += 360;
      const cardinal = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[b - (b % 15) === b ? b : -1];
      const pct = ((d + 60) / 120) * 100;
      marks.push(
        `<span style="position:absolute;left:${pct}%;transform:translateX(-50%);` +
        `color:${cardinal ? '#5ed2ff' : '#8fa8bf'};font-size:${cardinal ? 11 : 9}px">` +
        `${cardinal || b}</span>`,
      );
    }
    this.compassStrip.style.position = 'relative';
    this.compassStrip.innerHTML =
      marks.join('') +
      `<span style="position:absolute;left:50%;transform:translateX(-50%);top:-2px;color:#f6c46a">▼</span>`;
  }
}
