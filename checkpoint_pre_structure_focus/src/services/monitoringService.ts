import {
  AppFeaturePreferences,
  AppNotification,
  DailyDayMeta,
  FinalReviewSnapshot,
  LiveDailyArchive,
  LiveQuoteState,
  LiveWorkspaceData,
  PriceAlertRule,
  SavedReport,
  createEmptyLiveInstrumentState,
  normalizeInstrumentSymbol,
  normalizeScenarioMeta,
} from '../types/journal';
import {
  computeDailyDisciplineDayStatus,
  deepClone,
  getIsoWeekKeyFromDate,
  getPreviousCalendarDate,
  getReportDateKeyInTimezone,
  isConflictCopyReport,
  parseLocaleDecimal,
} from '../utils/analysisUtils';
import { isQuoteStale } from './liveMarketService';

export interface EvaluatePriceAlertRulesParams {
  rules: PriceAlertRule[];
  pair: string;
  quote: LiveQuoteState;
  isInitialHydration?: boolean;
  isExplicitManualSubmit?: boolean;
  now?: number;
}

export interface EvaluatePriceAlertRulesResult {
  updatedRules: PriceAlertRule[];
  changedRules: PriceAlertRule[];
  notifications: Array<Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'>>;
}

function getRuleBounds(rule: PriceAlertRule): { low: number; high: number } | null {
  if (rule.condition === 'enters_zone') {
    const low = parseLocaleDecimal(rule.zoneLow);
    const high = parseLocaleDecimal(rule.zoneHigh);
    if (low === null || high === null) return null;
    return { low: Math.min(low, high), high: Math.max(low, high) };
  }
  const target = parseLocaleDecimal(rule.targetPrice);
  if (target === null) return null;
  return { low: target, high: target };
}

/**
 * Evaluates armed PriceAlertRule items strictly and honestly:
 * - Never triggers during initial hydration (captures baseline only).
 * - Never triggers on stale, NaN, out-of-order, or wrong-instrument quotes.
 * - `manual` rules ONLY trigger on explicit manual quote submission.
 * - `public_rest` rules ONLY trigger on fresh, non-stale public quotes.
 * - Detects true crossings (`crosses_above`, `crosses_below`) and zone jumps (`enters_zone` even when
 *   a fast move jumps past [zoneLow, zoneHigh] between samples).
 * - Emits clear `"Condition met when monitoring resumed"` context if significant monitoring gap elapsed.
 * - Marks `onceOnly` rules `'triggered'` until user explicitly Rearms.
 */
