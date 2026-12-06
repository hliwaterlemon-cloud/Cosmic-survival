// Galaxy map modal. Click a reachable system to warp.
export class MapUI {
  constructor(state) {
    this.state = state;
    this.modal = document.getElementById('map-modal');
    this.canvas = document.getElementById('map-canvas');
    this.ctx = null;
    this.hover = null;
    this.canvas.addEventListener('click', (e) => this._click(e));
    this.canvas.addEventListener('mousemove', (e) => this._move(e));
    this._raf = null;
  }

  toggle() {
    this.modal.classList.toggle('active');
    if (this.modal.classList.contains('active')) {
      this._resize();
      this._loop();
    } else {
      cancelAnimationFrame(this._raf);
    }
  }

  close() { this.modal.classList.remove('active'); cancelAnimationFrame(this._raf); }

  _resize() {
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = r.width * devicePixelRatio;
    this.canvas.height = r.height * devicePixelRatio;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.scale(devicePixelRatio, devicePixelRatio);
  }

  _project(pos) {
    const r = this.canvas.getBoundingClientRect();
    // Orthographic on XZ plane — simple top-down.
    const cx = r.width / 2;
    const cy = r.height / 2;
    const scale = Math.min(r.width, r.height) / 1100;
    return [cx + pos[0] * scale, cy + pos[2] * scale];
  }

  _systemAt(mx, my) {
    const r = this.canvas.getBoundingClientRect();
    let best = null;
    let bestD = 20;
    for (const sys of this.state.galaxy) {
      const [x, y] = this._project(sys.galaxyPos);
      const d = Math.hypot(mx - x, my - y);
      if (d < bestD) { bestD = d; best = sys; }
    }
    return best;
  }

  _move(e) {
    const r = this.canvas.getBoundingClientRect();
    this.hover = this._systemAt(e.clientX - r.left, e.clientY - r.top);
  }

  _click(e) {
    const r = this.canvas.getBoundingClientRect();
    const sys = this._systemAt(e.clientX - r.left, e.clientY - r.top);
    if (!sys) return;
    // Only reachable if currently connected and we are docked.
    const current = this.state.galaxy.find((s) => s.id === this.state.self.systemId);
    const canReach = current.connections.some((c) => c.to === sys.id);
    if (!canReach) return;
    this.state.net.send({ type: 'warp', systemId: sys.id });
    this.close();
  }

  _loop() {
    const r = this.canvas.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, r.width, r.height);

    const current = this.state.galaxy.find((s) => s.id === this.state.self.systemId);
    const reachable = new Set((current?.connections || []).map((c) => c.to));

    // Connections.
    ctx.lineWidth = 1;
    for (const sys of this.state.galaxy) {
      const [x1, y1] = this._project(sys.galaxyPos);
      for (const link of sys.connections) {
        const other = this.state.galaxy.find((s) => s.id === link.to);
        if (!other) continue;
        const [x2, y2] = this._project(other.galaxyPos);
        ctx.strokeStyle = (sys.id === current.id || other.id === current.id)
          ? 'rgba(94, 210, 255, 0.7)' : 'rgba(90, 160, 220, 0.15)';
        ctx.beginPath();
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    // Systems.
    for (const sys of this.state.galaxy) {
      const [x, y] = this._project(sys.galaxyPos);
      const isCurrent = sys.id === current.id;
      const canGo = reachable.has(sys.id);
      const visited = (this.state.self.discoveredSystems || []).includes(sys.id);
      const col = `rgb(${Math.floor(sys.starColor[0] * 255)}, ${Math.floor(sys.starColor[1] * 255)}, ${Math.floor(sys.starColor[2] * 255)})`;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, isCurrent ? 8 : (canGo ? 6 : 4), 0, Math.PI * 2);
      ctx.fill();
      if (canGo) {
        ctx.strokeStyle = 'rgba(94, 210, 255, 0.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
      }
      if (this.hover === sys || isCurrent) {
        ctx.fillStyle = isCurrent ? '#f6c46a' : '#cfe6ff';
        ctx.font = '11px sans-serif';
        ctx.fillText(sys.name, x + 10, y - 4);
      } else if (visited) {
        ctx.fillStyle = 'rgba(207, 230, 255, 0.5)';
        ctx.font = '10px sans-serif';
        ctx.fillText(sys.name, x + 8, y - 3);
      }
    }
    this._raf = requestAnimationFrame(() => this._loop());
  }
}
