import React, { useState } from 'react';
import { KeyIcon, RefreshIcon, ShieldIcon } from '../components/Icons';
import type {
  AppSettings,
  DashboardBootstrapState,
  DiscoveredCredentialTarget,
} from '../types';

interface SettingsPageProps {
  state: DashboardBootstrapState;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onDiscoverCredentials: () => Promise<DiscoveredCredentialTarget[]>;
  onExportVault: (passphrase: string) => Promise<void>;
  onImportVault: (passphrase: string) => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  state,
  onUpdateSettings,
  onDiscoverCredentials,
  onExportVault,
  onImportVault,
}) => {
  const [targetInput, setTargetInput] = useState(state.settings.credentialTarget);
  const [userInput, setUserInput] = useState(state.settings.credentialUserName);
  const [discovered, setDiscovered] = useState<DiscoveredCredentialTarget[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  const handleScan = async () => {
    setScanning(true);
    try {
      const list = await onDiscoverCredentials();
      setDiscovered(list);
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="page-container">
      <header className="page-header">
        <div>
          <h1 className="page-title">安全保险库与系统设置</h1>
          <p className="page-subtitle">
            配置 Windows 凭据管理器目标、隐私打码、主题外观以及口令加密迁移备份
          </p>
        </div>
      </header>

      {/* Appearance & Display */}
      <section className="surface-panel">
        <h2 className="panel-title">界面与显示偏好</h2>

        <div className="setting-row">
          <div className="setting-info">
            <h4>外观主题</h4>
            <p>支持浅色暖白与深色石板灰，或自动跟随 Windows 系统主题</p>
          </div>
          <div className="tabs-segmented">
            {(
              [
                ['system', '跟随系统'],
                ['light', '浅色'],
                ['dark', '深色'],
              ] as [AppSettings['theme'], string][]
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                className={`tab-seg-btn ${state.settings.theme === t ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ theme: t })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <h4>邮箱隐私打码</h4>
            <p>录屏或截图分享时自动隐藏账号邮箱中间字符（如 zh***@gmail.com）</p>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${state.settings.maskEmails ? 'btn-primary' : ''}`}
            onClick={() => onUpdateSettings({ maskEmails: !state.settings.maskEmails })}
          >
            {state.settings.maskEmails ? '已开启打码' : '未开启'}
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <h4>低额度预警阈值（当前 {state.settings.lowQuotaThreshold}%）</h4>
            <p>模型剩余额度低于此百分比时将以琥珀色/警示红提示</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={5}
              max={50}
              step={5}
              value={state.settings.lowQuotaThreshold}
              onChange={(e) =>
                onUpdateSettings({ lowQuotaThreshold: Number(e.target.value) })
              }
            />
            <span className="mono" style={{ width: 38, textAlign: 'right' }}>
              {state.settings.lowQuotaThreshold}%
            </span>
          </div>
        </div>
      </section>

      {/* Windows Credential Manager Configuration */}
      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Windows 凭据管理器目标槽位</h2>
            <p className="panel-desc">
              Antigravity CLI (<code>agy</code>) 与新版客户端默认通过 <code>go-keyring</code> 使用通用凭据{' '}
              <code>gemini:antigravity</code>
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleScan} disabled={scanning}>
            <RefreshIcon /> {scanning ? '扫描中…' : '扫描本机相关凭据'}
          </button>
        </div>

        <div className="form-grid-2">
          <div>
            <label className="field-label" htmlFor="set-target">
              Credential TargetName
            </label>
            <input
              id="set-target"
              className="input mono"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="set-user">
              Credential UserName
            </label>
            <input
              id="set-user"
              className="input mono"
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() =>
              onUpdateSettings({
                credentialTarget: targetInput.trim() || 'gemini:antigravity',
                credentialUserName: userInput.trim() || 'antigravity',
              })
            }
          >
            保存凭据槽配置
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setTargetInput('gemini:antigravity');
              setUserInput('antigravity');
            }}
          >
            恢复默认值
          </button>
        </div>

        {discovered !== null && (
          <div style={{ marginTop: 4 }}>
            {discovered.length === 0 ? (
              <div className="quota-empty">未在系统凭据管理器中扫描到包含 gemini 或 antigravity 的条目。</div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>TargetName</th>
                      <th>UserName</th>
                      <th>识别邮箱</th>
                      <th>大小</th>
                      <th style={{ textAlign: 'right' }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {discovered.map((item) => (
                      <tr key={item.targetName}>
                        <td className="mono">{item.targetName}</td>
                        <td className="mono">{item.userName ?? '—'}</td>
                        <td className="mono">{item.detectedEmail ?? '未识别'}</td>
                        <td className="mono">{item.byteLength} B</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setTargetInput(item.targetName);
                              if (item.userName) setUserInput(item.userName);
                            }}
                          >
                            选用
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Encrypted Backup & Restore */}
      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">保险库加密导出与迁移</h2>
            <p className="panel-desc">
              使用 <strong>scrypt + AES-256-GCM</strong> 强口令加密导出所有账号与凭据，方便换电脑迁移，绝不导出明文 Token
            </p>
          </div>
          <span className="badge badge-tag">
            <ShieldIcon size={12} /> {state.encryptionBackend}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label className="field-label" htmlFor="vault-pass">
              加密 / 解密口令（至少 6 位）
            </label>
            <input
              id="vault-pass"
              type="password"
              className="input"
              placeholder="输入用于保护备份文件的强口令"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={vaultBusy || passphrase.length < 6}
            onClick={async () => {
              setVaultBusy(true);
              try {
                await onExportVault(passphrase);
              } finally {
                setVaultBusy(false);
              }
            }}
          >
            <KeyIcon /> 加密导出备份
          </button>
          <button
            type="button"
            className="btn"
            disabled={vaultBusy || passphrase.length < 6}
            onClick={async () => {
              setVaultBusy(true);
              try {
                await onImportVault(passphrase);
              } finally {
                setVaultBusy(false);
              }
            }}
          >
            从备份解密恢复
          </button>
        </div>
      </section>

      {/* Environment Diagnostics */}
      <section className="surface-panel">
        <h2 className="panel-title">本机环境诊断</h2>
        <div className="data-table-wrap">
          <table className="data-table">
            <tbody>
              <tr>
                <td style={{ width: 170, color: 'var(--text-muted)' }}>运行环境</td>
                <td className="mono">
                  {state.isElectron ? `Electron 桌面端 (${state.platform})` : '浏览器演示预览模式'}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>本地加密后端</td>
                <td className="mono">{state.encryptionBackend}</td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>Antigravity CLI (agy)</td>
                <td className="mono">
                  {state.clientInfo.agyCliInstalled
                    ? `${state.clientInfo.agyCliVersion || '已安装'} (${state.clientInfo.agyCliPath})`
                    : '未在 PATH 或 ~/.local/bin 中检测到 agy'}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>Antigravity 桌面客户端</td>
                <td className="mono">
                  {state.clientInfo.antigravityAppInstalled
                    ? state.clientInfo.antigravityAppPath
                    : '未检测到默认安装路径'}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>当前活动进程</td>
                <td className="mono">
                  agy: {state.clientInfo.runningAgyProcesses} 个 · Antigravity App:{' '}
                  {state.clientInfo.runningAppProcesses} 个
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
