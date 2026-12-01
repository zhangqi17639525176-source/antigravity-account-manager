import React, { useMemo, useState } from 'react';
import { AccountCard } from '../components/AccountCard';
import {
  KeyIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  UploadIcon,
} from '../components/Icons';
import type { AccountProfile, DashboardBootstrapState } from '../types';
import {
  computeAccountHeadroom,
  findPrimaryBucket,
  formatPercent,
  getPlanLabel,
  maskEmail,
} from '../utils/format';

interface AccountsPageProps {
  state: DashboardBootstrapState;
  nowMs: number;
  switchingId: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenAdd: () => void;
  onOpenImport: (account?: AccountProfile) => void;
  onSwitch: (account: AccountProfile) => void;
  onInspect: (account: AccountProfile) => void;
  onToggleDemoMode: () => void;
}

type FilterKey = 'all' | 'switchable' | 'low' | 'Ultra' | 'Pro';
type SortKey = 'active' | 'headroom' | 'updated';

export const AccountsPage: React.FC<AccountsPageProps> = ({
  state,
  nowMs,
  switchingId,
  refreshing,
  onRefresh,
  onOpenAdd,
  onOpenImport,
  onSwitch,
  onInspect,
  onToggleDemoMode,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortBy, setSortBy] = useState<SortKey>('active');

  const activeAccount = useMemo(
    () => state.accounts.find((a) => a.id === state.activeAccountId) ?? null,
    [state.accounts, state.activeAccountId]
  );

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = state.accounts.filter((acc) => {
      if (q) {
        const hay = `${acc.alias} ${acc.email} ${acc.notes} ${acc.tags.join(' ')} ${acc.planTier}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'switchable' && !acc.hasCredential) return false;
      if (filter === 'Ultra' && acc.planTier !== 'Ultra') return false;
      if (filter === 'Pro' && acc.planTier !== 'Pro') return false;
      if (filter === 'low') {
        const buckets = acc.quota?.buckets ?? [];
        const hasLow = buckets.some(
          (b) => !b.disabled && b.remainingFraction * 100 <= state.settings.lowQuotaThreshold
        );
        if (!hasLow) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (sortBy === 'active') {
        if (a.id === state.activeAccountId) return -1;
        if (b.id === state.activeAccountId) return 1;
      }
      if (sortBy === 'headroom') {
        const ha = computeAccountHeadroom(a) ?? -1;
        const hb = computeAccountHeadroom(b) ?? -1;
        if (hb !== ha) return hb - ha;
      }
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
  }, [state.accounts, state.activeAccountId, state.settings.lowQuotaThreshold, query, filter, sortBy]);

  const activeGem5h = findPrimaryBucket(activeAccount?.quota?.buckets, 'gemini', '5h');
  const activeGemWk = findPrimaryBucket(activeAccount?.quota?.buckets, 'gemini', 'weekly');
  const active3p5h = findPrimaryBucket(activeAccount?.quota?.buckets, 'claude_gpt', '5h');

  return (
    <div className="page-container">
      <header className="page-header">
        <div>
          <h1 className="page-title">账号管理与快速切换</h1>
          <p className="page-subtitle">
            通过本地 DPAPI 加密保险库安全管理多个 Antigravity 账号，切换时自动回读校验凭据完整性
          </p>
        </div>

        <div className="page-actions">
          <button type="button" className="btn" onClick={onRefresh} disabled={refreshing}>
            <RefreshIcon /> {refreshing ? '刷新中…' : '刷新系统状态'}
          </button>
          <button type="button" className="btn" onClick={() => onOpenImport(undefined)}>
            <UploadIcon /> 导入额度快照
          </button>
          <button type="button" className="btn btn-primary" onClick={onOpenAdd}>
            <PlusIcon /> 捕获 / 添加账号
          </button>
        </div>
      </header>

      {/* Active Windows Credential Slot Banner */}
      <section className="slot-banner">
        <div className="slot-banner-main">
          <div className="slot-avatar">
            {activeAccount ? activeAccount.alias.slice(0, 1).toUpperCase() : 'AG'}
          </div>
          <div className="slot-meta">
            <div className="slot-overline">
              <KeyIcon size={12} />
              <span>
                当前系统凭据槽：<span className="mono">{state.systemCredential.targetName}</span>
              </span>
              {state.systemCredential.exists ? (
                <span className="badge badge-active">已就绪</span>
              ) : (
                <span className="badge badge-warn">未检测到已登录凭据</span>
              )}
            </div>

            <div className="slot-title-row">
              <span className="slot-name">
                {activeAccount
                  ? activeAccount.alias
                  : state.systemCredential.exists
                    ? '检测到未归档的系统账号'
                    : '暂无生效账号'}
              </span>
              {activeAccount && (
                <span className="badge badge-tag">{getPlanLabel(activeAccount.planTier)}</span>
              )}
              {state.systemCredential.fingerprint && (
                <span className="badge badge-tag mono">
                  #{state.systemCredential.fingerprint.slice(0, 8)}
                </span>
              )}
            </div>

            <div className="slot-email mono">
              {activeAccount
                ? maskEmail(activeAccount.email, state.settings.maskEmails)
                : state.systemCredential.detectedEmail
                  ? maskEmail(state.systemCredential.detectedEmail, state.settings.maskEmails)
                  : '在终端运行 agy 登录后，点击右上角「捕获 / 添加账号」即可归档'}
            </div>
          </div>
        </div>

        <div className="slot-metrics">
          <div className="slot-stat">
            <span className="slot-stat-label">Gemini 5h</span>
            <span className="slot-stat-value mono">
              {activeGem5h ? formatPercent(activeGem5h.remainingFraction) : '—'}
            </span>
          </div>
          <div className="slot-stat">
            <span className="slot-stat-label">Gemini 周额</span>
            <span className="slot-stat-value mono">
              {activeGemWk ? formatPercent(activeGemWk.remainingFraction) : '—'}
            </span>
          </div>
          <div className="slot-stat">
            <span className="slot-stat-label">Claude/GPT 5h</span>
            <span className="slot-stat-value mono">
              {active3p5h ? formatPercent(active3p5h.remainingFraction) : '—'}
            </span>
          </div>
          {!activeAccount && state.systemCredential.exists && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAdd}>
              立即捕获归档
            </button>
          )}
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      {state.accounts.length > 0 && (
        <div className="toolbar-row">
          <div className="search-box">
            <SearchIcon />
            <input
              type="search"
              className="input"
              placeholder="搜索别名、邮箱、标签或备注…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="filter-pills">
            {(
              [
                ['all', `全部 (${state.accounts.length})`],
                ['switchable', '可切换'],
                ['Ultra', 'Ultra'],
                ['Pro', 'Pro'],
                ['low', '低额度告警'],
              ] as [FilterKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`pill-btn ${filter === key ? 'active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}

            <select
              aria-label="排序方式"
              className="select"
              style={{ width: 'auto', height: 30, padding: '0 10px', fontSize: 12.5 }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
            >
              <option value="active">当前生效优先</option>
              <option value="headroom">剩余额度最高</option>
              <option value="updated">最近同步优先</option>
            </select>
          </div>
        </div>
      )}

      {/* Account Grid or Empty State */}
      {state.accounts.length === 0 ? (
        <section className="empty-state">
          <ShieldIcon size={30} />
          <h3>你的本地加密账号库还是空的</h3>
          <p>
            先在 Windows 终端使用 <code>agy</code> 或打开 Antigravity 客户端登录你的 Google
            账号，然后点击下方「捕获当前系统凭据」即可将其加密保存。后续登录其他账号再次捕获，即可随时一键切换。
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={onOpenAdd}>
              <PlusIcon /> 捕获当前系统账号
            </button>
            <button type="button" className="btn" onClick={onToggleDemoMode}>
              开启演示数据预览界面
            </button>
          </div>
        </section>
      ) : filteredAccounts.length === 0 ? (
        <section className="empty-state">
          <h3>没有匹配的账号</h3>
          <p>试试清空搜索关键字或切换筛选条件。</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            重置筛选
          </button>
        </section>
      ) : (
        <section className="accounts-grid">
          {filteredAccounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              isActive={account.id === state.activeAccountId}
              isSwitching={switchingId === account.id}
              maskEmails={state.settings.maskEmails}
              lowThreshold={state.settings.lowQuotaThreshold}
              nowMs={nowMs}
              onSwitch={onSwitch}
              onImportQuota={(acc) => onOpenImport(acc)}
              onInspect={onInspect}
            />
          ))}
        </section>
      )}
    </div>
  );
};
