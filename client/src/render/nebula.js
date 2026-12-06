// Raymarched volumetric nebula. A huge inverted sphere that samples 3D noise
// along the view ray, lit by the system's star. The number of steps is a
// uniform so the quality preset can dial it between 0 (off) and 64 (godlike).
import * as THREE from 'three';

const VERT = /* glsl */`
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uCameraPos;
  uniform vec3 uStarPos;
  uniform vec3 uStarColor;
  uniform vec3 uNebulaColor;
  uniform float uDensity;
  uniform float uTime;
  uniform int   uSteps;
  uniform float uSeed;

  varying vec3 vWorldPos;

  // Fast hash-based 3D noise.
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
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
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec3(uSeed * 0.001, 0.0, 0.0);
      a *= 0.5;
    }
    return v;
  }

  // Density field in world space. Everything scaled so one unit of noise ~= 1500 world units.
  float densityAt(vec3 p) {
    vec3 q = p * 0.00022 + vec3(0.0, uSeed * 0.013, uTime * 0.002);
    float d = fbm(q);
    // Punch some bright streaks.
    float streak = fbm(q * 2.3 + vec3(5.2, 1.4, 0.0));
    d = pow(max(d - 0.42, 0.0), 1.6) + streak * 0.3;
    // Fall off towards the star (clearer close to light).
    return d * uDensity;
  }

  // Phase function for Mie-like forward scattering.
  float henyeyGreenstein(float cos_a, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * cos_a, 1.5));
  }

  void main() {
    vec3 ro = uCameraPos;
    vec3 rd = normalize(vWorldPos - uCameraPos);

    // March between two distances. Keep near/far loose — this is for atmosphere, not geometry.
    float near = 400.0;
    float far = 9000.0;
    int steps = uSteps;
    if (steps <= 0) { gl_FragColor = vec4(0.0); return; }

    float stepLen = (far - near) / float(steps);
    float t = near + hash(vec3(gl_FragCoord.xy, uTime)) * stepLen;

    vec3 col = vec3(0.0);
    float transmittance = 1.0;

    // Precompute light direction from star
    for (int i = 0; i < 64; i++) {
      if (i >= steps) break;
      vec3 p = ro + rd * t;
      float d = densityAt(p);
      if (d > 0.002) {
        vec3 toStar = uStarPos - p;
        float starDist = length(toStar);
        vec3 L = toStar / max(starDist, 0.0001);
        // One-step shadow toward star (god-ray).
        vec3 sp = p + L * 300.0;
        float occ = densityAt(sp);
        float shadow = exp(-occ * 4.0);
        // Falloff from star.
        float fall = 1.0 / (1.0 + starDist * starDist * 0.000000005);
        float phase = henyeyGreenstein(dot(rd, L), 0.4);
        vec3 lit = uStarColor * shadow * fall * phase * 8.0
                 + uNebulaColor * 0.04;
        float absorption = exp(-d * stepLen * 0.004);
        col += transmittance * lit * d * stepLen * 0.00035;
        transmittance *= absorption;
        if (transmittance < 0.01) break;
      }
      t += stepLen;
    }

    // Tint toward nebula color where we barely sampled density.
    col += uNebulaColor * (1.0 - transmittance) * 0.05;

    gl_FragColor = vec4(col, 1.0 - transmittance);
  }
`;

export class VolumetricNebula {
  constructor(system) {
    const geo = new THREE.SphereGeometry(10000, 24, 16);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCameraPos: { value: new THREE.Vector3() },
        uStarPos:   { value: new THREE.Vector3(0, 0, 0) },
        uStarColor: { value: new THREE.Vector3(...system.starColor).multiplyScalar(1.4) },
        uNebulaColor: { value: new THREE.Vector3(...system.nebulaColor) },
        uDensity:   { value: system.nebulaDensity },
        uTime:      { value: 0 },
        uSteps:     { value: 32 },
        uSeed:      { value: system.seed % 10000 },
      },
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mat = mat;
  }

  update(camera, t) {
    this.mat.uniforms.uCameraPos.value.copy(camera.position);
    this.mat.uniforms.uTime.value = t;
    // Keep nebula sphere centered on camera so it never clips.
    this.mesh.position.copy(camera.position);
  }

  setSteps(n) { this.mat.uniforms.uSteps.value = n; }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); }
}
