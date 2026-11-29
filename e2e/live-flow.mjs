// 後台＋大螢幕一起跑：排定出球、動畫期間不洩漏號碼、重新整理還原、撤回、清空。
// 用法：先用 ADMIN_PASSWORD=local-test-pass 啟動伺服器，再 node e2e/live-flow.mjs
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright'; // npm i -D playwright

const base = process.argv[2] || 'http://127.0.0.1:8140', out = 'e2e/out';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const watch = (page, name) => { page.on('pageerror', e => errors.push(`${name}: ${e.message}`)); page.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${name}: ${m.text()}`)); };
const lit = page => page.$$eval('#grid span.on', els => els.map(e => Number(e.textContent)));

const admin = await browser.newPage({ viewport: { width: 1366, height: 900 } }); watch(admin, 'admin');
await admin.goto(`${base}/admin`);
assert.match(admin.url(), /\/login$/, '未登入要被導去登入頁');
await admin.fill('#password', process.env.E2E_PASSWORD || 'local-test-pass');
await admin.click('#pw button');
await admin.waitForURL(/\/admin$/);
await admin.waitForSelector('#count:not(:empty)');
if (await admin.textContent('#count') !== '已開 0 / 99') { await admin.click('#reset'); await admin.click('#resetYes'); }

// 沒接大螢幕時要再確認
await admin.click('.seg label:has(input[value=scripted])');
// 排定清單一顆球一格：個位數按方向鍵換格，兩位數打完自動跳格
await admin.click('#queue input');
await admin.keyboard.type('8'); await admin.keyboard.press('ArrowRight');
await admin.keyboard.type('21');
await admin.keyboard.type('8');
assert.equal(await admin.$$eval('#queue input', els => els.map(e => e.value).join(',')), '8,21,8,');
assert.equal(await admin.$$eval('#queue input.bad', els => els.length), 1, '重複的號碼要標紅');
await admin.click('#config button.primary');
await admin.waitForSelector('#configMsg.error:not([hidden])');
console.log('清單錯誤訊息：', await admin.textContent('#configMsg'));
await admin.click('#queue label:nth-child(4) input'); // 點最後的空格
await admin.keyboard.press('Backspace');  // 空格按倒退：回到第三格（內容被選取）
await admin.keyboard.press('Backspace');  // 清掉重複的 8
assert.equal(await admin.$$eval('#queue input', els => els.map(e => e.value).join(',')), '8,21,');
await admin.fill('#title', '<b>尾牙</b>賓果');
await admin.click('#config button.primary');
await admin.waitForSelector('#next:not([hidden])');
assert.match(await admin.textContent('#next'), /下一顆 8/);
await admin.click('#draw');
await admin.waitForSelector('#notice:not([hidden])');
assert.equal(await admin.textContent('#noticeText'), '大螢幕沒接上');
await admin.screenshot({ path: `${out}/admin_no_screen.png` });

const screen = await browser.newPage({ viewport: { width: 1920, height: 1080 } }); watch(screen, 'screen');
await screen.goto(`${base}/screen`);
await screen.click('#start');
await screen.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
assert.equal(await screen.textContent('#title'), '<b>尾牙</b>賓果', '標題要當純文字顯示');
assert.equal(await screen.$('#title b'), null);
await admin.waitForSelector('#screens.on');
assert.equal(await screen.evaluate(() => window.__drumCount), 99, '球箱裡要有全部 99 顆');

// 連按兩下只出一顆
await admin.dblclick('#draw');
await screen.waitForFunction(() => window.__phase === 'spin');
assert.deepEqual(await lit(screen), [], '翻滾時號碼牆不能先亮');
assert.equal(await screen.textContent('#count'), '已開 0 顆');
await screen.waitForFunction(() => window.__phase === 'reveal', null, { timeout: 15000 });
assert.deepEqual(await lit(screen), []);
await screen.waitForTimeout(2600);
await screen.screenshot({ path: `${out}/live_reveal.png` });
// 截圖會讓畫面停頓；大螢幕照絕對時間走，停頓太久會直接跳過號碼牆回到待機，所以兩者都算
await screen.waitForFunction(() => ['board', 'idle'].includes(window.__phase), null, { timeout: 15000 });
assert.deepEqual(await lit(screen), [8]);
await screen.waitForTimeout(700);
await screen.screenshot({ path: `${out}/live_board.png` });
await screen.waitForFunction(() => window.__phase === 'idle', null, { timeout: 15000 });
assert.equal(await admin.textContent('#latest'), '8');
assert.equal(await screen.evaluate(() => window.__drumCount), 98, '開出的球不能留在球箱');
assert.equal(await admin.textContent('#count'), '已開 1 / 99', '連按兩下只能出一顆');
assert.equal(await admin.$eval('#fields', e => e.disabled), true, '開球後設定要鎖定');

// 大螢幕重新整理後號碼還在，而且不重播動畫
await screen.reload();
await screen.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
assert.deepEqual(await lit(screen), [8]);
assert.equal(await screen.evaluate(() => window.__phase ?? 'idle'), 'idle');

// 第二顆、排定出完、改隨機、撤回、清空
await admin.waitForFunction(() => !document.getElementById('draw').disabled, null, { timeout: 15000 });
await admin.click('#draw');
await screen.waitForFunction(() => window.__phase === 'board', null, { timeout: 20000 });
assert.deepEqual(await lit(screen), [8, 21]);
await admin.waitForSelector('#notice:not([hidden])');
assert.equal(await admin.textContent('#noticeText'), '排定號碼已出完');
assert.equal(await admin.isDisabled('#draw'), true);
await admin.screenshot({ path: `${out}/admin_queue_done.png` });
await admin.waitForFunction(() => !document.getElementById('undo').disabled, null, { timeout: 15000 });
await admin.click('#undo');
await screen.waitForFunction(() => document.querySelectorAll('#grid span.on').length === 1);
await screen.waitForFunction(() => window.__drumCount === 98, null, { timeout: 5000 }); // 撤回的球回到球箱
assert.match(await admin.textContent('#next'), /下一顆 21/);
await admin.click('#reset'); await admin.click('#resetYes');
await screen.waitForFunction(() => document.querySelectorAll('#grid span.on').length === 0);
await screen.waitForFunction(() => window.__drumCount === 99, null, { timeout: 5000 });
assert.equal(await admin.$eval('#fields', e => e.disabled), false);
assert.equal(await admin.inputValue('#title'), '<b>尾牙</b>賓果', '清空後標題保留');
await admin.screenshot({ path: `${out}/admin_ready.png` });

await browser.close();
assert.deepEqual(errors, [], '瀏覽器不能有錯誤');
console.log('流程全部通過');