export function evaluatePriceAlertRules(
  params: EvaluatePriceAlertRulesParams
): EvaluatePriceAlertRulesResult {
  const {
    rules,
    pair,
    quote,
    isInitialHydration = false,
    isExplicitManualSubmit = false,
    now = Date.now(),
  } = params;

  const targetPair = normalizeInstrumentSymbol(pair || '');
  if (!targetPair || !quote || quote.price === null || !Number.isFinite(quote.price)) {
    return { updatedRules: rules, changedRules: [], notifications: [] };
  }

  if (quote.mode === 'public_rest' && isQuoteStale(quote, now)) {
    return { updatedRules: rules, changedRules: [], notifications: [] };
  }

  const price = quote.price;
  const quoteTs = quote.timestamp ?? quote.fetchedAt ?? now;
  const changedRules: PriceAlertRule[] = [];
  const notifications: Array<Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'>> = [];

  const updatedRules = rules.map((rule) => {
    if (normalizeInstrumentSymbol(rule.pair) !== targetPair) {
      return rule;
    }
    if (!rule.enabled || rule.status !== 'armed') {
      return rule;
    }

    // Source separation invariant
    if (rule.source === 'manual') {
      if (quote.mode !== 'manual' || !isExplicitManualSubmit) {
        return rule;
      }
    } else if (rule.source === 'public_rest') {
      if (quote.mode !== 'public_rest' || quote.status !== 'fresh') {
        return rule;
      }
    }

    // Out-of-order quote timestamp guard
    if (
      typeof rule.baselineTimestamp === 'number' &&
      quoteTs < rule.baselineTimestamp
    ) {
      return rule;
    }
    if (
      rule.lastEvaluatedAt &&
      typeof quote.timestamp === 'number' &&
      quote.timestamp < (rule.baselineTimestamp ?? 0)
    ) {
      return rule;
    }

    const bounds = getRuleBounds(rule);
    if (!bounds) {
      return rule;
    }

    // First sample / baseline capture or initial hydration never false-triggers
    if (
      isInitialHydration ||
      rule.baselinePrice === null ||
      rule.baselinePrice === undefined ||
      rule.lastEvaluatedPrice === null ||
      rule.lastEvaluatedPrice === undefined
    ) {
      const updated: PriceAlertRule = {
        ...rule,
        baselinePrice: price,
        baselineTimestamp: quoteTs,
        lastEvaluatedPrice: price,
        lastEvaluatedAt: now,
        updatedAt: now,
      };
      changedRules.push(updated);
      return updated;
    }

    const prevPrice = rule.lastEvaluatedPrice;
    let triggered = false;

    if (rule.condition === 'crosses_above') {
      triggered = prevPrice < bounds.high && price >= bounds.high;
    } else if (rule.condition === 'crosses_below') {
      triggered = prevPrice > bounds.low && price <= bounds.low;
    } else if (rule.condition === 'enters_zone') {
      const prevInside = prevPrice >= bounds.low && prevPrice <= bounds.high;
      const currInside = price >= bounds.low && price <= bounds.high;
      const jumpedThrough =
        (prevPrice < bounds.low && price > bounds.high) ||
        (prevPrice > bounds.high && price < bounds.low);
      triggered = (!prevInside && currInside) || jumpedThrough;
    }

    if (!triggered) {
      const updated: PriceAlertRule = {
        ...rule,
        lastEvaluatedPrice: price,
        lastEvaluatedAt: now,
        baselineTimestamp: Math.max(rule.baselineTimestamp ?? 0, quoteTs),
      };
      changedRules.push(updated);
      return updated;
    }

    const gapThreshold = Math.max((quote.staleThresholdMs || 60000) * 2, 120000);
    const resumedAfterGap =
      rule.lastEvaluatedAt !== null &&
      rule.lastEvaluatedAt !== undefined &&
      now - rule.lastEvaluatedAt > gapThreshold;

    const targetDesc =
      rule.condition === 'enters_zone'
        ? `${bounds.low}–${bounds.high}`
        : `${bounds.low}`;
    const condLabel =
      rule.condition === 'crosses_above'
        ? `crossed above ${targetDesc}`
        : rule.condition === 'crosses_below'
        ? `crossed below ${targetDesc}`
        : `entered/crossed zone ${targetDesc}`;

    const reasonText = resumedAfterGap
      ? `Condition met when monitoring resumed (${rule.pair}: ${prevPrice} → ${price}, ${condLabel})`
      : `${rule.pair} ${condLabel} (moved ${prevPrice} → ${price}, source: ${
          rule.source === 'public_rest' ? 'Public spot quote' : 'Manual price entry'
        })`;

    const planTag = rule.planDirection ? ` · Plan: ${rule.planDirection}` : '';
    notifications.push({
      type: 'price_zone',
      title: `${rule.pair}: ${rule.label || 'Price Alert'}${planTag}`,
      message: `${rule.pair} reached ${price} (${condLabel}). Check your Live setup plan and risk rules.`,
      triggerReason: reasonText,
      pair: rule.pair,
      dedupeKey: `alert_${rule.id}_${now}_${price}`,
      deepLink: {
        view: 'live',
        scenarioId: rule.linkedScenarioId,
      },
    });

    const nextRule: PriceAlertRule = {
      ...rule,
      lastEvaluatedPrice: price,
      lastEvaluatedAt: now,
      baselineTimestamp: Math.max(rule.baselineTimestamp ?? 0, quoteTs),
      lastTriggeredAt: now,
      lastTriggeredReason: reasonText,
      status: rule.onceOnly ? 'triggered' : 'armed',
      // Update baseline after firing for repeatable alerts so same tick won't re-fire until it leaves/re-crosses
      baselinePrice: price,
      updatedAt: now,
    };
    changedRules.push(nextRule);
    return nextRule;
  });

  return { updatedRules, changedRules, notifications };
}

