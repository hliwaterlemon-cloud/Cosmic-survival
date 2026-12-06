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
import { ShipController } from './game/ship.js';
import { QUALITY_PRESETS, setQuality } from './render/quality.js';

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
  state.ship = new ShipController(state);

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
      state.hud.refresh();
      state.marketUI.refreshIfOpen();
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
      state.chatUI.systemMessage(msg.reason || 'Denied.');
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
    state.ship.update(dt);
    state.scene.update(dt, state.ship, state.players, state.projectiles);
    state.renderer.render(state.scene);
    state.hud.tick(dt);
  }

  requestAnimationFrame(loop);
}

function showToast(text, prefix = '') {
  const t = document.getElementById('quality-toast');
  t.textContent = prefix ? `${prefix} — ${text}` : text;
  t.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.remove('show'), 1500);
}

window.__state = state; // for debugging
