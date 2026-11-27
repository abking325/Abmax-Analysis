import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  DailyDayMeta,
  FinalReviewDaySummary,
  FinalReviewSnapshot,
  FinalReviewWeekSummary,
  INDIVIDUAL_EXECUTION_ASSESSMENT_OPTIONS,
  INDIVIDUAL_PROCESS_ASSESSMENT_OPTIONS,
  IndividualExecutionAssessment,
  IndividualProcessAssessment,
  IndividualReportAssessment,
  REVIEW_ASSESSMENT_PRESETS,
  ReviewAmendment,
  ReviewAssessmentPreset,
  ReviewDraftRecord,
  ReviewPeriodType,
  SavedReport,
} from '../types/journal';
import {
  buildReviewedItemsSnapshotFromReports,
  computeMonthlySummaryMetrics,
  computeSelectedDaySummary,
  computeWeeklySummaryMetrics,
  getMonthDates,
  getWeekDatesFromKey,
  getWeeksTouchingMonth,
  isConflictCopyReport,
} from '../utils/analysisUtils';
import {
  deleteReviewDraft as deleteReviewDraftDb,
  getReviewAmendments,
  getReviewDraft as getReviewDraftDb,
  saveFinalReviewSnapshot,
  saveReviewAmendment,
  saveReviewDraft as saveReviewDraftDb,
} from '../services/db';
import { PdfExportStyle, exportFinalReviewPdf } from '../services/pdfExport';
import { useOptionalMonitoring } from '../context/MonitoringContext';
import { registerBackHandler } from '../utils/backNavigation';

interface FinalReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  periodType: ReviewPeriodType;
  periodKey: string;
  periodLabel: string;
  reports: SavedReport[];
  dayMeta?: DailyDayMeta | null;
  allDayMetas?: DailyDayMeta[];
  existingReview?: FinalReviewSnapshot | null;
  ownerScope: string;
  timezone: string;
  onSaved: () => Promise<void> | void;
  initialFocusedReportId?: string;
  onOpenSourceReport?: (reportId: string) => void;
}

function isAssessmentCompleted(a?: IndividualReportAssessment | null): boolean {
  if (!a) return false;
  if (a.processAssessment && a.processAssessment !== 'Not assessed') return true;
  if (a.executionAssessment && a.executionAssessment !== 'Not assessed') return true;
  if (a.whatDoneWell?.trim() || a.whatNeedsImprovement?.trim() || a.lessonOrNote?.trim()) {
    return true;
  }
  return false;
}

function createEmptyAssessmentForReport(r: SavedReport): IndividualReportAssessment {
  return {
    reportId: r.id,
    reportRevision: r.revision,
    reportUpdatedAt: r.updatedAt,
    reportTitle: r.title || `${r.pair} Analysis`,
    pair: r.pair,
    date: r.date,
    scenariosCount: (r.scenarios || []).length,
    tradesCount: (r.trades || []).length,
    processAssessment: 'Not assessed',
    executionAssessment: 'Not assessed',
    whatDoneWell: '',
    whatNeedsImprovement: '',
    lessonOrNote: '',
  };
}

