import React, { useMemo, useState } from 'react';
import { parseOfficialQuotaPayload } from '../../electron/services/quotaParser';
import type { AccountProfile } from '../types';
import { formatPercent } from '../utils/format';
import { CheckIcon, CloseIcon, CopyIcon, UploadIcon } from './Icons';

interface ImportQuotaModalProps {
  accounts: AccountProfile[];
  initialAccountId?: string;
  onClose: () => void;
  onImport: (payload: { accountId?: string; rawJson: string }) => Promise<void>;
  onPickFile: () => Promise<string | null>;
  onCopy: (text: string, label: string) => void;
}

const USAGE_CMD = 'agy -p "/usage" --output-format json';
const CREDITS_CMD = 'agy -p "/credits" --output-format json';

export const ImportQuotaModal: React.FC<ImportQuotaModalProps> = ({
  accounts,
  initialAccountId,
  onClose,
  onImport,
  onPickFile,
  onCopy,
}) => {
  const [accountId, setAccountId] = useState<string>(initialAccountId ?? '');
  const [rawJson, setRawJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => {
    if (!rawJson.trim()) return null;
    try {
      return { ok: true as const, data: parseOfficialQuotaPayload(rawJson) };
    } catch (err) {
      return { ok: false as const, message: err instanceof Error ? err.message : String(err) };
    }
  }, [rawJson]);

  const handlePickFile = async () => {
    const content = await onPickFile();
    if (content) setRawJson(content);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onImport({
        accountId: accountId || undefined,
        rawJson,
      });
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
          <h2 className="modal-title">导入官方额度快照（JSON）</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="关闭">
            <CloseIcon />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="callout callout-info">
            <div>
              <strong>官方合规模式（零风控）：</strong>你可以在自己的终端运行以下官方 CLI 命令，将输出的 JSON 直接粘贴到下方或保存为文件导入。软件绝不在后台自动轮询 Google 接口。
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="cmd-box">
              <span className="cmd-text">{USAGE_CMD}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onCopy(USAGE_CMD, '额度查询命令')}
              >
                <CopyIcon /> 复制
              </button>
            </div>
            <div className="cmd-box">
              <span className="cmd-text">{CREDITS_CMD}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onCopy(CREDITS_CMD, 'AI Credits 查询命令')}
              >
                <CopyIcon /> 复制
              </button>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="imp-account">
              归属账号
            </label>
            <select
              id="imp-account"
              className="select"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="">自动匹配（按 JSON 内 email 字段或当前生效账号）</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.alias} ({a.email})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
              <label className="field-label" htmlFor="imp-json" style={{ marginBottom: 0 }}>
                粘贴 JSON 输出（支持 /usage、/credits 或 statusLine 格式）
              </label>
              <button type="button" className="btn btn-sm" onClick={handlePickFile}>
                <UploadIcon size={13} /> 从文件导入
              </button>
            </div>
            <textarea
              id="imp-json"
              className="textarea mono"
              placeholder='例如：{"email":"dev@gmail.com","plan_tier":"Pro","quota":{"gemini-5h":{"remaining_fraction":0.85}}}'
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
            />
          </div>

          {preview && preview.ok && (
            <div className="callout callout-ok">
              <CheckIcon size={16} />
              <div>
                <strong>解析预览成功：</strong>
                识别到 {preview.data.buckets.length} 个额度桶
                {preview.data.planTier && preview.data.planTier !== 'Unknown'
                  ? ` · 套餐 ${preview.data.planTier}`
                  : ''}
                {typeof preview.data.credits?.balance === 'number'
                  ? ` · 积分余额 ${preview.data.credits.balance}`
                  : ''}
                {preview.data.buckets.length > 0 && (
                  <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {preview.data.buckets.map((b) => (
                      <span key={b.id} className="badge badge-tag mono">
                        {b.id}: {formatPercent(b.remainingFraction)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {preview && !preview.ok && (
            <div className="callout callout-warn" style={{ color: 'var(--health-crit)' }}>
              {preview.message}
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
              disabled={busy || !preview?.ok}
            >
              {busy ? '导入中…' : '确认更新额度'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
