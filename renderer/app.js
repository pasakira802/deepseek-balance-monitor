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
        borderColor: '#64b5f6',
        backgroundColor: 'rgba(100, 181, 246, 0.12)',
        fill: true,
        tension: 0.4,
        pointRadius: 0,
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
          backgroundColor: 'rgba(14, 21, 40, 0.85)',
          titleColor: 'rgba(255, 255, 255, 0.9)',
          bodyColor: 'rgba(255, 255, 255, 0.9)',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => `${formatCurrency(ctx.parsed.y, currentData.currency || 'CNY')}`,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: 'rgba(255, 255, 255, 0.35)', maxTicksLimit: 8, font: { size: 11 } },
          grid: { color: 'rgba(255, 255, 255, 0.04)', drawBorder: false },
        },
        y: {
          ticks: { color: 'rgba(255, 255, 255, 0.35)', font: { size: 11 } },
          grid: { color: 'rgba(255, 255, 255, 0.04)', drawBorder: false },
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

  // Update floating bar balance
  updateFloatingBarBalance();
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

// ── Floating mode ──
function updateFloatingUI(floating) {
  const btn = document.getElementById('floating-toggle-btn');
  const hint = document.getElementById('floating-hint');
  if (floating) {
    btn.textContent = '关闭悬浮';
    btn.className = 'danger';
    hint.textContent = '拖拽顶栏移动，或点击 ✕ 退出';
    document.body.classList.add('floating-mode');
  } else {
    btn.textContent = '开启悬浮';
    btn.className = 'secondary';
    hint.textContent = '窗口置顶缩小，常驻桌面';
    document.body.classList.remove('floating-mode');
  }
  updateFloatingBarBalance();
}

function updateFloatingBarBalance() {
  const barBalance = document.getElementById('floating-bar-balance');
  const totalEl = document.getElementById('total-balance');
  if (barBalance && totalEl) {
    const text = totalEl.textContent;
    barBalance.textContent = text !== '--' ? text : '--';
  }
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

    // Restore floating state
    const state = await window.deepseekAPI.getFloatingState();
    updateFloatingUI(state.floating);
  } catch (err) {
    console.error('init error:', err);
    setError('初始化失败');
  }

  // Listen for updates
  window.deepseekAPI.onBalanceUpdated((data) => {
    updateDashboard(data);
    window.deepseekAPI.getHistory()
      .then(history => {
        currentData.history = history;
        updateChart(history);
      })
      .catch(err => console.error('getHistory error:', err));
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
    try {
      const index = parseInt(e.target.value);
      if (isNaN(index)) return;
      setLoading(true);
      const result = await window.deepseekAPI.switchKey(index);
      if (result.ok && result.history) {
        updateChart(result.history);
      }
      await window.deepseekAPI.refreshNow();
    } catch (err) {
      console.error('switch key error:', err);
      setError('切换 Key 失败');
    } finally {
      setLoading(false);
    }
  });

  // Add key
  document.getElementById('key-add-btn').addEventListener('click', async () => {
    const input = document.getElementById('key-input');
    const key = input.value.trim();
    if (!key) return;
    input.value = '';
    try {
      setLoading(true);
      const result = await window.deepseekAPI.addKey(key);
      if (result.ok) {
        populateKeySelect(result.keys, result.keys.length - 1);
        await window.deepseekAPI.refreshNow();
      } else {
        setError(result.error);
      }
    } catch (err) {
      console.error('add key error:', err);
      setError('添加 Key 失败');
    } finally {
      setLoading(false);
    }
  });

  // Delete key
  document.getElementById('key-delete-btn').addEventListener('click', async () => {
    try {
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
    } catch (err) {
      console.error('delete key error:', err);
      setError('删除 Key 失败');
    } finally {
      setLoading(false);
    }
  });

  // Save settings
  document.getElementById('settings-save-btn').addEventListener('click', async () => {
    try {
      const interval = parseInt(document.getElementById('polling-interval').value) || 300;
      const threshold = parseFloat(document.getElementById('alert-threshold').value) || 10;
      await window.deepseekAPI.updateSettings({
        pollingInterval: interval,
        alertThreshold: threshold,
      });
    } catch (err) {
      console.error('save settings error:', err);
    }
  });

  // Refresh now
  document.getElementById('refresh-now-btn').addEventListener('click', async () => {
    try {
      setLoading(true);
      await window.deepseekAPI.refreshNow();
    } catch (err) {
      console.error('refresh error:', err);
      setError('刷新失败');
    } finally {
      setLoading(false);
    }
  });

  // Enter key to add
  document.getElementById('key-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('key-add-btn').click();
  });

  // Floating mode toggle
  document.getElementById('floating-toggle-btn').addEventListener('click', async () => {
    try {
      const result = await window.deepseekAPI.toggleFloating();
      updateFloatingUI(result.floating);
    } catch (err) {
      console.error('toggle floating error:', err);
    }
  });

  // Floating bar close button
  document.getElementById('floating-bar-close').addEventListener('click', async () => {
    try {
      const result = await window.deepseekAPI.toggleFloating();
      updateFloatingUI(result.floating);
    } catch (err) {
      console.error('exit floating error:', err);
    }
  });
});
