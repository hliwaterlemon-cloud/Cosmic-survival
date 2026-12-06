// Galaxy and per-system state. Authoritative.
import { WORLD, ORES, MARKET } from '../shared/constants.js';
import { mulberry32, hashString } from './rng.js';
import { loadWorld, saveWorld } from './persistence.js';

const SYSTEM_NAMES = [
  'Sol', 'Procyon', 'Altair', 'Vega', 'Rigel', 'Deneb', 'Antares', 'Canopus',
  'Arcturus', 'Capella', 'Betelgeuse', 'Sirius', 'Polaris', 'Aldebaran',
  'Spica', 'Regulus', 'Fomalhaut', 'Pollux', 'Castor', 'Mira', 'Algol',
  'Bellatrix', 'Alnilam', 'Mintaka', 'Alnitak', 'Hadar', 'Acrux', 'Gacrux',
  'Mizar', 'Alcor', 'Kochab', 'Thuban', 'Alphard', 'Diphda', 'Menkar',
  'Elnath', 'Nunki', 'Peacock', 'Shaula', 'Wezen', 'Adhara', 'Mirfak',
  'Dubhe', 'Merak', 'Phecda', 'Megrez', 'Alioth', 'Benetnasch', 'Zosma',
  'Chertan', 'Denebola', 'Alhena', 'Alkaid', 'Rastaban', 'Etamin', 'Yildun',
];

function pickOres(rng) {
  // Each belt favors a subset of the eight ore types.
  const choices = Object.keys(ORES);
  const belt = {};
  for (const ore of choices) {
    if (rng() < ORES[ore].rarity) {
      belt[ore] = 0.5 + rng() * 2.5;      // relative abundance
    }
  }
  if (Object.keys(belt).length === 0) belt.silicate = 1;
  return belt;
}

function genSystem(rng, index, name) {
  const beltCount = WORLD.BELTS_PER_SYSTEM.min
    + Math.floor(rng() * (WORLD.BELTS_PER_SYSTEM.max - WORLD.BELTS_PER_SYSTEM.min + 1));
  const belts = [];
  for (let b = 0; b < beltCount; b++) {
    const angle = rng() * Math.PI * 2;
    const dist = 1800 + rng() * 5200;
    const yOff = (rng() - 0.5) * 400;
    belts.push({
      id: `belt-${index}-${b}`,
      center: [Math.cos(angle) * dist, yOff, Math.sin(angle) * dist],
      radius: 600 + rng() * 600,
      thickness: 140 + rng() * 200,
      ores: pickOres(rng),
      seed: Math.floor(rng() * 0xffffffff),
      asteroids: WORLD.ASTEROIDS_PER_BELT,
    });
  }

  const planetCount = WORLD.PLANETS_PER_SYSTEM.min
    + Math.floor(rng() * (WORLD.PLANETS_PER_SYSTEM.max - WORLD.PLANETS_PER_SYSTEM.min + 1));
  const planets = [];
  for (let p = 0; p < planetCount; p++) {
    const angle = rng() * Math.PI * 2;
    const dist = 2500 + p * 1400 + rng() * 800;
    planets.push({
      id: `planet-${index}-${p}`,
      pos: [Math.cos(angle) * dist, (rng() - 0.5) * 120, Math.sin(angle) * dist],
      radius: 240 + rng() * 480,
      // One of several biomes — purely visual, consumed by the client shader.
      biome: ['rocky', 'ocean', 'desert', 'ice', 'gas', 'lava', 'forest', 'toxic'][Math.floor(rng() * 8)],
      atmosphere: rng() < 0.8,
      seed: Math.floor(rng() * 0xffffffff),
      rotation: (rng() - 0.5) * 0.06,
    });
  }

  const stationCount = WORLD.STATIONS_PER_SYSTEM.min
    + Math.floor(rng() * (WORLD.STATIONS_PER_SYSTEM.max - WORLD.STATIONS_PER_SYSTEM.min + 1));
  const stations = [];
  for (let s = 0; s < stationCount; s++) {
    const near = planets[Math.floor(rng() * planets.length)];
    const offsetAngle = rng() * Math.PI * 2;
    const offsetDist = near.radius + 300 + rng() * 400;
    stations.push({
      id: `station-${index}-${s}`,
      pos: [near.pos[0] + Math.cos(offsetAngle) * offsetDist, near.pos[1] + 40,
            near.pos[2] + Math.sin(offsetAngle) * offsetDist],
      name: `${name} Hub ${s + 1}`,
      market: initMarket(rng),
    });
  }

  // Nebula properties — consumed by the client's volumetric shader.
  const nebulaPalettes = [
    [0.45, 0.20, 0.85],   // violet
    [0.15, 0.55, 0.95],   // blue
    [0.95, 0.35, 0.35],   // crimson
    [0.25, 0.85, 0.65],   // emerald
    [0.95, 0.65, 0.20],   // gold
    [0.75, 0.25, 0.75],   // magenta
  ];
  const palette = nebulaPalettes[Math.floor(rng() * nebulaPalettes.length)];

  return {
    id: `sys-${index}`,
    name,
    index,
    galaxyPos: [0, 0, 0],   // filled in later
    belts,
    planets,
    stations,
    starColor: [0.9 + rng() * 0.1, 0.8 + rng() * 0.2, 0.6 + rng() * 0.4],
    starSize: 180 + rng() * 240,
    nebulaColor: palette,
    nebulaDensity: 0.35 + rng() * 0.9,
    seed: Math.floor(rng() * 0xffffffff),
    connections: [],
  };
}

