// The scene you see while standing on a planet: terrain, sky, the system's
// star, your parked ship, scattered rocks, harvestable deposits, other pilots.
import * as THREE from 'three';
import { Terrain, paletteFor } from './terrain.js';
import { buildShip } from './ship-model.js';
import { mulberry32 } from './rng-client.js';
import { terrainHeight, SURFACE_EXTENT } from '../../../shared/terrain.js';
import { Effects } from './effects.js';

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uAtmosphere;   // 0 = airless (black sky + stars), 1 = thick
  uniform float uTime;

  float hash(vec3 p){ p = fract(p*0.3183+vec3(.1,.2,.3)); p*=17.0;
    return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }

  void main() {
    float up = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 sky = mix(uHorizon, uZenith, pow(up, 0.8));

    // On an airless world the sky is essentially black with stars showing.
    vec3 airless = vec3(0.012, 0.014, 0.022);
    float starField = 0.0;
    vec3 sp = floor(vDir * 340.0);
    if (hash(sp) > 0.9965) starField = 1.0;
    airless += vec3(starField) * 0.85;

    vec3 col = mix(airless, sky, uAtmosphere);

    // The star itself, plus glow around it.
    float sunDot = max(dot(normalize(vDir), normalize(uSunDir)), 0.0);
    float disc = smoothstep(0.9985, 0.9995, sunDot);
    float glow = pow(sunDot, 180.0) * 0.6 + pow(sunDot, 12.0) * 0.18 * uAtmosphere;
    col += uSunColor * (disc * 12.0 + glow);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class SurfaceScene {
  /**
   * @param renderer  the shared Renderer
   * @param payload   { planet, surface } from the server's 'landed' message
   * @param system    the star system data (for star colour)
   */
  constructor(renderer, payload, system, constants) {
    this.renderer = renderer;
    this.camera = renderer.camera;
    this.planet = payload.planet;
    this.surfaceData = payload.surface;
    this.system = system;
    this.constants = constants;
    this.isSurface = true;
    this.warpAmount = 0;

    const pal = paletteFor(this.planet.biome);
    this.scene = new THREE.Scene();

    // --- terrain ---
    // 256 vertices across 4800m gives ~19m quads. Height generation for the
    // whole grid measures 6-20ms, so the detail is nearly free; the cost that
    // matters is shader compilation, which is the same at any resolution.
    this.terrain = new Terrain(this.planet, 256);
    this.scene.add(this.terrain.mesh);
    if (this.terrain.sea) this.scene.add(this.terrain.sea);

    // --- sky ---
    const sunDir = new THREE.Vector3(0.45, 0.55, 0.3).normalize();
    this.sunDir = sunDir;
    const starColor = new THREE.Vector3(...(system?.starColor || [1, 0.95, 0.85]));
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uHorizon: { value: new THREE.Vector3(...pal.fog) },
        uZenith:  { value: new THREE.Vector3(...pal.sky) },
        uSunDir:  { value: sunDir.clone() },
        uSunColor:{ value: starColor.clone() },
        uAtmosphere: { value: this.planet.atmosphere ? 1.0 : 0.0 },
        uTime: { value: 0 },
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(SURFACE_EXTENT * 3, 32, 20), this.skyMat);
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    this.terrain.setSun(sunDir, starColor);

    // --- lighting ---
    this.sun = new THREE.DirectionalLight(
      new THREE.Color(starColor.x, starColor.y, starColor.z).getHex(),
      this.planet.atmosphere ? 2.4 : 3.0,
    );
    this.sun.position.copy(sunDir).multiplyScalar(2000);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 4000;
    const sd = 400;
    this.sun.shadow.camera.left = -sd; this.sun.shadow.camera.right = sd;
    this.sun.shadow.camera.top = sd;   this.sun.shadow.camera.bottom = -sd;
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.ambient = new THREE.HemisphereLight(
      new THREE.Color(...pal.sky).getHex(),
      new THREE.Color(...pal.low).getHex(),
      this.planet.atmosphere ? 0.9 : 0.35,
    );
    this.scene.add(this.ambient);

    this.scene.fog = new THREE.Fog(new THREE.Color(...pal.fog).getHex(), 400, SURFACE_EXTENT * 1.6);

    // --- scattered rocks ---
    this._buildRocks(pal);

    // --- harvestable deposits ---
    this.depositMeshes = new Map();
    this._buildDeposits();

    // --- the parked ship ---
    this.shipMesh = buildShip(payload.self?.ship || 'hummingbird', 0xf6c46a);
    const groundAtPad = terrainHeight(0, 0, this.planet.seed, this.planet.biome);
    this.shipMesh.position.set(0, groundAtPad + 2.2, 0);
    this.shipMesh.scale.setScalar(1.6);
    this.scene.add(this.shipMesh);

    // Beacon so you can always find your way back.
    const beaconGeo = new THREE.CylinderGeometry(0.6, 0.6, 400, 8, 1, true);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x5ed2ff, transparent: true, opacity: 0.16,
      side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
    });
    this.beacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.beacon.position.set(0, groundAtPad + 200, 0);
    this.scene.add(this.beacon);

    this.shipLight = new THREE.PointLight(0x5ed2ff, 3, 120);
    this.shipLight.position.set(0, groundAtPad + 6, 0);
    this.scene.add(this.shipLight);

    // --- other players ---
    this.playerMeshes = new Map();
    this.effects = new Effects(this.scene);
  }

  _buildRocks(pal) {
    const rng = mulberry32((this.planet.seed ^ 0x1234) >>> 0);
    const COUNT = 420;
    const geo = new THREE.IcosahedronGeometry(1, 0);
    // Rough the sphere up so rocks aren't obvious icosahedra.
    const p = geo.attributes.position;
    const r2 = mulberry32(99);
    for (let i = 0; i < p.count; i++) {
      const s = 0.65 + r2() * 0.7;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.8, p.getZ(i) * s);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(...pal.low).multiplyScalar(1.3),
      roughness: 0.95, metalness: 0.02, flatShading: true,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    for (let i = 0; i < COUNT; i++) {
      const x = (rng() * 2 - 1) * SURFACE_EXTENT * 0.95;
      const z = (rng() * 2 - 1) * SURFACE_EXTENT * 0.95;
      const y = terrainHeight(x, z, this.planet.seed, this.planet.biome);
      const s = 0.8 + Math.pow(rng(), 2.0) * 7;
      q.setFromEuler(new THREE.Euler(rng() * 6.28, rng() * 6.28, rng() * 6.28));
      sc.set(s, s * (0.6 + rng() * 0.6), s);
      m.compose(new THREE.Vector3(x, y + s * 0.3, z), q, sc);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.rocks = mesh;
    this.scene.add(mesh);
  }

  _buildDeposits() {
    const ORES = this.constants.ORES;
    const geo = new THREE.OctahedronGeometry(1, 0);
    this._depositGeo = geo;
    // One material per ore type, not per deposit. With ~90 deposits and only
    // 8 ore types this turns 90 materials into at most 8.
    this._oreMaterials = new Map();
    const materialFor = (ore) => {
      let m = this._oreMaterials.get(ore);
      if (!m) {
        const c = ORES[ore]?.color ?? 0x8899aa;
        m = new THREE.MeshStandardMaterial({
          color: c, emissive: c, emissiveIntensity: 0.55,
          roughness: 0.35, metalness: 0.75,
        });
        this._oreMaterials.set(ore, m);
      }
      return m;
    };

    for (const dep of this.surfaceData.deposits) {
      const mesh = new THREE.Mesh(geo, materialFor(dep.ore));
      mesh.position.set(dep.pos[0], dep.pos[1] + dep.size * 0.55, dep.pos[2]);
      mesh.scale.setScalar(dep.size);
      mesh.castShadow = true;
      mesh.userData = { deposit: dep };
      this.scene.add(mesh);
      this.depositMeshes.set(dep.id, mesh);
    }
  }

  /** Nearest deposit within range of the player, for the harvest prompt. */
  nearestDeposit(pos, maxDist = 26) {
    let best = null; let bestD = maxDist;
    for (const [id, mesh] of this.depositMeshes) {
      const dep = mesh.userData.deposit;
      if (dep.remaining <= 0) continue;
      const d = Math.hypot(pos.x - dep.pos[0], pos.y - dep.pos[1], pos.z - dep.pos[2]);
      if (d < bestD) { bestD = d; best = dep; }
    }
    return best;
  }

  markDepositMined(depositId, remaining) {
    const mesh = this.depositMeshes.get(depositId);
    if (!mesh) return;
    mesh.userData.deposit.remaining = remaining;
    if (remaining <= 0) {
      // Material is shared across deposits of this ore - don't dispose it here.
      this.scene.remove(mesh);
      this.depositMeshes.delete(depositId);
    } else {
      mesh.scale.multiplyScalar(0.93);
    }
    this.effects.spawnMiningHit([mesh.position.x, mesh.position.y, mesh.position.z]);
  }

  /** Distance from the player to their parked ship. */
  distanceToShip(pos) {
    return Math.hypot(pos.x - this.shipMesh.position.x, pos.z - this.shipMesh.position.z);
  }

  update(dt, avatar, remotePlayers) {
    const t = performance.now() / 1000;
    avatar.applyToCamera(this.camera);
    this.terrain.update(this.camera);
    this.skyMat.uniforms.uTime.value = t;
    this.sky.position.copy(this.camera.position);

    // Keep the shadow frustum following the player.
    this.sun.position.copy(this.camera.position).addScaledVector(this.sunDir, 1200);
    this.sun.target.position.copy(this.camera.position);
    this.sun.target.updateMatrixWorld();

    // Deposits turn slowly so they catch the light and read as interactive.
    for (const mesh of this.depositMeshes.values()) mesh.rotation.y += dt * 0.6;
    this.beacon.rotation.y += dt * 0.25;
    this.shipLight.intensity = 2.5 + Math.sin(t * 2.5) * 0.9;

    // Other pilots walking around.
    const seen = new Set();
    for (const [id, p] of remotePlayers) {
      if (p.landedOn !== this.planet.id || !p.surfacePos) continue;
      let entry = this.playerMeshes.get(id);
      if (!entry) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.4, 1.0, 4, 8),
          new THREE.MeshStandardMaterial({ color: 0x5ed2ff, roughness: 0.5, metalness: 0.3 }),
        );
        body.position.y = 0.9;
        body.castShadow = true;
        g.add(body);
        const helm = new THREE.Mesh(
          new THREE.SphereGeometry(0.33, 12, 10),
          new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.1, metalness: 0.9 }),
        );
        helm.position.y = 1.72;
        g.add(helm);
        this.scene.add(g);
        entry = { mesh: g };
        this.playerMeshes.set(id, entry);
      }
      entry.mesh.position.set(p.surfacePos[0], p.surfacePos[1], p.surfacePos[2]);
      entry.mesh.rotation.y = p.surfaceYaw || 0;
      seen.add(id);
    }
    for (const [id, entry] of this.playerMeshes) {
      if (!seen.has(id)) { this.scene.remove(entry.mesh); this.playerMeshes.delete(id); }
    }

    this.effects.update(dt);
  }

  setQuality(preset) {
    this.terrain.setQuality(preset.planetDetail);
    this.sun.castShadow = preset.shadowMapSize > 0;
    if (preset.shadowMapSize > 0) this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    this.rocks.count = Math.max(40, Math.floor(420 * preset.asteroidLOD));
  }

  spawnMuzzle() {}
  spawnExplosion(pos) { this.effects.spawnExplosion(pos); }
  spawnMiningHit(pos) { this.effects.spawnMiningHit(pos); }

  dispose() {
    this.terrain.dispose();
    this.skyMat.dispose();
    this.sky.geometry.dispose();
    this.rocks.geometry.dispose();
    this.rocks.material.dispose();
    this._depositGeo?.dispose();
    for (const m of this._oreMaterials.values()) m.dispose();
    this.depositMeshes.clear();
  }
}
