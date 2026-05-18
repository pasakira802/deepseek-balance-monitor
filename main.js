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
    store.keys.splice(index, 1);
    // Clear all history when keys change (histories re-accumulate quickly)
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
