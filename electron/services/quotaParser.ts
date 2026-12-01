import type {
  CreditsSummary,
  ModelFamily,
  PlanTier,
  QuotaBucket,
  QuotaHistoryPoint,
  QuotaSnapshot,
  QuotaWindow,
  SessionCostSummary,
} from './types';

function clampFraction(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v > 1 && v <= 100) return Math.min(1, Math.max(0, v / 100));
  return Math.min(1, Math.max(0, v));
}

export function normalizePlanTier(raw?: unknown): PlanTier {
  if (typeof raw !== 'string' || !raw.trim()) return 'Unknown';
  const s = raw.trim().toLowerCase();
  if (s.includes('ultra')) return 'Ultra';
  if (s.includes('pro')) return 'Pro';
  if (s.includes('enterprise') || s.includes('business') || s.includes('team')) return 'Enterprise';
  if (s.includes('starter') || s.includes('free')) return 'Starter';
  if (s.includes('api')) return 'API Key';
  return 'Unknown';
}

export function classifyBucket(id: string, groupName = '', windowHint = ''): {
  family: ModelFamily;
  window: QuotaWindow;
  label: string;
} {
  const combined = `${id} ${groupName} ${windowHint}`.toLowerCase();

  let family: ModelFamily = 'other';
  if (combined.includes('argon')) {
    family = 'argon';
  } else if (
    combined.includes('3p') ||
    combined.includes('claude') ||
    combined.includes('gpt') ||
    combined.includes('anthropic') ||
    combined.includes('third')
  ) {
    family = 'claude_gpt';
  } else if (
    combined.includes('gemini') ||
    combined.includes('neon') ||
    combined.includes('carbon') ||
    combined.includes('hydrogen') ||
    combined.includes('flash')
  ) {
    family = 'gemini';
  }

  let window: QuotaWindow = 'other';
  if (
    combined.includes('5h') ||
    combined.includes('five_hour') ||
    combined.includes('five-hour') ||
    combined.includes('5-hour') ||
    combined.includes('5 hour') ||
    combined.includes('sprint')
  ) {
    window = '5h';
  } else if (
    combined.includes('week') ||
    combined.includes('7d') ||
    combined.includes('7-day') ||
    combined.includes('seven')
  ) {
    window = 'weekly';
  }

  const familyNameMap: Record<ModelFamily, string> = {
    gemini: 'Gemini 模型组',
    claude_gpt: 'Claude & GPT 模型组',
    argon: 'Gemini Argon 专属',
    other: groupName.trim() || id,
  };
  const windowNameMap: Record<QuotaWindow, string> = {
    '5h': '5 小时窗口',
    weekly: '周额度',
    other: windowHint.trim() || '额度',
  };

  const label =
    family === 'other' && window === 'other'
      ? groupName.trim() || id
      : `${familyNameMap[family]} · ${windowNameMap[window]}`;

  return { family, window, label };
}

function toOptionalIso(val: unknown): string | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  const parsed = Date.parse(val);
  if (Number.isNaN(parsed)) return undefined;
  // Filter epoch sentinel timestamps (e.g. 1970-01-01)
  if (parsed < Date.UTC(2020, 0, 1)) return undefined;
  return new Date(parsed).toISOString();
}

