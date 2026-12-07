// Boot + main loop.
import * as THREE from 'three';
import { Renderer } from './render/renderer.js';
import { SystemScene } from './render/system-scene.js';
import { Input } from './game/input.js';
import { NetClient } from './net/client.js';
import { HUD } from './ui/hud.js';
import { MapUI } from './ui/map.js';
import { MarketUI } from './ui/market.js';
import { ChatUI } from './ui/chat.js';
import { NavHUD } from './ui/navhud.js';
import { ShipController } from './game/ship.js';
import { SurfaceScene } from './render/surface-scene.js';
import { Avatar } from './game/avatar.js';
import { QUALITY_PRESETS, setQuality } from './render/quality.js';
import { isLandable } from '../../shared/terrain.js';

const bootEl = document.getElementById('boot');
const loadingEl = document.getElementById('loading');
const deadEl = document.getElementById('dead');
const respawnBtn = document.getElementById('respawnBtn');

const state = {
  net: null,
  self: null,
  players: new Map(),
  projectiles: new Map(),
  currentSystem: null,
  galaxy: [],
  constants: null,
  scene: null,
  renderer: null,
  ship: null,
  input: null,
  hud: null,
  mapUI: null,
  marketUI: null,
  chatUI: null,
  running: false,
  quality: 'ULTRA',
  // 'space' when flying, 'surface' when standing on a planet.
  mode: 'space',
  avatar: null,
  spaceScene: null,
  surfaceScene: null,
  landTarget: null,
};

document.getElementById('connectBtn').addEventListener('click', () => {
  const name = document.getElementById('pilotName').value.trim() || `Pilot-${Math.floor(Math.random() * 999)}`;
  bootEl.style.display = 'none';
  loadingEl.classList.remove('hidden');
  start(name);
});

document.getElementById('pilotName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('connectBtn').click();
});

respawnBtn.addEventListener('click', () => {
  if (state.net) state.net.send({ type: 'respawn' });
  deadEl.classList.remove('active');
});

