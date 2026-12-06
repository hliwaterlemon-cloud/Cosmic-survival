// Cubemap environment probe. Renders the scene without ships into a
// 256² cubemap periodically, so chromed hulls get high-fidelity reflections
// of the nebula, star, and planets. Cheaper than SSR and works everywhere.
import * as THREE from 'three';

export class EnvProbe {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.rt = new THREE.WebGLCubeRenderTarget(256, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.rt.texture.type = THREE.HalfFloatType;
    this.cam = new THREE.CubeCamera(50, 20000, this.rt);
    this.counter = 0;
    this.throttle = 12;    // frames between updates
  }

  update(center, shipsGroup) {
    this.counter++;
    if (this.counter < this.throttle) return;
    this.counter = 0;
    this.cam.position.copy(center);
    // Hide ships so they don't reflect themselves.
    const prev = shipsGroup?.visible;
    if (shipsGroup) shipsGroup.visible = false;
    this.cam.update(this.renderer, this.scene);
    if (shipsGroup) shipsGroup.visible = prev;
  }

  get texture() { return this.rt.texture; }
  dispose() { this.rt.dispose(); }
}
