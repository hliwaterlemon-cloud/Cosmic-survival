// Keyboard + mouse input. Produces a normalized intent each frame.

export class Input {
  constructor(domElement) {
    this.el = domElement;
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0, buttons: 0, locked: false };
    this.throttle = 0;
    this._accumMouseX = 0;
    this._accumMouseY = 0;

    window.addEventListener('keydown', (e) => {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      this.keys.add(e.code);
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
    // Mouse wheel — throttle adjust
    domElement.addEventListener('wheel', (e) => {
      this.throttle = Math.max(-1, Math.min(1, this.throttle - Math.sign(e.deltaY) * 0.15));
      e.preventDefault();
    }, { passive: false });
  }

  update() {
    // Promote throttle from W/S too.
    if (this.keys.has('KeyW')) this.throttle = Math.min(1, this.throttle + 0.02);
    if (this.keys.has('KeyS')) this.throttle = Math.max(-0.4, this.throttle - 0.02);
    // Snap to 0 if X
    if (this.keys.has('KeyX')) this.throttle = 0;
    this.mouse.dx = this._accumMouseX;
    this.mouse.dy = this._accumMouseY;
    this._accumMouseX = 0;
    this._accumMouseY = 0;
  }

  intent() {
    const yaw = (this.keys.has('KeyA') ? -1 : 0) + (this.keys.has('KeyD') ? 1 : 0)
              - this.mouse.dx * 0.004;
    const pitch = (this.keys.has('ArrowUp') ? -1 : 0) + (this.keys.has('ArrowDown') ? 1 : 0)
                - this.mouse.dy * 0.004;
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
    };
  }

  pressed(code) { return this.keys.has(code); }
}
