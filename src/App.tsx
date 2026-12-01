import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getDesktopApi } from './bridge/desktopApi';
import { AccountDetailDrawer } from './components/AccountDetailDrawer';
import { AddAccountModal } from './components/AddAccountModal';
import {
  BrandMark,
  EyeIcon,
  GaugeIcon,
  MoonIcon,
  RadioIcon,
  SettingsIcon,
  SunIcon,
  TerminalIcon,
  UsersIcon,
} from './components/Icons';
import { ImportQuotaModal } from './components/ImportQuotaModal';
import { createDemoAccounts } from './data/demoData';
import { AccountsPage } from './pages/AccountsPage';
import { QuotaBoardPage } from './pages/QuotaBoardPage';
import { SettingsPage } from './pages/SettingsPage';
import { SyncSetupPage } from './pages/SyncSetupPage';
import type { AccountProfile, AppSettings, DashboardBootstrapState } from './types';

type NavTab = 'accounts' | 'quota' | 'sync' | 'settings';

interface ToastMessage {
  id: number;
  kind: 'info' | 'warn' | 'error';
  text: string;
}

export const App: React.FC = () => {
  const api = useMemo(() => getDesktopApi(), []);
  const [state, setState] = useState<DashboardBootstrapState | null>(null);
  const [tab, setTab] = useState<NavTab>('accounts');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [importTargetAccount, setImportTargetAccount] = useState<AccountProfile | null | undefined>(
    undefined
  );
  const [inspectAccountId, setInspectAccountId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [localDemoOverlay, setLocalDemoOverlay] = useState(false);

  const pushToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  // Load initial desktop/demo state and subscribe to passive statusLine telemetry pushes
  useEffect(() => {
    let active = true;
    api
      .bootstrap()
      .then((initial) => {
        if (active) setState(initial);
      })
      .catch((err) => {
        pushToast(`初始化失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      });

    const unsub = api.onStateUpdated((nextState) => {
      setState(nextState);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [api, pushToast]);

  // Live 1-second tick for reset countdown timers
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Apply light/dark theme attribute to documentElement
  useEffect(() => {
    const pref = state?.settings.theme ?? 'system';
    const resolveTheme = () => {
      if (pref === 'light' || pref === 'dark') return pref;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    };
    document.documentElement.dataset.theme = resolveTheme();

    if (pref === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = () => {
        document.documentElement.dataset.theme = mq.matches ? 'dark' : 'light';
      };
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    return undefined;
  }, [state?.settings.theme]);

  // Effective state (allows toggling demo preview inside empty real desktop vault without polluting real vault)
  const effectiveState = useMemo<DashboardBootstrapState | null>(() => {
    if (!state) return null;
    if (!localDemoOverlay) return state;
    const demoAccounts = createDemoAccounts();
    return {
      ...state,
      accounts: demoAccounts,
      activeAccountId: demoAccounts[0].id,
    };
  }, [state, localDemoOverlay]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const next = await api.refreshSystem();
      setState(next);
      pushToast('系统凭据槽与本地遥测状态已刷新');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSwitchAccount = async (account: AccountProfile) => {
    if (localDemoOverlay) {
      pushToast(`演示预览：已模拟切换至 ${account.alias}（关闭演示模式即可切换真实账号）`);
      return;
    }
    setSwitchingId(account.id);
    // 0ms optimistic active highlight with automatic rollback from returned state
    const previousActive = state?.activeAccountId ?? null;
    setState((prev) => (prev ? { ...prev, activeAccountId: account.id } : prev));
    try {
      const { result, state: nextState } = await api.switchAccount(account.id);
      setState(nextState);
      if (result.ok) {
        pushToast(result.message, result.runningProcessesWarning ? 'warn' : 'info');
      } else {
        pushToast(result.message, 'error');
      }
    } catch (err) {
      setState((prev) => (prev ? { ...prev, activeAccountId: previousActive } : prev));
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSwitchingId(null);
    }
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const res = await api.updateSettings(patch);
    setState(res.state);
  };

  const handleCopy = async (text: string, label: string) => {
    await api.copyText(text);
    pushToast(`已复制${label}`);
  };

  const handleLaunchTerminal = async () => {
    const res = await api.launchTerminal();
    if (!res.ok && res.message) pushToast(res.message, 'warn');
  };

  const handleLaunchApp = async () => {
    const res = await api.launchApp();
    if (!res.ok && res.message) pushToast(res.message, 'warn');
  };

  const inspectedAccount = useMemo(
    () => effectiveState?.accounts.find((a) => a.id === inspectAccountId) ?? null,
    [effectiveState, inspectAccountId]
  );

  if (!effectiveState) {
    return (
      <div className="app-frame" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text-secondary)' }}>
          <BrandMark size={24} />
          <span>正在加载 Antigravity Deck…</span>
        </div>
      </div>
    );
  }

  const isWinTitlebar = effectiveState.isElectron && effectiveState.platform === 'win32';
  const resolvedDark = document.documentElement.dataset.theme === 'dark';

  return (
    <div className="app-frame">
      {/* Custom Desktop Titlebar */}
      <header className={`titlebar ${isWinTitlebar ? '' : 'titlebar-non-win'}`}>
        <div className="titlebar-brand">
          <BrandMark size={19} />
          <span>Antigravity Deck</span>
          <span className="titlebar-brand-badge">
            {effectiveState.isElectron ? 'Windows 安全凭据版' : '交互演示模式'}
          </span>
          {localDemoOverlay && (
            <span className="badge badge-warn" style={{ marginLeft: 4 }}>
              演示数据预览中
            </span>
          )}
        </div>

        <div className="titlebar-actions">
          {localDemoOverlay && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setLocalDemoOverlay(false)}
            >
              退出演示数据
            </button>
          )}
          <button
            type="button"
            className="btn btn-icon"
            title={effectiveState.settings.maskEmails ? '显示完整邮箱' : '隐私打码邮箱'}
            onClick={() =>
              handleUpdateSettings({ maskEmails: !effectiveState.settings.maskEmails })
            }
          >
            <EyeIcon size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            title="切换深浅色主题"
            onClick={() => handleUpdateSettings({ theme: resolvedDark ? 'light' : 'dark' })}
          >
            {resolvedDark ? <SunIcon size={14} /> : <MoonIcon size={14} />}
          </button>
        </div>
      </header>

      <div className="app-body">
        {/* Sidebar Navigation */}
        <aside className="sidebar">
          <div className="nav-section-label">控制台</div>
          <nav className="nav-list" aria-label="主导航">
            <button
              type="button"
              className={`nav-item ${tab === 'accounts' ? 'active' : ''}`}
              onClick={() => setTab('accounts')}
            >
              <UsersIcon />
              <span>账号切换</span>
              <span className="nav-count">{effectiveState.accounts.length}</span>
            </button>

            <button
              type="button"
              className={`nav-item ${tab === 'quota' ? 'active' : ''}`}
              onClick={() => setTab('quota')}
            >
              <GaugeIcon />
              <span>额度对比</span>
            </button>

            <button
              type="button"
              className={`nav-item ${tab === 'sync' ? 'active' : ''}`}
              onClick={() => setTab('sync')}
            >
              <RadioIcon />
              <span>实时同步</span>
              <span
                className={`status-dot ${effectiveState.hookStatus.installed ? 'ok' : 'warn'}`}
                style={{ marginLeft: 'auto' }}
                title={effectiveState.hookStatus.installed ? 'statusLine 已启用' : '未配置'}
              />
            </button>

            <button
              type="button"
              className={`nav-item ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => setTab('settings')}
            >
              <SettingsIcon />
              <span>保险库与设置</span>
            </button>
          </nav>

          <div className="sidebar-spacer" />

          {/* Local Client Status Box */}
          <div className="sidebar-status-box">
            <div className="sidebar-status-row">
              <span>agy CLI</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span
                  className={`status-dot ${effectiveState.clientInfo.agyCliInstalled ? 'ok' : 'off'}`}
                />
                <span className="mono" style={{ fontSize: 11.5 }}>
                  {effectiveState.clientInfo.agyCliInstalled ? '已安装' : '未检测'}
                </span>
              </span>
            </div>
            <div className="sidebar-status-row">
              <span>statusLine 钩子</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span
                  className={`status-dot ${effectiveState.hookStatus.installed ? 'ok' : 'warn'}`}
                />
                <span style={{ fontSize: 11.5 }}>
                  {effectiveState.hookStatus.installed ? '已监听' : '待配置'}
                </span>
              </span>
            </div>
            <div className="sidebar-quick-btns">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleLaunchTerminal}
                title="打开终端运行 agy"
              >
                <TerminalIcon size={12} /> 终端
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleLaunchApp}
                title="启动本地 Antigravity 桌面端"
              >
                客户端
              </button>
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="main-canvas">
          {tab === 'accounts' && (
            <AccountsPage
              state={effectiveState}
              nowMs={nowMs}
              switchingId={switchingId}
              refreshing={refreshing}
              onRefresh={handleRefresh}
              onOpenAdd={() => {
                setLocalDemoOverlay(false);
                setShowAddModal(true);
              }}
              onOpenImport={(acc) => setImportTargetAccount(acc ?? null)}
              onSwitch={handleSwitchAccount}
              onInspect={(acc) => setInspectAccountId(acc.id)}
              onToggleDemoMode={() => setLocalDemoOverlay(true)}
            />
          )}

          {tab === 'quota' && (
            <QuotaBoardPage
              state={effectiveState}
              nowMs={nowMs}
              switchingId={switchingId}
              onSwitch={handleSwitchAccount}
              onOpenImport={(acc) => setImportTargetAccount(acc ?? null)}
            />
          )}

          {tab === 'sync' && (
            <SyncSetupPage
              state={effectiveState}
              nowMs={nowMs}
              onInstallHook={async (stackWithDefault) => {
                const res = await api.installHook({ stackWithDefault });
                setState(res.state);
                pushToast(
                  res.backupPath
                    ? `已启用 statusLine 实时同步（原配置已备份至 ${res.backupPath}）`
                    : '已启用 statusLine 官方实时同步钩子'
                );
              }}
              onUninstallHook={async () => {
                const res = await api.uninstallHook();
                setState(res.state);
                pushToast('已卸载同步钩子并还原原有配置');
              }}
              onOpenImport={() => setImportTargetAccount(null)}
              onLaunchTerminal={handleLaunchTerminal}
              onCopy={handleCopy}
            />
          )}

          {tab === 'settings' && (
            <SettingsPage
              state={effectiveState}
              onUpdateSettings={async (patch) => {
                await handleUpdateSettings(patch);
                pushToast('设置已保存');
              }}
              onDiscoverCredentials={() => api.discoverCredentials()}
              onExportVault={async (passphrase) => {
                try {
                  const res = await api.exportVault(passphrase);
                  if (!res.canceled && res.ok) {
                    pushToast(`加密备份已导出至 ${res.filePath}`);
                  }
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : String(err), 'error');
                }
              }}
              onImportVault={async (passphrase) => {
                try {
                  const res = await api.importVault(passphrase);
                  if (!res.canceled && res.ok) {
                    if (res.state) setState(res.state);
                    pushToast(`已成功解密并导入 ${res.importedCount} 个账号`);
                  }
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : String(err), 'error');
                }
              }}
            />
          )}
        </main>
      </div>

      {/* Modals & Drawer */}
      {showAddModal && (
        <AddAccountModal
          systemCredential={effectiveState.systemCredential}
          defaultTarget={effectiveState.settings.credentialTarget}
          defaultUserName={effectiveState.settings.credentialUserName}
          onClose={() => setShowAddModal(false)}
          onCaptureCurrent={async (payload) => {
            const res = await api.captureCurrentAccount(payload);
            setState(res.state);
            pushToast(`已加密捕获并保存账号「${res.account.alias}」`);
          }}
          onCreateManual={async (payload) => {
            const res = await api.saveAccountMeta(payload);
            setState(res.state);
            pushToast(`已创建账号记录「${res.account.alias}」`);
          }}
          onLaunchTerminal={handleLaunchTerminal}
        />
      )}

      {importTargetAccount !== undefined && (
        <ImportQuotaModal
          accounts={effectiveState.accounts}
          initialAccountId={importTargetAccount?.id}
          onClose={() => setImportTargetAccount(undefined)}
          onImport={async (payload) => {
            const res = await api.importQuotaJson(payload);
            setState(res.state);
            pushToast(
              `已更新「${res.account.alias}」额度（识别 ${res.snapshot.buckets.length} 个额度桶）`
            );
          }}
          onPickFile={() => api.pickQuotaFile()}
          onCopy={handleCopy}
        />
      )}

      {inspectedAccount && (
        <AccountDetailDrawer
          account={inspectedAccount}
          isActive={inspectedAccount.id === effectiveState.activeAccountId}
          maskEmails={effectiveState.settings.maskEmails}
          lowThreshold={effectiveState.settings.lowQuotaThreshold}
          nowMs={nowMs}
          onClose={() => setInspectAccountId(null)}
          onSwitch={handleSwitchAccount}
          onImportQuota={(acc) => {
            setInspectAccountId(null);
            setImportTargetAccount(acc);
          }}
          onUpdateMeta={async (payload) => {
            const res = await api.saveAccountMeta(payload);
            setState(res.state);
            pushToast('账号信息已更新');
          }}
          onDelete={async (id) => {
            const nextState = await api.deleteAccount(id);
            setState(nextState);
            pushToast('账号已从本地保险库移除');
          }}
        />
      )}

      {/* Toast Stack */}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind}`}>
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
