// Server-side asteroid collision.
//
// The client renders belts from a seeded PRNG (client/src/render/asteroids.js).
// This file regenerates the SAME rock positions and sizes from the same seed so
// the server can resolve collisions identically. Without this the server flies
// ships straight through rocks while the client pushes them out, the two
// positions diverge permanently, and the player gets yanked backwards.
//
// CRITICAL: the RNG call ORDER here must match AsteroidBelt's constructor
// exactly - 11 calls per asteroid - or every rock lands somewhere else.
// If you change generation in one file, change it in the other.

import { mulberry32 } from './rng.js';

const CELL_SIZE = 200;

export class ServerAsteroidBelt {
  constructor(belt) {
    this.id = belt.id;
    this.center = belt.center;
    this.radius = belt.radius;

    const rng = mulberry32(belt.seed);
    const count = belt.asteroids;
    this.positions = new Float64Array(count * 3);
    // Float32Array to match the client's storage exactly - it keeps sizes in a
    // Float32Array, and using float64 here leaves a ~2e-6 mismatch in every
    // collision radius. Harmless in practice, but matching costs nothing and
    // means the two fields are bit-identical.
    this.sizes = new Float32Array(count);
    this.hash = new Map();

    for (let i = 0; i < count; i++) {
      // --- must mirror client AsteroidBelt, call for call ---
      const ang = rng() * Math.PI * 2;                        // 1
      const r = this.radius * (0.7 + Math.pow(rng(), 0.6) * 0.6); // 2
      const y = (rng() - 0.5) * belt.thickness;               // 3
      const jitter = (rng() - 0.5) * 60;                      // 4
      const px = this.center[0] + Math.cos(ang) * r + jitter;
      const py = this.center[1] + y;
      const pz = this.center[2] + Math.sin(ang) * r + jitter;
      const size = 6 + Math.pow(rng(), 2.2) * 42;             // 5
      rng(); rng(); rng();                                    // 6,7,8  rotation rates
      rng(); rng(); rng();                                    // 9,10,11 initial euler
      // --- end mirrored block ---

      this.positions[i * 3 + 0] = px;
      this.positions[i * 3 + 1] = py;
      this.positions[i * 3 + 2] = pz;
      this.sizes[i] = size;

      const key = cellKey(px, py, pz);
      let bucket = this.hash.get(key);
      if (!bucket) { bucket = []; this.hash.set(key, bucket); }
      bucket.push(i);
    }
  }

  // Push `pos` (3-array, mutated) out of any rock it overlaps and reflect
  // `vel` (3-array, mutated) off the surface. Mirrors AsteroidBelt._collideShip.
  collide(pos, vel) {
    const gx = Math.floor(pos[0] / CELL_SIZE);
    const gy = Math.floor(pos[1] / CELL_SIZE);
    const gz = Math.floor(pos[2] / CELL_SIZE);
    let hit = false;

    for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
    for (let z = -1; z <= 1; z++) {
      const bucket = this.hash.get(`${gx + x}|${gy + y}|${gz + z}`);
      if (!bucket) continue;
      for (const i of bucket) {
        const ax = this.positions[i * 3 + 0];
        const ay = this.positions[i * 3 + 1];
        const az = this.positions[i * 3 + 2];
        const r = this.sizes[i] + 12;
        const dx = pos[0] - ax;
        const dy = pos[1] - ay;
        const dz = pos[2] - az;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r) continue;

        hit = true;
        const d = Math.max(0.0001, Math.sqrt(d2));
        const push = (r - d) + 0.1;
        pos[0] += (dx / d) * push;
        pos[1] += (dy / d) * push;
        pos[2] += (dz / d) * push;

        const dot = (vel[0] * dx + vel[1] * dy + vel[2] * dz) / d2;
        if (dot < 0) {
          vel[0] -= 1.7 * dot * dx;
          vel[1] -= 1.7 * dot * dy;
          vel[2] -= 1.7 * dot * dz;
          vel[0] *= 0.7; vel[1] *= 0.7; vel[2] *= 0.7;
        }
      }
    }
    return hit;
  }

  // Cheap early-out so we only hash-probe when the ship is near the belt.
  isNear(pos) {
    const dx = pos[0] - this.center[0];
    const dy = pos[1] - this.center[1];
    const dz = pos[2] - this.center[2];
    const reach = this.radius + 800;
    return dx * dx + dy * dy + dz * dz < reach * reach;
  }
}

function cellKey(x, y, z) {
  return `${Math.floor(x / CELL_SIZE)}|${Math.floor(y / CELL_SIZE)}|${Math.floor(z / CELL_SIZE)}`;
}

// Belts are expensive to build (450 rocks each) and never change, so build
// each system's belts once on first use and keep them.
const cache = new Map();

export function beltsForSystem(sys) {
  let belts = cache.get(sys.id);
  if (!belts) {
    belts = sys.belts.map((b) => new ServerAsteroidBelt(b));
    cache.set(sys.id, belts);
  }
  return belts;
}
