export type PlanTier = 'Ultra' | 'Pro' | 'Starter' | 'Enterprise' | 'API Key' | 'Unknown';

export type QuotaWindow = '5h' | 'weekly' | 'other';

export type ModelFamily = 'gemini' | 'claude_gpt' | 'argon' | 'other';

export interface QuotaBucket {
  id: string;
  label: string;
  family: ModelFamily;
  window: QuotaWindow;
  /** 0.0 to 1.0 remaining ratio */
  remainingFraction: number;
  /** Optional raw remaining amount if reported instead of fraction */
  remainingAmount?: number;
  /** ISO-8601 timestamp when the bucket resets */
  resetTime?: string;
  /** Seconds until reset at capture time */
  resetInSeconds?: number;
  disabled?: boolean;
}

export interface CreditsSummary {
  balance?: number;
  usedThisCycle?: number;
  unit?: string;
  useG1Credits?: boolean;
  updatedAt?: string;
}

export interface SessionCostSummary {
  totalUsd: number;
  subagentUsd: number;
  estimated: boolean;
  modelName?: string;
  updatedAt: string;
}

export interface QuotaSnapshot {
  source: 'statusline' | 'usage_json' | 'credits_json' | 'manual';
  capturedAt: string;
  email?: string;
  planTier?: PlanTier;
  cliVersion?: string;
  buckets: QuotaBucket[];
  credits?: CreditsSummary;
  cost?: SessionCostSummary;
}

export interface QuotaHistoryPoint {
  capturedAt: string;
  gemini5h?: number;
  geminiWeekly?: number;
  thirdParty5h?: number;
  thirdPartyWeekly?: number;
  argonWeekly?: number;
}

export interface AccountProfile {
  id: string;
  alias: string;
  email: string;
  planTier: PlanTier;
  tags: string[];
  notes: string;
  /** Whether a real OS keyring credential blob is encrypted & stored in the local vault */
  hasCredential: boolean;
  /** Target name in Windows Credential Manager (e.g. "gemini:antigravity") */
  credentialTarget?: string;
  credentialUserName?: string;
  /** Short SHA-256 fingerprint (16 hex chars) of raw credential blob for active-slot matching */
  credentialFingerprint?: string;
  createdAt: string;
  updatedAt: string;
  lastSwitchedAt?: string;
  quota?: QuotaSnapshot;
  history: QuotaHistoryPoint[];
}

export interface SystemCredentialSummary {
  platform: NodeJS.Platform;
  targetName: string;
  userName?: string;
  exists: boolean;
  fingerprint?: string;
  detectedEmail?: string;
  byteLength?: number;
  error?: string;
}

export interface DiscoveredCredentialTarget {
  targetName: string;
  userName?: string;
  byteLength: number;
  detectedEmail?: string;
}

export interface StatusLineHookStatus {
  installed: boolean;
  settingsPath: string;
  bridgeScriptPath: string;
  telemetryDir: string;
  currentCommand?: string;
  previousCommand?: string;
  stackWithDefault?: boolean;
  lastTelemetryAt?: string;
  lastTelemetryEmail?: string;
}

export interface DetectedClientInfo {
  agyCliInstalled: boolean;
  agyCliPath?: string;
  agyCliVersion?: string;
  antigravityAppInstalled: boolean;
  antigravityAppPath?: string;
  runningAgyProcesses: number;
  runningAppProcesses: number;
  platform: NodeJS.Platform;
}

export interface AppSettings {
  theme: 'system' | 'light' | 'dark';
  credentialTarget: string;
  credentialUserName: string;
  maskEmails: boolean;
  demoMode: boolean;
  lowQuotaThreshold: number;
}

export interface DashboardBootstrapState {
  isElectron: boolean;
  platform: NodeJS.Platform;
  encryptionBackend: string;
  accounts: AccountProfile[];
  activeAccountId: string | null;
  systemCredential: SystemCredentialSummary;
  hookStatus: StatusLineHookStatus;
  clientInfo: DetectedClientInfo;
  settings: AppSettings;
}

export interface SwitchAccountResult {
  ok: boolean;
  accountId: string;
  verifiedFingerprint?: string;
  backupCreated: boolean;
  message: string;
  runningProcessesWarning?: boolean;
}
