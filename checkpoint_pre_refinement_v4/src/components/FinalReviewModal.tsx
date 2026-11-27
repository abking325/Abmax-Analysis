import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  DailyDayMeta,
  FinalReviewSnapshot,
  REVIEW_ASSESSMENT_PRESETS,
  ReviewAmendment,
  ReviewAssessmentPreset,
  SavedReport,
} from '../types/journal';
import {
  buildReviewedItemsSnapshotFromReports,
  computeSelectedDaySummary,
  computeWeeklySummaryMetrics,
} from '../utils/analysisUtils';
import {
  getReviewAmendments,
  saveFinalReviewSnapshot,
  saveReviewAmendment,
} from '../services/db';
import { PdfExportStyle, exportFinalReviewPdf } from '../services/pdfExport';
import { registerBackHandler } from '../utils/backNavigation';

interface FinalReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  periodType: 'daily' | 'weekly';
  periodKey: string;
  periodLabel: string;
  reports: SavedReport[];
  dayMeta?: DailyDayMeta | null;
  allDayMetas?: DailyDayMeta[];
  existingReview?: FinalReviewSnapshot | null;
  ownerScope: string;
  timezone: string;
  onSaved: () => Promise<void> | void;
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
}) => {
  const [step, setStep] = useState<'edit' | 'preview'>('edit');
  const [assessmentPreset, setAssessmentPreset] = useState<ReviewAssessmentPreset>(
    'Analysis followed plan; execution followed plan'
  );
  const [customAssessment, setCustomAssessment] = useState('');
  const [analysisQuality, setAnalysisQuality] = useState('');
  const [executionQuality, setExecutionQuality] = useState('');
  const [reasonForNoTrade, setReasonForNoTrade] = useState('');
  const [lessons, setLessons] = useState('');
  const [overallNote, setOverallNote] = useState('');
  const [includesPrivateNotes, setIncludesPrivateNotes] = useState(false);
  const [pdfTheme, setPdfTheme] = useState<PdfExportStyle>('minimal');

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

  const liveMetrics = useMemo(() => {
    if (periodType === 'weekly') {
      return computeWeeklySummaryMetrics({
        weekKey: periodKey,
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

  const liveReviewedItems = useMemo(
    () => buildReviewedItemsSnapshotFromReports(reports, liveMetrics.includedReportIds),
    [reports, liveMetrics.includedReportIds]
  );

  useEffect(() => {
    if (!isOpen) return;
    setStep('edit');
    setSaveError(null);
    setExportError(null);
    setExportSuccessFilename(null);
    setShowAmendmentForm(false);
    setAmendReason('');
    setAmendNotes('');
    setAmendQuality('');
    setAmendError(null);

    if (existingReview) {
      setFinalizedRecord(existingReview);
      getReviewAmendments(existingReview.id, ownerScope)
        .then((list) => setAmendments(list.sort((a, b) => a.createdAt - b.createdAt)))
        .catch(() => setAmendments([]));
    } else {
      setFinalizedRecord(null);
      setAmendments([]);
      setAssessmentPreset(
        liveMetrics.tradesTakenCount === 0
          ? 'No trade today'
          : 'Analysis followed plan; execution followed plan'
      );
      setCustomAssessment('');
      setAnalysisQuality('');
      setExecutionQuality('');
      setReasonForNoTrade('');
      setLessons('');
      setOverallNote(dayMeta?.overallNote || '');
      setIncludesPrivateNotes(false);
    }
  }, [isOpen, existingReview, ownerScope, periodKey, periodType]);

  useEffect(() => {
    if (!isOpen) return;
    const unreg = registerBackHandler(() => onClose());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unreg();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const computedHeadline =
    assessmentPreset === 'Custom assessment'
      ? customAssessment.trim() || 'Custom assessment'
      : assessmentPreset;

  const activeSnapshot = finalizedRecord;
  const displayMetrics = activeSnapshot ? activeSnapshot.frozenMetrics : liveMetrics;
  const displayItems = activeSnapshot
    ? activeSnapshot.reviewedItemsSnapshot
    : liveReviewedItems;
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

    setIsSaving(true);
    setSaveError(null);
    setExportError(null);
    setExportSuccessFilename(null);

    const now = Date.now();
    const snapshot: FinalReviewSnapshot = {
      id: `frev_${ownerScope}_${periodType}_${periodKey}`,
      ownerScope,
      periodType,
      periodKey,
      periodLabel,
      timezone,
      finalizedAt: now,
      assessmentPreset,
      customAssessment: customAssessment.trim(),
      assessmentHeadline: computedHeadline,
      analysisQuality: analysisQuality.trim(),
      executionQuality: executionQuality.trim(),
      reasonForNoTrade: reasonForNoTrade.trim(),
      lessons: lessons.trim(),
      overallNote: overallNote.trim(),
      frozenMetrics: liveMetrics,
      includedReportIds: liveMetrics.includedReportIds,
      includedTradeIds: liveMetrics.includedTradeIds,
      reviewedItemsSnapshot: liveReviewedItems,
      includesPrivateNotes,
      immutable: true,
    };

    try {
      const saved = await saveFinalReviewSnapshot(snapshot, ownerScope);
      setFinalizedRecord(saved);
      await onSaved();

      setIsExporting(true);
      const pdfRes = await exportFinalReviewPdf(saved, [], { theme: pdfTheme });
      if (pdfRes.success) {
        setExportSuccessFilename(pdfRes.filename || 'Final Review PDF exported');
      } else {
        setExportError(pdfRes.error || 'PDF export failed. Your Final Review snapshot is safely saved.');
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

  const pnlEntries = Object.values(displayMetrics.realizedPnlByCurrency || {});

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Final ${periodType} Review for ${periodKey}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-app-main border border-app rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-app bg-app-secondary shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            {activeSnapshot ? (
              <Lock className="w-4 h-4 text-emerald-theme" />
            ) : (
              <FileText className="w-4 h-4 text-emerald-theme" />
            )}
            <h2 className="text-sm font-bold text-app-main">
              {activeSnapshot
                ? `Finalized ${periodType === 'daily' ? 'Daily' : 'Weekly'} Review · ${periodKey}`
                : `${periodType === 'daily' ? 'Daily' : 'Weekly'} Final Review · ${periodKey}`}
            </h2>
            {activeSnapshot && (
              <span className="px-2 py-0.5 rounded bg-emerald-pale text-emerald-theme border border-emerald-500/40 text-[10px] font-bold uppercase">
                Immutable Snapshot
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Final Review Modal"
            className="p-1 text-app-secondary hover:text-app-main rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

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
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50"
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
              <span className="font-bold text-app-main">{periodLabel} ({timezone})</span>
              {activeSnapshot && (
                <span className="text-[11px] text-app-secondary">
                  Finalized {new Date(activeSnapshot.finalizedAt).toLocaleString()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Reports</div>
                <div className="font-bold font-mono text-sm text-app-main">
                  {displayMetrics.analysisReportsCount}
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Scenarios (Created / Exec)</div>
                <div className="font-bold font-mono text-sm text-app-main">
                  {displayMetrics.scenariosCreatedCount} / {displayMetrics.executedScenariosCount}
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Trades (W / L / BE / Open)</div>
                <div className="font-bold font-mono text-sm text-app-main">
                  {displayMetrics.tradesTakenCount} ({displayMetrics.outcomes.win}/
                  {displayMetrics.outcomes.loss}/{displayMetrics.outcomes.breakeven}/
                  {displayMetrics.outcomes.open})
                </div>
              </div>
              <div className="p-2 rounded bg-app-main border border-app">
                <div className="text-app-secondary">Realized P&amp;L</div>
                <div className="font-bold font-mono text-xs text-app-main">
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
            /* Read-only Locked Final Review View + Append-Only Amendments */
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
                {activeSnapshot.lessons && (
                  <div>
                    <div className="font-bold text-app-secondary">Key Lessons</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.lessons}</p>
                  </div>
                )}
                {activeSnapshot.overallNote && (
                  <div>
                    <div className="font-bold text-app-secondary">Overall Note</div>
                    <p className="text-app-main whitespace-pre-wrap">{activeSnapshot.overallNote}</p>
                  </div>
                )}
              </div>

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
          ) : step === 'edit' ? (
            /* Step 1: Edit Final Review Draft */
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
                    Analysis Quality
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
                    Execution Quality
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

              {assessmentPreset === 'No trade today' && (
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Reason for No Trade
                  </label>
                  <input
                    type="text"
                    value={reasonForNoTrade}
                    onChange={(e) => setReasonForNoTrade(e.target.value)}
                    placeholder="e.g. Price never reached Valid HTF POI / High-impact news window"
                    className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-app-secondary mb-1">
                    Key Lessons Learned
                  </label>
                  <textarea
                    rows={2}
                    value={lessons}
                    onChange={(e) => setLessons(e.target.value)}
                    placeholder="What to repeat or refine next session..."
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
            /* Step 2: Immutable Preview Confirmation */
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300/80 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Preview Immutable Final Review Snapshot</div>
                  <p className="text-[11px] mt-0.5">
                    Finalizing freezes these metrics, report list ({displayItems.length} reports), and assessment headline permanently. Future corrections can only be added as timestamped append-only amendments.
                  </p>
                </div>
              </div>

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
                {lessons.trim() && (
                  <div>
                    <span className="text-app-secondary font-semibold">Lessons: </span>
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
        <div className="flex items-center justify-end gap-2 px-4 sm:px-5 py-3 border-t border-app bg-app-secondary shrink-0">
          {activeSnapshot ? (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold bg-app-main border border-app text-app-main rounded cursor-pointer"
            >
              Done
            </button>
          ) : step === 'edit' ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep('preview')}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white rounded-lg cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview Final Review</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('edit')}
                disabled={isSaving}
                className="px-3.5 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
              >
                Back to Edit
              </button>
              <button
                type="button"
                onClick={handleFinalizeAndExport}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white rounded-lg cursor-pointer disabled:opacity-50"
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
