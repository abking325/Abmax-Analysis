import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  StructureConfirmation,
  StructureDirection,
  StructureFocusConfig,
  TimeframeId,
  getTimeframeDisplayLabel,
} from '../types/journal';
import {
  buildStructureFocusCollapsedSummary,
  buildStructureFocusExplanation,
  buildStructureFocusTableRows,
  computeLinkedAreaEvidence,
  evaluateAPlusStructureAlignment,
  formatManualCheckTimestamp,
  getSelectedFocusTimeframes,
  normalizeStructureFocusConfig,
} from '../utils/structureFocus';

interface StructureFocusSectionProps {
  data: AnalysisData;
  defaultOpen?: boolean;
  isAnimationPaused?: boolean;
  reportSessionKey: string;
  onUpdateFocusConfig: (updater: (prev: StructureFocusConfig) => StructureFocusConfig) => void;
  onNavigateToField: (tf: TimeframeId, field: 'swing' | 'internal' | 'fractal') => void;
  showExplanations?: boolean;
}

function renderDirectionCell(
  direction: StructureDirection,
  confirmation: StructureConfirmation
) {
  if (!direction && !confirmation) {
    return (
      <span className="text-[11px] text-app-secondary italic">Not recorded</span>
    );
  }

  const dirColor =
    direction === 'Bullish'
      ? 'text-bullish font-semibold'
      : direction === 'Bearish'
      ? 'text-bearish font-semibold'
      : 'text-app-secondary font-medium';

  return (
    <div className="flex flex-col items-start gap-0.5 leading-tight">
      <span className={`text-xs ${dirColor}`}>
        {direction || 'Unset'}
      </span>
      {confirmation === 'Confirmed' && (
        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-bullish">
          <Check className="w-2.5 h-2.5 shrink-0" />
          <span>Confirmed</span>
        </span>
      )}
      {confirmation === 'Waiting' && (
        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-theme">
          <Clock className="w-2.5 h-2.5 shrink-0" />
          <span>Waiting</span>
        </span>
      )}
    </div>
  );
}

