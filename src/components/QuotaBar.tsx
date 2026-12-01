import React from 'react';
import type { QuotaBucket } from '../types';
import { formatCountdown, formatPercent, getQuotaHealth } from '../utils/format';

interface QuotaBarProps {
  bucket: QuotaBucket;
  nowMs: number;
  lowThreshold: number;
  compact?: boolean;
}

export const QuotaBar: React.FC<QuotaBarProps> = ({
  bucket,
  nowMs,
  lowThreshold,
  compact = false,
}) => {
  const health = getQuotaHealth(bucket.remainingFraction, lowThreshold);
  const pctWidth = Math.max(0, Math.min(100, bucket.remainingFraction * 100));

  return (
    <div className="quota-row">
      <div className="quota-row-top">
        <span className="quota-label">{bucket.label}</span>
        <div className="quota-values">
          {!compact && (
            <span className="quota-reset tabular">
              {bucket.disabled
                ? '已停用'
                : formatCountdown(bucket.resetTime, bucket.resetInSeconds, nowMs)}
            </span>
          )}
          <span
            className={`quota-pct tabular ${bucket.disabled ? '' : health}`}
            title={`精确比例: ${bucket.remainingFraction.toFixed(4)}`}
          >
            {bucket.disabled ? '—' : formatPercent(bucket.remainingFraction)}
          </span>
        </div>
      </div>
      <div className="quota-track" role="progressbar" aria-valuenow={Math.round(pctWidth)} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={`quota-fill ${health}`}
          style={{ width: `${bucket.disabled ? 0 : pctWidth}%` }}
        />
      </div>
      {compact && !bucket.disabled && (bucket.resetTime || bucket.resetInSeconds) && (
        <div className="quota-reset tabular" style={{ textAlign: 'right', fontSize: 11 }}>
          {formatCountdown(bucket.resetTime, bucket.resetInSeconds, nowMs)}
        </div>
      )}
    </div>
  );
};
