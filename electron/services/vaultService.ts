import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountProfile, AppSettings, QuotaSnapshot } from './types';
import { DEFAULT_CREDENTIAL_TARGET, DEFAULT_CREDENTIAL_USER } from './keyringAdapter';
import { mergeQuotaSnapshots, snapshotToHistoryPoint } from './quotaParser';

export interface SecretCipher {
  backendName: string;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export interface StoredCredentialSecret {
  targetName: string;
  userName: string;
  blobBase64: string;
  persist?: number;
  capturedAt: string;
}

interface VaultStateFile {
  version: number;
  activeAccountId: string | null;
  accounts: AccountProfile[];
  settings: AppSettings;
}

interface VaultSecretsFile {
  version: number;
  backend: string;
  /** accountId -> base64 encrypted JSON string of StoredCredentialSecret */
  entries: Record<string, string>;
}

export interface EncryptedExportBundle {
  format: 'antigravity-deck-vault-v1';
  kdf: 'scrypt';
  cipher: 'aes-256-gcm';
  exportedAt: string;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  credentialTarget: DEFAULT_CREDENTIAL_TARGET,
  credentialUserName: DEFAULT_CREDENTIAL_USER,
  maskEmails: false,
  demoMode: false,
  lowQuotaThreshold: 20,
};

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

/**
 * Fallback AES-256-GCM cipher derived from local machine identity when Electron safeStorage
 * is unavailable (e.g., headless unit tests or Linux without libsecret).
 */
export function createMachineFallbackCipher(seedMaterial?: string): SecretCipher {
  const material =
    seedMaterial ??
    `antigravity-deck::${os.hostname()}::${os.userInfo().username}::${os.homedir()}`;
  const key = crypto.scryptSync(material, 'antigravity-deck-local-salt-v1', 32);

  return {
    backendName: 'AES-256-GCM (Local Machine Key)',
    encrypt(plaintext: string): string {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]).toString('base64');
    },
    decrypt(ciphertext: string): string {
      const raw = Buffer.from(ciphertext, 'base64');
      if (raw.length < 28) throw new Error('无效的加密数据');
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const enc = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    },
  };
}

/**
 * Encrypts a JSON payload with a user-chosen passphrase (scrypt + AES-256-GCM)
 * for portable cross-machine vault backups.
 */
export function encryptVaultBackup(payload: unknown, passphrase: string): EncryptedExportBundle {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('备份加密口令长度至少需要 6 位字符。');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    format: 'antigravity-deck-vault-v1',
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    exportedAt: new Date().toISOString(),
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: enc.toString('base64'),
  };
}

export function decryptVaultBackup<T = unknown>(
  bundle: EncryptedExportBundle,
  passphrase: string
): T {
  if (!bundle || bundle.format !== 'antigravity-deck-vault-v1') {
    throw new Error('不支持的备份文件格式（需要 antigravity-deck-vault-v1）。');
  }
  if (!passphrase) {
    throw new Error('请输入解密口令。');
  }
  const salt = Buffer.from(bundle.salt, 'base64');
  const iv = Buffer.from(bundle.iv, 'base64');
  const tag = Buffer.from(bundle.tag, 'base64');
  const ciphertext = Buffer.from(bundle.ciphertext, 'base64');
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    throw new Error('解密失败：口令错误或备份文件已损坏。');
  }
}

export class VaultService {
  private readonly statePath: string;
  private readonly secretsPath: string;
  private readonly cipher: SecretCipher;
  private state: VaultStateFile;
  private secrets: VaultSecretsFile;

  constructor(storageDir: string, cipher: SecretCipher) {
    this.statePath = path.join(storageDir, 'vault-state.json');
    this.secretsPath = path.join(storageDir, 'vault-secrets.json');
    this.cipher = cipher;
    this.state = this.loadState();
    this.secrets = this.loadSecrets();
  }

  public get encryptionBackend(): string {
    return this.cipher.backendName;
  }

