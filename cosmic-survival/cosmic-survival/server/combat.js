// Server-authoritative projectiles and damage resolution.
import { WEAPONS } from '../shared/constants.js';

let nextId = 1;

export function createCombatState() {
  return {
    projectiles: new Map(),       // id -> { pos, vel, weapon, owner, ttl, homing, target }
    hits: [],                     // flushed each broadcast
  };
}

export function fireWeapon(combat, owner, weaponKey, origin, dir, targetId) {
  const w = WEAPONS[weaponKey];
  if (!w) return;
  const id = nextId++;
  const vel = [dir[0] * w.speed, dir[1] * w.speed, dir[2] * w.speed];
  const proj = {
    id,
    weapon: weaponKey,
    owner,
    pos: [...origin],
    vel,
    damage: w.damage,
    ttl: w.range / w.speed,
    homing: weaponKey.startsWith('missile'),
    target: targetId || null,
  };
  combat.projectiles.set(id, proj);
}

export function stepCombat(combat, dt, playerIterable, onPlayerHit) {
  for (const p of combat.projectiles.values()) {
    if (p.homing && p.target) {
      // Find target
      for (const other of playerIterable()) {
        if (other.id === p.target) {
          const dx = other.state.pos[0] - p.pos[0];
          const dy = other.state.pos[1] - p.pos[1];
          const dz = other.state.pos[2] - p.pos[2];
          const d = Math.hypot(dx, dy, dz) || 1;
          const curSpeed = Math.hypot(p.vel[0], p.vel[1], p.vel[2]) || 1;
          // Blend current velocity toward target direction
          const steer = 2.8 * dt;
          p.vel[0] += (dx / d * curSpeed - p.vel[0]) * steer;
          p.vel[1] += (dy / d * curSpeed - p.vel[1]) * steer;
          p.vel[2] += (dz / d * curSpeed - p.vel[2]) * steer;
          break;
        }
      }
    }
    p.pos[0] += p.vel[0] * dt;
    p.pos[1] += p.vel[1] * dt;
    p.pos[2] += p.vel[2] * dt;
    p.ttl -= dt;

    // Hit check vs players
    for (const target of playerIterable()) {
      if (target.id === p.owner) continue;
      if (target.state.systemId !== p.systemId && p.systemId) continue;
      const dx = target.state.pos[0] - p.pos[0];
      const dy = target.state.pos[1] - p.pos[1];
      const dz = target.state.pos[2] - p.pos[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      const hitRadius = 32;
      if (d2 < hitRadius * hitRadius) {
        onPlayerHit(target, p);
        combat.hits.push({ projId: p.id, pos: [...p.pos] });
        combat.projectiles.delete(p.id);
        break;
      }
    }

    if (p.ttl <= 0) combat.projectiles.delete(p.id);
  }
}

export function snapshotProjectiles(combat) {
  const out = [];
  for (const p of combat.projectiles.values()) {
    out.push({ id: p.id, w: p.weapon, p: p.pos.map((v) => Math.round(v * 10) / 10), v: p.vel });
  }
  return out;
}

export function flushHits(combat) {
  const h = combat.hits;
  combat.hits = [];
  return h;
}
