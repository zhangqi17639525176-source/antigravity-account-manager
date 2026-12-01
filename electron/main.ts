import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  safeStorage,
  shell,
} from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectInstalledClients } from './services/clientDetector';
import {
  DEFAULT_CREDENTIAL_TARGET,
  DEFAULT_CREDENTIAL_USER,
  OsKeyringAdapter,
  performSafeCredentialSwitch,
} from './services/keyringAdapter';
import { parseOfficialQuotaPayload } from './services/quotaParser';
import {
  getStatusLineHookStatus,
  installStatusLineHook,
  readLatestTelemetryFiles,
  resolveStatusLinePaths,
  uninstallStatusLineHook,
} from './services/statuslineHook';
import type {
  AccountProfile,
  AppSettings,
  DashboardBootstrapState,
  SwitchAccountResult,
} from './services/types';
import {
  createMachineFallbackCipher,
  type EncryptedExportBundle,
  type SecretCipher,
  VaultService,
} from './services/vaultService';

let mainWindow: BrowserWindow | null = null;
let vault: VaultService;
let keyring: OsKeyringAdapter;
let telemetryWatcher: fs.FSWatcher | null = null;
let watchDebounceTimer: NodeJS.Timeout | null = null;

function createElectronCipher(): SecretCipher {
  if (safeStorage.isEncryptionAvailable()) {
    const label =
      process.platform === 'win32'
        ? 'Windows DPAPI (Electron safeStorage)'
        : process.platform === 'darwin'
          ? 'macOS Keychain (Electron safeStorage)'
          : `OS Keyring (${safeStorage.getSelectedStorageBackend?.() ?? 'safeStorage'})`;
    return {
      backendName: label,
      encrypt(plaintext: string): string {
        return safeStorage.encryptString(plaintext).toString('base64');
      },
      decrypt(ciphertext: string): string {
        return safeStorage.decryptString(Buffer.from(ciphertext, 'base64'));
      },
    };
  }
  return createMachineFallbackCipher();
}

function checkNodeOnPath(): Promise<boolean> {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    execFile(cmd, ['node'], { timeout: 2500, windowsHide: true }, (err, stdout) => {
      resolve(!err && Boolean(String(stdout).trim()));
    });
  });
}

function ingestAllTelemetryFiles(): boolean {
  const files = readLatestTelemetryFiles(os.homedir());
  let updated = false;
  for (const item of files) {
    try {
      const snap = parseOfficialQuotaPayload(item.payload, item.capturedAt);
      const res = vault.ingestTelemetrySnapshot(snap);
      if (res) updated = true;
    } catch {
      // ignore non-quota payload
    }
  }
  return updated;
}

async function buildBootstrapState(): Promise<DashboardBootstrapState> {
  const settings = vault.getSettings();
  const targetName = settings.credentialTarget || DEFAULT_CREDENTIAL_TARGET;
  const userName = settings.credentialUserName || DEFAULT_CREDENTIAL_USER;

  ingestAllTelemetryFiles();

  const [systemCredential, clientInfo] = await Promise.all([
    keyring.getSummary(targetName, userName),
    detectInstalledClients(process.platform),
  ]);

  if (systemCredential.exists && systemCredential.fingerprint) {
    vault.syncActiveByFingerprint(systemCredential.fingerprint);
  }

  return {
    isElectron: true,
    platform: process.platform,
    encryptionBackend: vault.encryptionBackend,
    accounts: vault.getAccounts(),
    activeAccountId: vault.getActiveAccountId(),
    systemCredential,
    hookStatus: getStatusLineHookStatus(os.homedir()),
    clientInfo,
    settings: vault.getSettings(),
  };
}

function startTelemetryWatcher(): void {
  const paths = resolveStatusLinePaths(os.homedir());
  fs.mkdirSync(paths.telemetryDir, { recursive: true });
  const byEmailDir = path.join(paths.telemetryDir, 'by-email');
  fs.mkdirSync(byEmailDir, { recursive: true });

  const handleChange = () => {
    if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
    watchDebounceTimer = setTimeout(async () => {
      const changed = ingestAllTelemetryFiles();
      if (changed && mainWindow && !mainWindow.isDestroyed()) {
        const state = await buildBootstrapState();
        mainWindow.webContents.send('deck:state-updated', state);
      }
    }, 300);
  };

  try {
    telemetryWatcher?.close();
    telemetryWatcher = fs.watch(paths.telemetryDir, { persistent: false }, handleChange);
  } catch {
    // Fallback if fs.watch fails on exotic filesystems
  }
}

