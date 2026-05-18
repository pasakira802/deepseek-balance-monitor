# DeepSeek 余额监控桌面小程序 — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个 Electron 桌面应用，实时监控 DeepSeek API 账户余额，支持多 Key、趋势图、自定义刷新和预警

**Architecture:** Electron 主进程负责定时轮询 DeepSeek API、数据持久化（本地 JSON 文件）和系统托盘；渲染进程用原生 HTML + Chart.js 展示仪表盘和趋势图；通过 contextBridge IPC 通信

**Tech Stack:** Electron 34+, Chart.js 4.x (CDN), 无其他 npm 依赖（使用内置 fetch + fs）

---

### Task 1: 初始化项目

**Files:**
- Create: `/home/puxinyi/deepseek-balance-monitor/package.json`
- Create: `/home/puxinyi/deepseek-balance-monitor/.gitignore`

- [ ] **Step 1: 创建 package.json**

```json
{
  "name": "deepseek-balance-monitor",
  "version": "1.0.0",
  "description": "DeepSeek API 余额实时监控桌面应用",
  "main": "main.js",
  "scripts": {
    "start": "electron ."
  },
  "keywords": ["deepseek", "balance", "monitor"],
  "license": "MIT"
}
```

- [ ] **Step 2: 创建 .gitignore**

```
node_modules/
dist/
.DS_Store
```

- [ ] **Step 3: 安装 Electron**

Run:
```bash
cd /home/puxinyi/deepseek-balance-monitor
npm install --save-dev electron
```

Expected: Electron 安装成功，`node_modules/` 和 `package-lock.json` 生成

- [ ] **Step 4: Commit**

```bash
cd /home/puxinyi/deepseek-balance-monitor
git add package.json package-lock.json .gitignore
git commit -m "chore: initialize Electron project"
```

---

### Task 2: 主进程 — main.js

**Files:**
- Create: `/home/puxinyi/deepseek-balance-monitor/main.js`

**IPC channels:**
| Channel | Direction | Payload | Purpose |
|---------|-----------|---------|---------|
| `get-initial-data` | renderer → main (invoke) | none | 返回完整初始状态 |
| `refresh-now` | renderer → main (invoke) | none | 强制刷新余额 |
| `add-key` | renderer → main (invoke) | `string` | 添加 API Key |
| `delete-key` | renderer → main (invoke) | `number` | 删除指定索引的 Key |
| `switch-key` | renderer → main (invoke) | `number` | 切换当前 Key |
| `update-settings` | renderer → main (invoke) | `object` | 更新轮询间隔/预警阈值 |
| `get-history` | renderer → main (invoke) | none | 获取当前 Key 的历史数据 |
| `balance-updated` | main → renderer (send) | `object` | 推送新的余额数据 |
| `alert` | main → renderer (send) | `string` | 推送预警消息 |

- [ ] **Step 1: 编写 main.js**