  private loadState(): VaultStateFile {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<VaultStateFile>;
        return {
          version: 1,
          activeAccountId: parsed.activeAccountId ?? null,
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        };
      }
    } catch {
      // Fall back to fresh state if corrupted
    }
    return {
      version: 1,
      activeAccountId: null,
      accounts: [],
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  private loadSecrets(): VaultSecretsFile {
    try {
      if (fs.existsSync(this.secretsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.secretsPath, 'utf8')) as Partial<VaultSecretsFile>;
        return {
          version: 1,
          backend: parsed.backend ?? this.cipher.backendName,
          entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
        };
      }
    } catch {
      // ignore
    }
    return { version: 1, backend: this.cipher.backendName, entries: {} };
  }

  private saveState(): void {
    atomicWriteJson(this.statePath, this.state);
  }

  private saveSecrets(): void {
    this.secrets.backend = this.cipher.backendName;
    atomicWriteJson(this.secretsPath, this.secrets);
  }

  public getAccounts(): AccountProfile[] {
    return this.state.accounts;
  }

  public getAccount(id: string): AccountProfile | undefined {
    return this.state.accounts.find((a) => a.id === id);
  }

  public getActiveAccountId(): string | null {
    return this.state.activeAccountId;
  }

  public setActiveAccountId(id: string | null): void {
    this.state.activeAccountId = id;
    if (id) {
      const acc = this.getAccount(id);
      if (acc) {
        acc.lastSwitchedAt = new Date().toISOString();
      }
    }
    this.saveState();
  }

  public getSettings(): AppSettings {
    return { ...this.state.settings };
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.state.settings = { ...this.state.settings, ...patch };
    this.saveState();
    return this.getSettings();
  }

  public saveAccount(
    input: {
      id?: string;
      alias: string;
      email: string;
      planTier?: AccountProfile['planTier'];
      tags?: string[];
      notes?: string;
      credentialTarget?: string;
      credentialUserName?: string;
      credentialFingerprint?: string;
    },
    secret?: StoredCredentialSecret
  ): AccountProfile {
    const now = new Date().toISOString();
    let existing = input.id
      ? this.state.accounts.find((a) => a.id === input.id)
      : input.email
        ? this.state.accounts.find((a) => a.email.toLowerCase() === input.email.toLowerCase())
        : undefined;

    if (existing) {
      existing.alias = input.alias.trim() || existing.alias;
      existing.email = input.email.trim() || existing.email;
      if (input.planTier) existing.planTier = input.planTier;
      if (input.tags) existing.tags = input.tags;
      if (typeof input.notes === 'string') existing.notes = input.notes;
      if (input.credentialTarget) existing.credentialTarget = input.credentialTarget;
      if (input.credentialUserName) existing.credentialUserName = input.credentialUserName;
      if (input.credentialFingerprint) existing.credentialFingerprint = input.credentialFingerprint;
      if (secret) existing.hasCredential = true;
      existing.updatedAt = now;
    } else {
      existing = {
        id: input.id || crypto.randomUUID(),
        alias: input.alias.trim() || input.email.split('@')[0] || '未命名账号',
        email: input.email.trim(),
        planTier: input.planTier ?? 'Unknown',
        tags: input.tags ?? [],
        notes: input.notes ?? '',
        hasCredential: Boolean(secret),
        credentialTarget: input.credentialTarget ?? this.state.settings.credentialTarget,
        credentialUserName: input.credentialUserName ?? this.state.settings.credentialUserName,
        credentialFingerprint: input.credentialFingerprint,
        createdAt: now,
        updatedAt: now,
        history: [],
      };
      this.state.accounts.unshift(existing);
    }

    if (secret) {
      this.secrets.entries[existing.id] = this.cipher.encrypt(JSON.stringify(secret));
      this.saveSecrets();
    }

    this.saveState();
    return existing;
  }

  public getCredentialSecret(accountId: string): StoredCredentialSecret | null {
    const encrypted = this.secrets.entries[accountId];
    if (!encrypted) return null;
    const raw = this.cipher.decrypt(encrypted);
    return JSON.parse(raw) as StoredCredentialSecret;
  }

  public deleteAccount(accountId: string): boolean {
    const before = this.state.accounts.length;
    this.state.accounts = this.state.accounts.filter((a) => a.id !== accountId);
    if (this.state.activeAccountId === accountId) {
      this.state.activeAccountId = null;
    }
    if (this.secrets.entries[accountId]) {
      delete this.secrets.entries[accountId];
      this.saveSecrets();
    }
    this.saveState();
    return this.state.accounts.length < before;
  }

  public applyQuotaSnapshot(accountId: string, snapshot: QuotaSnapshot): AccountProfile | null {
    const acc = this.getAccount(accountId);
    if (!acc) return null;

    acc.quota = mergeQuotaSnapshots(acc.quota, snapshot);
    if (snapshot.planTier && snapshot.planTier !== 'Unknown') {
      acc.planTier = snapshot.planTier;
    }
    if (snapshot.email && (!acc.email || !acc.email.includes('@'))) {
      acc.email = snapshot.email;
    }
    acc.updatedAt = new Date().toISOString();

    const point = snapshotToHistoryPoint(acc.quota);
    if (point) {
      const last = acc.history[acc.history.length - 1];
      const shouldAppend =
        !last ||
        Date.parse(point.capturedAt) - Date.parse(last.capturedAt) >= 60_000 ||
        last.gemini5h !== point.gemini5h ||
        last.geminiWeekly !== point.geminiWeekly ||
        last.thirdParty5h !== point.thirdParty5h ||
        last.thirdPartyWeekly !== point.thirdPartyWeekly;
      if (shouldAppend) {
        acc.history.push(point);
        if (acc.history.length > 60) {
          acc.history = acc.history.slice(-60);
        }
      }
    }

    this.saveState();
    return acc;
  }

  /**
   * Matches incoming passive statusLine telemetry by email (or falls back to active account)
   * and updates its quota snapshot.
   */
  public ingestTelemetrySnapshot(snapshot: QuotaSnapshot): AccountProfile | null {
    let target: AccountProfile | undefined;
    if (snapshot.email) {
      target = this.state.accounts.find(
        (a) => a.email.toLowerCase() === snapshot.email!.toLowerCase()
      );
    }
    if (!target && this.state.activeAccountId) {
      target = this.getAccount(this.state.activeAccountId);
    }
    if (!target && snapshot.email) {
      // Auto-register a read-only quota entry so the user sees telemetry immediately
      target = this.saveAccount({
        alias: snapshot.email.split('@')[0],
        email: snapshot.email,
        planTier: snapshot.planTier ?? 'Unknown',
        tags: ['自动同步'],
      });
    }
    if (!target) return null;
    return this.applyQuotaSnapshot(target.id, snapshot);
  }

  public syncActiveByFingerprint(fingerprint?: string): string | null {
    if (!fingerprint) return this.state.activeAccountId;
    const matched = this.state.accounts.find((a) => a.credentialFingerprint === fingerprint);
    if (matched) {
      this.state.activeAccountId = matched.id;
      this.saveState();
      return matched.id;
    }
    return this.state.activeAccountId;
  }

  public exportEncrypted(passphrase: string): EncryptedExportBundle {
    const plainSecrets: Record<string, StoredCredentialSecret> = {};
    for (const acc of this.state.accounts) {
      try {
        const s = this.getCredentialSecret(acc.id);
        if (s) plainSecrets[acc.id] = s;
      } catch {
        // skip undecryptable entries
      }
    }
    return encryptVaultBackup(
      {
        accounts: this.state.accounts,
        settings: this.state.settings,
        secrets: plainSecrets,
      },
      passphrase
    );
  }

  public importEncrypted(
    bundle: EncryptedExportBundle,
    passphrase: string
  ): { importedCount: number } {
    const decrypted = decryptVaultBackup<{
      accounts?: AccountProfile[];
      secrets?: Record<string, StoredCredentialSecret>;
    }>(bundle, passphrase);

    const accounts = Array.isArray(decrypted.accounts) ? decrypted.accounts : [];
    const secrets = decrypted.secrets ?? {};
    let importedCount = 0;

    for (const acc of accounts) {
      const secret = secrets[acc.id];
      const saved = this.saveAccount(
        {
          alias: acc.alias,
          email: acc.email,
          planTier: acc.planTier,
          tags: acc.tags,
          notes: acc.notes,
          credentialTarget: acc.credentialTarget,
          credentialUserName: acc.credentialUserName,
          credentialFingerprint: acc.credentialFingerprint,
        },
        secret
      );
      if (acc.quota) {
        this.applyQuotaSnapshot(saved.id, acc.quota);
      }
      importedCount++;
    }

    return { importedCount };
  }
}
