import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseOfficialQuotaPayload } from '../electron/services/quotaParser';
import {
  createMachineFallbackCipher,
  decryptVaultBackup,
  encryptVaultBackup,
  VaultService,
} from '../electron/services/vaultService';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agdeck-vault-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('VaultService & encrypted backup crypto', () => {
  it('stores credential secrets encrypted on disk and never writes plaintext tokens', () => {
    const dir = makeTempDir();
    const cipher = createMachineFallbackCipher('unit-test-seed');
    const vault = new VaultService(dir, cipher);

    const secretPayload = Buffer.from(
      JSON.stringify({ access_token: 'SUPER_SECRET_TOKEN_XYZ', email: 'alice@example.com' }),
      'utf8'
    ).toString('base64');

    const acc = vault.saveAccount(
      {
        alias: '主力号',
        email: 'alice@example.com',
        planTier: 'Ultra',
        credentialFingerprint: 'abcdef0123456789',
      },
      {
        targetName: 'gemini:antigravity',
        userName: 'antigravity',
        blobBase64: secretPayload,
        persist: 2,
        capturedAt: new Date().toISOString(),
      }
    );

    expect(acc.hasCredential).toBe(true);

    // Ensure raw disk files do not leak plaintext secret
    const stateRaw = fs.readFileSync(path.join(dir, 'vault-state.json'), 'utf8');
    const secretsRaw = fs.readFileSync(path.join(dir, 'vault-secrets.json'), 'utf8');
    expect(stateRaw).not.toContain('SUPER_SECRET_TOKEN_XYZ');
    expect(stateRaw).not.toContain(secretPayload);
    expect(secretsRaw).not.toContain('SUPER_SECRET_TOKEN_XYZ');
    expect(secretsRaw).not.toContain(secretPayload);

    // Reload from disk and verify roundtrip decryption
    const reloaded = new VaultService(dir, cipher);
    const decrypted = reloaded.getCredentialSecret(acc.id);
    expect(decrypted?.blobBase64).toBe(secretPayload);
    expect(reloaded.syncActiveByFingerprint('abcdef0123456789')).toBe(acc.id);
  });

  it('encrypts and decrypts portable vault backups with scrypt + AES-256-GCM and rejects wrong passphrase', () => {
    const bundle = encryptVaultBackup({ hello: 'vault', count: 2 }, 'StrongPass!2026');
    expect(bundle.format).toBe('antigravity-deck-vault-v1');
    expect(bundle.ciphertext).not.toContain('vault');

    const restored = decryptVaultBackup<{ hello: string; count: number }>(bundle, 'StrongPass!2026');
    expect(restored).toEqual({ hello: 'vault', count: 2 });

    expect(() => decryptVaultBackup(bundle, 'WrongPassword')).toThrow(/解密失败/);
    expect(() => encryptVaultBackup({}, '123')).toThrow(/至少需要 6 位/);
  });

  it('exports & imports entire vault across instances and ingests statusLine telemetry by email', () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const cipherA = createMachineFallbackCipher('machine-A');
    const cipherB = createMachineFallbackCipher('machine-B');

    const vaultA = new VaultService(dirA, cipherA);
    const blob = Buffer.from('{"refresh_token":"tok-123","email":"bob@dev.io"}').toString('base64');
    const saved = vaultA.saveAccount(
      { alias: 'Bob Work', email: 'bob@dev.io', planTier: 'Pro' },
      {
        targetName: 'gemini:antigravity',
        userName: 'antigravity',
        blobBase64: blob,
        capturedAt: new Date().toISOString(),
      }
    );

    const snap = parseOfficialQuotaPayload({
      email: 'bob@dev.io',
      plan_tier: 'Pro',
      quota: { 'gemini-5h': { remaining_fraction: 0.77 } },
    });
    const updated = vaultA.ingestTelemetrySnapshot(snap);
    expect(updated?.id).toBe(saved.id);
    expect(updated?.quota?.buckets[0].remainingFraction).toBe(0.77);

    // Export from machine A and import into machine B with different local machine key
    const exported = vaultA.exportEncrypted('MigratePass#99');
    const vaultB = new VaultService(dirB, cipherB);
    const { importedCount } = vaultB.importEncrypted(exported, 'MigratePass#99');
    expect(importedCount).toBe(1);

    const importedAcc = vaultB.getAccounts()[0];
    expect(importedAcc.email).toBe('bob@dev.io');
    expect(importedAcc.quota?.buckets[0].remainingFraction).toBe(0.77);
    expect(vaultB.getCredentialSecret(importedAcc.id)?.blobBase64).toBe(blob);
  });
});
