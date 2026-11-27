import React, { useState, useMemo, useEffect } from 'react';
import {
  TrendingUp,
  Award,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Calendar,
  Layers,
  BarChart2,
  AlertTriangle,
  Info,
  Clock,
  Compass,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Sliders,
} from 'lucide-react';
import {
  createDefaultAppFeaturePreferences,
  DEFAULT_INSTRUMENTS_CONFIG,
  DEFAULT_PERFORMANCE_VISIBILITY_CONFIG,
  FinalReviewSnapshot,
  getResolvedDefaultTimezone,
  getEnabledInstrumentSymbols,
  InstrumentsConfig,
  JournalEntry,
  normalizeInstrumentSymbol,
  normalizeScenarioMeta,
  PerformanceVisibilityConfig,
  RecordedTrade,
  ReviewAmendment,
  ReviewDraftRecord,
  ReviewPeriodType,
  SavedReport,
  ScenarioExecution,
  ScenarioValidity,
  TimeframeId,
  TradingPair,
  TradingSession,
  TradingStrategy,
} from '../types/journal';
import { DailyDisciplineCard } from './DailyDisciplineCard';
import {
  getAllJournalEntries,
  getAllReviewAmendments,
  getAllReviewDrafts,
  getAllStrategies,
  getFinalReviews,
  isJournalEntryOwnedByScope,
} from '../services/db';
import { extractDeduplicatedTrades } from '../services/periodExport';
import { useOptionalMonitoring } from '../context/MonitoringContext';
import { exportFinalReviewPdf, PdfExportStyle } from '../services/pdfExport';
import {
  computeMonthlySummaryMetrics,
  computeSelectedDaySummary,
  computeWeeklySummaryMetrics,
  formatGrammarCount,
  getIsoWeekKeyFromDate,
  getMonthDates,
  getMonthKeyFromDate,
  getReportDateKeyInTimezone,
  getWeekDatesFromKey,
  getWeeksTouchingMonth,
  isConflictCopyReport,
} from '../utils/analysisUtils';

export interface SetupBreakdownBucket {
  key: string;
  label: string;
  count: number;
  wins: number;
  losses: number;
  followed: number;
  broken: number;
}

export function resolveTradeSetupGroup(
  trade: RecordedTrade & { sourceReportId?: string },
  reportsById: Map<string, SavedReport>,
  strategiesById: Map<string, TradingStrategy>
): { key: string; label: string } {
  const sourceReport = trade.sourceReportId ? reportsById.get(trade.sourceReportId) : undefined;
  const linkedScenario =
    trade.scenarioId && sourceReport?.scenarios
      ? sourceReport.scenarios.find((s) => s.id === trade.scenarioId)
      : undefined;

  const linkedStrategyId =
    trade.strategyId || trade.strategySnapshot?.id || linkedScenario?.strategyId;

  if (linkedStrategyId) {
    const strat = strategiesById.get(linkedStrategyId);
    const baseName =
      strat?.name ||
      trade.strategySnapshot?.name ||
      trade.strategy ||
      linkedScenario?.strategySnapshot?.name ||
      linkedScenario?.strategy ||
      'Unnamed Strategy';
    const cleanBase = baseName.replace(/\s*\(Archived\)$/i, '').trim() || 'Unnamed Strategy';
    const label = strat?.isArchived ? `${cleanBase} (Archived)` : cleanBase;
    return { key: `str:${linkedStrategyId}`, label };
  }

  const rawText = (
    trade.strategy ||
    trade.scenarioSnapshot?.strategy ||
    linkedScenario?.strategy ||
    ''
  ).trim();

  if (rawText) {
    return { key: `txt:${rawText.toLowerCase()}`, label: rawText };
  }

  return { key: 'none', label: 'No strategy / Discretionary' };
}

type ScenarioDrilldownFilter =
  | 'valid'
  | 'invalid'
  | 'not_reviewed'
  | 'taken'
  | 'missed'
  | 'waiting';

interface PerformanceViewProps {
  reportsList: SavedReport[];
  onOpenReport?: (reportId: string) => void;
  onOpenReportAtScenario?: (reportId: string, scenarioId: string) => void;
  onOpenReviewModal?: (
    periodType: ReviewPeriodType,
    periodKey: string,
    periodLabel: string
  ) => void;
  userId?: string | null;
  performanceVisibilityConfig?: PerformanceVisibilityConfig;
  onOpenSettings?: (
    tab?:
      | 'general'
      | 'display_workflow'
      | 'strategies'
      | 'journal_visibility'
      | 'performance_visibility'
      | 'admin'
      | 'instruments'
  ) => void;
  onNavigateToAnalysis?: () => void;
  instrumentsConfig?: InstrumentsConfig;
}

