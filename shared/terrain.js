// Planetary surface terrain — ONE implementation, imported by both the client
// (mesh generation + walking collision) and the server (movement validation).
//
// Keeping this shared is deliberate. The asteroid fields were originally
// generated separately on each side and drifted apart, which desynced
// collision and rubber-banded players. Terrain is far more sensitive to that
// (you would fall through the floor), so there is exactly one copy of the
// maths and both sides import it.

// ---- deterministic value noise -------------------------------------------

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) { return t * t * (3 - 2 * t); }

function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = smooth(xf), v = smooth(yf);
  const a = hash2(xi,     yi,     seed);
  const b = hash2(xi + 1, yi,     seed);
  const c = hash2(xi,     yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, seed, octaves) {
  let value = 0, amplitude = 0.5, frequency = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise(x * frequency, y * frequency, seed + i * 1013);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return value / norm;
}

// ---- per-biome terrain character ------------------------------------------
// amplitude: vertical scale in metres. scale: horizontal feature size.
// ridged: sharp mountain ridges rather than rolling hills.
export const BIOME_TERRAIN = {
  rocky:  { amplitude: 190, scale: 0.0045, octaves: 6, ridged: true,  seaLevel: null },
  ocean:  { amplitude: 70,  scale: 0.0030, octaves: 5, ridged: false, seaLevel: 12 },
  desert: { amplitude: 85,  scale: 0.0026, octaves: 5, ridged: false, seaLevel: null },
  ice:    { amplitude: 130, scale: 0.0038, octaves: 6, ridged: true,  seaLevel: 6 },
  lava:   { amplitude: 165, scale: 0.0050, octaves: 6, ridged: true,  seaLevel: 18 },
  forest: { amplitude: 110, scale: 0.0032, octaves: 6, ridged: false, seaLevel: 8 },
  toxic:  { amplitude: 95,  scale: 0.0036, octaves: 5, ridged: false, seaLevel: 14 },
  gas:    { amplitude: 0,   scale: 0.001,  octaves: 1, ridged: false, seaLevel: null },
};

export function terrainParams(biome) {
  return BIOME_TERRAIN[biome] || BIOME_TERRAIN.rocky;
}

/**
 * Surface height in metres at a local surface coordinate.
 * The surface is treated as a flat local tangent patch — the planet is big
 * enough relative to the walkable area that curvature is not worth modelling.
 *
 * @param {number} x  local east coordinate, metres
 * @param {number} z  local north coordinate, metres
 * @param {number} seed  planet seed
 * @param {string} biome
 */
export function terrainHeight(x, z, seed, biome) {
  const p = terrainParams(biome);
  if (p.amplitude === 0) return 0;

  const nx = x * p.scale;
  const nz = z * p.scale;

  let h = fbm(nx, nz, seed, p.octaves);

  if (p.ridged) {
    // Fold the noise to make sharp ridgelines instead of smooth domes.
    h = 1 - Math.abs(h * 2 - 1);
    h = h * h;
  }

  // Large-scale continent/basin variation so the area is not uniformly busy.
  const macro = fbm(nx * 0.18, nz * 0.18, seed + 7717, 3);
  h = h * (0.45 + macro * 0.9);

  let height = (h - 0.4) * p.amplitude;

  // Flatten a landing pad around the origin so you never spawn inside a cliff.
  const distFromPad = Math.sqrt(x * x + z * z);
  if (distFromPad < PAD_BLEND) {
    const padHeight = padHeightFor(seed, biome, p);
    const t = distFromPad < PAD_RADIUS
      ? 0
      : smooth((distFromPad - PAD_RADIUS) / (PAD_BLEND - PAD_RADIUS));
    height = padHeight * (1 - t) + height * t;
  }

  return height;
}

const PAD_RADIUS = 90;
const PAD_BLEND = 220;

// The pad height is constant for a given world, but terrainHeight() is called
// once per terrain vertex - tens of thousands of times - so computing it
// inline meant recomputing an identical fbm for every vertex near the origin.
const padCache = new Map();
function padHeightFor(seed, biome, params) {
  const key = `${seed}|${biome}`;
  let v = padCache.get(key);
  if (v === undefined) {
    v = (fbm(0, 0, seed, params.octaves) - 0.4) * params.amplitude * 0.3;
    padCache.set(key, v);
  }
  return v;
}

/** Sea/lava level for this biome, or null if the biome has no liquid. */
export function seaLevel(biome) {
  return terrainParams(biome).seaLevel;
}

/**
 * Surface gravity in m/s². Scaled from planet radius so big worlds feel
 * heavy and small ones floaty, clamped to stay playable.
 */
export function surfaceGravity(planetRadius) {
  return Math.max(4.5, Math.min(16, planetRadius * 0.028));
}

/** Gas giants and anything with no solid surface cannot be landed on. */
export function isLandable(planet) {
  return planet && planet.biome !== 'gas';
}

/** Half-width of the walkable area, metres. Beyond this the player is turned back. */
export const SURFACE_EXTENT = 2400;
