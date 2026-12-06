// Procedural planet with:
//   * surface shader driven by fbm noise + biome palette
//   * cloud layer on second sphere
//   * atmospheric scattering outer shell (Rayleigh approx + Mie-ish rim)
// Planet size is huge; detail driven by an octave count tied to quality.
import * as THREE from 'three';

const SURFACE_VERT = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SURFACE_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  uniform vec3 uStarPos;
  uniform vec3 uCameraPos;
  uniform vec3 uPalette[4];      // 4 color stops: deep, mid, highland, peaks
  uniform float uSeaLevel;       // 0..1
  uniform float uSeed;
  uniform int uOctaves;
  uniform float uCloudTime;
  uniform int uHasAtmo;
  uniform int uIsGas;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3) + uSeed * 0.0021);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
                   mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                   mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p, int oct) {
    float v = 0.0; float a = 0.5; float f = 1.0;
    for (int i = 0; i < 8; i++) {
      if (i >= oct) break;
      v += a * noise(p * f);
      a *= 0.5; f *= 2.0;
    }
    return v;
  }

  void main() {
    vec3 n = normalize(vLocalPos);
    // Base continents.
    float h = fbm(n * 1.8 + vec3(uSeed * 0.013), uOctaves);
    // Gas-giant bands override.
    if (uIsGas == 1) {
      float band = sin(n.y * 12.0 + fbm(n * 3.0, 4) * 2.0);
      vec3 col = mix(uPalette[0], uPalette[2], smoothstep(-1.0, 1.0, band));
      col += fbm(n * 10.0, 4) * 0.08;
      vec3 L = normalize(uStarPos - vWorldPos);
      float NL = max(dot(vNormal, L), 0.0);
      gl_FragColor = vec4(col * (0.15 + NL * 1.1), 1.0);
      return;
    }

    float elev = h;
    vec3 col;
    if (elev < uSeaLevel) {
      // Oceans — darker toward deep.
      float d = (uSeaLevel - elev) / uSeaLevel;
      col = mix(uPalette[1], uPalette[0], d);
    } else {
      float t = (elev - uSeaLevel) / (1.0 - uSeaLevel);
      if (t < 0.5) col = mix(uPalette[1], uPalette[2], t * 2.0);
      else col = mix(uPalette[2], uPalette[3], (t - 0.5) * 2.0);
    }
    // Detail noise.
    col += (fbm(n * 14.0, 4) - 0.5) * 0.08;

    // Lighting.
    vec3 L = normalize(uStarPos - vWorldPos);
    float NL = max(dot(vNormal, L), 0.0);
    float ambient = 0.08;

    // Clouds (simulated as additive overlay).
    if (uHasAtmo == 1) {
      float c = fbm(n * 3.5 + vec3(uCloudTime * 0.03, 0.0, 0.0), 4);
      float cloudMask = smoothstep(0.55, 0.9, c);
      col = mix(col, vec3(1.0), cloudMask * 0.6);
    }

    vec3 viewDir = normalize(uCameraPos - vWorldPos);
    float fres = pow(1.0 - max(dot(vNormal, viewDir), 0.0), 3.0);

    vec3 lit = col * (ambient + NL * 1.1);
    // Specular on oceans.
    if (elev < uSeaLevel && uIsGas == 0) {
      vec3 H = normalize(L + viewDir);
      float spec = pow(max(dot(vNormal, H), 0.0), 60.0);
      lit += vec3(1.0, 0.95, 0.85) * spec * 0.8 * NL;
    }
    // Rim lightscatter where atmosphere exists.
    if (uHasAtmo == 1) {
      lit += vec3(0.4, 0.6, 1.0) * fres * NL * 0.4;
    }
    gl_FragColor = vec4(lit, 1.0);
  }
`;

const ATMO_VERT = SURFACE_VERT;
const ATMO_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  uniform vec3 uStarPos;
  uniform vec3 uCameraPos;
  uniform vec3 uAtmoColor;

  void main() {
    vec3 L = normalize(uStarPos - vWorldPos);
    vec3 V = normalize(uCameraPos - vWorldPos);
    float NL = max(dot(vNormal, L), 0.0);
    float fres = pow(1.0 - max(dot(vNormal, V), 0.0), 2.0);
    // Scattering-ish: rim glow boosted by sunlit side.
    float scatter = pow(max(dot(normalize(vWorldPos - uCameraPos), L), 0.0), 8.0) * 0.6;
    vec3 col = uAtmoColor * (NL * 1.6 + scatter) * fres;
    gl_FragColor = vec4(col, fres * (NL * 0.8 + 0.1));
  }
`;

