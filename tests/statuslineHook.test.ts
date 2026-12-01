import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getStatusLineHookStatus,
  hashEmailForTelemetry,
  installStatusLineHook,
  readLatestTelemetryFiles,
  resolveStatusLinePaths,
  uninstallStatusLineHook,
} from '../electron/services/statuslineHook';

const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agdeck-hook-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('statuslineHook — official Antigravity CLI settings.json bridge', () => {
  it('backs up existing settings.json, preserves unrelated keys, runs bridge script end-to-end, and restores cleanly on uninstall', () => {
    const home = makeTempHome();
    const paths = resolveStatusLinePaths(home);
    fs.mkdirSync(path.dirname(paths.agySettingsPath), { recursive: true });

    // Pre-existing user settings with another custom setting and an earlier statusLine
    const originalSettings = {
      agentMode: 'auto',
      colorScheme: 'tokyo night',
      statusLine: {
        type: 'command',
        command: 'echo "my-old-statusline"',
        enabled: true,
      },
    };
    fs.writeFileSync(paths.agySettingsPath, JSON.stringify(originalSettings, null, 2), 'utf8');

    const { status, backupPath } = installStatusLineHook({
      homeDir: home,
      nodeExecutable: process.execPath,
      stackWithDefault: true,
    });

    expect(status.installed).toBe(true);
    expect(status.previousCommand).toBe('echo "my-old-statusline"');
    expect(backupPath).toBeTruthy();
    expect(fs.existsSync(backupPath!)).toBe(true);

    // Verify existing settings keys were preserved
    const updatedCfg = JSON.parse(fs.readFileSync(paths.agySettingsPath, 'utf8'));
    expect(updatedCfg.agentMode).toBe('auto');
    expect(updatedCfg.colorScheme).toBe('tokyo night');
    expect(updatedCfg.statusLine.command).toContain('statusline-bridge.cjs');

    // Execute the generated bridge script directly by piping official statusLine JSON via stdin
    const samplePayload = {
      email: 'alice@example.com',
      plan_tier: 'Pro',
      model: { id: 'Gemini 4 Argon (Medium)', display_name: 'Gemini 4 Argon (Medium)' },
      quota: {
        'gemini-weekly': {
          remaining_fraction: 0.912,
          reset_time: '2026-12-07T08:00:00Z',
        },
      },
      cost: { total_usd: 0.35, subagent_usd: 0, estimated: true },
    };

    const run = spawnSync(process.execPath, [paths.bridgeScriptPath], {
      input: JSON.stringify(samplePayload),
      encoding: 'utf8',
    });

    expect(run.status).toBe(0);
    // Forwarded to original custom command!
    expect(run.stdout).toContain('my-old-statusline');

    // Telemetry files written atomically
    expect(fs.existsSync(paths.latestTelemetryPath)).toBe(true);
    const byEmailFile = path.join(
      paths.telemetryDir,
      'by-email',
      `${hashEmailForTelemetry('alice@example.com')}.json`
    );
    expect(fs.existsSync(byEmailFile)).toBe(true);

    const ingested = readLatestTelemetryFiles(home);
    expect(ingested).toHaveLength(1);
    expect(ingested[0].payload.email).toBe('alice@example.com');

    // Uninstall should restore original statusLine config
    const afterUninstall = uninstallStatusLineHook(home);
    expect(afterUninstall.installed).toBe(false);
    const restoredCfg = JSON.parse(fs.readFileSync(paths.agySettingsPath, 'utf8'));
    expect(restoredCfg.statusLine).toEqual(originalSettings.statusLine);
    expect(restoredCfg.agentMode).toBe('auto');
    expect(getStatusLineHookStatus(home).installed).toBe(false);
  });
});
