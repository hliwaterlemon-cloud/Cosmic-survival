// Transient visual effects: muzzle flashes, projectile trails, mining beams, explosions.
import * as THREE from 'three';

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.active = [];
    this.projectileMeshes = new Map();   // id -> mesh
    this._projectileGeo = new THREE.SphereGeometry(1.1, 10, 8);
    this._projectileMat = new THREE.MeshBasicMaterial({ color: 0x5ed2ff, toneMapped: false });
    this._missileMat = new THREE.MeshBasicMaterial({ color: 0xff8c42, toneMapped: false });
  }

  spawnMuzzle(fire) {
    const sprite = new THREE.Mesh(new THREE.SphereGeometry(3, 10, 8), new THREE.MeshBasicMaterial({ color: 0x5ed2ff, toneMapped: false, transparent: true, opacity: 0.9 }));
    sprite.position.set(fire.origin[0], fire.origin[1], fire.origin[2]);
    this.scene.add(sprite);
    this.active.push({ mesh: sprite, ttl: 0.18, scale0: 1, scale1: 4 });
    // Flash light.
    const light = new THREE.PointLight(0x5ed2ff, 4, 60);
    light.position.copy(sprite.position);
    this.scene.add(light);
    this.active.push({ mesh: light, ttl: 0.12, scale0: 1, scale1: 1, isLight: true });
  }

  spawnMiningHit(pos) {
    const sprite = new THREE.Mesh(new THREE.SphereGeometry(2, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff8c42, toneMapped: false, transparent: true, opacity: 0.9 }));
    sprite.position.set(pos[0], pos[1], pos[2]);
    this.scene.add(sprite);
    this.active.push({ mesh: sprite, ttl: 0.3, scale0: 1, scale1: 4 });
  }

  spawnExplosion(pos) {
    for (let i = 0; i < 20; i++) {
      const frag = new THREE.Mesh(
        new THREE.SphereGeometry(1 + Math.random() * 2, 6, 5),
        new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(0.08 + Math.random() * 0.05, 1, 0.5), toneMapped: false })
      );
      frag.position.set(pos[0], pos[1], pos[2]);
      const v = new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(90);
      this.scene.add(frag);
      this.active.push({ mesh: frag, ttl: 0.8 + Math.random() * 0.4, vel: v, scale0: 1, scale1: 0 });
    }
    const flash = new THREE.PointLight(0xff8c42, 8, 400);
    flash.position.set(pos[0], pos[1], pos[2]);
    this.scene.add(flash);
    this.active.push({ mesh: flash, ttl: 0.5, isLight: true });
  }

  updateProjectiles(projectiles) {
    // Add/update
    for (const [id, p] of projectiles) {
      let mesh = this.projectileMeshes.get(id);
      if (!mesh) {
        const isMissile = p.w?.startsWith('missile');
        mesh = new THREE.Mesh(this._projectileGeo, isMissile ? this._missileMat : this._projectileMat);
        this.scene.add(mesh);
        // Trail (thin line segment behind).
        const trailGeo = new THREE.BufferGeometry();
        trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        const trailMat = new THREE.LineBasicMaterial({ color: isMissile ? 0xff8c42 : 0x5ed2ff, transparent: true, opacity: 0.6 });
        const trail = new THREE.Line(trailGeo, trailMat);
        this.scene.add(trail);
        mesh.userData.trail = trail;
        this.projectileMeshes.set(id, mesh);
      }
      mesh.position.set(p.p[0], p.p[1], p.p[2]);
      // Update trail
      const tr = mesh.userData.trail;
      const a = tr.geometry.attributes.position.array;
      a[0] = p.p[0] - p.v[0] * 0.08;
      a[1] = p.p[1] - p.v[1] * 0.08;
      a[2] = p.p[2] - p.v[2] * 0.08;
      a[3] = p.p[0]; a[4] = p.p[1]; a[5] = p.p[2];
      tr.geometry.attributes.position.needsUpdate = true;
    }
    // Remove stale
    for (const [id, mesh] of this.projectileMeshes) {
      if (!projectiles.has(id)) {
        this.scene.remove(mesh);
        if (mesh.userData.trail) {
          this.scene.remove(mesh.userData.trail);
          mesh.userData.trail.geometry.dispose();
          mesh.userData.trail.material.dispose();
        }
        this.projectileMeshes.delete(id);
      }
    }
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      a.ttl -= dt;
      if (a.vel) {
        a.mesh.position.x += a.vel.x * dt;
        a.mesh.position.y += a.vel.y * dt;
        a.mesh.position.z += a.vel.z * dt;
        a.vel.multiplyScalar(0.96);
      }
      if (a.isLight) {
        a.mesh.intensity *= 0.8;
      } else {
        const t = 1 - Math.max(0, a.ttl / 0.5);
        const sc = (a.scale0 ?? 1) + ((a.scale1 ?? 1) - (a.scale0 ?? 1)) * t;
        a.mesh.scale.setScalar(sc);
        if (a.mesh.material) a.mesh.material.opacity = Math.max(0, a.ttl / 0.4);
      }
      if (a.ttl <= 0) {
        this.scene.remove(a.mesh);
        if (a.mesh.geometry && !a.isLight) {
          // Shared geo? Skip dispose.
        }
        this.active.splice(i, 1);
      }
    }
  }
}