function extractBucketFromObject(
  id: string,
  obj: Record<string, unknown>,
  groupName = ''
): QuotaBucket | null {
  const fracRaw =
    obj.remaining_fraction ??
    obj.remainingFraction ??
    obj.remaining_ratio ??
    obj.remainingRatio;
  const pctRaw = obj.remaining_percentage ?? obj.remainingPercentage ?? obj.remaining_percent;
  const amtRaw = obj.remaining_amount ?? obj.remainingAmount;

  let remainingFraction: number | null = null;
  if (typeof fracRaw === 'number' && Number.isFinite(fracRaw)) {
    remainingFraction = clampFraction(fracRaw);
  } else if (typeof pctRaw === 'number' && Number.isFinite(pctRaw)) {
    remainingFraction = clampFraction(pctRaw / 100);
  } else if (typeof amtRaw === 'number' && Number.isFinite(amtRaw)) {
    remainingFraction = amtRaw <= 1 ? clampFraction(amtRaw) : clampFraction(amtRaw / 100);
  }

  if (remainingFraction === null) return null;

  const windowHint =
    typeof obj.window === 'string'
      ? obj.window
      : typeof obj.window_label === 'string'
        ? obj.window_label
        : typeof obj.windowType === 'string'
          ? obj.windowType
          : '';

  const resetTime = toOptionalIso(obj.reset_time ?? obj.resetTime ?? obj.resets_at);
  const resetSecRaw = obj.reset_in_seconds ?? obj.resetInSeconds ?? obj.seconds_to_reset;
  let resetInSeconds =
    typeof resetSecRaw === 'number' && Number.isFinite(resetSecRaw) && resetSecRaw > 0
      ? Math.round(resetSecRaw)
      : undefined;

  if (!resetInSeconds && resetTime) {
    const diff = Math.round((Date.parse(resetTime) - Date.now()) / 1000);
    if (diff > 0) resetInSeconds = diff;
  }

  const classified = classifyBucket(id, groupName, windowHint);
  return {
    id,
    label: classified.label,
    family: classified.family,
    window: classified.window,
    remainingFraction,
    remainingAmount: typeof amtRaw === 'number' && Number.isFinite(amtRaw) ? amtRaw : undefined,
    resetTime,
    resetInSeconds,
    disabled: Boolean(obj.disabled),
  };
}

function parseCreditsObject(obj: Record<string, unknown>, nowIso: string): CreditsSummary | undefined {
  const data =
    (obj.command as Record<string, unknown> | undefined)?.data &&
    typeof (obj.command as Record<string, unknown>).data === 'object'
      ? ((obj.command as Record<string, unknown>).data as Record<string, unknown>)
      : (obj.credits && typeof obj.credits === 'object'
          ? (obj.credits as Record<string, unknown>)
          : obj);

  const balanceRaw =
    data.balance ??
    data.remaining_credits ??
    data.remainingCredits ??
    data.active_balance ??
    data.activeBalance ??
    data.available_credits;
  const usedRaw =
    data.used_this_cycle ??
    data.usedThisCycle ??
    data.consumed_credits ??
    data.consumedCredits ??
    data.cycle_usage;

  if (typeof balanceRaw !== 'number' && typeof usedRaw !== 'number') {
    return undefined;
  }

  return {
    balance: typeof balanceRaw === 'number' && Number.isFinite(balanceRaw) ? balanceRaw : undefined,
    usedThisCycle: typeof usedRaw === 'number' && Number.isFinite(usedRaw) ? usedRaw : undefined,
    unit: typeof data.unit === 'string' ? data.unit : 'AI Credits',
    useG1Credits: typeof data.useG1Credits === 'boolean' ? data.useG1Credits : undefined,
    updatedAt: nowIso,
  };
}

function sortBuckets(buckets: QuotaBucket[]): QuotaBucket[] {
  const familyOrder: Record<ModelFamily, number> = {
    gemini: 0,
    claude_gpt: 1,
    argon: 2,
    other: 3,
  };
  const windowOrder: Record<QuotaWindow, number> = {
    '5h': 0,
    weekly: 1,
    other: 2,
  };
  return [...buckets].sort((a, b) => {
    const fDiff = familyOrder[a.family] - familyOrder[b.family];
    if (fDiff !== 0) return fDiff;
    const wDiff = windowOrder[a.window] - windowOrder[b.window];
    if (wDiff !== 0) return wDiff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Parse official Antigravity JSON outputs:
 * 1) Official `statusLine` JSON payload (from ~/.gemini/antigravity-cli/settings.json hook)
 * 2) Official `agy -p /usage --output-format json` payload (command.data.groups[].buckets[])
 * 3) Official `agy -p /credits --output-format json` payload
 */
