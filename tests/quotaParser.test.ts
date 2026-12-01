import { describe, expect, it } from 'vitest';
import {
  mergeQuotaSnapshots,
  parseOfficialQuotaPayload,
  snapshotToHistoryPoint,
} from '../electron/services/quotaParser';

describe('quotaParser — official Antigravity JSON formats', () => {
  it('parses official statusLine JSON payload accurately', () => {
    const sample = {
      email: 'developer@example.com',
      plan_tier: 'Pro',
      version: '1.5.20',
      model: {
        id: 'Gemini 4 Argon (Medium)',
        display_name: 'Gemini 4 Argon (Medium)',
      },
      quota: {
        'gemini-5h': {
          remaining_fraction: 0.845,
          reset_time: '2026-12-01T22:00:00Z',
          reset_in_seconds: 12000,
        },
        'gemini-weekly': {
          remaining_fraction: 0.9378,
          reset_time: '2026-12-06T07:50:32Z',
          reset_in_seconds: 560580,
        },
        '3p-5h': {
          remaining_fraction: 0.62,
          reset_time: '2026-12-01T21:30:00Z',
        },
      },
      cost: {
        total_usd: 0.4213,
        subagent_usd: 0.1,
        estimated: true,
      },
    };

    const snap = parseOfficialQuotaPayload(sample, '2026-12-01T18:00:00Z');
    expect(snap.source).toBe('statusline');
    expect(snap.email).toBe('developer@example.com');
    expect(snap.planTier).toBe('Pro');
    expect(snap.cliVersion).toBe('1.5.20');
    expect(snap.buckets).toHaveLength(3);
    expect(snap.buckets[0]).toMatchObject({
      id: 'gemini-5h',
      family: 'gemini',
      window: '5h',
      remainingFraction: 0.845,
    });
    expect(snap.cost?.totalUsd).toBeCloseTo(0.4213, 4);
    expect(snap.cost?.modelName).toBe('Gemini 4 Argon (Medium)');

    const point = snapshotToHistoryPoint(snap);
    expect(point).toMatchObject({
      gemini5h: 84.5,
      geminiWeekly: 93.8,
      thirdParty5h: 62,
    });
  });

  it('parses official `agy -p /usage --output-format json` nested groups & filters epoch sentinel timestamps', () => {
    const raw = `
Some CLI prefix note
{
  "command": {
    "name": "/usage",
    "data": {
      "email": "ultra.user@gmail.com",
      "plan_tier": "Google AI Ultra",
      "groups": [
        {
          "name": "Gemini Models",
          "buckets": [
            { "id": "gemini-5h", "window": "5h", "remaining_fraction": 0.91, "reset_time": "2026-12-01T23:00:00Z" },
            { "id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.77, "reset_time": "1970-01-01T00:00:00Z" }
          ]
        },
        {
          "name": "Claude and GPT models",
          "buckets": [
            { "id": "3p-weekly", "window": "weekly", "remaining_fraction": 0.55, "reset_time": "2026-12-05T10:00:00Z" }
          ]
        }
      ]
    }
  }
}`;

    const snap = parseOfficialQuotaPayload(raw, '2026-12-01T18:00:00Z');
    expect(snap.source).toBe('usage_json');
    expect(snap.planTier).toBe('Ultra');
    expect(snap.email).toBe('ultra.user@gmail.com');
    expect(snap.buckets).toHaveLength(3);
    const weekly = snap.buckets.find((b) => b.id === 'gemini-weekly');
    expect(weekly?.resetTime).toBeUndefined(); // epoch sentinel stripped
    const thirdParty = snap.buckets.find((b) => b.id === '3p-weekly');
    expect(thirdParty?.family).toBe('claude_gpt');
    expect(thirdParty?.window).toBe('weekly');
  });

  it('parses `/credits` JSON and merges cleanly into an existing quota snapshot', () => {
    const usageSnap = parseOfficialQuotaPayload({
      email: 'pro@example.com',
      quota: {
        'gemini-5h': { remaining_fraction: 0.72 },
      },
    });
    const creditsSnap = parseOfficialQuotaPayload({
      command: {
        data: {
          balance: 1250,
          used_this_cycle: 250,
          useG1Credits: true,
        },
      },
    });

    expect(creditsSnap.source).toBe('credits_json');
    expect(creditsSnap.credits?.balance).toBe(1250);

    const merged = mergeQuotaSnapshots(usageSnap, creditsSnap);
    expect(merged.buckets).toHaveLength(1);
    expect(merged.credits?.balance).toBe(1250);
    expect(merged.credits?.usedThisCycle).toBe(250);
    expect(merged.email).toBe('pro@example.com');
  });

  it('throws clear error messages on empty or unrelated JSON', () => {
    expect(() => parseOfficialQuotaPayload('')).toThrow();
    expect(() => parseOfficialQuotaPayload('not json at all')).toThrow();
    expect(() => parseOfficialQuotaPayload('{"hello":"world"}')).toThrow(/未识别到/);
  });
});
