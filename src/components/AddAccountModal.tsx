import React, { useState } from 'react';
import type { PlanTier, SystemCredentialSummary } from '../types';
import { CloseIcon, KeyIcon, ShieldIcon, TerminalIcon } from './Icons';

interface AddAccountModalProps {
  systemCredential: SystemCredentialSummary;
  defaultTarget: string;
  defaultUserName: string;
  onClose: () => void;
  onCaptureCurrent: (payload: {
    alias: string;
    email?: string;
    planTier: PlanTier;
    tags: string[];
    notes: string;
    targetName: string;
    userName: string;
  }) => Promise<void>;
  onCreateManual: (payload: {
    alias: string;
    email: string;
    planTier: PlanTier;
    tags: string[];
    notes: string;
  }) => Promise<void>;
  onLaunchTerminal: () => void;
}

const PLAN_OPTIONS: PlanTier[] = ['Ultra', 'Pro', 'Starter', 'Enterprise', 'API Key', 'Unknown'];

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  systemCredential,
  defaultTarget,
  defaultUserName,
  onClose,
  onCaptureCurrent,
  onCreateManual,
  onLaunchTerminal,
}) => {
  const [mode, setMode] = useState<'capture' | 'manual'>('capture');
  const [alias, setAlias] = useState('');
  const [email, setEmail] = useState(systemCredential.detectedEmail ?? '');
  const [planTier, setPlanTier] = useState<PlanTier>('Pro');
  const [tagsRaw, setTagsRaw] = useState('个人');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const tags = tagsRaw
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (mode === 'manual' && !email.trim()) {
      setError('手动追踪模式请至少填写账号邮箱。');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'capture') {
        await onCaptureCurrent({
          alias: alias.trim() || (email.trim() ? email.trim().split('@')[0] : '我的账号'),
          email: email.trim() || undefined,
          planTier,
          tags,
          notes: notes.trim(),
          targetName: defaultTarget,
          userName: defaultUserName,
        });
      } else {
        await onCreateManual({
          alias: alias.trim() || email.trim().split('@')[0],
          email: email.trim(),
          planTier,
          tags,
          notes: notes.trim(),
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2 className="modal-title">添加反重力账号</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="关闭">
            <CloseIcon />
          </button>
        </div>

        <div className="tabs-segmented" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            className={`tab-seg-btn ${mode === 'capture' ? 'active' : ''}`}
            onClick={() => setMode('capture')}
          >
            捕获当前系统凭据（推荐）
          </button>
          <button
            type="button"
            className={`tab-seg-btn ${mode === 'manual' ? 'active' : ''}`}
            onClick={() => setMode('manual')}
          >
            仅新建额度记录
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          {mode === 'capture' && (
            <div className={`callout ${systemCredential.exists ? 'callout-ok' : 'callout-warn'}`}>
              <KeyIcon size={16} />
              <div style={{ flex: 1 }}>
                {systemCredential.exists ? (
                  <>
                    <strong>已检测到系统凭据槽：</strong>
                    <span className="mono">{systemCredential.targetName}</span>（
                    {systemCredential.byteLength ?? 0} 字节，指纹{' '}
                    <span className="mono">{systemCredential.fingerprint}</span>）。
                    捕获后将使用 <strong>Windows DPAPI</strong> 加密存入本地保险库，支持一键切换。
                  </>
                ) : (
                  <>
                    <strong>未检测到 {defaultTarget} 系统凭据。</strong>
                    请先打开终端运行 <code>agy</code> 或在 Antigravity 客户端完成登录，再回来点击捕获。
                    <div style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={onLaunchTerminal}
                      >
                        <TerminalIcon /> 打开终端登录 agy
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="acc-alias">
                账号别名
              </label>
              <input
                id="acc-alias"
                className="input"
                placeholder="例如：主力工作号 / 个人 Pro"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
              />
            </div>

            <div>
              <label className="field-label" htmlFor="acc-plan">
                订阅套餐
              </label>
              <select
                id="acc-plan"
                className="select"
                value={planTier}
                onChange={(e) => setPlanTier(e.target.value as PlanTier)}
              >
                {PLAN_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p === 'Unknown' ? '自动识别 / 未知' : p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="acc-email">
              Google 账号邮箱 {mode === 'capture' ? '（可选，留空将尝试自动识别）' : '（必填）'}
            </label>
            <input
              id="acc-email"
              className="input mono"
              type="email"
              placeholder="developer@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required={mode === 'manual'}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="acc-tags">
              分组标签（逗号或空格分隔）
            </label>
            <input
              id="acc-tags"
              className="input"
              placeholder="工作, 主力, Ultra"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="acc-notes">
              备注说明
            </label>
            <input
              id="acc-notes"
              className="input"
              placeholder="记录此账号的用途或注意事项"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {mode === 'capture' && (
            <div className="callout">
              <ShieldIcon size={16} />
              <div>
                <strong>添加第二个账号的步骤：</strong>先捕获保存当前账号 → 在终端执行{' '}
                <code>/logout</code> 后登录新账号 → 回到这里再次点击「捕获当前系统凭据」。
              </div>
            </div>
          )}

          {error && (
            <div className="callout callout-warn" style={{ color: 'var(--health-crit)' }}>
              {error}
            </div>
          )}

          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || (mode === 'capture' && !systemCredential.exists)}
            >
              {busy ? '保存中…' : mode === 'capture' ? '加密捕获并保存' : '创建账号条目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
