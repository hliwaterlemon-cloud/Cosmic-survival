// three.js renderer + post-processing pipeline.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ACES tonemap + warp tunnel + star streaks in one pass.
const PostFX = {
  uniforms: {
    tDiffuse: { value: null },
    warpAmount: { value: 0 },
    vignette: { value: 0.35 },
    chromatic: { value: 0.002 },
    time: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float warpAmount;
    uniform float vignette;
    uniform float chromatic;
    uniform float time;
    varying vec2 vUv;

    vec3 sampleWarp(vec2 uv) {
      vec2 d = uv - 0.5;
      float r = length(d);
      // Radial stretch when warping.
      float stretch = 1.0 + warpAmount * r * 8.0;
      vec2 wuv = 0.5 + d / stretch;
      // Chromatic aberration (mild).
      float ca = chromatic * (1.0 + warpAmount * 10.0);
      vec3 c;
      c.r = texture2D(tDiffuse, wuv + d * ca).r;
      c.g = texture2D(tDiffuse, wuv).g;
      c.b = texture2D(tDiffuse, wuv - d * ca).b;
      return c;
    }

    void main() {
      vec3 col = sampleWarp(vUv);

      // Radial streaks during warp.
      if (warpAmount > 0.01) {
        vec2 d = vUv - 0.5;
        float ang = atan(d.y, d.x);
        float streak = 0.5 + 0.5 * sin(ang * 40.0 + time * 20.0);
        float r = length(d);
        col += vec3(0.45, 0.85, 1.0) * streak * warpAmount * r * 1.5;
      }

      // Vignette.
      vec2 v = vUv - 0.5;
      float vign = 1.0 - dot(v, v) * vignette;
      col *= vign;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class Renderer {
  constructor(parentEl) {
    this.parent = parentEl;
    const canvas = document.createElement('canvas');
    parentEl.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.autoClear = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.domElement = canvas;
    this.camera = new THREE.PerspectiveCamera(70, 1, 1, 60000);
    this.camera.position.set(0, 0, 0);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = null;        // set when scene attached
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.65, 0.82);
    this.postPass = new ShaderPass(PostFX);
    this.smaaPass = new SMAAPass(1, 1);
    this.outputPass = new OutputPass();

    this.quality = 'ULTRA';

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  attachScene(scene) {
    this.composer.passes.length = 0;
    this.renderPass = new RenderPass(scene.scene, this.camera);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.postPass);
    this.composer.addPass(this.smaaPass);
    this.composer.addPass(this.outputPass);
    this._scene = scene;
  }

  render(scene) {
    if (this._scene !== scene) this.attachScene(scene);
    PostFX.uniforms.time.value = performance.now() / 1000;
    PostFX.uniforms.warpAmount.value = scene.warpAmount || 0;
    this.renderer.clear();
    this.composer.render();
  }

  resize() {
    const w = this.parent.clientWidth;
    const h = this.parent.clientHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
    this.smaaPass.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setQuality(level) {
    this.quality = level;
    const qp = {
      POTATO:  { pixelRatio: 0.75, bloom: 0.25, exposure: 0.85, shadowMap: 0 },
      LOW:     { pixelRatio: 1.0,  bloom: 0.35, exposure: 0.9,  shadowMap: 1024 },
      MEDIUM:  { pixelRatio: 1.0,  bloom: 0.45, exposure: 0.9,  shadowMap: 2048 },
      ULTRA:   { pixelRatio: Math.min(window.devicePixelRatio, 1.5), bloom: 0.6,  exposure: 0.95, shadowMap: 2048 },
      GODLIKE: { pixelRatio: Math.min(window.devicePixelRatio, 2),   bloom: 0.85, exposure: 1.0,  shadowMap: 4096 },
    }[level];
    this.renderer.setPixelRatio(qp.pixelRatio);
    this.bloomPass.strength = qp.bloom;
    this.renderer.toneMappingExposure = qp.exposure;
    this._shadowMapSize = qp.shadowMap;
    this.resize();
  }
}
