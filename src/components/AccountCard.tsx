import React from 'react';
import type { AccountProfile } from '../types';
import {
  formatRelativeTime,
  getPlanLabel,
  maskEmail,
} from '../utils/format';
import { CheckIcon, KeyIcon, SwitchIcon, UploadIcon } from './Icons';
import { QuotaBar } from './QuotaBar';

interface AccountCardProps {
  account: AccountProfile;
  isActive: boolean;
  isSwitching: boolean;
  maskEmails: boolean;
  lowThreshold: number;
  nowMs: number;
  onSwitch: (account: AccountProfile) => void;
  onImportQuota: (account: AccountProfile) => void;
  onInspect: (account: AccountProfile) => void;
}

function planBadgeClass(tier: AccountProfile['planTier']): string {
  if (tier === 'Ultra' || tier === 'Enterprise') return 'badge badge-plan-ultra';
  if (tier === 'Pro') return 'badge badge-plan-pro';
  return 'badge badge-plan-starter';
}

export const AccountCard: React.FC<AccountCardProps> = ({
  account,
  isActive,
  isSwitching,
  maskEmails,
  lowThreshold,
  nowMs,
  onSwitch,
  onImportQuota,
  onInspect,
}) => {
  const buckets = account.quota?.buckets ?? [];
  const visibleBuckets = buckets.slice(0, 4);
  const extraCount = Math.max(0, buckets.length - visibleBuckets.length);

  return (
    <article className={`account-card ${isActive ? 'is-active' : ''}`}>
      <div className="account-card-head">
        <div className="account-identity">
          <div className="account-name-row">
            <h3 className="account-alias">{account.alias}</h3>
            {isActive && (
              <span className="badge badge-active">
                <CheckIcon size={11} /> 当前生效
              </span>
            )}
            <span className={planBadgeClass(account.planTier)}>
              {getPlanLabel(account.planTier)}
            </span>
          </div>
          <div className="account-email mono" title={maskEmail(account.email, maskEmails)}>
            {maskEmail(account.email, maskEmails)}
          </div>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onInspect(account)}
        >
          详情
        </button>
      </div>

      {(account.tags.length > 0 || !account.hasCredential) && (
        <div className="account-tags">
          {!account.hasCredential && (
            <span className="badge badge-warn">仅额度记录 · 未绑凭据</span>
          )}
          {account.hasCredential && (
            <span className="badge badge-tag mono" title={`凭据指纹: ${account.credentialFingerprint ?? 'N/A'}`}>
              <KeyIcon size={11} /> 凭据已加密
            </span>
          )}
          {account.tags.map((tag) => (
            <span key={tag} className="badge badge-tag">
              {tag}
            </span>
          ))}
        </div>
      )}

      {visibleBuckets.length > 0 ? (
        <div className="quota-list">
          {visibleBuckets.map((bucket) => (
            <QuotaBar
              key={bucket.id}
              bucket={bucket}
              nowMs={nowMs}
              lowThreshold={lowThreshold}
            />
          ))}
          {extraCount > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => onInspect(account)}
            >
              还有 {extraCount} 个模型额度桶，点击查看全部
            </button>
          )}
        </div>
      ) : (
        <div className="quota-empty">
          暂无额度快照。开启 <code>statusLine</code> 自动同步，或点击下方「导入额度」。
        </div>
      )}

      <div className="account-card-foot">
        <div className="account-sync-meta tabular">
          <span>更新：{formatRelativeTime(account.quota?.capturedAt, nowMs)}</span>
          {typeof account.quota?.credits?.balance === 'number' && (
            <span>· 积分 {account.quota.credits.balance}</span>
          )}
        </div>

        <div className="account-card-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onImportQuota(account)}
            title="导入 /usage 或 statusLine JSON 额度快照"
          >
            <UploadIcon size={13} /> 导入额度
          </button>

          <button
            type="button"
            className={`btn btn-sm ${isActive ? 'btn-soft' : 'btn-primary'}`}
            disabled={!account.hasCredential || isSwitching}
            onClick={() => onSwitch(account)}
            title={
              !account.hasCredential
                ? '该账号未绑定系统凭据，请先在客户端登录并捕获'
                : isActive
                  ? '重新写入并校验系统凭据'
                  : '一键写入 Windows 凭据管理器并切换到此账号'
            }
          >
            <SwitchIcon size={13} />
            {isSwitching ? '切换中…' : isActive ? '重校验' : '切换账号'}
          </button>
        </div>
      </div>
    </article>
  );
};
