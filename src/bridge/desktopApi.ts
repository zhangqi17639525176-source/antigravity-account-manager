import {
  mergeQuotaSnapshots,
  parseOfficialQuotaPayload,
  snapshotToHistoryPoint,
} from '../../electron/services/quotaParser';
import { createDemoBootstrapState } from '../data/demoData';
import type {
  AccountProfile,
  AntigravityDeckAPI,
  AppSettings,
  DashboardBootstrapState,
  DiscoveredCredentialTarget,
  SwitchAccountResult,
} from '../types';

/**
 * In-browser interactive fallback so the app can be previewed cleanly in Vite / browser
 * even outside the Electron shell. In Electron, all calls route directly to window.antigravityDeck.
 */
function createBrowserFallbackApi(): AntigravityDeckAPI {
  let state: DashboardBootstrapState = createDemoBootstrapState();
  const listeners = new Set<(s: DashboardBootstrapState) => void>();

  const emit = () => {
    const snap = structuredClone(state);
    listeners.forEach((cb) => cb(snap));
  };

  return {
    async bootstrap() {
      return structuredClone(state);
    },
    async refreshSystem() {
      return structuredClone(state);
    },
    async captureCurrentAccount(payload) {
      const now = new Date().toISOString();
      const fp = Math.random().toString(16).slice(2, 18).padEnd(16, '0');
      const email = payload.email?.trim() || state.systemCredential.detectedEmail || `user.${fp.slice(0, 4)}@gmail.com`;
      const acc: AccountProfile = {
        id: `demo-${Date.now()}`,
        alias: payload.alias.trim() || email.split('@')[0],
        email,
        planTier: payload.planTier ?? 'Pro',
        tags: payload.tags ?? ['已捕获'],
        notes: payload.notes ?? '',
        hasCredential: true,
        credentialTarget: payload.targetName || state.settings.credentialTarget,
        credentialUserName: payload.userName || state.settings.credentialUserName,
        credentialFingerprint: fp,
        createdAt: now,
        updatedAt: now,
        lastSwitchedAt: now,
        history: [],
      };
      state.accounts = [acc, ...state.accounts];
      state.activeAccountId = acc.id;
      state.systemCredential = {
        ...state.systemCredential,
        exists: true,
        fingerprint: fp,
        detectedEmail: email,
      };
      emit();
      return { account: structuredClone(acc), state: structuredClone(state) };
    },
    async saveAccountMeta(payload) {
      const now = new Date().toISOString();
      const idx = payload.id ? state.accounts.findIndex((a) => a.id === payload.id) : -1;
      let saved: AccountProfile;
      if (idx >= 0) {
        saved = {
          ...state.accounts[idx],
          alias: payload.alias.trim() || state.accounts[idx].alias,
          email: payload.email.trim() || state.accounts[idx].email,
          planTier: payload.planTier ?? state.accounts[idx].planTier,
          tags: payload.tags ?? state.accounts[idx].tags,
          notes: payload.notes ?? state.accounts[idx].notes,
          updatedAt: now,
        };
        state.accounts[idx] = saved;
      } else {
        saved = {
          id: `manual-${Date.now()}`,
          alias: payload.alias.trim() || payload.email.split('@')[0],
          email: payload.email.trim(),
          planTier: payload.planTier ?? 'Unknown',
          tags: payload.tags ?? [],
          notes: payload.notes ?? '',
          hasCredential: false,
          createdAt: now,
          updatedAt: now,
          history: [],
        };
        state.accounts = [saved, ...state.accounts];
      }
      emit();
      return { account: structuredClone(saved), state: structuredClone(state) };
    },
    async deleteAccount(accountId) {
      state.accounts = state.accounts.filter((a) => a.id !== accountId);
      if (state.activeAccountId === accountId) {
        state.activeAccountId = state.accounts[0]?.id ?? null;
      }
      emit();
      return structuredClone(state);
    },
    async switchAccount(accountId) {
      const target = state.accounts.find((a) => a.id === accountId);
      if (!target) throw new Error('目标账号不存在');
      if (!target.hasCredential) {
        throw new Error('该账号尚未绑定系统凭据快照');
      }
      const now = new Date().toISOString();
      target.lastSwitchedAt = now;
      state.activeAccountId = target.id;
      state.systemCredential = {
        ...state.systemCredential,
        exists: true,
        fingerprint: target.credentialFingerprint,
        detectedEmail: target.email,
      };
      emit();
      const result: SwitchAccountResult = {
        ok: true,
        accountId: target.id,
        verifiedFingerprint: target.credentialFingerprint,
        backupCreated: true,
        runningProcessesWarning: state.clientInfo.runningAgyProcesses > 0,
        message: `[演示模式] 已切换至 ${target.alias}（真实 Windows 桌面版将写入 Windows 凭据管理器并执行 SHA-256 回读校验）。`,
      };
      return { result, state: structuredClone(state) };
    },
    async discoverCredentials(): Promise<DiscoveredCredentialTarget[]> {
      return [
        {
          targetName: 'gemini:antigravity',
          userName: 'antigravity',
          byteLength: 1428,
          detectedEmail: state.systemCredential.detectedEmail,
        },
      ];
    },
    async importQuotaJson(payload) {
      const snap = parseOfficialQuotaPayload(payload.rawJson);
      let acc = payload.accountId
        ? state.accounts.find((a) => a.id === payload.accountId)
        : undefined;
      if (!acc && snap.email) {
        acc = state.accounts.find((a) => a.email.toLowerCase() === snap.email!.toLowerCase());
      }
      if (!acc && state.activeAccountId) {
        acc = state.accounts.find((a) => a.id === state.activeAccountId);
      }
      if (!acc) {
        throw new Error('未能匹配目标账号，请先选择要更新的账号。');
      }
      acc.quota = mergeQuotaSnapshots(acc.quota, snap);
      if (snap.planTier && snap.planTier !== 'Unknown') acc.planTier = snap.planTier;
      const pt = snapshotToHistoryPoint(acc.quota);
      if (pt) acc.history = [...acc.history, pt].slice(-60);
      acc.updatedAt = new Date().toISOString();
      emit();
      return { account: structuredClone(acc), snapshot: snap, state: structuredClone(state) };
    },
    async pickQuotaFile() {
      return null;
    },
    async installHook(options) {
      state.hookStatus = {
        ...state.hookStatus,
        installed: true,
        stackWithDefault: options?.stackWithDefault ?? true,
        lastTelemetryAt: new Date().toISOString(),
      };
      emit();
      return { status: structuredClone(state.hookStatus), state: structuredClone(state) };
    },
    async uninstallHook() {
      state.hookStatus = {
        ...state.hookStatus,
        installed: false,
        currentCommand: undefined,
      };
      emit();
      return { status: structuredClone(state.hookStatus), state: structuredClone(state) };
    },
    async updateSettings(patch: Partial<AppSettings>) {
      state.settings = { ...state.settings, ...patch };
      emit();
      return { settings: structuredClone(state.settings), state: structuredClone(state) };
    },
    async exportVault() {
      return { ok: true, filePath: 'demo-backup.agdeck.json' };
    },
    async importVault() {
      return { ok: true, importedCount: 0, state: structuredClone(state) };
    },
    async launchTerminal() {
      return { ok: false, message: '浏览器预览模式无法启动本地终端，请在 Windows 桌面端使用。' };
    },
    async launchApp() {
      return { ok: false, message: '浏览器预览模式无法启动本地客户端，请在 Windows 桌面端使用。' };
    },
    async copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    async openExternal(url) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    },
    onStateUpdated(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

let cachedApi: AntigravityDeckAPI | null = null;

export function getDesktopApi(): AntigravityDeckAPI {
  if (typeof window !== 'undefined' && window.antigravityDeck) {
    return window.antigravityDeck;
  }
  if (!cachedApi) {
    cachedApi = createBrowserFallbackApi();
  }
  return cachedApi;
}