```javascript
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

// ── 数据存储 ──
const STORE_PATH = path.join(app.getPath('userData'), 'store.json');

const defaultStore = {
  keys: [],
  currentKeyIndex: 0,
  settings: {
    pollingInterval: 300,
    alertThreshold: 10,
  },
  history: {},
};

let store = null;
let mainWindow = null;
let tray = null;
let pollingTimer = null;
let lastAlerted = {};

function loadStore() {
  try {
    store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    store.currentKeyIndex = Math.min(store.currentKeyIndex, Math.max(0, store.keys.length - 1));
  } catch {
    store = JSON.parse(JSON.stringify(defaultStore));
  }
}

function saveStore() {
  const dir = path.dirname(STORE_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

// ── DeepSeek API ──
async function fetchBalance(apiKey) {
  const res = await fetch('https://api.deepseek.com/user/balance', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return await res.json();
}

async function pollBalance() {
  if (!store.keys.length || !mainWindow) return;

  for (let i = 0; i < store.keys.length; i++) {
    try {
      const data = await fetchBalance(store.keys[i]);
      const cnyInfo = data.balance_infos.find(b => b.currency === 'CNY')
                  || data.balance_infos[0];
      if (!cnyInfo) continue;

      const keyHash = `key_${i}`;
      if (!store.history[keyHash]) store.history[keyHash] = [];

      store.history[keyHash].push({
        timestamp: Date.now(),
        total_balance: parseFloat(cnyInfo.total_balance),
        granted_balance: parseFloat(cnyInfo.granted_balance || 0),
        topped_up_balance: parseFloat(cnyInfo.topped_up_balance || 0),
        currency: cnyInfo.currency,
        is_available: data.is_available,
      });

      // Keep last 30 days of data (48 data points at 5min × 24h × 30d = 8640, but we trim to 10000)
      if (store.history[keyHash].length > 10000) {
        store.history[keyHash] = store.history[keyHash].slice(-5000);
      }

      saveStore();

      // Alert check
      const total = parseFloat(cnyInfo.total_balance);
      if (total < store.settings.alertThreshold && !lastAlerted[keyHash]) {
        lastAlerted[keyHash] = true;
        const notif = new Notification({
          title: 'DeepSeek 余额预警',
          body: `Key #${i + 1} 余额 ${total}${cnyInfo.currency}，低于阈值 ${store.settings.alertThreshold}${cnyInfo.currency}`,
        });
        notif.show();
        if (mainWindow) mainWindow.webContents.send('alert', `Key #${i + 1} 余额不足: ${total}${cnyInfo.currency}`);
      } else if (total >= store.settings.alertThreshold) {
        lastAlerted[keyHash] = false;
      }

      // Send update to renderer if this is the current key
      if (i === store.currentKeyIndex) {
        mainWindow.webContents.send('balance-updated', {
          balance: cnyInfo,
          is_available: data.is_available,
          total_balance: parseFloat(cnyInfo.total_balance),
        });
      }
    } catch (err) {
      console.error(`Poll key #${i + 1} error:`, err.message);
    }
  }
}

function startPolling() {
  stopPolling();
  const ms = store.settings.pollingInterval * 1000;
  pollBalance(); // immediate first poll
  pollingTimer = setInterval(pollBalance, ms);
}

function stopPolling() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

// ── Window ──
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 680,
    minWidth: 700,
    minHeight: 500,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'DeepSeek 余额监控',
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ── Tray ──
function createTray() {
  const iconSize = 16;
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);

  const updateTrayMenu = () => {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: store.keys.length ? `Keys: ${store.keys.length}个` : '未配置 API Key',
        enabled: false,
      },
      { type: 'separator' },
      { label: '显示窗口', click: () => { if (mainWindow) mainWindow.show(); } },
      { type: 'separator' },
      { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(contextMenu);
    tray.setToolTip('DeepSeek 余额监控');
  };

  updateTrayMenu();
  tray.on('click', () => { if (mainWindow) mainWindow.show(); });
}

// ── IPC Handlers ──
function setupIPC() {
  ipcMain.handle('get-initial-data', () => {
    const currentKey = store.keys[store.currentKeyIndex] || null;
    const keyHash = `key_${store.currentKeyIndex}`;
    const history = store.history[keyHash] || [];
    return {
      keys: store.keys,
      currentKeyIndex: store.currentKeyIndex,
      currentKey,
      settings: { ...store.settings },
      history,
    };
  });

  ipcMain.handle('refresh-now', async () => {
    await pollBalance();
    return { ok: true };
  });

  ipcMain.handle('add-key', async (_, apiKey) => {
    const trimmed = apiKey.trim();
    if (!trimmed || store.keys.includes(trimmed)) return { ok: false, error: 'Key 已存在或无效' };
    store.keys.push(trimmed);
    saveStore();
    if (store.keys.length === 1) {
      store.currentKeyIndex = 0;
      startPolling();
    }
    return { ok: true, keys: store.keys };
  });

  ipcMain.handle('delete-key', async (_, index) => {
    if (index < 0 || index >= store.keys.length) return { ok: false, error: '索引无效' };
    // Remove key and its history
    store.keys.splice(index, 1);
    // Clear all history (simplest approach — histories accumulate fresh data quickly)
    store.history = {};
    lastAlerted = {};

    if (store.currentKeyIndex >= store.keys.length) {
      store.currentKeyIndex = Math.max(0, store.keys.length - 1);
    }
    saveStore();
    if (!store.keys.length) stopPolling();

    return { ok: true, keys: store.keys, currentKeyIndex: store.currentKeyIndex };
  });

  ipcMain.handle('switch-key', async (_, index) => {
    if (index < 0 || index >= store.keys.length) return { ok: false };
    store.currentKeyIndex = index;
    saveStore();
    const keyHash = `key_${index}`;
    return { ok: true, history: store.history[keyHash] || [] };
  });

  ipcMain.handle('update-settings', async (_, settings) => {
    if (settings.pollingInterval !== undefined) {
      store.settings.pollingInterval = Math.max(10, settings.pollingInterval);
    }
    if (settings.alertThreshold !== undefined) {
      store.settings.alertThreshold = Math.max(0, settings.alertThreshold);
    }
    saveStore();
    if (store.keys.length) startPolling();
    return { ok: true, settings: { ...store.settings } };
  });

  ipcMain.handle('get-history', () => {
    const keyHash = `key_${store.currentKeyIndex}`;
    return store.history[keyHash] || [];
  });
}

