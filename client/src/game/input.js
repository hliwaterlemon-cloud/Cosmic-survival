// Keyboard + mouse input. Produces a normalized intent each frame.
//
// Sign conventions (these must match the physics in game/ship.js AND
// server/players.js — if you change one, change all three):
//   yaw   > 0  => turn RIGHT
//   pitch > 0  => nose UP
//   roll  > 0  => roll RIGHT (clockwise from the pilot's seat)

const PREF_KEY = 'cosmic.controls.v1';

const DEFAULT_PREFS = {
  invertYaw: false,
  invertPitch: false,
  mouseSensitivity: 0.004,
  flightAssist: true,
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch { /* storage can throw in some contexts — fall through to defaults */ }
  return { ...DEFAULT_PREFS };
}

export class Input {
  constructor(domElement) {
    this.el = domElement;
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0, buttons: 0, locked: false };
    this.throttle = 0;
    this.prefs = loadPrefs();
    this._accumMouseX = 0;
    this._accumMouseY = 0;
    this._lastUpdate = performance.now();

    window.addEventListener('keydown', (e) => {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      this.keys.add(e.code);
      // Control-option toggles.
      if (e.code === 'KeyZ') this.toggle('flightAssist');
      if (e.code === 'KeyY' && e.shiftKey) this.toggle('invertYaw');
      if (e.code === 'KeyP' && e.shiftKey) this.toggle('invertPitch');
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    domElement.addEventListener('mousedown', (e) => {
      this.mouse.buttons |= 1 << e.button;
      if (e.button === 0 && !this.mouse.locked) domElement.requestPointerLock?.();
    });
    window.addEventListener('mouseup', (e) => {
      this.mouse.buttons &= ~(1 << e.button);
    });
    document.addEventListener('pointerlockchange', () => {
      this.mouse.locked = document.pointerLockElement === domElement;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.mouse.locked) return;
      this._accumMouseX += e.movementX;
      this._accumMouseY += e.movementY;
    });
    // Mouse wheel — throttle adjust.
    domElement.addEventListener('wheel', (e) => {
      this.throttle = Math.max(-1, Math.min(1, this.throttle - Math.sign(e.deltaY) * 0.15));
      e.preventDefault();
    }, { passive: false });
  }

  toggle(pref) {
    this.prefs[pref] = !this.prefs[pref];
    try { localStorage.setItem(PREF_KEY, JSON.stringify(this.prefs)); } catch { /* ignore */ }
    this.onPrefChange?.(pref, this.prefs[pref]);
  }

  update() {
    const now = performance.now();
    // Time-based so the throttle ramp feels identical at 30fps and 240fps.
    // Previously this added a fixed 0.02 per FRAME, which meant W barely
    // responded on slow machines and was twitchy on fast ones.
    const dt = Math.min(0.1, (now - this._lastUpdate) / 1000);
    this._lastUpdate = now;

    const RAMP = 1.6;              // full throttle in ~0.6s from a standstill
    if (this.keys.has('KeyW')) this.throttle = Math.min(1, this.throttle + RAMP * dt);
    if (this.keys.has('KeyS')) this.throttle = Math.max(-0.4, this.throttle - RAMP * dt);
    if (this.keys.has('KeyX')) this.throttle = 0;

    this.mouse.dx = this._accumMouseX;
    this.mouse.dy = this._accumMouseY;
    this._accumMouseX = 0;
    this._accumMouseY = 0;
  }

  intent() {
    const sens = this.prefs.mouseSensitivity;

    // yaw > 0 means turn RIGHT. D and mouse-right both produce positive yaw.
    let yaw = (this.keys.has('KeyA') ? -1 : 0)
            + (this.keys.has('KeyD') ? 1 : 0)
            + this.mouse.dx * sens;

    // pitch > 0 means nose UP. Mouse-up (negative dy) pitches up.
    let pitch = (this.keys.has('ArrowUp') ? 1 : 0)
              + (this.keys.has('ArrowDown') ? -1 : 0)
              - this.mouse.dy * sens;

    if (this.prefs.invertYaw) yaw = -yaw;
    if (this.prefs.invertPitch) pitch = -pitch;

    const roll = (this.keys.has('KeyQ') ? -1 : 0) + (this.keys.has('KeyE') ? 1 : 0);

    return {
      throttle: this.throttle,
      yaw: Math.max(-1, Math.min(1, yaw)),
      pitch: Math.max(-1, Math.min(1, pitch)),
      roll,
      afterburner: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      firePrimary: this.keys.has('Space') || (this.mouse.buttons & 1),
      fireSecondary: this.keys.has('KeyF'),
      mining: this.keys.has('KeyR'),
      flightAssist: this.prefs.flightAssist,
    };
  }

  pressed(code) { return this.keys.has(code); }
}
