// 三款搖獎機的造型與球的運動方式。球本身（貼圖、互撞）是共用的，在 drum.js。
// 每款回傳：target／fit（鏡頭要框住的中心與半徑）、spawn（球的起始位置）、
// force（每顆球受的力）、confine（把球關在容器裡）、animate（機器自己的動作）。
import * as THREE from '../vendor/three.module.min.js';
import { glow, acrylicEdge } from './stage.js';

export const BR = 0.36, FLOOR = -4.08;
const n3 = new THREE.Vector3();

// 撞到牆：沿法線 n 推回去並反彈，順便讓球滾起來
function bounce(b, n, keep) {
  const vn = b.v.dot(n);
  if (vn > 0) { b.v.addScaledVector(n, -(1 + keep) * vn); b.w.crossVectors(n, b.v).multiplyScalar(1 / BR); }
}
const clearMat = (opacity, side = THREE.FrontSide) => new THREE.MeshPhysicalMaterial({
  color: 0xeaf4ff, transparent: true, opacity, roughness: 0.03, clearcoat: 1, envMapIntensity: 2.4, depthWrite: false, side,
});
const darkMat = () => new THREE.MeshStandardMaterial({ color: 0x14161c, metalness: 0.6, roughness: 0.35 });
function mesh(scene, geo, mat, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; scene.add(m); return m;
}
// 從 a 到 b 的一根圓桿
function rod(parent, a, b, r, mat) {
  const d = b.clone().sub(a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 20), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); m.castShadow = true; parent.add(m); return m;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// A 款：厚壓克力水晶球，底部吹氣，外面兩個金屬環
function crystal(scene, { metal, gold }) {
  const R = 3, SHELL = 0.2;
  mesh(scene, new THREE.SphereGeometry(R + SHELL, 96, 64), clearMat(0.14), 0, 0, 0, false).renderOrder = 2;
  mesh(scene, new THREE.SphereGeometry(R + 0.02, 96, 64), clearMat(0.09, THREE.BackSide), 0, 0, 0, false).renderOrder = 1;
  mesh(scene, new THREE.SphereGeometry(R + SHELL + 0.01, 96, 64), acrylicEdge(0xcfe6ff, 0.5), 0, 0, 0, false).renderOrder = 4;
  mesh(scene, new THREE.TorusGeometry(R + SHELL + 0.06, 0.14, 24, 128), metal).rotation.x = Math.PI / 2;
  mesh(scene, new THREE.CylinderGeometry(0.9, 1.5, 0.9, 48), metal, 0, -R - 0.3);
  mesh(scene, new THREE.CylinderGeometry(2.3, 2.5, 0.35, 64), darkMat(), 0, -R - 0.9);
  mesh(scene, new THREE.TorusGeometry(2.42, 0.03, 8, 96), glow(0xffc94d), 0, -R - 0.72, 0, false).rotation.x = Math.PI / 2;
  const orbits = [[3.78, gold, 0.5, 0.3], [4.12, metal, -0.35, -0.24]].map(([r, mat, tilt, speed]) => {
    const m = mesh(scene, new THREE.TorusGeometry(r, 0.11, 24, 160), mat);
    m.rotation.set(Math.PI / 2 + tilt, 0, 0); m.userData.speed = speed; return m;
  });
  return {
    target: V(0, -0.45, 0), fit: 4.5,
    spawn: p => p.randomDirection().multiplyScalar(Math.random() * 2),
    force(b, dt, boost) {
      const p = b.m.position;
      if (p.y < -1.1 && Math.hypot(p.x, p.z) < 1.7) b.v.y += 95 * boost * dt; // 底部吹氣
      b.v.x += (Math.random() - 0.5) * 14 * boost * dt; b.v.z += (Math.random() - 0.5) * 14 * boost * dt;
    },
    confine(b) {
      const p = b.m.position, d = p.length(), lim = R - BR;
      if (d > lim) { n3.copy(p).divideScalar(d); p.copy(n3).multiplyScalar(lim); bounce(b, n3, 0.75); }
    },
    animate(dt) { for (const o of orbits) o.rotation.z += o.userData.speed * dt; },
  };
}

