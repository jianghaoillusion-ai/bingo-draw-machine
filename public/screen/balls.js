// 球面貼圖：號碼直接印在球的表面，所以不管螢幕怎麼變，字都跟著球走。
import * as THREE from '../vendor/three.module.min.js';

export const COLORS = ['#f2c200', '#1e6fd9', '#d92b2b', '#1f9d55', '#8a3fd1', '#f27a1a', '#12a5a5', '#d9338c', '#5a6478', '#b8862b'];
export const colorOf = n => COLORS[Math.floor(n / 10) % 10];
const HALF_ANGLE = 0.66;

export function ballTexture(n, width, anisotropy) {
  const W = width, H = width / 2;
  const S = Math.min(1024, W / 2), k0 = S / 512; // 平面的號碼圓標，解析度跟著貼圖大小走
  const d = document.createElement('canvas'); d.width = d.height = S;
  const g = d.getContext('2d');
  g.fillStyle = '#fdfdfb'; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 4 * k0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#15171c'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `900 ${(n > 9 ? 270 : 310) * k0}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  g.fillText(String(n), S / 2, S / 2 - 6 * k0, S * 0.74);
  g.fillRect(S / 2 - 95 * k0, S * 0.77, 190 * k0, 20 * k0); // 底線，分辨 6 / 9
  const decal = g.getImageData(0, 0, S, S).data;

  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = colorOf(n); x.fillRect(0, 0, W, H);
  // 把圓標照球面弧度包上去（中心在貼圖 u=0.25、赤道），球上看起來才是正圓。
  // 只處理圓標涵蓋的那一塊，並用雙線性取樣，邊緣才不會有鋸齒。
  const span = HALF_ANGLE + 0.02;
  const x0 = Math.floor((0.25 - span / (2 * Math.PI)) * W), x1 = Math.ceil((0.25 + span / (2 * Math.PI)) * W);
  const y0 = Math.floor((0.5 - span / Math.PI) * H), y1 = Math.ceil((0.5 + span / Math.PI) * H);
  const img = x.getImageData(x0, y0, x1 - x0, y1 - y0), px = img.data, bw = x1 - x0;
  for (let py = y0; py < y1; py++) {
    const lat = (0.5 - (py + 0.5) / H) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat);
    for (let pxx = x0; pxx < x1; pxx++) {
      const lon = ((pxx + 0.5) / W - 0.25) * Math.PI * 2;
      const dx = cl * Math.sin(lon), a = Math.acos(Math.min(1, cl * Math.cos(lon)));
      if (a >= HALF_ANGLE) continue;
      const k = a / HALF_ANGLE / (Math.sin(a) || 1);
      const fx = Math.min(S - 1.001, Math.max(0, (dx * k + 1) / 2 * (S - 1))), fy = Math.min(S - 1.001, Math.max(0, (1 - sl * k) / 2 * (S - 1)));
      const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy, i00 = (iy * S + ix) * 4, i10 = i00 + 4, i01 = i00 + S * 4, i11 = i01 + 4;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const alpha = (decal[i00 + 3] * w00 + decal[i10 + 3] * w10 + decal[i01 + 3] * w01 + decal[i11 + 3] * w11) / 255;
      if (alpha <= 0) continue;
      const di = ((py - y0) * bw + (pxx - x0)) * 4;
      for (let ch = 0; ch < 3; ch++) {
        // 圓標本身是預乘過透明度的顏色，先還原再跟球的底色混合
        const col = (decal[i00 + ch] * w00 + decal[i10 + ch] * w10 + decal[i01 + ch] * w01 + decal[i11 + ch] * w11) / alpha;
        px[di + ch] = px[di + ch] * (1 - alpha) + Math.min(255, col) * alpha;
      }
    }
  }
  x.putImageData(img, x0, y0);
  x.drawImage(c, x0, y0, x1 - x0, y1 - y0, x0 + W / 2, y0, x1 - x0, y1 - y0); // 背面再印一個
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

export const ballMaterial = map => new THREE.MeshPhysicalMaterial({ map, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.1 });
