import React, { useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  RadioIcon,
  ShieldIcon,
  TerminalIcon,
  UploadIcon,
} from '../components/Icons';
import type { DashboardBootstrapState } from '../types';
import { formatRelativeTime } from '../utils/format';

interface SyncSetupPageProps {
  state: DashboardBootstrapState;
  nowMs: number;
  onInstallHook: (stackWithDefault: boolean) => Promise<void>;
  onUninstallHook: () => Promise<void>;
  onOpenImport: () => void;
  onLaunchTerminal: () => void;
  onCopy: (text: string, label: string) => void;
}

const USAGE_CMD = 'agy -p "/usage" --output-format json';
const CREDITS_CMD = 'agy -p "/credits" --output-format json';

export const SyncSetupPage: React.FC<SyncSetupPageProps> = ({
  state,
  nowMs,
  onInstallHook,
  onUninstallHook,
  onOpenImport,
  onLaunchTerminal,
  onCopy,
}) => {
  const [stackWithDefault, setStackWithDefault] = useState(
    state.hookStatus.stackWithDefault ?? true
  );
  const [busy, setBusy] = useState(false);

  const handleInstall = async () => {
    setBusy(true);
    try {
      await onInstallHook(stackWithDefault);
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async () => {
    setBusy(true);
    try {
      await onUninstallHook();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-container">
      <header className="page-header">
        <div>
          <h1 className="page-title">官方合规额度同步中心</h1>
          <p className="page-subtitle">
            通过 Antigravity CLI 官方文档公开的 <code>statusLine</code> JSON 钩子被动接收实时额度，零后台轮询、零账号风控
          </p>
        </div>
      </header>

      <div className="callout callout-ok">
        <ShieldIcon size={18} />
        <div>
          <strong>为什么采用「被动 statusLine 监听 + 手动快照导入」？</strong>
          <br />
          Google Antigravity 团队明确不鼓励第三方程序在后台循环抓取私有接口或自动包装调用{' '}
          <code>agy -p</code>。本软件严格遵循官方文档：只在你正常使用 <code>agy</code> 时，通过官方支持的{' '}
          <code>~/.gemini/antigravity-cli/settings.json</code> <code>statusLine</code>{' '}
          管道顺带把官方已下发的 JSON 状态缓存到本地文件，再由桌面端实时读取渲染——完全不产生额外网络请求，最安全省心。
        </div>
      </div>

      {/* statusLine Hook Panel */}
      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">方式一：一键配置官方 statusLine 实时同步（推荐）</h2>
            <p className="panel-desc">
              安装前会自动备份你的 <code>settings.json</code>；如果你原本已有自定义状态栏脚本，将会自动串联保留，卸载时完整还原。
            </p>
          </div>
          <span className={`badge ${state.hookStatus.installed ? 'badge-active' : 'badge-warn'}`}>
            <RadioIcon size={12} />
            {state.hookStatus.installed ? '监听已启用' : '尚未配置'}
          </span>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <tbody>
              <tr>
                <td style={{ width: 170, color: 'var(--text-muted)' }}>CLI 配置文件</td>
                <td className="mono selectable" style={{ fontSize: 12.5 }}>
                  {state.hookStatus.settingsPath}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>本地桥接脚本</td>
                <td className="mono selectable" style={{ fontSize: 12.5 }}>
                  {state.hookStatus.bridgeScriptPath}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>遥测缓存目录</td>
                <td className="mono selectable" style={{ fontSize: 12.5 }}>
                  {state.hookStatus.telemetryDir}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-muted)' }}>最近收到推送</td>
                <td className="tabular">
                  {state.hookStatus.lastTelemetryAt
                    ? `${formatRelativeTime(state.hookStatus.lastTelemetryAt, nowMs)}（${state.hookStatus.lastTelemetryEmail ?? '未知账号'}）`
                    : '等待你在终端运行一次 agy…'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={stackWithDefault}
            onChange={(e) => setStackWithDefault(e.target.checked)}
          />
          <span>
            保留官方默认状态栏，并将同步摘要叠加在下方（<code>stack_with_default: true</code>）
          </span>
        </label>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={handleInstall}
          >
            <CheckIcon />
            {busy
              ? '正在写入配置…'
              : state.hookStatus.installed
                ? '更新 / 修复同步钩子'
                : '一键启用 statusLine 实时同步'}
          </button>

          {state.hookStatus.installed && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={handleUninstall}
            >
              卸载并还原原配置
            </button>
          )}

          <button type="button" className="btn" onClick={onLaunchTerminal}>
            <TerminalIcon /> 打开终端测试 agy
          </button>
        </div>
      </section>

      {/* Manual CLI Snapshot Import Panel */}
      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">方式二：手动在终端查询并导入 JSON 快照</h2>
            <p className="panel-desc">
              适合查看详细的 5 小时 / 周额度分组、或查询 AI Credits 积分余额
            </p>
          </div>
          <button type="button" className="btn btn-soft" onClick={onOpenImport}>
            <UploadIcon /> 打开导入窗口
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="cmd-box">
            <span className="cmd-text">{USAGE_CMD}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onCopy(USAGE_CMD, '额度查询命令')}
            >
              <CopyIcon /> 复制命令
            </button>
          </div>
          <div className="cmd-box">
            <span className="cmd-text">{CREDITS_CMD}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onCopy(CREDITS_CMD, '积分查询命令')}
            >
              <CopyIcon /> 复制命令
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
