// 鏡頭一：球箱。舞台、燈光、球是共用的；機器造型與球怎麼動看 machines.js。
import * as THREE from '../vendor/three.module.min.js';
import { ballTexture, ballMaterial } from './balls.js';
import { fitCamera, stageSpot } from './stage.js';
import { MACHINES, BR, FLOOR } from './machines.js';

const DIR = new THREE.Vector3(0, 0.12, 1).normalize();

export function createDrum(envMap, anisotropy, style = 'A') {
  const scene = new THREE.Scene();
  scene.environment = envMap;
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  const metal = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 1, roughness: 0.22 });

  const gold = new THREE.MeshStandardMaterial({ color: 0xd9a93c, metalness: 1, roughness: 0.24 });
  const machine = (MACHINES[style] || MACHINES.A)(scene, { metal, gold });
  const key = new THREE.DirectionalLight(0xffffff, 0.9); key.position.set(4, 7, 6);
  const fill = new THREE.PointLight(0xffe2b0, 22, 12); fill.position.set(0, 1.5, 0);
  scene.add(key, fill);

  // 地面：接住燈光和影子，往外漸漸淡掉
  const fade = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    const r = g.createRadialGradient(128, 128, 20, 128, 128, 128); r.addColorStop(0, '#fff'); r.addColorStop(0.6, '#888'); r.addColorStop(1, '#000');
    g.fillStyle = r; g.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(c);
  })();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(13, 64), new THREE.MeshStandardMaterial({ color: 0x1a2038, metalness: 0.35, roughness: 0.42, transparent: true, alphaMap: fade }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR; floor.receiveShadow = true; scene.add(floor);

  // 舞台聚光燈：真的打在樂透機上，看得到光柱、地上有光圈和影子
  const aim = new THREE.Vector3(0, -0.6, 0);
  stageSpot(scene, { from: new THREE.Vector3(-7, 10, 5), to: aim, color: 0xffd9a0, intensity: 520, angle: 0.34, shadow: true });
  stageSpot(scene, { from: new THREE.Vector3(7.5, 10, 3.5), to: aim, color: 0x9cc4ff, intensity: 380, angle: 0.32 });
  stageSpot(scene, { from: new THREE.Vector3(0, 11, -7), to: aim, color: 0xffffff, intensity: 320, angle: 0.3, beam: 0.05 });

  const geo = new THREE.SphereGeometry(BR, 40, 28);
  const balls = new Map(); // 號碼 → { m, v, w }
  const tmp = new THREE.Vector3();

  function add(n) {
    const m = new THREE.Mesh(geo, ballMaterial(ballTexture(n, 512, anisotropy)));
    m.castShadow = true;
    machine.spawn(m.position);
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    scene.add(m);
    balls.set(n, { m, v: new THREE.Vector3(), w: new THREE.Vector3().randomDirection().multiplyScalar(6) });
  }
  function remove(n) {
    const b = balls.get(n); if (!b) return;
    scene.remove(b.m); b.m.material.map.dispose(); b.m.material.dispose(); balls.delete(n);
  }
  // 球箱裡的球跟「還沒開過的號碼」一顆對一顆：開過的不會再出現在箱子裡
  function setNumbers(list) {
    const want = new Set(list);
    for (const n of [...balls.keys()]) if (!want.has(n)) remove(n);
    for (const n of list) if (!balls.has(n)) add(n);
  }

  function step(dt, boost) {
    const list = [...balls.values()];
    for (const b of list) {
      const p = b.m.position;
      b.v.y -= 20 * dt;
      machine.force(b, dt, boost);
      b.v.multiplyScalar(0.997);
      p.addScaledVector(b.v, dt);
      machine.confine(b);
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      tmp.subVectors(b.m.position, a.m.position);
      const d = tmp.length();
      if (d >= BR * 2 || d === 0) continue;
      tmp.divideScalar(d);
      const push = (BR * 2 - d) / 2;
      a.m.position.addScaledVector(tmp, -push); b.m.position.addScaledVector(tmp, push);
      const rel = b.v.dot(tmp) - a.v.dot(tmp);
      if (rel < 0) { a.v.addScaledVector(tmp, rel * 0.95); b.v.addScaledVector(tmp, -rel * 0.95); }
    }
    for (const b of list) {
      const s = b.w.length();
      if (s > 0.001) b.m.rotateOnWorldAxis(tmp.copy(b.w).divideScalar(s), s * dt);
    }
    machine.animate(dt, boost);
  }

  return {
    scene, camera, setNumbers, remove, step,
    count: () => balls.size,
    layout: (rect, W, H) => fitCamera(camera, machine.fit, machine.target, DIR, rect, W, H),
    dispose() { setNumbers([]); geo.dispose(); fade.dispose(); scene.background?.dispose(); scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); o.dispose?.(); }); },
  };
}
