// Client-side ship: predicts movement locally, mirrors input to server, drives
// the chase/cockpit camera.
import * as THREE from 'three';

const _qTmp = new THREE.Quaternion();
const _vTmp = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();

export class ShipController {
  constructor(state) {
    this.state = {
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
    };
    this.self = null;
    this.intent = {};
    this.warpFXAmount = 0;
    this.appRef = state;
    this._nextInputSend = 0;
    this._lastTargetSend = null;
    this._lastMineSend = 0;
  }

  initSelf(self) {
    this.self = self;
    this.state.pos.set(self.pos[0], self.pos[1], self.pos[2]);
    this.state.vel.set(self.vel?.[0] || 0, self.vel?.[1] || 0, self.vel?.[2] || 0);
    const q = self.quat || [0, 0, 0, 1];
    this.state.quat.set(q[0], q[1], q[2], q[3]);
  }

  update(dt) {
    if (!this.self) return;
    const input = this.appRef.input.intent();
    this.intent = input;

    // Local prediction — mirror server physics approximately for smoothness.
    const stats = this.appRef.constants.SHIPS[this.self.ship];
    // Rotate. Sign conventions must match game/input.js and server/players.js:
    //   yaw > 0 => right, pitch > 0 => nose up, roll > 0 => roll right.
    // Rotating about +Y by a POSITIVE angle swings the nose LEFT in three.js's
    // right-handed space, so yaw is negated here.
    const rate = stats.agility;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -input.yaw * rate * dt);
    const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), input.pitch * rate * dt);
    const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -input.roll * rate * dt);
    this.state.quat.multiply(yaw).multiply(pitch).multiply(roll).normalize();

    // Thrust.
    const forward = _vTmp.set(0, 0, -1).applyQuaternion(this.state.quat);
    let thrust = stats.thrust * input.throttle;
    if (input.afterburner && input.throttle > 0 && this.self.fuel > 0) thrust *= 2.1;
    this.state.vel.addScaledVector(forward, thrust * dt);
    // Cap.
    const maxSpeed = stats.maxSpeed * (input.afterburner ? 1.7 : 1);
    if (this.state.vel.length() > maxSpeed) this.state.vel.setLength(maxSpeed);

    // Flight assist: steer existing momentum toward where the nose points.
    // Without this, space's near-zero drag means you keep drifting along your
    // old heading after turning — which reads as "forward moves me backwards".
    if (input.flightAssist !== false) {
      const speed = this.state.vel.length();
      if (speed > 0.5) {
        _vTmp2.copy(forward).multiplyScalar(speed);
        this.state.vel.lerp(_vTmp2, Math.min(1, 2.5 * dt));
      }
    }

    // Drag.
    this.state.vel.multiplyScalar(1 - 0.02 * dt);

    // Move.
    this.state.pos.addScaledVector(this.state.vel, dt);

    // Send input at NET.INPUT_HZ.
    const now = performance.now();
    if (now - this._nextInputSend > 1000 / 30) {
      this._nextInputSend = now;
      this.appRef.net.send({
        type: 'input',
        input: {
          throttle: input.throttle,
          yaw: input.yaw, pitch: input.pitch, roll: input.roll,
          afterburner: input.afterburner,
          firePrimary: input.firePrimary,
          fireSecondary: input.fireSecondary,
          mining: input.mining,
          flightAssist: input.flightAssist,
          targetId: this.appRef.self?.targetId || null,
        },
      });
    }

    // Local mining request — throttle at 2/s.
    if (input.mining && now - this._lastMineSend > 500) {
      this._lastMineSend = now;
      const belt = this.appRef.scene?.findBeltNear(this.state.pos, 2000);
      if (belt) {
        const rock = belt.nearestAsteroid(this.state.pos, 500);
        if (rock) {
          this.appRef.net.send({ type: 'mine', beltId: belt.belt.id, asteroidPos: [rock.x, rock.y, rock.z] });
        }
      }
    }

    // Server-authoritative snap: if server-reported self position drifts too far from our prediction, pull back.
    const sp = this.self.pos;
    const drift = _vTmp2.set(sp[0], sp[1], sp[2]).distanceTo(this.state.pos);
    if (drift > 120) this.state.pos.set(sp[0], sp[1], sp[2]);

    // Warp overlay FX.
    if (this.self.warping) this.warpFXAmount = Math.min(1, this.warpFXAmount + dt * 2);
    else this.warpFXAmount = Math.max(0, this.warpFXAmount - dt * 2);
  }

  applyToCamera(camera, dt) {
    // Chase camera — follows ship with some spring.
    const forward = _vTmp.set(0, 0, -1).applyQuaternion(this.state.quat);
    const up = _vTmp2.set(0, 1, 0).applyQuaternion(this.state.quat);
    const target = new THREE.Vector3().copy(this.state.pos).addScaledVector(forward, -22).addScaledVector(up, 7);
    const lookAt = new THREE.Vector3().copy(this.state.pos).addScaledVector(forward, 40);

    // Simple lerp.
    if (!camera._init) {
      camera.position.copy(target);
      camera._init = true;
    } else {
      camera.position.lerp(target, Math.min(1, dt * 7));
    }
    camera.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(target, lookAt, up)), Math.min(1, dt * 7));
  }
}
