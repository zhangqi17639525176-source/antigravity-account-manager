import React, { useState } from 'react';
import type { AccountProfile, PlanTier } from '../types';
import { formatRelativeTime, getPlanLabel, maskEmail } from '../utils/format';
import { CloseIcon, KeyIcon, SwitchIcon, TrashIcon, UploadIcon } from './Icons';
import { QuotaBar } from './QuotaBar';

interface AccountDetailDrawerProps {
  account: AccountProfile;
  isActive: boolean;
  maskEmails: boolean;
  lowThreshold: number;
  nowMs: number;
  onClose: () => void;
  onSwitch: (account: AccountProfile) => void;
  onImportQuota: (account: AccountProfile) => void;
  onUpdateMeta: (payload: {
    id: string;
    alias: string;
    email: string;
    planTier: PlanTier;
    tags: string[];
    notes: string;
  }) => Promise<void>;
  onDelete: (accountId: string) => Promise<void>;
}

const PLAN_OPTIONS: PlanTier[] = ['Ultra', 'Pro', 'Starter', 'Enterprise', 'API Key', 'Unknown'];

export const AccountDetailDrawer: React.FC<AccountDetailDrawerProps> = ({
  account,
  isActive,
  maskEmails,
  lowThreshold,
  nowMs,
  onClose,
  onSwitch,
  onImportQuota,
  onUpdateMeta,
  onDelete,
}) => {
  const [alias, setAlias] = useState(account.alias);
  const [email, setEmail] = useState(account.email);
  const [planTier, setPlanTier] = useState<PlanTier>(account.planTier);
  const [tagsRaw, setTagsRaw] = useState(account.tags.join(', '));
  const [notes, setNotes] = useState(account.notes);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateMeta({
        id: account.id,
        alias: alias.trim() || account.alias,
        email: email.trim() || account.email,
        planTier,
        tags: tagsRaw
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        notes: notes.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{account.alias}</h2>
            <div className="account-email mono" style={{ marginTop: 2 }}>
              {maskEmail(account.email, maskEmails)}
            </div>
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="关闭抽屉">
            <CloseIcon />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!account.hasCredential}
            onClick={() => onSwitch(account)}
            style={{ flex: 1 }}
          >
            <SwitchIcon /> {isActive ? '当前已生效（重新校验）' : '一键切换到此账号'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onImportQuota(account)}
          >
            <UploadIcon /> 导入快照
          </button>
        </div>

        <section className="surface-panel" style={{ padding: 14 }}>
          <div className="panel-header">
            <h3 className="panel-title">完整模型额度</h3>
            <span className="badge badge-tag tabular">
              {formatRelativeTime(account.quota?.capturedAt, nowMs)}
            </span>
          </div>

          {account.quota && account.quota.buckets.length > 0 ? (
            <div className="quota-list">
              {account.quota.buckets.map((b) => (
                <QuotaBar
                  key={b.id}
                  bucket={b}
                  nowMs={nowMs}
                  lowThreshold={lowThreshold}
                />
              ))}
            </div>
          ) : (
            <div className="quota-empty">暂无额度数据</div>
          )}

          {(account.quota?.credits || account.quota?.cost) && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                paddingTop: 8,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div className="kpi-label">AI Credits 余额</div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                  {typeof account.quota.credits?.balance === 'number'
                    ? `${account.quota.credits.balance} pts`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="kpi-label">最近会话估算</div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                  {account.quota.cost
                    ? `$${account.quota.cost.totalUsd.toFixed(2)}`
                    : '—'}
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="surface-panel" style={{ padding: 14 }}>
          <h3 className="panel-title">系统凭据信息</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>凭据状态</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                <KeyIcon size={13} />
                {account.hasCredential ? '已 DPAPI 加密存储' : '未捕获'}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>凭据槽 Target</span>
              <span className="mono">{account.credentialTarget ?? 'gemini:antigravity'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>SHA-256 指纹</span>
              <span className="mono">{account.credentialFingerprint ?? '—'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>当前套餐</span>
              <span>{getPlanLabel(account.planTier)}</span>
            </div>
          </div>
        </section>

        <form onSubmit={handleSave} className="surface-panel" style={{ padding: 14 }}>
          <h3 className="panel-title">编辑账号信息</h3>
          <div>
            <label className="field-label" htmlFor="ed-alias">别名</label>
            <input
              id="ed-alias"
              className="input"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="ed-email">邮箱</label>
            <input
              id="ed-email"
              className="input mono"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="ed-plan">套餐</label>
            <select
              id="ed-plan"
              className="select"
              value={planTier}
              onChange={(e) => setPlanTier(e.target.value as PlanTier)}
            >
              {PLAN_OPTIONS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="ed-tags">标签</label>
            <input
              id="ed-tags"
              className="input"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="ed-notes">备注</label>
            <input
              id="ed-notes"
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? '保存中…' : '保存修改'}
          </button>
        </form>

        <div style={{ marginTop: 'auto', paddingTop: 6 }}>
          {!confirmDelete ? (
            <button
              type="button"
              className="btn btn-danger"
              style={{ width: '100%' }}
              onClick={() => setConfirmDelete(true)}
            >
              <TrashIcon /> 从保险库移除此账号
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                onClick={() => setConfirmDelete(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                style={{ flex: 1 }}
                onClick={async () => {
                  await onDelete(account.id);
                  onClose();
                }}
              >
                确认删除
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