// ── App Lifecycle ──
app.isQuitting = false;

app.whenReady().then(() => {
  loadStore();
  createWindow();
  createTray();
  setupIPC();
  if (store.keys.length) startPolling();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow) mainWindow.show();
});

app.on('before-quit', () => {
  app.isQuitting = true;
});
```

- [ ] **Step 2: Commit**

```bash
cd /home/puxinyi/deepseek-balance-monitor
git add main.js
git commit -m "feat: add Electron main process with tray, polling, and IPC"
```

---

### Task 3: 预加载脚本 — preload.js

**Files:**
- Create: `/home/puxinyi/deepseek-balance-monitor/preload.js`

- [ ] **Step 1: 编写 preload.js**

```javascript
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deepseekAPI', {
  getInitialData: () => ipcRenderer.invoke('get-initial-data'),
  refreshNow: () => ipcRenderer.invoke('refresh-now'),
  addKey: (key) => ipcRenderer.invoke('add-key', key),
  deleteKey: (index) => ipcRenderer.invoke('delete-key', index),
  switchKey: (index) => ipcRenderer.invoke('switch-key', index),
  updateSettings: (settings) => ipcRenderer.invoke('update-settings', settings),
  getHistory: () => ipcRenderer.invoke('get-history'),
  onBalanceUpdated: (callback) => {
    ipcRenderer.on('balance-updated', (_, data) => callback(data));
  },
  onAlert: (callback) => {
    ipcRenderer.on('alert', (_, message) => callback(message));
  },
});
```

- [ ] **Step 2: Commit**

```bash
cd /home/puxinyi/deepseek-balance-monitor
git add preload.js
git commit -m "feat: add preload script with contextBridge API"
```

---

### Task 4: 渲染进程 — HTML + CSS + JS

**Files:**
- Create: `/home/puxinyi/deepseek-balance-monitor/renderer/index.html`
- Create: `/home/puxinyi/deepseek-balance-monitor/renderer/style.css`
- Create: `/home/puxinyi/deepseek-balance-monitor/renderer/app.js`

- [ ] **Step 1: 编写 index.html**

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DeepSeek 余额监控</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div id="app">
    <!-- Header -->
    <header>
      <h1>DeepSeek 余额监控</h1>
      <span id="status-badge" class="badge badge-idle">等待中</span>
    </header>

    <!-- Key selector -->
    <section id="key-section">
      <div class="key-selector">
        <label>API Key：</label>
        <select id="key-select">
          <option value="">-- 请添加 API Key --</option>
        </select>
      </div>
      <div class="key-actions">
        <input type="password" id="key-input" placeholder="sk-..." />
        <button id="key-add-btn">添加</button>
        <button id="key-delete-btn" class="danger">删除当前</button>
      </div>
    </section>

    <!-- Dashboard cards -->
    <section id="dashboard">
      <div class="card">
        <div class="card-label">总余额</div>
        <div class="card-value" id="total-balance">--</div>
      </div>
      <div class="card">
        <div class="card-label">充值余额</div>
        <div class="card-value" id="topped-up-balance">--</div>
      </div>
      <div class="card">
        <div class="card-label">赠送余额</div>
        <div class="card-value" id="granted-balance">--</div>
      </div>
      <div class="card">
        <div class="card-label">账户状态</div>
        <div class="card-value" id="account-status">--</div>
      </div>
    </section>

    <!-- Chart -->
    <section id="chart-section">
      <div class="section-header">
        <h2>余额趋势</h2>
        <span id="history-range">最近 24 小时</span>
      </div>
      <div class="chart-wrapper">
        <canvas id="balance-chart"></canvas>
      </div>
    </section>

    <!-- Settings -->
    <section id="settings-section">
      <h2>设置</h2>
      <div class="settings-row">
        <label>刷新间隔（秒）：</label>
        <input type="number" id="polling-interval" min="10" value="300" />
        <button id="settings-save-btn">保存</button>
      </div>
      <div class="settings-row">
        <label>余额预警阈值（元）：</label>
        <input type="number" id="alert-threshold" min="0" value="10" />
        <button id="refresh-now-btn" class="secondary">立即刷新</button>
      </div>
    </section>
  </div>

  <script src="app.js"></script>
</body>
</html>
```