export const PerformanceView: React.FC<PerformanceViewProps> = ({
  reportsList,
  onOpenReport,
  onOpenReportAtScenario,
  onOpenReviewModal,
  userId,
  performanceVisibilityConfig = DEFAULT_PERFORMANCE_VISIBILITY_CONFIG,
  onOpenSettings,
  onNavigateToAnalysis,
  instrumentsConfig = DEFAULT_INSTRUMENTS_CONFIG,
}) => {
  const monitoring = useOptionalMonitoring();
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [strategies, setStrategies] = useState<TradingStrategy[]>([]);
  const [dbFinalReviews, setDbFinalReviews] = useState<FinalReviewSnapshot[]>([]);
  const [dbReviewAmendments, setDbReviewAmendments] = useState<ReviewAmendment[]>([]);
  const [dbReviewDrafts, setDbReviewDrafts] = useState<ReviewDraftRecord[]>([]);
  const [periodFilter, setPeriodFilter] = useState<'today' | 'week' | 'month' | 'all' | 'custom'>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [showMetricDefinitions, setShowMetricDefinitions] = useState(false);
  const [selectedDrilldown, setSelectedDrilldown] = useState<ScenarioDrilldownFilter | null>(null);
  const [reviewPeriodTab, setReviewPeriodTab] = useState<ReviewPeriodType>('daily');
  const [reviewStatusFilter, setReviewStatusFilter] = useState<'all' | 'Completed' | 'Draft' | 'Missing'>('all');
  const [reviewSearchQuery, setReviewSearchQuery] = useState('');
  const [reviewPdfTheme, setReviewPdfTheme] = useState<PdfExportStyle>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'emerald'
  );
  const [expandedReviewKeys, setExpandedReviewKeys] = useState<Record<string, boolean>>({});
  const [exportingReviewKey, setExportingReviewKey] = useState<string | null>(null);
  const [reviewDownloadError, setReviewDownloadError] = useState<string | null>(null);
  const [missingSourceNotice, setMissingSourceNotice] = useState<string | null>(null);

  // Check if all performance sections are hidden
  const isAllHidden = useMemo(() => {
    return Object.values(performanceVisibilityConfig).every((val) => val === false);
  }, [performanceVisibilityConfig]);

  useEffect(() => {
    getAllJournalEntries().then(setJournalEntries).catch(() => {});
    getAllStrategies().then(setStrategies).catch(() => {});
    getFinalReviews(userId).then(setDbFinalReviews).catch(() => {});
    getAllReviewAmendments(userId).then(setDbReviewAmendments).catch(() => {});
    getAllReviewDrafts(userId).then(setDbReviewDrafts).catch(() => {});
  }, [userId, monitoring?.finalReviews, monitoring?.reviewDrafts]);

  // Calculate Date Bounds
  const { startDate, endDate } = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);

    if (periodFilter === 'today') {
      return { startDate: todayStr, endDate: todayStr };
    }

    if (periodFilter === 'week') {
      // Monday-start week
      const day = today.getDay(); // 0 is Sunday
      const diffToMonday = today.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(today.setDate(diffToMonday));
      return {
        startDate: monday.toISOString().slice(0, 10),
        endDate: todayStr,
      };
    }

    if (periodFilter === 'month') {
      const monthStart = `${today.toISOString().slice(0, 7)}-01`;
      return { startDate: monthStart, endDate: todayStr };
    }

    if (periodFilter === 'custom' && customStartDate && customEndDate) {
      return { startDate: customStartDate, endDate: customEndDate };
    }

    return { startDate: '', endDate: '' };
  }, [periodFilter, customStartDate, customEndDate]);

  const scopedJournalEntries = useMemo(() => {
    return journalEntries.filter((j) => {
      const isMyJournal = j.entryType === 'my-journal' || (j.entryType as string) === 'my_journal';
      if (isMyJournal) return false;
      return isJournalEntryOwnedByScope(j, userId);
    });
  }, [journalEntries, userId]);

  // Filter Reports and Trades within Period
  const { filteredReports, allTrades, uniqueAnalysisDays, uniqueTradingDays } = useMemo(() => {
    const rpts = reportsList.filter((r) => {
      if (!startDate || !endDate) return true;
      return r.date >= startDate && r.date <= endDate;
    });

    const deduplicatedTrades = extractDeduplicatedTrades(rpts);
    const analysisDaysSet = new Set<string>();
    const tradingDaysSet = new Set<string>();

    for (const r of rpts) {
      if (r.date) {
        analysisDaysSet.add(r.date);
      }
    }

    for (const trade of deduplicatedTrades) {
      if (trade.date || trade.sourceReportDate) {
        tradingDaysSet.add(trade.date || trade.sourceReportDate!);
      }
    }

    // Incorporate account-owned trading journal reflections into trading days
    for (const j of scopedJournalEntries) {
      if (!startDate || !endDate || (j.date >= startDate && j.date <= endDate)) {
        if (!j.reflection?.noTradesDay) {
          tradingDaysSet.add(j.date);
        }
      }
    }

    return {
      filteredReports: rpts,
      allTrades: deduplicatedTrades,
      uniqueAnalysisDays: analysisDaysSet.size,
      uniqueTradingDays: tradingDaysSet.size,
    };
  }, [reportsList, scopedJournalEntries, startDate, endDate]);

  // Discipline & Execution Quality Calculations
  const disciplineStats = useMemo(() => {
    let rulesFollowed = 0;
    let rulesBroken = 0;
    let unreviewed = 0;

    for (const t of allTrades) {
      if (t.rulesFollowed === true) {
        rulesFollowed++;
      } else if (t.rulesFollowed === false) {
        rulesBroken++;
      } else {
        unreviewed++;
      }
    }

    // Also include standalone journal post-trade entries if not linked to an existing trade ID
    for (const j of scopedJournalEntries) {
      if (!startDate || !endDate || (j.date >= startDate && j.date <= endDate)) {
        if (j.postTrade?.rulesFollowedStatus) {
          // If not linked to a trade already in allTrades
          if (!j.linkedTradeId || !allTrades.some((t) => t.id === j.linkedTradeId)) {
            if (j.postTrade.rulesFollowedStatus === 'Followed') {
              rulesFollowed++;
            } else if (j.postTrade.rulesFollowedStatus === 'Broken') {
              rulesBroken++;
            } else if (j.postTrade.rulesFollowedStatus === 'Unreviewed') {
              unreviewed++;
            }
          }
        }
      }
    }

    const totalTrades = allTrades.length;
    const reviewedTrades = rulesFollowed + rulesBroken;
    const disciplineRate = reviewedTrades > 0 ? Math.round((rulesFollowed / reviewedTrades) * 100) : null;
    const reviewRate = totalTrades > 0 ? Math.round((reviewedTrades / totalTrades) * 100) : null;

    return {
      rulesFollowed,
      rulesBroken,
      unreviewed,
      reviewedTrades,
      totalTrades,
      disciplineRate,
      reviewRate,
    };
  }, [allTrades, scopedJournalEntries, startDate, endDate]);

  // Outcome Distributions
  const outcomeStats = useMemo(() => {
    let win = 0;
    let loss = 0;
    let be = 0;
    let open = 0;
    let unknown = 0;

    for (const t of allTrades) {
      const o = (t.outcome || '').toLowerCase();
      if (o === 'win') win++;
      else if (o === 'loss') loss++;
      else if (o === 'breakeven' || o === 'break-even') be++;
      else if (o === 'open') open++;
      else unknown++;
    }

    const closedDecided = win + loss;
    const winRate = closedDecided > 0 ? Math.round((win / closedDecided) * 100) : null;

    return { win, loss, be, open, unknown, closedDecided, winRate };
  }, [allTrades]);

  // Setup Validity Breakdown (strictly independent of Win/Loss outcomes)
  const setupValidityStats = useMemo(() => {
    let valid = 0;
    let invalid = 0;
    let notReviewed = 0;
    let validWins = 0;
    let validLosses = 0;
    let invalidWins = 0;
    let invalidLosses = 0;

    for (const t of allTrades) {
      const o = (t.outcome || '').toLowerCase();
      if (t.setupValidity === 'Valid') {
        valid++;
        if (o === 'win') validWins++;
        else if (o === 'loss') validLosses++;
      } else if (t.setupValidity === 'Invalid') {
        invalid++;
        if (o === 'win') invalidWins++;
        else if (o === 'loss') invalidLosses++;
      } else {
        notReviewed++;
      }
    }

    const reviewed = valid + invalid;
    const validityRate = reviewed > 0 ? Math.round((valid / reviewed) * 100) : null;

    return {
      valid,
      invalid,
      notReviewed,
      reviewed,
      validityRate,
      validWins,
      validLosses,
      invalidWins,
      invalidLosses,
    };
  }, [allTrades]);

  // Distributions by Pair, Session, and Direction
  const distributions = useMemo(() => {
    const pairs: Record<string, number> = {};
    for (const sym of getEnabledInstrumentSymbols(instrumentsConfig)) {
      pairs[sym] = 0;
    }
    const sessions: Record<string, number> = { Asia: 0, London: 0, 'NY AM': 0, 'NY PM': 0 };
    const directions: Record<string, number> = { Buy: 0, Sell: 0 };
    const mistakes: Record<string, number> = {};
    const lessons: Record<string, number> = {};

    for (const t of allTrades) {
      const sym = normalizeInstrumentSymbol(t.pair || '');
      if (sym) {
        pairs[sym] = (pairs[sym] || 0) + 1;
      }
      const sessionKey = t.session === 'Asian' ? 'Asia' : t.session;
      if (sessionKey && sessions[sessionKey] !== undefined) sessions[sessionKey]++;
      if (t.direction && directions[t.direction] !== undefined) directions[t.direction]++;
    }

    // Tally mistakes and lessons from account-owned trading journal entries
    for (const j of scopedJournalEntries) {
      if (!startDate || !endDate || (j.date >= startDate && j.date <= endDate)) {
        for (const m of j.postTrade?.mistakeTags || []) {
          mistakes[m] = (mistakes[m] || 0) + 1;
        }
        for (const l of j.postTrade?.lessonTags || []) {
          lessons[l] = (lessons[l] || 0) + 1;
        }
      }
    }

    const sortedMistakes = Object.entries(mistakes).sort((a, b) => b[1] - a[1]);
    const sortedLessons = Object.entries(lessons).sort((a, b) => b[1] - a[1]);

    // Setup Breakdown grouping (each deduplicated trade counted once)
    const reportsById = new Map<string, SavedReport>();
    for (const r of filteredReports) {
      reportsById.set(r.id, r);
    }
    const strategiesById = new Map<string, TradingStrategy>();
    for (const st of strategies) {
      strategiesById.set(st.id, st);
    }

    const setupBuckets = new Map<string, SetupBreakdownBucket>();
    for (const t of allTrades) {
      const { key, label } = resolveTradeSetupGroup(t, reportsById, strategiesById);
      let bucket = setupBuckets.get(key);
      if (!bucket) {
        bucket = { key, label, count: 0, wins: 0, losses: 0, followed: 0, broken: 0 };
        setupBuckets.set(key, bucket);
      }
      bucket.count++;
      const o = (t.outcome || '').toLowerCase();
      if (o === 'win') bucket.wins++;
      else if (o === 'loss') bucket.losses++;
      if (t.rulesFollowed === true) bucket.followed++;
      else if (t.rulesFollowed === false) bucket.broken++;
    }

    const setupBreakdownList = Array.from(setupBuckets.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );

    return { pairs, sessions, directions, sortedMistakes, sortedLessons, setupBreakdownList };
  }, [allTrades, filteredReports, strategies, scopedJournalEntries, startDate, endDate, instrumentsConfig]);

  const activeFinalReviews = useMemo(
    () => (monitoring?.finalReviews && monitoring.finalReviews.length > 0 ? monitoring.finalReviews : dbFinalReviews),
    [monitoring?.finalReviews, dbFinalReviews]
  );

  const activeReviewDrafts = useMemo(
    () => (monitoring?.reviewDrafts && monitoring.reviewDrafts.length > 0 ? monitoring.reviewDrafts : dbReviewDrafts),
    [monitoring?.reviewDrafts, dbReviewDrafts]
  );

  const activeDayMetas = useMemo(
    () => monitoring?.dailyMetas || [],
    [monitoring?.dailyMetas]
  );

  const activeTimezone = monitoring?.featurePreferences.timezone;

  // Deduplicated scenario execution & validity breakdown across non-conflict filteredReports
  const scenarioBreakdown = useMemo(() => {
    const seenScenarioIds = new Set<string>();
    const linkedTradesByScenarioId = new Map<string, number>();
    for (const tr of allTrades) {
      if (tr.scenarioId) {
        linkedTradesByScenarioId.set(tr.scenarioId, (linkedTradesByScenarioId.get(tr.scenarioId) || 0) + 1);
      }
    }

    const items: Array<{
      scenarioId: string;
      reportId: string;
      reportTitle: string;
      pair: string;
      date: string;
      label: string;
      grade: string;
      validity: ScenarioValidity;
      executionStatus: ScenarioExecution;
      direction: string;
      strategy: string;
    }> = [];

    for (const rep of filteredReports) {
      if (!rep || !rep.id || isConflictCopyReport(rep)) continue;
      for (const sc of rep.scenarios || []) {
        if (!sc) continue;
        if (sc.id && seenScenarioIds.has(sc.id)) continue;
        if (sc.id) seenScenarioIds.add(sc.id);
        const linkedCount = sc.id ? linkedTradesByScenarioId.get(sc.id) || 0 : 0;
        const meta = normalizeScenarioMeta(sc, linkedCount);
        items.push({
          scenarioId: sc.id || `${rep.id}_${items.length}`,
          reportId: rep.id,
          reportTitle: rep.title?.trim() || `${rep.pair} Analysis`,
          pair: rep.pair,
          date: rep.date,
          label: sc.label || 'Scenario',
          grade: meta.grade,
          validity: meta.validity,
          executionStatus: meta.executionStatus,
          direction: sc.direction || '',
          strategy: sc.strategySnapshot?.name || sc.strategy || '',
        });
      }
    }

    const counts: Record<ScenarioDrilldownFilter, number> = {
      valid: 0,
      invalid: 0,
      not_reviewed: 0,
      taken: 0,
      missed: 0,
      waiting: 0,
    };

    for (const it of items) {
      if (it.validity === 'Valid') counts.valid++;
      else if (it.validity === 'Invalid') counts.invalid++;
      else counts.not_reviewed++;

      if (it.executionStatus === 'Taken') counts.taken++;
      else if (it.executionStatus === 'Missed') counts.missed++;
      else counts.waiting++;
    }

    const filteredItems = selectedDrilldown
      ? items.filter((it) => {
          if (selectedDrilldown === 'valid') return it.validity === 'Valid';
          if (selectedDrilldown === 'invalid') return it.validity === 'Invalid';
          if (selectedDrilldown === 'not_reviewed') return it.validity === 'Not reviewed';
          if (selectedDrilldown === 'taken') return it.executionStatus === 'Taken';
          if (selectedDrilldown === 'missed') return it.executionStatus === 'Missed';
          if (selectedDrilldown === 'waiting') return it.executionStatus === 'Waiting';
          return false;
        })
      : [];

    return { total: items.length, counts, filteredItems };
  }, [filteredReports, allTrades, selectedDrilldown]);

  // Period review rows (Daily | Weekly | Monthly) for Performance Reviews Hub
  const reviewPeriodRows = useMemo(() => {
    const nonConflictAllReports = reportsList.filter(
      (r) => r && r.id && r.id !== 'active_draft' && r.id !== 'draft' && !isConflictCopyReport(r)
    );
    const keySet = new Set<string>();

    for (const r of filteredReports) {
      if (!r || !r.id || isConflictCopyReport(r)) continue;
      const dk = getReportDateKeyInTimezone(r, activeTimezone);
      if (!dk) continue;
      if (reviewPeriodTab === 'daily') keySet.add(dk);
      else if (reviewPeriodTab === 'weekly') {
        const wk = getIsoWeekKeyFromDate(dk);
        if (wk) keySet.add(wk);
      } else {
        const mk = getMonthKeyFromDate(dk);
        if (mk) keySet.add(mk);
      }
    }

    for (const fr of activeFinalReviews) {
      if (fr.periodType === reviewPeriodTab && fr.periodKey) {
        keySet.add(fr.periodKey);
      }
    }
    for (const rd of activeReviewDrafts) {
      if (rd.periodType === reviewPeriodTab && rd.periodKey) {
        keySet.add(rd.periodKey);
      }
    }

    const keys = Array.from(keySet).sort((a, b) => b.localeCompare(a));
    const q = reviewSearchQuery.trim().toLowerCase();

    return keys
      .map((key) => {
        const finalReview = activeFinalReviews.find(
          (fr) => fr.periodType === reviewPeriodTab && fr.periodKey === key
        );
        const draft = activeReviewDrafts.find(
          (rd) => rd.periodType === reviewPeriodTab && rd.periodKey === key
        );
        const status: 'Completed' | 'Draft' | 'Missing' = finalReview
          ? 'Completed'
          : draft
          ? 'Draft'
          : 'Missing';

        let label = key;
        if (reviewPeriodTab === 'weekly') {
          const { start, end } = getWeekDatesFromKey(key);
          label = start && end ? `${key} (${start} to ${end})` : key;
        } else if (reviewPeriodTab === 'monthly') {
          label = getMonthDates(key).label || key;
        }

        const metrics = finalReview
          ? finalReview.frozenMetrics
          : reviewPeriodTab === 'daily'
          ? computeSelectedDaySummary({
              dateKey: key,
              reports: nonConflictAllReports,
              timezone: activeTimezone,
              dayMeta: activeDayMetas.find((m) => m.date === key) || null,
            })
          : reviewPeriodTab === 'weekly'
          ? computeWeeklySummaryMetrics({
              weekKey: key,
              reports: nonConflictAllReports,
              timezone: activeTimezone,
              dayMetas: activeDayMetas,
            })
          : computeMonthlySummaryMetrics({
              monthKey: key,
              reports: nonConflictAllReports,
              timezone: activeTimezone,
              dayMetas: activeDayMetas,
            });

        // Build hierarchical breakdown (deduping report IDs)
        const daySummaries = (() => {
          if (finalReview?.daySummaries && finalReview.daySummaries.length > 0) {
            return finalReview.daySummaries;
          }
          if (reviewPeriodTab === 'daily') return [];
          const candidateDates =
            reviewPeriodTab === 'weekly'
              ? getWeekDatesFromKey(key).dates
              : getMonthDates(key).dates;
          return candidateDates.map((dk) => {
            const dayFinal = activeFinalReviews.find(
              (fr) => fr.periodType === 'daily' && fr.periodKey === dk
            );
            const dayDraft = activeReviewDrafts.find(
              (rd) => rd.periodType === 'daily' && rd.periodKey === dk
            );
            const daySummary = computeSelectedDaySummary({
              dateKey: dk,
              reports: nonConflictAllReports,
              timezone: activeTimezone,
              dayMeta: activeDayMetas.find((m) => m.date === dk) || null,
            });
            const dayStatus: 'Completed' | 'Draft' | 'Missing' = dayFinal
              ? 'Completed'
              : dayDraft
              ? 'Draft'
              : 'Missing';
            return {
              dateKey: dk,
              status: dayStatus,
              reportsCount: daySummary.analysisReportsCount,
              tradesCount: daySummary.tradesTakenCount,
              assessmentHeadline: dayFinal?.assessmentHeadline,
            };
          });
        })();

        const weekSummaries = (() => {
          if (reviewPeriodTab !== 'monthly') return [];
          if (finalReview?.weekSummaries && finalReview.weekSummaries.length > 0) {
            return finalReview.weekSummaries;
          }
          return getWeeksTouchingMonth(key).map((wk) => {
            const wkFinal = activeFinalReviews.find(
              (fr) => fr.periodType === 'weekly' && fr.periodKey === wk
            );
            const wkDraft = activeReviewDrafts.find(
              (rd) => rd.periodType === 'weekly' && rd.periodKey === wk
            );
            const { start, end, dates } = getWeekDatesFromKey(wk);
            const wkSummary = computeWeeklySummaryMetrics({
              weekKey: wk,
              reports: nonConflictAllReports,
              timezone: activeTimezone,
              dayMetas: activeDayMetas,
            });
            const completedDailyCount = dates.filter((d) =>
              activeFinalReviews.some((fr) => fr.periodType === 'daily' && fr.periodKey === d)
            ).length;
            return {
              weekKey: wk,
              startDate: start,
              endDate: end,
              status: (wkFinal ? 'Completed' : wkDraft ? 'Draft' : 'Missing') as
                | 'Completed'
                | 'Draft'
                | 'Missing',
              completedDailyCount,
              totalDays: dates.length,
              reportsCount: wkSummary.analysisReportsCount,
              tradesCount: wkSummary.tradesTakenCount,
            };
          });
        })();

        const individualItems = (() => {
          const seen = new Set<string>();
          const result: Array<{
            reportId: string;
            title: string;
            pair: string;
            date: string;
            processAssessment: string;
            executionAssessment: string;
          }> = [];
          const sourceList = finalReview?.individualAssessments
            ? finalReview.individualAssessments
            : draft?.individualAssessments
            ? Object.values(draft.individualAssessments)
            : [];
          for (const ia of sourceList) {
            if (!ia?.reportId || seen.has(ia.reportId)) continue;
            seen.add(ia.reportId);
            result.push({
              reportId: ia.reportId,
              title: ia.reportTitle,
              pair: ia.pair,
              date: ia.date,
              processAssessment: ia.processAssessment,
              executionAssessment: ia.executionAssessment,
            });
          }
          for (const rid of metrics.includedReportIds || []) {
            if (!rid || seen.has(rid)) continue;
            const rep = nonConflictAllReports.find((r) => r.id === rid);
            if (!rep) continue;
            seen.add(rid);
            result.push({
              reportId: rep.id,
              title: rep.title?.trim() || `${rep.pair} Analysis`,
              pair: rep.pair,
              date: rep.date,
              processAssessment: 'Not assessed',
              executionAssessment: 'Not assessed',
            });
          }
          return result;
        })();

        const amendmentsCount = finalReview
          ? dbReviewAmendments.filter((a) => a.parentReviewId === finalReview.id).length
          : 0;

        return {
          key,
          label,
          status,
          finalReview,
          draft,
          metrics,
          daySummaries,
          weekSummaries,
          individualItems,
          amendmentsCount,
        };
      })
      .filter((row) => {
        if (reviewStatusFilter !== 'all' && row.status !== reviewStatusFilter) return false;
        if (q) {
          const hay = `${row.key} ${row.label} ${row.finalReview?.assessmentHeadline || ''} ${
            row.finalReview?.lessons || ''
          }`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [
    reportsList,
    filteredReports,
    activeFinalReviews,
    activeReviewDrafts,
    dbReviewAmendments,
    activeDayMetas,
    activeTimezone,
    reviewPeriodTab,
    reviewStatusFilter,
    reviewSearchQuery,
  ]);

  const handleOpenSourceReportSafely = (reportId: string, scenarioId?: string) => {
    setMissingSourceNotice(null);
    const exists = reportsList.some((r) => r.id === reportId);
    if (!exists) {
      setMissingSourceNotice(
        'This source analysis report is no longer available or has been deleted.'
      );
      return;
    }
    if (scenarioId && onOpenReportAtScenario) {
      onOpenReportAtScenario(reportId, scenarioId);
      return;
    }
    onOpenReport?.(reportId);
  };

  const handleDownloadReviewPdf = async (
    snapshot: FinalReviewSnapshot,
    rowKey: string
  ) => {
    setExportingReviewKey(rowKey);
    setReviewDownloadError(null);
    try {
      const ams = dbReviewAmendments.filter((a) => a.parentReviewId === snapshot.id);
      const res = await exportFinalReviewPdf(snapshot, ams, { theme: reviewPdfTheme });
      if (!res.success) {
        setReviewDownloadError(res.error || 'Could not export Final Review PDF.');
      }
    } catch (err) {
      setReviewDownloadError((err as Error)?.message || 'Failed to generate PDF.');
    } finally {
      setExportingReviewKey(null);
    }
  };

  if (isAllHidden) {
    return (
      <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 py-12">
        <div className="p-8 text-center border border-dashed border-app rounded-xl bg-app-main space-y-3 max-w-lg mx-auto">
          <EyeOff className="w-10 h-10 text-app-secondary mx-auto opacity-60" />
          <h2 className="text-base font-bold text-app-main">All Performance sections are currently hidden</h2>
          <p className="text-xs text-app-secondary leading-relaxed">
            All analytics cards, compliance charts, and distribution breakdowns are hidden by your current visibility preferences. All calculations and underlying trade data remain completely preserved.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => onOpenSettings?.('performance_visibility')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Adjust Visibility in Settings</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showVisualsGrid =
    performanceVisibilityConfig.disciplineCompliance !== false ||
    performanceVisibilityConfig.outcomeDistribution !== false;

  const showDistributionsGrid =
    performanceVisibilityConfig.sessionBreakdown !== false ||
    performanceVisibilityConfig.instrumentBreakdown !== false ||
    performanceVisibilityConfig.setupBreakdown !== false ||
    performanceVisibilityConfig.mistakesAndLessons !== false;

  return (
    <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 py-4 space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-app">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-app-main tracking-tight flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-emerald-theme" />
            <span>Execution &amp; Performance Review</span>
          </h1>
          <p className="text-xs text-app-secondary mt-0.5">
            Objective metrics on trading activity, rule discipline, session breakdown, and execution quality.
          </p>
        </div>

        {/* Period Selector Tabs */}
        {performanceVisibilityConfig.activityCalendar !== false && (
          <div className="flex items-center gap-1 p-1 rounded-lg bg-app-field border border-app shrink-0 text-xs">
            <button
              type="button"
              onClick={() => setPeriodFilter('today')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                periodFilter === 'today'
                  ? 'bg-app-main text-emerald-theme font-bold shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('week')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                periodFilter === 'week'
                  ? 'bg-app-main text-emerald-theme font-bold shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('month')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                periodFilter === 'month'
                  ? 'bg-app-main text-emerald-theme font-bold shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('all')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                periodFilter === 'all'
                  ? 'bg-app-main text-emerald-theme font-bold shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              All Time
            </button>
          </div>
        )}
      </div>

      {/* Daily Discipline Section */}
      {performanceVisibilityConfig.dailyDiscipline !== false && (
        <DailyDisciplineCard
          reports={reportsList}
          finalReviews={activeFinalReviews}
          featurePreferences={
            monitoring?.featurePreferences || createDefaultAppFeaturePreferences()
          }
          timezone={activeTimezone || getResolvedDefaultTimezone()}
          onNavigateToCreateAnalysis={() => onNavigateToAnalysis?.()}
          onOpenEligibleReview={(dateKey) =>
            onOpenReviewModal?.('daily', dateKey, `Daily Review (${dateKey})`)
          }
          onOpenSettings={() => onOpenSettings?.('performance_visibility')}
        />
      )}

      {/* Top Metric Cards */}
      {performanceVisibilityConfig.totalsSummary !== false && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Card 1: Discipline Rate */}
          <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-1">
            <div className="flex items-center justify-between text-xs text-app-secondary">
              <span className="font-semibold">Discipline Rate</span>
              <Award className="w-4 h-4 text-emerald-theme" />
            </div>
            <div className={disciplineStats.disciplineRate !== null ? "text-2xl font-extrabold text-app-main" : "text-base font-bold text-app-secondary py-1"}>
              {disciplineStats.disciplineRate !== null ? `${disciplineStats.disciplineRate}%` : 'No reviewed trades'}
            </div>
            <div className="text-[11px] text-app-secondary">
              {disciplineStats.reviewedTrades > 0
                ? `${disciplineStats.rulesFollowed} of ${disciplineStats.reviewedTrades} reviewed followed rules`
                : 'No reviewed trades in period'}
            </div>
          </div>

          {/* Card 2: Total Trades & Decisions */}
          <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-1">
            <div className="flex items-center justify-between text-xs text-app-secondary">
              <span className="font-semibold">Trades Recorded</span>
              <Layers className="w-4 h-4 text-blue-500" />
            </div>
            <div className="text-2xl font-extrabold text-app-main">
              {disciplineStats.totalTrades}
            </div>
            {performanceVisibilityConfig.activeDays !== false && (
              <div className="text-[11px] text-app-secondary">
                Across {uniqueTradingDays} active trading day{uniqueTradingDays === 1 ? '' : 's'}
              </div>
            )}
          </div>

          {/* Card 3: Market Analyses */}
          <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-1">
            <div className="flex items-center justify-between text-xs text-app-secondary">
              <span className="font-semibold">Analyses Created</span>
              <Compass className="w-4 h-4 text-purple-500" />
            </div>
            <div className="text-2xl font-extrabold text-app-main">
              {filteredReports.length}
            </div>
            {performanceVisibilityConfig.activeDays !== false && (
              <div className="text-[11px] text-app-secondary">
                Across {uniqueAnalysisDays} active analysis day{uniqueAnalysisDays === 1 ? '' : 's'}
              </div>
            )}
          </div>

          {/* Card 4: Win Rate (Closed Trades) */}
          <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-1">
            <div className="flex items-center justify-between text-xs text-app-secondary">
              <span className="font-semibold">Outcome Win Rate</span>
              <BarChart2 className="w-4 h-4 text-emerald-theme" />
            </div>
            <div className={outcomeStats.winRate !== null ? "text-2xl font-extrabold text-app-main" : "text-base font-bold text-app-secondary py-1"}>
              {outcomeStats.winRate !== null ? `${outcomeStats.winRate}%` : 'No decided trades'}
            </div>
            <div className="text-[11px] text-app-secondary">
              {outcomeStats.closedDecided > 0
                ? `${outcomeStats.win} wins / ${outcomeStats.loss} losses (${outcomeStats.closedDecided} decided)`
                : 'No decided trades in period'}
            </div>
          </div>
        </div>
      )}

      {/* Primary Visualizations Grid */}
      {showVisualsGrid && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Visual 1: Discipline & Compliance Breakdown */}
          {performanceVisibilityConfig.disciplineCompliance !== false && (
            <div className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-app-main">Discipline Compliance</div>
                {performanceVisibilityConfig.reviewCompletion !== false && (
                  <span className="text-xs text-app-secondary">
                    Review completion: {disciplineStats.reviewRate !== null ? `${disciplineStats.reviewRate}%` : '0%'}
                  </span>
                )}
              </div>

              {disciplineStats.totalTrades === 0 ? (
                <div className="py-8 text-center text-xs text-app-secondary">
                  No trades recorded in this period.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Stacked Bar */}
                  <div className="h-4 w-full rounded-full bg-app-field overflow-hidden flex">
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (disciplineStats.rulesFollowed / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-emerald-500 transition-all duration-300"
                      title={`Rules Followed: ${disciplineStats.rulesFollowed}`}
                    />
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (disciplineStats.rulesBroken / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-rose-500 transition-all duration-300"
                      title={`Rules Broken: ${disciplineStats.rulesBroken}`}
                    />
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (disciplineStats.unreviewed / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-amber-400 transition-all duration-300"
                      title={`Unreviewed: ${disciplineStats.unreviewed}`}
                    />
                  </div>

                  {/* Legend & Details */}
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="p-2 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-300 dark:border-emerald-800">
                      <div className="font-bold text-emerald-700 dark:text-emerald-300">
                        {disciplineStats.rulesFollowed}
                      </div>
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                        Rules Followed
                      </div>
                    </div>

                    <div className="p-2 rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-300 dark:border-rose-800">
                      <div className="font-bold text-rose-700 dark:text-rose-300">
                        {disciplineStats.rulesBroken}
                      </div>
                      <div className="text-[10px] text-rose-600 dark:text-rose-400 font-medium">
                        Rules Broken
                      </div>
                    </div>

                    <div className="p-2 rounded-lg bg-amber-50/50 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800">
                      <div className="font-bold text-amber-700 dark:text-amber-300">
                        {disciplineStats.unreviewed}
                      </div>
                      <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                        Unreviewed
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Visual 2: Outcome Distribution */}
          {performanceVisibilityConfig.outcomeDistribution !== false && (
            <div className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-app-main">Outcome Distribution</div>
                <span className="text-xs text-app-secondary">
                  Total Decided: {outcomeStats.closedDecided}
                </span>
              </div>

              {disciplineStats.totalTrades === 0 ? (
                <div className="py-8 text-center text-xs text-app-secondary">
                  No trade outcomes recorded in this period.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Stacked Outcome Bar */}
                  <div className="h-4 w-full rounded-full bg-app-field overflow-hidden flex">
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (outcomeStats.win / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-emerald-500 transition-all duration-300"
                      title={`Wins: ${outcomeStats.win}`}
                    />
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (outcomeStats.loss / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-rose-500 transition-all duration-300"
                      title={`Losses: ${outcomeStats.loss}`}
                    />
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (outcomeStats.be / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-slate-400 transition-all duration-300"
                      title={`Breakeven: ${outcomeStats.be}`}
                    />
                    <div
                      style={{
                        width: `${disciplineStats.totalTrades ? (outcomeStats.open / disciplineStats.totalTrades) * 100 : 0}%`,
                      }}
                      className="bg-amber-400 transition-all duration-300"
                      title={`Open: ${outcomeStats.open}`}
                    />
                  </div>

                  {/* Legend & Details */}
                  <div className="grid grid-cols-4 gap-2 text-center text-xs">
                    <div className="p-2 rounded bg-app-field border border-app">
                      <div className="font-bold text-emerald-600 dark:text-emerald-400">
                        {outcomeStats.win}
                      </div>
                      <div className="text-[10px] text-app-secondary">Wins</div>
                    </div>

                    <div className="p-2 rounded bg-app-field border border-app">
                      <div className="font-bold text-rose-600 dark:text-rose-400">
                        {outcomeStats.loss}
                      </div>
                      <div className="text-[10px] text-app-secondary">Losses</div>
                    </div>

                    <div className="p-2 rounded bg-app-field border border-app">
                      <div className="font-bold text-slate-700 dark:text-slate-300">
                        {outcomeStats.be}
                      </div>
                      <div className="text-[10px] text-app-secondary">Breakeven</div>
                    </div>

                    <div className="p-2 rounded bg-app-field border border-app">
                      <div className="font-bold text-amber-600 dark:text-amber-400">
                        {outcomeStats.open}
                      </div>
                      <div className="text-[10px] text-app-secondary">Open</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Setup Validity Summary (Independent of Trade Outcomes) */}
      {performanceVisibilityConfig.disciplineCompliance !== false && (
        <div className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-sm text-app-main">Setup Validity Review</div>
              <p className="text-[11px] text-app-secondary">
                Tracks whether trade setups met rules independently of Win/Loss outcomes (valid setups can result in losses).
              </p>
            </div>
            <span className="text-xs font-semibold text-app-secondary">
              {setupValidityStats.validityRate !== null
                ? `${setupValidityStats.validityRate}% Valid of ${setupValidityStats.reviewed} reviewed`
                : 'No validity reviews yet'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-300 dark:border-emerald-800 space-y-0.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">Valid Setups</span>
                <span className="text-lg font-extrabold text-emerald-700 dark:text-emerald-300">{setupValidityStats.valid}</span>
              </div>
              <div className="text-[11px] text-app-secondary">
                Outcomes: {setupValidityStats.validWins}W · {setupValidityStats.validLosses}L
              </div>
            </div>

            <div className="p-3 rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-300 dark:border-rose-800 space-y-0.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-rose-700 dark:text-rose-300">Invalid Setups</span>
                <span className="text-lg font-extrabold text-rose-700 dark:text-rose-300">{setupValidityStats.invalid}</span>
              </div>
              <div className="text-[11px] text-app-secondary">
                Outcomes: {setupValidityStats.invalidWins}W · {setupValidityStats.invalidLosses}L
              </div>
            </div>

            <div className="p-3 rounded-lg bg-app-field border border-app space-y-0.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-app-secondary">Not Reviewed</span>
                <span className="text-lg font-extrabold text-app-main">{setupValidityStats.notReviewed}</span>
              </div>
              <div className="text-[11px] text-app-secondary">
                Pending setup quality tag
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Scenario Execution & Validity Drilldown */}
      {performanceVisibilityConfig.disciplineCompliance !== false && (
        <div
          data-testid="performance-scenario-breakdown"
          className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-sm text-app-main">
                Scenario Breakdown &amp; Drilldown
              </div>
              <p className="text-[11px] text-app-secondary">
                Select any scenario validity or execution bucket to inspect individual planned setups and open their source report.
              </p>
            </div>
            <span className="text-xs font-semibold text-app-secondary tabular-nums">
              {formatGrammarCount(scenarioBreakdown.total, 'scenario', 'scenarios')} total
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
            {(
              [
                {
                  key: 'valid' as ScenarioDrilldownFilter,
                  label: 'Valid',
                  count: scenarioBreakdown.counts.valid,
                  accent: 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300',
                },
                {
                  key: 'invalid' as ScenarioDrilldownFilter,
                  label: 'Invalid',
                  count: scenarioBreakdown.counts.invalid,
                  accent: 'border-rose-500/40 text-rose-700 dark:text-rose-300',
                },
                {
                  key: 'not_reviewed' as ScenarioDrilldownFilter,
                  label: 'Not reviewed',
                  count: scenarioBreakdown.counts.not_reviewed,
                  accent: 'border-app text-app-secondary',
                },
                {
                  key: 'taken' as ScenarioDrilldownFilter,
                  label: 'Taken',
                  count: scenarioBreakdown.counts.taken,
                  accent: 'border-emerald-500/40 text-emerald-theme',
                },
                {
                  key: 'missed' as ScenarioDrilldownFilter,
                  label: 'Missed',
                  count: scenarioBreakdown.counts.missed,
                  accent: 'border-amber-500/40 text-amber-700 dark:text-amber-300',
                },
                {
                  key: 'waiting' as ScenarioDrilldownFilter,
                  label: 'Waiting',
                  count: scenarioBreakdown.counts.waiting,
                  accent: 'border-sky-500/40 text-sky-700 dark:text-sky-300',
                },
              ]
            ).map((bucket) => {
              const isActive = selectedDrilldown === bucket.key;
              return (
                <button
                  key={bucket.key}
                  type="button"
                  data-testid={`scenario-filter-${bucket.key}`}
                  aria-pressed={isActive}
                  onClick={() =>
                    setSelectedDrilldown((prev) => (prev === bucket.key ? null : bucket.key))
                  }
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer min-h-[44px] ${
                    isActive
                      ? 'bg-emerald-pale border-emerald-500 ring-1 ring-emerald-500/50'
                      : `bg-app-field/60 hover:bg-app-field ${bucket.accent}`
                  }`}
                >
                  <div className="text-[11px] font-semibold text-app-secondary">
                    {bucket.label}
                  </div>
                  <div className="text-lg font-extrabold text-app-main tabular-nums">
                    {bucket.count}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedDrilldown && (
            <div
              data-testid="scenario-drilldown-list"
              className="pt-2 border-t border-app space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-app-main">
                  Filtered scenarios:{' '}
                  <span className="capitalize text-emerald-theme">
                    {selectedDrilldown.replace('_', ' ')}
                  </span>{' '}
                  ({scenarioBreakdown.filteredItems.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedDrilldown(null)}
                  className="text-[11px] text-app-secondary hover:text-app-main underline cursor-pointer"
                >
                  Clear filter
                </button>
              </div>

              {scenarioBreakdown.filteredItems.length === 0 ? (
                <div className="p-4 text-center text-xs text-app-secondary rounded-lg border border-dashed border-app">
                  No scenarios match this status in the selected period.
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {scenarioBreakdown.filteredItems.map((item) => (
                    <div
                      key={`${item.reportId}_${item.scenarioId}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-app bg-app-field/40 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold font-mono text-app-main">{item.pair}</span>
                          <span className="font-semibold text-app-main">{item.label}</span>
                          {item.grade && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-pale text-emerald-theme text-[10px] font-bold">
                              Grade {item.grade}
                            </span>
                          )}
                          <span className="text-[11px] text-app-secondary">
                            {item.validity} · {item.executionStatus}
                          </span>
                        </div>
                        <div className="text-[11px] text-app-secondary truncate">
                          {item.date} · {item.reportTitle}
                          {item.strategy ? ` · Strategy: ${item.strategy}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`open-scenario-report-${item.scenarioId}`}
                        onClick={() =>
                          handleOpenSourceReportSafely(item.reportId, item.scenarioId)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-app bg-app-main hover:bg-app-field text-xs font-semibold text-emerald-theme shrink-0 cursor-pointer min-h-[36px]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open in Source Report</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Accessible Reviews Hub: Daily, Weekly & Monthly */}
      <div
        data-testid="performance-reviews-section"
        className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-app pb-3">
          <div>
            <h2 className="font-bold text-sm sm:text-base text-app-main flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-theme" />
              <span>Saved Reviews &amp; PDF Exports</span>
            </h2>
            <p className="text-[11px] text-app-secondary mt-0.5">
              Inspect Daily, Weekly, and Monthly review snapshots, hierarchy summaries, and download multi-page PDFs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Granularity Tabs */}
            <div className="inline-flex p-0.5 rounded-lg bg-app-field border border-app">
              {(['daily', 'weekly', 'monthly'] as ReviewPeriodType[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  data-testid={`reviews-tab-${tab}`}
                  onClick={() => setReviewPeriodTab(tab)}
                  className={`px-3 py-1.5 rounded-md font-semibold capitalize transition-colors cursor-pointer min-h-[34px] ${
                    reviewPeriodTab === tab
                      ? 'bg-emerald-theme text-white shadow-2xs'
                      : 'text-app-secondary hover:text-app-main'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {/* PDF Theme Selector */}
            <select
              aria-label="Review PDF Export Theme"
              value={reviewPdfTheme}
              onChange={(e) => setReviewPdfTheme(e.target.value as PdfExportStyle)}
              className="px-2.5 py-1.5 rounded-md border border-app bg-app-field text-xs font-semibold text-app-main cursor-pointer min-h-[36px]"
            >
              <option value="minimal">PDF: Minimal</option>
              <option value="emerald">PDF: Emerald</option>
              <option value="dark">PDF: Dark</option>
            </select>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'Completed', 'Draft', 'Missing'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setReviewStatusFilter(st)}
                className={`px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                  reviewStatusFilter === st
                    ? 'bg-emerald-pale border-emerald-500 text-emerald-theme'
                    : 'bg-app-field border-app text-app-secondary hover:text-app-main'
                }`}
              >
                {st === 'all' ? 'All Statuses' : st === 'Completed' ? 'Finalized' : st}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={reviewSearchQuery}
            onChange={(e) => setReviewSearchQuery(e.target.value)}
            placeholder="Filter by date, week, month, or note..."
            aria-label="Filter saved reviews"
            className="w-full sm:w-64 px-2.5 py-1.5 rounded-md border border-app bg-app-field text-xs text-app-main"
          />
        </div>

        {missingSourceNotice && (
          <div
            role="status"
            data-testid="missing-source-report-notice"
            className="p-2.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2"
          >
            <span>{missingSourceNotice}</span>
            <button
              type="button"
              onClick={() => setMissingSourceNotice(null)}
              className="text-xs font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {reviewDownloadError && (
          <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {reviewDownloadError}
          </div>
        )}

        {reviewPeriodRows.length === 0 ? (
          <div className="p-6 text-center rounded-lg border border-dashed border-app text-xs text-app-secondary">
            No {reviewPeriodTab} review periods match the active filters.
          </div>
        ) : (
          <div className="space-y-2.5">
            {reviewPeriodRows.map((row) => {
              const rowKey = `${reviewPeriodTab}:${row.key}`;
              const isExpanded = Boolean(expandedReviewKeys[rowKey]);
              const pnlSummaries = Object.values(row.metrics.realizedPnlByCurrency || {});

              return (
                <div
                  key={rowKey}
                  data-testid={`performance-review-item-${row.key}`}
                  className="rounded-lg border border-app bg-app-field/40 overflow-hidden"
                >
                  <div className="p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-app-main">{row.label}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            row.status === 'Completed'
                              ? 'bg-emerald-pale text-emerald-theme border border-emerald-500/30'
                              : row.status === 'Draft'
                              ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-400/40'
                              : 'bg-app-main text-app-secondary border border-app'
                          }`}
                        >
                          {row.status === 'Completed' ? 'Finalized' : row.status}
                        </span>
                        {row.amendmentsCount > 0 && (
                          <span className="text-[11px] font-medium text-app-secondary">
                            · {formatGrammarCount(row.amendmentsCount, 'amendment', 'amendments')}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-app-secondary flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums">
                        <span>{formatGrammarCount(row.metrics.analysisReportsCount, 'analysis', 'analyses')}</span>
                        <span>· {formatGrammarCount(row.metrics.tradesTakenCount, 'trade', 'trades')}</span>
                        <span>
                          · {row.metrics.outcomes.win}W / {row.metrics.outcomes.loss}L
                        </span>
                        {pnlSummaries.map((cur) => (
                          <span key={cur.currency} className="font-mono font-semibold text-app-main">
                            · {cur.currency}: {cur.total > 0 ? '+' : ''}
                            {cur.total.toFixed(2)}
                          </span>
                        ))}
                      </div>

                      {row.finalReview?.assessmentHeadline && (
                        <div className="text-xs font-medium text-app-main pt-0.5">
                          {row.finalReview.assessmentHeadline}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {row.finalReview && (
                        <button
                          type="button"
                          data-testid={`download-review-pdf-${row.key}`}
                          disabled={exportingReviewKey === rowKey}
                          onClick={() => handleDownloadReviewPdf(row.finalReview!, rowKey)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-theme hover:bg-emerald-theme-hover text-white text-xs font-semibold cursor-pointer min-h-[36px] disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingReviewKey === rowKey ? 'Exporting...' : 'Download PDF'}
                          </span>
                        </button>
                      )}

                      {onOpenReviewModal && (
                        <button
                          type="button"
                          onClick={() => onOpenReviewModal(reviewPeriodTab, row.key, row.label)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-app bg-app-main hover:bg-app-field text-xs font-semibold text-app-main cursor-pointer min-h-[36px]"
                        >
                          <span>
                            {row.status === 'Completed'
                              ? 'View / Amend'
                              : row.status === 'Draft'
                              ? 'Resume Draft'
                              : 'Start Review'}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        data-testid={`expand-review-${row.key}`}
                        onClick={() =>
                          setExpandedReviewKeys((prev) => ({
                            ...prev,
                            [rowKey]: !prev[rowKey],
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-app bg-app-main hover:bg-app-field text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer min-h-[36px]"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                        <span>{isExpanded ? 'Hide Details' : 'Details'}</span>
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2.5 border-t border-app bg-app-main/70 space-y-3 text-xs">
                      {/* Weekly Hierarchy inside Monthly */}
                      {row.weekSummaries.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                            Weekly Summaries
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {row.weekSummaries.map((wk) => (
                              <div
                                key={wk.weekKey}
                                className="p-2 rounded border border-app bg-app-field/50 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-app-main">
                                    {wk.weekKey} ({wk.startDate} – {wk.endDate})
                                  </div>
                                  <div className="text-[11px] text-app-secondary">
                                    {wk.reportsCount} analyses · {wk.tradesCount} trades · Daily{' '}
                                    {wk.completedDailyCount}/{wk.totalDays}
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    wk.status === 'Completed'
                                      ? 'bg-emerald-pale text-emerald-theme'
                                      : wk.status === 'Draft'
                                      ? 'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                      : 'bg-app-main text-app-secondary border border-app'
                                  }`}
                                >
                                  {wk.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Daily Hierarchy inside Weekly / Monthly */}
                      {row.daySummaries.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                            Daily Summaries
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {row.daySummaries.map((day) => (
                              <div
                                key={day.dateKey}
                                className="p-2 rounded border border-app bg-app-field/50 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono font-semibold text-app-main">
                                    {day.dateKey}
                                  </div>
                                  <div className="text-[11px] text-app-secondary">
                                    {day.reportsCount} analyses · {day.tradesCount} trades
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    day.status === 'Completed'
                                      ? 'bg-emerald-pale text-emerald-theme'
                                      : day.status === 'Draft'
                                      ? 'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                      : 'bg-app-main text-app-secondary border border-app'
                                  }`}
                                >
                                  {day.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Individual Report Assessments */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                          Individual Report Assessments ({row.individualItems.length})
                        </div>
                        {row.individualItems.length === 0 ? (
                          <div className="text-[11px] text-app-secondary italic">
                            No saved analysis reports fell within this period.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {row.individualItems.map((ia) => (
                              <div
                                key={ia.reportId}
                                className="p-2.5 rounded border border-app bg-app-field/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="font-semibold text-app-main truncate">
                                    <span className="font-mono mr-1.5">{ia.pair}</span>· {ia.title} ({ia.date})
                                  </div>
                                  <div className="text-[11px] text-app-secondary">
                                    Process: {ia.processAssessment} · Execution: {ia.executionAssessment}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  data-testid={`open-review-report-${ia.reportId}`}
                                  onClick={() => handleOpenSourceReportSafely(ia.reportId)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-app bg-app-main hover:bg-app-field text-[11px] font-semibold text-emerald-theme shrink-0 cursor-pointer"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Open report</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Secondary Distributions: Sessions, Pairs, Setup Breakdown, Mistakes */}
      {showDistributionsGrid && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* By Session */}
          {performanceVisibilityConfig.sessionBreakdown !== false && (
            <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-3">
              <div className="font-bold text-sm text-app-main">Trades by Session</div>
              <div className="space-y-2">
                {Object.entries(distributions.sessions).map(([sess, count]) => {
                  const pct = disciplineStats.totalTrades > 0 ? Math.round((count / disciplineStats.totalTrades) * 100) : 0;
                  return (
                    <div key={sess} className="space-y-1">
                      <div className="flex items-center justify-between text-app-main">
                        <span>{sess}</span>
                        <span className="font-bold text-app-secondary">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-app-field overflow-hidden">
                        <div style={{ width: `${pct}%` }} className="h-full bg-emerald-500 rounded-full" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* By Instrument */}
          {performanceVisibilityConfig.instrumentBreakdown !== false && (
            <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-3">
              <div className="font-bold text-sm text-app-main">Trades by Instrument</div>
              <div className="space-y-2">
                {Object.entries(distributions.pairs).map(([p, count]) => {
                  const pct = disciplineStats.totalTrades > 0 ? Math.round((count / disciplineStats.totalTrades) * 100) : 0;
                  return (
                    <div key={p} className="space-y-1">
                      <div className="flex items-center justify-between text-app-main">
                        <span className="font-bold">{p}</span>
                        <span className="text-app-secondary">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-app-field overflow-hidden">
                        <div style={{ width: `${pct}%` }} className="h-full bg-blue-500 rounded-full" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Setup / Strategy Breakdown */}
          {performanceVisibilityConfig.setupBreakdown !== false && (
            <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-app-main">Setup Breakdown</div>
                <span className="text-[11px] text-app-secondary">
                  {distributions.setupBreakdownList.length} setup{distributions.setupBreakdownList.length === 1 ? '' : 's'}
                </span>
              </div>
              {distributions.setupBreakdownList.length === 0 ? (
                <div className="py-6 text-center text-app-secondary text-[11px]">
                  No trades recorded in this period.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {distributions.setupBreakdownList.map((bucket) => {
                    const sharePct =
                      disciplineStats.totalTrades > 0
                        ? Math.round((bucket.count / disciplineStats.totalTrades) * 100)
                        : 0;
                    const decided = bucket.wins + bucket.losses;
                    const reviewed = bucket.followed + bucket.broken;
                    return (
                      <div key={bucket.key} className="space-y-1 p-2 rounded bg-app-field/50 border border-app/60">
                        <div className="flex items-center justify-between gap-2 text-app-main">
                          <span className="font-semibold truncate" title={bucket.label}>
                            {bucket.label}
                          </span>
                          <span className="font-bold text-app-secondary shrink-0">
                            {bucket.count} ({sharePct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-app-field overflow-hidden">
                          <div style={{ width: `${sharePct}%` }} className="h-full bg-purple-500 rounded-full" />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-app-secondary pt-0.5">
                          <span>
                            {decided > 0
                              ? `${bucket.wins}W / ${bucket.losses}L (${Math.round((bucket.wins / decided) * 100)}% WR)`
                              : 'No decided trades'}
                          </span>
                          <span>
                            {reviewed > 0
                              ? `Rules: ${bucket.followed}/${reviewed} (${Math.round((bucket.followed / reviewed) * 100)}%)`
                              : 'No reviewed trades'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Frequent Mistakes & Discipline Opportunities */}
          {performanceVisibilityConfig.mistakesAndLessons !== false && (
            <div className="p-4 rounded-xl border border-app bg-app-main shadow-2xs space-y-3">
              <div className="font-bold text-sm text-app-main">Identified Mistake Patterns</div>
              {distributions.sortedMistakes.length === 0 ? (
                <div className="py-6 text-center text-app-secondary text-[11px]">
                  No mistake tags recorded in this period.
                </div>
              ) : (
                <div className="space-y-2">
                  {distributions.sortedMistakes.slice(0, 4).map(([tag, count]) => (
                    <div key={tag} className="flex items-center justify-between p-2 rounded bg-app-field border border-app">
                      <span className="text-rose-600 dark:text-rose-400 font-medium">{tag}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                        {count}x
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Metric Definitions & Mathematical Transparency */}
      {performanceVisibilityConfig.metricDefinitions !== false && (
        <div className="rounded-xl border border-app bg-app-field/40 overflow-hidden text-xs">
          <button
            type="button"
            onClick={() => setShowMetricDefinitions((prev) => !prev)}
            className="w-full flex items-center justify-between p-3.5 text-left text-app-main font-semibold hover:bg-app-field transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Info className="w-4 h-4 text-emerald-theme" />
              <span>Metric Definitions &amp; Accuracy Invariants</span>
            </div>
            {showMetricDefinitions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showMetricDefinitions && (
            <div className="p-4 border-t border-app space-y-2.5 text-app-secondary leading-relaxed bg-app-main">
              <div>
                <strong className="text-app-main block mb-0.5">Discipline Rate Formula:</strong>
                <p className="font-mono text-emerald-theme bg-app-field px-2.5 py-1 rounded inline-block">
                  Discipline rate = compliant reviewed trades / all reviewed trades × 100
                </p>
                <p className="mt-1">
                  Qualifying records: Compliant reviewed trades are those marked <em>Followed</em>. All reviewed trades is the sum of <em>Followed</em> and <em>Broken</em>. Unreviewed trades are excluded from the denominator so missing reviews never penalize or inflate adherence. When there are zero reviewed trades, the card shows &ldquo;No reviewed trades&rdquo;.
                </p>
              </div>

              <div>
                <strong className="text-app-main block mb-0.5">Win Rate Formula:</strong>
                <p className="font-mono text-emerald-theme bg-app-field px-2.5 py-1 rounded inline-block">
                  Win rate = wins / (wins + losses) × 100
                </p>
                <p className="mt-1">
                  Qualifying records: Only closed, decided trades (wins and losses) are counted in the denominator. Breakeven, open, and unstated outcomes are excluded from the win-rate denominator. When there are zero decided trades, the card shows &ldquo;No decided trades&rdquo;.
                </p>
              </div>

              <div>
                <strong className="text-app-main">Copied &amp; Conflict Reports: </strong>
                Analyses and trades are tracked and deduplicated by their permanent unique IDs (<code>tradeMap</code> by <code>trade.id</code>). Copying or editing an analysis never duplicates trade counts or skews historical statistics.
              </div>

              <div>
                <strong className="text-app-main">Setup Validity &amp; Planned R:R: </strong>
                Setup validity (<em>Valid setup</em> / <em>Invalid setup</em> / <em>Not reviewed</em>) is tracked independently from trade outcome (<em>Win</em> / <em>Loss</em> / <em>Break-even</em>). Valid setups that hit Stop Loss remain counted as Valid setups, while Planned R:R intent is never mixed into realized outcome statistics.
              </div>

              <div>
                <strong className="text-app-main">Personal Reflections Independence: </strong>
                Personal notes from My Journal (<code>entryType: &apos;my-journal&apos;</code>) are strictly independent and are never counted as market analyses, trades, or execution reviews.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
