import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedClientInfo } from './types';

function execFileSafe(
  file: string,
  args: string[],
  timeout = 4000
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({ ok: false, stdout: '' });
      } else {
        resolve({ ok: true, stdout: String(stdout).trim() });
      }
    });
  });
}

function findAntigravityAppPath(platform: NodeJS.Platform): string | undefined {
  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const candidates = [
      path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
      path.join(localAppData, 'Antigravity', 'Antigravity.exe'),
      path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
    ];
    return candidates.find((p) => fs.existsSync(p));
  }
  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Antigravity.app',
      path.join(os.homedir(), 'Applications', 'Antigravity.app'),
    ];
    return candidates.find((p) => fs.existsSync(p));
  }
  return undefined;
}

async function countRunningProcesses(platform: NodeJS.Platform): Promise<{
  agy: number;
  app: number;
}> {
  if (platform === 'win32') {
    const res = await execFileSafe('tasklist', ['/FO', 'CSV', '/NH']);
    if (!res.ok) return { agy: 0, app: 0 };
    const lines = res.stdout.split(/\r?\n/);
    let agy = 0;
    let app = 0;
    for (const line of lines) {
      const lower = line.toLowerCase();
      if (lower.startsWith('"agy.exe"')) agy++;
      if (lower.startsWith('"antigravity.exe"')) app++;
    }
    return { agy, app };
  }

  const res = await execFileSafe('ps', ['-eo', 'comm']);
  if (!res.ok) return { agy: 0, app: 0 };
  let agy = 0;
  let app = 0;
  for (const line of res.stdout.split(/\r?\n/)) {
    const name = line.trim().toLowerCase();
    if (name === 'agy') agy++;
    if (name === 'antigravity') app++;
  }
  return { agy, app };
}

export async function detectInstalledClients(
  platform: NodeJS.Platform = process.platform
): Promise<DetectedClientInfo> {
  const locator = platform === 'win32' ? 'where' : 'which';
  const locRes = await execFileSafe(locator, ['agy']);
  let agyCliPath: string | undefined;
  let agyCliVersion: string | undefined;

  if (locRes.ok && locRes.stdout) {
    agyCliPath = locRes.stdout.split(/\r?\n/)[0].trim();
  } else {
    // Check default Antigravity CLI install location
    const fallbackBin =
      platform === 'win32'
        ? path.join(os.homedir(), '.local', 'bin', 'agy.exe')
        : path.join(os.homedir(), '.local', 'bin', 'agy');
    if (fs.existsSync(fallbackBin)) {
      agyCliPath = fallbackBin;
    }
  }

  if (agyCliPath) {
    const ver = await execFileSafe(agyCliPath, ['--version']);
    if (ver.ok && ver.stdout) {
      agyCliVersion = ver.stdout.split(/\r?\n/)[0].trim();
    }
  }

  const antigravityAppPath = findAntigravityAppPath(platform);
  const procs = await countRunningProcesses(platform);

  return {
    agyCliInstalled: Boolean(agyCliPath),
    agyCliPath,
    agyCliVersion,
    antigravityAppInstalled: Boolean(antigravityAppPath),
    antigravityAppPath,
    runningAgyProcesses: procs.agy,
    runningAppProcesses: procs.app,
    platform,
  };
}