// B 款：橫式金屬搖獎籠。整個籠子繞橫軸轉，球被籠壁帶上去再滾下來
function cage(scene, { metal, gold }) {
  const RC = 2.55, HL = 2.5, AXLE = 0.15;
  const spin = new THREE.Group(); spin.position.y = AXLE; scene.add(spin);
  for (const [x, tube] of [[-HL, 0.15], [-HL / 2, 0.09], [0, 0.09], [HL / 2, 0.09], [HL, 0.15]]) {
    const h = new THREE.Mesh(new THREE.TorusGeometry(RC + 0.1, tube, 20, 96), gold);
    h.rotation.y = Math.PI / 2; h.position.x = x; h.castShadow = true; spin.add(h);
  }
  for (let i = 0; i < 18; i++) { // 籠身的橫桿
    const a = i / 18 * Math.PI * 2, y = Math.cos(a) * (RC + 0.1), z = Math.sin(a) * (RC + 0.1);
    rod(spin, V(-HL, y, z), V(HL, y, z), i % 3 ? 0.065 : 0.09, i % 3 ? metal : gold);
  }
  for (const x of [-HL, HL]) { // 兩端的輪輻與軸心
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; rod(spin, V(x, 0, 0), V(x, Math.cos(a) * (RC + 0.1), Math.sin(a) * (RC + 0.1)), 0.055, gold); }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 40), gold); hub.rotation.z = Math.PI / 2; hub.position.x = x; hub.castShadow = true; spin.add(hub);
    rod(spin, V(x, 0, 0), V(x + Math.sign(x) * 1.0, 0, 0), 0.14, metal);
  }
  // 搖把
  rod(spin, V(HL + 1.0, 0, 0), V(HL + 1.0, 1.1, 0), 0.08, metal);
  rod(spin, V(HL + 0.95, 1.1, 0), V(HL + 1.55, 1.1, 0), 0.13, darkMat());
  // 腳架與底座（不跟著轉）
  for (const s of [-1, 1]) {
    const x = s * (HL + 0.72);
    rod(scene, V(x, AXLE, 0), V(x, FLOOR + 0.3, 1.9), 0.13, metal); rod(scene, V(x, AXLE, 0), V(x, FLOOR + 0.3, -1.9), 0.13, metal);
    rod(scene, V(x, FLOOR + 0.95, 1.5), V(x, FLOOR + 0.95, -1.5), 0.07, gold);
    mesh(scene, new THREE.SphereGeometry(0.3, 32, 20), gold, x, AXLE, 0);
  }
  mesh(scene, new THREE.BoxGeometry(HL * 2 + 2.6, 0.3, 4.6), darkMat(), 0, FLOOR + 0.18, 0);
  mesh(scene, new THREE.BoxGeometry(HL * 2 + 2.66, 0.06, 4.66), glow(0xffc94d, 0.9), 0, FLOOR + 0.2, 0, false);
  let omega = 0;
  return {
    target: V(0, -0.35, 0), fit: 4.75,
    spawn: p => p.set((Math.random() - 0.5) * 2 * (HL - BR), -Math.random() * 1.6, (Math.random() - 0.5) * 2.4),
    force(b, dt, boost) { b.v.x += (Math.random() - 0.5) * 5 * boost * dt; },
    confine(b) {
      const p = b.m.position, y = p.y - AXLE, r = Math.hypot(y, p.z), lim = RC - BR;
      if (r > lim) {
        n3.set(0, y / r, p.z / r); p.y = AXLE + n3.y * lim; p.z = n3.z * lim; bounce(b, n3, 0.25);
        // 籠壁在轉：把球沿著轉動方向帶上去
        b.v.y += (-omega * p.z - b.v.y) * 0.3; b.v.z += (omega * (p.y - AXLE) - b.v.z) * 0.3;
      }
      const lx = HL - BR;
      if (Math.abs(p.x) > lx) { n3.set(Math.sign(p.x), 0, 0); p.x = n3.x * lx; bounce(b, n3, 0.4); }
    },
    animate(dt, boost) { omega = 0.75 + (boost - 1) * 1.15; spin.rotation.x += omega * dt; },
  };
}

