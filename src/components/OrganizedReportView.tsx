import React, { useState } from 'react';
import {
  ALL_TIMEFRAME_ORDER,
  EXTENDED_TIMEFRAME_ORDER,
  getAlignmentTimeframes,
  getTimeframeDisplayLabel,
  getTimeframeLongLabel,
  JournalLaunchContext,
  ReportPresentationConfig,
  SavedReport,
  ScenarioDisplayView,
  ScenarioSortMode,
  TimeframeId,
  TIMEFRAME_ORDER,
  getPersonalBiasLabel,
  isHigherPersonalBiasTimeframe,
  normalizeScenarioMeta,
  normalizeStructureDirectionAndConfirmation,
} from '../types/journal';
import {
  calculateOverallAlignment,
  findMatchingValues,
  formatReadableAnalysisDate,
  formatTradeCombinedStatus,
  isDeepAnalysisAligned,
  isTimeframeDataPopulated,
  getTimeframeStructureAlignment,
  getTimeframePairAlignments,
  sortScenariosByPreference,
} from '../utils/analysisUtils';
import {
  Image as ImageIcon,
  Check,
  CheckCircle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Edit,
  Trash2,
  BookOpen,
} from 'lucide-react';
import { RecordedTrade } from '../types/journal';

interface OrganizedReportViewProps {
  report: SavedReport;
  imagesMap?: Record<string, string>;
  onOpenViewer?: (url: string, title: string) => void;
  onEditTrade?: (trade: RecordedTrade) => void;
  onRemoveTrade?: (tradeId: string) => void;
  onLaunchJournalFromTrade?: (ctx: Omit<JournalLaunchContext, 'requestId'>) => void;
  linkedJournalCountByTradeId?: Record<string, number>;
  presentationConfig?: ReportPresentationConfig;
  scenarioView?: ScenarioDisplayView;
  scenarioSortMode?: ScenarioSortMode;
}

const TIMEFRAME_DISPLAY_NAMES: Record<string, string> = {
  '1Y': '1-YEAR',
  '6MO': '6-MONTH',
  '3MO': '3-MONTH',
  Monthly: 'MONTHLY',
  '2W': '2-WEEK',
  Weekly: 'WEEKLY',
  '3D': '3-DAY',
  Daily: 'DAILY',
  '12H': '12-HOUR',
  '8H': '8-HOUR',
  '6H': '6-HOUR',
  '4H': '4-HOUR',
  '3H': '3-HOUR',
  '2H': '2-HOUR',
  '1H': '1-HOUR',
  '45MIN': '45-MIN',
  '30MIN': '30-MIN',
  '15M': '15-MINUTE',
  '10MIN': '10-MIN',
  '5M': '5-MINUTE',
  '3MIN': '3-MIN',
  '2MIN': '2-MIN',
  '1M': '1-MINUTE',
};

