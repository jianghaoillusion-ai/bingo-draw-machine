// 大螢幕三個畫面 × 六種螢幕尺寸截圖，人工逐張看有沒有跑版。
// 用法：先啟動伺服器，再 node e2e/shots.mjs [網址] [輸出資料夾]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright'; // npm i -D playwright

const base = process.argv[2] || 'http://127.0.0.1:8140', out = process.argv[3] || 'e2e/out';
mkdirSync(out, { recursive: true });
const sizes = [['fullhd', 1920, 1080], ['laptop', 1366, 768], ['4k', 3840, 2160], ['4x3', 1024, 768], ['ultrawide', 2560, 1080], ['portrait', 1080, 1920]];
const views = [['drum', 'static=drum'], ['reveal', 'static=reveal&n=88'], ['board', 'static=board&n=6']];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
let errors = 0;
for (const [name, width, height] of sizes) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', e => { errors++; console.log('PAGEERROR', name, e.message); });
  page.on('console', m => { if (m.type() === 'error') { errors++; console.log('CONSOLE', name, m.text()); } });
  for (const [v, qs] of views) {
    await page.goto(`${base}/screen?${qs}`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/${name}_${v}.png` });
  }
  await page.close();
}
await browser.close();
console.log(errors ? `有 ${errors} 個錯誤` : '截圖完成，無瀏覽器錯誤');
process.exit(errors ? 1 : 0);