/**
 * Auto-pauses any alert rules linked to a scenario whose validity has been marked 'Invalid'.
 */
export function findRulesToPauseForInvalidScenarios(
  rules: PriceAlertRule[],
  reports: SavedReport[]
): PriceAlertRule[] {
  const invalidScenarioIds = new Set<string>();
  for (const rep of reports || []) {
    for (const sc of rep.scenarios || []) {
      const meta = normalizeScenarioMeta(sc);
      if (meta.validity === 'Invalid' && sc.id) {
        invalidScenarioIds.add(sc.id);
      }
    }
  }
  if (invalidScenarioIds.size === 0) return [];

  const toPause: PriceAlertRule[] = [];
  const now = Date.now();
  for (const rule of rules) {
    if (
      rule.linkedScenarioId &&
      invalidScenarioIds.has(rule.linkedScenarioId) &&
      rule.status === 'armed'
    ) {
      toPause.push({
        ...rule,
        enabled: false,
        status: 'paused',
        lastTriggeredReason: 'Paused automatically because linked scenario was marked Invalid',
        updatedAt: now,
      });
    }
  }
  return toPause;
}

/**
 * Checks whether a new local day in `targetTimezone` requires archiving the current Live session
 * and resetting the daily session workspace while retaining history in `live_daily_archives`.
 */
export function checkAndPrepareLiveDailyRollover(params: {
  workspace: LiveWorkspaceData;
  todayDateKey: string;
  targetTimezone: string;
  existingArchives: LiveDailyArchive[];
  now?: number;
}): {
  rolledOver: boolean;
  archiveToSave?: LiveDailyArchive;
  nextWorkspace: LiveWorkspaceData;
} {
  const { workspace, todayDateKey, targetTimezone, existingArchives, now = Date.now() } = params;
  const currentSessionDate = (workspace.sessionDate || '').trim();

  // First-time stamp: bind today without creating an empty archive
  if (!currentSessionDate) {
    return {
      rolledOver: false,
      nextWorkspace: {
        ...workspace,
        sessionDate: todayDateKey,
        sessionTimezone: targetTimezone,
      },
    };
  }

  if (currentSessionDate >= todayDateKey) {
    // Same day or date moved backward via timezone change (do not wipe active session backward)
    if (workspace.sessionTimezone !== targetTimezone) {
      return {
        rolledOver: false,
        nextWorkspace: {
          ...workspace,
          sessionTimezone: targetTimezone,
        },
      };
    }
    return { rolledOver: false, nextWorkspace: workspace };
  }

  // Day rolled forward to a newer local calendar day!
  const alreadyArchived = existingArchives.some(
    (a) => a.sessionDate === currentSessionDate && a.ownerScope === workspace.ownerScope
  );

  const hasContent = Object.values(workspace.instruments || {}).some(
    (inst) =>
      Boolean((inst.marketConditionSummary || '').trim()) ||
      (inst.keyLevels || []).length > 0 ||
      (inst.scenarios || []).length > 0 ||
      (inst.events || []).length > 0 ||
      (inst.alerts || []).length > 0 ||
      inst.quote?.price !== null
  );

  const archiveToSave: LiveDailyArchive | undefined =
    !alreadyArchived && hasContent
      ? {
          id: `live_arch_${workspace.ownerScope}_${currentSessionDate}`,
          ownerScope: workspace.ownerScope,
          sessionDate: currentSessionDate,
          timezone: workspace.sessionTimezone || targetTimezone,
          archivedAt: now,
          workspaceSnapshot: deepClone(workspace),
        }
      : undefined;

  const freshInstruments: Record<string, ReturnType<typeof createEmptyLiveInstrumentState>> = {};
  for (const key of Object.keys(workspace.instruments || {})) {
    freshInstruments[key] = createEmptyLiveInstrumentState(key);
  }
  if (!freshInstruments[workspace.activePair]) {
    freshInstruments[workspace.activePair] = createEmptyLiveInstrumentState(workspace.activePair);
  }

  const nextWorkspace: LiveWorkspaceData = {
    ...workspace,
    sessionDate: todayDateKey,
    sessionTimezone: targetTimezone,
    instruments: freshInstruments,
    updatedAt: now,
  };

  return {
    rolledOver: true,
    archiveToSave,
    nextWorkspace,
  };
}

