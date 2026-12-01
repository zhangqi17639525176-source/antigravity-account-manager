import { describe, expect, it } from 'vitest';
import {
  buildWindowsCredentialPowerShellScript,
  computeBlobFingerprint,
  extractEmailFromBlobBase64,
  type KeyringBackend,
  performSafeCredentialSwitch,
  type RawCredentialBlob,
} from '../electron/services/keyringAdapter';

function createMockKeyring(options?: { failWrite?: boolean }): KeyringBackend & {
  store: Map<string, RawCredentialBlob>;
} {
  const store = new Map<string, RawCredentialBlob>();
  let shouldFail = Boolean(options?.failWrite);

  return {
    platform: 'win32',
    store,
    async read(targetName) {
      return store.get(targetName) ?? null;
    },
    async write(cred) {
      const fp = computeBlobFingerprint(cred.blobBase64);
      if (shouldFail) {
        shouldFail = false; // allow subsequent rollback write to succeed
        return { ok: false, verified: false, fingerprint: fp, error: 'Simulated CredWrite timeout' };
      }
      store.set(cred.targetName, {
        targetName: cred.targetName,
        userName: cred.userName,
        blobBase64: cred.blobBase64,
        persist: cred.persist ?? 2,
        byteLength: Buffer.from(cred.blobBase64, 'base64').length,
        fingerprint: fp,
        detectedEmail: extractEmailFromBlobBase64(cred.blobBase64),
      });
      return { ok: true, verified: true, fingerprint: fp };
    },
    async clear(targetName) {
      return store.delete(targetName);
    },
    async discoverTargets() {
      return Array.from(store.values()).map((v) => ({
        targetName: v.targetName,
        userName: v.userName,
        byteLength: v.byteLength,
        detectedEmail: v.detectedEmail,
      }));
    },
    async getSummary(targetName) {
      const v = store.get(targetName);
      if (!v) return { platform: 'win32', targetName, exists: false };
      return {
        platform: 'win32',
        targetName: v.targetName,
        userName: v.userName,
        exists: true,
        fingerprint: v.fingerprint,
        detectedEmail: v.detectedEmail,
        byteLength: v.byteLength,
      };
    },
  };
}

describe('keyringAdapter — binary preservation, email extraction, and rollback safety', () => {
  it('extracts emails from plain JSON, JWT id_token, and UTF-16LE credential blobs', () => {
    const jsonBlob = Buffer.from(JSON.stringify({ email: 'dev1@gmail.com', token: 'abc' })).toString('base64');
    expect(extractEmailFromBlobBase64(jsonBlob)).toBe('dev1@gmail.com');

    const jwtHeader = Buffer.from('{"alg":"RS256"}').toString('base64url');
    const jwtBody = Buffer.from('{"sub":"123","email":"jwt.user@company.io"}').toString('base64url');
    const jwtBlob = Buffer.from(JSON.stringify({ id_token: `${jwtHeader}.${jwtBody}.sig` })).toString('base64');
    expect(extractEmailFromBlobBase64(jwtBlob)).toBe('jwt.user@company.io');

    const utf16Blob = Buffer.from('user: win.user@outlook.com', 'utf16le').toString('base64');
    expect(extractEmailFromBlobBase64(utf16Blob)).toBe('win.user@outlook.com');
  });

  it('generates Win32 advapi32.dll PowerShell script reading JSON strictly via stdin', () => {
    const ps = buildWindowsCredentialPowerShellScript();
    expect(ps).toContain('CredReadW');
    expect(ps).toContain('CredWriteW');
    expect(ps).toContain('CredDeleteW');
    expect(ps).toContain('CredEnumerateW');
    expect(ps).toContain('CredFree');
    expect(ps).toContain('[Console]::In.ReadToEnd()');
  });

  it('switches accounts cleanly and rolls back automatically if write fails', async () => {
    const blobA = Buffer.from('{"email":"a@test.dev","tok":"AAA"}').toString('base64');
    const blobB = Buffer.from('{"email":"b@test.dev","tok":"BBB"}').toString('base64');

    const keyring = createMockKeyring();
    await keyring.write({ targetName: 'gemini:antigravity', userName: 'antigravity', blobBase64: blobA });

    const okRes = await performSafeCredentialSwitch(keyring, {
      targetName: 'gemini:antigravity',
      userName: 'antigravity',
      blobBase64: blobB,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.verifiedFingerprint).toBe(computeBlobFingerprint(blobB));
    expect(okRes.previousSnapshot?.fingerprint).toBe(computeBlobFingerprint(blobA));

    // Now test failure -> automatic rollback to account A
    const failingKeyring = createMockKeyring({ failWrite: false });
    await failingKeyring.write({ targetName: 'gemini:antigravity', userName: 'antigravity', blobBase64: blobA });

    const failOnce: KeyringBackend = {
      ...failingKeyring,
      write: (() => {
        let first = true;
        return async (cred) => {
          if (first) {
            first = false;
            return {
              ok: false,
              verified: false,
              fingerprint: computeBlobFingerprint(cred.blobBase64),
              error: 'Write denied',
            };
          }
          return failingKeyring.write(cred);
        };
      })(),
    };

    const failRes = await performSafeCredentialSwitch(failOnce, {
      targetName: 'gemini:antigravity',
      userName: 'antigravity',
      blobBase64: blobB,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.rolledBack).toBe(true);
    const afterRollback = await failingKeyring.read('gemini:antigravity', 'antigravity');
    expect(afterRollback?.fingerprint).toBe(computeBlobFingerprint(blobA));
  });
});