async function start(name) {
  state.renderer = new Renderer(document.getElementById('game'));
  state.input = new Input(state.renderer.domElement);
  state.input.onPrefChange = (pref, value) => {
    const label = {
      flightAssist: 'FLIGHT ASSIST',
      invertYaw: 'INVERT YAW',
      invertPitch: 'INVERT PITCH',
    }[pref] || pref.toUpperCase();
    showToast(`${label} ${value ? 'ON' : 'OFF'}`);
  };
  state.hud = new HUD(state);
  state.mapUI = new MapUI(state);
  state.marketUI = new MarketUI(state);
  state.chatUI = new ChatUI(state);
  state.navHUD = new NavHUD(state);
  state.ship = new ShipController(state);
  state.avatar = new Avatar(state);

  // L = land / take off.  E = harvest a deposit while on foot.
  window.addEventListener('keydown', (e) => {
    if (document.activeElement?.tagName === 'INPUT') return;
    if (e.code === 'KeyL') {
      if (state.mode === 'surface') state.net.send({ type: 'takeoff' });
      else if (state.landTarget) state.net.send({ type: 'land', planetId: state.landTarget.id });
      else state.chatUI.systemMessage('No landable planet in range.');
    }
    if (e.code === 'KeyE' && state.mode === 'surface') {
      const dep = state.surfaceScene?.nearestDeposit(state.avatar.pos);
      if (dep) state.net.send({ type: 'harvest', depositId: dep.id });
      else state.chatUI.systemMessage('Nothing close enough to harvest.');
    }
  });

  state.net = new NetClient({
    onMessage: handleMessage,
    onClose: () => {
      loadingEl.classList.remove('hidden');
      loadingEl.textContent = 'DISCONNECTED — RELOAD TO RECONNECT';
    },
  });
  state.net.connect();
  state.net.waitOpen().then(() => state.net.send({ type: 'hello', name }));

  // Quality hotkeys
  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    const idx = { '1': 'POTATO', '2': 'LOW', '3': 'MEDIUM', '4': 'ULTRA', '5': 'GODLIKE' }[e.key];
    if (idx) {
      state.quality = idx;
      setQuality(idx, state.renderer, state.scene);
      showToast(idx, 'GRAPHICS');
    }
  });

  requestAnimationFrame(loop);
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      state.self = msg.self;
      state.galaxy = msg.galaxy;
      state.constants = msg.constants;
      state.scene = new SystemScene(state.renderer, findSystem(msg.self.systemId), state.constants);
      state.currentSystem = msg.self.systemId;
      setQuality(state.quality, state.renderer, state.scene);
      state.ship.initSelf(msg.self);
      loadingEl.classList.add('hidden');
      state.hud.refresh();
      state.running = true;
      break;
    case 'self':
      state.self = msg.self;
      state.ship?.noteServerMessage(msg.ct);
      if (!state.self.alive) deadEl.classList.add('active');
      // If the server no longer thinks we're on a planet but we're still
      // rendering one, get back to space. This is the path taken when you die
      // on a surface (oxygen running out) and respawn — without it the client
      // stayed stuck in the surface scene with the walking controller active.
      if (state.mode === 'surface' && !state.self.landedOn && !state.transitioning) {
        leaveSurface({ self: state.self });
      }
      state.hud.refresh();
      state.marketUI.refreshIfOpen();
      break;
    case 'docked':
      state.marketUI.updateMarket(msg.market);
      state.marketUI.stationName = msg.name;
      break;
    case 'snap':
      updateFromSnapshot(msg);
      break;
    case 'playerJoin':
      state.players.set(msg.player.id, { ...msg.player, lastUpdate: performance.now() });
      state.chatUI.systemMessage(`${msg.player.name} entered the system.`);
      break;
    case 'playerLeave':
      {
        const p = state.players.get(msg.id);
        if (p) state.chatUI.systemMessage(`${p.name} left.`);
        state.players.delete(msg.id);
      }
      break;
    case 'warpComplete':
      state.self = msg.self;
      state.currentSystem = msg.systemId;
      loadingEl.classList.remove('hidden');
      loadingEl.textContent = `ARRIVING AT ${findSystem(msg.systemId).name.toUpperCase()}`;
      setTimeout(() => {
        state.scene.dispose();
        state.scene = new SystemScene(state.renderer, findSystem(msg.systemId), state.constants);
        setQuality(state.quality, state.renderer, state.scene);
        state.players.clear();
        state.projectiles.clear();
        state.ship.initSelf(msg.self);
        loadingEl.classList.add('hidden');
        state.hud.refresh();
      }, 1200);
      break;
    case 'warpDenied':
    case 'tradeDenied':
    case 'mineDenied':
    case 'landDenied':
    case 'takeoffDenied':
      state.chatUI.systemMessage(msg.reason || 'Denied.');
      break;
    case 'landed':
      enterSurface(msg);
      break;
    case 'tookOff':
      leaveSurface(msg);
      break;
    case 'harvested':
      state.self = state.self ? { ...state.self, cargo: msg.cargo } : state.self;
      state.surfaceScene?.markDepositMined(msg.depositId, msg.remaining);
      state.chatUI.systemMessage(`Harvested 1 ${state.constants.ORES[msg.ore]?.name || msg.ore}.`);
      state.hud.refresh();
      break;
    case 'tradeOk':
      state.self = msg.self;
      state.marketUI.updateMarket(msg.market);
      state.hud.refresh();
      break;
    case 'fire':
      state.scene?.spawnMuzzle(msg);
      break;
    case 'mined':
      state.self = state.self ? { ...state.self, cargo: msg.cargo } : state.self;
      state.scene?.spawnMiningHit(msg.pos);
      state.hud.refresh();
      break;
    case 'kill':
      state.chatUI.systemMessage(`${playerName(msg.killerId)} destroyed ${playerName(msg.victimId)}.`);
      state.scene?.spawnExplosion(msg.pos);
      break;
    case 'chat':
      state.chatUI.push(msg.from, msg.text);
      break;
  }
}

