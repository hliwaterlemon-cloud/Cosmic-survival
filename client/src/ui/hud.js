// HUD. Reads from state.self + state.players and updates DOM elements.
export class HUD {
  constructor(state) {
    this.state = state;
    this._mapHandlers();
  }

  _mapHandlers() {
    document.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.code === 'KeyM') this.state.mapUI.toggle();
      if (e.code === 'KeyB') this.state.marketUI.toggle();
      if (e.code === 'KeyJ') this.state.mapUI.toggle(); // same window
      if (e.code === 'KeyT') this._cycleTarget();
      if (e.code === 'Enter') this.state.chatUI.focus();
      if (e.code === 'Escape') {
        this.state.mapUI.close();
        this.state.marketUI.close();
      }
    });
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', (e) => e.target.closest('.modal').classList.remove('active'));
    });
  }

  _cycleTarget() {
    const ids = [...this.state.players.keys()];
    if (!ids.length) return;
    const cur = this.state.self?.targetId;
    let idx = ids.indexOf(cur);
    idx = (idx + 1) % ids.length;
    if (this.state.self) this.state.self.targetId = ids[idx];
  }

  refresh() {
    const s = this.state.self;
    if (!s) return;
    const sys = this.state.galaxy.find((x) => x.id === s.systemId);
    const planet = s.landedOn ? sys?.planets.find((p) => p.id === s.landedOn) : null;
    document.getElementById('hud-system').textContent = planet
      ? `${sys?.name || '—'} · ${planet.biome.toUpperCase()}`
      : (sys?.name || '—');
    document.getElementById('hud-ship').textContent = this.state.constants.SHIPS[s.ship]?.name || s.ship;
    document.getElementById('hud-credits').textContent = `${Math.floor(s.credits).toLocaleString()} ¢`;
    const cargoUsed = Object.values(s.cargo || {}).reduce((a, b) => a + b, 0);
    document.getElementById('hud-cargo').textContent = `Cargo ${cargoUsed} / ${s.maxCargo}`;
    document.getElementById('hud-status').textContent =
      s.landedOn ? 'ON FOOT — SURFACE'
      : s.docked ? 'DOCKED'
      : s.warping ? 'WARPING'
      : 'IN FLIGHT';

    const bar = (id, val, max) => {
      const pct = Math.max(0, Math.min(100, (val / Math.max(1, max)) * 100));
      document.getElementById('bar-' + id).style.width = pct + '%';
      document.getElementById('lbl-' + id).textContent = Math.floor(val);
    };
    bar('hull', s.hull, s.maxHull);
    bar('shield', s.shield, s.maxShield);
    bar('fuel', s.fuel, s.maxFuel);
    bar('oxy', s.oxygen, s.maxOxygen);
    bar('heat', s.heat, s.maxHeat);
  }

  tick(dt) {
    const ship = this.state.ship;
    if (!ship || !ship.state) return;

    // On a planet the interesting figures are the avatar's, not the ship's.
    const onSurface = this.state.mode === 'surface';
    const av = this.state.avatar;
    const speed = onSurface
      ? Math.round(av?.speed || 0)
      : Math.round(Math.hypot(ship.state.vel.x, ship.state.vel.y, ship.state.vel.z));
    const p = onSurface ? (av?.pos || { x: 0, y: 0, z: 0 }) : ship.state.pos;

    document.getElementById('hud-speed').textContent = speed + ' m/s';
    document.getElementById('hud-pos').textContent = `${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}`;
    document.getElementById('hud-pilots').textContent = this.state.players.size + 1;

    // Ping, plus how far local prediction currently sits from the server.
    // If drift stays small the flight is smooth; a large sustained number
    // means client and server physics have genuinely diverged.
    const pingEl = document.getElementById('hud-ping');
    if (pingEl) {
      const rtt = Math.round(ship.rttMs || 0);
      const drift = Math.round(ship.lastCorrectionError || 0);
      pingEl.textContent = `${rtt} ms · ${drift} m`;
      pingEl.style.color = rtt > 300 ? '#ff5a5a' : rtt > 150 ? '#f6c46a' : '#52f0a8';
    }

    // Target info.
    const tid = this.state.self?.targetId;
    const tinfo = document.getElementById('target-info');
    if (tid && this.state.players.has(tid)) {
      const t = this.state.players.get(tid);
      const dx = t.pos[0] - p.x, dy = t.pos[1] - p.y, dz = t.pos[2] - p.z;
      const d = Math.hypot(dx, dy, dz);
      tinfo.classList.add('active');
      document.getElementById('tgt-name').textContent = t.name;
      document.getElementById('tgt-dist').textContent = Math.round(d) + ' m';
      document.getElementById('tgt-hull').textContent = t.alive ? 'OK' : 'DESTROYED';
    } else {
      tinfo.classList.remove('active');
    }

    this.refresh();
  }
}
