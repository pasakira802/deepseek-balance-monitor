const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deepseekAPI', {
  getInitialData: () => ipcRenderer.invoke('get-initial-data'),
  refreshNow: () => ipcRenderer.invoke('refresh-now'),
  addKey: (key) => ipcRenderer.invoke('add-key', key),
  deleteKey: (index) => ipcRenderer.invoke('delete-key', index),
  switchKey: (index) => ipcRenderer.invoke('switch-key', index),
  updateSettings: (settings) => ipcRenderer.invoke('update-settings', settings),
  getHistory: () => ipcRenderer.invoke('get-history'),
  toggleFloating: () => ipcRenderer.invoke('toggle-floating'),
  getFloatingState: () => ipcRenderer.invoke('get-floating-state'),
  onBalanceUpdated: (callback) => {
    ipcRenderer.on('balance-updated', (_, data) => callback(data));
  },
  onAlert: (callback) => {
    ipcRenderer.on('alert', (_, message) => callback(message));
  },
});
