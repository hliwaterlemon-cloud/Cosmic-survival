// Planetary surface state: harvestable deposits and landing validation.
import { mulberry32 } from './rng.js';
import { terrainHeight, seaLevel, SURFACE_EXTENT } from '../shared/terrain.js';
import { ORES } from '../shared/constants.js';

// Which ores show up on which biome, roughly by plausibility.
const BIOME_ORES = {
  rocky:  ['silicate', 'iron', 'titanium', 'platinum'],
  desert: ['silicate', 'iron', 'gold', 'titanium'],
  ice:    ['silicate', 'tritium', 'titanium'],
  lava:   ['iron', 'titanium', 'iridium', 'platinum'],
  forest: ['silicate', 'iron', 'gold'],
  toxic:  ['silicate', 'iridium', 'tritium', 'antimatter'],
  ocean:  ['silicate', 'titanium', 'tritium'],
};

const DEPOSITS_PER_PLANET = 90;

const cache = new Map();   // planetId -> { deposits: [...] }

/**
 * Deterministic deposit layout for a planet. Positions are placed on the
 * terrain surface so the client can render them exactly where the server
 * thinks they are.
 */
export function surfaceFor(planet) {
  let state = cache.get(planet.id);
  if (state) return state;

  const rng = mulberry32((planet.seed ^ 0x5f3a) >>> 0);
  const pool = BIOME_ORES[planet.biome] || BIOME_ORES.rocky;
  const sea = seaLevel(planet.biome);
  const deposits = [];

  let attempts = 0;
  while (deposits.length < DEPOSITS_PER_PLANET && attempts < DEPOSITS_PER_PLANET * 8) {
    attempts++;
    const x = (rng() * 2 - 1) * (SURFACE_EXTENT * 0.92);
    const z = (rng() * 2 - 1) * (SURFACE_EXTENT * 0.92);
    // Keep the immediate landing pad clear so the area round the ship is open.
    if (Math.hypot(x, z) < 110) continue;
    const y = terrainHeight(x, z, planet.seed, planet.biome);
    // Don't drop deposits underwater/lava.
    if (sea !== null && y < sea + 2) continue;

    // Rarer ores are rarer here too.
    let ore = pool[Math.floor(rng() * pool.length)];
    if (ORES[ore] && rng() > ORES[ore].rarity * 3.5) ore = pool[0];

    const capacity = 6 + Math.floor(rng() * 14);
    deposits.push({
      id: `dep-${planet.id}-${deposits.length}`,
      pos: [x, y, z],
      ore,
      // How many units remain before it is mined out.
      remaining: capacity,
      // Regrowth ceiling — a deposit never exceeds what it started with.
      capacity,
      size: 2.2 + rng() * 3.0,
    });
  }

  state = { deposits, planetId: planet.id };
  cache.set(planet.id, state);
  return state;
}

/** Serialize deposits for the client (drops nothing sensitive, it's all public). */
export function serializeSurface(planet) {
  const s = surfaceFor(planet);
  return {
    planetId: planet.id,
    biome: planet.biome,
    seed: planet.seed,
    radius: planet.radius,
    atmosphere: planet.atmosphere,
    deposits: s.deposits.map((d) => ({
      id: d.id, pos: d.pos, ore: d.ore, remaining: d.remaining, size: d.size,
    })),
  };
}

/** Try to harvest one unit from a deposit. Returns the ore key or null. */
export function harvestDeposit(planet, depositId, playerPos) {
  const s = surfaceFor(planet);
  const dep = s.deposits.find((d) => d.id === depositId);
  if (!dep || dep.remaining <= 0) return null;
  const dx = playerPos[0] - dep.pos[0];
  const dy = playerPos[1] - dep.pos[1];
  const dz = playerPos[2] - dep.pos[2];
  if (dx * dx + dy * dy + dz * dz > 26 * 26) return null;   // must be close
  dep.remaining--;
  return dep.ore;
}

// One unit back per deposit per this many seconds. A stripped 12-unit deposit
// takes about twelve minutes to recover, which keeps a planet worth returning
// to without making deposits an infinite credit printer.
const REGEN_INTERVAL_MS = 60000;
let lastRegen = Date.now();

/**
 * Deposits regenerate slowly so a planet is not permanently stripped.
 *
 * This is driven by elapsed time, not by call count. It is invoked from the
 * 20Hz server tick, and an earlier version used a per-call probability
 * (2% per deposit per call) which worked out to 0.4 units per second - a
 * single harvest grew back in under three seconds and mining was free money.
 */
export function regenDeposits(now = Date.now()) {
  const elapsed = now - lastRegen;
  if (elapsed < REGEN_INTERVAL_MS) return;
  const steps = Math.floor(elapsed / REGEN_INTERVAL_MS);
  lastRegen += steps * REGEN_INTERVAL_MS;
  for (const state of cache.values()) {
    for (const d of state.deposits) {
      if (d.remaining < d.capacity) {
        d.remaining = Math.min(d.capacity, d.remaining + steps);
      }
    }
  }
}
