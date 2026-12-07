// HTTP + WebSocket server entry point.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { TICK_RATE, BROADCAST_RATE, NET, SHIPS, ORES, WEAPONS, STATION, DRAIN } from '../shared/constants.js';
import { createGalaxy, tickMarkets, recordTrade, findSystem, findStation } from './world.js';
import { saveWorld } from './persistence.js';
import {
  createPlayer, applyInput, stepPlayerPhysics, stepSurvival,
  shipStats, respawn, trySave, clampDockingWindow,
  applySurfaceMove, tryLand, tryTakeoff, LANDING_ALTITUDE, LANDING_SPEED,
} from './players.js';
import { serializeSurface, harvestDeposit, regenDeposits, surfaceFor } from './surface.js';
import { isLandable } from '../shared/terrain.js';
import {
  createCombatState, fireWeapon, stepCombat, snapshotProjectiles, flushHits,
} from './combat.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.join(__dirname, '..', 'client');

// -------- Static file server (serves client/public + client/src + shared) --------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.mjs':  'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.wasm': 'application/wasm',
  '.map':  'application/json',
};

function resolveFile(reqUrl) {
  let url = decodeURIComponent(reqUrl.split('?')[0]);
  if (url === '/' || url === '') url = '/index.html';

  // Map /shared/* to the shared folder.
  if (url.startsWith('/shared/')) {
    return path.join(__dirname, '..', url);
  }
  // Map /src/* to client/src/*.
  if (url.startsWith('/src/')) {
    return path.join(CLIENT_ROOT, url);
  }
  // Map /vendor/three/ to node_modules/three
  if (url.startsWith('/vendor/three/')) {
    return path.join(__dirname, 'node_modules', 'three', url.slice('/vendor/three/'.length));
  }
  // Everything else from client/public.
  return path.join(CLIENT_ROOT, 'public', url);
}

