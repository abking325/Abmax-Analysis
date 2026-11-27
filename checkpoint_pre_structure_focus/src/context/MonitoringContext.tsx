import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppFeaturePreferences,
  AppNotification,
  DailyDayMeta,
  FinalReviewSnapshot,
  LiveDailyArchive,
  LiveQuoteState,
  LiveWorkspaceData,
  PriceAlertRule,
  ReviewDraftRecord,
  ReviewPeriodType,
  SavedReport,
  createDefaultAppFeaturePreferences,
  createEmptyLiveInstrumentState,
  createInitialLiveWorkspace,
  normalizeAppFeaturePreferences,
  normalizeInstrumentSymbol,
} from '../types/journal';
import {
  clearAppNotifications,
  deletePriceAlertRule,
  deleteReviewDraft as deleteReviewDraftDb,
  getAllDailyDayMetas,
  getAllReviewDrafts,
  getAppNotifications,
  getFinalReviews,
  getLiveDailyArchives,
  getLiveWorkspace,
  getPriceAlertRules,
  getReviewDraft as getReviewDraftDb,
  getUserFeaturePreferences,
  markAllNotificationsRead,
  markNotificationRead,
  normalizeAccountScope,
  saveAppNotification,
  saveDailyDayMeta,
  saveLiveDailyArchive,
  saveLiveWorkspace,
  savePriceAlertRule,
  saveReviewDraft as saveReviewDraftDb,
  saveUserFeaturePreferences,
  updateAppNotification,
} from '../services/db';
import {
  evaluateLiveScenarioConditions,
  fetchPublicQuoteForPair,
  isQuoteStale,
} from '../services/liveMarketService';
import {
  buildDailyDisciplineReminderNotification,
  buildPreviousDayReviewReminderNotification,
  checkAndPrepareLiveDailyRollover,
  evaluatePriceAlertRules,
  findRulesToPauseForInvalidScenarios,
} from '../services/monitoringService';
import {
  deepClone,
  formatDateInTimezone,
  updateDailyDisciplineGoalWithHistory,
} from '../utils/analysisUtils';
import { DailyDisciplineGoalsConfig } from '../types/journal';

export interface MonitoringContextValue {
  featurePreferences: AppFeaturePreferences;
  updateFeaturePreferences: (patch: Partial<AppFeaturePreferences>) => Promise<AppFeaturePreferences>;
  updateDailyDisciplineGoals: (
    patch: Partial<DailyDisciplineGoalsConfig>,
    effectiveDate?: string
  ) => Promise<AppFeaturePreferences>;
  applySyncedFeaturePreferences: (prefs: AppFeaturePreferences) => Promise<AppFeaturePreferences>;
  resetFeaturePreferenceGroup: (
    keys: Array<keyof AppFeaturePreferences>
  ) => Promise<AppFeaturePreferences>;
  liveWorkspace: LiveWorkspaceData;
  updateLiveWorkspace: (
    updater: (prev: LiveWorkspaceData) => LiveWorkspaceData
  ) => Promise<LiveWorkspaceData>;
  reloadLiveWorkspace: () => Promise<LiveWorkspaceData>;
  liveDailyArchives: LiveDailyArchive[];
  markArchiveSaved: (
    archiveId: string,
    opts: { journalEntryId?: string; reflectionAdded?: boolean }
  ) => Promise<void>;
  alertRules: PriceAlertRule[];
  saveAlertRule: (rule: PriceAlertRule) => Promise<PriceAlertRule>;
  deleteAlertRule: (id: string) => Promise<void>;
  rearmAlertRule: (id: string) => Promise<void>;
  togglePauseAlertRule: (id: string) => Promise<void>;
  notifications: AppNotification[];
  unreadCount: number;
  isNotificationCentreOpen: boolean;
  setIsNotificationCentreOpen: (open: boolean) => void;
  emitNotification: (
    input: Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'>
  ) => Promise<void>;
  markAsRead: (id: string, read?: boolean) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  clearNotifications: () => Promise<void>;
  snoozeReviewReminder: (id: string, hours?: number) => Promise<void>;
  dismissNotification: (id: string) => Promise<void>;
  isMonitoringActive: boolean;
  isMonitoringFresh: boolean;
  lastMonitoringError: string | null;
  refreshPublicQuote: (pair: string) => Promise<LiveQuoteState | null>;
  submitManualQuote: (
    pair: string,
    price: number,
    priceType?: 'last' | 'bid' | 'ask' | 'manual',
    extra?: { bid?: number | null; ask?: number | null }
  ) => Promise<void>;
  finalReviews: FinalReviewSnapshot[];
  reviewDrafts: ReviewDraftRecord[];
  dailyMetas: DailyDayMeta[];
  refreshReviewsAndDayMetas: () => Promise<void>;
  getReviewDraft: (periodType: ReviewPeriodType, periodKey: string) => Promise<ReviewDraftRecord | null>;
  saveReviewDraft: (
    draft: Omit<ReviewDraftRecord, 'id' | 'ownerScope' | 'updatedAt'>
  ) => Promise<ReviewDraftRecord>;
  deleteReviewDraft: (periodType: ReviewPeriodType, periodKey: string) => Promise<void>;
  saveDayMeta: (meta: Omit<DailyDayMeta, 'id' | 'ownerScope' | 'updatedAt'>) => Promise<DailyDayMeta>;
}