/**
 * Evaluates whether to create up to 1 grouped previous-day review reminder notification
 * on first eligible open of a new local day (never for today).
 */
export function buildPreviousDayReviewReminderNotification(params: {
  ownerScope: string;
  timezone: string;
  todayDateKey: string;
  reports: SavedReport[];
  finalReviews: FinalReviewSnapshot[];
  dailyMetas: DailyDayMeta[];
  existingNotifications: AppNotification[];
  prefs: AppFeaturePreferences;
  now?: number;
}): Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'> | null {
  const {
    ownerScope,
    timezone,
    todayDateKey,
    reports,
    finalReviews,
    dailyMetas,
    existingNotifications,
    prefs,
    now = Date.now(),
  } = params;

  if (!prefs.enableReviewReminders || !todayDateKey) {
    return null;
  }

  const dedupeKey = `review_rem_${ownerScope}_${todayDateKey}`;
  const existingToday = existingNotifications.find((n) => n.dedupeKey === dedupeKey);
  if (existingToday) {
    if (existingToday.dismissed) return null;
    if (existingToday.snoozedUntil && now < existingToday.snoozedUntil) return null;
    // Already created for today
    return null;
  }

  // Respect active snooze on any recent reminder
  const activeSnooze = existingNotifications.some(
    (n) =>
      n.type === 'review_reminder' &&
      !n.dismissed &&
      typeof n.snoozedUntil === 'number' &&
      now < n.snoozedUntil
  );
  if (activeSnooze) {
    return null;
  }

  const finalizedDailyKeys = new Set(
    finalReviews.filter((r) => r.periodType === 'daily').map((r) => r.periodKey)
  );
  const finalizedWeeklyKeys = new Set(
    finalReviews.filter((r) => r.periodType === 'weekly').map((r) => r.periodKey)
  );

  // Collect candidate past dates from last 7 days strictly < todayDateKey
  const activityDates = new Set<string>();
  for (const r of reports || []) {
    if (!r || !r.id || r.id === 'active_draft' || r.id === 'draft' || isConflictCopyReport(r)) {
      continue;
    }
    const rDate = getReportDateKeyInTimezone(r, timezone);
    if (rDate && rDate < todayDateKey) {
      activityDates.add(rDate);
    }
    for (const tr of r.trades || []) {
      const trDate = (tr.closedDate || tr.date || '').trim() || rDate;
      if (trDate && trDate < todayDateKey) {
        activityDates.add(trDate);
      }
    }
  }
  for (const m of dailyMetas || []) {
    if (m.date && m.date < todayDateKey && ((m.overallNote || '').trim() || (m.manualDailyPnl || '').trim())) {
      activityDates.add(m.date);
    }
  }

  const yesterday = getPreviousCalendarDate(todayDateKey);
  const sevenDaysAgo = (() => {
    let cur = todayDateKey;
    for (let i = 0; i < 7; i++) {
      cur = getPreviousCalendarDate(cur);
    }
    return cur;
  })();

  if (prefs.includeEmptyReviewReminderDays && yesterday) {
    activityDates.add(yesterday);
  }

  const eligibleMissing = Array.from(activityDates)
    .filter((d) => d < todayDateKey && (!sevenDaysAgo || d >= sevenDaysAgo))
    .filter((d) => {
      if (finalizedDailyKeys.has(d)) return false;
      if (prefs.weeklyCompletesDailyReview) {
        const wk = getIsoWeekKeyFromDate(d);
        if (wk && finalizedWeeklyKeys.has(wk)) return false;
      }
      return true;
    })
    .sort((a, b) => b.localeCompare(a));

  if (eligibleMissing.length === 0) {
    return null;
  }

  // Respect if user already dismissed reminder for the exact most recent missing date today
  const primaryDate = eligibleMissing[0];
  const dismissedForPrimary = existingNotifications.some(
    (n) =>
      n.type === 'review_reminder' &&
      n.dismissed &&
      n.deepLink?.reviewDate === primaryDate
  );
  if (dismissedForPrimary && eligibleMissing.length === 1) {
    return null;
  }

  const count = eligibleMissing.length;
  const title =
    count === 1
      ? `Previous-day review pending (${primaryDate})`
      : `${count} recent trading days need final review`;

  const message =
    count === 1
      ? `Finalize your daily review for ${primaryDate} and export your immutable review PDF.`
      : `Unfinalized days: ${eligibleMissing.slice(0, 3).join(', ')}${
          count > 3 ? ` +${count - 3} more` : ''
        }. Review and finalize them in Reports.`;

  return {
    type: 'review_reminder',
    title,
    message,
    triggerReason: `New local day (${todayDateKey}) in ${timezone} with ${count} unfinalized day(s)`,
    dedupeKey,
    deepLink: {
      view: 'reports',
      reviewDate: primaryDate,
      periodType: 'daily',
    },
  };
}

