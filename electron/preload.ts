import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountProfile,
  AppSettings,
  DashboardBootstrapState,
  DiscoveredCredentialTarget,
  QuotaSnapshot,
  StatusLineHookStatus,
  SwitchAccountResult,
} from './services/types';

export interface AntigravityDeckAPI {
  bootstrap(): Promise<DashboardBootstrapState>;
  refreshSystem(): Promise<DashboardBootstrapState>;
  captureCurrentAccount(payload: {
    alias: string;
    email?: string;
    planTier?: AccountProfile['planTier'];
    tags?: string[];
    notes?: string;
    targetName?: string;
    userName?: string;
  }): Promise<{ account: AccountProfile; state: DashboardBootstrapState }>;
  saveAccountMeta(payload: {
    id?: string;
    alias: string;
    email: string;
    planTier?: AccountProfile['planTier'];
    tags?: string[];
    notes?: string;
  }): Promise<{ account: AccountProfile; state: DashboardBootstrapState }>;
  deleteAccount(accountId: string): Promise<DashboardBootstrapState>;
  switchAccount(
    accountId: string
  ): Promise<{ result: SwitchAccountResult; state: DashboardBootstrapState }>;
  discoverCredentials(): Promise<DiscoveredCredentialTarget[]>;
  importQuotaJson(payload: {
    accountId?: string;
    rawJson: string;
  }): Promise<{ account: AccountProfile; snapshot: QuotaSnapshot; state: DashboardBootstrapState }>;
  pickQuotaFile(): Promise<string | null>;
  installHook(options?: {
    stackWithDefault?: boolean;
  }): Promise<{ status: StatusLineHookStatus; backupPath?: string; state: DashboardBootstrapState }>;
  uninstallHook(): Promise<{ status: StatusLineHookStatus; state: DashboardBootstrapState }>;
  updateSettings(
    patch: Partial<AppSettings>
  ): Promise<{ settings: AppSettings; state: DashboardBootstrapState }>;
  exportVault(passphrase: string): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  importVault(passphrase: string): Promise<{
    ok: boolean;
    canceled?: boolean;
    importedCount: number;
    state?: DashboardBootstrapState;
  }>;
  launchTerminal(): Promise<{ ok: boolean; message?: string }>;
  launchApp(): Promise<{ ok: boolean; message?: string }>;
  copyText(text: string): Promise<boolean>;
  openExternal(url: string): Promise<boolean>;
  onStateUpdated(callback: (state: DashboardBootstrapState) => void): () => void;
}

const api: AntigravityDeckAPI = {
  bootstrap: () => ipcRenderer.invoke('deck:bootstrap'),
  refreshSystem: () => ipcRenderer.invoke('deck:refresh-system'),
  captureCurrentAccount: (payload) => ipcRenderer.invoke('deck:capture-current-account', payload),
  saveAccountMeta: (payload) => ipcRenderer.invoke('deck:save-account-meta', payload),
  deleteAccount: (accountId) => ipcRenderer.invoke('deck:delete-account', accountId),
  switchAccount: (accountId) => ipcRenderer.invoke('deck:switch-account', accountId),
  discoverCredentials: () => ipcRenderer.invoke('deck:discover-credentials'),
  importQuotaJson: (payload) => ipcRenderer.invoke('deck:import-quota-json', payload),
  pickQuotaFile: () => ipcRenderer.invoke('deck:pick-quota-file'),
  installHook: (options) => ipcRenderer.invoke('deck:install-hook', options),
  uninstallHook: () => ipcRenderer.invoke('deck:uninstall-hook'),
  updateSettings: (patch) => ipcRenderer.invoke('deck:update-settings', patch),
  exportVault: (passphrase) => ipcRenderer.invoke('deck:export-vault', passphrase),
  importVault: (passphrase) => ipcRenderer.invoke('deck:import-vault', passphrase),
  launchTerminal: () => ipcRenderer.invoke('deck:launch-terminal'),
  launchApp: () => ipcRenderer.invoke('deck:launch-app'),
  copyText: (text) => ipcRenderer.invoke('deck:copy-text', text),
  openExternal: (url) => ipcRenderer.invoke('deck:open-external', url),
  onStateUpdated: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: DashboardBootstrapState) => {
      callback(state);
    };
    ipcRenderer.on('deck:state-updated', listener);
    return () => {
      ipcRenderer.removeListener('deck:state-updated', listener);
    };
  },
};

contextBridge.exposeInMainWorld('antigravityDeck', api);
