// 鏡頭二：一顆球沿著軌道滾出來，停住時號碼正對鏡頭。
import * as THREE from '../vendor/three.module.min.js';
import { ballTexture, ballMaterial } from './balls.js';
import { glow, fitCamera, stageSpot } from './stage.js';

export const ROLL_T = 2.1;
const ROLL_DIST = 11;
const CAM_POS = new THREE.Vector3(0, 2.3, 7), LOOK = new THREE.Vector3(0, 1, 0);
const DIR = CAM_POS.clone().sub(LOOK).normalize();
const FACE_TILT = -Math.atan2(CAM_POS.y - LOOK.y, CAM_POS.z); // 停下時號碼正對鏡頭

export function createReveal(envMap, anisotropy) {
  const scene = new THREE.Scene();
  scene.environment = envMap;
  scene.fog = new THREE.Fog(0x05060a, 9, 26);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0x0c0e14, metalness: 0.5, roughness: 0.28 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const railMat = new THREE.MeshStandardMaterial({ color: 0xd0d3d8, metalness: 1, roughness: 0.18 });
  for (const sx of [-0.62, 0.62]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 30, 20), railMat);
    rail.rotation.x = Math.PI / 2; rail.position.set(sx, 0.18, -13.6); rail.castShadow = true; scene.add(rail);
  }
  // 燈光線條：地面上往遠處延伸的光軌
  const strips = [[1.9, 0xffc94d], [-1.9, 0xffc94d], [3.3, 0x6fa8ff], [-3.3, 0x6fa8ff], [5.2, 0xffc94d], [-5.2, 0xffc94d]].map(([sx, color]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 60), glow(color, 0.9)); m.material.fog = true;
    m.rotation.x = -Math.PI / 2; m.position.set(sx, 0.012, -22); scene.add(m); return m;
  });
  // 後方掃動的光束
  const beamTex = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
    const v = g.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, '#fff'); v.addColorStop(1, '#000');
    g.fillStyle = v; g.fillRect(0, 0, 64, 256);
    const h = g.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, '#000'); h.addColorStop(0.5, '#fff'); h.addColorStop(1, '#000');
    g.globalCompositeOperation = 'multiply'; g.fillStyle = h; g.fillRect(0, 0, 64, 256);
    return new THREE.CanvasTexture(c);
  })();
  const beams = [-0.75, -0.38, 0, 0.38, 0.75].map((a, i) => {
    const pivot = new THREE.Group(); pivot.position.set(a * 9, 0, -15);
    const mat = glow(i % 2 ? 0x6fa8ff : 0xffc94d, 0.34); mat.map = beamTex; mat.side = THREE.DoubleSide;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 22), mat); m.position.y = 11;
    pivot.add(m); pivot.userData = { base: -a * 0.5, phase: i * 1.3 }; scene.add(pivot); return pivot;
  });

  const spot = new THREE.SpotLight(0xffffff, 260, 30, 0.5, 0.6); spot.position.set(2.5, 8, 5); spot.target.position.copy(LOOK);
  spot.castShadow = true; spot.shadow.mapSize.set(2048, 2048); spot.shadow.radius = 6;
  scene.add(spot, spot.target);
  // 兩盞舞台聚光燈從後上方打在球停下來的位置
  stageSpot(scene, { from: new THREE.Vector3(-6, 10, -6), to: LOOK, color: 0xffd9a0, intensity: 420, angle: 0.3, beam: 0 });
  stageSpot(scene, { from: new THREE.Vector3(6, 10, -6), to: LOOK, color: 0x9cc4ff, intensity: 420, angle: 0.3, beam: 0 });

  const hero = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), ballMaterial(null));
  hero.castShadow = true; hero.position.y = 1; scene.add(hero);

  return {
    scene, camera,
    show(n) { hero.material.map?.dispose(); hero.material.map = ballTexture(n, 4096, anisotropy); hero.material.needsUpdate = true; },
    // t：進入這個鏡頭後經過的秒數
    pose(t, clock) {
      const u = Math.min(1, t / ROLL_T), z = -ROLL_DIST * Math.pow(1 - u, 3);
      hero.position.set(0, 1, z);
      hero.rotation.set(FACE_TILT + z, 0, 0); // 半徑 1：滾動距離＝轉動角度，不打滑
      for (const b of beams) b.rotation.z = b.userData.base + Math.sin(clock * 0.7 + b.userData.phase) * 0.22;
      strips.forEach((s, i) => { s.material.opacity = 0.55 + 0.35 * Math.sin(clock * 2 + i); });
    },
    layout(W, H, t) {
      const p = Math.min(1, t / (ROLL_T + 0.6)), ease = p * p * (3 - 2 * p);
      fitCamera(camera, 2.9 - 0.75 * ease, LOOK, DIR, { x: 0, y: 0, w: W, h: H }, W, H);
    },
    setShadows(on) { spot.castShadow = on; },
  };
}