const MonitoringContext = createContext<MonitoringContextValue | null>(null);

export const MonitoringProvider: React.FC<{
  userId?: string | null;
  reports: SavedReport[];
  children: React.ReactNode;
}> = ({ userId, reports, children }) => {
  const scope = useMemo(() => normalizeAccountScope(userId), [userId]);

  const [featurePreferences, setFeaturePreferences] = useState<AppFeaturePreferences>(() =>
    createDefaultAppFeaturePreferences()
  );
  const [liveWorkspace, setLiveWorkspace] = useState<LiveWorkspaceData>(() =>
    createInitialLiveWorkspace(scope)
  );
  const [liveDailyArchives, setLiveDailyArchives] = useState<LiveDailyArchive[]>([]);
  const [alertRules, setAlertRules] = useState<PriceAlertRule[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [finalReviews, setFinalReviews] = useState<FinalReviewSnapshot[]>([]);
  const [reviewDrafts, setReviewDrafts] = useState<ReviewDraftRecord[]>([]);
  const [dailyMetas, setDailyMetas] = useState<DailyDayMeta[]>([]);
  const [isNotificationCentreOpen, setIsNotificationCentreOpen] = useState(false);
  const [lastMonitoringError, setLastMonitoringError] = useState<string | null>(null);
  const [hydratedScope, setHydratedScope] = useState<string | null>(null);

  const liveWorkspaceRef = useRef(liveWorkspace);
  useEffect(() => {
    liveWorkspaceRef.current = liveWorkspace;
  }, [liveWorkspace]);

  const alertRulesRef = useRef(alertRules);
  useEffect(() => {
    alertRulesRef.current = alertRules;
  }, [alertRules]);

  const prefsRef = useRef(featurePreferences);
  useEffect(() => {
    prefsRef.current = featurePreferences;
  }, [featurePreferences]);

  const reportsRef = useRef(reports);
  useEffect(() => {
    reportsRef.current = reports;
  }, [reports]);

  const pollSeqRef = useRef(0);
  const wsWriteQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const reminderCheckedForDayRef = useRef<string>('');

  const disciplineReminderCheckedForDayRef = useRef<string>('');

  // Emit notification honoring preference filters & dedupe
  const emitNotification = useCallback(
    async (input: Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'>) => {
      const prefs = prefsRef.current;
      if (input.type === 'confirmed_alignment' && !prefs.enableAlignmentNotifications) {
        return;
      }
      if (input.type === 'price_zone' && !prefs.enablePriceAlertNotifications) {
        return;
      }
      if (input.type === 'review_reminder' && !prefs.enableReviewReminders) {
        return;
      }
      if (
        input.type === 'daily_discipline' &&
        (!prefs.dailyDiscipline?.enabled || !prefs.dailyDiscipline?.enableInAppReminder)
      ) {
        return;
      }

      const now = Date.now();
      const newNotif: AppNotification = {
        ...input,
        id: `notif_${now}_${Math.random().toString(36).slice(2, 7)}`,
        ownerScope: scope,
        read: false,
        createdAt: now,
      };
      const saved = await saveAppNotification(newNotif, userId);
      setNotifications((prev) => {
        if (prev.some((n) => n.id === saved.id)) return prev;
        return [saved, ...prev];
      });
    },
    [scope, userId]
  );

  // Hydrate all scoped monitoring/preferences/review state on account change
  useEffect(() => {
    let cancelled = false;
    setHydratedScope(null);
    reminderCheckedForDayRef.current = '';
    disciplineReminderCheckedForDayRef.current = '';
    pollSeqRef.current += 1;

    (async () => {
      try {
        const [
          loadedPrefs,
          loadedWs,
          loadedArchives,
          loadedRules,
          loadedNotifs,
          loadedReviews,
          loadedReviewDrafts,
          loadedMetas,
        ] = await Promise.all([
          getUserFeaturePreferences(userId),
          getLiveWorkspace(userId),
          getLiveDailyArchives(userId),
          getPriceAlertRules(userId),
          getAppNotifications(userId),
          getFinalReviews(userId),
          getAllReviewDrafts(userId),
          getAllDailyDayMetas(userId),
        ]);
        if (cancelled) return;

        const todayKey = formatDateInTimezone(new Date(), loadedPrefs.timezone);
        const rollover = checkAndPrepareLiveDailyRollover({
          workspace: loadedWs,
          todayDateKey: todayKey,
          targetTimezone: loadedPrefs.timezone,
          existingArchives: loadedArchives,
        });

        let effectiveArchives = loadedArchives;
        let effectiveWs = rollover.nextWorkspace;
        if (rollover.archiveToSave) {
          const savedArch = await saveLiveDailyArchive(rollover.archiveToSave, userId);
          if (cancelled) return;
          effectiveArchives = [savedArch, ...loadedArchives];
        }
        if (rollover.rolledOver || effectiveWs.sessionDate !== loadedWs.sessionDate || effectiveWs.sessionTimezone !== loadedWs.sessionTimezone) {
          effectiveWs = await saveLiveWorkspace(effectiveWs, userId);
          if (cancelled) return;
        }

        setFeaturePreferences(loadedPrefs);
        prefsRef.current = loadedPrefs;
        setLiveWorkspace(effectiveWs);
        liveWorkspaceRef.current = effectiveWs;
        setLiveDailyArchives(effectiveArchives);
        setAlertRules(loadedRules);
        alertRulesRef.current = loadedRules;
        setNotifications(loadedNotifs);
        setFinalReviews(loadedReviews);
        setReviewDrafts(loadedReviewDrafts);
        setDailyMetas(loadedMetas);
        setHydratedScope(scope);
      } catch (err) {
        console.warn('[MonitoringContext] Hydration warning:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scope, userId]);

  const refreshReviewsAndDayMetas = useCallback(async () => {
    const [loadedReviews, loadedDrafts, loadedMetas] = await Promise.all([
      getFinalReviews(userId),
      getAllReviewDrafts(userId),
      getAllDailyDayMetas(userId),
    ]);
    setFinalReviews(loadedReviews);
    setReviewDrafts(loadedDrafts);
    setDailyMetas(loadedMetas);
  }, [userId]);

  const getReviewDraftHandler = useCallback(
    async (periodType: ReviewPeriodType, periodKey: string) => {
      return getReviewDraftDb(periodType, periodKey, userId);
    },
    [userId]
  );

  const saveReviewDraftHandler = useCallback(
    async (draft: Omit<ReviewDraftRecord, 'id' | 'ownerScope' | 'updatedAt'>) => {
      const saved = await saveReviewDraftDb(draft, userId);
      setReviewDrafts((prev) => {
        const others = prev.filter((d) => d.id !== saved.id);
        return [saved, ...others];
      });
      return saved;
    },
    [userId]
  );

  const deleteReviewDraftHandler = useCallback(
    async (periodType: ReviewPeriodType, periodKey: string) => {
      await deleteReviewDraftDb(periodType, periodKey, userId);
      setReviewDrafts((prev) =>
        prev.filter((d) => !(d.periodType === periodType && d.periodKey === periodKey))
      );
    },
    [userId]
  );

  const saveDayMeta = useCallback(
    async (meta: Omit<DailyDayMeta, 'id' | 'ownerScope' | 'updatedAt'>) => {
      const saved = await saveDailyDayMeta(meta, userId);
      setDailyMetas((prev) => {
        const others = prev.filter((m) => m.id !== saved.id);
        return [...others, saved];
      });
      return saved;
    },
    [userId]
  );

  // Check previous-day review reminders once per day after hydration completes
  useEffect(() => {
    if (hydratedScope !== scope) return;
    const tz = featurePreferences.timezone;
    const todayKey = formatDateInTimezone(new Date(), tz);
    const checkSig = `${scope}::${todayKey}`;
    if (reminderCheckedForDayRef.current === checkSig) return;
    reminderCheckedForDayRef.current = checkSig;

    const rem = buildPreviousDayReviewReminderNotification({
      ownerScope: scope,
      timezone: tz,
      todayDateKey: todayKey,
      reports,
      finalReviews,
      dailyMetas,
      existingNotifications: notifications,
      prefs: featurePreferences,
    });
    if (rem) {
      void emitNotification(rem);
    }
  }, [
    hydratedScope,
    scope,
    featurePreferences,
    reports,
    finalReviews,
    dailyMetas,
    notifications,
    emitNotification,
  ]);

  // Check optional in-app Daily Discipline reminder once per day when enabled
  useEffect(() => {
    if (hydratedScope !== scope) return;
    if (!featurePreferences.dailyDiscipline?.enabled || !featurePreferences.dailyDiscipline?.enableInAppReminder) {
      return;
    }
    const tz = featurePreferences.timezone;
    const todayKey = formatDateInTimezone(new Date(), tz);
    const sig = `${scope}::${todayKey}`;
    if (disciplineReminderCheckedForDayRef.current === sig) return;
    disciplineReminderCheckedForDayRef.current = sig;

    const rem = buildDailyDisciplineReminderNotification({
      ownerScope: scope,
      timezone: tz,
      todayDateKey: todayKey,
      reports,
      finalReviews,
      existingNotifications: notifications,
      prefs: featurePreferences,
    });
    if (rem) {
      void emitNotification(rem);
    }
  }, [
    hydratedScope,
    scope,
    featurePreferences,
    reports,
    finalReviews,
    notifications,
    emitNotification,
  ]);

  // Auto-pause linked alert rules whenever a report scenario becomes Invalid
  useEffect(() => {
    if (hydratedScope !== scope || alertRules.length === 0) return;
    const toPause = findRulesToPauseForInvalidScenarios(alertRules, reports);
    if (toPause.length === 0) return;

    (async () => {
      const savedMap = new Map<string, PriceAlertRule>();
      for (const rule of toPause) {
        const saved = await savePriceAlertRule(rule, userId);
        savedMap.set(saved.id, saved);
      }
      setAlertRules((prev) => prev.map((r) => savedMap.get(r.id) || r));
    })();
  }, [hydratedScope, scope, reports, alertRules, userId]);

  const updateFeaturePreferences = useCallback(
    async (patch: Partial<AppFeaturePreferences>) => {
      const merged = normalizeAppFeaturePreferences({ ...prefsRef.current, ...patch });
      const saved = await saveUserFeaturePreferences(merged, userId);
      prefsRef.current = saved;
      setFeaturePreferences(saved);

      // Re-check daily rollover immediately if timezone changed
      const todayKey = formatDateInTimezone(new Date(), saved.timezone);
      const rollover = checkAndPrepareLiveDailyRollover({
        workspace: liveWorkspaceRef.current,
        todayDateKey: todayKey,
        targetTimezone: saved.timezone,
        existingArchives: liveDailyArchives,
      });
      if (rollover.archiveToSave) {
        const savedArch = await saveLiveDailyArchive(rollover.archiveToSave, userId);
        setLiveDailyArchives((prev) => [savedArch, ...prev]);
      }
      if (rollover.rolledOver || rollover.nextWorkspace.sessionTimezone !== liveWorkspaceRef.current.sessionTimezone) {
        const savedWs = await saveLiveWorkspace(rollover.nextWorkspace, userId);
        liveWorkspaceRef.current = savedWs;
        setLiveWorkspace(savedWs);
      }

      return saved;
    },
    [liveDailyArchives, userId]
  );

  const updateDailyDisciplineGoals = useCallback(
    async (patch: Partial<DailyDisciplineGoalsConfig>, effectiveDate?: string) => {
      const current = prefsRef.current;
      const dateKey =
        effectiveDate || formatDateInTimezone(new Date(), current.timezone);
      const { dailyDiscipline: nextConfig, dailyDisciplineTargetHistory: nextHistory } =
        updateDailyDisciplineGoalWithHistory({
          previousConfig: current.dailyDiscipline,
          previousHistory: current.dailyDisciplineTargetHistory || [],
          nextConfig: patch,
          effectiveDateKey: dateKey,
        });
      return updateFeaturePreferences({
        dailyDiscipline: nextConfig,
        dailyDisciplineTargetHistory: nextHistory,
      });
    },
    [updateFeaturePreferences]
  );

  const applySyncedFeaturePreferences = useCallback(
    async (prefs: AppFeaturePreferences) => {
      const normalized = normalizeAppFeaturePreferences(prefs);
      const saved = await saveUserFeaturePreferences(normalized, userId);
      prefsRef.current = saved;
      setFeaturePreferences(saved);

      const todayKey = formatDateInTimezone(new Date(), saved.timezone);
      const rollover = checkAndPrepareLiveDailyRollover({
        workspace: liveWorkspaceRef.current,
        todayDateKey: todayKey,
        targetTimezone: saved.timezone,
        existingArchives: liveDailyArchives,
      });
      if (rollover.archiveToSave) {
        const savedArch = await saveLiveDailyArchive(rollover.archiveToSave, userId);
        setLiveDailyArchives((prev) => [savedArch, ...prev]);
      }
      if (rollover.rolledOver || rollover.nextWorkspace.sessionTimezone !== liveWorkspaceRef.current.sessionTimezone) {
        const savedWs = await saveLiveWorkspace(rollover.nextWorkspace, userId);
        liveWorkspaceRef.current = savedWs;
        setLiveWorkspace(savedWs);
      }

      return saved;
    },
    [liveDailyArchives, userId]
  );

  const resetFeaturePreferenceGroup = useCallback(
    async (keys: Array<keyof AppFeaturePreferences>) => {
      const defaults = createDefaultAppFeaturePreferences();
      const patch: Partial<AppFeaturePreferences> = {};
      for (const k of keys) {
        (patch as any)[k] = defaults[k];
      }
      return updateFeaturePreferences(patch);
    },
    [updateFeaturePreferences]
  );

  const enqueueWorkspaceMutation = useCallback(
    async (
      mutator: (prev: LiveWorkspaceData) => LiveWorkspaceData
    ): Promise<LiveWorkspaceData> => {
      const run = wsWriteQueueRef.current.then(async () => {
        const next = mutator(deepClone(liveWorkspaceRef.current));
        liveWorkspaceRef.current = next;
        setLiveWorkspace(next);
        const saved = await saveLiveWorkspace(next, userId);
        liveWorkspaceRef.current = saved;
        setLiveWorkspace(saved);
        return saved;
      });
      wsWriteQueueRef.current = run.catch(() => {});
      return run;
    },
    [userId]
  );

  const updateLiveWorkspace = useCallback(
    async (updater: (prev: LiveWorkspaceData) => LiveWorkspaceData) => {
      return enqueueWorkspaceMutation(updater);
    },
    [enqueueWorkspaceMutation]
  );

  const reloadLiveWorkspace = useCallback(async () => {
    const ws = await getLiveWorkspace(userId);
    liveWorkspaceRef.current = ws;
    setLiveWorkspace(ws);
    return ws;
  }, [userId]);

  const markArchiveSaved = useCallback(
    async (archiveId: string, opts: { journalEntryId?: string; reflectionAdded?: boolean }) => {
      const target = liveDailyArchives.find((a) => a.id === archiveId);
      if (!target) return;
      const updated: LiveDailyArchive = {
        ...target,
        ...(opts.journalEntryId ? { savedToJournal: true, journalEntryId: opts.journalEntryId } : {}),
        ...(opts.reflectionAdded ? { reflectionAdded: true } : {}),
      };
      const saved = await saveLiveDailyArchive(updated, userId);
      setLiveDailyArchives((prev) => prev.map((a) => (a.id === saved.id ? saved : a)));
    },
    [liveDailyArchives, userId]
  );

  const saveAlertRuleHandler = useCallback(
    async (rule: PriceAlertRule) => {
      const ws = liveWorkspaceRef.current;
      const quote = ws.instruments[normalizeInstrumentSymbol(rule.pair)]?.quote;
      const seededRule: PriceAlertRule = {
        ...rule,
        baselinePrice:
          rule.baselinePrice !== undefined
            ? rule.baselinePrice
            : quote && !isQuoteStale(quote) && quote.price !== null
            ? quote.price
            : null,
        baselineTimestamp:
          rule.baselineTimestamp !== undefined
            ? rule.baselineTimestamp
            : quote?.timestamp ?? quote?.fetchedAt ?? null,
        lastEvaluatedPrice:
          rule.lastEvaluatedPrice !== undefined
            ? rule.lastEvaluatedPrice
            : quote && !isQuoteStale(quote) && quote.price !== null
            ? quote.price
            : null,
      };
      const saved = await savePriceAlertRule(seededRule, userId);
      setAlertRules((prev) => {
        const exists = prev.some((r) => r.id === saved.id);
        return exists ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev];
      });
      return saved;
    },
    [userId]
  );

  const deleteAlertRuleHandler = useCallback(async (id: string) => {
    await deletePriceAlertRule(id);
    setAlertRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const rearmAlertRule = useCallback(
    async (id: string) => {
      const rule = alertRulesRef.current.find((r) => r.id === id);
      if (!rule) return;
      const quote = liveWorkspaceRef.current.instruments[normalizeInstrumentSymbol(rule.pair)]?.quote;
      const currentPrice =
        quote && quote.price !== null && !isQuoteStale(quote) ? quote.price : null;
      const saved = await savePriceAlertRule(
        {
          ...rule,
          enabled: true,
          status: 'armed',
          baselinePrice: currentPrice,
          baselineTimestamp: currentPrice !== null ? quote?.timestamp ?? Date.now() : null,
          lastEvaluatedPrice: currentPrice,
          lastEvaluatedAt: Date.now(),
        },
        userId
      );
      setAlertRules((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
    },
    [userId]
  );

  const togglePauseAlertRule = useCallback(
    async (id: string) => {
      const rule = alertRulesRef.current.find((r) => r.id === id);
      if (!rule) return;
      const nextPaused = rule.status !== 'paused';
      const quote = liveWorkspaceRef.current.instruments[normalizeInstrumentSymbol(rule.pair)]?.quote;
      const currentPrice =
        quote && quote.price !== null && !isQuoteStale(quote) ? quote.price : null;
      const saved = await savePriceAlertRule(
        {
          ...rule,
          enabled: !nextPaused,
          status: nextPaused ? 'paused' : 'armed',
          ...(!nextPaused && currentPrice !== null
            ? {
                baselinePrice: currentPrice,
                baselineTimestamp: quote?.timestamp ?? Date.now(),
                lastEvaluatedPrice: currentPrice,
                lastEvaluatedAt: Date.now(),
              }
            : {}),
        },
        userId
      );
      setAlertRules((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
    },
    [userId]
  );

  const applyQuoteToWorkspaceAndAlerts = useCallback(
    async (
      pair: string,
      quote: LiveQuoteState,
      options: { isExplicitManualSubmit?: boolean; isInitialHydration?: boolean } = {}
    ) => {
      const normPair = normalizeInstrumentSymbol(pair);
      if (!normPair) return;
      const now = Date.now();

      await enqueueWorkspaceMutation((ws) => {
        const inst = ws.instruments[normPair] || createEmptyLiveInstrumentState(normPair);
        const scenarioEval = evaluateLiveScenarioConditions(
          inst.scenarios || [],
          quote,
          inst.alerts || [],
          now
        );

        ws.instruments[normPair] = {
          ...inst,
          quote,
          scenarios: scenarioEval.updatedScenarios,
          alerts:
            scenarioEval.newAlerts.length > 0
              ? [...scenarioEval.newAlerts, ...(inst.alerts || [])]
              : inst.alerts || [],
          updatedAt: now,
        };
        return ws;
      });

      const ruleEval = evaluatePriceAlertRules({
        rules: alertRulesRef.current,
        pair: normPair,
        quote,
        isInitialHydration: options.isInitialHydration,
        isExplicitManualSubmit: options.isExplicitManualSubmit,
        now,
      });

      if (ruleEval.changedRules.length > 0) {
        const persisted = new Map<string, PriceAlertRule>();
        for (const cr of ruleEval.changedRules) {
          const s = await savePriceAlertRule(cr, userId);
          persisted.set(s.id, s);
        }
        setAlertRules((prev) => prev.map((r) => persisted.get(r.id) || r));
      }

      for (const notif of ruleEval.notifications) {
        await emitNotification(notif);
      }
    },
    [emitNotification, enqueueWorkspaceMutation, userId]
  );

  const refreshPublicQuote = useCallback(
    async (pair: string, signal?: AbortSignal): Promise<LiveQuoteState | null> => {
      const seq = ++pollSeqRef.current;
      const normPair = normalizeInstrumentSymbol(pair);
      const threshold =
        liveWorkspaceRef.current.instruments[normPair]?.quote?.staleThresholdMs || 60000;
      const quoteResult = await fetchPublicQuoteForPair(normPair, threshold, { signal });
      if (quoteResult.abortedByCaller || signal?.aborted || seq !== pollSeqRef.current) {
        return null;
      }
      const { abortedByCaller: _ignored, ...cleanQuote } = quoteResult;
      if (cleanQuote.status === 'disconnected' && cleanQuote.error) {
        setLastMonitoringError(cleanQuote.error);
      } else {
        setLastMonitoringError(null);
      }
      await applyQuoteToWorkspaceAndAlerts(normPair, cleanQuote, {
        isExplicitManualSubmit: false,
      });
      return cleanQuote;
    },
    [applyQuoteToWorkspaceAndAlerts]
  );

  const submitManualQuote = useCallback(
    async (
      pair: string,
      price: number,
      priceType: 'last' | 'bid' | 'ask' | 'manual' = 'manual',
      extra?: { bid?: number | null; ask?: number | null }
    ) => {
      if (!Number.isFinite(price)) return;
      const now = Date.now();
      const normPair = normalizeInstrumentSymbol(pair);
      const quote: LiveQuoteState = {
        mode: 'manual',
        provider: 'Manual Observation',
        price,
        priceType,
        bid: extra?.bid ?? null,
        ask: extra?.ask ?? null,
        timestamp: now,
        fetchedAt: now,
        status: 'manual',
        staleThresholdMs: 24 * 60 * 60 * 1000,
      };
      await applyQuoteToWorkspaceAndAlerts(normPair, quote, {
        isExplicitManualSubmit: true,
      });
    },
    [applyQuoteToWorkspaceAndAlerts]
  );

  // Determine whether public REST polling should run in the foreground across all pages
  const isBtcRestMode = liveWorkspace.instruments['BTCUSD']?.quote?.mode === 'public_rest';
  const hasArmedBtcRule = useMemo(
    () =>
      alertRules.some(
        (r) =>
          r.enabled &&
          r.status === 'armed' &&
          r.source === 'public_rest' &&
          normalizeInstrumentSymbol(r.pair) === 'BTCUSD'
      ),
    [alertRules]
  );
  const monitoredPublicPairsKey = isBtcRestMode || hasArmedBtcRule ? 'BTCUSD' : '';

  const isMonitoringActive = Boolean(monitoredPublicPairsKey);
  const isMonitoringFresh = useMemo(() => {
    if (!monitoredPublicPairsKey) return false;
    const pairs = monitoredPublicPairsKey.split(',').filter(Boolean);
    return pairs.some((p) => {
      const q = liveWorkspace.instruments[p]?.quote;
      return Boolean(q && q.status === 'fresh' && !isQuoteStale(q));
    });
  }, [monitoredPublicPairsKey, liveWorkspace.instruments]);

  // Single root foreground polling manager active across all views while mounted
  useEffect(() => {
    if (hydratedScope !== scope || !monitoredPublicPairsKey) {
      return;
    }

    const pairs = monitoredPublicPairsKey.split(',').filter(Boolean);
    let disposed = false;
    const controller = new AbortController();

    const pollOnce = async () => {
      if (disposed || controller.signal.aborted) return;
      for (const pair of pairs) {
        if (disposed || controller.signal.aborted) return;
        await refreshPublicQuote(pair, controller.signal);
      }
    };

    void pollOnce();
    const interval = setInterval(() => {
      void pollOnce();
    }, 20000);

    return () => {
      disposed = true;
      controller.abort();
      clearInterval(interval);
    };
  }, [hydratedScope, scope, monitoredPublicPairsKey, refreshPublicQuote]);

  const markAsRead = useCallback(async (id: string, read = true) => {
    await markNotificationRead(id, read);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read } : n)));
  }, []);

  const markAllAsRead = useCallback(async () => {
    await markAllNotificationsRead(userId);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, [userId]);

  const clearNotifications = useCallback(async () => {
    await clearAppNotifications(userId);
    setNotifications([]);
  }, [userId]);

  const snoozeReviewReminder = useCallback(async (id: string, hours = 4) => {
    const target = notifications.find((n) => n.id === id);
    if (!target) return;
    const snoozedUntil = Date.now() + hours * 60 * 60 * 1000;
    const updated: AppNotification = {
      ...target,
      read: true,
      snoozedUntil,
    };
    await updateAppNotification(updated);
    setNotifications((prev) => prev.map((n) => (n.id === id ? updated : n)));
  }, [notifications]);

  const dismissNotification = useCallback(async (id: string) => {
    const target = notifications.find((n) => n.id === id);
    if (!target) return;
    const updated: AppNotification = {
      ...target,
      read: true,
      dismissed: true,
    };
    await updateAppNotification(updated);
    setNotifications((prev) => prev.map((n) => (n.id === id ? updated : n)));
  }, [notifications]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read && !n.dismissed).length,
    [notifications]
  );

  const value: MonitoringContextValue = {
    featurePreferences,
    updateFeaturePreferences,
    updateDailyDisciplineGoals,
    applySyncedFeaturePreferences,
    resetFeaturePreferenceGroup,
    liveWorkspace,
    updateLiveWorkspace,
    reloadLiveWorkspace,
    liveDailyArchives,
    markArchiveSaved,
    alertRules,
    saveAlertRule: saveAlertRuleHandler,
    deleteAlertRule: deleteAlertRuleHandler,
    rearmAlertRule,
    togglePauseAlertRule,
    notifications,
    unreadCount,
    isNotificationCentreOpen,
    setIsNotificationCentreOpen,
    emitNotification,
    markAsRead,
    markAllAsRead,
    clearNotifications,
    snoozeReviewReminder,
    dismissNotification,
    isMonitoringActive,
    isMonitoringFresh,
    lastMonitoringError,
    refreshPublicQuote: (p) => refreshPublicQuote(p),
    submitManualQuote,
    finalReviews,
    reviewDrafts,
    dailyMetas,
    refreshReviewsAndDayMetas,
    getReviewDraft: getReviewDraftHandler,
    saveReviewDraft: saveReviewDraftHandler,
    deleteReviewDraft: deleteReviewDraftHandler,
    saveDayMeta,
  };

  return <MonitoringContext.Provider value={value}>{children}</MonitoringContext.Provider>;
};

export function useOptionalMonitoring(): MonitoringContextValue | null {
  return useContext(MonitoringContext);
}

export function useMonitoring(): MonitoringContextValue {
  const ctx = useContext(MonitoringContext);
  if (!ctx) {
    throw new Error('useMonitoring must be used within a MonitoringProvider');
  }
  return ctx;
}