// C 款：直立透明圓筒的氣流機。底部中央往上吹，球像噴泉一樣衝上去再沿筒壁落下
function tower(scene, { metal, gold }) {
  const RC = 2.2, TOP = 3.0, BOT = -2.85, G = RC + 0.18, H = TOP - BOT, MID = (TOP + BOT) / 2;
  mesh(scene, new THREE.CylinderGeometry(G, G, H, 96, 1, true), clearMat(0.14), 0, MID, 0, false).renderOrder = 2;
  mesh(scene, new THREE.CylinderGeometry(RC + 0.02, RC + 0.02, H, 96, 1, true), clearMat(0.09, THREE.BackSide), 0, MID, 0, false).renderOrder = 1;
  mesh(scene, new THREE.CylinderGeometry(G + 0.01, G + 0.01, H, 96, 1, true), acrylicEdge(0xcfe6ff, 0.55), 0, MID, 0, false).renderOrder = 4;
  // 上蓋、出球管
  mesh(scene, new THREE.CylinderGeometry(G + 0.22, G + 0.22, 0.34, 72), metal, 0, TOP + 0.17);
  mesh(scene, new THREE.SphereGeometry(G + 0.05, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2), metal, 0, TOP + 0.3).scale.y = 0.32;
  mesh(scene, new THREE.CylinderGeometry(0.5, 0.62, 0.75, 40), gold, 0, TOP + 1.25);
  mesh(scene, new THREE.TorusGeometry(0.56, 0.09, 16, 48), metal, 0, TOP + 1.62).rotation.x = Math.PI / 2;
  // 上下金環、四根立柱
  for (const y of [TOP - 0.02, BOT + 0.02]) mesh(scene, new THREE.TorusGeometry(G + 0.12, 0.13, 20, 128), gold, 0, y).rotation.x = Math.PI / 2;
  for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2, r = G + 0.32; rod(scene, V(Math.cos(a) * r, BOT - 0.2, Math.sin(a) * r), V(Math.cos(a) * r, TOP + 0.2, Math.sin(a) * r), 0.1, metal); }
  // 底座：兩階，帶發光線
  mesh(scene, new THREE.CylinderGeometry(G + 0.5, G + 0.75, 0.6, 72), metal, 0, BOT - 0.3);
  mesh(scene, new THREE.CylinderGeometry(G + 0.75, G + 0.9, BOT - 0.6 - FLOOR, 72), darkMat(), 0, (BOT - 0.6 + FLOOR) / 2);
  for (const [r, y] of [[G + 0.64, BOT - 0.3], [G + 0.84, (BOT - 0.6 + FLOOR) / 2]]) mesh(scene, new THREE.TorusGeometry(r, 0.035, 8, 128), glow(0xffc94d), 0, y, 0, false).rotation.x = Math.PI / 2;
  mesh(scene, new THREE.CylinderGeometry(1.25, 1.25, 0.06, 48), glow(0x9cc4ff, 0.35), 0, BOT + 0.04, 0, false); // 出風口
  return {
    target: V(0, 0.3, 0), fit: 5.35,
    spawn: p => { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * (RC - BR); p.set(Math.cos(a) * r, BOT + BR + Math.random() * 2.6, Math.sin(a) * r); },
    force(b, dt, boost) {
      const p = b.m.position, r = Math.hypot(p.x, p.z);
      if (r < 1.15 && p.y < BOT + 2.6) b.v.y += 165 * boost * dt * (1 - (p.y - BOT) / 4); // 中央氣柱
      b.v.x += (-p.z * 1.6 + (Math.random() - 0.5) * 12) * boost * dt; b.v.z += (p.x * 1.6 + (Math.random() - 0.5) * 12) * boost * dt; // 氣流帶一點旋轉
    },
    confine(b) {
      const p = b.m.position, r = Math.hypot(p.x, p.z), lim = RC - BR;
      if (r > lim) { n3.set(p.x / r, 0, p.z / r); p.x = n3.x * lim; p.z = n3.z * lim; bounce(b, n3, 0.7); }
      if (p.y < BOT + BR) { p.y = BOT + BR; bounce(b, n3.set(0, -1, 0), 0.6); }
      if (p.y > TOP - BR) { p.y = TOP - BR; bounce(b, n3.set(0, 1, 0), 0.5); }
    },
    animate() {},
  };
}

export const MACHINES = { A: crystal, B: cage, C: tower };
