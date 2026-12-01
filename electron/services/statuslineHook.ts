import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StatusLineHookStatus } from './types';

export interface StatusLineHookPaths {
  homeDir: string;
  agySettingsPath: string;
  managerDir: string;
  bridgeScriptPath: string;
  metaPath: string;
  telemetryDir: string;
  latestTelemetryPath: string;
}

export function resolveStatusLinePaths(homeDir = os.homedir()): StatusLineHookPaths {
  const managerDir = path.join(homeDir, '.antigravity-manager');
  const telemetryDir = path.join(managerDir, 'telemetry');
  return {
    homeDir,
    agySettingsPath: path.join(homeDir, '.gemini', 'antigravity-cli', 'settings.json'),
    managerDir,
    bridgeScriptPath: path.join(managerDir, 'statusline-bridge.cjs'),
    metaPath: path.join(managerDir, 'hook-meta.json'),
    telemetryDir,
    latestTelemetryPath: path.join(telemetryDir, 'latest.json'),
  };
}

/**
 * Generates a lightweight zero-dependency Node.js statusLine bridge script.
 * It passively receives official Antigravity CLI statusLine JSON from stdin,
 * atomically writes snapshots to ~/.antigravity-manager/telemetry/,
 * and prints a clean one-line status bar (or forwards to any previously configured command).
 * Always exits 0 so it never triggers agy's consecutive-failure circuit breaker.
 */
export function buildStatusLineBridgeScript(
  telemetryDir: string,
  previousCommand?: string
): string {
  const escapedDir = JSON.stringify(telemetryDir);
  const escapedPrev = JSON.stringify(previousCommand || '');

  return `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const TELEMETRY_DIR = ${escapedDir};
const PREVIOUS_CMD = ${escapedPrev};

function atomicWrite(filePath, content) {
  const tmp = filePath + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function formatPct(frac) {
  if (typeof frac !== 'number' || !Number.isFinite(frac)) return null;
  const pct = frac <= 1 ? Math.round(frac * 100) : Math.round(frac);
  return Math.max(0, Math.min(100, pct)) + '%';
}

function buildCompactStatus(data) {
  const parts = [];
  if (data.plan_tier) parts.push('[' + data.plan_tier + ']');
  if (data.model && (data.model.display_name || data.model.id)) {
    parts.push(String(data.model.display_name || data.model.id));
  }
  if (data.quota && typeof data.quota === 'object') {
    const entries = Object.entries(data.quota).slice(0, 3);
    for (const [k, v] of entries) {
      if (v && typeof v === 'object') {
        const pct = formatPct(v.remaining_fraction);
        if (pct) parts.push(k + ' ' + pct);
      }
    }
  }
  if (data.cost && typeof data.cost.total_usd === 'number') {
    parts.push('$' + data.cost.total_usd.toFixed(2));
  }
  return parts.length > 0 ? 'Deck | ' + parts.join(' | ') : 'Antigravity Deck Sync';
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});

process.stdin.on('end', () => {
  let parsed = null;
  try {
    if (raw.trim()) {
      parsed = JSON.parse(raw);
    }
  } catch (_) {
    // ignore malformed stdin
  }

  if (parsed && typeof parsed === 'object') {
    try {
      const byEmailDir = path.join(TELEMETRY_DIR, 'by-email');
      fs.mkdirSync(byEmailDir, { recursive: true });
      const envelope = JSON.stringify({
        capturedAt: new Date().toISOString(),
        payload: parsed,
      });
      atomicWrite(path.join(TELEMETRY_DIR, 'latest.json'), envelope);

      if (typeof parsed.email === 'string' && parsed.email.includes('@')) {
        const hash = crypto
          .createHash('sha256')
          .update(parsed.email.trim().toLowerCase())
          .digest('hex')
          .slice(0, 16);
        atomicWrite(path.join(byEmailDir, hash + '.json'), envelope);
      }
    } catch (_) {
      // Never fail statusLine rendering due to disk I/O
    }
  }

  if (PREVIOUS_CMD) {
    try {
      const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
      const args = process.platform === 'win32' ? ['/c', PREVIOUS_CMD] : ['-c', PREVIOUS_CMD];
      const res = spawnSync(shell, args, {
        input: raw,
        encoding: 'utf8',
        timeout: 3500,
        windowsHide: true,
      });
      if (res.stdout) {
        process.stdout.write(res.stdout);
        process.exit(0);
      }
    } catch (_) {
      // fall through to built-in summary
    }
  }

  if (parsed) {
    process.stdout.write(buildCompactStatus(parsed));
  }
  process.exit(0);
});
`;
}