const httpServer = http.createServer((req, res) => {
  const file = resolveFile(req.url);
  // Prevent escape outside the project root.
  const projectRoot = path.join(__dirname, '..');
  if (!file.startsWith(projectRoot)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('404 ' + req.url);
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
});

const PORT = process.env.PORT || 8080;
// Bind to 0.0.0.0 so platforms like Render / Fly / Railway can reach us.
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[http]  listening on 0.0.0.0:${PORT}`);
});

// -------- WebSocket server --------

const wss = new WebSocketServer({ server: httpServer });
const galaxy = createGalaxy();
const players = new Map();        // id -> player
const combatBySystem = new Map(); // systemId -> combat state
let nextPlayerId = 1;

function combatFor(systemId) {
  if (!combatBySystem.has(systemId)) combatBySystem.set(systemId, createCombatState());
  return combatBySystem.get(systemId);
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcastToSystem(systemId, msg, exceptId) {
  for (const p of players.values()) {
    if (p.state.systemId !== systemId) continue;
    if (p.id === exceptId) continue;
    send(p.socket, msg);
  }
}

function broadcastAll(msg) {
  for (const p of players.values()) send(p.socket, msg);
}

wss.on('connection', (ws) => {
  const id = nextPlayerId++;
  let player = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (!player) {
      if (msg.type !== 'hello') return;
      const name = String(msg.name || 'Pilot').slice(0, 24).trim() || `Pilot-${id}`;
      player = createPlayer(id, name, galaxy);
      player.socket = ws;
      players.set(id, player);
      console.log(`[net] ${name} joined (id=${id})`);
      // Send initial world + self.
      send(ws, {
        type: 'welcome',
        selfId: id,
        name: player.name,
        galaxy: galaxy.systems.map(simpleSystem),
        constants: { SHIPS, ORES, WEAPONS, STATION, DRAIN },
        self: serializePlayer(player, true),
      });
      broadcastToSystem(player.state.systemId, { type: 'playerJoin', player: serializePlayer(player) }, id);
      return;
    }

    switch (msg.type) {
      case 'input':
        applyInput(player, msg.input || {});
        // Echoed back in the next 'self' so the client can measure round-trip
        // time and compensate for how stale our position report is.
        if (typeof msg.ct === 'number') player.lastClientTime = msg.ct;
        break;
      case 'fire':
        tryFire(player, msg.weapon);
        break;
      case 'warp':
        tryWarp(player, msg.systemId);
        break;
      case 'buy':
        tryTrade(player, msg, true);
        break;
      case 'sell':
        tryTrade(player, msg, false);
        break;
      case 'refuel':
        tryRefuel(player);
        break;
      case 'repair':
        tryRepair(player);
        break;
      case 'buyShip':
        tryBuyShip(player, msg.ship);
        break;
      case 'buyWeapon':
        tryBuyWeapon(player, msg.weapon);
        break;
      case 'mine':
        tryMine(player, msg);
        break;
      case 'land':
        doLand(player, msg.planetId);
        break;
      case 'takeoff':
        doTakeoff(player);
        break;
      case 'surfaceMove':
        {
          const sys = findSystem(galaxy, player.state.systemId);
          const planet = sys?.planets.find((p) => p.id === player.state.landedOn);
          if (planet) applySurfaceMove(player, planet, msg.pos || [0, 0, 0], msg.yaw);
        }
        break;
      case 'harvest':
        doHarvest(player, msg.depositId);
        break;
      case 'chat':
        tryChat(player, String(msg.text || ''));
        break;
      case 'respawn':
        if (!player.alive) {
          respawn(player, galaxy);
          send(ws, { type: 'self', self: serializePlayer(player, true) });
        }
        break;
    }
  });

  ws.on('close', () => {
    if (!player) return;
    console.log(`[net] ${player.name} left`);
    trySave(player);
    broadcastToSystem(player.state.systemId, { type: 'playerLeave', id: player.id });
    players.delete(player.id);
  });

  ws.on('error', () => {});
});

function simpleSystem(sys) {
  return {
    id: sys.id,
    name: sys.name,
    index: sys.index,
    galaxyPos: sys.galaxyPos,
    starColor: sys.starColor,
    starSize: sys.starSize,
    nebulaColor: sys.nebulaColor,
    nebulaDensity: sys.nebulaDensity,
    seed: sys.seed,
    connections: sys.connections,
    planets: sys.planets,
    stations: sys.stations.map((s) => ({ id: s.id, name: s.name, pos: s.pos })),
    belts: sys.belts.map((b) => ({ id: b.id, center: b.center, radius: b.radius, thickness: b.thickness, seed: b.seed, asteroids: b.asteroids, ores: Object.keys(b.ores) })),
  };
}

function serializePlayer(p, includePrivate = false) {
  const base = {
    id: p.id,
    name: p.name,
    ship: p.ship,
    systemId: p.state.systemId,
    pos: p.state.pos,
    vel: p.state.vel,
    quat: p.state.quat,
    throttle: p.input.throttle,
    afterburner: p.input.afterburner,
    docked: !!p.state.dockedAt,
    warping: !!p.state.warpTarget,
    alive: p.alive,
    landedOn: p.state.landedOn || null,
    surfacePos: p.state.surfacePos,
    surfaceYaw: p.state.surfaceYaw,
  };
  if (includePrivate) {
    base.credits = p.credits;
    base.cargo = p.cargo;
    base.weaponLoadout = p.weaponLoadout;
    base.discoveredSystems = [...p.discoveredSystems];
    base.hull = p.state.hull;
    base.shield = p.state.shield;
    base.fuel = p.state.fuel;
    base.oxygen = p.state.oxygen;
    base.heat = p.state.heat;
    base.maxHull = shipStats(p).maxHull;
    base.maxShield = shipStats(p).maxShield;
    base.maxFuel = shipStats(p).maxFuel;
    base.maxOxygen = shipStats(p).maxOxygen;
    base.maxHeat = shipStats(p).maxHeat;
    base.maxCargo = shipStats(p).cargo;
  }
  return base;
}

// -------- Actions --------

function tryFire(player, weaponKey) {
  if (!player.alive || player.state.dockedAt) return;
  if (!player.weaponLoadout.includes(weaponKey)) return;
  const now = Date.now() / 1000;
  const last = player.lastFireTime[weaponKey] || 0;
  const w = WEAPONS[weaponKey];
  if (now - last < 1 / w.rate) return;
  player.lastFireTime[weaponKey] = now;
  // Direction = ship forward.
  const q = player.state.quat;
  const forward = quatRotateVec(q, [0, 0, -1]);
  const origin = [player.state.pos[0] + forward[0] * 18, player.state.pos[1] + forward[1] * 18, player.state.pos[2] + forward[2] * 18];
  const combat = combatFor(player.state.systemId);
  fireWeapon(combat, player.id, weaponKey, origin, forward, player.state.targetId);
  // tag the projectile with its system (used in step)
  for (const p of combat.projectiles.values()) if (!p.systemId) p.systemId = player.state.systemId;
  // Heat and fuel cost
  player.state.heat += w.heat * 0.5;
  broadcastToSystem(player.state.systemId, {
    type: 'fire',
    ownerId: player.id,
    weapon: weaponKey,
    origin,
    dir: forward,
    target: player.state.targetId || null,
  });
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

function tryWarp(player, targetSystemId) {
  if (!player.alive || !player.state.dockedAt) {
    send(player.socket, { type: 'warpDenied', reason: 'Must be docked to warp.' });
    return;
  }
  const curSys = findSystem(galaxy, player.state.systemId);
  if (!curSys) return;
  const link = curSys.connections.find((c) => c.to === targetSystemId);
  if (!link) {
    send(player.socket, { type: 'warpDenied', reason: 'No warp link to that system.' });
    return;
  }
  const fuelCost = Math.ceil(link.distance * (DRAIN.fuelWarp / 100));
  if (player.state.fuel < fuelCost) {
    send(player.socket, { type: 'warpDenied', reason: 'Not enough fuel.' });
    return;
  }
  player.state.fuel -= fuelCost;
  player.state.systemId = targetSystemId;
  player.state.pos = warpArrivalPoint(findSystem(galaxy, targetSystemId));
  player.state.vel = [0, 0, 0];
  player.state.dockedAt = null;
  player.discoveredSystems.add(targetSystemId);
  broadcastToSystem(curSys.id, { type: 'playerLeave', id: player.id });
  broadcastToSystem(targetSystemId, { type: 'playerJoin', player: serializePlayer(player) }, player.id);
  send(player.socket, {
    type: 'warpComplete',
    systemId: targetSystemId,
    self: serializePlayer(player, true),
  });
}

function tryTrade(player, msg, isBuying) {
  if (!player.state.dockedAt) return;
  const sys = findSystem(galaxy, player.state.systemId);
  const st = findStation(sys, player.state.dockedAt);
  if (!st) return;
  const ore = String(msg.ore || '');
  const qty = Math.max(1, Math.floor(+msg.qty || 0));
  const m = st.market[ore];
  if (!m) return;
  const cap = shipStats(player).cargo;
  const usedCargo = Object.values(player.cargo).reduce((a, b) => a + b, 0);

  if (isBuying) {
    const price = m.buyPrice * (1 + 0) * qty;
    const canFit = Math.min(qty, cap - usedCargo, m.stock);
    const realQty = Math.max(0, canFit);
    if (realQty <= 0) {
      send(player.socket, { type: 'tradeDenied', reason: 'No room or no stock.' });
      return;
    }
    const cost = Math.ceil(m.buyPrice * realQty * (1 + 0.15));
    if (player.credits < cost) {
      send(player.socket, { type: 'tradeDenied', reason: 'Not enough credits.' });
      return;
    }
    player.credits -= cost;
    player.cargo[ore] = (player.cargo[ore] || 0) + realQty;
    recordTrade(st, ore, realQty, true);
  } else {
    const have = player.cargo[ore] || 0;
    const sellQty = Math.min(qty, have);
    if (sellQty <= 0) {
      send(player.socket, { type: 'tradeDenied', reason: "You don't have that cargo." });
      return;
    }
    const payout = Math.floor(m.sellPrice * sellQty);
    player.credits += payout;
    player.cargo[ore] -= sellQty;
    if (player.cargo[ore] <= 0) delete player.cargo[ore];
    recordTrade(st, ore, sellQty, false);
  }
  send(player.socket, {
    type: 'tradeOk',
    self: serializePlayer(player, true),
    market: st.market,
  });
}

function tryRefuel(player) {
  if (!player.state.dockedAt) return;
  const stats = shipStats(player);
  const need = stats.maxFuel - player.state.fuel + stats.maxOxygen - player.state.oxygen;
  const fuelNeed = stats.maxFuel - player.state.fuel;
  const o2Need   = stats.maxOxygen - player.state.oxygen;
  const cost = Math.ceil(fuelNeed * STATION.refuelPricePerUnit + o2Need * STATION.oxygenPricePerUnit);
  if (player.credits < cost) {
    send(player.socket, { type: 'tradeDenied', reason: `Refuel costs ${cost}c.` });
    return;
  }
  player.credits -= cost;
  player.state.fuel = stats.maxFuel;
  player.state.oxygen = stats.maxOxygen;
  send(player.socket, { type: 'self', self: serializePlayer(player, true) });
}

function tryRepair(player) {
  if (!player.state.dockedAt) return;
  const stats = shipStats(player);
  const need = stats.maxHull - player.state.hull;
  const cost = Math.ceil(need * STATION.repairPricePerHull);
  if (player.credits < cost) {
    send(player.socket, { type: 'tradeDenied', reason: `Repair costs ${cost}c.` });
    return;
  }
  player.credits -= cost;
  player.state.hull = stats.maxHull;
  send(player.socket, { type: 'self', self: serializePlayer(player, true) });
}

function tryBuyShip(player, shipKey) {
  if (!player.state.dockedAt) return;
  const s = SHIPS[shipKey];
  if (!s) return;
  if (player.credits < s.price) {
    send(player.socket, { type: 'tradeDenied', reason: 'Not enough credits.' });
    return;
  }
  player.credits -= s.price;
  player.ship = shipKey;
  player.state.hull = s.maxHull;
  player.state.shield = s.maxShield;
  player.state.fuel = s.maxFuel;
  player.state.oxygen = s.maxOxygen;
  send(player.socket, { type: 'self', self: serializePlayer(player, true) });
}

function tryBuyWeapon(player, weaponKey) {
  if (!player.state.dockedAt) return;
  const w = WEAPONS[weaponKey];
  if (!w || !w.price) return;
  if (player.weaponLoadout.includes(weaponKey)) return;
  if (player.credits < w.price) {
    send(player.socket, { type: 'tradeDenied', reason: 'Not enough credits.' });
    return;
  }
  player.credits -= w.price;
  player.weaponLoadout.push(weaponKey);
  send(player.socket, { type: 'self', self: serializePlayer(player, true) });
}

function tryMine(player, msg) {
  if (!player.alive || player.state.dockedAt) return;
  const sys = findSystem(galaxy, player.state.systemId);
  if (!sys) return;
  const belt = sys.belts.find((b) => b.id === msg.beltId);
  if (!belt) return;
  // Must be reasonably close to belt center.
  const dx = player.state.pos[0] - belt.center[0];
  const dy = player.state.pos[1] - belt.center[1];
  const dz = player.state.pos[2] - belt.center[2];
  const d = Math.hypot(dx, dy, dz);
  if (d > belt.radius + 400) {
    send(player.socket, { type: 'mineDenied', reason: 'Too far from belt.' });
    return;
  }
  // Cargo check.
  const stats = shipStats(player);
  const used = Object.values(player.cargo).reduce((a, b) => a + b, 0);
  if (used >= stats.cargo) {
    send(player.socket, { type: 'mineDenied', reason: 'Cargo full.' });
    return;
  }
  // Random yield from belt's ore distribution.
  const totalWeight = Object.values(belt.ores).reduce((a, b) => a + b, 0);
  let roll = Math.random() * totalWeight;
  let picked = Object.keys(belt.ores)[0];
  for (const [ore, weight] of Object.entries(belt.ores)) {
    roll -= weight;
    if (roll <= 0) { picked = ore; break; }
  }
  const qty = 1;
  player.cargo[picked] = (player.cargo[picked] || 0) + qty;
  send(player.socket, {
    type: 'mined',
    ore: picked,
    qty,
    cargo: player.cargo,
    pos: msg.asteroidPos || player.state.pos,
  });
}

function doLand(player, planetId) {
  const sys = findSystem(galaxy, player.state.systemId);
  if (!sys) return;
  let planet = sys.planets.find((p) => p.id === planetId);
  // If the client didn't name one, pick the nearest landable planet in range.
  if (!planet) planet = nearestLandablePlanet(player, sys);
  const result = tryLand(player, planet);
  if (!result.ok) {
    send(player.socket, { type: 'landDenied', reason: result.reason });
    return;
  }
  broadcastToSystem(sys.id, { type: 'playerLeave', id: player.id }, player.id);
  send(player.socket, {
    type: 'landed',
    surface: serializeSurface(planet),
    planet,
    self: serializePlayer(player, true),
  });
}

function doTakeoff(player) {
  const sys = findSystem(galaxy, player.state.systemId);
  const planet = sys?.planets.find((p) => p.id === player.state.landedOn);
  const result = tryTakeoff(player, planet);
  if (!result.ok) {
    send(player.socket, { type: 'takeoffDenied', reason: result.reason });
    return;
  }
  send(player.socket, { type: 'tookOff', self: serializePlayer(player, true) });
  broadcastToSystem(sys.id, { type: 'playerJoin', player: serializePlayer(player) }, player.id);
}

function doHarvest(player, depositId) {
  const sys = findSystem(galaxy, player.state.systemId);
  const planet = sys?.planets.find((p) => p.id === player.state.landedOn);
  if (!planet) return;
  const stats = shipStats(player);
  const used = Object.values(player.cargo).reduce((a, b) => a + b, 0);
  if (used >= stats.cargo) {
    send(player.socket, { type: 'mineDenied', reason: 'Cargo full.' });
    return;
  }
  const ore = harvestDeposit(planet, depositId, player.state.surfacePos);
  if (!ore) {
    send(player.socket, { type: 'mineDenied', reason: 'Nothing to harvest there.' });
    return;
  }
  player.cargo[ore] = (player.cargo[ore] || 0) + 1;
  const dep = surfaceFor(planet).deposits.find((d) => d.id === depositId);
  send(player.socket, {
    type: 'harvested',
    ore, qty: 1, depositId,
    remaining: dep ? dep.remaining : 0,
    cargo: player.cargo,
  });
}

/**
 * Where a ship materialises when it warps into a system.
 *
 * This used to be the system origin [0, 60, 0] — which is exactly where the
 * star sits. Stars have radii of 180-420, so every arrival put the player
 * blind inside a glowing sphere. Arrive just outside a station instead, which
 * is both safe and somewhere useful; fall back to a clear orbital radius for
 * any system without one.
 */
function warpArrivalPoint(sys) {
  if (!sys) return [0, 60, 0];
  const station = sys.stations?.[0];
  if (station) {
    return [station.pos[0] + 320, station.pos[1] + 60, station.pos[2] + 320];
  }
  const safeRadius = (sys.starSize || 300) * 3 + 1500;
  return [safeRadius, 80, 0];
}

function nearestLandablePlanet(player, sys) {
  let best = null; let bestD = Infinity;
  for (const p of sys.planets) {
    if (!isLandable(p)) continue;
    const d = Math.hypot(
      player.state.pos[0] - p.pos[0],
      player.state.pos[1] - p.pos[1],
      player.state.pos[2] - p.pos[2],
    );
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

function tryChat(player, text) {
  text = text.slice(0, NET.MAX_CHAT_LEN);
  if (!text.trim()) return;
  broadcastAll({ type: 'chat', from: player.name, text, ts: Date.now() });
}

// -------- Tick loops --------

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;

  for (const p of players.values()) {
    if (!p.alive) continue;
    // Fuel-out disables thrust.
    if (p.state.fuel <= 0) {
      p.input.throttle = 0;
      p.input.afterburner = false;
    }
    stepPlayerPhysics(p, dt, findSystem(galaxy, p.state.systemId));
    stepSurvival(p, dt);
    const wasDocked = p.state.dockedAt;
    clampDockingWindow(p, galaxy);
    // On the transition into dock, push the station's real market. Without
    // this the client had no prices until its first trade and showed
    // generic placeholder values that jumped as soon as you bought anything.
    if (p.state.dockedAt && p.state.dockedAt !== wasDocked) {
      const sys = findSystem(galaxy, p.state.systemId);
      const st = sys && findStation(sys, p.state.dockedAt);
      if (st) send(p.socket, { type: 'docked', stationId: st.id, name: st.name, market: st.market });
    }

    // Primary fire (held). Plasma tiers are upgrades, not extra barrels - fire
    // only the best one owned. Firing all of them at once stacked their damage
    // AND their heat, so owning Mk I-III overheated the ship in ~3s.
    if (p.input.firePrimary) {
      let bestKey = null; let bestDamage = -1;
      for (const w of p.weaponLoadout) {
        const def = WEAPONS[w];
        if (def && def.rate > 2 && def.damage > bestDamage) { bestDamage = def.damage; bestKey = w; }
      }
      if (bestKey) tryFire(p, bestKey);
    }
    if (p.input.fireSecondary && p.weaponLoadout.includes('missileHoming')) {
      tryFire(p, 'missileHoming');
    }
  }

  // Combat per system
  for (const [systemId, combat] of combatBySystem) {
    combat.projectiles.forEach((p) => { p.systemId = systemId; });
    stepCombat(combat, dt, function* () {
      for (const pp of players.values()) if (pp.state.systemId === systemId && pp.alive) yield pp;
    }, (target, proj) => {
      // Shields absorb first, then hull.
      let dmg = proj.damage;
      if (target.state.shield > 0) {
        const absorbed = Math.min(target.state.shield, dmg);
        target.state.shield -= absorbed;
        dmg -= absorbed;
      }
      target.state.hull -= dmg;
      if (target.state.hull <= 0) {
        target.alive = false;
        const killer = players.get(proj.owner);
        if (killer) {
          killer.credits += 250;
          send(killer.socket, { type: 'self', self: serializePlayer(killer, true) });
        }
        broadcastToSystem(systemId, { type: 'kill', killerId: proj.owner, victimId: target.id, pos: [...target.state.pos] });
      }
    });
  }

  tickMarkets(galaxy);
  regenDeposits();

  for (const p of players.values()) trySave(p);
}, 1000 / TICK_RATE);

// Snapshots
setInterval(() => {
  // Group by system AND by which planet surface you're on, so people walking
  // on a planet see each other rather than the ships in orbit above them.
  const bySystem = new Map();
  for (const p of players.values()) {
    const key = `${p.state.systemId}|${p.state.landedOn || 'space'}`;
    if (!bySystem.has(key)) bySystem.set(key, []);
    bySystem.get(key).push(p);
  }
  for (const [key, list] of bySystem) {
    const systemId = key.split('|')[0];
    const combat = combatFor(systemId);
    const snapshot = {
      type: 'snap',
      t: Date.now(),
      players: list.map(serializePlayer),
      projectiles: snapshotProjectiles(combat),
      hits: flushHits(combat),
    };
    for (const p of list) {
      send(p.socket, snapshot);
      // Private self update (resources), carrying the client timestamp we last
      // saw so the client can work out round-trip time.
      send(p.socket, { type: 'self', self: serializePlayer(p, true), ct: p.lastClientTime });
    }
  }
}, 1000 / BROADCAST_RATE);

// Persist world occasionally.
setInterval(() => {
  try { saveWorld(galaxy); } catch (err) { console.warn('[world] save failed', err.message); }
}, 60000);

process.on('SIGINT', () => {
  console.log('\n[server] saving and shutting down...');
  for (const p of players.values()) trySave(p);
  process.exit(0);
});

console.log('[world] ready. Galaxy has', galaxy.systems.length, 'systems.');
