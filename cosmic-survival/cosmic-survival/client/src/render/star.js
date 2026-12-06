// System star — bright core, corona, light source, god-ray sprite.
import * as THREE from 'three';

const CORONA_VERT = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const CORONA_FRAG = /* glsl */`
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  uniform vec3 uColor;
  uniform vec3 uCameraPos;
  uniform float uTime;
  void main() {
    vec3 viewDir = normalize(uCameraPos - vWorldPos);
    float fres = 1.0 - max(dot(vNormal, viewDir), 0.0);
    fres = pow(fres, 2.2);
    float pulse = 0.85 + 0.15 * sin(uTime * 2.0);
    gl_FragColor = vec4(uColor * fres * 3.0 * pulse, fres);
  }
`;

export class Star {
  constructor(system) {
    const color = new THREE.Color(...system.starColor);
    this.group = new THREE.Group();

    // Core — bright sphere, no light consumer, drives bloom.
    const coreMat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(5), toneMapped: false });
    const coreGeo = new THREE.SphereGeometry(system.starSize, 48, 32);
    this.core = new THREE.Mesh(coreGeo, coreMat);
    this.group.add(this.core);

    // Corona — additive, fresnel-faded.
    const coronaMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Vector3(color.r, color.g, color.b) },
        uCameraPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
      },
      vertexShader: CORONA_VERT,
      fragmentShader: CORONA_FRAG,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      side: THREE.FrontSide,
    });
    const coronaGeo = new THREE.SphereGeometry(system.starSize * 2.4, 48, 32);
    this.corona = new THREE.Mesh(coronaGeo, coronaMat);
    this.group.add(this.corona);

    // Light source.
    this.light = new THREE.DirectionalLight(color.getHex(), 2.6);
    this.light.position.set(0, 0, 0);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.camera.near = 50;
    this.light.shadow.camera.far = 20000;
    const d = 2000;
    this.light.shadow.camera.left = -d;
    this.light.shadow.camera.right = d;
    this.light.shadow.camera.top = d;
    this.light.shadow.camera.bottom = -d;
    this.light.shadow.bias = -0.0005;
    this.group.add(this.light);
    this.group.add(this.light.target);

    // Ambient fill (nebula glow).
    this.ambient = new THREE.AmbientLight(new THREE.Color(...system.nebulaColor).multiplyScalar(0.3), 0.6);
    this.group.add(this.ambient);

    this.coronaMat = coronaMat;
  }

  update(camera, t) {
    this.coronaMat.uniforms.uCameraPos.value.copy(camera.position);
    this.coronaMat.uniforms.uTime.value = t;
    // Make the directional light aim from the star toward the camera region (keeps shadow frustum useful).
    this.light.position.copy(this.group.position);
    this.light.target.position.copy(camera.position);
    this.light.target.updateMatrixWorld();
  }

  setShadowMapSize(size) {
    this.light.castShadow = size > 0;
    if (size > 0) this.light.shadow.mapSize.set(size, size);
  }

  dispose() {
    this.core.geometry.dispose();
    this.core.material.dispose();
    this.corona.geometry.dispose();
    this.coronaMat.dispose();
  }
}
