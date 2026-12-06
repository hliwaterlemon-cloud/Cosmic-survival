// On-foot controller for walking around a planet surface.
// First-person, gravity from planet size, collision against the shared
// terrain height function.
import * as THREE from 'three';
import { surfaceGravity, SURFACE_EXTENT } from '../../../shared/terrain.js';

const EYE_HEIGHT = 1.75;
const WALK_SPEED = 9;
const SPRINT_SPEED = 20;
const JUMP_SPEED = 9;
const ACCEL = 60;

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();

export class Avatar {
  constructor(app) {
    this.app = app;
    this.pos = new THREE.Vector3(0, 0, 0);   // feet position
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.grounded = false;
    this.gravity = 9.8;
    this.terrain = null;
    this.bob = 0;
    this._sendAccum = 0;
  }

  enter(terrain, planet, startPos) {
    this.terrain = terrain;
    this.gravity = surfaceGravity(planet.radius);
    this.pos.set(startPos[0], startPos[1], startPos[2]);
    this.pos.y = terrain.heightAt(this.pos.x, this.pos.z);
    this.vel.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.05;
    this.grounded = true;
  }

  update(dt, input) {
    if (!this.terrain) return;

    // --- look ---
    const sens = input.prefs.mouseSensitivity;
    this.yaw -= input.mouse.dx * sens;
    const pitchDelta = input.mouse.dy * sens * (input.prefs.invertPitch ? -1 : 1);
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - pitchDelta));

    // --- wish direction from WASD, relative to where we're facing ---
    _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    _wish.set(0, 0, 0);
    if (input.keys.has('KeyW')) _wish.add(_fwd);
    if (input.keys.has('KeyS')) _wish.sub(_fwd);
    if (input.keys.has('KeyD')) _wish.add(_right);
    if (input.keys.has('KeyA')) _wish.sub(_right);
    const moving = _wish.lengthSq() > 0.0001;
    if (moving) _wish.normalize();

    const sprinting = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight');
    const targetSpeed = sprinting ? SPRINT_SPEED : WALK_SPEED;

    // Horizontal velocity eases toward the wish direction. Less control in
    // the air, which keeps jumps feeling weighty on low-gravity worlds.
    const control = this.grounded ? 1 : 0.25;
    const desiredX = _wish.x * targetSpeed;
    const desiredZ = _wish.z * targetSpeed;
    this.vel.x += (desiredX - this.vel.x) * Math.min(1, ACCEL / targetSpeed * control * dt);
    this.vel.z += (desiredZ - this.vel.z) * Math.min(1, ACCEL / targetSpeed * control * dt);

    // --- jump + gravity ---
    if (this.grounded && input.keys.has('Space')) {
      this.vel.y = JUMP_SPEED * Math.sqrt(this.gravity / 9.8);
      this.grounded = false;
    }
    this.vel.y -= this.gravity * dt;

    this.pos.addScaledVector(this.vel, dt);

    // --- terrain collision ---
    const ground = this.terrain.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= ground) {
      this.pos.y = ground;
      if (this.vel.y < 0) this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // --- keep inside the walkable area ---
    const lim = SURFACE_EXTENT - 20;
    if (Math.abs(this.pos.x) > lim) {
      this.pos.x = Math.sign(this.pos.x) * lim;
      this.vel.x = 0;
    }
    if (Math.abs(this.pos.z) > lim) {
      this.pos.z = Math.sign(this.pos.z) * lim;
      this.vel.z = 0;
    }

    // Head bob while walking, scaled by speed.
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    this.bob += dt * hSpeed * 1.1;
    if (!this.grounded || hSpeed < 0.5) this.bob *= 0.92;

    // Tell the server where we are, a few times a second.
    this._sendAccum += dt;
    if (this._sendAccum > 1 / 15) {
      this._sendAccum = 0;
      this.app.net.send({
        type: 'surfaceMove',
        pos: [this.pos.x, this.pos.y, this.pos.z],
        yaw: this.yaw,
      });
    }
  }

  applyToCamera(camera) {
    const bobY = Math.sin(this.bob * 2) * 0.07;
    const bobX = Math.cos(this.bob) * 0.04;
    camera.position.set(
      this.pos.x + bobX,
      this.pos.y + EYE_HEIGHT + bobY,
      this.pos.z,
    );
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'),
    );
    camera.quaternion.copy(q);
  }

  /** Forward direction on the horizontal plane — used for interaction raycasts. */
  forward() {
    return _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).clone();
  }

  get speed() { return Math.hypot(this.vel.x, this.vel.z); }
}
