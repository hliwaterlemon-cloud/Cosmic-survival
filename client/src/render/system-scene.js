// A scene for one star system. Assembles nebula + star + planets + stations + belts +
// ships + projectiles. Rebuilt on every warp.
import * as THREE from 'three';
import { VolumetricNebula } from './nebula.js';
import { Star } from './star.js';
import { Planet } from './planet.js';
import { AsteroidBelt } from './asteroids.js';
import { Station } from './station.js';
import { EnvProbe } from './env-probe.js';
import { Effects } from './effects.js';
import { buildShip } from './ship-model.js';

export class SystemScene {
  constructor(renderer, systemData, constants) {
    this.renderer = renderer;
    this.renderer3 = renderer.renderer;
    this.camera = renderer.camera;
    this.systemData = systemData;
    this.constants = constants;
    this.scene = new THREE.Scene();
    this.scene.fog = null;
    this.warpAmount = 0;

    // Starfield background sphere (very far).
    const starsGeo = new THREE.BufferGeometry();
    const starCount = 3000;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);
      const r = 40000;
      positions[i * 3 + 0] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);
      const b = 0.5 + Math.random() * 0.5;
      colors[i * 3 + 0] = b;
      colors[i * 3 + 1] = b;
      colors[i * 3 + 2] = b * (0.9 + Math.random() * 0.15);
    }
    starsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starsGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({ size: 1.5, vertexColors: true, sizeAttenuation: false, toneMapped: false });
    this.starField = new THREE.Points(starsGeo, starMat);
    this.scene.add(this.starField);

    // Star.
    this.star = new Star(systemData);
    this.scene.add(this.star.group);

    // Planets.
    this.planets = [];
    for (const pdata of systemData.planets) {
      const planet = new Planet(pdata);
      this.planets.push(planet);
      this.scene.add(planet.group);
    }

    // Stations.
    this.stations = [];
    for (const sdata of systemData.stations) {
      const station = new Station(sdata);
      this.stations.push(station);
      this.scene.add(station.group);
    }

    // Belts.
    this.belts = [];
    for (const bdata of systemData.belts) {
      const belt = new AsteroidBelt(bdata);
      this.belts.push(belt);
      this.scene.add(belt.group);
    }

    // Nebula.
    this.nebula = new VolumetricNebula(systemData);
    this.scene.add(this.nebula.mesh);

    // Ship group (for probe hiding) and effects.
    this.shipsGroup = new THREE.Group();
    this.scene.add(this.shipsGroup);
    this.selfShipGroup = new THREE.Group();
    this.scene.add(this.selfShipGroup);
    this.playerMeshes = new Map();

    // Environment probe.
    this.probe = new EnvProbe(this.renderer3, this.scene);
    this.scene.environment = this.probe.texture;

    // Effects.
    this.effects = new Effects(this.scene);
  }

  setQuality(preset) {
    this.nebula.setSteps(preset.nebulaSteps);
    for (const b of this.belts) b.setLODCount(preset.asteroidLOD);
    for (const p of this.planets) p.setDetail(preset.planetDetail);
    this.star.setShadowMapSize(preset.shadowMapSize);
    this.probe.throttle = preset.ssr ? 6 : 24;
  }

  // Called each frame. Receives the local ship controller so we can get its state.
  update(dt, shipCtrl, remotePlayers, projectiles) {
    const t = performance.now() / 1000;
    // Camera follows self.
    shipCtrl.applyToCamera(this.camera, dt);
    this.star.update(this.camera, t);
    this.nebula.update(this.camera, t);
    for (const p of this.planets) p.update(this.camera, t);
    for (const s of this.stations) s.update(dt);

    // Asteroid belts: update + collide against self.
    const selfPos = shipCtrl.state.pos.clone();
    const selfVel = shipCtrl.state.vel;
    for (const b of this.belts) b.update(dt, this.camera, selfPos, selfVel);
    shipCtrl.state.pos.copy(selfPos);

    // Self ship mesh.
    if (!this.selfMesh) {
      this.selfMesh = buildShip(shipCtrl.self.ship || 'hummingbird', 0xf6c46a);
      this.selfShipGroup.add(this.selfMesh);
    }
    if (this.selfShipKind !== shipCtrl.self.ship) {
      this.selfShipGroup.remove(this.selfMesh);
      this.selfMesh = buildShip(shipCtrl.self.ship, 0xf6c46a);
      this.selfShipGroup.add(this.selfMesh);
      this.selfShipKind = shipCtrl.self.ship;
    }
    this.selfMesh.position.copy(shipCtrl.state.pos);
    this.selfMesh.quaternion.copy(shipCtrl.state.quat);

    // Engine glow throttle.
    const thr = Math.max(0, shipCtrl.intent?.throttle || 0);
    const engines = this.selfMesh.userData?.engines;
    if (engines) for (const e of engines) e.scale.z = 1 + thr * 2.5 + (shipCtrl.intent?.afterburner ? 1.5 : 0);

    // Remote players.
    const seen = new Set();
    for (const [id, p] of remotePlayers) {
      if (p.systemId !== this.systemData.id) continue;
      let entry = this.playerMeshes.get(id);
      if (!entry || entry.kind !== p.ship) {
        if (entry) this.shipsGroup.remove(entry.mesh);
        const mesh = buildShip(p.ship, 0x5ed2ff);
        this.shipsGroup.add(mesh);
        entry = { mesh, kind: p.ship };
        this.playerMeshes.set(id, entry);
      }
      entry.mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
      entry.mesh.quaternion.set(p.quat[0], p.quat[1], p.quat[2], p.quat[3]);
      const thr2 = Math.max(0, p.throttle || 0);
      const eng = entry.mesh.userData?.engines;
      if (eng) for (const e of eng) e.scale.z = 1 + thr2 * 2.5 + (p.afterburner ? 1.5 : 0);
      seen.add(id);
    }
    for (const [id, entry] of this.playerMeshes) {
      if (!seen.has(id)) {
        this.shipsGroup.remove(entry.mesh);
        this.playerMeshes.delete(id);
      }
    }

    // Projectiles.
    this.effects.updateProjectiles(projectiles);
    this.effects.update(dt);

    // Env probe update (hides ships).
    const allShips = new THREE.Group();
    this.probe.update(shipCtrl.state.pos, this.shipsGroup);
    // Also hide self ship for probe update next frame.
    this.probe.cam.position.copy(shipCtrl.state.pos);

    // Warp animation.
    if (shipCtrl.warpFXAmount !== undefined) this.warpAmount = shipCtrl.warpFXAmount;
  }

  spawnMuzzle(fire)      { this.effects.spawnMuzzle(fire); }
  spawnMiningHit(pos)    { this.effects.spawnMiningHit(pos); }
  spawnExplosion(pos)    { this.effects.spawnExplosion(pos); }

  // Called when leaving the system.
  dispose() {
    this.nebula.dispose();
    this.star.dispose();
    for (const p of this.planets) p.dispose();
    for (const s of this.stations) s.dispose();
    for (const b of this.belts) b.dispose();
    this.probe.dispose();
    // Scene garbage collection on three side.
  }

  findBeltNear(pos, maxDist) {
    let best = null; let bestD = maxDist;
    for (const b of this.belts) {
      const d = pos.distanceTo(b.center);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  findStationNear(pos, maxDist) {
    let best = null; let bestD = maxDist;
    for (const s of this.stations) {
      const d = pos.distanceTo(new THREE.Vector3(...s.data.pos));
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
}