export const FinalReviewModal: React.FC<FinalReviewModalProps> = ({
  isOpen,
  onClose,
  periodType,
  periodKey,
  periodLabel,
  reports,
  dayMeta,
  allDayMetas = [],
  existingReview,
  ownerScope,
  timezone,
  onSaved,
  initialFocusedReportId,
  onOpenSourceReport,
}) => {
  const monitoring = useOptionalMonitoring();

  const [step, setStep] = useState<'stageA' | 'stageB' | 'preview'>(
    periodType === 'daily' ? 'stageA' : 'stageB'
  );
  const [assessmentPreset, setAssessmentPreset] = useState<ReviewAssessmentPreset>(
    'Analysis followed plan; execution followed plan'
  );
  const [customAssessment, setCustomAssessment] = useState('');
  const [analysisQuality, setAnalysisQuality] = useState('');
  const [executionQuality, setExecutionQuality] = useState('');
  const [reasonForNoTrade, setReasonForNoTrade] = useState('');
  const [noTradeReflection, setNoTradeReflection] = useState('');
  const [lessons, setLessons] = useState('');
  const [whatToRepeat, setWhatToRepeat] = useState('');
  const [whatToChange, setWhatToChange] = useState('');
  const [overallNote, setOverallNote] = useState('');
  const [includesPrivateNotes, setIncludesPrivateNotes] = useState(false);
  const [pdfTheme, setPdfTheme] = useState<PdfExportStyle>('minimal');

  // Stage A per-report assessments & UI state
  const [assessmentsMap, setAssessmentsMap] = useState<
    Record<string, IndividualReportAssessment>
  >({});
  const [expandedReportIds, setExpandedReportIds] = useState<Record<string, boolean>>({});
  const [expandedDayKeys, setExpandedDayKeys] = useState<Record<string, boolean>>({});
  const [acknowledgedUnassessed, setAcknowledgedUnassessed] = useState(false);

  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [isDraftHydrated, setIsDraftHydrated] = useState(false);

  const [finalizedRecord, setFinalizedRecord] = useState<FinalReviewSnapshot | null>(
    existingReview || null
  );
  const [amendments, setAmendments] = useState<ReviewAmendment[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccessFilename, setExportSuccessFilename] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Append-only amendment draft
  const [showAmendmentForm, setShowAmendmentForm] = useState(false);
  const [amendReason, setAmendReason] = useState('');
  const [amendNotes, setAmendNotes] = useState('');
  const [amendQuality, setAmendQuality] = useState('');
  const [amendError, setAmendError] = useState<string | null>(null);

  const periodRange = useMemo(() => {
    if (periodType === 'weekly') {
      const { start, end, dates } = getWeekDatesFromKey(periodKey);
      return { start, end, dates };
    }
    if (periodType === 'monthly') {
      const { start, end, dates } = getMonthDates(periodKey);
      return { start, end, dates };
    }
    return { start: periodKey, end: periodKey, dates: [periodKey] };
  }, [periodType, periodKey]);

  const liveMetrics = useMemo(() => {
    if (periodType === 'weekly') {
      return computeWeeklySummaryMetrics({
        weekKey: periodKey,
        reports,
        timezone,
        dayMetas: allDayMetas,
      });
    }
    if (periodType === 'monthly') {
      return computeMonthlySummaryMetrics({
        monthKey: periodKey,
        reports,
        timezone,
        dayMetas: allDayMetas,
      });
    }
    return computeSelectedDaySummary({
      dateKey: periodKey,
      reports,
      timezone,
      dayMeta,
    });
  }, [periodType, periodKey, reports, timezone, dayMeta, allDayMetas]);

  const periodReports = useMemo(() => {
    const idSet = new Set(liveMetrics.includedReportIds);
    return reports
      .filter((r) => r && idSet.has(r.id) && !isConflictCopyReport(r))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [reports, liveMetrics.includedReportIds]);

  const liveReviewedItems = useMemo(
    () => buildReviewedItemsSnapshotFromReports(reports, liveMetrics.includedReportIds),
    [reports, liveMetrics.includedReportIds]
  );

  // Compute Weekly / Monthly daySummaries & Monthly weekSummaries honestly from existing reviews/drafts
  const liveDaySummaries: FinalReviewDaySummary[] = useMemo(() => {
    if (periodType === 'daily') return [];
    const dailyFinalMap = new Map<string, FinalReviewSnapshot>();
    const dailyDraftMap = new Map<string, ReviewDraftRecord>();

    for (const r of monitoring?.finalReviews || []) {
      if (r.periodType === 'daily') dailyFinalMap.set(r.periodKey, r);
    }
    for (const d of monitoring?.reviewDrafts || []) {
      if (d.periodType === 'daily') dailyDraftMap.set(d.periodKey, d);
    }

    return periodRange.dates.map((dateKey) => {
      const dm = allDayMetas.find((m) => m.date === dateKey) || null;
      const metrics = computeSelectedDaySummary({
        dateKey,
        reports,
        timezone,
        dayMeta: dm,
      });
      const finalized = dailyFinalMap.get(dateKey);
      if (finalized) {
        return {
          dateKey,
          status: 'Completed' as const,
          finalReviewId: finalized.id,
          assessmentHeadline: finalized.assessmentHeadline,
          analysisQuality: finalized.analysisQuality,
          executionQuality: finalized.executionQuality,
          lessons: finalized.lessons,
          overallNote: finalized.overallNote,
          reportsCount: metrics.analysisReportsCount,
          tradesCount: metrics.tradesTakenCount,
          individualAssessments: finalized.individualAssessments,
        };
      }
      const draft = dailyDraftMap.get(dateKey);
      if (draft) {
        return {
          dateKey,
          status: 'Draft' as const,
          assessmentHeadline:
            draft.assessmentPreset === 'Custom assessment'
              ? draft.customAssessment
              : draft.assessmentPreset,
          analysisQuality: draft.analysisQuality,
          executionQuality: draft.executionQuality,
          lessons: draft.lessons,
          overallNote: draft.overallNote,
          reportsCount: metrics.analysisReportsCount,
          tradesCount: metrics.tradesTakenCount,
          individualAssessments: Object.values(draft.individualAssessments || {}),
        };
      }
      return {
        dateKey,
        status: 'Missing' as const,
        reportsCount: metrics.analysisReportsCount,
        tradesCount: metrics.tradesTakenCount,
      };
    });
  }, [periodType, periodRange.dates, monitoring?.finalReviews, monitoring?.reviewDrafts, allDayMetas, reports, timezone]);

  const liveWeekSummaries: FinalReviewWeekSummary[] = useMemo(() => {
    if (periodType !== 'monthly') return [];
    const weekKeys = getWeeksTouchingMonth(periodKey);
    const weeklyFinalMap = new Map<string, FinalReviewSnapshot>();
    const weeklyDraftMap = new Map<string, ReviewDraftRecord>();
    const dailyFinalSet = new Set<string>();

    for (const r of monitoring?.finalReviews || []) {
      if (r.periodType === 'weekly') weeklyFinalMap.set(r.periodKey, r);
      if (r.periodType === 'daily') dailyFinalSet.add(r.periodKey);
    }
    for (const d of monitoring?.reviewDrafts || []) {
      if (d.periodType === 'weekly') weeklyDraftMap.set(d.periodKey, d);
    }

    return weekKeys.map((wk) => {
      const { start, end, dates } = getWeekDatesFromKey(wk);
      const metrics = computeWeeklySummaryMetrics({
        weekKey: wk,
        reports,
        timezone,
        dayMetas: allDayMetas,
      });
      const completedDailyCount = dates.filter((d) => dailyFinalSet.has(d)).length;
      const finalized = weeklyFinalMap.get(wk);
      if (finalized) {
        return {
          weekKey: wk,
          startDate: start,
          endDate: end,
          status: 'Completed' as const,
          finalReviewId: finalized.id,
          completedDailyCount,
          totalDays: dates.length,
          analysisQuality: finalized.analysisQuality,
          executionQuality: finalized.executionQuality,
          lessons: finalized.lessons,
          overallNote: finalized.overallNote,
          reportsCount: metrics.analysisReportsCount,
          tradesCount: metrics.tradesTakenCount,
        };
      }
      const draft = weeklyDraftMap.get(wk);
      if (draft) {
        return {
          weekKey: wk,
          startDate: start,
          endDate: end,
          status: 'Draft' as const,
          completedDailyCount,
          totalDays: dates.length,
          analysisQuality: draft.analysisQuality,
          executionQuality: draft.executionQuality,
          lessons: draft.lessons,
          overallNote: draft.overallNote,
          reportsCount: metrics.analysisReportsCount,
          tradesCount: metrics.tradesTakenCount,
        };
      }
      return {
        weekKey: wk,
        startDate: start,
        endDate: end,
        status: 'Missing' as const,
        completedDailyCount,
        totalDays: dates.length,
        reportsCount: metrics.analysisReportsCount,
        tradesCount: metrics.tradesTakenCount,
      };
    });
  }, [periodType, periodKey, monitoring?.finalReviews, monitoring?.reviewDrafts, reports, timezone, allDayMetas]);

  // Hydrate modal state on open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsDraftHydrated(false);
    setSaveError(null);
    setExportError(null);
    setExportSuccessFilename(null);
    setShowAmendmentForm(false);
    setAmendReason('');
    setAmendNotes('');
    setAmendQuality('');
    setAmendError(null);
    setAcknowledgedUnassessed(false);

    if (existingReview) {
      setFinalizedRecord(existingReview);
      setStep('preview');
      getReviewAmendments(existingReview.id, ownerScope)
        .then((list) => {
          if (!cancelled) setAmendments(list.sort((a, b) => a.createdAt - b.createdAt));
        })
        .catch(() => {
          if (!cancelled) setAmendments([]);
        });
      setIsDraftHydrated(true);
      return;
    }

    setFinalizedRecord(null);
    setAmendments([]);
    setStep(periodType === 'daily' ? 'stageA' : 'stageB');

    const loadDraft = async () => {
      const existingDraft = monitoring?.getReviewDraft
        ? await monitoring.getReviewDraft(periodType, periodKey)
        : await getReviewDraftDb(periodType, periodKey, ownerScope);

      if (cancelled) return;

      if (existingDraft) {
        setAssessmentPreset(existingDraft.assessmentPreset);
        setCustomAssessment(existingDraft.customAssessment || '');
        setAnalysisQuality(existingDraft.analysisQuality || '');
        setExecutionQuality(existingDraft.executionQuality || '');
        setReasonForNoTrade(existingDraft.reasonForNoTrade || '');
        setNoTradeReflection(existingDraft.noTradeReflection || '');
        setLessons(existingDraft.lessons || '');
        setWhatToRepeat(existingDraft.whatToRepeat || '');
        setWhatToChange(existingDraft.whatToChange || '');
        setOverallNote(existingDraft.overallNote || '');
        setIncludesPrivateNotes(Boolean(existingDraft.includesPrivateNotes));
        setDraftSavedAt(existingDraft.updatedAt || null);

        const nextMap: Record<string, IndividualReportAssessment> = {};
        for (const r of periodReports) {
          nextMap[r.id] =
            existingDraft.individualAssessments?.[r.id] || createEmptyAssessmentForReport(r);
        }
        setAssessmentsMap(nextMap);
      } else {
        setAssessmentPreset(
          liveMetrics.tradesTakenCount === 0
            ? 'No trade today'
            : 'Analysis followed plan; execution followed plan'
        );
        setCustomAssessment('');
        setAnalysisQuality('');
        setExecutionQuality('');
        setReasonForNoTrade('');
        setNoTradeReflection('');
        setLessons('');
        setWhatToRepeat('');
        setWhatToChange('');
        setOverallNote(dayMeta?.overallNote || '');
        setIncludesPrivateNotes(false);
        setDraftSavedAt(null);

        const nextMap: Record<string, IndividualReportAssessment> = {};
        for (const r of periodReports) {
          nextMap[r.id] = createEmptyAssessmentForReport(r);
        }
        setAssessmentsMap(nextMap);
      }

      // Expand focused report or first report
      if (initialFocusedReportId) {
        setExpandedReportIds({ [initialFocusedReportId]: true });
      } else if (periodReports.length > 0) {
        setExpandedReportIds({ [periodReports[0].id]: true });
      } else {
        setExpandedReportIds({});
      }
      setIsDraftHydrated(true);
    };

    loadDraft();

    return () => {
      cancelled = true;
    };
  }, [isOpen, existingReview, ownerScope, periodKey, periodType]);

  // Keep newly added reports synced in assessmentsMap if live reports array refreshes while open
  useEffect(() => {
    if (!isOpen || finalizedRecord || !isDraftHydrated) return;
    setAssessmentsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of periodReports) {
        if (!next[r.id]) {
          next[r.id] = createEmptyAssessmentForReport(r);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [isOpen, finalizedRecord, isDraftHydrated, periodReports]);

  const buildDraftPayload = useCallback((): Omit<ReviewDraftRecord, 'id' | 'ownerScope' | 'updatedAt'> => {
    return {
      periodType,
      periodKey,
      timezone,
      assessmentPreset,
      customAssessment,
      analysisQuality,
      executionQuality,
      reasonForNoTrade,
      noTradeReflection,
      lessons,
      whatToRepeat,
      whatToChange,
      overallNote,
      includesPrivateNotes,
      individualAssessments: assessmentsMap,
    };
  }, [
    periodType,
    periodKey,
    timezone,
    assessmentPreset,
    customAssessment,
    analysisQuality,
    executionQuality,
    reasonForNoTrade,
    noTradeReflection,
    lessons,
    whatToRepeat,
    whatToChange,
    overallNote,
    includesPrivateNotes,
    assessmentsMap,
  ]);

  const persistDraftNow = useCallback(async () => {
    if (!isOpen || finalizedRecord || !isDraftHydrated) return;
    const payload = buildDraftPayload();
    if (monitoring?.saveReviewDraft) {
      const saved = await monitoring.saveReviewDraft(payload);
      setDraftSavedAt(saved.updatedAt);
    } else {
      const saved = await saveReviewDraftDb(payload, ownerScope);
      setDraftSavedAt(saved.updatedAt);
    }
  }, [isOpen, finalizedRecord, isDraftHydrated, buildDraftPayload, monitoring, ownerScope]);

  // Debounced autosave of recoverable review draft
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!isOpen || finalizedRecord || !isDraftHydrated) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      persistDraftNow().catch(() => {});
    }, 350);
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, [isOpen, finalizedRecord, isDraftHydrated, buildDraftPayload, persistDraftNow]);

  const handleCloseSafely = useCallback(() => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    if (!finalizedRecord && isDraftHydrated) {
      persistDraftNow().catch(() => {});
    }
    onClose();
  }, [finalizedRecord, isDraftHydrated, persistDraftNow, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const unreg = registerBackHandler(() => handleCloseSafely());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseSafely();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unreg();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, handleCloseSafely]);

  if (!isOpen) return null;

  const updateSingleAssessment = (
    report: SavedReport,
    patch: Partial<IndividualReportAssessment>
  ) => {
    setAssessmentsMap((prev) => {
      const current = prev[report.id] || createEmptyAssessmentForReport(report);
      return {
        ...prev,
        [report.id]: {
          ...current,
          ...patch,
          reportId: report.id,
          assessedAt: Date.now(),
        },
      };
    });
  };

  const handleRefreshStaleReportMetadata = (report: SavedReport) => {
    setAssessmentsMap((prev) => {
      const current = prev[report.id] || createEmptyAssessmentForReport(report);
      return {
        ...prev,
        [report.id]: {
          ...current,
          reportRevision: report.revision,
          reportUpdatedAt: report.updatedAt,
          reportTitle: report.title || `${report.pair} Analysis`,
          pair: report.pair,
          date: report.date,
          scenariosCount: (report.scenarios || []).length,
          tradesCount: (report.trades || []).length,
        },
      };
    });
  };

  const handleDiscardDraft = async () => {
    if (monitoring?.deleteReviewDraft) {
      await monitoring.deleteReviewDraft(periodType, periodKey);
    } else {
      await deleteReviewDraftDb(periodType, periodKey, ownerScope);
    }
    setDraftSavedAt(null);
    setAssessmentPreset(
      liveMetrics.tradesTakenCount === 0
        ? 'No trade today'
        : 'Analysis followed plan; execution followed plan'
    );
    setCustomAssessment('');
    setAnalysisQuality('');
    setExecutionQuality('');
    setReasonForNoTrade('');
    setNoTradeReflection('');
    setLessons('');
    setWhatToRepeat('');
    setWhatToChange('');
    setOverallNote(dayMeta?.overallNote || '');
    setIncludesPrivateNotes(false);
    const resetMap: Record<string, IndividualReportAssessment> = {};
    for (const r of periodReports) {
      resetMap[r.id] = createEmptyAssessmentForReport(r);
    }
    setAssessmentsMap(resetMap);
  };

  const computedHeadline =
    assessmentPreset === 'Custom assessment'
      ? customAssessment.trim() || 'Custom assessment'
      : assessmentPreset;

  const activeSnapshot = finalizedRecord;
  const displayMetrics = activeSnapshot ? activeSnapshot.frozenMetrics : liveMetrics;
  const displayItems = activeSnapshot
    ? activeSnapshot.reviewedItemsSnapshot
    : liveReviewedItems;
  const displayAssessments = activeSnapshot
    ? activeSnapshot.individualAssessments || []
    : periodReports.map((r) => assessmentsMap[r.id] || createEmptyAssessmentForReport(r));

  const assessedReportsCount = displayAssessments.filter((a) => isAssessmentCompleted(a)).length;
  const unassessedReports = periodReports.filter(
    (r) => !isAssessmentCompleted(assessmentsMap[r.id])
  );

  const showNoTradeConflictWarning =
    !activeSnapshot &&
    assessmentPreset === 'No trade today' &&
    liveMetrics.tradesTakenCount > 0;

  const handleFinalizeAndExport = async () => {
    if (activeSnapshot || isSaving) return;
    if (assessmentPreset === 'Custom assessment' && !customAssessment.trim()) {
      setSaveError('Enter a custom headline assessment or choose a preset.');
      return;
    }
    if (unassessedReports.length > 0 && !acknowledgedUnassessed) {
      setSaveError(
        `Please confirm finalizing with ${unassessedReports.length} unassessed analysis report(s) before locking this snapshot.`
      );
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setExportError(null);
    setExportSuccessFilename(null);

    const now = Date.now();
    const frozenAssessments = periodReports.map(
      (r) => assessmentsMap[r.id] || createEmptyAssessmentForReport(r)
    );

    const snapshot: FinalReviewSnapshot = {
      id: `frev_${ownerScope}_${periodType}_${periodKey}`,
      ownerScope,
      periodType,
      periodKey,
      periodLabel,
      periodStartDate: periodRange.start,
      periodEndDate: periodRange.end,
      timezone,
      finalizedAt: now,
      assessmentPreset,
      customAssessment: customAssessment.trim(),
      assessmentHeadline: computedHeadline,
      analysisQuality: analysisQuality.trim(),
      executionQuality: executionQuality.trim(),
      reasonForNoTrade: reasonForNoTrade.trim(),
      noTradeReflection: noTradeReflection.trim(),
      lessons: lessons.trim(),
      whatToRepeat: whatToRepeat.trim(),
      whatToChange: whatToChange.trim(),
      overallNote: overallNote.trim(),
      frozenMetrics: liveMetrics,
      includedReportIds: liveMetrics.includedReportIds,
      includedTradeIds: liveMetrics.includedTradeIds,
      reviewedItemsSnapshot: liveReviewedItems,
      individualAssessments: frozenAssessments,
      daySummaries: periodType !== 'daily' ? liveDaySummaries : undefined,
      weekSummaries: periodType === 'monthly' ? liveWeekSummaries : undefined,
      unassessedReportIds: unassessedReports.map((r) => r.id),
      acknowledgedUnassessed: unassessedReports.length > 0 ? acknowledgedUnassessed : undefined,
      includesPrivateNotes,
      immutable: true,
    };

    try {
      const saved = await saveFinalReviewSnapshot(snapshot, ownerScope);
      if (monitoring?.deleteReviewDraft) {
        await monitoring.deleteReviewDraft(periodType, periodKey);
      } else {
        await deleteReviewDraftDb(periodType, periodKey, ownerScope);
      }
      setFinalizedRecord(saved);
      await onSaved();

      setIsExporting(true);
      const pdfRes = await exportFinalReviewPdf(saved, [], { theme: pdfTheme });
      if (pdfRes.success) {
        setExportSuccessFilename(pdfRes.filename || 'Final Review PDF exported');
      } else {
        setExportError(
          pdfRes.error || 'PDF export failed. Your Final Review snapshot is safely saved.'
        );
      }
    } catch (err) {
      setSaveError((err as Error).message || 'Could not finalize review snapshot.');
    } finally {
      setIsSaving(false);
      setIsExporting(false);
    }
  };

  const handleRetryOrReexportPdf = async () => {
    if (!activeSnapshot || isExporting) return;
    setIsExporting(true);
    setExportError(null);
    setExportSuccessFilename(null);
    try {
      const res = await exportFinalReviewPdf(activeSnapshot, amendments, { theme: pdfTheme });
      if (res.success) {
        setExportSuccessFilename(res.filename || 'Final Review PDF exported');
      } else {
        setExportError(res.error || 'Failed to generate Final Review PDF.');
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleAddAmendment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSnapshot) return;
    setAmendError(null);
    if (!amendReason.trim() || !amendNotes.trim()) {
      setAmendError('Provide both an amendment reason and corrected notes.');
      return;
    }
    const now = Date.now();
    const amendment: ReviewAmendment = {
      id: `ramd_${now}_${Math.random().toString(36).slice(2, 7)}`,
      ownerScope,
      parentReviewId: activeSnapshot.id,
      periodType: activeSnapshot.periodType,
      periodKey: activeSnapshot.periodKey,
      reason: amendReason.trim(),
      correctedNotes: amendNotes.trim(),
      correctedQualityNotes: amendQuality.trim() || undefined,
      createdAt: now,
    };
    const saved = await saveReviewAmendment(amendment, ownerScope);
    setAmendments((prev) => [...prev, saved].sort((a, b) => a.createdAt - b.createdAt));
    setAmendReason('');
    setAmendNotes('');
    setAmendQuality('');
    setShowAmendmentForm(false);
  };

  const periodTitleLabel =
    periodType === 'daily' ? 'Daily' : periodType === 'weekly' ? 'Weekly' : 'Monthly';
  const pnlEntries = Object.values(displayMetrics.realizedPnlByCurrency || {});

  const displayDaysList = activeSnapshot?.daySummaries || liveDaySummaries;
  const displayWeeksList = activeSnapshot?.weekSummaries || liveWeekSummaries;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Final ${periodTitleLabel} Review for ${periodKey}`}
      onClick={handleCloseSafely}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2.5 sm:p-4 backdrop-blur-xs"
    >
      <div
        data-testid="final-review-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-app-main border border-app rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-app bg-app-secondary shrink-0 gap-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            {activeSnapshot ? (
              <Lock className="w-4 h-4 text-emerald-theme shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-emerald-theme shrink-0" />
            )}
            <h2 className="text-sm font-bold text-app-main truncate">
              {activeSnapshot
                ? `Finalized ${periodTitleLabel} Review · ${periodKey}`
                : `${periodTitleLabel} Review · ${periodKey}`}
            </h2>
            {activeSnapshot ? (
              <span className="px-2 py-0.5 rounded bg-emerald-pale text-emerald-theme border border-emerald-500/40 text-[10px] font-bold uppercase">
                Immutable Snapshot
              </span>
            ) : (
              draftSavedAt && (
                <span className="text-[10px] text-app-secondary">
                  Draft saved {new Date(draftSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!activeSnapshot && draftSavedAt && (
              <button
                type="button"
                onClick={handleDiscardDraft}
                title="Discard saved review draft"
                className="px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden sm:inline">Reset Draft</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCloseSafely}
              aria-label="Close Final Review Modal"
              className="p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-app-secondary hover:text-app-main rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Two-stage Stepper Bar (Editable state) */}
        {!activeSnapshot && (
          <div className="px-4 sm:px-5 py-2 border-b border-app bg-app-field/40 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-app-secondary border border-app">
              <button
                type="button"
                onClick={() => setStep('stageA')}
                className={`px-3 py-1 rounded font-semibold cursor-pointer transition-colors ${
                  step === 'stageA'
                    ? 'bg-app-main text-emerald-theme shadow-2xs'
                    : 'text-app-secondary hover:text-app-main'
                }`}
              >
                {periodType === 'daily'
                  ? `Stage A: Individual Reports (${periodReports.length})`
                  : periodType === 'weekly'
                  ? `Days & Reports (${periodReports.length})`
                  : `Weeks, Days & Reports (${periodReports.length})`}
              </button>
              <button
                type="button"
                onClick={() => setStep('stageB')}
                className={`px-3 py-1 rounded font-semibold cursor-pointer transition-colors ${
                  step === 'stageB'
                    ? 'bg-app-main text-emerald-theme shadow-2xs'
                    : 'text-app-secondary hover:text-app-main'
                }`}
              >
                {periodType === 'daily' ? 'Stage B: Daily Summary' : `${periodTitleLabel} Reflection`}
              </button>
              <button
                type="button"
                onClick={() => setStep('preview')}
                className={`px-3 py-1 rounded font-semibold cursor-pointer transition-colors ${
                  step === 'preview'
                    ? 'bg-app-main text-emerald-theme shadow-2xs'
                    : 'text-app-secondary hover:text-app-main'
                }`}
              >
                Preview &amp; Finalize
              </button>
            </div>

            {periodReports.length > 0 && (
              <span
                data-testid="review-stage-a-progress"
                className="text-[11px] font-semibold text-app-secondary font-mono tabular-nums"
              >
                {assessedReportsCount} of {periodReports.length}{' '}
                {periodReports.length === 1 ? 'analysis' : 'analyses'} assessed
              </span>
            )}
          </div>
        )}

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {saveError && (
            <div className="p-2.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-rose-700 dark:text-rose-300 font-medium">
              {saveError}
            </div>
          )}

          {exportError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-300 text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{exportError}</span>
              </div>
              <button
                type="button"
                onClick={handleRetryOrReexportPdf}
                disabled={isExporting}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isExporting ? 'animate-spin' : ''}`} />
                <span>Retry Export</span>
              </button>
            </div>
          )}

          {exportSuccessFilename && (
            <div className="p-2.5 rounded-lg bg-emerald-pale border border-emerald-500/40 text-emerald-theme font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Exported Review PDF: {exportSuccessFilename}</span>
            </div>
          )}

          {/* Metrics Card */}
          <div className="p-3.5 rounded-xl bg-app-secondary/50 border border-app space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-app-main">
                {periodLabel}
                {periodRange.start && periodRange.end && periodRange.start !== periodRange.end
                  ? ` (${periodRange.start} – ${periodRange.end})`
                  : ''}{' '}
                · {timezone}
              </span>
              {activeSnapshot && (
                <span className="text-[11px] text-app-secondary">
                  Finalized {new Date(activeSnapshot.finalizedAt).toLocaleString()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Reports</div>
                <div className="font-bold font-mono text-sm text-app-main tabular-nums">
                  {displayMetrics.analysisReportsCount}
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Scenarios (Created / Exec)</div>
                <div className="font-bold font-mono text-sm text-app-main tabular-nums">
                  {displayMetrics.scenariosCreatedCount} / {displayMetrics.executedScenariosCount}
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Trades (W / L / BE / Open)</div>
                <div className="font-bold font-mono text-sm text-app-main tabular-nums">
                  {displayMetrics.tradesTakenCount} ({displayMetrics.outcomes.win}/
                  {displayMetrics.outcomes.loss}/{displayMetrics.outcomes.breakeven}/
                  {displayMetrics.outcomes.open})
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Realized P&amp;L</div>
                <div className="font-bold font-mono text-xs text-app-main tabular-nums">
                  {pnlEntries.length === 0
                    ? 'Not recorded'
                    : pnlEntries
                        .map((e) => `${e.currency} ${e.total > 0 ? '+' : ''}${e.total.toFixed(2)}`)
                        .join(' · ')}
                </div>
              </div>
            </div>
          </div>

          {activeSnapshot ? (
            /* Read-only Locked Final Review View + Hierarchy + Append-Only Amendments */
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-app-field/50 border border-app space-y-2.5">
                <div className="text-[10px] uppercase font-bold tracking-wider text-app-secondary">
                  Assessment Headline
                </div>
                <div className="text-sm font-extrabold text-emerald-theme">
                  {activeSnapshot.assessmentHeadline}
                </div>
                {activeSnapshot.analysisQuality && (
                  <div>
                    <div className="font-bold text-app-secondary">Analysis Quality</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.analysisQuality}</p>
                  </div>
                )}
                {activeSnapshot.executionQuality && (
                  <div>
                    <div className="font-bold text-app-secondary">Execution Quality</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.executionQuality}</p>
                  </div>
                )}
                {activeSnapshot.reasonForNoTrade && (
                  <div>
                    <div className="font-bold text-app-secondary">Reason for No Trade</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.reasonForNoTrade}</p>
                  </div>
                )}
                {activeSnapshot.noTradeReflection && (
                  <div>
                    <div className="font-bold text-app-secondary">No-Trade Reflection</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.noTradeReflection}</p>
                  </div>
                )}
                {activeSnapshot.lessons && (
                  <div>
                    <div className="font-bold text-app-secondary">Key Lessons</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.lessons}</p>
                  </div>
                )}
                {activeSnapshot.whatToRepeat && (
                  <div>
                    <div className="font-bold text-app-secondary">What to Repeat</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.whatToRepeat}</p>
                  </div>
                )}
                {activeSnapshot.whatToChange && (
                  <div>
                    <div className="font-bold text-app-secondary">What to Change</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.whatToChange}</p>
                  </div>
                )}
                {activeSnapshot.overallNote && (
                  <div>
                    <div className="font-bold text-app-secondary">Overall Note</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.overallNote}</p>
                  </div>
                )}
              </div>

              {/* Monthly -> Weekly Summaries */}
              {activeSnapshot.periodType === 'monthly' &&
                displayWeeksList.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-bold text-app-secondary uppercase text-[11px]">
                      Weekly Summaries ({displayWeeksList.length})
                    </div>
                    <div className="space-y-1.5">
                      {displayWeeksList.map((wk) => (
                        <div
                          key={wk.weekKey}
                          className="p-2.5 rounded-lg border border-app bg-app-field/40 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-app-main">
                              {wk.weekKey} ({wk.startDate} to {wk.endDate})
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                wk.status === 'Completed'
                                  ? 'bg-emerald-pale text-emerald-theme border-emerald-500/40'
                                  : wk.status === 'Draft'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-400/50'
                                  : 'bg-app-secondary text-app-secondary border-app'
                              }`}
                            >
                              {wk.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-app-secondary font-mono">
                            Reports: {wk.reportsCount} · Trades: {wk.tradesCount} · Daily Reviews:{' '}
                            {wk.completedDailyCount}/{wk.totalDays}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Weekly / Monthly -> Daily Summaries */}
              {activeSnapshot.periodType !== 'daily' && displayDaysList.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold text-app-secondary uppercase text-[11px]">
                    Daily Coverage &amp; Summaries ({displayDaysList.length} days)
                  </div>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    {displayDaysList.map((day) => {
                      const isExpanded = Boolean(expandedDayKeys[day.dateKey]);
                      return (
                        <div
                          key={day.dateKey}
                          className="p-2.5 rounded-lg border border-app bg-app-field/40 space-y-1"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDayKeys((p) => ({ ...p, [day.dateKey]: !isExpanded }))
                            }
                            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-app-secondary" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-app-secondary" />
                              )}
                              <span className="font-mono font-bold text-app-main">{day.dateKey}</span>
                              <span className="text-[11px] text-app-secondary">
                                · {day.reportsCount} reports · {day.tradesCount} trades
                              </span>
                            </div>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                day.status === 'Completed'
                                  ? 'bg-emerald-pale text-emerald-theme border-emerald-500/40'
                                  : day.status === 'Draft'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-400/50'
                                  : 'bg-app-secondary text-app-secondary border-app'
                              }`}
                            >
                              {day.status}
                            </span>
                          </button>
                          {isExpanded && (
                            <div className="pl-5 pt-1 text-[11px] text-app-secondary space-y-1 border-t border-app/40 mt-1">
                              {day.assessmentHeadline && (
                                <p className="font-semibold text-emerald-theme">{day.assessmentHeadline}</p>
                              )}
                              {day.analysisQuality && <p>Analysis: {day.analysisQuality}</p>}
                              {day.executionQuality && <p>Execution: {day.executionQuality}</p>}
                              {day.lessons && <p>Lessons: {day.lessons}</p>}
                              {day.overallNote && <p>Note: {day.overallNote}</p>}
                              {day.status === 'Missing' && !day.assessmentHeadline && (
                                <p className="italic">No saved daily review for this date.</p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Frozen Individual Report Assessments */}
              {displayAssessments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-app-secondary uppercase text-[11px]">
                    Individual Report Assessments ({displayAssessments.length})
                  </div>
                  <div className="space-y-2">
                    {displayAssessments.map((ia) => (
                      <div
                        key={ia.reportId}
                        className="p-3 rounded-lg bg-app-field/40 border border-app space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-app-main">
                            {ia.pair} · {ia.reportTitle} ({ia.date})
                          </span>
                          {onOpenSourceReport && (
                            <button
                              type="button"
                              onClick={() => onOpenSourceReport(ia.reportId)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-theme hover:underline cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" /> Open report
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-app-secondary">
                          Process: <strong className="text-app-main">{ia.processAssessment}</strong> ·
                          Execution: <strong className="text-app-main">{ia.executionAssessment}</strong>
                        </div>
                        {ia.whatDoneWell && (
                          <div className="text-[11px]">
                            <strong className="text-app-secondary">Done well:</strong> {ia.whatDoneWell}
                          </div>
                        )}
                        {ia.whatNeedsImprovement && (
                          <div className="text-[11px]">
                            <strong className="text-app-secondary">Needs improvement:</strong>{' '}
                            {ia.whatNeedsImprovement}
                          </div>
                        )}
                        {ia.lessonOrNote && (
                          <div className="text-[11px]">
                            <strong className="text-app-secondary">Lesson / Note:</strong> {ia.lessonOrNote}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Reviewed Items */}
              <div className="space-y-1.5">
                <div className="font-bold text-app-secondary uppercase text-[11px]">
                  Reviewed Reports Frozen in Snapshot ({displayItems.length})
                </div>
                {displayItems.length === 0 ? (
                  <p className="text-app-secondary italic">No saved analysis reports in this period.</p>
                ) : (
                  <div className="space-y-1">
                    {displayItems.map((it) => (
                      <div
                        key={it.reportId}
                        className="px-3 py-2 rounded bg-app-field/40 border border-app flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="font-semibold text-app-main">
                          {it.pair} · {it.title} ({it.date})
                        </span>
                        <span className="text-[11px] text-app-secondary font-mono">
                          Scenarios: {it.scenariosCount} ({it.validCount} Valid / {it.invalidCount} Invalid) · Trades: {it.tradesCount}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Append-Only Amendments */}
              <div className="space-y-2 pt-2 border-t border-app">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-app-main uppercase text-[11px]">
                    Append-Only Amendments ({amendments.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAmendmentForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-pale text-emerald-theme font-semibold border border-emerald-500/30 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Amendment</span>
                  </button>
                </div>

                {showAmendmentForm && (
                  <form
                    onSubmit={handleAddAmendment}
                    className="p-3 rounded-lg bg-app-secondary/50 border border-emerald-500/40 space-y-2.5"
                  >
                    {amendError && (
                      <div className="text-rose-600 dark:text-rose-400 font-medium">{amendError}</div>
                    )}
                    <input
                      type="text"
                      value={amendReason}
                      onChange={(e) => setAmendReason(e.target.value)}
                      placeholder="Amendment reason (e.g. Missed post-session journal note)..."
                      className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-app-main"
                    />
                    <textarea
                      rows={2}
                      value={amendNotes}
                      onChange={(e) => setAmendNotes(e.target.value)}
                      placeholder="Corrected notes (original snapshot remains unchanged)..."
                      className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-app-main"
                    />
                    <input
                      type="text"
                      value={amendQuality}
                      onChange={(e) => setAmendQuality(e.target.value)}
                      placeholder="Corrected quality notes (optional)..."
                      className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-app-main"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAmendmentForm(false)}
                        className="px-3 py-1 text-app-secondary cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-3 py-1 bg-emerald-theme text-white font-semibold rounded cursor-pointer"
                      >
                        Save Amendment
                      </button>
                    </div>
                  </form>
                )}

                {amendments.length === 0 ? (
                  <p className="text-app-secondary italic">
                    No amendments appended. Original snapshot remains intact.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {amendments.map((am, idx) => (
                      <div
                        key={am.id}
                        className="p-2.5 rounded-lg bg-app-field/40 border border-app space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-app-main">
                            Amendment #{idx + 1} · {am.reason}
                          </span>
                          <span className="text-app-secondary font-mono">
                            {new Date(am.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-app-main whitespace-pre-wrap">{am.correctedNotes}</p>
                        {am.correctedQualityNotes && (
                          <p className="text-[11px] text-app-secondary italic">
                            Quality: {am.correctedQualityNotes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PDF Theme & Re-export Bar */}
              <div className="p-3 rounded-lg bg-app-secondary/50 border border-app flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-app-secondary">PDF Theme:</span>
                  <select
                    value={pdfTheme}
                    onChange={(e) => setPdfTheme(e.target.value as PdfExportStyle)}
                    aria-label="Final review PDF theme"
                    className="px-2.5 py-1 rounded bg-app-main border border-app text-app-main cursor-pointer"
                  >
                    <option value="minimal">Minimal Journal</option>
                    <option value="emerald">Emerald</option>
                    <option value="dark">Dark Trading Desk</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={handleRetryOrReexportPdf}
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-emerald-theme hover:bg-emerald-theme-hover text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isExporting ? 'Exporting...' : 'Export Review PDF'}</span>
                </button>
              </div>
            </div>
          ) : step === 'stageA' ? (
            /* STAGE A (Daily Individual Assessments OR Weekly/Monthly Drillable Coverage) */
            <div className="space-y-4">
              {periodType === 'monthly' && liveWeekSummaries.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold uppercase tracking-wider text-[11px] text-app-secondary">
                    Weekly Breakdown for {periodLabel}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {liveWeekSummaries.map((wk) => (
                      <div
                        key={wk.weekKey}
                        className="p-2.5 rounded-lg border border-app bg-app-field/40 flex flex-col gap-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-app-main">{wk.weekKey}</span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              wk.status === 'Completed'
                                ? 'bg-emerald-pale text-emerald-theme border-emerald-500/40'
                                : wk.status === 'Draft'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-400/50'
                                : 'bg-app-secondary text-app-secondary border-app'
                            }`}
                          >
                            {wk.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-app-secondary">
                          {wk.startDate} to {wk.endDate} · Daily: {wk.completedDailyCount}/{wk.totalDays}
                        </div>
                        <div className="text-[11px] text-app-secondary font-mono">
                          {wk.reportsCount} reports · {wk.tradesCount} trades
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {periodType !== 'daily' && liveDaySummaries.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold uppercase tracking-wider text-[11px] text-app-secondary">
                    Daily Reviews &amp; Coverage ({liveDaySummaries.filter((d) => d.status === 'Completed').length} Completed / {liveDaySummaries.filter((d) => d.status === 'Missing').length} Missing)
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {liveDaySummaries.map((day) => {
                      const isExp = Boolean(expandedDayKeys[day.dateKey]);
                      return (
                        <div
                          key={day.dateKey}
                          className="p-2.5 rounded-lg border border-app bg-app-field/40 space-y-1"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDayKeys((p) => ({ ...p, [day.dateKey]: !isExp }))
                            }
                            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              {isExp ? (
                                <ChevronDown className="w-3.5 h-3.5 text-app-secondary" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-app-secondary" />
                              )}
                              <span className="font-mono font-bold text-app-main">{day.dateKey}</span>
                              <span className="text-[11px] text-app-secondary">
                                · {day.reportsCount} analyses · {day.tradesCount} trades
                              </span>
                            </div>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                day.status === 'Completed'
                                  ? 'bg-emerald-pale text-emerald-theme border-emerald-500/40'
                                  : day.status === 'Draft'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-400/50'
                                  : 'bg-app-secondary text-app-secondary border-app'
                              }`}
                            >
                              {day.status}
                            </span>
                          </button>
                          {isExp && (
                            <div className="pl-5 pt-1 text-[11px] text-app-secondary space-y-1 border-t border-app/40 mt-1">
                              {day.assessmentHeadline && (
                                <p className="font-semibold text-emerald-theme">{day.assessmentHeadline}</p>
                              )}
                              {day.analysisQuality && <p>Analysis: {day.analysisQuality}</p>}
                              {day.executionQuality && <p>Execution: {day.executionQuality}</p>}
                              {day.lessons && <p>Lessons: {day.lessons}</p>}
                              {day.status === 'Missing' && !day.assessmentHeadline && (
                                <p className="italic">Missing daily review — no assessment recorded for this date.</p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold uppercase tracking-wider text-[11px] text-app-secondary">
                    Individual Report Assessments ({periodReports.length})
                  </span>
                </div>

                {periodReports.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-app bg-app-field/30 text-center space-y-1">
                    <p className="font-semibold text-app-main">
                      No saved analysis reports recorded in this period.
                    </p>
                    <p className="text-[11px] text-app-secondary">
                      Proceed to {periodType === 'daily' ? 'Stage B' : 'Period Reflection'} to document your no-trade reflection or period review notes.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {periodReports.map((rep) => {
                      const assess = assessmentsMap[rep.id] || createEmptyAssessmentForReport(rep);
                      const isExpanded = Boolean(expandedReportIds[rep.id]);
                      const assessedDone = isAssessmentCompleted(assess);
                      const hasRevisionDrift =
                        (assess.reportUpdatedAt !== undefined &&
                          rep.updatedAt !== assess.reportUpdatedAt) ||
                        (assess.reportRevision !== undefined &&
                          rep.revision !== assess.reportRevision);

                      return (
                        <div
                          key={rep.id}
                          data-testid={`review-report-card-${rep.id}`}
                          className={`rounded-xl border p-3 transition-colors space-y-2.5 ${
                            assessedDone
                              ? 'border-emerald-500/40 bg-app-main'
                              : 'border-app bg-app-field/30'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReportIds((p) => ({ ...p, [rep.id]: !isExpanded }))
                              }
                              className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-app-secondary shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-app-secondary shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-app-main truncate">
                                  {rep.title || `${rep.pair} Analysis`} ·{' '}
                                  <span className="font-mono text-emerald-theme">{rep.pair}</span>
                                </div>
                                <div className="text-[11px] text-app-secondary">
                                  {rep.date} · {rep.session} · {(rep.scenarios || []).length} scenarios ·{' '}
                                  {(rep.trades || []).length} trades
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                                  assessedDone
                                    ? 'bg-emerald-pale text-emerald-theme border-emerald-500/40'
                                    : 'bg-app-secondary text-app-secondary border-app'
                                }`}
                              >
                                {assessedDone ? 'Assessed' : 'Pending'}
                              </span>
                              {onOpenSourceReport && (
                                <button
                                  type="button"
                                  onClick={() => onOpenSourceReport(rep.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-app bg-app-main hover:bg-app-field text-[11px] font-semibold text-app-main cursor-pointer"
                                >
                                  <ExternalLink className="w-3 h-3 text-emerald-theme" />
                                  <span>Open report</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {hasRevisionDrift && (
                            <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-300 text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span>
                                This analysis report was modified after your draft assessment started.
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRefreshStaleReportMetadata(rep)}
                                className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold cursor-pointer"
                              >
                                Sync Revision Metadata
                              </button>
                            </div>
                          )}

                          {isExpanded && (
                            <div className="space-y-2.5 pt-2 border-t border-app/50">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-app-secondary mb-1">
                                    Process Assessment
                                  </label>
                                  <select
                                    value={assess.processAssessment}
                                    onChange={(e) =>
                                      updateSingleAssessment(rep, {
                                        processAssessment: e.target.value as IndividualProcessAssessment,
                                      })
                                    }
                                    aria-label={`Process assessment for ${rep.title || rep.pair}`}
                                    className="w-full px-2.5 py-1.5 rounded bg-app-field border border-app text-app-main cursor-pointer"
                                  >
                                    {INDIVIDUAL_PROCESS_ASSESSMENT_OPTIONS.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-app-secondary mb-1">
                                    Execution Assessment
                                  </label>
                                  <select
                                    value={assess.executionAssessment}
                                    onChange={(e) =>
                                      updateSingleAssessment(rep, {
                                        executionAssessment: e.target
                                          .value as IndividualExecutionAssessment,
                                      })
                                    }
                                    aria-label={`Execution assessment for ${rep.title || rep.pair}`}
                                    className="w-full px-2.5 py-1.5 rounded bg-app-field border border-app text-app-main cursor-pointer"
                                  >
                                    {INDIVIDUAL_EXECUTION_ASSESSMENT_OPTIONS.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-medium text-app-secondary mb-1">
                                    What was done well
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={assess.whatDoneWell}
                                    onChange={(e) =>
                                      updateSingleAssessment(rep, { whatDoneWell: e.target.value })
                                    }
                                    placeholder="Strengths in analysis, patience, or execution..."
                                    className="w-full px-2.5 py-1.5 rounded bg-app-field border border-app text-app-main"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-app-secondary mb-1">
                                    What needs improvement
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={assess.whatNeedsImprovement}
                                    onChange={(e) =>
                                      updateSingleAssessment(rep, {
                                        whatNeedsImprovement: e.target.value,
                                      })
                                    }
                                    placeholder="Process deviations, rushing, or missed levels..."
                                    className="w-full px-2.5 py-1.5 rounded bg-app-field border border-app text-app-main"
                                  />
                                </div>
                              </div>

                              <div>
                                <label className="block text-[11px] font-medium text-app-secondary mb-1">
                                  Lesson or note
                                </label>
                                <input
                                  type="text"
                                  value={assess.lessonOrNote}
                                  onChange={(e) =>
                                    updateSingleAssessment(rep, { lessonOrNote: e.target.value })
                                  }
                                  placeholder="Key takeaway linked to this analysis..."
                                  className="w-full px-2.5 py-1.5 rounded bg-app-field border border-app text-app-main"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : step === 'stageB' ? (
            /* STAGE B: OVERALL DAILY / WEEKLY / MONTHLY REFLECTION */
            <div className="space-y-3">
              {showNoTradeConflictWarning && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 text-amber-800 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Warning: &ldquo;No trade today&rdquo; is selected, yet {liveMetrics.tradesTakenCount} recorded trade(s) exist for this period.
                  </span>
                </div>
              )}

              <div>
                <label className="block font-semibold text-app-main mb-1">
                  Overall Assessment Headline
                </label>
                <select
                  value={assessmentPreset}
                  onChange={(e) => setAssessmentPreset(e.target.value as ReviewAssessmentPreset)}
                  className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
                >
                  {REVIEW_ASSESSMENT_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
              </div>

              {assessmentPreset === 'Custom assessment' && (
                <div>
                  <label className="block font-semibold text-app-main mb-1">
                    Custom Headline Assessment *
                  </label>
                  <input
                    type="text"
                    value={customAssessment}
                    onChange={(e) => setCustomAssessment(e.target.value)}
                    placeholder="Write concise session assessment..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Overall Analysis Quality
                  </label>
                  <textarea
                    rows={2}
                    value={analysisQuality}
                    onChange={(e) => setAnalysisQuality(e.target.value)}
                    placeholder="Did HTF/LTF mapping, POI selection, and alignment checks meet rules?"
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Overall Execution Quality
                  </label>
                  <textarea
                    rows={2}
                    value={executionQuality}
                    onChange={(e) => setExecutionQuality(e.target.value)}
                    placeholder="Patience on confirmation, SL/TP discipline, sizing adherence..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
              </div>

              {(assessmentPreset === 'No trade today' || liveMetrics.tradesTakenCount === 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-app-secondary mb-1">
                      Reason for No Trade
                    </label>
                    <input
                      type="text"
                      value={reasonForNoTrade}
                      onChange={(e) => setReasonForNoTrade(e.target.value)}
                      placeholder="e.g. Price never reached Valid HTF POI / News window"
                      className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-app-secondary mb-1">
                      No-Trade Reflection
                    </label>
                    <input
                      type="text"
                      value={noTradeReflection}
                      onChange={(e) => setNoTradeReflection(e.target.value)}
                      placeholder="Was sitting on hands the disciplined choice?"
                      className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    What to Repeat Next Period
                  </label>
                  <textarea
                    rows={2}
                    value={whatToRepeat}
                    onChange={(e) => setWhatToRepeat(e.target.value)}
                    placeholder="High-probability habits or execution patience to keep..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    What to Change Next Period
                  </label>
                  <textarea
                    rows={2}
                    value={whatToChange}
                    onChange={(e) => setWhatToChange(e.target.value)}
                    placeholder="Adjustments to prep, timing, or risk execution..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Main Lesson Learned
                  </label>
                  <textarea
                    rows={2}
                    value={lessons}
                    onChange={(e) => setLessons(e.target.value)}
                    placeholder="Core takeaway from this period..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Overall Note
                  </label>
                  <textarea
                    rows={2}
                    value={overallNote}
                    onChange={(e) => setOverallNote(e.target.value)}
                    placeholder="Overall reflection or market takeaway..."
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includesPrivateNotes}
                    onChange={(e) => setIncludesPrivateNotes(e.target.checked)}
                    className="rounded text-emerald-theme"
                  />
                  <span className="font-medium text-app-main">
                    Mark snapshot as including private notes
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-app-secondary font-medium">Auto-Export PDF Theme:</span>
                  <select
                    value={pdfTheme}
                    onChange={(e) => setPdfTheme(e.target.value as PdfExportStyle)}
                    aria-label="Auto export PDF theme"
                    className="px-2.5 py-1 rounded bg-app-field border border-app text-app-main cursor-pointer"
                  >
                    <option value="minimal">Minimal Journal</option>
                    <option value="emerald">Emerald</option>
                    <option value="dark">Dark Trading Desk</option>
                  </select>
                </div>
              </div>
            </div>
          ) : (
            /* Step 3: Immutable Preview Confirmation */
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300/80 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Preview Immutable Final {periodTitleLabel} Review Snapshot</div>
                  <p className="text-[11px] mt-0.5">
                    Finalizing freezes metrics, {displayItems.length} report(s), {assessedReportsCount} assessed item(s), and your reflection permanently. Working reports remain editable; corrections to this finalized review can be added as append-only amendments.
                  </p>
                </div>
              </div>

              {unassessedReports.length > 0 && (
                <div className="p-3 rounded-lg bg-rose-50/80 dark:bg-rose-950/30 border border-rose-300 text-rose-900 dark:text-rose-200 space-y-2">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {unassessedReports.length} analysis report(s) have not been individually assessed:
                    </span>
                  </div>
                  <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                    {unassessedReports.map((ur) => (
                      <li key={ur.id}>
                        {ur.title || `${ur.pair} Analysis`} ({ur.pair} · {ur.date})
                      </li>
                    ))}
                  </ul>
                  <label className="inline-flex items-center gap-2 cursor-pointer pt-1 font-semibold text-xs">
                    <input
                      data-testid="confirm-unassessed-reports"
                      type="checkbox"
                      checked={acknowledgedUnassessed}
                      onChange={(e) => setAcknowledgedUnassessed(e.target.checked)}
                      className="rounded text-rose-600"
                    />
                    <span>I confirm finalizing this review with unassessed analysis reports.</span>
                  </label>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-app-field/50 border border-app space-y-2">
                <div>
                  <span className="text-app-secondary font-semibold">Headline: </span>
                  <strong className="text-emerald-theme">{computedHeadline}</strong>
                </div>
                {analysisQuality.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">Analysis Quality: </span>
                    <span className="text-app-main">{analysisQuality.trim()}</span>
                  </div>
                )}
                {executionQuality.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">Execution Quality: </span>
                    <span className="text-app-main">{executionQuality.trim()}</span>
                  </div>
                )}
                {reasonForNoTrade.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">No-Trade Reason: </span>
                    <span className="text-app-main">{reasonForNoTrade.trim()}</span>
                  </div>
                )}
                {noTradeReflection.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">No-Trade Reflection: </span>
                    <span className="text-app-main">{noTradeReflection.trim()}</span>
                  </div>
                )}
                {whatToRepeat.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">What to Repeat: </span>
                    <span className="text-app-main">{whatToRepeat.trim()}</span>
                  </div>
                )}
                {whatToChange.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">What to Change: </span>
                    <span className="text-app-main">{whatToChange.trim()}</span>
                  </div>
                )}
                {lessons.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">Main Lesson: </span>
                    <span className="text-app-main">{lessons.trim()}</span>
                  </div>
                )}
                {overallNote.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">Overall Note: </span>
                    <span className="text-app-main">{overallNote.trim()}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-app bg-app-secondary shrink-0">
          {activeSnapshot ? (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-app-main border border-app text-app-main rounded cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : step === 'stageA' ? (
            <>
              <button
                type="button"
                onClick={handleCloseSafely}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
              >
                Save Draft &amp; Close
              </button>
              <button
                type="button"
                onClick={() => setStep('stageB')}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white rounded-lg cursor-pointer"
              >
                <span>
                  {periodType === 'daily'
                    ? 'Continue to Stage B: Daily Summary'
                    : `Continue to ${periodTitleLabel} Reflection`}
                </span>
              </button>
            </>
          ) : step === 'stageB' ? (
            <>
              <button
                type="button"
                onClick={() => setStep('stageA')}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
              >
                Back to {periodType === 'daily' ? 'Stage A' : 'Coverage'}
              </button>
              <button
                type="button"
                onClick={() => setStep('preview')}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white rounded-lg cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview Final Review</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('stageB')}
                disabled={isSaving}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
              >
                Back to Edit
              </button>
              <button
                type="button"
                onClick={handleFinalizeAndExport}
                disabled={isSaving || (unassessedReports.length > 0 && !acknowledgedUnassessed)}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Finalizing...' : 'Finalize & Export PDF'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
