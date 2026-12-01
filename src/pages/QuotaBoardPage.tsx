import React, { useMemo } from 'react';
import { SwitchIcon, UploadIcon } from '../components/Icons';
import type { AccountProfile, DashboardBootstrapState, QuotaBucket } from '../types';
import {
  computeAccountHeadroom,
  findPrimaryBucket,
  formatCountdown,
  formatPercent,
  getPlanLabel,
  getQuotaHealth,
  maskEmail,
} from '../utils/format';

interface QuotaBoardPageProps {
  state: DashboardBootstrapState;
  nowMs: number;
  switchingId: string | null;
  onSwitch: (account: AccountProfile) => void;
  onOpenImport: (account?: AccountProfile) => void;
}

export const QuotaBoardPage: React.FC<QuotaBoardPageProps> = ({
  state,
  nowMs,
  switchingId,
  onSwitch,
  onOpenImport,
}) => {
  const stats = useMemo(() => {
    const switchable = state.accounts.filter((a) => a.hasCredential).length;
    const totalCredits = state.accounts.reduce(
      (sum, a) => sum + (a.quota?.credits?.balance ?? 0),
      0
    );
    let bestAccount: AccountProfile | null = null;
    let bestScore = -1;
    for (const acc of state.accounts) {
      if (!acc.hasCredential) continue;
      const score = computeAccountHeadroom(acc);
      if (score !== null && score > bestScore) {
        bestScore = score;
        bestAccount = acc;
      }
    }
    return { switchable, totalCredits, bestAccount, bestScore };
  }, [state.accounts]);

  const resetSchedule = useMemo(() => {
    const items: Array<{
      account: AccountProfile;
      bucket: QuotaBucket;
      resetMs: number;
    }> = [];
    for (const acc of state.accounts) {
      for (const b of acc.quota?.buckets ?? []) {
        if (b.disabled || !b.resetTime) continue;
        const ts = Date.parse(b.resetTime);
        if (!Number.isNaN(ts) && ts > nowMs) {
          items.push({ account: acc, bucket: b, resetMs: ts });
        }
      }
    }
    return items.sort((a, b) => a.resetMs - b.resetMs).slice(0, 8);
  }, [state.accounts, nowMs]);

  const renderCell = (bucket?: QuotaBucket) => {
    if (!bucket) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
    const health = getQuotaHealth(bucket.remainingFraction, state.settings.lowQuotaThreshold);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className={`quota-pct mono ${health}`}>
          {formatPercent(bucket.remainingFraction)}
        </span>
        <span className="quota-reset tabular" style={{ fontSize: 11 }}>
          {formatCountdown(bucket.resetTime, bucket.resetInSeconds, nowMs)}
        </span>
      </div>
    );
  };

  return (
    <div className="page-container">
      <header className="page-header">
        <div>
          <h1 className="page-title">多账号额度对比看板</h1>
          <p className="page-subtitle">
            横向对比所有账号的 5 小时滚动窗口、周额度与 AI Credits 余额，一眼找到余量最充足的账号
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => onOpenImport(undefined)}>
            <UploadIcon /> 导入额度快照
          </button>
        </div>
      </header>

      <section className="kpi-strip">
        <div className="kpi-box">
          <span className="kpi-label">已管理账号</span>
          <span className="kpi-value tabular">{state.accounts.length}</span>
          <span className="kpi-sub">其中 {stats.switchable} 个支持一键切换</span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">余量最充足推荐</span>
          <span className="kpi-value" style={{ fontSize: 18 }}>
            {stats.bestAccount ? stats.bestAccount.alias : '暂无数据'}
          </span>
          <span className="kpi-sub tabular">
            {stats.bestScore >= 0 ? `综合剩余 ${stats.bestScore}%` : '同步额度后自动推荐'}
          </span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">AI Credits 汇总</span>
          <span className="kpi-value mono">{stats.totalCredits.toLocaleString()}</span>
          <span className="kpi-sub">全部账号已记录积分余额</span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">低额度提醒阈值</span>
          <span className="kpi-value mono">{state.settings.lowQuotaThreshold}%</span>
          <span className="kpi-sub">可在「设置」中自定义告警线</span>
        </div>
      </section>

      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">全账号额度矩阵</h2>
            <p className="panel-desc">按模型组与重置周期展示实时余量</p>
          </div>
        </div>

        {state.accounts.length === 0 ? (
          <div className="quota-empty">暂无账号数据，请先添加账号或导入额度快照。</div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>账号</th>
                  <th>套餐</th>
                  <th>Gemini 5h</th>
                  <th>Gemini 周额</th>
                  <th>Claude/GPT 5h</th>
                  <th>Claude/GPT 周额</th>
                  <th>Argon 周额</th>
                  <th>AI Credits</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {state.accounts.map((acc) => {
                  const isActive = acc.id === state.activeAccountId;
                  const b = acc.quota?.buckets;
                  return (
                    <tr key={acc.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {acc.alias}{' '}
                          {isActive && <span className="badge badge-active">当前</span>}
                        </div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {maskEmail(acc.email, state.settings.maskEmails)}
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-tag">{getPlanLabel(acc.planTier)}</span>
                      </td>
                      <td>{renderCell(findPrimaryBucket(b, 'gemini', '5h'))}</td>
                      <td>{renderCell(findPrimaryBucket(b, 'gemini', 'weekly'))}</td>
                      <td>{renderCell(findPrimaryBucket(b, 'claude_gpt', '5h'))}</td>
                      <td>{renderCell(findPrimaryBucket(b, 'claude_gpt', 'weekly'))}</td>
                      <td>{renderCell(findPrimaryBucket(b, 'argon', 'weekly'))}</td>
                      <td className="mono">
                        {typeof acc.quota?.credits?.balance === 'number'
                          ? acc.quota.credits.balance
                          : '—'}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${isActive ? 'btn-soft' : 'btn-primary'}`}
                          disabled={!acc.hasCredential || switchingId === acc.id}
                          onClick={() => onSwitch(acc)}
                        >
                          <SwitchIcon size={12} /> {isActive ? '当前' : '切换'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="surface-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">即将重置的额度窗口</h2>
            <p className="panel-desc">按距离重置时间由近到远排序，方便规划切换节奏</p>
          </div>
        </div>

        {resetSchedule.length === 0 ? (
          <div className="quota-empty">暂无包含重置时间戳的额度记录。</div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>账号</th>
                  <th>模型额度桶</th>
                  <th>当前剩余</th>
                  <th>预计重置倒计时</th>
                  <th>重置时刻</th>
                </tr>
              </thead>
              <tbody>
                {resetSchedule.map(({ account, bucket, resetMs }) => (
                  <tr key={`${account.id}-${bucket.id}`}>
                    <td style={{ fontWeight: 600 }}>{account.alias}</td>
                    <td>{bucket.label}</td>
                    <td className="mono">{formatPercent(bucket.remainingFraction)}</td>
                    <td className="mono" style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>
                      {formatCountdown(bucket.resetTime, bucket.resetInSeconds, nowMs)}
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {new Date(resetMs).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
