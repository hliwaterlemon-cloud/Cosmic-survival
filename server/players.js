// Player session state. Each connected WebSocket binds to one player record.
import { SHIPS, DRAIN, WEAPONS, STATION, NET } from '../shared/constants.js';
import { loadPlayer, savePlayer } from './persistence.js';
import { beltsForSystem } from './asteroid-field.js';

export function createPlayer(id, name, galaxy) {
  const saved = loadPlayer(name);
  const base = SHIPS.hummingbird;
  const systemId = saved?.state?.systemId || galaxy.systems[0].id;
  // Default spawn: offset from the first station in the starting system, well clear of the star.
  const sys = galaxy.systems.find((s) => s.id === systemId);
  const defaultStation = sys?.stations?.[0];
  const defaultStart = defaultStation
    ? [defaultStation.pos[0] + 200, defaultStation.pos[1] + 30, defaultStation.pos[2] + 200]
    : [1500, 60, 1500];
  const start = saved?.state?.pos || defaultStart;
  return {
    id,
    name,
    socket: null,
    ship: saved?.ship || 'hummingbird',
    credits: saved?.credits ?? 500,
    cargo: saved?.cargo || {},
    weaponLoadout: saved?.weaponLoadout || ['plasmaMk1'],
    discoveredSystems: new Set(saved?.discoveredSystems || [systemId]),
    state: {
      systemId,
      pos: start,
      vel: [0, 0, 0],
      // Quaternion as [x,y,z,w]
      quat: [0, 0, 0, 1],
      throttle: 0,
      afterburner: false,
      hull: saved?.state?.hull ?? base.maxHull,
      shield: saved?.state?.shield ?? base.maxShield,
      fuel: saved?.state?.fuel ?? base.maxFuel,
      oxygen: saved?.state?.oxygen ?? base.maxOxygen,
      heat: saved?.state?.heat ?? 0,
      dockedAt: null,
      targetId: null,
      missileLockT: 0,
      warpTarget: null,
      warpProgress: 0,
    },
    input: {
      throttle: 0,
      yaw: 0, pitch: 0, roll: 0,
      afterburner: false,
      firePrimary: false,
      fireSecondary: false,
      mining: false,
    },
    weaponCooldown: {},
    lastFireTime: {},
    chat: [],
    alive: true,
    joinedAt: Date.now(),
    lastSave: 0,
  };
}

export function shipStats(player) {
  return SHIPS[player.ship];
}

export function applyInput(player, input) {
  player.input.throttle = Math.max(-1, Math.min(1, +input.throttle || 0));
  player.input.yaw = Math.max(-1, Math.min(1, +input.yaw || 0));
  player.input.pitch = Math.max(-1, Math.min(1, +input.pitch || 0));
  player.input.roll = Math.max(-1, Math.min(1, +input.roll || 0));
  player.input.afterburner = !!input.afterburner;
  player.input.firePrimary = !!input.firePrimary;
  player.input.fireSecondary = !!input.fireSecondary;
  player.input.mining = !!input.mining;
  player.input.flightAssist = input.flightAssist !== false;
  if (input.targetId !== undefined) player.state.targetId = input.targetId;
}

// Quaternion helpers (right-hand)
function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function quatFromAxisAngle(axis, angle) {
  const half = angle * 0.5;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}
function quatNormalize(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}
function quatRotateVec(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}

export function stepPlayerPhysics(player, dt, system) {
  const stats = shipStats(player);
  const s = player.state;
  if (!player.alive) return;
  if (s.dockedAt) {
    // Decay velocity to zero when docked.
    s.vel[0] *= 0.9; s.vel[1] *= 0.9; s.vel[2] *= 0.9;
    return;
  }

  // Rotation integration. Sign conventions must match the client
  // (game/input.js and game/ship.js): yaw > 0 => right, pitch > 0 => nose up,
  // roll > 0 => roll right. Rotation about +Y by a positive angle swings the
  // nose LEFT in a right-handed space, so yaw and roll are negated here.
  const rate = stats.agility;
  const yawQ   = quatFromAxisAngle([0, 1, 0], -player.input.yaw   * rate * dt);
  const pitchQ = quatFromAxisAngle([1, 0, 0],  player.input.pitch * rate * dt);
  const rollQ  = quatFromAxisAngle([0, 0, 1], -player.input.roll  * rate * dt);
  let q = quatMul(s.quat, yawQ);
  q = quatMul(q, pitchQ);
  q = quatMul(q, rollQ);
  s.quat = quatNormalize(q);

  // Forward thrust
  const forward = quatRotateVec(s.quat, [0, 0, -1]);
  let thrust = stats.thrust * player.input.throttle;
  if (player.input.afterburner && player.input.throttle > 0 && s.fuel > 0) thrust *= 2.1;
  s.vel[0] += forward[0] * thrust * dt;
  s.vel[1] += forward[1] * thrust * dt;
  s.vel[2] += forward[2] * thrust * dt;

  // Soft cap speed
  const speed = Math.hypot(s.vel[0], s.vel[1], s.vel[2]);
  const maxSpeed = stats.maxSpeed * (player.input.afterburner ? 1.7 : 1.0);
  if (speed > maxSpeed) {
    const k = maxSpeed / speed;
    s.vel[0] *= k; s.vel[1] *= k; s.vel[2] *= k;
  }

  // Flight assist: steer existing momentum toward where the nose points, so
  // the ship flies where it is aimed instead of drifting along its old
  // heading after a turn. Mirrors the client's prediction in game/ship.js.
  if (player.input.flightAssist !== false) {
    const sp = Math.hypot(s.vel[0], s.vel[1], s.vel[2]);
    if (sp > 0.5) {
      const k = Math.min(1, 2.5 * dt);
      s.vel[0] += (forward[0] * sp - s.vel[0]) * k;
      s.vel[1] += (forward[1] * sp - s.vel[1]) * k;
      s.vel[2] += (forward[2] * sp - s.vel[2]) * k;
    }
  }

  // Drag (very slight — space is mostly empty, but we need some feel)
  const drag = 0.02 * dt;
  s.vel[0] *= 1 - drag;
  s.vel[1] *= 1 - drag;
  s.vel[2] *= 1 - drag;

  s.pos[0] += s.vel[0] * dt;
  s.pos[1] += s.vel[1] * dt;
  s.pos[2] += s.vel[2] * dt;

  // Asteroid collision, resolved the same way the client does it. Keeping
  // these in agreement is what stops the client from being yanked backwards
  // every time it rounds a rock the server didn't know about.
  if (system) {
    for (const belt of beltsForSystem(system)) {
      if (belt.isNear(s.pos)) belt.collide(s.pos, s.vel);
    }
  }
}