export const OrganizedReportView: React.FC<OrganizedReportViewProps> = ({
  report,
  imagesMap = {},
  onOpenViewer,
  onEditTrade,
  onRemoveTrade,
  onLaunchJournalFromTrade,
  linkedJournalCountByTradeId = {},
  presentationConfig,
  scenarioView = 'classic',
  scenarioSortMode = 'number',
}) => {
  const [expandedCharts, setExpandedCharts] = useState<Record<string, boolean>>({});
  const [deleteTradeConfirmId, setDeleteTradeConfirmId] = useState<string | null>(null);

  const desktopLayout = presentationConfig?.desktopLayout || '3-col';
  const textSize = presentationConfig?.textSize || 'standard';
  const spacing = presentationConfig?.spacing || 'comfortable';
  const separators = presentationConfig?.separators || 'subtle';
  const chartDisplay = presentationConfig?.chartDisplay || 'collapsed';
  const showEmptySections = presentationConfig?.showEmptySections !== false;
  const secVis = presentationConfig?.sectionVisibility;

  const toggleChart = (tf: TimeframeId) => {
    setExpandedCharts((prev) => {
      const currentState = chartDisplay === 'expanded' ? prev[tf] !== false : Boolean(prev[tf]);
      return { ...prev, [tf]: !currentState };
    });
  };

  const isChartOpen = (tf: TimeframeId) => {
    return chartDisplay === 'expanded'
      ? expandedCharts[tf] !== false
      : Boolean(expandedCharts[tf]);
  };

  const alignmentTimeframes = getAlignmentTimeframes(report.visibilityConfig);
  const overallAlign = calculateOverallAlignment(report.timeframes, alignmentTimeframes);
  const deepAlignedCount = alignmentTimeframes.filter(
    (tf) => report.timeframes[tf] && isDeepAnalysisAligned(report.timeframes[tf]!)
  ).length;
  const isAllDeepAligned = alignmentTimeframes.length > 0 && deepAlignedCount === alignmentTimeframes.length;
  const matchingValues = findMatchingValues(report.timeframes);

  const visibleTfs = ALL_TIMEFRAME_ORDER.filter((tf) => {
    if (secVis?.timeframes && secVis.timeframes[tf] === false) return false;
    if ((TIMEFRAME_ORDER as TimeframeId[]).includes(tf)) return true;
    if (alignmentTimeframes.includes(tf)) return true;
    return isTimeframeDataPopulated(report.timeframes?.[tf]);
  });

  // Groupings for the balanced columns on desktop (mobile is always 1 column)
  const hasExtendedVisible = visibleTfs.some((tf) => EXTENDED_TIMEFRAME_ORDER.includes(tf as any));
  let leftTfs: TimeframeId[] = ['Monthly', 'Weekly', 'Daily'];
  let midTfs: TimeframeId[] = ['4H', '1H', '15M'];
  let rightTfs: TimeframeId[] = ['5M', '1M'];
  let gridColsClass = 'grid-cols-1 md:grid-cols-3 max-w-5xl';

  if (desktopLayout === '1-col') {
    leftTfs = visibleTfs;
    midTfs = [];
    rightTfs = [];
    gridColsClass = 'grid-cols-1 max-w-3xl';
  } else if (desktopLayout === '2-col') {
    if (!hasExtendedVisible) {
      leftTfs = ['Monthly', 'Weekly', 'Daily', '4H'];
      midTfs = ['1H', '15M', '5M', '1M'];
    } else {
      const half = Math.ceil(visibleTfs.length / 2);
      leftTfs = visibleTfs.slice(0, half);
      midTfs = visibleTfs.slice(half);
    }
    rightTfs = [];
    gridColsClass = 'grid-cols-1 md:grid-cols-2 max-w-4xl';
  } else if (hasExtendedVisible) {
    const firstBreak = Math.max(1, Math.ceil(visibleTfs.length * 0.38));
    const secondBreak = Math.max(firstBreak + 1, Math.ceil(visibleTfs.length * 0.72));
    leftTfs = visibleTfs.slice(0, firstBreak);
    midTfs = visibleTfs.slice(firstBreak, secondBreak);
    rightTfs = visibleTfs.slice(secondBreak);
  }

  const separatorClass = separators === 'bold' ? 'border-b-2 border-gray-400' : 'border-b border-gray-200';
  const sectionSpacingClass = spacing === 'compact' ? 'py-2.5 pb-2.5 space-y-2' : 'py-4 space-y-3';
  const baseTextClass = textSize === 'small' ? 'text-[10px]' : textSize === 'large' ? 'text-xs' : 'text-[11px]';
  const headingTextClass = textSize === 'small' ? 'text-[11px]' : textSize === 'large' ? 'text-sm' : 'text-xs';

  const getBiasBadgeClass = (bias: string) => {
    if (bias === 'Bullish') {
      return 'bg-emerald-50 text-emerald-800 border-emerald-300';
    }
    if (bias === 'Bearish') {
      return 'bg-rose-50 text-rose-800 border-rose-300';
    }
    if (bias === 'Neutral') {
      return 'bg-slate-100 text-slate-700 border-slate-300';
    }
    if (bias === 'Not sure') {
      return 'bg-amber-50 text-amber-800 border-amber-300';
    }
    return 'bg-gray-100 text-gray-600 border-gray-200';
  };

  const renderRetailStrategyBlock = () => {
    if (secVis?.notesAndLevels?.retailStrategy === false) return null;
    if (!report.retailStrategies || report.retailStrategies.length === 0) return null;
    return (
      <section className={`pt-2 space-y-2 ${separatorClass} pb-3`}>
        <h2 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
          RETAIL STRATEGY ({report.retailStrategies.length})
        </h2>
        <div className="space-y-2">
          {report.retailStrategies.map((entry) => {
            const imgUrl = entry.chartImageId ? imagesMap[entry.chartImageId] : undefined;
            return (
              <div
                key={entry.id}
                className="p-2 rounded border border-gray-200 bg-gray-50/80 space-y-1 text-[10px]"
              >
                <div className="flex items-center justify-between gap-1 flex-wrap">
                  <span className="font-bold text-gray-900">
                    {entry.type === 'chart_pattern' ? 'Pattern' : 'Indicator'}: {entry.title || 'Untitled'} ({getTimeframeDisplayLabel(entry.timeframe)})
                  </span>
                  {entry.interpretation && (
                    <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${getBiasBadgeClass(entry.interpretation)}`}>
                      {entry.interpretation}
                    </span>
                  )}
                </div>
                {entry.type === 'chart_pattern' ? (
                  <div className="text-gray-700 space-y-0.5">
                    {entry.necklineOrTrigger && <div>Trigger: {entry.necklineOrTrigger}</div>}
                    {entry.keyZoneOrBoundary && <div>Zone: {entry.keyZoneOrBoundary}</div>}
                    {entry.breakoutStatus && <div>Status: {entry.breakoutStatus}</div>}
                    {entry.volumeOrConfirmation && <div>Confirmation: {entry.volumeOrConfirmation}</div>}
                    {entry.targetOrInvalidationNotes && <div>Target/Inv: {entry.targetOrInvalidationNotes}</div>}
                  </div>
                ) : (
                  <div className="text-gray-700 space-y-0.5">
                    {entry.configuration && <div>Config: {entry.configuration}</div>}
                    {entry.recordedValue && <div>Value: {entry.recordedValue}</div>}
                    {entry.signalOrCondition && <div>Signal: {entry.signalOrCondition}</div>}
                    {entry.observationTimestamp && <div>Observed: {entry.observationTimestamp}</div>}
                  </div>
                )}
                {entry.notes && <div className="text-gray-800 whitespace-pre-wrap">{entry.notes}</div>}
                {imgUrl && (
                  <button
                    type="button"
                    onClick={() => onOpenViewer?.(imgUrl, `${entry.title || 'Retail Strategy'} (${getTimeframeDisplayLabel(entry.timeframe)})`)}
                    className="inline-flex items-center gap-1 text-[9px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                  >
                    <ImageIcon className="w-3 h-3" /> View chart image
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const renderTimeframeSection = (tfId: TimeframeId) => {
    const secVis = presentationConfig?.sectionVisibility;
    if (secVis?.timeframes && secVis.timeframes[tfId] === false) {
      return null;
    }

    const tf = report.timeframes[tfId];
    const label = TIMEFRAME_DISPLAY_NAMES[tfId] || getTimeframeLongLabel(tfId).toUpperCase();

    if (!tf) {
      if (!showEmptySections) return null;
      return (
        <section key={tfId} className={`${sectionSpacingClass} ${separatorClass}`}>
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <h3 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
              {label} <span className="text-gray-400 font-normal">| —</span>
            </h3>
          </div>
          <p className={`${baseTextClass} text-gray-400 italic`}>No detail recorded</p>
        </section>
      );
    }

    const imgId = tf.chartImageId;
    const chartUrl = imgId ? imagesMap[imgId] : null;

    const tfSdLevels = (report.supplyDemandLevels || []).filter(
      (sd) => sd.timeframe === tfId
    );

    const tfVis = secVis?.perTimeframeFields?.[tfId] || secVis?.timeframeFields;

    const hasInterpretation = Boolean(tf.biasSpecific && tf.biasSpecific.trim()) && tfVis?.overallInterpretation !== false;
    const hasPersonalBias =
      isHigherPersonalBiasTimeframe(tfId) &&
      Boolean(tf.personalBiasNotes && tf.personalBiasNotes.trim()) &&
      tfVis?.personalBiasNotes !== false;
    const swingNorm = normalizeStructureDirectionAndConfirmation(
      tf.swing.direction,
      tf.swing.confirmation
    );
    const internalNorm = normalizeStructureDirectionAndConfirmation(
      tf.internal.direction,
      tf.internal.confirmation
    );
    const fractalNorm = normalizeStructureDirectionAndConfirmation(
      tf.fractal.direction,
      tf.fractal.confirmation
    );

    const hasPriceLoc = Boolean(tf.priceLocation?.location || tf.priceLocation?.levelRange) && tfVis?.priceLocation !== false;
    const hasSwing = Boolean(
      swingNorm.direction ||
      swingNorm.confirmation ||
      tf.swing.high?.trim() ||
      tf.swing.low?.trim() ||
      tf.swing.bosAt?.trim()
    ) && tfVis?.swingStructure !== false;
    const hasInternal = Boolean(
      internalNorm.direction ||
      internalNorm.confirmation ||
      tf.internal.high?.trim() ||
      tf.internal.low?.trim() ||
      tf.internal.ibosAt?.trim()
    ) && tfVis?.internalStructure !== false;
    const hasFractal = Boolean(
      fractalNorm.direction ||
      fractalNorm.confirmation ||
      tf.fractal.fractalBosAt?.trim() ||
      tf.fractal.swingRelation ||
      tf.fractal.interpretation?.trim()
    ) && tfVis?.fractalStructure !== false;
    const showSupply = Boolean(tf.supplyLevels && tf.supplyLevels.length > 0) && tfVis?.supplyLevels !== false;
    const showDemand = Boolean(tf.demandLevels && tf.demandLevels.length > 0) && tfVis?.demandLevels !== false;
    const showSupport = Boolean(tf.supportLevels && tf.supportLevels.length > 0) && tfVis?.supportLevels !== false;
    const showResistance = Boolean(tf.resistanceLevels && tf.resistanceLevels.length > 0) && tfVis?.resistanceLevels !== false;
    const showLiquidity = Boolean(tf.liquidityLevels && tf.liquidityLevels.length > 0) && tfVis?.liquidityLevels !== false;
    const hasStructuredLevels = showSupply || showDemand || showSupport || showResistance || showLiquidity;
    const hasSd = tfSdLevels.length > 0 && secVis?.notesAndLevels?.generalSupplyDemand !== false;
    const hasNote = Boolean(tf.note && tf.note.trim()) && tfVis?.timeframeNotes !== false;
    const hasChart = Boolean(chartUrl) && ((tfVis as any)?.timeframeImages !== false && (tfVis as any)?.chartAttachments !== false);
    const hasPrevPeriod =
      (tfId === 'Monthly' && ((tfVis?.pmh !== false && Boolean(tf.pmh)) || (tfVis?.pml !== false && Boolean(tf.pml)))) ||
      (tfId === 'Weekly' && ((tfVis?.pwh !== false && Boolean(tf.pwh)) || (tfVis?.pwl !== false && Boolean(tf.pwl)))) ||
      (tfId === 'Daily' && ((tfVis?.pdh !== false && Boolean(tf.pdh)) || (tfVis?.pdl !== false && Boolean(tf.pdl))));

    const hasAnyDetail =
      Boolean(tf.overallBias) ||
      hasInterpretation ||
      hasPersonalBias ||
      hasPriceLoc ||
      hasPrevPeriod ||
      hasSwing ||
      hasInternal ||
      hasFractal ||
      hasStructuredLevels ||
      hasSd ||
      hasNote ||
      hasChart;

    if (!showEmptySections && !hasAnyDetail) {
      return null;
    }

    const structStatus = getTimeframeStructureAlignment(tf);
    const pairAlignments = getTimeframePairAlignments(tfId, report.timeframes, secVis?.timeframes);

    return (
      <section
        key={tfId}
        className={`${sectionSpacingClass} ${separatorClass} last:border-b-0`}
      >
        {/* Section Header: [TIMEFRAME] | [recorded overall bias] */}
        <div className="flex items-baseline justify-between gap-2">
          <h3 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
            {label}{' '}
            <span className="font-normal text-gray-700">
              | {tf.overallBias || '—'}
            </span>
          </h3>
          {tf.overallBias && (
            <span
              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border uppercase tracking-wider ${getBiasBadgeClass(
                tf.overallBias
              )}`}
            >
              {tf.overallBias}
            </span>
          )}
        </div>

        {/* Deep Structure Alignment & Timeframe Pairs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
              structStatus.status === 'aligned'
                ? structStatus.direction === 'Bullish'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-rose-50 text-rose-800 border-rose-300'
                : structStatus.status === 'mixed'
                ? 'bg-slate-100 text-slate-700 border-slate-300'
                : 'bg-amber-50 text-amber-800 border-amber-300'
            }`}
          >
            {structStatus.label}
          </span>

          {pairAlignments.map((pair) => (
            <span
              key={`${pair.localTf}-${pair.partnerTf}`}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                pair.status === 'aligned'
                  ? pair.direction === 'Bullish'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-rose-50 text-rose-800 border-rose-300'
                  : pair.status === 'differing'
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-gray-50 text-gray-600 border-gray-200'
              }`}
            >
              {pair.label}
            </span>
          ))}
        </div>

        {!hasAnyDetail ? (
          <p className="text-[11px] text-gray-400 italic">No detail recorded</p>
        ) : (
          <div className="space-y-2 text-[11px] leading-relaxed text-gray-700">
            {/* Overall Interpretation */}
            {hasInterpretation && (
              <div className="bg-gray-50/70 p-2 rounded border border-gray-200/70">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-500 block mb-0.5">
                  Overall Interpretation
                </span>
                <p className="text-gray-900 whitespace-pre-wrap">{tf.biasSpecific}</p>
              </div>
            )}

            {/* Personal Higher-Timeframe Bias (Monthly, Weekly, Daily ONLY) */}
            {hasPersonalBias && (
              <div className="bg-gray-50/70 p-2 rounded border border-gray-200/70">
                <span className="text-[9px] font-bold uppercase tracking-wider text-gray-600 block mb-0.5">
                  {getPersonalBiasLabel(tfId)}
                </span>
                <p className="text-gray-900 font-bold whitespace-pre-wrap">{tf.personalBiasNotes}</p>
              </div>
            )}

            {/* Price Location (Equilibrium / Discount / Premium) */}
            {hasPriceLoc && (
              <div className="bg-gray-50/70 p-2 rounded border border-gray-200/70">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-500 block mb-0.5">
                  Price Location
                </span>
                <p className="text-gray-900 font-mono text-[10px]">
                  {tf.priceLocation?.location || '—'}
                  {tf.priceLocation?.levelRange ? ` (${tf.priceLocation.levelRange})` : ''}
                </p>
              </div>
            )}

            {/* Previous Period Levels (Monthly PMH/PML, Weekly PWH/PWL, Daily PDH/PDL) */}
            {hasPrevPeriod && (
              <div className="bg-gray-50/70 p-2 rounded border border-gray-200/70">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-gray-500 block mb-0.5">
                  {tfId === 'Monthly' ? 'Previous Month Levels' : tfId === 'Weekly' ? 'Previous Week Levels' : 'Previous Day Levels'}
                </span>
                <div className="flex flex-wrap items-baseline gap-x-2.5 font-mono text-[10px]">
                  {tfId === 'Monthly' && (
                    <>
                      {tfVis?.pmh !== false && tf.pmh && (
                        <span><strong className="font-sans font-semibold text-gray-700">PMH:</strong> {tf.pmh}</span>
                      )}
                      {tfVis?.pml !== false && tf.pml && (
                        <span><strong className="font-sans font-semibold text-gray-700">PML:</strong> {tf.pml}</span>
                      )}
                    </>
                  )}
                  {tfId === 'Weekly' && (
                    <>
                      {tfVis?.pwh !== false && tf.pwh && (
                        <span><strong className="font-sans font-semibold text-gray-700">PWH:</strong> {tf.pwh}</span>
                      )}
                      {tfVis?.pwl !== false && tf.pwl && (
                        <span><strong className="font-sans font-semibold text-gray-700">PWL:</strong> {tf.pwl}</span>
                      )}
                    </>
                  )}
                  {tfId === 'Daily' && (
                    <>
                      {tfVis?.pdh !== false && tf.pdh && (
                        <span><strong className="font-sans font-semibold text-gray-700">PDH:</strong> {tf.pdh}</span>
                      )}
                      {tfVis?.pdl !== false && tf.pdl && (
                        <span><strong className="font-sans font-semibold text-gray-700">PDL:</strong> {tf.pdl}</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Core Structures Grid */}
            {(hasSwing || hasInternal || hasFractal) && (
              <div className="space-y-1.5 bg-gray-50/50 p-2 rounded border border-gray-100 font-mono text-[10px]">
                {/* Swing */}
                {hasSwing && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-gray-600 text-[10px] tracking-wider uppercase">
                      SWING:
                    </span>
                    <span
                      className={`font-semibold ${
                        swingNorm.direction === 'Bullish'
                          ? 'text-emerald-700'
                          : swingNorm.direction === 'Bearish'
                          ? 'text-rose-700'
                          : 'text-gray-700'
                      }`}
                    >
                      {swingNorm.direction || '—'}
                      {swingNorm.confirmation ? ` (${swingNorm.confirmation})` : ''}
                    </span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">High: {tf.swing.high || '—'}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">Low: {tf.swing.low || '—'}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">BOS: {tf.swing.bosAt || '—'}</span>
                  </div>
                )}

                {/* Internal */}
                {hasInternal && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5 pt-1 border-t border-gray-100">
                    <span className="font-sans font-bold text-gray-600 text-[10px] tracking-wider uppercase">
                      INTERNAL:
                    </span>
                    <span
                      className={`font-semibold ${
                        internalNorm.direction === 'Bullish'
                          ? 'text-emerald-700'
                          : internalNorm.direction === 'Bearish'
                          ? 'text-rose-700'
                          : 'text-gray-700'
                      }`}
                    >
                      {internalNorm.direction || '—'}
                      {internalNorm.confirmation ? ` (${internalNorm.confirmation})` : ''}
                    </span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">High: {tf.internal.high || '—'}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">Low: {tf.internal.low || '—'}</span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-700">iBOS: {tf.internal.ibosAt || '—'}</span>
                  </div>
                )}

                {/* Fractal (CHoCH) */}
                {hasFractal && (
                  <div className="pt-1 border-t border-gray-100 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-1.5">
                      <span className="font-sans font-bold text-gray-600 text-[10px] tracking-wider uppercase">
                        FRACTAL (CHoCH):
                      </span>
                      <span
                        className={`font-semibold ${
                          fractalNorm.direction === 'Bullish'
                            ? 'text-emerald-700'
                            : fractalNorm.direction === 'Bearish'
                            ? 'text-rose-700'
                            : 'text-gray-700'
                        }`}
                      >
                        {fractalNorm.direction || '—'}
                        {fractalNorm.confirmation ? ` (${fractalNorm.confirmation})` : ''}
                      </span>
                      <span className="text-gray-300">·</span>
                      <span className="text-gray-700">
                        BOS: {tf.fractal.fractalBosAt || '—'}
                      </span>
                      {tf.fractal.swingRelation && (
                        <>
                          <span className="text-gray-300">·</span>
                          <span className="text-gray-700 font-sans font-semibold">
                            {tf.fractal.swingRelation === 'pullback' ? 'Pullback vs Swing' : 'Main Trend vs Swing'}
                          </span>
                        </>
                      )}
                    </div>
                    {tf.fractal.interpretation?.trim() && (
                      <div className="font-sans text-gray-700 whitespace-pre-wrap">
                        {tf.fractal.interpretation.trim()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Structured Levels (Supply, Demand, Support, Resistance, Liquidity) */}
            {hasStructuredLevels && (
              <div className="space-y-1 bg-gray-50/50 p-2 rounded border border-gray-100 font-mono text-[10px]">
                {showSupply && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-rose-700 uppercase tracking-wider text-[9px]">Supply:</span>
                    <span className="text-gray-800">{tf.supplyLevels!.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ')}</span>
                  </div>
                )}
                {showDemand && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-emerald-700 uppercase tracking-wider text-[9px]">Demand:</span>
                    <span className="text-gray-800">{tf.demandLevels!.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ')}</span>
                  </div>
                )}
                {showSupport && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-blue-700 uppercase tracking-wider text-[9px]">Support:</span>
                    <span className="text-gray-800">{tf.supportLevels!.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ')}</span>
                  </div>
                )}
                {showResistance && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-amber-700 uppercase tracking-wider text-[9px]">Resistance:</span>
                    <span className="text-gray-800">{tf.resistanceLevels!.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ')}</span>
                  </div>
                )}
                {showLiquidity && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-sans font-bold text-purple-700 uppercase tracking-wider text-[9px]">Liquidity:</span>
                    <span className="text-gray-800">{tf.liquidityLevels!.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ')}</span>
                  </div>
                )}
              </div>
            )}

            {/* Supply & Demand Levels */}
            {hasSd && (
              <div>
                <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 block mb-0.5">
                  Supply &amp; Demand
                </span>
                <div className="space-y-1">
                  {tfSdLevels.map((sd) => (
                    <div
                      key={sd.id}
                      className="flex flex-wrap items-center gap-x-2 font-mono text-[10px] bg-gray-50/70 px-2 py-1 rounded border border-gray-100"
                    >
                      <span className="text-rose-800">
                        Supply: {sd.supply?.trim() || '—'}
                      </span>
                      <span className="text-gray-300">·</span>
                      <span className="text-emerald-800">
                        Demand: {sd.demand?.trim() || '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Note */}
            {hasNote && (
              <div>
                <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 block mb-0.5">
                  {tfId === 'Weekly' ? 'Weekly Note' : `${tfId} Note`}
                </span>
                <p className="text-gray-800 whitespace-pre-wrap break-words bg-gray-50/70 p-2 rounded border border-gray-100 font-sans text-[11px]">
                  {tf.note}
                </p>
              </div>
            )}

            {/* Attached Chart (expandable preserving aspect ratio) */}
            {hasChart && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => toggleChart(tfId)}
                  className="flex items-center justify-between w-full text-[10px] font-semibold text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100/70 px-2 py-1.5 rounded border border-emerald-200 transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <ImageIcon className="w-3 h-3 text-emerald-700" />
                    Attached Chart ({label})
                  </span>
                  {isChartOpen(tfId) ? (
                    <ChevronUp className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-emerald-700" />
                  )}
                </button>
                {isChartOpen(tfId) && chartUrl && (
                  <div className="mt-2 p-2 bg-gray-50 rounded border border-gray-200 space-y-1.5">
                    <img
                      src={chartUrl}
                      alt={`${report.pair} ${tfId} chart screenshot`}
                      className="w-full max-h-72 object-contain rounded bg-white border border-gray-200 cursor-pointer"
                      onClick={() =>
                        onOpenViewer?.(
                          chartUrl,
                          `${report.pair} - ${label} Chart Attachment`
                        )
                      }
                    />
                    {onOpenViewer && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenViewer(
                            chartUrl,
                            `${report.pair} - ${label} Chart Attachment`
                          )
                        }
                        className="inline-flex items-center gap-1 text-[10px] text-emerald-800 hover:underline font-medium"
                      >
                        <Maximize2 className="w-3 h-3" />
                        Open fullscreen
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <article
      id="organized-report-sheet"
      className={`bg-white text-gray-900 border border-gray-300 rounded-lg shadow-sm mx-auto font-sans ${baseTextClass} ${
        spacing === 'compact' ? 'p-3 sm:p-5' : 'p-5 sm:p-7 lg:p-9'
      } ${
        desktopLayout === '1-col' ? 'max-w-3xl' : desktopLayout === '2-col' ? 'max-w-4xl' : 'max-w-5xl'
      }`}
    >
      {/* A. Full-Width Document Header */}
      <header className={`border-b ${separatorClass} pb-4 mb-5`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            {report.title ? (
              <>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-gray-900">
                  {report.title}
                </h1>
                <div className="text-xs sm:text-sm font-bold tracking-tight text-emerald-900 uppercase mt-0.5">
                  ABMAX | {report.pair || 'UNSPECIFIED'} ANALYSIS
                </div>
              </>
            ) : (
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-emerald-900 uppercase">
                ABMAX | {report.pair || 'UNSPECIFIED'} ANALYSIS
              </h1>
            )}
          </div>

          {/* Original / Modified status & provenance */}
          <div className="flex items-center gap-2 text-[10px]">
            {report.status === 'Modified' || report.isModified ? (
              <span className="px-2 py-0.5 rounded font-medium bg-amber-50 text-amber-800 border border-amber-300">
                Modified
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded font-medium bg-gray-100 text-gray-700 border border-gray-200">
                Original
              </span>
            )}
            {report.copiedFromId && (
              <span className="text-gray-400 italic">
                Copy of {report.copiedFromId.slice(0, 8)}
              </span>
            )}
          </div>
        </div>

        {/* Compact metadata lines */}
        {secVis?.general?.metadataAndTimestamps !== false && (
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-gray-600 pt-2 border-t border-gray-100">
            <div>
              <span className="text-[9px] uppercase tracking-wider text-gray-400 block font-semibold">
                Analysis Date
              </span>
              <span className="font-medium text-gray-900">
                {report.date ? formatReadableAnalysisDate(report.date).full : 'Not specified'}
              </span>
            </div>

            <div>
              <span className="text-[9px] uppercase tracking-wider text-gray-400 block font-semibold">
                Session
              </span>
              <span className="font-medium text-gray-900">
                {report.session || 'Not specified'}
              </span>
            </div>

            <div>
              <span className="text-[9px] uppercase tracking-wider text-gray-400 block font-semibold">
                Analysis Time
              </span>
              <span className="font-medium text-gray-900">
                {report.time
                  ? `${report.time}${report.timezone ? ` (${report.timezone})` : ''}`
                  : '—'}
              </span>
            </div>

            <div>
              <span className="text-[9px] uppercase tracking-wider text-gray-400 block font-semibold">
                Timing Made
              </span>
              <span className="font-medium text-gray-900">
                {report.analysisTiming || '—'}
              </span>
            </div>
          </div>
        )}

        {/* Complete Overall Alignment Card */}
        {secVis?.general?.overallAlignment !== false && (
          <div className="mt-3 p-4 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 shadow-2xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  overallAlign.status === 'ALIGNED'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                    : overallAlign.status === 'WAITING'
                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {overallAlign.status === 'ALIGNED' ? (
                  <CheckCircle className="w-5 h-5" />
                ) : (
                  <AlertCircle className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
                  Overall Alignment
                </div>
                <div className="text-base sm:text-lg font-extrabold text-gray-900 flex items-center gap-2">
                  <span>{overallAlign.label}</span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">{overallAlign.detail}</p>
              </div>
            </div>

            {/* Individual timeframe boxes in exact order with readable direction labels */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {visibleTfs.map((tf) => {
                const b = report.timeframes[tf]?.overallBias;
                return (
                  <div
                    key={tf}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs border font-medium transition-colors ${
                      b === 'Bullish'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : b === 'Bearish'
                        ? 'bg-rose-50 text-rose-800 border-rose-300'
                        : b === 'Neutral'
                        ? 'bg-slate-100 text-slate-700 border-slate-300'
                        : 'bg-gray-50 text-gray-500 border-gray-200'
                    }`}
                  >
                    <span className="font-bold text-gray-800">{getTimeframeDisplayLabel(tf)}:</span>
                    <span>{b || 'Not selected'}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* B. Document Body: 1, 2, or 3 columns on desktop based on presentationConfig (always 1 col on mobile) */}
      <div className={`grid ${gridColsClass} ${spacing === 'compact' ? 'gap-4' : 'gap-6 lg:gap-8'} items-start`}>
        {/* LEFT COLUMN */}
        <div className={`space-y-3 ${desktopLayout !== '1-col' ? 'md:border-r md:border-gray-200 md:pr-6 lg:pr-8' : ''}`}>
          {/* 1. External Liquidity */}
          {(secVis?.general?.majorLiquidityChecklist !== false || secVis?.general?.majorLiquidityWatchlist !== false) && (
            <section className={`pb-3.5 ${separatorClass} space-y-2`}>
              <h2 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
                1. EXTERNAL LIQUIDITY
              </h2>

              {secVis?.general?.majorLiquidityChecklist !== false && (
                report.crossedLiquidity && report.crossedLiquidity.length > 0 ? (
                  <div className="space-y-1.5">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 block">
                      Liquidity Crossed
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {report.crossedLiquidity.map((liq) => (
                        <span
                          key={liq}
                          className="font-medium text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[10px]"
                        >
                          {liq}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className={`${baseTextClass} text-gray-400 italic`}>No crossed liquidity recorded</p>
                )
              )}

              {/* Major Liquidity Watchlist */}
              {secVis?.general?.majorLiquidityWatchlist !== false && report.majorLiquidityWatchlist && report.majorLiquidityWatchlist.trim() && (
                <div className="pt-2 border-t border-gray-100 space-y-1">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 block">
                    Major Liquidity to Watch Today
                  </span>
                  <p className="text-[10px] text-gray-800 whitespace-pre-wrap font-mono bg-gray-50/70 p-1.5 rounded border border-gray-100">
                    {report.majorLiquidityWatchlist.trim()}
                  </p>
                </div>
              )}
            </section>
          )}

          {/* 2. Left Timeframes */}
          {leftTfs.map((tfId) => renderTimeframeSection(tfId))}

          {/* In 1-column layout, append Retail Strategy + overall notes in this column */}
          {desktopLayout === '1-col' && renderRetailStrategyBlock()}
          {desktopLayout === '1-col' && secVis?.notesAndLevels?.overallNotes !== false && (
            <section className="pt-2 space-y-1.5">
              <h2 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
                OVERALL NOTES
              </h2>
              {report.overallNotes?.trim() ? (
                <p className={`${baseTextClass} leading-relaxed text-gray-800 whitespace-pre-wrap break-words bg-gray-50/70 p-2.5 rounded border border-gray-200 font-sans`}>
                  {report.overallNotes}
                </p>
              ) : (
                <p className={`${baseTextClass} text-gray-400 italic`}>No notes recorded</p>
              )}
            </section>
          )}
        </div>

        {/* MIDDLE COLUMN (when 2-col or 3-col) */}
        {midTfs.length > 0 && (
          <div className={`space-y-3 ${desktopLayout === '3-col' ? 'md:border-r md:border-gray-200 md:pr-6 lg:pr-8' : ''}`}>
            {midTfs.map((tfId) => renderTimeframeSection(tfId))}

            {/* In 2-column layout, append Retail Strategy + overall notes in this column */}
            {desktopLayout === '2-col' && renderRetailStrategyBlock()}
            {desktopLayout === '2-col' && secVis?.notesAndLevels?.overallNotes !== false && (
              <section className="pt-2 space-y-1.5">
                <h2 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
                  OVERALL NOTES
                </h2>
                {report.overallNotes?.trim() ? (
                  <p className={`${baseTextClass} leading-relaxed text-gray-800 whitespace-pre-wrap break-words bg-gray-50/70 p-2.5 rounded border border-gray-200 font-sans`}>
                    {report.overallNotes}
                  </p>
                ) : (
                  <p className={`${baseTextClass} text-gray-400 italic`}>No notes recorded</p>
                )}
              </section>
            )}
          </div>
        )}

        {/* RIGHT COLUMN (when 3-col) */}
        {rightTfs.length > 0 && (
          <div className="space-y-3">
            {rightTfs.map((tfId) => renderTimeframeSection(tfId))}

            {renderRetailStrategyBlock()}

            {/* 9. Overall Notes */}
            {secVis?.notesAndLevels?.overallNotes !== false && (
              <section className="pt-2 space-y-1.5">
                <h2 className={`${headingTextClass} font-bold tracking-wider text-emerald-800 uppercase`}>
                  OVERALL NOTES
                </h2>
                {report.overallNotes?.trim() ? (
                  <p className={`${baseTextClass} leading-relaxed text-gray-800 whitespace-pre-wrap break-words bg-gray-50/70 p-2.5 rounded border border-gray-200 font-sans`}>
                    {report.overallNotes}
                  </p>
                ) : (
                  <p className={`${baseTextClass} text-gray-400 italic`}>No notes recorded</p>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      {/* PLANNED SCENARIOS SECTION (Appended below analysis content) */}
      {secVis?.scenariosAndTrades?.plannedScenarios !== false && (
        <section className="mt-8 pt-6 border-t-2 border-emerald-800/20 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
              PLANNED SCENARIOS
            </h2>
            {report.scenarios && report.scenarios.length > 0 && (
              <span className="text-[10px] text-gray-500 font-medium">
                {report.scenarios.length} {report.scenarios.length === 1 ? 'scenario' : 'scenarios'} recorded
              </span>
            )}
          </div>

          {report.scenarios && report.scenarios.length > 0 ? (
            <div className="space-y-3">
              {sortScenariosByPreference(report.scenarios, scenarioSortMode).map((sc, idx) => {
                const linkedTrades = (report.trades || []).filter((t) => t.scenarioId === sc.id);
                const meta = normalizeScenarioMeta(sc, linkedTrades.length);
                const isInvalid = meta.validity === 'Invalid';
                const isValid = meta.validity === 'Valid';
                const isDesk = scenarioView === 'trading_desk';
                return (
                <div
                  key={sc.id || idx}
                  className={`relative overflow-hidden p-3 rounded space-y-2 text-[11px] leading-relaxed ${
                    isDesk ? 'border-2' : 'border'
                  } ${
                    isInvalid
                      ? 'bg-rose-50/40 border-rose-300'
                      : isValid
                      ? 'bg-emerald-50/30 border-emerald-300'
                      : isDesk
                      ? 'bg-slate-50 border-slate-300'
                      : 'bg-gray-50/70 border-gray-200'
                  }`}
                >
                  {isInvalid && (
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 w-full h-full text-rose-500/20"
                    >
                      <line x1="2" y1="2" x2="98" y2="98" stroke="currentColor" strokeWidth="3.5" vectorEffect="non-scaling-stroke" />
                      <line x1="98" y1="2" x2="2" y2="98" stroke="currentColor" strokeWidth="3.5" vectorEffect="non-scaling-stroke" />
                    </svg>
                  )}
                  <div className="relative flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-gray-200">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`${isDesk ? 'text-xs font-extrabold uppercase tracking-tight' : 'font-bold'} text-gray-900`}>
                        {sc.label || `Scenario ${idx + 1}`}
                      </span>
                      {meta.grade && (
                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-800 text-white">
                          {meta.grade}
                        </span>
                      )}
                      {isValid && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded border bg-emerald-100 text-emerald-800 border-emerald-300">
                          <Check className="w-2.5 h-2.5" />
                          Valid
                        </span>
                      )}
                      {isInvalid && (
                        <span aria-label="Invalid" className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-rose-100 text-rose-800 border-rose-300 uppercase">
                          Invalid
                        </span>
                      )}
                      {isValid && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded border bg-white text-gray-700 border-gray-300">
                          {meta.executionStatus}
                        </span>
                      )}
                      {linkedTrades.length > 0 && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-800 border-emerald-300">
                          {linkedTrades.length} linked {linkedTrades.length === 1 ? 'trade' : 'trades'}
                        </span>
                      )}
                      {(sc.strategy || sc.strategySnapshot?.name) && (
                        <span className="text-gray-600 font-medium">
                          — {sc.strategy || sc.strategySnapshot?.name}
                        </span>
                      )}
                    </div>
                    {sc.direction && (
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded border uppercase tracking-wider ${
                          sc.direction === 'Buy'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-rose-50 text-rose-800 border-rose-300'
                        }`}
                      >
                        {sc.direction}
                      </span>
                    )}
                  </div>

                  {sc.description && (
                    <div className="relative">
                      <span className="font-bold text-gray-700">Description: </span>
                      <span className="text-gray-800 whitespace-pre-wrap">{sc.description}</span>
                    </div>
                  )}

                  {scenarioView !== 'minimal' && (sc.entryConditions || sc.invalidationConditions) && (
                    <div className="relative grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                      {sc.entryConditions && (
                        <div className="bg-white/80 p-2 rounded border border-gray-200">
                          <span className="font-bold text-gray-700 block mb-0.5">
                            Entry Conditions / Rules:
                          </span>
                          <span className="text-gray-800 whitespace-pre-wrap">
                            {sc.entryConditions}
                          </span>
                        </div>
                      )}
                      {sc.invalidationConditions && (
                        <div className="bg-white/80 p-2 rounded border border-gray-200">
                          <span className="font-bold text-rose-800 block mb-0.5">
                            Invalidation Conditions:
                          </span>
                          <span className="text-gray-800 whitespace-pre-wrap">
                            {sc.invalidationConditions}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Scenario Setup Images */}
                  {secVis?.scenariosAndTrades?.scenarioImages !== false && sc.images && sc.images.length > 0 && (
                    <div className="relative pt-2 border-t border-gray-200">
                      <span className="font-bold text-gray-700 block mb-1">
                        Setup Charts ({sc.images.length}):
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {sc.images.map((img, i) => (
                          <div
                            key={img.id || i}
                            onClick={() =>
                              onOpenViewer?.(
                                img.dataUrl,
                                img.caption || img.name || `${sc.label} Setup Chart`
                              )
                            }
                            className="border border-gray-200 rounded overflow-hidden bg-white cursor-pointer hover:border-emerald-600 transition-colors"
                          >
                            <div className="aspect-video bg-gray-100 overflow-hidden">
                              <img
                                src={img.dataUrl}
                                alt={img.caption || 'Setup Chart'}
                                className="w-full h-full object-cover hover:scale-105 transition-transform"
                                loading="lazy"
                              />
                            </div>
                            {img.caption && (
                              <p className="p-1 text-[9px] text-gray-600 truncate bg-gray-50" title={img.caption}>
                                {img.caption}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-gray-400 italic">No scenarios recorded.</p>
          )}
        </section>
      )}

      {/* TRADES TAKEN SECTION (Appended below Planned Scenarios) */}
      {secVis?.scenariosAndTrades?.tradesTaken !== false && (
        <section className="mt-6 pt-5 border-t border-gray-200 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
              TRADES TAKEN
            </h2>
            {report.trades && report.trades.length > 0 && (
              <span className="text-[10px] text-gray-500 font-medium">
                {report.trades.length} {report.trades.length === 1 ? 'trade' : 'trades'} logged
              </span>
            )}
          </div>

          {report.trades && report.trades.length > 0 ? (
            <div className="space-y-2.5">
              {report.trades.map((trd, idx) => (
                <div
                  key={trd.id || idx}
                  className="bg-gray-50/70 p-3 rounded border border-gray-200 space-y-1.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded border uppercase tracking-wider ${
                          trd.direction === 'Buy'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-rose-50 text-rose-800 border-rose-300'
                        }`}
                      >
                        {trd.direction}
                      </span>
                      <span className="font-bold text-gray-900">
                        {trd.scenarioLabel || 'Planned Execution'}
                      </span>
                      {(trd.strategy || trd.strategySnapshot?.name || trd.scenarioSnapshot?.strategy) && (
                        <span className="text-gray-600 font-medium text-[10px]">
                          — {trd.strategy || trd.strategySnapshot?.name || trd.scenarioSnapshot?.strategy}
                        </span>
                      )}
                      {trd.timeframeTaken && (
                        <span className="text-gray-500 font-mono text-[10px]">
                          [{trd.timeframeTaken}]
                        </span>
                      )}
                      {trd.session && (
                        <span className="text-gray-500 text-[10px]">{trd.session}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[9px] font-bold px-2 py-0.5 rounded border ${
                          trd.setupValidity === 'Valid'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : trd.setupValidity === 'Invalid'
                            ? 'bg-rose-50 text-rose-800 border-rose-300'
                            : 'bg-gray-100 text-gray-700 border-gray-300'
                        }`}
                      >
                        {formatTradeCombinedStatus(trd)}
                      </span>
                      <span
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                          trd.rulesFollowed !== false
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {trd.rulesFollowed !== false ? 'Rules Followed' : 'Rules Broken'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onLaunchJournalFromTrade && (
                          <button
                            type="button"
                            onClick={() =>
                              onLaunchJournalFromTrade({
                                targetPhase: trd.outcome === 'Open' ? 'inTrade' : 'postTrade',
                                mode: 'create',
                                linkedReportId: trd.sourceReportId || report.id,
                                linkedReportTitle:
                                  trd.sourceReportTitle || report.title || `${report.pair} Analysis`,
                                linkedScenarioId: trd.scenarioId,
                                linkedScenarioLabel: trd.scenarioLabel,
                                linkedTradeId: trd.id,
                                pair: trd.pair || report.pair,
                                session: trd.session || report.session,
                                strategy: trd.strategy || trd.strategySnapshot?.name,
                                date: trd.date || report.date,
                                time: trd.time,
                                outcome: trd.outcome,
                              })
                            }
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded border border-emerald-300 transition-colors cursor-pointer"
                            title="Log journal note for this trade"
                          >
                            <BookOpen className="w-2.5 h-2.5" />
                            Journal
                            {(linkedJournalCountByTradeId[trd.id] || 0) > 0
                              ? ` (${linkedJournalCountByTradeId[trd.id]})`
                              : ''}
                          </button>
                        )}
                        {onEditTrade && (
                          <button
                            type="button"
                            onClick={() => onEditTrade(trd)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded border border-emerald-300 transition-colors cursor-pointer"
                            title="Edit this recorded trade"
                          >
                            <Edit className="w-2.5 h-2.5" />
                            Edit Trade
                          </button>
                        )}
                        {onRemoveTrade && (
                          deleteTradeConfirmId === trd.id ? (
                            <div className="flex items-center gap-1 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-300 text-[9px]">
                              <span className="text-rose-700 font-medium">Remove?</span>
                              <button
                                type="button"
                                onClick={() => {
                                  onRemoveTrade(trd.id);
                                  setDeleteTradeConfirmId(null);
                                }}
                                className="px-1.5 py-0.2 bg-rose-600 text-white rounded font-bold text-[9px] cursor-pointer"
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTradeConfirmId(null)}
                                className="px-1 py-0.2 text-gray-500 hover:text-gray-700 text-[9px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDeleteTradeConfirmId(trd.id)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded border border-rose-300 transition-colors cursor-pointer"
                              title="Remove this recorded trade"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                              Remove Trade
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Price parameters */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-gray-700 bg-white/70 p-2 rounded border border-gray-200">
                    {trd.entryPrice && (
                      <span>
                        Entry: <strong className="text-gray-900">{trd.entryPrice}</strong>
                      </span>
                    )}
                    {trd.stopLoss && (
                      <span>
                        SL: <strong className="text-rose-700">{trd.stopLoss}</strong>
                      </span>
                    )}
                    {trd.takeProfit && (
                      <span>
                        TP: <strong className="text-emerald-700">{trd.takeProfit}</strong>
                      </span>
                    )}
                    {trd.exitPrice && (
                      <span>
                        Exit: <strong className="text-gray-900">{trd.exitPrice}</strong>
                      </span>
                    )}
                    {trd.plannedRRChoice && (
                      <span>
                        Planned R:R:{' '}
                        <strong className="text-gray-900">
                          {trd.plannedRRChoice === 'Custom'
                            ? trd.plannedRRRatio || 'Custom'
                            : trd.plannedRRChoice}
                        </strong>
                      </span>
                    )}
                    {trd.riskReward && (
                      <span>
                        R:R: <strong className="text-gray-900">{trd.riskReward}</strong>
                      </span>
                    )}
                    {trd.realizedPnl && (
                      <span>
                        P&amp;L:{' '}
                        <strong className="text-gray-900">
                          {trd.realizedPnl}
                          {trd.pnlCurrency ? ` ${trd.pnlCurrency}` : ''}
                        </strong>
                      </span>
                    )}
                    {trd.closedDate && (
                      <span>
                        Closed:{' '}
                        <strong className="text-gray-900">
                          {trd.closedDate}
                          {trd.closedTime ? ` ${trd.closedTime}` : ''}
                        </strong>
                      </span>
                    )}
                  </div>

                  {trd.notes && (
                    <div className="text-gray-700 whitespace-pre-wrap italic pt-0.5">
                      &ldquo;{trd.notes}&rdquo;
                    </div>
                  )}

                  {/* Trade Execution Screenshots */}
                  {secVis?.scenariosAndTrades?.tradeImages !== false && trd.images && trd.images.length > 0 && (
                    <div className="pt-2 border-t border-gray-200">
                      <span className="font-bold text-gray-700 block mb-1">
                        Trade Screenshots ({trd.images.length}):
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {trd.images.map((img, i) => (
                          <div
                            key={img.id || i}
                            onClick={() =>
                              onOpenViewer?.(
                                img.dataUrl,
                                img.caption || img.name || `Trade ${trd.direction} Screenshot`
                              )
                            }
                            className="border border-gray-200 rounded overflow-hidden bg-white cursor-pointer hover:border-emerald-600 transition-colors"
                          >
                            <div className="aspect-video bg-gray-100 overflow-hidden">
                              <img
                                src={img.dataUrl}
                                alt={img.caption || 'Trade Screenshot'}
                                className="w-full h-full object-cover hover:scale-105 transition-transform"
                                loading="lazy"
                              />
                            </div>
                            {img.caption && (
                              <p className="p-1 text-[9px] text-gray-600 truncate bg-gray-50" title={img.caption}>
                                {img.caption}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-gray-400 italic">No trades recorded.</p>
          )}
        </section>
      )}

      {/* D. Document Footer & Cross-Timeframe Confluence */}
      <footer className="mt-8 pt-4 border-t border-gray-200 text-xs text-gray-600">
        {/* Confluent Structural Price Points */}
        {secVis?.notesAndLevels?.matchingValues !== false && matchingValues.length > 0 && (
          <div className="mb-4 p-3 bg-emerald-50/40 rounded-lg border border-emerald-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900 block mb-1">
              Confluent Structural Price Points ({matchingValues.length})
            </span>
            <div className="flex flex-wrap gap-2 text-[10px] font-mono">
              {matchingValues.map((group, idx) => (
                <span
                  key={idx}
                  className="bg-white text-emerald-800 px-2 py-0.5 rounded border border-emerald-200"
                >
                  <strong className="font-bold">{group.displayPrice}</strong>
                  <span className="text-gray-500 ml-1">
                    ({group.occurrences.map((o) => `${o.timeframe} ${o.field}`).join(', ')})
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-gray-400">
          <div>
            <span>Created: {new Date(report.createdAt).toLocaleString()}</span>
            {report.updatedAt !== report.createdAt && (
              <span className="ml-2">
                | Updated: {new Date(report.updatedAt).toLocaleString()}
              </span>
            )}
          </div>
          <div>
            <span>Report ID: {report.id}</span>
          </div>
        </div>
      </footer>
    </article>
  );
};
