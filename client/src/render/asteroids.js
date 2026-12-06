// Dense asteroid field — thousands of rocks per belt via InstancedMesh.
// Each rock gets its own position, rotation, scale from a seeded RNG so the
// server and client agree on where rocks are.
// Simple collision: find nearest rocks within a radius and nudge the ship out.
import * as THREE from 'three';
import { mulberry32 } from './rng-client.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

export class AsteroidBelt {
  constructor(belt) {
    this.belt = belt;
    this.rng = mulberry32(belt.seed);
    this.center = new THREE.Vector3(...belt.center);
    this.radius = belt.radius;
    this.thickness = belt.thickness;

    // One geometry, several LOD variants.
    this.geoHi = makeRockGeometry(16);
    this.geoLo = makeRockGeometry(6);

    const mat = new THREE.MeshStandardMaterial({
      color: 0x7f7570,
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    });

    const count = belt.asteroids;
    this.meshHi = new THREE.InstancedMesh(this.geoHi, mat, count);
    this.meshLo = new THREE.InstancedMesh(this.geoLo, mat, count);
    this.meshHi.castShadow = true;
    this.meshHi.receiveShadow = true;
    this.meshLo.castShadow = false;
    this.meshLo.receiveShadow = false;

    this.positions = new Array(count);
    this.sizes = new Float32Array(count);
    this.rotRates = new Float32Array(count * 3);
    this.quats = new Array(count);

    for (let i = 0; i < count; i++) {
      // Polar on a ring around center with thickness in XZ, flattened in Y.
      const ang = this.rng() * Math.PI * 2;
      const r = this.radius * (0.7 + Math.pow(this.rng(), 0.6) * 0.6);
      const y = (this.rng() - 0.5) * this.thickness;
      const jitter = (this.rng() - 0.5) * 60;
      const pos = new THREE.Vector3(
        this.center.x + Math.cos(ang) * r + jitter,
        this.center.y + y,
        this.center.z + Math.sin(ang) * r + jitter,
      );
      this.positions[i] = pos;
      const size = 6 + Math.pow(this.rng(), 2.2) * 42;
      this.sizes[i] = size;
      this.rotRates[i * 3 + 0] = (this.rng() - 0.5) * 0.4;
      this.rotRates[i * 3 + 1] = (this.rng() - 0.5) * 0.4;
      this.rotRates[i * 3 + 2] = (this.rng() - 0.5) * 0.4;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.rng() * 6.28, this.rng() * 6.28, this.rng() * 6.28));
      this.quats[i] = q;
      _m.compose(pos, q, _s.set(size, size, size));
      this.meshHi.setMatrixAt(i, _m);
      this.meshLo.setMatrixAt(i, _m);
    }
    this.meshHi.instanceMatrix.needsUpdate = true;
    this.meshLo.instanceMatrix.needsUpdate = true;

    // Build a spatial hash so we can do efficient proximity checks later.
    this.cellSize = 200;
    this.hash = new Map();
    for (let i = 0; i < count; i++) {
      const key = this._keyAt(this.positions[i]);
      if (!this.hash.has(key)) this.hash.set(key, []);
      this.hash.get(key).push(i);
    }

    // We attach both meshes but toggle visibility by LOD.
    this.group = new THREE.Group();
    this.group.add(this.meshHi);
    this.group.add(this.meshLo);
    this.meshLo.visible = false;
  }

  _keyAt(v) {
    return `${Math.floor(v.x / this.cellSize)}|${Math.floor(v.y / this.cellSize)}|${Math.floor(v.z / this.cellSize)}`;
  }

  // Called each frame; rotates asteroids in place, swaps LOD by camera distance,
  // and resolves collision against the player ship.
  update(dt, camera, shipPos, shipVel) {
    const camToBelt = _v.copy(this.center).sub(camera.position).length();
    const close = camToBelt < 4000;
    this.meshHi.visible = close;
    this.meshLo.visible = !close;

    // Rotate a subset of nearby rocks each frame.
    const mesh = close ? this.meshHi : this.meshLo;
    const count = this.positions.length;
    const budget = Math.min(count, 250);
    const start = (this._rot_i || 0) % count;
    for (let k = 0; k < budget; k++) {
      const i = (start + k) % count;
      const q = this.quats[i];
      const rx = this.rotRates[i * 3 + 0] * dt;
      const ry = this.rotRates[i * 3 + 1] * dt;
      const rz = this.rotRates[i * 3 + 2] * dt;
      q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
      const size = this.sizes[i];
      _m.compose(this.positions[i], q, _s.set(size, size, size));
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this._rot_i = start + budget;

    // Collision: only when close.
    if (shipPos && close) {
      this._collideShip(shipPos, shipVel);
    }
  }

  _collideShip(shipPos, shipVel) {
    // Check neighbours in a 3x3x3 cell cube.
    const gx = Math.floor(shipPos.x / this.cellSize);
    const gy = Math.floor(shipPos.y / this.cellSize);
    const gz = Math.floor(shipPos.z / this.cellSize);
    for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
    for (let z = -1; z <= 1; z++) {
      const key = `${gx + x}|${gy + y}|${gz + z}`;
      const list = this.hash.get(key);
      if (!list) continue;
      for (const i of list) {
        const p = this.positions[i];
        const r = this.sizes[i] * 1.0 + 12;
        const dx = shipPos.x - p.x;
        const dy = shipPos.y - p.y;
        const dz = shipPos.z - p.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < r * r) {
          const d = Math.max(0.0001, Math.sqrt(d2));
          const push = (r - d) + 0.1;
          shipPos.x += dx / d * push;
          shipPos.y += dy / d * push;
          shipPos.z += dz / d * push;
          if (shipVel) {
            // Reflect velocity away from the rock (lossy).
            const dot = (shipVel.x * dx + shipVel.y * dy + shipVel.z * dz) / d2;
            if (dot < 0) {
              shipVel.x -= 1.7 * dot * dx;
              shipVel.y -= 1.7 * dot * dy;
              shipVel.z -= 1.7 * dot * dz;
              // Lose some speed.
              shipVel.multiplyScalar(0.7);
            }
          }
        }
      }
    }
  }

  // Return the closest asteroid position within a given radius (for mining target).
  nearestAsteroid(shipPos, maxDist) {
    const gx = Math.floor(shipPos.x / this.cellSize);
    const gy = Math.floor(shipPos.y / this.cellSize);
    const gz = Math.floor(shipPos.z / this.cellSize);
    let best = null;
    let bestD2 = maxDist * maxDist;
    for (let x = -2; x <= 2; x++)
    for (let y = -1; y <= 1; y++)
    for (let z = -2; z <= 2; z++) {
      const key = `${gx + x}|${gy + y}|${gz + z}`;
      const list = this.hash.get(key);
      if (!list) continue;
      for (const i of list) {
        const p = this.positions[i];
        const d2 = (shipPos.x - p.x) ** 2 + (shipPos.y - p.y) ** 2 + (shipPos.z - p.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; best = p; }
      }
    }
    return best;
  }

  setLODCount(fraction) {
    // At low quality, hide a fraction of rocks.
    const count = this.positions.length;
    this.meshHi.count = Math.max(10, Math.floor(count * fraction));
    this.meshLo.count = this.meshHi.count;
  }

  dispose() {
    this.geoHi.dispose(); this.geoLo.dispose();
    this.meshHi.material.dispose();
  }
}

function makeRockGeometry(detail) {
  const geo = new THREE.IcosahedronGeometry(1, detail > 10 ? 2 : 1);
  const pos = geo.attributes.position;
  const rand = mulberry32(42);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 0.6 + 0.6 * rand();
    pos.setXYZ(i, x * n, y * n * 0.85, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}
