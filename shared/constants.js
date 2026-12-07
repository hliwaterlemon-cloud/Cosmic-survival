// Shared constants. Loaded by both server (CommonJS wrapper) and client (ES module).
// Keep this file side-effect-free and dependency-free.

export const PROTOCOL_VERSION = 1;

export const TICK_RATE = 20;              // server physics ticks per second
export const BROADCAST_RATE = 20;         // snapshot broadcast rate
export const CLIENT_INTERP_DELAY_MS = 100;

export const WORLD = {
  SYSTEM_RADIUS: 8000,
  WARP_RANGE: 3,                          // links per jump
  STAR_SYSTEM_COUNT: 56,
  ASTEROIDS_PER_BELT: 450,
  BELTS_PER_SYSTEM: { min: 1, max: 4 },
  PLANETS_PER_SYSTEM: { min: 2, max: 5 },
  STATIONS_PER_SYSTEM: { min: 1, max: 3 },
};

export const SHIPS = {
  hummingbird: {
    name: 'Hummingbird',
    maxHull: 100,
    maxShield: 60,
    shieldRegen: 3,
    maxFuel: 500,
    maxOxygen: 1200,
    maxHeat: 100,
    cargo: 40,
    thrust: 85,
    agility: 2.2,
    maxSpeed: 220,
    radarRange: 2500,
    price: 0,
  },
  orca: {
    name: 'Orca Hauler',
    maxHull: 260,
    maxShield: 140,
    shieldRegen: 4,
    maxFuel: 1800,
    maxOxygen: 4000,
    maxHeat: 180,
    cargo: 320,
    thrust: 55,
    agility: 1.0,
    maxSpeed: 150,
    radarRange: 3200,
    price: 85000,
  },
  dragon: {
    name: 'Dragon Frigate',
    maxHull: 420,
    maxShield: 320,
    shieldRegen: 7,
    maxFuel: 950,
    maxOxygen: 2600,
    maxHeat: 240,
    cargo: 95,
    thrust: 140,
    agility: 1.8,
    maxSpeed: 265,
    radarRange: 4200,
    price: 220000,
  },
};

export const ORES = {
  silicate:   { name: 'Silicate',    color: 0x7a8a9a, basePrice: 8,   rarity: 1.0 },
  iron:       { name: 'Iron Ore',    color: 0xa47454, basePrice: 15,  rarity: 0.8 },
  titanium:   { name: 'Titanium',    color: 0xcfd6dd, basePrice: 48,  rarity: 0.45 },
  gold:       { name: 'Gold',        color: 0xf6c46a, basePrice: 180, rarity: 0.14 },
  platinum:   { name: 'Platinum',    color: 0xe6e4df, basePrice: 320, rarity: 0.08 },
  tritium:    { name: 'Tritium',     color: 0x60e0ff, basePrice: 480, rarity: 0.05 },
  iridium:    { name: 'Iridium',     color: 0xa875ff, basePrice: 820, rarity: 0.02 },
  antimatter: { name: 'Antimatter',  color: 0xff4edc, basePrice: 2200, rarity: 0.006 },
};

export const WEAPONS = {
  plasmaMk1: { name: 'Plasma Mk I',  damage: 6,  rate: 7,  speed: 1200, heat: 3, range: 900 },
  plasmaMk2: { name: 'Plasma Mk II', damage: 11, rate: 9,  speed: 1400, heat: 4, range: 1100, price: 30000 },
  plasmaMk3: { name: 'Plasma Mk III',damage: 18, rate: 10, speed: 1700, heat: 5, range: 1400, price: 90000 },
  missileHoming: { name: 'Homing Missile', damage: 55, rate: 1, speed: 420, heat: 10, range: 2200, lockTime: 1.5, price: 12000 },
};

// Survival drain per real-time second while piloting.
export const DRAIN = {
  oxygen: 1.0,       // one unit per second
  fuelIdle: 0.05,
  fuelThrust: 0.4,
  fuelWarp: 25,      // per light-year jumped
  heatGain: 2.5,     // from afterburner / weapons
  heatDissipate: 1.0,
  hullFromHeatOverflow: 0.2,  // per over-threshold-per-second
};

export const MARKET = {
  elasticity: 0.004,       // how much prices move with trades
  recovery: 0.0008,        // drift back toward base per server tick
  stationMarkup: 0.15,     // station sells 15% over computed price
};

export const NET = {
  SNAPSHOT_HZ: 20,
  INPUT_HZ: 30,
  MAX_CHAT_LEN: 200,
};

export const STATION = {
  // At cruise speed (220 m/s) a 140m window is crossed in well under a second,
  // which made docking feel broken rather than demanding. 260m at 45 m/s is
  // still a deliberate approach but is actually hittable.
  dockRange: 260,
  dockSpeed: 45,           // must be slower than this to dock
  refuelPricePerUnit: 0.6,
  oxygenPricePerUnit: 0.25,
  repairPricePerHull: 2.0,
};
