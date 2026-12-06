// Giant space station: rotating ring around a central axis.
import * as THREE from 'three';
import { buildShip } from './ship-model.js';   // reuse for shared materials

export class Station {
  constructor(data) {
    this.data = data;
    this.group = new THREE.Group();
    this.group.position.set(...data.pos);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0xa8b2bc, metalness: 0.9, roughness: 0.3 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x5ed2ff, metalness: 0.5, roughness: 0.4, emissive: 0x1a4a60, emissiveIntensity: 1.2 });

    // Central core.
    const core = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 50, 24), hullMat);
    this.group.add(core);
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 90, 12), hullMat);
    this.group.add(spine);

    // Rotating outer ring.
    this.ring = new THREE.Group();
    const ringTorus = new THREE.Mesh(new THREE.TorusGeometry(58, 6, 24, 48), hullMat);
    this.ring.add(ringTorus);
    // Spokes.
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(60, 1.6, 2.4), hullMat);
      spoke.rotation.z = (i * Math.PI) / 2;
      this.ring.add(spoke);
    }
    // Window lights.
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const light = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), trimMat);
      light.position.set(Math.cos(a) * 58, Math.sin(a) * 58, 0);
      this.ring.add(light);
    }
    this.group.add(this.ring);

    // Antenna.
    const ant = new THREE.Mesh(new THREE.ConeGeometry(2, 20, 6), trimMat);
    ant.position.y = 45;
    this.group.add(ant);

    // Docking lights.
    this.beacon = new THREE.PointLight(0x5ed2ff, 3, 300);
    this.beacon.position.set(0, 0, 0);
    this.group.add(this.beacon);

    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  update(dt) {
    this.ring.rotation.z += dt * 0.05;
    this.beacon.intensity = 2.5 + Math.sin(performance.now() / 300) * 1.0;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) { o.geometry.dispose(); }
    });
  }
}