function createWindow(): void {
  const isWin = process.platform === 'win32';
  const isDark = nativeTheme.shouldUseDarkColors;

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 940,
    minHeight: 620,
    title: 'Antigravity Deck — 反重力账号管理器',
    backgroundColor: isDark ? '#0d1117' : '#f4f5f7',
    show: false,
    ...(isWin
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: isDark ? '#0d1117' : '#f4f5f7',
            symbolColor: isDark ? '#e6edf3' : '#1f2328',
            height: 38,
          },
        }
      : { titleBarStyle: 'hiddenInset' }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('deck:bootstrap', async () => buildBootstrapState());

  ipcMain.handle('deck:refresh-system', async () => buildBootstrapState());

  ipcMain.handle(
    'deck:capture-current-account',
    async (
      _event,
      payload: {
        alias: string;
        email?: string;
        planTier?: AccountProfile['planTier'];
        tags?: string[];
        notes?: string;
        targetName?: string;
        userName?: string;
      }
    ) => {
      const settings = vault.getSettings();
      const targetName = payload.targetName || settings.credentialTarget || DEFAULT_CREDENTIAL_TARGET;
      const userName = payload.userName || settings.credentialUserName || DEFAULT_CREDENTIAL_USER;

      const raw = await keyring.read(targetName, userName);
      if (!raw) {
        throw new Error(
          `未在系统凭据管理器中找到 "${targetName}"。请先在终端运行 agy 或打开 Antigravity 客户端登录账号后再捕获。`
        );
      }

      const email = (payload.email?.trim() || raw.detectedEmail || '').trim();
      const alias = payload.alias?.trim() || (email ? email.split('@')[0] : '我的 Antigravity 账号');

      const saved = vault.saveAccount(
        {
          alias,
          email: email || `${alias}@local`,
          planTier: payload.planTier ?? 'Unknown',
          tags: payload.tags ?? [],
          notes: payload.notes ?? '',
          credentialTarget: raw.targetName,
          credentialUserName: raw.userName,
          credentialFingerprint: raw.fingerprint,
        },
        {
          targetName: raw.targetName,
          userName: raw.userName,
          blobBase64: raw.blobBase64,
          persist: raw.persist,
          capturedAt: new Date().toISOString(),
        }
      );

      vault.setActiveAccountId(saved.id);
      return {
        account: saved,
        state: await buildBootstrapState(),
      };
    }
  );

  ipcMain.handle(
    'deck:save-account-meta',
    async (
      _event,
      payload: {
        id?: string;
        alias: string;
        email: string;
        planTier?: AccountProfile['planTier'];
        tags?: string[];
        notes?: string;
      }
    ) => {
      const saved = vault.saveAccount(payload);
      return {
        account: saved,
        state: await buildBootstrapState(),
      };
    }
  );

  ipcMain.handle('deck:delete-account', async (_event, accountId: string) => {
    vault.deleteAccount(accountId);
    return buildBootstrapState();
  });

  ipcMain.handle(
    'deck:switch-account',
    async (_event, accountId: string): Promise<{ result: SwitchAccountResult; state: DashboardBootstrapState }> => {
      const account = vault.getAccount(accountId);
      if (!account) {
        throw new Error('目标账号不存在。');
      }
      const secret = vault.getCredentialSecret(accountId);
      if (!secret) {
        throw new Error('该账号尚未绑定系统凭据快照（仅用于额度记录），请先捕获它的系统凭据。');
      }

      const settings = vault.getSettings();
      const targetName = secret.targetName || settings.credentialTarget || DEFAULT_CREDENTIAL_TARGET;
      const userName = secret.userName || settings.credentialUserName || DEFAULT_CREDENTIAL_USER;

      const switchRes = await performSafeCredentialSwitch(keyring, {
        targetName,
        userName,
        blobBase64: secret.blobBase64,
        persist: secret.persist,
      });

      const clients = await detectInstalledClients(process.platform);
      const hasRunning = clients.runningAgyProcesses > 0 || clients.runningAppProcesses > 0;

      if (!switchRes.ok) {
        const result: SwitchAccountResult = {
          ok: false,
          accountId,
          backupCreated: Boolean(switchRes.previousSnapshot),
          message: switchRes.rolledBack
            ? `切换失败（${switchRes.error}），已自动回滚到原账号凭据。`
            : `切换失败：${switchRes.error}`,
        };
        return { result, state: await buildBootstrapState() };
      }

      vault.setActiveAccountId(account.id);
      const result: SwitchAccountResult = {
        ok: true,
        accountId: account.id,
        verifiedFingerprint: switchRes.verifiedFingerprint,
        backupCreated: Boolean(switchRes.previousSnapshot),
        runningProcessesWarning: hasRunning,
        message: hasRunning
          ? `已切换并校验凭据（${account.alias}）。检测到正在运行的 Antigravity/agy 进程，请重启对应窗口以使新账号生效。`
          : `已切换至 ${account.alias}（凭据 SHA-256 回读校验通过）。`,
      };
      return { result, state: await buildBootstrapState() };
    }
  );

  ipcMain.handle('deck:discover-credentials', async () => {
    return keyring.discoverTargets();
  });

  ipcMain.handle(
    'deck:import-quota-json',
    async (_event, payload: { accountId?: string; rawJson: string }) => {
      const snapshot = parseOfficialQuotaPayload(payload.rawJson);
      let updated: AccountProfile | null = null;
      if (payload.accountId) {
        updated = vault.applyQuotaSnapshot(payload.accountId, snapshot);
      } else {
        updated = vault.ingestTelemetrySnapshot(snapshot);
      }
      if (!updated) {
        throw new Error('未能匹配目标账号，请先在下拉框选择一个账号或在 JSON 中包含 email 字段。');
      }
      return {
        account: updated,
        snapshot,
        state: await buildBootstrapState(),
      };
    }
  );

  ipcMain.handle('deck:pick-quota-file', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Antigravity 额度 JSON 快照文件',
      filters: [{ name: 'JSON 文件', extensions: ['json', 'txt'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return fs.readFileSync(res.filePaths[0], 'utf8');
  });

  ipcMain.handle(
    'deck:install-hook',
    async (_event, options?: { stackWithDefault?: boolean }) => {
      const hasSystemNode = await checkNodeOnPath();
      const res = installStatusLineHook({
        homeDir: os.homedir(),
        nodeExecutable: hasSystemNode ? 'node' : process.execPath,
        useElectronAsNode: !hasSystemNode,
        stackWithDefault: options?.stackWithDefault ?? true,
        platform: process.platform,
      });
      startTelemetryWatcher();
      return {
        ...res,
        state: await buildBootstrapState(),
      };
    }
  );

  ipcMain.handle('deck:uninstall-hook', async () => {
    const status = uninstallStatusLineHook(os.homedir());
    return {
      status,
      state: await buildBootstrapState(),
    };
  });

  ipcMain.handle('deck:update-settings', async (_event, patch: Partial<AppSettings>) => {
    const updated = vault.updateSettings(patch);
    if (mainWindow && process.platform === 'win32' && patch.theme) {
      const isDark =
        patch.theme === 'dark' ||
        (patch.theme === 'system' && nativeTheme.shouldUseDarkColors);
      mainWindow.setTitleBarOverlay?.({
        color: isDark ? '#0d1117' : '#f4f5f7',
        symbolColor: isDark ? '#e6edf3' : '#1f2328',
      });
    }
    return { settings: updated, state: await buildBootstrapState() };
  });

  ipcMain.handle('deck:export-vault', async (_event, passphrase: string) => {
    if (!mainWindow) return { ok: false, canceled: true };
    const bundle = vault.exportEncrypted(passphrase);
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出加密账号保险库备份',
      defaultPath: `antigravity-deck-backup-${new Date().toISOString().slice(0, 10)}.agdeck.json`,
      filters: [{ name: 'Antigravity Deck 加密备份', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    return { ok: true, canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('deck:import-vault', async (_event, passphrase: string) => {
    if (!mainWindow) return { ok: false, canceled: true, importedCount: 0 };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择加密保险库备份文件',
      filters: [{ name: 'Antigravity Deck 加密备份', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, canceled: true, importedCount: 0 };
    }
    const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')) as EncryptedExportBundle;
    const { importedCount } = vault.importEncrypted(raw, passphrase);
    return {
      ok: true,
      canceled: false,
      importedCount,
      state: await buildBootstrapState(),
    };
  });

  ipcMain.handle('deck:launch-terminal', async () => {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', 'powershell.exe', '-NoExit', '-Command', 'Write-Host "Antigravity CLI 终端已就绪：可输入 agy 登录、/usage 查看额度或 /logout 登出" -ForegroundColor Cyan'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      }).unref();
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      spawn('open', ['-a', 'Terminal'], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    }
    return { ok: false, message: '请手动打开本地终端运行 agy。' };
  });

  ipcMain.handle('deck:launch-app', async () => {
    const info = await detectInstalledClients(process.platform);
    if (!info.antigravityAppPath) {
      return { ok: false, message: '未检测到本地 Antigravity 桌面客户端安装路径。' };
    }
    await shell.openPath(info.antigravityAppPath);
    return { ok: true };
  });

  ipcMain.handle('deck:copy-text', async (_event, text: string) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  ipcMain.handle('deck:open-external', async (_event, url: string) => {
    if (typeof url === 'string' && url.startsWith('https://')) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
}

app.whenReady().then(() => {
  const storageDir = path.join(app.getPath('userData'), 'vault');
  keyring = new OsKeyringAdapter(process.platform);
  vault = new VaultService(storageDir, createElectronCipher());

  registerIpcHandlers();
  createWindow();
  startTelemetryWatcher();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  telemetryWatcher?.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
