# 賓果開獎機

後台按一下，大螢幕的樂透機開出一顆球，並累積顯示已開過的號碼。只負責開獎，不發卡、不對獎。

- 大螢幕：`/screen`（不用登入，可同時開多個）
- 後台：`/admin`。登入方式三選一（見下方設定）：接自家登入中心（SSO，誰能登入由登入中心的白名單決定，後台不管名單）、直接 Google 帳號（可登入名單在後台最下方）、或本機測試用密碼

## 本機啟動

需要 Node.js 22.13 以上，不用安裝任何套件。

```bash
NODE_ENV=development OPEN_ADMIN=1 node src/server.js
```

Windows 用 PowerShell（在資料夾空白處按住 Shift 點右鍵 →「在這裡開啟 PowerShell」或「在終端機中開啟」）：

```powershell
$env:NODE_ENV="development"; $env:OPEN_ADMIN="1"; node src/server.js
```

Mac、Windows、Linux 都能跑。啟動時如果看到一行 SQLite 的 ExperimentalWarning，是 Node.js 內建資料庫的提示，不影響使用。

`OPEN_ADMIN=1` 是本機測試用的後台免登入，只有同時設 `NODE_ENV=development` 才能啟動，否則服務會拒絕啟動。

打開 `http://127.0.0.1:8140/screen` 與 `http://127.0.0.1:8140/admin`。

開過的號碼存在這台電腦的 `data/bingo-draw.db`，重開程式還在。

## 活動現場怎麼用

### 一台電腦（最簡單）

照上面「本機啟動」開起來。同一台電腦開兩個瀏覽器視窗：`/screen` 拖到投影的螢幕、按一下畫面進全螢幕；`/admin` 留在筆電上操作。

程式預設只讓這台電腦自己連（`127.0.0.1`），別台電腦連不進來。

### 兩台電腦（投影一台、控台一台，同一個網路）

在接投影的那台執行（密碼自己訂，至少 10 個字）：

```bash
NODE_ENV=development HOST=0.0.0.0 ADMIN_PASSWORD=換成你的密碼 node src/server.js
```

Windows（PowerShell）：

```powershell
$env:NODE_ENV="development"; $env:HOST="0.0.0.0"; $env:ADMIN_PASSWORD="換成你的密碼"; node src/server.js
```

1. 這台的瀏覽器開 `http://127.0.0.1:8140/screen`。
2. 查這台在區網的 IP（Mac：系統設定 → Wi-Fi 或網路 → 詳細資訊；Windows：`ipconfig`），例如 `192.168.0.20`。
3. 控台那台的瀏覽器開 `http://192.168.0.20:8140/admin`，輸入密碼登入。
4. 第一次執行時電腦可能跳出「允許接收連線」（Windows 是防火牆詢問 Node.js），要按允許；Windows 選「私人網路」就好。

注意：

- 兩台電腦要連同一個 Wi-Fi 或同一台路由器。
- 這種開法不要加 `OPEN_ADMIN=1`，否則同一個網路的人都能進後台。
- 只在活動現場的私人網路這樣用。要放上網際網路，照下面「部署到自己的主機」設 HTTPS 和正式登入。
- 正式模式（`NODE_ENV=production`）的登入只在 HTTPS 下有效，所以區網沒有 HTTPS 時，要用上面的 `development` 寫法。

## 測試

```bash
node --test                 # 規則、存檔、伺服器（不用安裝任何套件）
```

瀏覽器整個流程（後台＋大螢幕）要另外安裝 Playwright，並用密碼模式啟動伺服器（不要開 `OPEN_ADMIN`，測試會先檢查後台要登入）：

```bash
npm i -D playwright && npx playwright install chromium
NODE_ENV=development ADMIN_PASSWORD=local-test-pass node src/server.js   # 另開一個終端機視窗執行
node e2e/live-flow.mjs      # 後台＋大螢幕整個流程
node e2e/shots.mjs          # 六種螢幕尺寸截圖，輸出到 e2e/out/
```

## 環境變數

見 `.env.example`。正式環境缺 `SESSION_SECRET`，或登入中心、Google、密碼三種登入都沒設，服務會拒絕啟動。沒設 `SESSION_SECRET` 的非正式環境，每次開機會隨機產生一組（重開後要重新登入）。

## 部署到自己的主機

1. 準備一台裝好 Node.js 22.13 以上的主機，把 `src/`、`public/`、`package.json` 放上去。
2. 把 `.env.example` 複製成 `.env`（權限設成只有自己能讀），至少填 `SESSION_SECRET` 和一種登入方式。`DB_PATH` 所在的資料夾要讓執行服務的帳號可以寫入。
3. 用 systemd、pm2 或任何你習慣的方式常駐執行 `node --env-file=.env src/server.js`（程式不會自己讀 `.env`，一定要加 `--env-file`；用 systemd 的話也可以改用 `EnvironmentFile=`）。服務預設只綁 `127.0.0.1:8140`。
4. 前面放 Caddy 或 Nginx 做 HTTPS 反向代理，並把 `TRUST_PROXY` 設成 `1`。
5. 驗收：`/api/health` 回 200；登入後台實際開一顆、撤回、整場清空各試一次。

## 活動當天

1. 投影電腦開 `/screen`，點一下畫面（開聲音並進全螢幕）。
2. 操作電腦開 `/admin`，確認右上顯示「大螢幕已連線」。
3. 設定號碼範圍、開球方式（排定的話貼上號碼順序）、標題與 Logo，按儲存。
4. 先試開一兩顆，確認後按「整場清空」，正式開始。清空只清已開出的號碼，範圍、開球方式、排定清單、標題都會留著，排定的順序從第一顆重新開始。
5. 按錯用「撤回上一顆」。大螢幕當掉就重新整理，已開號碼會自動回來。

## 授權

MIT（見 `LICENSE`），隨你使用、修改、商用，保留著作權聲明即可。`public/vendor/` 裡的第三方程式與授權見 `public/vendor/THIRD_PARTY_NOTICES.md`。