- [ ] **Step 2: 编写 style.css**

```css
* { margin: 0; padding: 0; box-sizing: border-box; }

:root {
  --bg: #0f1923;
  --surface: #1a2736;
  --surface2: #243044;
  --text: #e8edf2;
  --text-secondary: #8899aa;
  --accent: #4fc3f7;
  --danger: #ef5350;
  --success: #66bb6a;
  --warning: #ffa726;
  --border: #2a3a4e;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  min-height: 100vh;
  padding: 20px;
}

#app { max-width: 860px; margin: 0 auto; }

/* Header */
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 24px;
}
header h1 { font-size: 22px; font-weight: 600; }

.badge {
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 12px;
  font-weight: 500;
}
.badge-idle { background: var(--surface2); color: var(--text-secondary); }
.badge-ok { background: #1b3a2a; color: var(--success); }
.badge-warning { background: #3a2a1b; color: var(--warning); }
.badge-error { background: #3a1b1b; color: var(--danger); }
.badge-loading { background: #1b2a3a; color: var(--accent); }

/* Key Section */
#key-section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px;
  margin-bottom: 20px;
}

.key-selector {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.key-selector select {
  flex: 1;
  padding: 8px 12px;
  background: var(--surface2);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  font-size: 14px;
}
.key-selector select:focus { outline: none; border-color: var(--accent); }

.key-actions {
  display: flex;
  gap: 8px;
}
.key-actions input {
  flex: 1;
  padding: 8px 12px;
  background: var(--surface2);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  font-size: 13px;
}

/* Dashboard */
#dashboard {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 20px;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 18px;
  text-align: center;
}
.card-label {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 8px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.card-value {
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.card-value.positive { color: var(--success); }
.card-value.warning { color: var(--warning); }
.card-value.danger { color: var(--danger); }

/* Chart */
#chart-section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px;
  margin-bottom: 20px;
}
.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.section-header h2 { font-size: 16px; font-weight: 600; }
#history-range { font-size: 12px; color: var(--text-secondary); }

.chart-wrapper {
  position: relative;
  height: 260px;
}

/* Settings */
#settings-section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px;
}
#settings-section h2 { font-size: 16px; font-weight: 600; margin-bottom: 14px; }

.settings-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.settings-row label { font-size: 14px; color: var(--text-secondary); min-width: 150px; }
.settings-row input {
  width: 100px;
  padding: 7px 10px;
  background: var(--surface2);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  font-size: 14px;
}
.settings-row input:focus { outline: none; border-color: var(--accent); }

/* Buttons */
button {
  padding: 7px 16px;
  border: none;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  background: var(--accent);
  color: #0f1923;
  transition: opacity 0.2s;
}
button:hover { opacity: 0.85; }
button.danger { background: var(--danger); color: #fff; }
button.secondary { background: var(--surface2); color: var(--text); border: 1px solid var(--border); }
```

- [ ] **Step 3: 编写 app.js**

