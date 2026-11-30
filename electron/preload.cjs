'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  getSnapshot: () => ipcRenderer.invoke('system:snapshot'),
  getAgents: () => ipcRenderer.invoke('agents:snapshot'),
  getLayout: () => ipcRenderer.invoke('layout:snapshot'),
  getServers: () => ipcRenderer.invoke('servers:snapshot'),
  getTasks: () => ipcRenderer.invoke('tasks:snapshot'),
  trackTask: (input) => ipcRenderer.invoke('tasks:upsert', input),
  finishTask: (id, status, options) => ipcRenderer.invoke('tasks:finish', id, status, options),
  deleteTask: (id) => ipcRenderer.invoke('tasks:delete', id),
  clearTasks: (status) => ipcRenderer.invoke('tasks:clear', status),
  getAwakeState: () => ipcRenderer.invoke('power:get'),
  setAwake: (enabled) => ipcRenderer.invoke('power:set', Boolean(enabled)),
  windowControls: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },
});
