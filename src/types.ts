export type {
  AccountProfile,
  AppSettings,
  CreditsSummary,
  DashboardBootstrapState,
  DetectedClientInfo,
  DiscoveredCredentialTarget,
  ModelFamily,
  PlanTier,
  QuotaBucket,
  QuotaHistoryPoint,
  QuotaSnapshot,
  QuotaWindow,
  SessionCostSummary,
  StatusLineHookStatus,
  SwitchAccountResult,
  SystemCredentialSummary,
} from '../electron/services/types';

import type { AntigravityDeckAPI } from '../electron/preload';

export type { AntigravityDeckAPI };

declare global {
  interface Window {
    antigravityDeck?: AntigravityDeckAPI;
  }
}