const BIOME_PALETTES = {
  rocky:  [[0.08, 0.08, 0.1], [0.3, 0.26, 0.22], [0.55, 0.47, 0.38], [0.85, 0.83, 0.78]],
  ocean:  [[0.02, 0.08, 0.18], [0.1, 0.35, 0.55], [0.4, 0.78, 0.4], [0.95, 0.95, 0.9]],
  desert: [[0.4, 0.28, 0.18], [0.75, 0.55, 0.3], [0.9, 0.75, 0.5], [1.0, 0.95, 0.8]],
  ice:    [[0.4, 0.5, 0.65], [0.7, 0.8, 0.9], [0.9, 0.95, 1.0], [1.0, 1.0, 1.0]],
  gas:    [[0.6, 0.3, 0.15], [0.9, 0.6, 0.3], [0.95, 0.85, 0.5], [1.0, 1.0, 0.9]],
  lava:   [[0.1, 0.02, 0.02], [0.6, 0.1, 0.05], [1.0, 0.4, 0.05], [1.0, 0.9, 0.3]],
  forest: [[0.02, 0.06, 0.12], [0.1, 0.35, 0.18], [0.3, 0.55, 0.22], [0.7, 0.7, 0.55]],
  toxic:  [[0.15, 0.1, 0.05], [0.4, 0.5, 0.1], [0.65, 0.75, 0.2], [0.85, 0.9, 0.5]],
};

const ATMO_COLORS = {
  rocky: [0.5, 0.6, 0.85],
  ocean: [0.4, 0.6, 1.0],
  desert: [0.9, 0.7, 0.4],
  ice: [0.7, 0.85, 1.0],
  gas: [0.95, 0.75, 0.5],
  lava: [1.0, 0.4, 0.2],
  forest: [0.5, 0.8, 0.7],
  toxic: [0.6, 0.9, 0.3],
};

export class Planet {
  constructor(data) {
    this.data = data;
    this.group = new THREE.Group();
    this.group.position.set(...data.pos);
    const palette = BIOME_PALETTES[data.biome] || BIOME_PALETTES.rocky;
    const atmo = ATMO_COLORS[data.biome] || ATMO_COLORS.rocky;

    const surfaceGeo = new THREE.SphereGeometry(data.radius, 96, 64);
    this.surfaceMat = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      uniforms: {
        uStarPos: { value: new THREE.Vector3(0, 0, 0) },
        uCameraPos: { value: new THREE.Vector3() },
        uPalette: { value: palette.map((c) => new THREE.Vector3(...c)) },
        uSeaLevel: { value: data.biome === 'ocean' ? 0.55 : data.biome === 'desert' ? 0.2 : 0.4 },
        uSeed: { value: data.seed % 10000 },
        uOctaves: { value: 6 },
        uCloudTime: { value: 0 },
        uHasAtmo: { value: data.atmosphere ? 1 : 0 },
        uIsGas: { value: data.biome === 'gas' ? 1 : 0 },
      },
    });
    this.surface = new THREE.Mesh(surfaceGeo, this.surfaceMat);
    this.surface.castShadow = true;
    this.surface.receiveShadow = true;
    this.group.add(this.surface);

    if (data.atmosphere) {
      const atmoGeo = new THREE.SphereGeometry(data.radius * 1.045, 48, 32);
      this.atmoMat = new THREE.ShaderMaterial({
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_FRAG,
        uniforms: {
          uStarPos: { value: new THREE.Vector3(0, 0, 0) },
          uCameraPos: { value: new THREE.Vector3() },
          uAtmoColor: { value: new THREE.Vector3(...atmo) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
      });
      this.atmo = new THREE.Mesh(atmoGeo, this.atmoMat);
      this.group.add(this.atmo);
    }
  }

  update(camera, t) {
    this.surfaceMat.uniforms.uCameraPos.value.copy(camera.position);
    this.surfaceMat.uniforms.uCloudTime.value = t;
    if (this.atmoMat) this.atmoMat.uniforms.uCameraPos.value.copy(camera.position);
    this.surface.rotation.y += this.data.rotation * 0.016;
  }

  setDetail(level) {
    const oct = Math.max(2, level * 2 + 2);
    this.surfaceMat.uniforms.uOctaves.value = oct;
  }

  dispose() {
    this.surface.geometry.dispose();
    this.surfaceMat.dispose();
    if (this.atmo) { this.atmo.geometry.dispose(); this.atmoMat.dispose(); }
  }
}