/**
 * Evaluates whether to emit at most one calm in-app Daily Discipline reminder for today.
 * Strictly local-only and process-oriented (never implies taking a trade is required).
 */
export function buildDailyDisciplineReminderNotification(params: {
  ownerScope: string;
  timezone: string;
  todayDateKey: string;
  reports: SavedReport[];
  finalReviews: FinalReviewSnapshot[];
  existingNotifications: AppNotification[];
  prefs: AppFeaturePreferences;
  now?: number;
}): Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'> | null {
  const {
    ownerScope,
    timezone,
    todayDateKey,
    reports,
    finalReviews,
    existingNotifications,
    prefs,
    now = Date.now(),
  } = params;

  const ddConfig = prefs.dailyDiscipline;
  if (!ddConfig?.enabled || !ddConfig?.enableInAppReminder || !todayDateKey) {
    return null;
  }

  const dedupeKey = `daily_discipline_rem_${ownerScope}_${todayDateKey}`;
  const existing = existingNotifications.find((n) => n.dedupeKey === dedupeKey);
  if (existing) {
    return null;
  }

  const activeSnooze = existingNotifications.some(
    (n) =>
      n.type === 'daily_discipline' &&
      !n.dismissed &&
      typeof n.snoozedUntil === 'number' &&
      now < n.snoozedUntil
  );
  if (activeSnooze) {
    return null;
  }

  const dayStatus = computeDailyDisciplineDayStatus({
    dateKey: todayDateKey,
    reports,
    finalReviews,
    featurePreferences: prefs,
    timezone,
    todayDateKey,
  });

  if (
    dayStatus.status === 'Disabled' ||
    dayStatus.status === 'Rest day' ||
    dayStatus.status === 'Completed'
  ) {
    return null;
  }

  const remainingAnalyses = Math.max(0, dayStatus.analysisTarget - dayStatus.analysesCompleted);
  const remainingAssessments = Math.max(
    0,
    dayStatus.closingAssessmentTarget - dayStatus.closingAssessmentsCompleted
  );

  const parts: string[] = [];
  if (remainingAnalyses > 0) {
    parts.push(`${remainingAnalyses} saved ${remainingAnalyses === 1 ? 'analysis' : 'analyses'}`);
  }
  if (remainingAssessments > 0) {
    parts.push(
      `${remainingAssessments} closing ${remainingAssessments === 1 ? 'assessment' : 'assessments'}`
    );
  }

  return {
    type: 'daily_discipline',
    title: `Daily Discipline progress (${todayDateKey})`,
    message: `Remaining today: ${parts.join(' and ')}. Process goals count analyses and closing assessments — no trade is required.`,
    triggerReason: `Active Daily Discipline reminder (${dayStatus.analysesCompleted}/${dayStatus.analysisTarget} analyses, ${dayStatus.closingAssessmentsCompleted}/${dayStatus.closingAssessmentTarget} assessments in ${timezone})`,
    dedupeKey,
    deepLink: {
      view: 'performance',
    },
  };
}