export function parseOfficialQuotaPayload(
  rawInput: string | Record<string, unknown>,
  capturedAt = new Date().toISOString()
): QuotaSnapshot {
  let parsed: Record<string, unknown>;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new Error('输入内容为空，请粘贴 JSON 数据或选择快照文件。');
    }
    // Support JSON embedded after CLI banner lines by finding first '{' and last '}'
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      throw new Error('未检测到有效的 JSON 对象（需要包含 {...} 结构）。');
    }
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    try {
      const obj = JSON.parse(candidate);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        throw new Error('根节点必须是 JSON 对象。');
      }
      parsed = obj as Record<string, unknown>;
    } catch (err) {
      throw new Error(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    parsed = rawInput;
  }

  const bucketsMap = new Map<string, QuotaBucket>();
  let source: QuotaSnapshot['source'] = 'manual';

  // Case 1: Official statusLine JSON format (`quota: { "gemini-weekly": { remaining_fraction, ... } }`)
  if (parsed.quota && typeof parsed.quota === 'object' && !Array.isArray(parsed.quota)) {
    source = 'statusline';
    for (const [bucketId, rawBucket] of Object.entries(parsed.quota as Record<string, unknown>)) {
      if (rawBucket && typeof rawBucket === 'object' && !Array.isArray(rawBucket)) {
        const b = extractBucketFromObject(bucketId, rawBucket as Record<string, unknown>);
        if (b) bucketsMap.set(b.id, b);
      }
    }
  }

  // Case 2: Official `agy -p /usage --output-format json` (`command.data.groups[].buckets[]` or `groups[].buckets[]`)
  const commandData =
    parsed.command && typeof parsed.command === 'object'
      ? ((parsed.command as Record<string, unknown>).data as Record<string, unknown> | undefined)
      : undefined;
  const groupsCandidate =
    (commandData && Array.isArray(commandData.groups) ? commandData.groups : undefined) ??
    (Array.isArray(parsed.groups) ? parsed.groups : undefined) ??
    (parsed.data && typeof parsed.data === 'object' && Array.isArray((parsed.data as Record<string, unknown>).groups)
      ? ((parsed.data as Record<string, unknown>).groups as unknown[])
      : undefined);

  if (groupsCandidate) {
    source = 'usage_json';
    for (const grp of groupsCandidate) {
      if (!grp || typeof grp !== 'object') continue;
      const g = grp as Record<string, unknown>;
      const groupName =
        typeof g.name === 'string'
          ? g.name
          : typeof g.display_name === 'string'
            ? g.display_name
            : typeof g.id === 'string'
              ? g.id
              : '';
      const groupBuckets = Array.isArray(g.buckets) ? g.buckets : [];
      for (let i = 0; i < groupBuckets.length; i++) {
        const rb = groupBuckets[i];
        if (!rb || typeof rb !== 'object') continue;
        const bObj = rb as Record<string, unknown>;
        const win = typeof bObj.window === 'string' ? bObj.window : `bucket-${i}`;
        const bucketId =
          typeof bObj.id === 'string' && bObj.id.trim()
            ? bObj.id.trim()
            : `${groupName || 'model'}-${win}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const b = extractBucketFromObject(bucketId, bObj, groupName);
        if (b) bucketsMap.set(b.id, b);
      }
    }
  }

  // Case 3: Direct flat buckets array
  const flatBuckets =
    (commandData && Array.isArray(commandData.buckets) ? commandData.buckets : undefined) ??
    (Array.isArray(parsed.buckets) ? parsed.buckets : undefined);
  if (flatBuckets) {
    if (source === 'manual') source = 'usage_json';
    for (let i = 0; i < flatBuckets.length; i++) {
      const rb = flatBuckets[i];
      if (!rb || typeof rb !== 'object') continue;
      const bObj = rb as Record<string, unknown>;
      const bucketId =
        typeof bObj.id === 'string' && bObj.id.trim() ? bObj.id.trim() : `bucket-${i}`;
      const b = extractBucketFromObject(
        bucketId,
        bObj,
        typeof bObj.group === 'string' ? bObj.group : ''
      );
      if (b) bucketsMap.set(b.id, b);
    }
  }

  const credits = parseCreditsObject(parsed, capturedAt);
  if (credits && bucketsMap.size === 0) {
    source = 'credits_json';
  }

  // Cost summary (from statusLine JSON)
  let cost: SessionCostSummary | undefined;
  if (parsed.cost && typeof parsed.cost === 'object' && !Array.isArray(parsed.cost)) {
    const c = parsed.cost as Record<string, unknown>;
    if (typeof c.total_usd === 'number' && Number.isFinite(c.total_usd)) {
      const modelObj =
        parsed.model && typeof parsed.model === 'object'
          ? (parsed.model as Record<string, unknown>)
          : undefined;
      cost = {
        totalUsd: c.total_usd,
        subagentUsd: typeof c.subagent_usd === 'number' ? c.subagent_usd : 0,
        estimated: Boolean(c.estimated),
        modelName:
          typeof modelObj?.display_name === 'string'
            ? modelObj.display_name
            : typeof modelObj?.id === 'string'
              ? modelObj.id
              : undefined,
        updatedAt: capturedAt,
      };
    }
  }

  const email =
    typeof parsed.email === 'string' && parsed.email.includes('@')
      ? parsed.email.trim()
      : typeof commandData?.email === 'string' && commandData.email.includes('@')
        ? commandData.email.trim()
        : undefined;

  const planTierRaw = parsed.plan_tier ?? parsed.planTier ?? commandData?.plan_tier ?? commandData?.tier;
  const planTier = planTierRaw ? normalizePlanTier(planTierRaw) : undefined;
  const cliVersion = typeof parsed.version === 'string' ? parsed.version : undefined;

  const buckets = sortBuckets(Array.from(bucketsMap.values()));

  if (buckets.length === 0 && !credits && !email && !cost) {
    throw new Error(
      'JSON 解析成功，但未识别到 Antigravity 额度字段（如 quota、groups[].buckets 或 credits）。请确认来自 statusLine 或 `agy -p /usage --output-format json`。'
    );
  }

  return {
    source,
    capturedAt,
    email,
    planTier,
    cliVersion,
    buckets,
    credits,
    cost,
  };
}

export function mergeQuotaSnapshots(
  prev: QuotaSnapshot | undefined,
  incoming: QuotaSnapshot
): QuotaSnapshot {
  if (!prev) return incoming;

  const mergedMap = new Map<string, QuotaBucket>();
  for (const b of prev.buckets) mergedMap.set(b.id, b);
  for (const b of incoming.buckets) mergedMap.set(b.id, b);

  return {
    source: incoming.source,
    capturedAt: incoming.capturedAt,
    email: incoming.email ?? prev.email,
    planTier: incoming.planTier && incoming.planTier !== 'Unknown' ? incoming.planTier : prev.planTier,
    cliVersion: incoming.cliVersion ?? prev.cliVersion,
    buckets: sortBuckets(Array.from(mergedMap.values())),
    credits: incoming.credits
      ? { ...(prev.credits ?? {}), ...incoming.credits }
      : prev.credits,
    cost: incoming.cost ?? prev.cost,
  };
}

export function snapshotToHistoryPoint(snapshot: QuotaSnapshot): QuotaHistoryPoint | null {
  if (snapshot.buckets.length === 0) return null;
  const point: QuotaHistoryPoint = { capturedAt: snapshot.capturedAt };
  let hasAny = false;

  for (const b of snapshot.buckets) {
    const pct = Math.round(b.remainingFraction * 1000) / 10;
    if (b.family === 'gemini' && b.window === '5h') {
      point.gemini5h = pct;
      hasAny = true;
    } else if (b.family === 'gemini' && b.window === 'weekly') {
      point.geminiWeekly = pct;
      hasAny = true;
    } else if (b.family === 'claude_gpt' && b.window === '5h') {
      point.thirdParty5h = pct;
      hasAny = true;
    } else if (b.family === 'claude_gpt' && b.window === 'weekly') {
      point.thirdPartyWeekly = pct;
      hasAny = true;
    } else if (b.family === 'argon') {
      point.argonWeekly = pct;
      hasAny = true;
    }
  }

  return hasAny ? point : null;
}
