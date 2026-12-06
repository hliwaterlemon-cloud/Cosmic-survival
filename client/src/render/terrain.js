// Procedural planetary terrain mesh.
//
// Heights come from shared/terrain.js — the SAME function the server uses for
// collision — so what you walk on is exactly what the server thinks you are
// standing on. Do not reimplement the noise here.
import * as THREE from 'three';
import { terrainHeight, seaLevel, SURFACE_EXTENT } from '../../../shared/terrain.js';

// Biome palettes, keyed to match the orbital planet shader so a world looks
// like itself whether you are above it or standing on it.
const SURFACE_PALETTES = {
  rocky:  { low: [0.26, 0.23, 0.20], mid: [0.44, 0.39, 0.33], high: [0.70, 0.67, 0.62], peak: [0.88, 0.87, 0.85], sky: [0.42, 0.48, 0.60], fog: [0.45, 0.47, 0.52] },
  desert: { low: [0.56, 0.40, 0.22], mid: [0.78, 0.60, 0.33], high: [0.90, 0.78, 0.54], peak: [0.97, 0.93, 0.80], sky: [0.76, 0.62, 0.40], fog: [0.82, 0.70, 0.50] },
  ice:    { low: [0.44, 0.54, 0.66], mid: [0.68, 0.78, 0.88], high: [0.86, 0.92, 0.98], peak: [1.00, 1.00, 1.00], sky: [0.58, 0.72, 0.88], fog: [0.72, 0.82, 0.92] },
  lava:   { low: [0.12, 0.05, 0.04], mid: [0.32, 0.11, 0.07], high: [0.58, 0.20, 0.09], peak: [0.88, 0.42, 0.14], sky: [0.30, 0.09, 0.07], fog: [0.38, 0.13, 0.08] },
  forest: { low: [0.12, 0.22, 0.13], mid: [0.20, 0.38, 0.18], high: [0.38, 0.50, 0.26], peak: [0.68, 0.70, 0.60], sky: [0.46, 0.62, 0.72], fog: [0.52, 0.62, 0.58] },
  toxic:  { low: [0.20, 0.22, 0.08], mid: [0.38, 0.46, 0.12], high: [0.58, 0.68, 0.20], peak: [0.78, 0.86, 0.42], sky: [0.44, 0.52, 0.18], fog: [0.50, 0.58, 0.24] },
  ocean:  { low: [0.14, 0.26, 0.20], mid: [0.26, 0.44, 0.28], high: [0.48, 0.58, 0.40], peak: [0.82, 0.84, 0.78], sky: [0.40, 0.60, 0.78], fog: [0.52, 0.68, 0.76] },
};

export function paletteFor(biome) {
  return SURFACE_PALETTES[biome] || SURFACE_PALETTES.rocky;
}

const VERT = /* glsl */`
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vHeight;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(normalMatrix * normal);
    vHeight = position.y;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */`
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vHeight;

  uniform vec3 uLow, uMid, uHigh, uPeak, uFog;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uAmplitude;
  uniform float uFogDensity;
  uniform vec3 uCameraPos;

  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

  void main() {
    // Height band, normalised roughly to -0.4..0.6 of amplitude.
    float t = clamp(vHeight / max(uAmplitude, 1.0) + 0.4, 0.0, 1.0);

    vec3 col;
    if (t < 0.33)      col = mix(uLow,  uMid,  t / 0.33);
    else if (t < 0.66) col = mix(uMid,  uHigh, (t - 0.33) / 0.33);
    else               col = mix(uHigh, uPeak, (t - 0.66) / 0.34);

    // Steep faces expose rock regardless of altitude.
    float slope = 1.0 - clamp(vNormal.y, 0.0, 1.0);
    col = mix(col, uLow * 0.85, smoothstep(0.35, 0.75, slope));

    // Fine grain so flat ground isn't a dead flat colour.
    col *= 0.93 + 0.07 * hash(floor(vWorldPos.xz * 0.7));

    // Lighting from the system star.
    float NL = max(dot(normalize(vNormal), normalize(uSunDir)), 0.0);
    vec3 ambient = uFog * 0.32;
    vec3 lit = col * (ambient + uSunColor * NL * 1.15);

    // Distance fog ties the ground into the sky and hides the mesh edge.
    float dist = length(vWorldPos - uCameraPos);
    float fogAmount = 1.0 - exp(-dist * uFogDensity);
    lit = mix(lit, uFog, clamp(fogAmount, 0.0, 0.92));

    gl_FragColor = vec4(lit, 1.0);
  }
`;

export class Terrain {
  /**
   * @param {object} planet  { seed, biome, radius }
   * @param {number} resolution  vertices per side; higher = more detail
   */
  constructor(planet, resolution = 192) {
    this.planet = planet;
    this.resolution = resolution;
    const size = SURFACE_EXTENT * 2;
    const pal = paletteFor(planet.biome);

    const geo = new THREE.PlaneGeometry(size, size, resolution - 1, resolution - 1);
    geo.rotateX(-Math.PI / 2);     // make it horizontal, +Y up

    // Displace by the shared height function.
    const pos = geo.attributes.position;
    let maxAbs = 1;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = terrainHeight(x, z, planet.seed, planet.biome);
      pos.setY(i, h);
      if (Math.abs(h) > maxAbs) maxAbs = Math.abs(h);
    }
    geo.computeVertexNormals();
    this.amplitude = maxAbs;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uLow:  { value: new THREE.Vector3(...pal.low) },
        uMid:  { value: new THREE.Vector3(...pal.mid) },
        uHigh: { value: new THREE.Vector3(...pal.high) },
        uPeak: { value: new THREE.Vector3(...pal.peak) },
        uFog:  { value: new THREE.Vector3(...pal.fog) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
        uSunColor: { value: new THREE.Vector3(1, 0.96, 0.9) },
        uAmplitude: { value: maxAbs },
        uFogDensity: { value: 0.00055 },
        uCameraPos: { value: new THREE.Vector3() },
      },
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;

    // Liquid plane for biomes that have one.
    const sea = seaLevel(planet.biome);
    this.sea = null;
    if (sea !== null) {
      const isLava = planet.biome === 'lava';
      const seaGeo = new THREE.PlaneGeometry(size * 1.2, size * 1.2, 1, 1);
      seaGeo.rotateX(-Math.PI / 2);
      const seaMat = new THREE.MeshStandardMaterial({
        color: isLava ? 0xff5a18 : 0x2a6a9a,
        emissive: isLava ? 0xcc3000 : 0x000000,
        emissiveIntensity: isLava ? 1.6 : 0,
        transparent: !isLava,
        opacity: isLava ? 1.0 : 0.82,
        roughness: isLava ? 0.6 : 0.08,
        metalness: isLava ? 0.0 : 0.3,
      });
      this.sea = new THREE.Mesh(seaGeo, seaMat);
      this.sea.position.y = sea;
    }
  }

  /** Ground height at a world position — delegates to the shared function. */
  heightAt(x, z) {
    return terrainHeight(x, z, this.planet.seed, this.planet.biome);
  }

  setSun(dirVec3, colorVec3) {
    this.material.uniforms.uSunDir.value.copy(dirVec3);
    this.material.uniforms.uSunColor.value.copy(colorVec3);
  }

  update(camera) {
    this.material.uniforms.uCameraPos.value.copy(camera.position);
  }

  setQuality(level) {
    // Fog pulls in on low settings so we can cut the far plane.
    this.material.uniforms.uFogDensity.value = level <= 1 ? 0.0012 : 0.00055;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    if (this.sea) { this.sea.geometry.dispose(); this.sea.material.dispose(); }
  }
}