export const StructureFocusSection: React.FC<StructureFocusSectionProps> = ({
  data,
  defaultOpen = false,
  isAnimationPaused = false,
  reportSessionKey,
  onUpdateFocusConfig,
  onNavigateToField,
  showExplanations = false,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(defaultOpen);
  const [isSelectorOpen, setIsSelectorOpen] = useState<boolean>(false);

  // Sync initial default open when Settings toggle changes or a different report/template hydrates
  const prevDefaultOpenRef = useRef<boolean>(defaultOpen);
  const prevHydrationRef = useRef<string>(reportSessionKey);
  useEffect(() => {
    if (prevHydrationRef.current !== reportSessionKey) {
      prevHydrationRef.current = reportSessionKey;
      setIsOpen(defaultOpen);
      prevDefaultOpenRef.current = defaultOpen;
    } else if (prevDefaultOpenRef.current !== defaultOpen) {
      prevDefaultOpenRef.current = defaultOpen;
      setIsOpen(defaultOpen);
    }
  }, [defaultOpen, reportSessionKey]);

  const config = useMemo(
    () => normalizeStructureFocusConfig(data.focusConfig, data.timeframes),
    [data.focusConfig, data.timeframes]
  );

  const focusTimeframes = useMemo(
    () => getSelectedFocusTimeframes(config),
    [config]
  );

  const collapsedTitle = useMemo(
    () => buildStructureFocusCollapsedSummary(data),
    [data]
  );

  const rows = useMemo(
    () => buildStructureFocusTableRows(data.timeframes, focusTimeframes, config),
    [data.timeframes, focusTimeframes, config]
  );

  const explanation = useMemo(
    () => buildStructureFocusExplanation(data.timeframes, config),
    [data.timeframes, config]
  );

  const areaEvidence = useMemo(
    () => computeLinkedAreaEvidence(data, config),
    [data, config]
  );

  const aPlusEval = useMemo(
    () => evaluateAPlusStructureAlignment(data, config),
    [data, config]
  );

  // Subtle transition cue only when live state transitions into A++ Structure Alignment during this active edit session
  const [aPlusTransitionCue, setAPlusTransitionCue] = useState<boolean>(false);
  const prevSessionForCueRef = useRef<string>(reportSessionKey);
  const prevWasAPlusRef = useRef<boolean>(aPlusEval.isAPlus);

  useEffect(() => {
    if (prevSessionForCueRef.current !== reportSessionKey) {
      prevSessionForCueRef.current = reportSessionKey;
      prevWasAPlusRef.current = aPlusEval.isAPlus;
      setAPlusTransitionCue(false);
      return;
    }
    const wasAPlus = prevWasAPlusRef.current;
    const isNowAPlus = aPlusEval.isAPlus;
    if (!wasAPlus && isNowAPlus && !isAnimationPaused) {
      setAPlusTransitionCue(true);
    } else if ((!isNowAPlus || isAnimationPaused) && aPlusTransitionCue) {
      setAPlusTransitionCue(false);
    }
    prevWasAPlusRef.current = isNowAPlus;
  }, [reportSessionKey, aPlusEval.isAPlus, aPlusTransitionCue, isAnimationPaused]);

  useEffect(() => {
    if (!aPlusTransitionCue) return;
    const timer = setTimeout(() => setAPlusTransitionCue(false), 3200);
    return () => clearTimeout(timer);
  }, [aPlusTransitionCue]);

  const handleReferenceHtfChange = (nextHtf: TimeframeId) => {
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      const nextExtras = (base.extraFocusTimeframes || []).filter(
        (tf) => tf !== nextHtf && tf !== base.confirmationLtf && tf !== base.entryTf
      );
      return {
        ...base,
        referenceHtf: nextHtf,
        extraFocusTimeframes: nextExtras,
      };
    });
  };

  const handleConfirmationLtfChange = (nextLtf: TimeframeId | '') => {
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      const nextExtras = (base.extraFocusTimeframes || []).filter(
        (tf) => tf !== base.referenceHtf && tf !== nextLtf && tf !== base.entryTf
      );
      return {
        ...base,
        confirmationLtf: nextLtf,
        extraFocusTimeframes: nextExtras,
      };
    });
  };

  const handleEntryTfChange = (nextEntry: TimeframeId | '') => {
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      const nextExtras = (base.extraFocusTimeframes || []).filter(
        (tf) => tf !== base.referenceHtf && tf !== base.confirmationLtf && tf !== nextEntry
      );
      return {
        ...base,
        entryTf: nextEntry,
        extraFocusTimeframes: nextExtras,
      };
    });
  };

  const handleToggleExtraTf = (tf: TimeframeId) => {
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      if (tf === base.referenceHtf || tf === base.confirmationLtf || tf === base.entryTf) {
        return base;
      }
      const existing = base.extraFocusTimeframes || [];
      const nextExtras = existing.includes(tf)
        ? existing.filter((x) => x !== tf)
        : [...existing, tf];
      return {
        ...base,
        extraFocusTimeframes: nextExtras,
      };
    });
  };

  const handleSelectScenario = (scenarioId: string) => {
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      return {
        ...base,
        linkedScenarioId: scenarioId,
        areaCheckedManually: false,
        areaCheckedAt: undefined,
        areaCheckedLabel: undefined,
        areaEvidenceKey: undefined,
      };
    });
  };

  const handleToggleAreaConfirmed = () => {
    if (!areaEvidence.hasRecordedArea) return;
    const nextChecked = !areaEvidence.areaCheckedEffective;
    onUpdateFocusConfig((prev) => {
      const base = normalizeStructureFocusConfig(prev, data.timeframes);
      if (nextChecked) {
        const now = Date.now();
        return {
          ...base,
          areaCheckedManually: true,
          areaCheckedAt: now,
          areaCheckedLabel: formatManualCheckTimestamp(now),
          areaEvidenceKey: areaEvidence.areaEvidenceKey,
        };
      }
      return {
        ...base,
        areaCheckedManually: false,
        areaCheckedAt: undefined,
        areaCheckedLabel: undefined,
        areaEvidenceKey: undefined,
      };
    });
  };

  const roleLabels = [
    getTimeframeDisplayLabel(config.referenceHtf),
    config.confirmationLtf ? getTimeframeDisplayLabel(config.confirmationLtf) : null,
    config.entryTf ? getTimeframeDisplayLabel(config.entryTf) : null,
  ].filter(Boolean) as string[];
  const extraCount = Math.max(0, focusTimeframes.length - new Set(roleLabels).size);

  return (
    <section
      data-testid="structure-focus-section"
      className="rounded-lg bg-app-secondary border border-app mb-4 shadow-2xs overflow-hidden"
    >
      {/* Collapsed / Toggle Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-2.5">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          aria-expanded={isOpen}
          data-testid="structure-focus-toggle"
          className="flex-1 min-h-[44px] flex items-center justify-between gap-2 text-left cursor-pointer group"
        >
          <div className="min-w-0 flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-theme shrink-0" />
            <div className="min-w-0">
              <div
                data-testid="structure-focus-collapsed-title"
                className="text-xs sm:text-sm font-bold text-app-main truncate"
              >
                {collapsedTitle}
              </div>
              <div className="text-[11px] text-app-secondary truncate">
                {explanation.scopeLabel} · {roleLabels.join(' / ')}
                {extraCount > 0 ? ` +${extraCount}` : ''}
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-medium text-app-secondary group-hover:text-app-main shrink-0">
            <span className="hidden sm:inline">{isOpen ? 'Hide' : 'Review'}</span>
            {isOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>
      </div>

      {/* Expanded Content — Strictly in 4-part order */}
      {isOpen && (
        <div
          data-testid="structure-focus-body"
          className="px-3.5 sm:px-4 pb-4 pt-2 border-t border-app space-y-4"
        >
          {/* Focus Timeframe Role Selector Toolbar (Strictly isolated from Overall Alignment) */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-app-secondary font-medium">
                <span>HTF:</span>
                <select
                  aria-label="Focus Reference Higher Timeframe"
                  data-testid="focus-htf-select"
                  value={config.referenceHtf}
                  onChange={(e) => handleReferenceHtfChange(e.target.value as TimeframeId)}
                  className="px-2 py-1 min-h-[34px] text-xs bg-app-field border border-app rounded text-app-main font-semibold focus:outline-hidden focus:border-emerald-600"
                >
                  {ALL_TIMEFRAME_ORDER.map((tf) => (
                    <option key={tf} value={tf}>
                      {getTimeframeDisplayLabel(tf)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-app-secondary font-medium">
                <span>Setup:</span>
                <select
                  aria-label="Focus Confirmation Setup Timeframe"
                  data-testid="focus-ltf-select"
                  value={config.confirmationLtf}
                  onChange={(e) => handleConfirmationLtfChange(e.target.value as TimeframeId | '')}
                  className="px-2 py-1 min-h-[34px] text-xs bg-app-field border border-app rounded text-app-main font-semibold focus:outline-hidden focus:border-emerald-600"
                >
                  <option value="">None (Single TF)</option>
                  {ALL_TIMEFRAME_ORDER.map((tf) => (
                    <option key={tf} value={tf}>
                      {getTimeframeDisplayLabel(tf)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-app-secondary font-medium">
                <span>Entry:</span>
                <select
                  aria-label="Focus Optional Entry Timeframe"
                  data-testid="focus-entry-select"
                  value={config.entryTf || ''}
                  onChange={(e) => handleEntryTfChange(e.target.value as TimeframeId | '')}
                  className="px-2 py-1 min-h-[34px] text-xs bg-app-field border border-app rounded text-app-main font-semibold focus:outline-hidden focus:border-emerald-600"
                >
                  <option value="">Optional (None)</option>
                  {ALL_TIMEFRAME_ORDER.map((tf) => (
                    <option key={tf} value={tf}>
                      {getTimeframeDisplayLabel(tf)}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={() => setIsSelectorOpen((v) => !v)}
                className="px-2.5 py-1 min-h-[34px] text-[11px] font-medium bg-app-field border border-app rounded text-app-secondary hover:text-app-main cursor-pointer"
              >
                {isSelectorOpen ? 'Done choosing timeframes' : '+ Focus Timeframes'}
              </button>
            </div>

            <span className="text-[11px] text-app-secondary">
              {explanation.scopeLabel} · Independent of Overall Alignment
            </span>
          </div>

          {isSelectorOpen && (
            <div className="p-2.5 rounded border border-app bg-app-main space-y-2">
              {showExplanations && (
                <div className="text-[11px] text-app-secondary">
                  Select additional focus timeframes for your table (does not alter Overall Alignment or editor visibility):
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {ALL_TIMEFRAME_ORDER.map((tf) => {
                  const isPrimary =
                    tf === config.referenceHtf ||
                    (Boolean(config.confirmationLtf) && tf === config.confirmationLtf) ||
                    (Boolean(config.entryTf) && tf === config.entryTf);
                  const isExtra = (config.extraFocusTimeframes || []).includes(tf);
                  const active = isPrimary || isExtra;
                  return (
                    <button
                      key={tf}
                      type="button"
                      disabled={isPrimary}
                      onClick={() => handleToggleExtraTf(tf)}
                      className={`px-2 py-1 text-[11px] font-semibold rounded border transition-colors ${
                        isPrimary
                          ? 'bg-emerald-pale text-bullish border-emerald-500/50 cursor-default'
                          : isExtra
                          ? 'bg-emerald-theme text-white border-emerald-600 cursor-pointer'
                          : 'bg-app-field text-app-secondary border-app hover:text-app-main cursor-pointer'
                      }`}
                    >
                      {getTimeframeDisplayLabel(tf)}
                      {tf === config.referenceHtf
                        ? ' · HTF'
                        : tf === config.confirmationLtf
                        ? ' · Setup'
                        : tf === config.entryTf
                        ? ' · Entry'
                        : active
                        ? ' ✓'
                        : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1. Selected timeframe structure table */}
          <div className="overflow-x-auto max-w-full rounded border border-app bg-app-main">
            <table
              data-testid="structure-focus-table"
              className="w-full text-left border-collapse min-w-[420px]"
            >
              <thead>
                <tr className="border-b border-app text-[11px] font-semibold text-app-secondary bg-app-field">
                  <th className="py-2 px-2 sm:px-2.5">Timeframe</th>
                  <th className="py-2 px-2 sm:px-2.5">Swing</th>
                  <th className="py-2 px-2 sm:px-2.5">Internal</th>
                  <th className="py-2 px-2 sm:px-2.5">Fractal (CHoCH)</th>
                  <th className="py-2 px-2 sm:px-2.5">Confirmation</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.timeframe}
                    data-testid={`structure-focus-row-${row.timeframe}`}
                    className="border-b border-app last:border-b-0 transition-colors"
                  >
                    <td className="py-2 px-2.5 align-top">
                      <button
                        type="button"
                        onClick={() => onNavigateToField(row.timeframe, 'swing')}
                        className="text-left cursor-pointer group min-h-[36px] flex flex-col justify-center"
                      >
                        <span className="text-xs font-bold text-app-main group-hover:text-emerald-theme">
                          {row.label}
                        </span>
                        {(row.isReferenceHtf || row.isConfirmationLtf || row.isEntryTf) && (
                          <span className="text-[10px] text-app-secondary">
                            {[
                              row.isReferenceHtf ? 'HTF' : null,
                              row.isConfirmationLtf ? 'Setup' : null,
                              row.isEntryTf ? 'Entry' : null,
                            ]
                              .filter(Boolean)
                              .join(' & ')}
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <button
                        type="button"
                        onClick={() => onNavigateToField(row.timeframe, 'swing')}
                        data-testid={`focus-cell-${row.timeframe}-swing`}
                        className="w-full text-left min-h-[36px] cursor-pointer hover:underline"
                      >
                        {renderDirectionCell(row.swing.direction, row.swing.confirmation)}
                      </button>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <button
                        type="button"
                        onClick={() => onNavigateToField(row.timeframe, 'internal')}
                        data-testid={`focus-cell-${row.timeframe}-internal`}
                        className="w-full text-left min-h-[36px] cursor-pointer hover:underline"
                      >
                        {renderDirectionCell(row.internal.direction, row.internal.confirmation)}
                      </button>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <button
                        type="button"
                        onClick={() => onNavigateToField(row.timeframe, 'fractal')}
                        data-testid={`focus-cell-${row.timeframe}-fractal`}
                        className="w-full text-left min-h-[36px] cursor-pointer hover:underline space-y-0.5"
                      >
                        {renderDirectionCell(row.fractal.direction, row.fractal.confirmation)}
                        {row.fractal.swingRelation && (
                          <div className="text-[10px] text-app-secondary">
                            {row.fractal.swingRelation === 'pullback' ? 'Pullback' : 'Main Trend'}
                          </div>
                        )}
                        {row.fractal.contradictionNotice && (
                          <div className="text-[10px] font-semibold text-amber-theme">
                            Review interpretation
                          </div>
                        )}
                      </button>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <span
                        className={`text-xs font-semibold ${
                          row.confirmationSummary.tone === 'confirmed'
                            ? 'text-bullish'
                            : row.confirmationSummary.tone === 'waiting'
                            ? 'text-amber-theme'
                            : row.confirmationSummary.tone === 'partial'
                            ? 'text-app-main'
                            : 'text-app-secondary'
                        }`}
                      >
                        {row.confirmationSummary.label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 2. Short explanation: Within-timeframe hierarchy FIRST, then Optional HTF / Setup / Entry context */}
          <div
            data-testid="structure-focus-explanation"
            className="p-3 rounded border border-app bg-app-main space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-app-main">
                Structure &amp; Pullback Context · {explanation.contextTag}
              </span>
              <span className="text-[11px] text-app-secondary">
                {explanation.scopeLabel}
              </span>
            </div>
            <div className="text-[10px] text-app-secondary">
              Evaluated: {explanation.evaluatedSummary}
            </div>
            <p
              data-testid="structure-focus-within-tf"
              className="text-xs text-app-main leading-relaxed"
            >
              {explanation.withinTfSummary}
            </p>
            <p
              data-testid="structure-focus-cross-tf"
              className="text-[11px] text-app-secondary leading-relaxed"
            >
              {explanation.crossTfSummary}
            </p>
          </div>

          {/* 3. Planned area and next confirmation condition */}
          <div
            data-testid="structure-focus-planned-area"
            className="p-3 rounded border border-app bg-app-main space-y-2.5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-app-main">
                <MapPin className="w-3.5 h-3.5 text-emerald-theme shrink-0" />
                <span>Planned Area &amp; Next Confirmation</span>
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-app-secondary">
                <span className="shrink-0">Linked Scenario:</span>
                <select
                  aria-label="Link Planned Scenario to Structure Focus"
                  data-testid="focus-linked-scenario-select"
                  value={config.linkedScenarioId || ''}
                  onChange={(e) => handleSelectScenario(e.target.value)}
                  className="px-2 py-1 min-h-[34px] max-w-[220px] text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                >
                  <option value="">Recorded zones / none selected</option>
                  {(data.scenarios || []).map((sc, idx) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.label || `Scenario ${idx + 1}`}
                      {sc.direction ? ` (${sc.direction})` : ''}
                      {sc.validity === 'Invalid' ? ' [Invalid]' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="text-xs text-app-main space-y-1">
              <div className="font-semibold">{areaEvidence.areaSummary}</div>
              <p className="text-[11px] text-app-secondary leading-relaxed">
                {areaEvidence.areaDetail}
              </p>
              {areaEvidence.hasRecordedArea && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-[11px]">
                  <div className="text-app-secondary">
                    <strong className="text-app-main font-semibold">Zone boundaries:</strong>{' '}
                    <span data-testid="focus-zone-boundaries">{areaEvidence.zoneBoundaries}</span>
                  </div>
                  <div className="text-app-secondary">
                    <strong className="text-app-main font-semibold">Invalidation:</strong>{' '}
                    <span data-testid="focus-invalidation-condition">
                      {areaEvidence.invalidationCondition}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-app">
              <div className="text-[11px]">
                <span
                  data-testid="focus-location-status"
                  className={`font-semibold ${
                    areaEvidence.areaCheckedEffective
                      ? 'text-bullish'
                      : areaEvidence.areaCheckStale
                      ? 'text-amber-theme'
                      : 'text-app-secondary'
                  }`}
                >
                  {areaEvidence.locationStatusLabel}
                </span>
                {areaEvidence.areaCheckedEffective &&
                  (areaEvidence.areaCheckedAt || areaEvidence.areaCheckedLabel) && (
                    <span className="text-app-secondary">
                      {' '}
                      ·{' '}
                      {areaEvidence.areaCheckedAt
                        ? formatManualCheckTimestamp(areaEvidence.areaCheckedAt)
                        : areaEvidence.areaCheckedLabel}{' '}
                      (point-in-time user check, not live price)
                    </span>
                  )}
              </div>

              {areaEvidence.hasRecordedArea && (
                <button
                  type="button"
                  data-testid="focus-confirm-area-btn"
                  onClick={handleToggleAreaConfirmed}
                  aria-pressed={areaEvidence.areaCheckedEffective}
                  className={`px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    areaEvidence.areaCheckedEffective
                      ? 'bg-emerald-pale text-bullish border-emerald-500/60'
                      : 'bg-app-field text-app-main border-app hover:border-emerald-500'
                  }`}
                >
                  {areaEvidence.areaCheckedEffective
                    ? 'Price Confirmed at Area ✓'
                    : 'Confirm Price at Planned Area'}
                </button>
              )}
            </div>

            <div className="text-[11px] text-app-secondary">
              <strong className="text-app-main font-semibold">Next confirmation:</strong>{' '}
              {areaEvidence.nextConfirmationCondition}
            </div>
          </div>

          {/* 4. Optional A++ Structure Alignment checklist */}
          <div
            data-testid="structure-focus-aplus-checklist"
            className={`p-3 rounded border bg-app-main space-y-2 ${
              !isAnimationPaused ? 'transition-colors duration-200 motion-reduce:transition-none' : ''
            } ${
              aPlusEval.state === 'Setup invalidated'
                ? 'border-rose-500/50'
                : aPlusEval.isAPlus
                ? aPlusTransitionCue
                  ? 'border-emerald-500 ring-1 ring-emerald-500/35'
                  : 'border-emerald-500/60'
                : 'border-app'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-app">
              <div>
                <span className="text-xs font-bold text-app-main block">
                  A++ Structure Alignment Checklist
                </span>
                <span
                  data-testid="focus-aplus-scope"
                  className="text-[11px] text-app-secondary block"
                >
                  {aPlusEval.evaluatedScopeLabel}
                </span>
              </div>
              <span
                data-testid="focus-aplus-state"
                className={`text-xs font-bold ${
                  aPlusEval.state === 'A++ Structure Alignment — Bullish'
                    ? 'text-bullish'
                    : aPlusEval.state === 'A++ Structure Alignment — Bearish'
                    ? 'text-bearish'
                    : aPlusEval.state === 'Setup invalidated'
                    ? 'text-bearish'
                    : aPlusEval.state === 'At planned area — confirmation pending'
                    ? 'text-amber-theme'
                    : aPlusEval.state === 'Not assessed'
                    ? 'text-app-secondary'
                    : 'text-app-main'
                }`}
              >
                {aPlusEval.state}
              </span>
            </div>

            <ul className="space-y-1.5">
              {aPlusEval.gates.map((gate) => (
                <li key={gate.id} className="flex items-start gap-2 text-xs">
                  {aPlusEval.state === 'Setup invalidated' && gate.id === 'validity' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-bearish shrink-0 mt-0.5" />
                  ) : gate.passed ? (
                    <Check className="w-3.5 h-3.5 text-bullish shrink-0 mt-0.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 text-amber-theme shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-app-main">{gate.label}</div>
                    <div className="text-[11px] text-app-secondary">{gate.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
};