export function buildHookCommandString(
  bridgeScriptPath: string,
  options?: { nodeExecutable?: string; useElectronAsNode?: boolean; platform?: NodeJS.Platform }
): string {
  const platform = options?.platform ?? process.platform;
  const nodeExe = options?.nodeExecutable ?? 'node';

  if (options?.useElectronAsNode) {
    if (platform === 'win32') {
      return `set ELECTRON_RUN_AS_NODE=1 && "${nodeExe}" "${bridgeScriptPath}"`;
    }
    return `ELECTRON_RUN_AS_NODE=1 "${nodeExe}" "${bridgeScriptPath}"`;
  }

  const quotedScript = `"${bridgeScriptPath}"`;
  return nodeExe === 'node' ? `node ${quotedScript}` : `"${nodeExe}" ${quotedScript}`;
}

interface HookMetaFile {
  installedAt: string;
  previousStatusLine?: unknown;
  previousCommand?: string;
}

export function getStatusLineHookStatus(homeDir = os.homedir()): StatusLineHookStatus {
  const paths = resolveStatusLinePaths(homeDir);
  let currentCommand: string | undefined;
  let stackWithDefault: boolean | undefined;
  let installed = false;

  if (fs.existsSync(paths.agySettingsPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(paths.agySettingsPath, 'utf8')) as Record<string, unknown>;
      const sl = cfg.statusLine as Record<string, unknown> | undefined;
      if (sl && typeof sl === 'object') {
        if (typeof sl.command === 'string') {
          currentCommand = sl.command;
          installed =
            sl.enabled !== false &&
            sl.command.includes('statusline-bridge.cjs') &&
            fs.existsSync(paths.bridgeScriptPath);
        }
        if (typeof sl.stack_with_default === 'boolean') {
          stackWithDefault = sl.stack_with_default;
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  let previousCommand: string | undefined;
  if (fs.existsSync(paths.metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as HookMetaFile;
      previousCommand = meta.previousCommand;
    } catch {
      // ignore
    }
  }

  let lastTelemetryAt: string | undefined;
  let lastTelemetryEmail: string | undefined;
  if (fs.existsSync(paths.latestTelemetryPath)) {
    try {
      const latest = JSON.parse(fs.readFileSync(paths.latestTelemetryPath, 'utf8')) as {
        capturedAt?: string;
        payload?: { email?: string };
      };
      lastTelemetryAt = latest.capturedAt;
      lastTelemetryEmail = latest.payload?.email;
    } catch {
      // ignore
    }
  }

  return {
    installed,
    settingsPath: paths.agySettingsPath,
    bridgeScriptPath: paths.bridgeScriptPath,
    telemetryDir: paths.telemetryDir,
    currentCommand,
    previousCommand,
    stackWithDefault,
    lastTelemetryAt,
    lastTelemetryEmail,
  };
}

export function installStatusLineHook(options?: {
  homeDir?: string;
  nodeExecutable?: string;
  useElectronAsNode?: boolean;
  stackWithDefault?: boolean;
  platform?: NodeJS.Platform;
}): { status: StatusLineHookStatus; backupPath?: string } {
  const paths = resolveStatusLinePaths(options?.homeDir);
  fs.mkdirSync(paths.telemetryDir, { recursive: true });
  fs.mkdirSync(path.dirname(paths.agySettingsPath), { recursive: true });

  let settingsObj: Record<string, unknown> = {};
  let backupPath: string | undefined;

  if (fs.existsSync(paths.agySettingsPath)) {
    const existingRaw = fs.readFileSync(paths.agySettingsPath, 'utf8');
    // Create timestamped backup before editing settings.json
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = `${paths.agySettingsPath}.bak-${stamp}`;
    fs.writeFileSync(backupPath, existingRaw, 'utf8');
    try {
      const parsed = JSON.parse(existingRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        settingsObj = parsed as Record<string, unknown>;
      }
    } catch {
      throw new Error(
        `现有配置文件 ${paths.agySettingsPath} 不是合法 JSON，已放弃修改以保护你的设置。`
      );
    }
  }

  // Remember previous non-Deck statusLine configuration if any
  let previousCommand: string | undefined;
  let previousStatusLine: unknown;
  const existingSl = settingsObj.statusLine as Record<string, unknown> | undefined;
  if (
    existingSl &&
    typeof existingSl === 'object' &&
    typeof existingSl.command === 'string' &&
    !existingSl.command.includes('statusline-bridge.cjs')
  ) {
    previousCommand = existingSl.command;
    previousStatusLine = existingSl;
    const meta: HookMetaFile = {
      installedAt: new Date().toISOString(),
      previousStatusLine,
      previousCommand,
    };
    fs.writeFileSync(paths.metaPath, JSON.stringify(meta, null, 2), 'utf8');
  } else if (fs.existsSync(paths.metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as HookMetaFile;
      previousCommand = meta.previousCommand;
    } catch {
      // ignore
    }
  }

  const bridgeCode = buildStatusLineBridgeScript(paths.telemetryDir, previousCommand);
  fs.writeFileSync(paths.bridgeScriptPath, bridgeCode, { encoding: 'utf8', mode: 0o755 });

  const command = buildHookCommandString(paths.bridgeScriptPath, {
    nodeExecutable: options?.nodeExecutable,
    useElectronAsNode: options?.useElectronAsNode,
    platform: options?.platform,
  });

  settingsObj.statusLine = {
    type: 'command',
    command,
    enabled: true,
    stack_with_default: options?.stackWithDefault ?? !previousCommand,
  };

  const tmpSettings = `${paths.agySettingsPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpSettings, JSON.stringify(settingsObj, null, 2), 'utf8');
  fs.renameSync(tmpSettings, paths.agySettingsPath);

  return {
    status: getStatusLineHookStatus(options?.homeDir),
    backupPath,
  };
}

export function uninstallStatusLineHook(homeDir = os.homedir()): StatusLineHookStatus {
  const paths = resolveStatusLinePaths(homeDir);
  if (fs.existsSync(paths.agySettingsPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(paths.agySettingsPath, 'utf8')) as Record<string, unknown>;
      let restored = false;
      if (fs.existsSync(paths.metaPath)) {
        const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as HookMetaFile;
        if (meta.previousStatusLine) {
          cfg.statusLine = meta.previousStatusLine;
          restored = true;
        }
      }
      if (!restored) {
        delete cfg.statusLine;
      }
      const tmpSettings = `${paths.agySettingsPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpSettings, JSON.stringify(cfg, null, 2), 'utf8');
      fs.renameSync(tmpSettings, paths.agySettingsPath);
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(paths.bridgeScriptPath)) {
    try {
      fs.unlinkSync(paths.bridgeScriptPath);
    } catch {
      // ignore
    }
  }
  if (fs.existsSync(paths.metaPath)) {
    try {
      fs.unlinkSync(paths.metaPath);
    } catch {
      // ignore
    }
  }

  return getStatusLineHookStatus(homeDir);
}

export function readLatestTelemetryFiles(homeDir = os.homedir()): Array<{
  capturedAt: string;
  payload: Record<string, unknown>;
}> {
  const paths = resolveStatusLinePaths(homeDir);
  const results: Array<{ capturedAt: string; payload: Record<string, unknown> }> = [];
  const byEmailDir = path.join(paths.telemetryDir, 'by-email');

  const filesToRead: string[] = [];
  if (fs.existsSync(byEmailDir)) {
    for (const f of fs.readdirSync(byEmailDir)) {
      if (f.endsWith('.json')) filesToRead.push(path.join(byEmailDir, f));
    }
  }
  if (filesToRead.length === 0 && fs.existsSync(paths.latestTelemetryPath)) {
    filesToRead.push(paths.latestTelemetryPath);
  }

  for (const fp of filesToRead) {
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as {
        capturedAt?: string;
        payload?: Record<string, unknown>;
      };
      if (parsed.payload && typeof parsed.payload === 'object') {
        results.push({
          capturedAt: parsed.capturedAt ?? new Date().toISOString(),
          payload: parsed.payload,
        });
      }
    } catch {
      // skip unreadable file
    }
  }

  return results;
}

export function hashEmailForTelemetry(email: string): string {
  return crypto
    .createHash('sha256')
    .update(email.trim().toLowerCase())
    .digest('hex')
    .slice(0, 16);
}