function initMarket(rng) {
  const market = {};
  for (const ore of Object.keys(ORES)) {
    const base = ORES[ore].basePrice;
    market[ore] = {
      buyPrice: base * (0.9 + rng() * 0.4),
      sellPrice: base * (1.1 + rng() * 0.4),
      stock: Math.floor(100 + rng() * 400),
      base,
    };
  }
  return market;
}

export function createGalaxy() {
  const persisted = loadWorld();
  if (persisted) {
    console.log(`[world] loaded persisted galaxy (${persisted.systems.length} systems)`);
    return persisted;
  }

  const rng = mulberry32(hashString('cosmic-frontier-genesis'));
  const systems = [];
  for (let i = 0; i < WORLD.STAR_SYSTEM_COUNT; i++) {
    const name = SYSTEM_NAMES[i % SYSTEM_NAMES.length]
      + (i >= SYSTEM_NAMES.length ? `-${Math.floor(i / SYSTEM_NAMES.length) + 1}` : '');
    const sys = genSystem(rng, i, name);
    // Place systems in a loose 3D blob so the galaxy map has shape.
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(rng() * 2 - 1);
    const r = 50 + Math.pow(rng(), 0.6) * 450;
    sys.galaxyPos = [r * Math.sin(phi) * Math.cos(theta), (rng() - 0.5) * 80, r * Math.sin(phi) * Math.sin(theta)];
    systems.push(sys);
  }

  // Build a warp graph: each system connects to its N nearest.
  for (const sys of systems) {
    const distances = systems
      .filter((o) => o !== sys)
      .map((o) => ({
        id: o.id,
        d: Math.hypot(sys.galaxyPos[0] - o.galaxyPos[0], sys.galaxyPos[1] - o.galaxyPos[1], sys.galaxyPos[2] - o.galaxyPos[2]),
      }))
      .sort((a, b) => a.d - b.d);
    sys.connections = distances.slice(0, 3 + Math.floor(rng() * 3)).map((e) => ({ to: e.id, distance: e.d }));
  }

  const galaxy = { systems, lastTick: Date.now() };
  saveWorld(galaxy);
  console.log(`[world] generated new galaxy with ${systems.length} systems`);
  return galaxy;
}

export function tickMarkets(galaxy) {
  // Prices drift back toward base over time.
  for (const sys of galaxy.systems) {
    for (const station of sys.stations) {
      for (const ore of Object.keys(station.market)) {
        const m = station.market[ore];
        m.buyPrice += (m.base * 0.9 - m.buyPrice) * MARKET.recovery;
        m.sellPrice += (m.base * 1.1 - m.sellPrice) * MARKET.recovery;
      }
    }
  }
}

export function recordTrade(station, ore, qty, isPlayerBuying) {
  const m = station.market[ore];
  if (!m) return;
  const delta = qty * MARKET.elasticity * (isPlayerBuying ? 1 : -1);
  m.buyPrice *= 1 + delta;
  m.sellPrice *= 1 + delta;
  if (isPlayerBuying) m.stock = Math.max(0, m.stock - qty);
  else m.stock += qty;
}

export function findSystem(galaxy, id) {
  return galaxy.systems.find((s) => s.id === id);
}

export function findStation(sys, id) {
  return sys.stations.find((s) => s.id === id);
}