export function stepSurvival(player, dt) {
  const stats = shipStats(player);
  const s = player.state;
  if (!player.alive) return;
  if (s.dockedAt) {
    // Docked: oxygen and fuel do not drain, hull slowly recovers.
    s.hull = Math.min(stats.maxHull, s.hull + 4 * dt);
    s.shield = Math.min(stats.maxShield, s.shield + stats.shieldRegen * 2 * dt);
    s.heat = Math.max(0, s.heat - DRAIN.heatDissipate * 4 * dt);
    return;
  }

  s.oxygen = Math.max(0, s.oxygen - DRAIN.oxygen * dt);
  const fuelUse = DRAIN.fuelIdle + Math.abs(player.input.throttle) * DRAIN.fuelThrust
    + (player.input.afterburner ? DRAIN.fuelThrust * 1.4 : 0);
  s.fuel = Math.max(0, s.fuel - fuelUse * dt);

  // Heat
  if (player.input.afterburner) s.heat += DRAIN.heatGain * dt;
  s.heat = Math.max(0, s.heat - DRAIN.heatDissipate * dt);
  if (s.heat > stats.maxHeat) {
    const overflow = s.heat - stats.maxHeat;
    s.hull = Math.max(0, s.hull - DRAIN.hullFromHeatOverflow * overflow * dt);
  }

  // Shield regen
  s.shield = Math.min(stats.maxShield, s.shield + stats.shieldRegen * dt);

  // Oxygen starvation hurts hull
  if (s.oxygen <= 0) s.hull = Math.max(0, s.hull - 2 * dt);
  // Fuel starvation stops you from thrusting (handled by input, nothing here)

  if (s.hull <= 0) {
    player.alive = false;
  }
}

export function respawn(player, galaxy) {
  const stats = shipStats(player);
  const sys = galaxy.systems[0];
  player.state.systemId = sys.id;
  // Spawn near first station.
  const st = sys.stations[0];
  player.state.pos = [st.pos[0] + 150, st.pos[1], st.pos[2] + 150];
  player.state.vel = [0, 0, 0];
  player.state.hull = stats.maxHull;
  player.state.shield = stats.maxShield;
  player.state.fuel = stats.maxFuel;
  player.state.oxygen = stats.maxOxygen;
  player.state.heat = 0;
  player.state.dockedAt = null;
  player.state.warpTarget = null;
  player.state.warpProgress = 0;
  // Death penalty: lose cargo and 20% of credits.
  player.cargo = {};
  player.credits = Math.floor(player.credits * 0.8);
  player.alive = true;
}

export function trySave(player) {
  const now = Date.now();
  if (now - player.lastSave < 5000) return;
  player.lastSave = now;
  const data = {
    ship: player.ship,
    credits: player.credits,
    cargo: player.cargo,
    weaponLoadout: player.weaponLoadout,
    discoveredSystems: [...player.discoveredSystems],
    state: {
      systemId: player.state.systemId,
      pos: player.state.pos,
      hull: player.state.hull,
      shield: player.state.shield,
      fuel: player.state.fuel,
      oxygen: player.state.oxygen,
    },
  };
  try {
    savePlayer(player.name, data);
  } catch (err) {
    console.warn('[player] save failed for', player.name, err.message);
  }
}

export function clampDockingWindow(player, galaxy) {
  // If close enough and slow enough to a station, auto-dock.
  const sys = galaxy.systems.find((s) => s.id === player.state.systemId);
  if (!sys) return;
  const vx = player.state.vel[0], vy = player.state.vel[1], vz = player.state.vel[2];
  const speed = Math.hypot(vx, vy, vz);
  if (speed > STATION.dockSpeed) {
    player.state.dockedAt = null;
    return;
  }
  for (const st of sys.stations) {
    const dx = st.pos[0] - player.state.pos[0];
    const dy = st.pos[1] - player.state.pos[1];
    const dz = st.pos[2] - player.state.pos[2];
    if (dx * dx + dy * dy + dz * dz < STATION.dockRange * STATION.dockRange) {
      player.state.dockedAt = st.id;
      return;
    }
  }
  player.state.dockedAt = null;
}
