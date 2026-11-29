// 共用的舞台：背景、燈光線條、鏡頭適配。
import * as THREE from '../vendor/three.module.min.js';

// 畫在整個畫面後方的背景：深色攝影棚＋從上方打下來的光束＋光點
export function backdropTexture(aspect, hue) {
  const W = 1024, H = Math.max(256, Math.round(W / Math.max(aspect, 0.4)));
  const c = document.createElement('canvas'); c.width = W; c.height = Math.min(H, 2048);
  const g = c.getContext('2d'), h = c.height;
  const base = g.createRadialGradient(W / 2, h * 0.42, 10, W / 2, h * 0.5, Math.max(W, h) * 0.75);
  base.addColorStop(0, `hsl(${hue} 55% 22%)`); base.addColorStop(0.55, `hsl(${hue} 60% 9%)`); base.addColorStop(1, '#020309');
  g.fillStyle = base; g.fillRect(0, 0, W, h);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) { // 光束
    const ang = (i - 4) * 0.2, len = h * 1.5, half = 0.035 + (i % 3) * 0.012;
    const beam = g.createLinearGradient(W / 2, -h * 0.15, W / 2 + Math.sin(ang) * len, -h * 0.15 + Math.cos(ang) * len);
    beam.addColorStop(0, i % 2 ? 'rgba(255,214,120,.07)' : 'rgba(120,170,255,.07)'); beam.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = beam; g.beginPath(); g.moveTo(W / 2, -h * 0.15);
    g.lineTo(W / 2 + Math.sin(ang - half) * len, -h * 0.15 + Math.cos(ang - half) * len);
    g.lineTo(W / 2 + Math.sin(ang + half) * len, -h * 0.15 + Math.cos(ang + half) * len); g.fill();
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 46; i++) { // 光點
    const x = rnd() * W, y = rnd() * h, r = (4 + rnd() * 22) * (W / 1024);
    const dot = g.createRadialGradient(x, y, 0, x, y, r);
    dot.addColorStop(0, `hsla(${rnd() > 0.5 ? 42 : 215} 90% 70% / ${0.05 + rnd() * 0.1})`); dot.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = dot; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 發光的線（加亮混色，不受霧影響）
export const glow = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

// 把半徑 radius 的主體完整放進畫面上的 rect 區域（像素），任何長寬比都不會被切到
export function fitCamera(cam, radius, target, dir, rect, W, H) {
  cam.aspect = W / H;
  const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const half = Math.min(Math.atan(t * rect.h / H), Math.atan(t * cam.aspect * rect.w / W));
  cam.position.copy(target).addScaledVector(dir, radius / Math.sin(half));
  cam.lookAt(target);
  cam.setViewOffset(W, H, W / 2 - (rect.x + rect.w / 2), H / 2 - (rect.y + rect.h / 2), W, H);
  cam.updateProjectionMatrix();
}

// 光柱用的漸層：靠近燈的地方亮，往下漸漸散掉
let beamMap;
function beamGradient() {
  if (beamMap) return beamMap;
  const c = document.createElement('canvas'); c.width = 8; c.height = 256;
  const g = c.getContext('2d'), v = g.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, '#fff'); v.addColorStop(0.55, '#555'); v.addColorStop(1, '#000');
  g.fillStyle = v; g.fillRect(0, 0, 8, 256);
  return (beamMap = new THREE.CanvasTexture(c));
}

// 一盞真的會照亮東西的聚光燈，外加一條看得見的光柱
export function stageSpot(scene, { from, to, color, intensity, angle = 0.3, shadow = false, beam = 0.07 }) {
  const light = new THREE.SpotLight(color, intensity, 0, angle, 0.55, 1.6);
  light.position.copy(from); light.target.position.copy(to);
  if (shadow) { light.castShadow = true; light.shadow.mapSize.set(2048, 2048); light.shadow.radius = 5; light.shadow.bias = -0.0004; }
  scene.add(light, light.target);
  if (!beam) return light; // beam 設 0：只打光，不畫光柱
  const dir = from.clone().sub(to), len = dir.length();
  const mat = glow(color, beam); mat.map = beamGradient(); mat.side = THREE.DoubleSide;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(Math.tan(angle) * len, len, 48, 1, true), mat);
  cone.position.copy(from).add(to).multiplyScalar(0.5);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  cone.renderOrder = 3;
  scene.add(cone);
  return light;
}

// 厚壓克力的邊緣：越靠輪廓越亮，看起來才有厚度
export const acrylicEdge = (color, strength) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { tint: { value: new THREE.Color(color) }, strength: { value: strength } },
  vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 p = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
  fragmentShader: 'uniform vec3 tint; uniform float strength; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2); gl_FragColor = vec4(tint * f * strength, f * strength); }',
});
