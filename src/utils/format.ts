import type { AccountProfile, PlanTier, QuotaBucket } from '../types';

export function formatPercent(fraction: number): string {
  const pct = Math.max(0, Math.min(100, fraction * 100));
  if (pct === 100 || pct === 0) return `${Math.round(pct)}%`;
  return `${pct.toFixed(1)}%`;
}

export function getQuotaHealth(
  fraction: number,
  lowThresholdPercent = 20
): 'healthy' | 'warn' | 'critical' {
  const pct = fraction * 100;
  if (pct <= Math.max(5, lowThresholdPercent / 2)) return 'critical';
  if (pct <= lowThresholdPercent) return 'warn';
  return 'healthy';
}

export function formatCountdown(
  resetTime?: string,
  fallbackSeconds?: number,
  nowMs = Date.now()
): string {
  let diffSec: number | null = null;
  if (resetTime) {
    const target = Date.parse(resetTime);
    if (!Number.isNaN(target)) {
      diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
    }
  } else if (typeof fallbackSeconds === 'number' && fallbackSeconds > 0) {
    diffSec = Math.floor(fallbackSeconds);
  }

  if (diffSec === null) return '重置时间未知';
  if (diffSec <= 0) return '即将刷新';

  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;

  if (days > 0) {
    return `${days}天 ${hours}小时后重置`;
  }
  if (hours > 0) {
    return `${hours}小时 ${String(minutes).padStart(2, '0')}分后重置`;
  }
  return `${minutes}分 ${String(seconds).padStart(2, '0')}秒后重置`;
}

export function formatRelativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return '尚未同步';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '尚未同步';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  return `${days} 天前`;
}

export function maskEmail(email: string, shouldMask: boolean): string {
  if (!shouldMask) return email;
  const idx = email.indexOf('@');
  if (idx <= 1) return email;
  const local = email.slice(0, idx);
  const domain = email.slice(idx);
  const keep = Math.min(2, local.length);
  return `${local.slice(0, keep)}***${domain}`;
}

export function getPlanLabel(tier: PlanTier): string {
  switch (tier) {
    case 'Ultra':
      return 'AI Ultra';
    case 'Pro':
      return 'AI Pro';
    case 'Enterprise':
      return 'Enterprise';
    case 'Starter':
      return 'Starter';
    case 'API Key':
      return 'API Key';
    default:
      return '未识别套餐';
  }
}

export function findPrimaryBucket(
  buckets: QuotaBucket[] | undefined,
  family: QuotaBucket['family'],
  window: QuotaBucket['window']
): QuotaBucket | undefined {
  return buckets?.find((b) => b.family === family && b.window === window);
}

/**
 * Computes an account's overall readiness score (0..100) based on its most constrained
 * primary Gemini / Claude-GPT quota buckets.
 */
export function computeAccountHeadroom(account: AccountProfile): number | null {
  const buckets = account.quota?.buckets;
  if (!buckets || buckets.length === 0) return null;
  const valid = buckets.filter((b) => !b.disabled);
  if (valid.length === 0) return 0;
  const avg = valid.reduce((sum, b) => sum + b.remainingFraction, 0) / valid.length;
  return Math.round(avg * 100);
}