```javascript
let chart = null;
let currentData = { history: [] };

// ── Format helpers ──
function formatCurrency(val, currency) {
  const symbol = currency === 'CNY' ? '¥' : '$';
  return `${symbol}${parseFloat(val).toFixed(2)}`;
}

function formatTime(ts) {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

// ── Chart ──
function initChart() {
  const ctx = document.getElementById('balance-chart').getContext('2d');
  chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: '总余额',
        data: [],
        borderColor: '#4fc3f7',
        backgroundColor: 'rgba(79, 195, 247, 0.08)',
        fill: true,
        tension: 0.3,
        pointRadius: 2,
        pointHoverRadius: 5,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1a2736',
          titleColor: '#e8edf2',
          bodyColor: '#e8edf2',
          borderColor: '#2a3a4e',
          borderWidth: 1,
          callbacks: {
            label: (ctx) => `${formatCurrency(ctx.parsed.y, currentData.currency || 'CNY')}`,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: '#8899aa', maxTicksLimit: 8, font: { size: 11 } },
          grid: { color: 'rgba(42, 58, 78, 0.5)' },
        },
        y: {
          ticks: { color: '#8899aa', font: { size: 11 } },
          grid: { color: 'rgba(42, 58, 78, 0.5)' },
        },
      },
    },
  });
}

function updateChart(history) {
  if (!chart) return;

  // Filter to last 24 hours
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const filtered = history.filter(h => h.timestamp >= cutoff);

  if (filtered.length < 2) {
    // Show all if not enough recent data
    const labels = history.map(h => formatTime(h.timestamp));
    const data = history.map(h => h.total_balance);
    chart.data.labels = labels;
    chart.data.datasets[0].data = data;
    document.getElementById('history-range').textContent =
      history.length ? '所有记录' : '暂无数据';
  } else {
    chart.data.labels = filtered.map(h => formatTime(h.timestamp));
    chart.data.datasets[0].data = filtered.map(h => h.total_balance);
    document.getElementById('history-range').textContent = '最近 24 小时';
  }

  chart.update();
}

// ── Dashboard update ──
function updateDashboard(data) {
  const total = document.getElementById('total-balance');
  const toppedUp = document.getElementById('topped-up-balance');
  const granted = document.getElementById('granted-balance');
  const status = document.getElementById('account-status');
  const badge = document.getElementById('status-badge');

  if (!data.balance) {
    total.textContent = '--';
    toppedUp.textContent = '--';
    granted.textContent = '--';
    status.textContent = '--';
    return;
  }

  const b = data.balance;
  const currency = b.currency || 'CNY';
  currentData.currency = currency;

  total.textContent = formatCurrency(b.total_balance, currency);
  toppedUp.textContent = formatCurrency(b.topped_up_balance || 0, currency);
  granted.textContent = formatCurrency(b.granted_balance || 0, currency);

  if (data.is_available) {
    status.textContent = '可用';
    status.className = 'card-value positive';
  } else {
    status.textContent = '不可用';
    status.className = 'card-value danger';
  }

  // Total balance color
  const totalVal = parseFloat(b.total_balance);
  if (totalVal <= 0) total.className = 'card-value danger';
  else if (totalVal < 10) total.className = 'card-value warning';
  else total.className = 'card-value positive';

  // Badge
  badge.className = 'badge badge-ok';
  badge.textContent = '正常';
}

function setLoading(loading) {
  const badge = document.getElementById('status-badge');
  if (loading) {
    badge.className = 'badge badge-loading';
    badge.textContent = '查询中';
  }
}

function setError(msg) {
  const badge = document.getElementById('status-badge');
  badge.className = 'badge badge-error';
  badge.textContent = msg || '错误';
}

// ── Key management ──
function populateKeySelect(keys, currentIndex) {
  const select = document.getElementById('key-select');
  select.innerHTML = '';
  if (!keys || !keys.length) {
    select.innerHTML = '<option value="">-- 请添加 API Key --</option>';
    return;
  }
  keys.forEach((key, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `Key #${i + 1} (${key.substring(0, 8)}...)`;
    if (i === currentIndex) opt.selected = true;
    select.appendChild(opt);
  });
}

// ── Initialization ──
async function init() {
  initChart();

  try {
    const data = await window.deepseekAPI.getInitialData();
    currentData = data;

    populateKeySelect(data.keys, data.currentKeyIndex);
    document.getElementById('polling-interval').value = data.settings.pollingInterval;
    document.getElementById('alert-threshold').value = data.settings.alertThreshold;

    if (data.history && data.history.length) {
      updateChart(data.history);
    }
  } catch (err) {
    console.error('init error:', err);
    setError('初始化失败');
  }

  // Listen for updates
  window.deepseekAPI.onBalanceUpdated((data) => {
    updateDashboard(data);
    // Refresh history
    window.deepseekAPI.getHistory().then(history => {
      currentData.history = history;
      updateChart(history);
    });
  });

  window.deepseekAPI.onAlert((message) => {
    setError(message);
    setTimeout(() => {
      document.getElementById('status-badge').className = 'badge badge-ok';
      document.getElementById('status-badge').textContent = '正常';
    }, 5000);
  });
}

