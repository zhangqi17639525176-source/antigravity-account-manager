import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { DiscoveredCredentialTarget, SystemCredentialSummary } from './types';

export interface RawCredentialBlob {
  targetName: string;
  userName: string;
  /** Exact raw CredentialBlob bytes encoded as Base64 for lossless OS keyring roundtrips */
  blobBase64: string;
  /** Win32 CRED_PERSIST_* value (default 2 = CRED_PERSIST_LOCAL_MACHINE) */
  persist?: number;
  byteLength: number;
  fingerprint: string;
  detectedEmail?: string;
}

export interface KeyringWriteResult {
  ok: boolean;
  verified: boolean;
  fingerprint: string;
  error?: string;
}

export const DEFAULT_CREDENTIAL_TARGET = 'gemini:antigravity';
export const DEFAULT_CREDENTIAL_USER = 'antigravity';
const WIN_WRITE_TIMEOUT_MS = 30_000;
const WIN_READ_TIMEOUT_MS = 12_000;

export function computeBlobFingerprint(blobBase64: string): string {
  const buf = Buffer.from(blobBase64, 'base64');
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/**
 * Best-effort extraction of a Google email address from an opaque credential blob
 * (handles JSON email field, JWT id_token payload, or UTF-8/UTF-16LE embedded email).
 * Never mutates the original raw bytes.
 */
export function extractEmailFromBlobBase64(blobBase64: string): string | undefined {
  try {
    const buf = Buffer.from(blobBase64, 'base64');
    if (buf.length === 0) return undefined;

    const candidates = [buf.toString('utf8')];
    if (buf.length >= 4 && buf.includes(0)) {
      candidates.push(buf.toString('utf16le'));
    }

    for (const text of candidates) {
      // Handle zalando/go-keyring base64 wrapper if present (e.g. macOS)
      const cleaned = text.startsWith('go-keyring-base64:')
        ? Buffer.from(text.slice('go-keyring-base64:'.length).trim(), 'base64').toString('utf8')
        : text;

      // Try JSON parsing
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
          if (typeof parsed.email === 'string' && parsed.email.includes('@')) {
            return parsed.email.trim();
          }
          if (typeof parsed.account === 'string' && parsed.account.includes('@')) {
            return parsed.account.trim();
          }
          // Inspect JWT id_token payload if present
          const idToken =
            typeof parsed.id_token === 'string'
              ? parsed.id_token
              : typeof parsed.idToken === 'string'
                ? parsed.idToken
                : undefined;
          if (idToken && idToken.split('.').length >= 2) {
            const jwtPayloadRaw = idToken.split('.')[1];
            const jwtJson = Buffer.from(
              jwtPayloadRaw.replace(/-/g, '+').replace(/_/g, '/'),
              'base64'
            ).toString('utf8');
            const jwtObj = JSON.parse(jwtJson) as Record<string, unknown>;
            if (typeof jwtObj.email === 'string' && jwtObj.email.includes('@')) {
              return jwtObj.email.trim();
            }
          }
        } catch {
          // Fall through to regex scan
        }
      }

      const emailMatch = cleaned.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (emailMatch) {
        return emailMatch[0];
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Builds the PowerShell script that invokes Win32 advapi32.dll (CredReadW / CredWriteW /
 * CredDeleteW / CredEnumerateW / CredFree). All inputs are received as JSON via STDIN so
 * secrets never appear on process command lines or shell arguments.
 */
export function buildWindowsCredentialPowerShellScript(): string {
  return `
$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

$rawInput = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($rawInput)) {
  Write-Output '{"ok":false,"error":"Empty stdin payload"}'
  exit 1
}
$req = $rawInput | ConvertFrom-Json

$cs = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class AgyWinCred {
    public const uint CRED_TYPE_GENERIC = 1;
    public const uint CRED_PERSIST_LOCAL_MACHINE = 2;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL_READ {
        public uint Flags;
        public uint Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL_WRITE {
        public uint Flags;
        public uint Type;
        [MarshalAs(UnmanagedType.LPWStr)] public string TargetName;
        [MarshalAs(UnmanagedType.LPWStr)] public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        [MarshalAs(UnmanagedType.LPWStr)] public string TargetAlias;
        [MarshalAs(UnmanagedType.LPWStr)] public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, uint type, uint reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredWrite(ref CREDENTIAL_WRITE userCredential, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredDelete(string target, uint type, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredEnumerateW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredEnumerate(string filter, uint flag, out uint count, out IntPtr pCredentials);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern void CredFree(IntPtr cred);

    public class ReadResult {
        public bool Exists;
        public string TargetName;
        public string UserName;
        public string BlobBase64;
        public uint Persist;
        public int ByteLength;
        public int ErrorCode;
    }

    public static ReadResult Read(string target) {
        IntPtr ptr = IntPtr.Zero;
        try {
            if (!CredRead(target, CRED_TYPE_GENERIC, 0, out ptr)) {
                int code = Marshal.GetLastWin32Error();
                return new ReadResult { Exists = false, TargetName = target, ErrorCode = code };
            }
            var cred = Marshal.PtrToStructure<CREDENTIAL_READ>(ptr);
            byte[] blob = new byte[cred.CredentialBlobSize];
            if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
                Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            }
            return new ReadResult {
                Exists = true,
                TargetName = cred.TargetName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.TargetName) : target,
                UserName = cred.UserName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.UserName) : "",
                BlobBase64 = Convert.ToBase64String(blob),
                Persist = cred.Persist,
                ByteLength = blob.Length,
                ErrorCode = 0
            };
        } finally {
            if (ptr != IntPtr.Zero) CredFree(ptr);
        }
    }

    public static int Write(string target, string userName, string blobBase64, uint persist) {
        byte[] bytes = string.IsNullOrEmpty(blobBase64) ? new byte[0] : Convert.FromBase64String(blobBase64);
        IntPtr blobPtr = IntPtr.Zero;
        try {
            if (bytes.Length > 0) {
                blobPtr = Marshal.AllocCoTaskMem(bytes.Length);
                Marshal.Copy(bytes, 0, blobPtr, bytes.Length);
            }
            var cred = new CREDENTIAL_WRITE {
                Flags = 0,
                Type = CRED_TYPE_GENERIC,
                TargetName = target,
                Comment = null,
                CredentialBlobSize = (uint)bytes.Length,
                CredentialBlob = blobPtr,
                Persist = persist == 0 ? CRED_PERSIST_LOCAL_MACHINE : persist,
                AttributeCount = 0,
                Attributes = IntPtr.Zero,
                TargetAlias = null,
                UserName = userName
            };
            bool ok = CredWrite(ref cred, 0);
            return ok ? 0 : Marshal.GetLastWin32Error();
        } finally {
            if (blobPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(blobPtr);
        }
    }

    public static int Delete(string target) {
        bool ok = CredDelete(target, CRED_TYPE_GENERIC, 0);
        return ok ? 0 : Marshal.GetLastWin32Error();
    }

    public static List<ReadResult> Enumerate(string filter) {
        var list = new List<ReadResult>();
        IntPtr ptrArray = IntPtr.Zero;
        uint count = 0;
        try {
            if (!CredEnumerate(filter, 0, out count, out ptrArray)) {
                return list;
            }
            int ptrSize = Marshal.SizeOf(typeof(IntPtr));
            for (int i = 0; i < count; i++) {
                IntPtr itemPtr = Marshal.ReadIntPtr(ptrArray, i * ptrSize);
                if (itemPtr == IntPtr.Zero) continue;
                var cred = Marshal.PtrToStructure<CREDENTIAL_READ>(itemPtr);
                if (cred.Type != CRED_TYPE_GENERIC) continue;
                byte[] blob = new byte[cred.CredentialBlobSize];
                if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
                    Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
                }
                list.Add(new ReadResult {
                    Exists = true,
                    TargetName = cred.TargetName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.TargetName) : "",
                    UserName = cred.UserName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.UserName) : "",
                    BlobBase64 = Convert.ToBase64String(blob),
                    Persist = cred.Persist,
                    ByteLength = blob.Length,
                    ErrorCode = 0
                });
            }
            return list;
        } finally {
            if (ptrArray != IntPtr.Zero) CredFree(ptrArray);
        }
    }
}
"@

if (-not ("AgyWinCred" -as [type])) {
  Add-Type -TypeDefinition $cs -Language CSharp
}

switch ($req.action) {
  "read" {
    $res = [AgyWinCred]::Read([string]$req.targetName)
    @{
      ok = $true
      exists = $res.Exists
      targetName = $res.TargetName
      userName = $res.UserName
      blobBase64 = $res.BlobBase64
      persist = $res.Persist
      byteLength = $res.ByteLength
      errorCode = $res.ErrorCode
    } | ConvertTo-Json -Compress
  }
  "write" {
    $persistVal = if ($req.persist) { [uint32]$req.persist } else { [uint32]2 }
    $code = [AgyWinCred]::Write([string]$req.targetName, [string]$req.userName, [string]$req.blobBase64, $persistVal)
    @{
      ok = ($code -eq 0)
      errorCode = $code
    } | ConvertTo-Json -Compress
  }
  "delete" {
    $code = [AgyWinCred]::Delete([string]$req.targetName)
    @{
      ok = ($code -eq 0 -or $code -eq 1168)
      errorCode = $code
    } | ConvertTo-Json -Compress
  }
  "enumerate" {
    $filter = if ($req.filter) { [string]$req.filter } else { $null }
    $items = [AgyWinCred]::Enumerate($filter)
    $out = @()
    foreach ($it in $items) {
      $out += @{
        targetName = $it.TargetName
        userName = $it.UserName
        blobBase64 = $it.BlobBase64
        byteLength = $it.ByteLength
      }
    }
    @{
      ok = $true
      items = $out
    } | ConvertTo-Json -Depth 4 -Compress
  }
  default {
    @{ ok = $false; error = "Unknown action" } | ConvertTo-Json -Compress
  }
}
`.trim();
}

function runCommandWithStdin(
  executable: string,
  args: string[],
  stdinText: string,
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      reject(new Error(`操作超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
    });

    child.stdin.write(stdinText, 'utf8');
    child.stdin.end();
  });
}

async function invokeWindowsCredHelper(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  const script = buildWindowsCredentialPowerShellScript();
  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout, stderr, code } = await runCommandWithStdin(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
    JSON.stringify(payload),
    timeoutMs
  );

  if (!stdout) {
    throw new Error(stderr || `PowerShell 返回空输出 (exit=${code})`);
  }
  const lastJsonStart = stdout.lastIndexOf('{');
  const jsonSlice = lastJsonStart >= 0 ? stdout.slice(lastJsonStart) : stdout;
  try {
    return JSON.parse(jsonSlice) as Record<string, unknown>;
  } catch {
    throw new Error(`无法解析 Windows 凭据管理器响应：${stdout.slice(0, 200)}`);
  }
}

export interface KeyringBackend {
  platform: NodeJS.Platform;
  read(targetName: string, userName: string): Promise<RawCredentialBlob | null>;
  write(cred: {
    targetName: string;
    userName: string;
    blobBase64: string;
    persist?: number;
  }): Promise<KeyringWriteResult>;
  clear(targetName: string, userName: string): Promise<boolean>;
  discoverTargets(): Promise<DiscoveredCredentialTarget[]>;
  getSummary(targetName: string, userName: string): Promise<SystemCredentialSummary>;
}

/**
 * Production OS Keyring adapter:
 * - Windows: Win32 advapi32.dll Generic Credential (`gemini:antigravity`)
 * - macOS: Keychain (`security find-generic-password` / `add-generic-password`)
 * - Linux: Secret Service (`secret-tool`)
 */
export class OsKeyringAdapter implements KeyringBackend {
  public readonly platform: NodeJS.Platform;

  constructor(platform: NodeJS.Platform = process.platform) {
    this.platform = platform;
  }

  private splitTarget(targetName: string, fallbackUser: string): { service: string; user: string } {
    const idx = targetName.indexOf(':');
    if (idx > 0) {
      return {
        service: targetName.slice(0, idx),
        user: targetName.slice(idx + 1) || fallbackUser,
      };
    }
    return { service: targetName, user: fallbackUser };
  }

  async read(
    targetName = DEFAULT_CREDENTIAL_TARGET,
    userName = DEFAULT_CREDENTIAL_USER
  ): Promise<RawCredentialBlob | null> {
    if (this.platform === 'win32') {
      const res = await invokeWindowsCredHelper(
        { action: 'read', targetName },
        WIN_READ_TIMEOUT_MS
      );
      if (!res.exists || typeof res.blobBase64 !== 'string') {
        return null;
      }
      const blobBase64 = res.blobBase64;
      return {
        targetName: typeof res.targetName === 'string' && res.targetName ? res.targetName : targetName,
        userName: typeof res.userName === 'string' && res.userName ? res.userName : userName,
        blobBase64,
        persist: typeof res.persist === 'number' ? res.persist : 2,
        byteLength: typeof res.byteLength === 'number' ? res.byteLength : Buffer.from(blobBase64, 'base64').length,
        fingerprint: computeBlobFingerprint(blobBase64),
        detectedEmail: extractEmailFromBlobBase64(blobBase64),
      };
    }

    const { service, user } = this.splitTarget(targetName, userName);

    if (this.platform === 'darwin') {
      const { code, stdout } = await runCommandWithStdin(
        'security',
        ['find-generic-password', '-s', service, '-a', user, '-w'],
        '',
        WIN_READ_TIMEOUT_MS
      );
      if (code !== 0 || !stdout) return null;
      const blobBase64 = Buffer.from(stdout, 'utf8').toString('base64');
      return {
        targetName,
        userName: user,
        blobBase64,
        byteLength: Buffer.byteLength(stdout, 'utf8'),
        fingerprint: computeBlobFingerprint(blobBase64),
        detectedEmail: extractEmailFromBlobBase64(blobBase64),
      };
    }

    // Linux Secret Service via secret-tool
    try {
      const { code, stdout } = await runCommandWithStdin(
        'secret-tool',
        ['lookup', 'service', service, 'username', user],
        '',
        WIN_READ_TIMEOUT_MS
      );
      if (code !== 0 || !stdout) return null;
      const blobBase64 = Buffer.from(stdout, 'utf8').toString('base64');
      return {
        targetName,
        userName: user,
        blobBase64,
        byteLength: Buffer.byteLength(stdout, 'utf8'),
        fingerprint: computeBlobFingerprint(blobBase64),
        detectedEmail: extractEmailFromBlobBase64(blobBase64),
      };
    } catch {
      return null;
    }
  }

  /**
   * Writes credential bytes to the OS credential store and performs readback SHA-256 verification.
   * Retries once on transient Windows cold-start timeout/error.
   */
  async write(cred: {
    targetName: string;
    userName: string;
    blobBase64: string;
    persist?: number;
  }): Promise<KeyringWriteResult> {
    const expectedFp = computeBlobFingerprint(cred.blobBase64);

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (this.platform === 'win32') {
          const res = await invokeWindowsCredHelper(
            {
              action: 'write',
              targetName: cred.targetName,
              userName: cred.userName,
              blobBase64: cred.blobBase64,
              persist: cred.persist ?? 2,
            },
            WIN_WRITE_TIMEOUT_MS
          );
          if (!res.ok) {
            if (attempt < 2) continue;
            return {
              ok: false,
              verified: false,
              fingerprint: expectedFp,
              error: `Windows CredWriteW 失败（Win32 错误码：${res.errorCode ?? 'unknown'}）`,
            };
          }
        } else if (this.platform === 'darwin') {
          const { service, user } = this.splitTarget(cred.targetName, cred.userName);
          const secretText = Buffer.from(cred.blobBase64, 'base64').toString('utf8');
          const { code, stderr } = await runCommandWithStdin(
            'security',
            ['-i'],
            `add-generic-password -U -s "${service}" -a "${user}" -w "${secretText.replace(/"/g, '\\"')}"\n`,
            WIN_WRITE_TIMEOUT_MS
          );
          if (code !== 0) {
            if (attempt < 2) continue;
            return { ok: false, verified: false, fingerprint: expectedFp, error: stderr || 'macOS Keychain 写入失败' };
          }
        } else {
          const { service, user } = this.splitTarget(cred.targetName, cred.userName);
          const secretText = Buffer.from(cred.blobBase64, 'base64').toString('utf8');
          const { code, stderr } = await runCommandWithStdin(
            'secret-tool',
            ['store', `--label=Antigravity (${service}:${user})`, 'service', service, 'username', user],
            secretText,
            WIN_WRITE_TIMEOUT_MS
          );
          if (code !== 0) {
            if (attempt < 2) continue;
            return { ok: false, verified: false, fingerprint: expectedFp, error: stderr || 'Linux Secret Service 写入失败' };
          }
        }

        // Post-write readback verification to guarantee zero silent slot mismatch
        const readback = await this.read(cred.targetName, cred.userName);
        if (readback && readback.fingerprint === expectedFp) {
          return { ok: true, verified: true, fingerprint: expectedFp };
        }
        if (attempt < 2) continue;
        return {
          ok: false,
          verified: false,
          fingerprint: expectedFp,
          error: '凭据写入后回读校验不一致，已中止切换以防止误扣其他账号额度。',
        };
      } catch (err) {
        if (attempt < 2) continue;
        return {
          ok: false,
          verified: false,
          fingerprint: expectedFp,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    return { ok: false, verified: false, fingerprint: expectedFp, error: '未知写入错误' };
  }

  async clear(
    targetName = DEFAULT_CREDENTIAL_TARGET,
    userName = DEFAULT_CREDENTIAL_USER
  ): Promise<boolean> {
    if (this.platform === 'win32') {
      const res = await invokeWindowsCredHelper(
        { action: 'delete', targetName },
        WIN_READ_TIMEOUT_MS
      );
      return Boolean(res.ok);
    }
    const { service, user } = this.splitTarget(targetName, userName);
    if (this.platform === 'darwin') {
      const { code } = await runCommandWithStdin(
        'security',
        ['delete-generic-password', '-s', service, '-a', user],
        '',
        WIN_READ_TIMEOUT_MS
      );
      return code === 0;
    }
    try {
      const { code } = await runCommandWithStdin(
        'secret-tool',
        ['clear', 'service', service, 'username', user],
        '',
        WIN_READ_TIMEOUT_MS
      );
      return code === 0;
    } catch {
      return false;
    }
  }

  async discoverTargets(): Promise<DiscoveredCredentialTarget[]> {
    if (this.platform !== 'win32') {
      const current = await this.read(DEFAULT_CREDENTIAL_TARGET, DEFAULT_CREDENTIAL_USER);
      if (!current) return [];
      return [
        {
          targetName: current.targetName,
          userName: current.userName,
          byteLength: current.byteLength,
          detectedEmail: current.detectedEmail,
        },
      ];
    }

    const res = await invokeWindowsCredHelper(
      { action: 'enumerate', filter: null },
      WIN_READ_TIMEOUT_MS
    );
    const rawItems = Array.isArray(res.items) ? (res.items as Record<string, unknown>[]) : [];
    const results: DiscoveredCredentialTarget[] = [];

    for (const item of rawItems) {
      const targetName = typeof item.targetName === 'string' ? item.targetName : '';
      const lower = targetName.toLowerCase();
      if (
        !lower.includes('antigravity') &&
        !lower.includes('gemini') &&
        !lower.includes('agy')
      ) {
        continue;
      }
      const blobBase64 = typeof item.blobBase64 === 'string' ? item.blobBase64 : '';
      results.push({
        targetName,
        userName: typeof item.userName === 'string' ? item.userName : undefined,
        byteLength: typeof item.byteLength === 'number' ? item.byteLength : 0,
        detectedEmail: blobBase64 ? extractEmailFromBlobBase64(blobBase64) : undefined,
      });
    }
    return results;
  }

  async getSummary(
    targetName = DEFAULT_CREDENTIAL_TARGET,
    userName = DEFAULT_CREDENTIAL_USER
  ): Promise<SystemCredentialSummary> {
    try {
      const cred = await this.read(targetName, userName);
      if (!cred) {
        return {
          platform: this.platform,
          targetName,
          exists: false,
        };
      }
      return {
        platform: this.platform,
        targetName: cred.targetName,
        userName: cred.userName,
        exists: true,
        fingerprint: cred.fingerprint,
        detectedEmail: cred.detectedEmail,
        byteLength: cred.byteLength,
      };
    } catch (err) {
      return {
        platform: this.platform,
        targetName,
        exists: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * Atomic account switcher with pre-switch backup & rollback protection.
 */
export async function performSafeCredentialSwitch(
  keyring: KeyringBackend,
  targetCred: { targetName: string; userName: string; blobBase64: string; persist?: number }
): Promise<{
  ok: boolean;
  verifiedFingerprint?: string;
  previousSnapshot: RawCredentialBlob | null;
  rolledBack: boolean;
  error?: string;
}> {
  const previousSnapshot = await keyring
    .read(targetCred.targetName, targetCred.userName)
    .catch(() => null);

  const writeRes = await keyring.write(targetCred);
  if (writeRes.ok && writeRes.verified) {
    return {
      ok: true,
      verifiedFingerprint: writeRes.fingerprint,
      previousSnapshot,
      rolledBack: false,
    };
  }

  // Attempt automatic rollback to previous credential if we had one
  let rolledBack = false;
  if (previousSnapshot) {
    const rb = await keyring.write({
      targetName: previousSnapshot.targetName,
      userName: previousSnapshot.userName,
      blobBase64: previousSnapshot.blobBase64,
      persist: previousSnapshot.persist,
    });
    rolledBack = rb.ok && rb.verified;
  }

  return {
    ok: false,
    previousSnapshot,
    rolledBack,
    error: writeRes.error || '凭据写入校验失败',
  };
}
