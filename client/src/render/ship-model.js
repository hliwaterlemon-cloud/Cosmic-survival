// Procedurally built ship meshes. Three chassis distinguished by silhouette
// and panel detail. PBR, high-metalness, roughness map so reflections pop.
import * as THREE from 'three';

function noiseTexture(size, seed) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  let s = seed;
  for (let i = 0; i < size * size; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = (s % 255);
    img.data[i * 4 + 0] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Blur
  ctx.filter = 'blur(2px)';
  ctx.drawImage(canvas, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const sharedRoughness = noiseTexture(256, 13);

function makeHullMaterial(color) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness: 0.85,
    roughness: 0.22,
    roughnessMap: sharedRoughness,
    envMapIntensity: 1.6,
  });
}

function makeGlowMaterial(color) {
  return new THREE.MeshBasicMaterial({ color, toneMapped: false });
}

export function buildShip(kind, playerColor = 0x6ca8ff) {
  const g = new THREE.Group();
  switch (kind) {
    case 'hummingbird': return buildHummingbird(g, playerColor);
    case 'orca': return buildOrca(g, playerColor);
    case 'dragon': return buildDragon(g, playerColor);
    default: return buildHummingbird(g, playerColor);
  }
}

function addEngines(group, positions, color) {
  const glow = makeGlowMaterial(color);
  const engines = [];
  for (const pos of positions) {
    const geo = new THREE.CylinderGeometry(1.2, 1.9, 2.4, 16);
    const m = new THREE.Mesh(geo, glow);
    m.rotation.x = Math.PI / 2;
    m.position.set(...pos);
    group.add(m);
    engines.push(m);
  }
  return engines;
}

function buildHummingbird(group, color) {
  // Dart-like interceptor.
  const mat = makeHullMaterial(0xa3b7cc);
  const trim = makeHullMaterial(color);

  const body = new THREE.Mesh(new THREE.ConeGeometry(1.2, 10, 10), mat);
  body.rotation.x = -Math.PI / 2;
  body.position.z = -2;
  group.add(body);

  const wingsGeo = new THREE.BoxGeometry(10, 0.3, 3);
  const wings = new THREE.Mesh(wingsGeo, trim);
  wings.position.z = 0.5;
  group.add(wings);

  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), makeHullMaterial(0x4ad8ff));
  cockpit.material.metalness = 1.0; cockpit.material.roughness = 0.08;
  cockpit.position.set(0, 0.6, -2.5);
  group.add(cockpit);

  const engines = addEngines(group, [[0, 0, 3]], 0x5ed2ff);
  group.userData = { engines, baseColor: color };
  enableShadows(group);
  return group;
}

function buildOrca(group, color) {
  // Heavy hauler — big belly, small wings.
  const mat = makeHullMaterial(0x8a909a);
  const trim = makeHullMaterial(color);

  const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 12), mat);
  group.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(2.5, 5, 8), mat);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -8.5;
  group.add(nose);
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.3, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), makeHullMaterial(0x4ad8ff));
  cockpit.material.metalness = 1.0; cockpit.material.roughness = 0.08;
  cockpit.position.set(0, 1.4, -5);
  group.add(cockpit);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3, 4), trim);
  fin.position.set(0, 2.8, 3);
  group.add(fin);

  const engines = addEngines(group, [[-1.6, 0, 6.5], [1.6, 0, 6.5]], 0x5ed2ff);
  group.userData = { engines, baseColor: color };
  enableShadows(group);
  return group;
}

function buildDragon(group, color) {
  // Aggressive frigate.
  const mat = makeHullMaterial(0x4f5b6d);
  const trim = makeHullMaterial(color);

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.6, 10), mat);
  group.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.3, 4, 6), mat);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -7;
  group.add(nose);
  const wingsGeo = new THREE.BoxGeometry(14, 0.5, 4.5);
  const wings = new THREE.Mesh(wingsGeo, trim);
  wings.position.z = 1;
  group.add(wings);
  const sidepod = (x) => {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 5, 10), mat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(x, 0, 1);
    group.add(pod);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 2.5, 8), mat);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(x, 0, -1.6);
    group.add(gun);
  };
  sidepod(-6); sidepod(6);
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.8, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), makeHullMaterial(0xffbb44));
  cockpit.material.metalness = 1.0; cockpit.material.roughness = 0.08;
  cockpit.position.set(0, 0.9, -3.5);
  group.add(cockpit);

  const engines = addEngines(group, [[-1, 0, 5.5], [1, 0, 5.5]], 0xff8c42);
  group.userData = { engines, baseColor: color };
  enableShadows(group);
  return group;
}

function enableShadows(group) {
  group.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
}