// ── Event listeners ──
document.addEventListener('DOMContentLoaded', () => {
  init();

  // Key switch
  document.getElementById('key-select').addEventListener('change', async (e) => {
    const index = parseInt(e.target.value);
    if (isNaN(index)) return;
    setLoading(true);
    const result = await window.deepseekAPI.switchKey(index);
    if (result.ok && result.history) {
      updateChart(result.history);
    }
    // Trigger refresh
    await window.deepseekAPI.refreshNow();
    setLoading(false);
  });

  // Add key
  document.getElementById('key-add-btn').addEventListener('click', async () => {
    const input = document.getElementById('key-input');
    const key = input.value.trim();
    if (!key) return;
    input.value = '';
    setLoading(true);
    const result = await window.deepseekAPI.addKey(key);
    if (result.ok) {
      populateKeySelect(result.keys, result.keys.length - 1);
      await window.deepseekAPI.refreshNow();
    } else {
      setError(result.error);
    }
    setLoading(false);
  });

  // Delete key
  document.getElementById('key-delete-btn').addEventListener('click', async () => {
    const select = document.getElementById('key-select');
    const index = parseInt(select.value);
    if (isNaN(index)) return;
    setLoading(true);
    const result = await window.deepseekAPI.deleteKey(index);
    if (result.ok) {
      populateKeySelect(result.keys, result.currentKeyIndex);
      if (!result.keys.length) {
        document.getElementById('total-balance').textContent = '--';
        document.getElementById('topped-up-balance').textContent = '--';
        document.getElementById('granted-balance').textContent = '--';
        document.getElementById('account-status').textContent = '--';
      }
    }
    setLoading(false);
  });

  // Save settings
  document.getElementById('settings-save-btn').addEventListener('click', async () => {
    const interval = parseInt(document.getElementById('polling-interval').value) || 300;
    const threshold = parseFloat(document.getElementById('alert-threshold').value) || 10;
    await window.deepseekAPI.updateSettings({
      pollingInterval: interval,
      alertThreshold: threshold,
    });
  });

  // Refresh now
  document.getElementById('refresh-now-btn').addEventListener('click', async () => {
    setLoading(true);
    await window.deepseekAPI.refreshNow();
    setLoading(false);
  });

  // Enter key to add
  document.getElementById('key-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('key-add-btn').click();
  });
});
```

- [ ] **Step 4: Commit**

```bash
cd /home/puxinyi/deepseek-balance-monitor
git add renderer/
git commit -m "feat: add renderer UI with dashboard, chart, and settings"
```

---

### Task 5: 端到端测试

**Files:** 无文件修改

- [ ] **Step 1: 启动应用验证基本功能**

Run:
```bash
cd /home/puxinyi/deepseek-balance-monitor
npx electron .
```

Expected: Electron 窗口打开，显示深色主题仪表盘。顶部可添加 API Key。

- [ ] **Step 2: 验证 API Key 添加和余额查询**

1. 在输入框中输入真实的 DeepSeek API Key（格式 `sk-...`）
2. 点击「添加」
3. Expected: Key 被添加到下拉列表，自动发起余额查询，仪表盘卡片显示余额数据，状态 badge 变为「正常」

- [ ] **Step 3: 验证趋势图**

1. 添加 Key 后等待或多次点击「立即刷新」
2. Expected: Chart 折线图上出现数据点，随时间推移显示趋势

- [ ] **Step 4: 验证设置和预警**

1. 修改刷新间隔为 60 秒，点击「保存」
2. 修改预警阈值为一个较高值（如 1000）
3. Expected: 系统通知弹出预警，状态 badge 短暂变为「错误」后恢复

- [ ] **Step 5: 验证系统托盘**

1. 关闭窗口
2. Expected: 窗口隐藏，系统托盘区显示应用图标
3. 点击托盘图标
4. Expected: 窗口重新显示
5. 右键托盘 → 退出
6. Expected: 应用完全退出

- [ ] **Step 6: 验证多 Key 切换**

1. 添加第二个 API Key
2. 在下拉框中切换 Key
3. Expected: 余额数据和趋势图切换为对应 Key 的数据

- [ ] **Step 7: 验证删除 Key**

1. 删除某个 Key
2. Expected: Key 从列表移除，切换到下一个可用 Key

- [ ] **Step 8: Commit（如果测试中修复了问题，先 git add 再 commit）**

```bash
cd /home/puxinyi/deepseek-balance-monitor
git add -A
git commit -m "fix: resolve issues found during E2E testing"
```