function enterSurface(msg) {
  state.self = msg.self;
  state.transitioning = true;
  loadingEl.classList.remove('hidden');
  loadingEl.textContent = `DESCENDING TO ${(msg.planet.biome || 'SURFACE').toUpperCase()} WORLD`;
  // Keep the space scene around so takeoff is instant.
  state.spaceScene = state.scene;
  setTimeout(() => {
    try {
      const sys = findSystem(state.self.systemId);
      state.surfaceScene = new SurfaceScene(state.renderer, { ...msg, self: state.self }, sys, state.constants);
      state.scene = state.surfaceScene;
      state.mode = 'surface';
      state.avatar.enter(state.surfaceScene.terrain, msg.planet, state.self.surfacePos || [0, 0, 0]);
      setQuality(state.quality, state.renderer, state.scene);
      state.renderer.camera._init = false;
      state.chatUI.systemMessage('Landed. WASD to walk, SHIFT sprint, SPACE jump, E harvest, L to board your ship.');
      state.hud.refresh();
    } catch (err) {
      // Never leave the transition latch stuck — that would wedge every
      // future scene change, including the one back to space.
      console.error('surface entry failed', err);
      state.chatUI.systemMessage('Could not build the surface. Taking off again.');
      state.net.send({ type: 'takeoff' });
    } finally {
      loadingEl.classList.add('hidden');
      state.transitioning = false;
    }
  }, 900);
}

function leaveSurface(msg) {
  if (state.transitioning) return;
  state.transitioning = true;
  state.self = msg.self;
  loadingEl.classList.remove('hidden');
  loadingEl.textContent = 'LAUNCHING TO ORBIT';
  setTimeout(() => {
    try {
      state.surfaceScene?.dispose();
      state.surfaceScene = null;
      // Rebuild the system scene (the old one may be stale after a long stay).
      state.scene?.dispose?.();
      state.scene = new SystemScene(state.renderer, findSystem(state.self.systemId), state.constants);
      state.spaceScene = state.scene;
      state.mode = 'space';
      state.players.clear();
      state.projectiles.clear();
      state.ship.initSelf(state.self);
      state.renderer.camera._init = false;
      setQuality(state.quality, state.renderer, state.scene);
      state.hud.refresh();
    } catch (err) {
      console.error('return to space failed', err);
    } finally {
      loadingEl.classList.add('hidden');
      state.transitioning = false;
    }
  }, 900);
}

function playerName(id) {
  if (state.self && state.self.id === id) return state.self.name;
  return state.players.get(id)?.name || 'Unknown';
}

function updateFromSnapshot(snap) {
  for (const p of snap.players) {
    if (state.self && p.id === state.self.id) continue;
    const existing = state.players.get(p.id);
    if (existing) Object.assign(existing, p, { lastUpdate: performance.now() });
    else state.players.set(p.id, { ...p, lastUpdate: performance.now() });
  }
  // Projectiles (just replace the whole set — small and cheap)
  state.projectiles.clear();
  for (const pr of snap.projectiles) state.projectiles.set(pr.id, pr);
}

function findSystem(id) {
  return state.galaxy.find((s) => s.id === id);
}

let lastT = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;

  if (state.running && state.scene && state.self) {
    state.input.update();
    if (state.mode === 'surface') {
      state.avatar.update(dt, state.input);
      state.scene.update(dt, state.avatar, state.players);
    } else {
      state.ship.update(dt);
      state.scene.update(dt, state.ship, state.players, state.projectiles);
      updateLandTarget();
    }
    state.renderer.render(state.scene);
    state.hud.tick(dt);
    state.navHUD.update();
    updatePrompt();
  }

  requestAnimationFrame(loop);
}

// Which planet, if any, we are close enough and slow enough to land on.
const LANDING_ALTITUDE = 900;
const LANDING_SPEED = 60;

