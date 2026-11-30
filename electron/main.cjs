'use strict';

const { app, BrowserWindow, ipcMain, powerSaveBlocker, screen, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { createSnapshot } = require('./system.cjs');
const { getAgentsSnapshot } = require('./agents.cjs');
const { getLayoutSnapshot } = require('./layout.cjs');
const { createServersSnapshot } = require('./servers.cjs');
const {
  getTasksSnapshot,
  upsertTask,
  finishTask,
  deleteTask,
  clearTasks,
} = require('./tasks.cjs');
const { startStaticServer } = require('./server.cjs');

const isDev = process.env.STELLAVIEW_DEV === '1';
const isMac = process.platform === 'darwin';

// A dashboard does not need GPU acceleration. On Linux, software rendering and
// a relaxed GPU sandbox keep the window reliable on virtual displays too.
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

let mainWindow = null;
let localServer = null;
let awakeBlockerId = null;
let inhibitProcess = null;

function getDisplayInfo() {
  try {
    const display = screen.getPrimaryDisplay();
    return {
      width: display.bounds.width,
      height: display.bounds.height,
      scaleFactor: display.scaleFactor || 1,
    };
  } catch {
    return { width: 0, height: 0, scaleFactor: 1 };
  }
}

async function createWindow() {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea || {
    x: 0,
    y: 0,
    width: display.workAreaSize.width,
    height: display.workAreaSize.height,
  };
  const width = Math.min(1560, Math.max(1080, area.width - 80));
  const height = Math.min(960, Math.max(700, area.height - 80));
  const iconFile = isMac ? 'icon.icns' : process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = path.join(app.getAppPath(), 'build', iconFile);

  const windowOptions = {
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: 1080,
    minHeight: 700,
    show: false,
    backgroundColor: '#080b1f',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };

  mainWindow = new BrowserWindow({
    ...windowOptions,
    ...(isMac
      ? {
          frame: true,
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 16, y: 16 },
        }
      : process.platform === 'linux'
        ? { frame: true }
        : { frame: false }),
  });

  mainWindow.on('ready-to-show', () => {
    if (mainWindow) mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    await mainWindow.loadURL('http://127.0.0.1:3000');
  } else {
    const outputDirectory = path.join(app.getAppPath(), 'out');
    localServer = await startStaticServer(outputDirectory);
    await mainWindow.loadURL(localServer.url);
  }
}

function isAwake() {
  return awakeBlockerId !== null || inhibitProcess !== null;
}

function setAwake(enabled) {
  if (enabled) {
    if (process.platform === 'linux') {
      // Electron's "prevent-sleep" type is not accepted on Linux in current
      // versions. systemd-inhibit holds a real suspend lock, while the display
      // blocker keeps the screen from blanking.
      if (!inhibitProcess) {
        try {
          inhibitProcess = spawn(
            'systemd-inhibit',
            [
              '--what=sleep',
              '--mode=block',
              '--who=Stellaview',
              '--why=Stellaview keep-awake task',
              'sleep',
              'infinity',
            ],
            { stdio: 'ignore' }
          );
          const clear = () => {
            inhibitProcess = null;
          };
          inhibitProcess.once('exit', clear);
          inhibitProcess.once('error', clear);
        } catch {
          inhibitProcess = null;
        }
      }
      if (awakeBlockerId === null) {
        try {
          awakeBlockerId = powerSaveBlocker.start('prevent-display-sleep');
        } catch {
          awakeBlockerId = null;
        }
      }
    } else if (awakeBlockerId === null) {
      awakeBlockerId = powerSaveBlocker.start('prevent-sleep');
    }
  } else {
    if (awakeBlockerId !== null) {
      powerSaveBlocker.stop(awakeBlockerId);
      awakeBlockerId = null;
    }
    if (inhibitProcess) {
      inhibitProcess.kill();
      inhibitProcess = null;
    }
  }
  return isAwake();
}

function registerIpcHandlers() {
  ipcMain.handle('system:snapshot', () => createSnapshot(getDisplayInfo()));
  ipcMain.handle('agents:snapshot', () => getAgentsSnapshot());
  ipcMain.handle('layout:snapshot', () => getLayoutSnapshot());
  ipcMain.handle('servers:snapshot', () => createServersSnapshot());
  ipcMain.handle('tasks:snapshot', () => getTasksSnapshot());
  ipcMain.handle('tasks:upsert', (_event, input) => upsertTask(input));
  ipcMain.handle('tasks:finish', (_event, id, status, options) => finishTask(id, status, options));
  ipcMain.handle('tasks:delete', (_event, id) => deleteTask(id));
  ipcMain.handle('tasks:clear', (_event, status) => clearTasks(status));
  ipcMain.handle('power:get', isAwake);
  ipcMain.handle('power:set', (_event, enabled) => setAwake(Boolean(enabled)));

  ipcMain.on('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });

  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unrestore();
    else mainWindow.maximize();
  });

  ipcMain.on('window:close', () => {
    if (mainWindow) mainWindow.close();
  });
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  await createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow();
  });
});

app.on('before-quit', () => {
  setAwake(false);
});

app.on('window-all-closed', () => {
  setAwake(false);
  if (localServer && localServer.server) localServer.server.close();
  if (process.platform !== 'darwin') app.quit();
});