function updateLandTarget() {
  const sys = findSystem(state.self.systemId);
  if (!sys) { state.landTarget = null; state.dockTarget = null; return; }
  const p = state.ship.state.pos;
  // Track the nearest landable planet at ANY range, and separately whether it
  // is close enough to actually land. Previously only in-range planets were
  // tracked, so outside ~900m the player got no guidance at all.
  let best = null; let bestD = Infinity;
  for (const planet of sys.planets) {
    if (!isLandable(planet)) continue;
    const d = Math.hypot(p.x - planet.pos[0], p.y - planet.pos[1], p.z - planet.pos[2]);
    if (d < bestD) { bestD = d; best = planet; }
  }
  state.nearestLandable = best;
  state.nearestLandableDist = bestD;
  const inRange = best && bestD < best.radius + LANDING_ALTITUDE;
  state.landTarget = inRange ? best : null;
  state.landTargetDist = bestD;

  // Nearest station, so the player can be told how to dock. Docking itself is
  // automatic on the server once you are close and slow enough, but without
  // this there was nothing on screen explaining why it wasn't happening.
  let bs = null; let bsd = Infinity;
  for (const st of sys.stations) {
    const d = Math.hypot(p.x - st.pos[0], p.y - st.pos[1], p.z - st.pos[2]);
    if (d < bsd) { bsd = d; bs = st; }
  }
  state.dockTarget = bs;
  state.dockTargetDist = bsd;
}

// Contextual prompt at the bottom of the screen.
function updatePrompt() {
  const el = document.getElementById('prompt');
  if (!el) return;
  let text = '';
  if (state.mode === 'surface') {
    const dep = state.surfaceScene?.nearestDeposit(state.avatar.pos);
    const shipDist = state.surfaceScene?.distanceToShip(state.avatar.pos) ?? 999;
    if (dep) text = `[E] HARVEST ${state.constants.ORES[dep.ore]?.name || dep.ore} &nbsp;·&nbsp; ${dep.remaining} left`;
    else if (shipDist < 45) text = '[L] BOARD SHIP AND LAUNCH';
    else text = `SHIP ${Math.round(shipDist)} m &nbsp;·&nbsp; follow the blue beacon`;
  } else if (state.self.docked) {
    text = 'DOCKED &nbsp;·&nbsp; [B] MARKET &nbsp;·&nbsp; [M] MAP TO WARP';
  } else if (state.landTarget) {
    const speed = state.ship.state.vel.length();
    if (speed > LANDING_SPEED) {
      text = `${state.landTarget.biome.toUpperCase()} WORLD IN RANGE &nbsp;·&nbsp; slow to ${LANDING_SPEED} m/s to land (${Math.round(speed)})`;
    } else {
      text = `[L] LAND ON ${state.landTarget.biome.toUpperCase()} WORLD`;
    }
  } else if (state.dockTarget && state.dockTargetDist < 1200) {
    // Docking is automatic, but silently so — tell the player what it needs.
    const speed = state.ship.state.vel.length();
    const dist = Math.round(state.dockTargetDist);
    const DOCK = state.constants.STATION;
    if (dist > DOCK.dockRange) {
      text = `${state.dockTarget.name.toUpperCase()} &nbsp;·&nbsp; ${dist} m &nbsp;·&nbsp; approach to dock`;
    } else if (speed > DOCK.dockSpeed) {
      text = `DOCKING RANGE &nbsp;·&nbsp; slow to ${DOCK.dockSpeed} m/s (${Math.round(speed)})`;
    } else {
      text = 'DOCKING…';
    }
  } else if (state.nearestLandable) {
    // Approach guidance. Fly toward the green ◉ marker.
    const altitude = state.nearestLandableDist - state.nearestLandable.radius;
    const km = altitude > 1000 ? `${(altitude / 1000).toFixed(1)} km` : `${Math.round(altitude)} m`;
    text = `${state.nearestLandable.biome.toUpperCase()} WORLD &nbsp;·&nbsp; ${km} to surface &nbsp;·&nbsp; close to ${LANDING_ALTITUDE} m to land`;
  }
  el.innerHTML = text;
  el.style.opacity = text ? '1' : '0';
}

function showToast(text, prefix = '') {
  const t = document.getElementById('quality-toast');
  t.textContent = prefix ? `${prefix} — ${text}` : text;
  t.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.remove('show'), 1500);
}

window.__state = state; // for debugging
