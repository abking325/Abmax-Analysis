import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  PlannedScenario,
  StructureConfirmation,
  StructureDirection,
  StructureEvent,
  StructureFocusConfig,
  TimeframeData,
  TimeframeId,
  getTimeframeDisplayLabel,
  normalizeStructureDirectionAndConfirmation,
} from '../types/journal';

export type APlusStructureAlignmentState =
  | 'Not assessed'
  | 'Waiting for alignment'
  | 'Aligned — area not confirmed'
  | 'At planned area — confirmation pending'
  | 'A++ Structure Alignment — Bullish'
  | 'A++ Structure Alignment — Bearish'
  | 'Setup invalidated';

export interface StructureFocusTableRow {
  timeframe: TimeframeId;
  label: string;
  isReferenceHtf: boolean;
  isConfirmationLtf: boolean;
  isEntryTf: boolean;
  swing: {
    direction: StructureDirection;
    confirmation: StructureConfirmation;
  };
  internal: {
    direction: StructureDirection;
    confirmation: StructureConfirmation;
  };
  fractal: {
    direction: StructureDirection;
    confirmation: StructureConfirmation;
    swingRelation: 'pullback' | 'main_trend' | '';
    interpretation: string;
    contradictionNotice: string | null;
  };
  confirmationSummary: {
    label: string;
    tone: 'confirmed' | 'waiting' | 'partial' | 'none';
  };
}

export interface LinkedAreaEvidence {
  hasRecordedArea: boolean;
  sourceKind: 'scenario' | 'levels' | 'none';
  linkedScenario: PlannedScenario | null;
  areaSummary: string;
  areaDetail: string;
  zoneBoundaries: string;
  invalidationCondition: string;
  areaEvidenceKey: string;
  areaCheckedManually: boolean;
  areaCheckedEffective: boolean;
  areaCheckStale: boolean;
  areaCheckedAt?: number;
  areaCheckedLabel?: string;
  locationStatusLabel: string;
  nextConfirmationCondition: string;
}

export interface APlusChecklistGate {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface APlusStructureEvaluation {
  state: APlusStructureAlignmentState;
  direction: 'Bullish' | 'Bearish' | null;
  isAPlus: boolean;
  evaluatedScopeLabel: string;
  gates: APlusChecklistGate[];
}

export function formatManualCheckTimestamp(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return 'Timestamp not recorded';
  }
  const d = new Date(ts);
  const datePart = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const timePart = d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `Manual check ${datePart}, ${timePart}`;
}

export function reconcileFocusConfigWithScenarios(
  rawConfig: Partial<StructureFocusConfig> | null | undefined,
  scenarios: PlannedScenario[] | undefined
): StructureFocusConfig | undefined {
  if (!rawConfig) return undefined;
  const linkedId = rawConfig.linkedScenarioId;
  if (!linkedId) return rawConfig as StructureFocusConfig;
  const linkedSc = (scenarios || []).find((s) => s.id === linkedId) || null;
  const shouldClearManualCheck =
    !linkedSc || isScenarioInvalidated(linkedSc);
  if (
    shouldClearManualCheck &&
    (rawConfig.areaCheckedManually ||
      rawConfig.areaCheckedAt ||
      rawConfig.areaCheckedLabel ||
      rawConfig.areaEvidenceKey)
  ) {
    return {
      ...(rawConfig as StructureFocusConfig),
      areaCheckedManually: false,
      areaCheckedAt: undefined,
      areaCheckedLabel: undefined,
      areaEvidenceKey: undefined,
    };
  }
  return rawConfig as StructureFocusConfig;
}

export interface StructureFocusExplanation {
  scopeLabel: string;
  evaluatedSummary: string;
  withinTfSummary: string;
  crossTfSummary: string;
  contextTag: string;
  hasSufficientData: boolean;
}

function sortByCanonicalTimeframes(tfs: TimeframeId[]): TimeframeId[] {
  const rankMap = new Map<TimeframeId, number>(
    ALL_TIMEFRAME_ORDER.map((tf, index) => [tf, index])
  );
  return [...tfs].sort(
    (a, b) => (rankMap.get(a) ?? 999) - (rankMap.get(b) ?? 999)
  );
}

function isValidTimeframeId(val: unknown): val is TimeframeId {
  return (
    typeof val === 'string' &&
    (ALL_TIMEFRAME_ORDER as ReadonlyArray<string>).includes(val)
  );
}

export function normalizeStructureFocusConfig(
  raw?: Partial<StructureFocusConfig> | null,
  _timeframes?: Partial<Record<TimeframeId, TimeframeData>> & Record<string, TimeframeData>
): StructureFocusConfig {
  const referenceHtf: TimeframeId = isValidTimeframeId(raw?.referenceHtf)
    ? raw.referenceHtf
    : '4H';

  let confirmationLtf: TimeframeId | '' = '15M';
  if (raw && raw.confirmationLtf === '') {
    confirmationLtf = '';
  } else if (isValidTimeframeId(raw?.confirmationLtf)) {
    confirmationLtf = raw.confirmationLtf;
  }

  const entryTf: TimeframeId | '' = isValidTimeframeId(raw?.entryTf) ? raw.entryTf : '';

  const extrasRaw = Array.isArray(raw?.extraFocusTimeframes)
    ? raw.extraFocusTimeframes.filter(isValidTimeframeId)
    : [];
  const extraSet = new Set<TimeframeId>();
  for (const tf of extrasRaw) {
    if (tf !== referenceHtf && tf !== confirmationLtf && tf !== entryTf) {
      extraSet.add(tf);
    }
  }

  return {
    referenceHtf,
    confirmationLtf,
    entryTf,
    extraFocusTimeframes: sortByCanonicalTimeframes(Array.from(extraSet)),
    linkedScenarioId: typeof raw?.linkedScenarioId === 'string' ? raw.linkedScenarioId : '',
    areaCheckedManually: Boolean(raw?.areaCheckedManually),
    areaCheckedAt: typeof raw?.areaCheckedAt === 'number' ? raw.areaCheckedAt : undefined,
    areaCheckedLabel: typeof raw?.areaCheckedLabel === 'string' ? raw.areaCheckedLabel : undefined,
    areaEvidenceKey: typeof raw?.areaEvidenceKey === 'string' ? raw.areaEvidenceKey : undefined,
    areaInvalidated: Boolean(raw?.areaInvalidated),
  };
}

export function getSelectedFocusTimeframes(
  config: Pick<
    StructureFocusConfig,
    'referenceHtf' | 'confirmationLtf' | 'entryTf' | 'extraFocusTimeframes'
  >
): TimeframeId[] {
  const unique = new Set<TimeframeId>();
  if (isValidTimeframeId(config.referenceHtf)) {
    unique.add(config.referenceHtf);
  }
  if (isValidTimeframeId(config.confirmationLtf)) {
    unique.add(config.confirmationLtf);
  }
  if (isValidTimeframeId(config.entryTf)) {
    unique.add(config.entryTf);
  }
  for (const tf of config.extraFocusTimeframes || []) {
    if (isValidTimeframeId(tf)) {
      unique.add(tf);
    }
  }
  if (unique.size === 0) {
    unique.add('4H');
  }
  return sortByCanonicalTimeframes(Array.from(unique));
}

export function checkFractalSwingContradiction(
  swingDirection?: StructureDirection | string,
  fractalDirection?: StructureDirection | string,
  swingRelation?: 'pullback' | 'main_trend' | '' | string
): string | null {
  if (!swingRelation || (swingRelation !== 'pullback' && swingRelation !== 'main_trend')) {
    return null;
  }
  const sNorm = normalizeStructureDirectionAndConfirmation(swingDirection as StructureDirection);
  const fNorm = normalizeStructureDirectionAndConfirmation(fractalDirection as StructureDirection);

  if (
    (sNorm.direction !== 'Bullish' && sNorm.direction !== 'Bearish') ||
    (fNorm.direction !== 'Bullish' && fNorm.direction !== 'Bearish')
  ) {
    return null;
  }

  if (swingRelation === 'main_trend' && fNorm.direction !== sNorm.direction) {
    return `Review interpretation: Fractal (${fNorm.direction}) opposes Swing (${sNorm.direction}), which usually reads as Pullback rather than Main Trend.`;
  }

  if (swingRelation === 'pullback' && fNorm.direction === sNorm.direction) {
    return `Review interpretation: Fractal (${fNorm.direction}) matches Swing (${sNorm.direction}), which usually aligns with Main Trend rather than Pullback.`;
  }

  return null;
}

export function buildStructureFocusTableRows(
  timeframes: Partial<Record<TimeframeId, TimeframeData>> & Record<string, TimeframeData>,
  focusTimeframes: TimeframeId[],
  config?: Pick<StructureFocusConfig, 'referenceHtf' | 'confirmationLtf' | 'entryTf'>
): StructureFocusTableRow[] {
  const refHtf = config?.referenceHtf || '4H';
  const setupTf = config?.confirmationLtf === '' ? '' : config?.confirmationLtf || '15M';
  const entryTf = config?.entryTf || '';

  return focusTimeframes.map((tf) => {
    const tfd = timeframes?.[tf];
    const sNorm = normalizeStructureDirectionAndConfirmation(
      tfd?.swing?.direction,
      tfd?.swing?.confirmation
    );
    const iNorm = normalizeStructureDirectionAndConfirmation(
      tfd?.internal?.direction,
      tfd?.internal?.confirmation
    );
    const fNorm = normalizeStructureDirectionAndConfirmation(
      tfd?.fractal?.direction,
      tfd?.fractal?.confirmation
    );
    const swingRelation =
      tfd?.fractal?.swingRelation === 'pullback' || tfd?.fractal?.swingRelation === 'main_trend'
        ? tfd.fractal.swingRelation
        : '';
    const interpretation = (tfd?.fractal?.interpretation || '').trim();
    const contradictionNotice = checkFractalSwingContradiction(
      sNorm.direction,
      fNorm.direction,
      swingRelation
    );

    const confirmations = [sNorm.confirmation, iNorm.confirmation, fNorm.confirmation];
    const directions = [sNorm.direction, iNorm.direction, fNorm.direction];
    const anyRecorded = confirmations.some(Boolean) || directions.some(Boolean);
    const anyWaiting = confirmations.includes('Waiting');
    const swingConfirmed = sNorm.confirmation === 'Confirmed';
    const internalConfirmed = iNorm.confirmation === 'Confirmed';
    const fractalConfirmed = fNorm.confirmation === 'Confirmed';
    const allRecordedConfirmed =
      anyRecorded &&
      confirmations.every((c, idx) => !directions[idx] || c === 'Confirmed') &&
      (swingConfirmed || internalConfirmed || fractalConfirmed);

    let confirmationSummary: StructureFocusTableRow['confirmationSummary'];
    if (!anyRecorded) {
      confirmationSummary = { label: 'Not assessed', tone: 'none' };
    } else if (anyWaiting) {
      confirmationSummary = { label: 'Waiting', tone: 'waiting' };
    } else if (allRecordedConfirmed) {
      confirmationSummary = { label: 'Confirmed', tone: 'confirmed' };
    } else if (swingConfirmed || internalConfirmed || fractalConfirmed) {
      confirmationSummary = { label: 'Partial confirmed', tone: 'partial' };
    } else {
      confirmationSummary = { label: 'Not confirmed', tone: 'none' };
    }

    return {
      timeframe: tf,
      label: getTimeframeDisplayLabel(tf),
      isReferenceHtf: tf === refHtf,
      isConfirmationLtf: Boolean(setupTf && tf === setupTf),
      isEntryTf: Boolean(entryTf && tf === entryTf),
      swing: {
        direction: sNorm.direction,
        confirmation: sNorm.confirmation,
      },
      internal: {
        direction: iNorm.direction,
        confirmation: iNorm.confirmation,
      },
      fractal: {
        direction: fNorm.direction,
        confirmation: fNorm.confirmation,
        swingRelation,
        interpretation,
        contradictionNotice,
      },
      confirmationSummary,
    };
  });
}

function hasOpposingThenAlignedEventOrder(
  events: StructureEvent[] | undefined,
  targetDir: 'Bullish' | 'Bearish'
): boolean {
  if (!Array.isArray(events) || events.length < 2) return false;
  const oppDir = targetDir === 'Bullish' ? 'Bearish' : 'Bullish';
  const latest = events[0];
  if (!latest || latest.direction !== targetDir) return false;

  for (let i = 1; i < events.length; i++) {
    const earlier = events[i];
    if (!earlier || earlier.direction !== oppDir) continue;
    if (
      typeof latest.timestamp === 'number' &&
      typeof earlier.timestamp === 'number'
    ) {
      if (earlier.timestamp < latest.timestamp) return true;
    } else {
      return true;
    }
  }
  return false;
}

function hasPriorOpposingToAlignedTransition(
  tfd: TimeframeData | undefined,
  targetDir: 'Bullish' | 'Bearish'
): boolean {
  if (!tfd) return false;
  return (
    hasOpposingThenAlignedEventOrder(tfd.internal?.history, targetDir) ||
    hasOpposingThenAlignedEventOrder(tfd.fractal?.history, targetDir) ||
    hasOpposingThenAlignedEventOrder(tfd.swing?.history, targetDir)
  );
}

function hasConfirmedSwingMssShift(
  tfd: TimeframeData | undefined,
  targetDir: 'Bullish' | 'Bearish'
): boolean {
  const sNorm = normalizeStructureDirectionAndConfirmation(
    tfd?.swing?.direction,
    tfd?.swing?.confirmation
  );
  if (sNorm.direction !== targetDir || sNorm.confirmation !== 'Confirmed') return false;
  const latest = tfd?.swing?.history?.[0];
  return Boolean(latest && latest.type === 'MSS' && latest.direction === targetDir);
}

function formatLayerStatus(
  dir: StructureDirection,
  conf: StructureConfirmation
): string {
  if (!dir) return conf === 'Waiting' ? 'Waiting' : 'not recorded';
  return `${dir}${conf ? ` (${conf})` : ''}`;
}

function buildWithinTimeframeHierarchyText(
  tfLabel: string,
  tfd?: TimeframeData | null
): string {
  const s = normalizeStructureDirectionAndConfirmation(tfd?.swing?.direction, tfd?.swing?.confirmation);
  const i = normalizeStructureDirectionAndConfirmation(tfd?.internal?.direction, tfd?.internal?.confirmation);
  const f = normalizeStructureDirectionAndConfirmation(tfd?.fractal?.direction, tfd?.fractal?.confirmation);
  const rel =
    tfd?.fractal?.swingRelation === 'pullback' || tfd?.fractal?.swingRelation === 'main_trend'
      ? tfd.fractal.swingRelation
      : '';
  const contradiction = checkFractalSwingContradiction(s.direction, f.direction, rel);

  if (!s.direction && !i.direction && !f.direction) {
    return `Record Swing, Internal, and Fractal (CHoCH) on ${tfLabel} to separate larger Swing intent from Internal and Fractal pullbacks.`;
  }

  const relText =
    rel === 'main_trend' ? ' (marked Main Trend vs Swing)' : rel === 'pullback' ? ' (marked Pullback vs Swing)' : '';

  if (s.direction === 'Bullish' || s.direction === 'Bearish') {
    const opp = s.direction === 'Bullish' ? 'Bearish' : 'Bullish';

    if (i.direction === opp) {
      let base = `Within ${tfLabel}, ${s.direction} Swing (${s.confirmation || 'status unset'}) with ${i.direction} Internal movement (${i.confirmation || 'status unset'}) — pullback context inside ${tfLabel}, not a Swing shift without a candle-close MSS.`;
      if (f.direction === s.direction) {
        base += ` ${tfLabel} Fractal (CHoCH) is ${formatLayerStatus(f.direction, f.confirmation)}, against the current Internal direction${relText}.`;
        if (rel === 'main_trend') {
          base += ` Points with ${tfLabel} Swing, though not proof the pullback has completed.`;
        }
      } else if (f.direction === opp) {
        base += ` ${tfLabel} Fractal (CHoCH) is ${formatLayerStatus(f.direction, f.confirmation)}, continuing with the Internal pullback against ${s.direction} Swing${relText}.`;
      } else if (f.direction === 'Neutral') {
        base += ` ${tfLabel} Fractal (CHoCH) is Neutral${f.confirmation ? ` (${f.confirmation})` : ''}.`;
      }
      if (contradiction) {
        base += ` ${contradiction}`;
      }
      return base;
    }

    if (i.direction === s.direction) {
      let base = `Within ${tfLabel}, Swing (${s.confirmation || 'status unset'}) and Internal (${i.confirmation || 'status unset'}) both lean ${s.direction}.`;
      if (f.direction === opp) {
        base += ` ${tfLabel} Fractal (CHoCH) is ${formatLayerStatus(f.direction, f.confirmation)}, opposing both Swing and Internal as early pullback structure${relText}.`;
      } else if (f.direction === s.direction) {
        base += ` ${tfLabel} Fractal (CHoCH) also leans ${formatLayerStatus(f.direction, f.confirmation)}${relText}.`;
      }
      if (contradiction) {
        base += ` ${contradiction}`;
      }
      return base;
    }

    // Internal unset or Neutral
    let base = `Within ${tfLabel}, Swing is ${formatLayerStatus(s.direction, s.confirmation)} and Internal is ${i.direction || 'not recorded yet'}.`;
    if (f.direction) {
      const vsSwing =
        f.direction === s.direction
          ? `aligning with ${s.direction} Swing`
          : f.direction === opp
          ? `opposing ${s.direction} Swing`
          : 'Neutral';
      base += ` Fractal (CHoCH) is ${formatLayerStatus(f.direction, f.confirmation)}, ${vsSwing}${relText}.`;
    }
    if (contradiction) {
      base += ` ${contradiction}`;
    }
    return base;
  }

  return `Within ${tfLabel}: Swing is ${s.direction || 'not recorded'}, Internal is ${formatLayerStatus(i.direction, i.confirmation)}, Fractal (CHoCH) is ${formatLayerStatus(f.direction, f.confirmation)}${relText}.`;
}

function tfHasOpposingLayer(
  tfd: TimeframeData | undefined,
  oppDir: 'Bullish' | 'Bearish'
): boolean {
  if (!tfd) return false;
  const s = normalizeStructureDirectionAndConfirmation(tfd.swing?.direction, tfd.swing?.confirmation);
  const i = normalizeStructureDirectionAndConfirmation(tfd.internal?.direction, tfd.internal?.confirmation);
  const f = normalizeStructureDirectionAndConfirmation(tfd.fractal?.direction, tfd.fractal?.confirmation);
  return s.direction === oppDir || i.direction === oppDir || f.direction === oppDir;
}

function tfHasWaitingRequiredLayer(tfd: TimeframeData | undefined): boolean {
  if (!tfd) return false;
  const s = normalizeStructureDirectionAndConfirmation(tfd.swing?.direction, tfd.swing?.confirmation);
  const i = normalizeStructureDirectionAndConfirmation(tfd.internal?.direction, tfd.internal?.confirmation);
  return s.confirmation === 'Waiting' || i.confirmation === 'Waiting';
}

export function buildStructureFocusExplanation(
  timeframes: Partial<Record<TimeframeId, TimeframeData>> & Record<string, TimeframeData>,
  rawConfig?: Partial<StructureFocusConfig> | null
): StructureFocusExplanation {
  const config = normalizeStructureFocusConfig(rawConfig, timeframes);
  const focusTfs = getSelectedFocusTimeframes(config);
  const htf = config.referenceHtf;
  const setup = config.confirmationLtf && config.confirmationLtf !== htf ? config.confirmationLtf : '';
  const entry = config.entryTf && config.entryTf !== htf && config.entryTf !== setup ? config.entryTf : '';

  const htfLabel = getTimeframeDisplayLabel(htf);
  const setupLabel = setup ? getTimeframeDisplayLabel(setup) : '';
  const entryLabel = entry ? getTimeframeDisplayLabel(entry) : '';

  const htfData = timeframes?.[htf];
  const setupData = setup ? timeframes?.[setup] : undefined;
  const entryData = entry ? timeframes?.[entry] : undefined;

  const htfSwing = normalizeStructureDirectionAndConfirmation(
    htfData?.swing?.direction,
    htfData?.swing?.confirmation
  );
  const htfInternal = normalizeStructureDirectionAndConfirmation(
    htfData?.internal?.direction,
    htfData?.internal?.confirmation
  );
  const htfFractal = normalizeStructureDirectionAndConfirmation(
    htfData?.fractal?.direction,
    htfData?.fractal?.confirmation
  );

  const setupSwing = normalizeStructureDirectionAndConfirmation(
    setupData?.swing?.direction,
    setupData?.swing?.confirmation
  );
  const setupInternal = normalizeStructureDirectionAndConfirmation(
    setupData?.internal?.direction,
    setupData?.internal?.confirmation
  );

  const entrySwing = normalizeStructureDirectionAndConfirmation(
    entryData?.swing?.direction,
    entryData?.swing?.confirmation
  );
  const entryInternal = normalizeStructureDirectionAndConfirmation(
    entryData?.internal?.direction,
    entryData?.internal?.confirmation
  );

  const hasSufficientData = Boolean(
    htfSwing.direction ||
      htfInternal.direction ||
      htfFractal.direction ||
      setupSwing.direction ||
      setupInternal.direction ||
      entrySwing.direction ||
      entryInternal.direction
  );

  const evaluatedSummary = focusTfs
    .map((tf) => `${getTimeframeDisplayLabel(tf)} (Swing, Internal, Fractal)`)
    .join(' · ');

  const withinTfSummary = buildWithinTimeframeHierarchyText(htfLabel, htfData);

  let crossTfSummary = setup
    ? `Compare ${htfLabel} Swing against ${setupLabel}${entryLabel ? ` and ${entryLabel}` : ''} iBOS/MSS/CHoCH so a ${htfLabel} pullback is not mistaken for a trend reversal.`
    : `Single-timeframe focus on ${htfLabel} — evaluating Swing, Internal, and Fractal (CHoCH) inside ${htfLabel}.`;
  let contextTag = 'Awaiting structure data';

  if (htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish') {
    const htfDir = htfSwing.direction;
    const oppDir = htfDir === 'Bullish' ? 'Bearish' : 'Bullish';
    const isHtfMssReversal = hasConfirmedSwingMssShift(htfData, htfDir);

    if (!setup && !entry) {
      // Single-timeframe focus context
      if (htfSwing.confirmation === 'Waiting') {
        contextTag = 'Waiting confirmation';
        crossTfSummary = `Single-timeframe focus on ${htfLabel}: Swing (${htfDir}) is Waiting for confirmation. Wait for a confirmed candle-close BOS or MSS on ${htfLabel}.`;
      } else if (htfInternal.direction === oppDir || htfFractal.direction === oppDir) {
        contextTag = 'Pullback context';
        crossTfSummary = `Single-timeframe focus on ${htfLabel}: Swing is ${htfDir} (${htfSwing.confirmation || 'status unset'}) while lower layers show ${oppDir} movement — treat as pullback context within ${htfLabel} rather than a Swing reversal.`;
      } else if (htfInternal.direction === htfDir && htfInternal.confirmation === 'Confirmed') {
        contextTag = `${htfDir} alignment`;
        const seqChanged = hasPriorOpposingToAlignedTransition(htfData, htfDir);
        crossTfSummary = seqChanged
          ? `Single-timeframe focus on ${htfLabel}: Swing and Internal have realigned ${htfDir} (Confirmed).`
          : `Single-timeframe focus on ${htfLabel}: Swing and Internal both currently point ${htfDir} (Confirmed).`;
      } else if (htfInternal.direction === htfDir) {
        contextTag = 'Confirmation pending';
        crossTfSummary = `Single-timeframe focus on ${htfLabel}: Swing and Internal lean ${htfDir}, while ${htfLabel} Internal confirmation is still ${htfInternal.confirmation || 'unconfirmed'}.`;
      } else {
        contextTag = `${htfLabel} ${htfDir.toLowerCase()}`;
        crossTfSummary = `Single-timeframe focus on ${htfLabel}: Swing is ${htfDir} (${htfSwing.confirmation || 'status unset'}). Record ${htfLabel} Internal and Fractal (CHoCH) to track pullbacks.`;
      }
    } else {
      // Multi-timeframe (HTF -> Setup -> Optional Entry)
      const activeConfirmTfs: Array<{ tf: TimeframeId; label: string; data: TimeframeData | undefined }> = [];
      if (setup) activeConfirmTfs.push({ tf: setup, label: setupLabel, data: setupData });
      if (entry) activeConfirmTfs.push({ tf: entry, label: entryLabel, data: entryData });

      const opposingConfirmLabels = activeConfirmTfs
        .filter((x) => tfHasOpposingLayer(x.data, oppDir))
        .map((x) => x.label);

      const waitingConfirmLabels = activeConfirmTfs
        .filter((x) => tfHasWaitingRequiredLayer(x.data))
        .map((x) => x.label);

      const primaryConfirm = activeConfirmTfs[0];
      const primaryInt = normalizeStructureDirectionAndConfirmation(
        primaryConfirm?.data?.internal?.direction,
        primaryConfirm?.data?.internal?.confirmation
      );
      const primarySw = normalizeStructureDirectionAndConfirmation(
        primaryConfirm?.data?.swing?.direction,
        primaryConfirm?.data?.swing?.confirmation
      );
      const entryInt = entry
        ? normalizeStructureDirectionAndConfirmation(
            entryData?.internal?.direction,
            entryData?.internal?.confirmation
          )
        : null;
      const entrySw = entry
        ? normalizeStructureDirectionAndConfirmation(
            entryData?.swing?.direction,
            entryData?.swing?.confirmation
          )
        : null;

      const allConfirmAlignedAndConfirmed = activeConfirmTfs.every((x) => {
        const xInt = normalizeStructureDirectionAndConfirmation(
          x.data?.internal?.direction,
          x.data?.internal?.confirmation
        );
        const xSw = normalizeStructureDirectionAndConfirmation(
          x.data?.swing?.direction,
          x.data?.swing?.confirmation
        );
        const internalOk = xInt.direction === htfDir && xInt.confirmation === 'Confirmed';
        const swingOk = !xSw.direction || (xSw.direction === htfDir && xSw.confirmation === 'Confirmed');
        return internalOk && swingOk;
      });

      if (htfSwing.confirmation === 'Waiting') {
        contextTag = 'Waiting confirmation';
        crossTfSummary = `${htfLabel} Swing (${htfDir}) is still Waiting for confirmation. Monitor ${activeConfirmTfs
          .map((x) => x.label)
          .join(' and ')} structure, but wait for a candle-close BOS or MSS on ${htfLabel} before treating direction as settled.`;
      } else if (opposingConfirmLabels.length > 0) {
        contextTag = 'Pullback context';
        const oppListStr = opposingConfirmLabels.join(' and ');
        crossTfSummary = `${htfLabel} Swing is ${htfDir}${
          htfSwing.confirmation ? ` (${htfSwing.confirmation})` : ''
        } while ${oppListStr} shows ${oppDir} movement — treat this as potential pullback context rather than an established reversal until ${oppListStr} confirms ${htfDir} alignment.`;
      } else if (allConfirmAlignedAndConfirmed && htfSwing.confirmation === 'Confirmed') {
        contextTag = `${htfDir} alignment`;
        const hadPriorReversal = activeConfirmTfs.some((x) =>
          hasPriorOpposingToAlignedTransition(x.data, htfDir)
        );
        const tfListStr = activeConfirmTfs.map((x) => x.label).join(' and ');
        if (isHtfMssReversal) {
          crossTfSummary = `${htfLabel} Swing has recorded a confirmed candle-close MSS (${htfDir}), and ${tfListStr} structure points Confirmed ${htfDir}. Verify price is at your planned area before acting.`;
        } else if (hadPriorReversal) {
          crossTfSummary = `${htfLabel} Swing (${htfDir}) and ${tfListStr} structure have realigned ${htfDir} (Confirmed). Confirm price is at your planned area before acting.`;
        } else {
          crossTfSummary = `${htfLabel} Swing (${htfDir}) and ${tfListStr} structure both currently point ${htfDir} (Confirmed). Confirm price is at your planned area before acting.`;
        }
      } else if (
        primaryInt.direction === htfDir ||
        primarySw.direction === htfDir ||
        entryInt?.direction === htfDir ||
        entrySw?.direction === htfDir
      ) {
        contextTag = 'Confirmation pending';
        const matchingConfirmLabels = activeConfirmTfs
          .filter((x) => {
            const xInt = normalizeStructureDirectionAndConfirmation(x.data?.internal?.direction);
            const xSw = normalizeStructureDirectionAndConfirmation(x.data?.swing?.direction);
            return xInt.direction === htfDir || xSw.direction === htfDir;
          })
          .map((x) => x.label);
        const unrecordedLabels = activeConfirmTfs
          .filter((x) => {
            const xInt = normalizeStructureDirectionAndConfirmation(x.data?.internal?.direction);
            const xSw = normalizeStructureDirectionAndConfirmation(x.data?.swing?.direction);
            return !xInt.direction && !xSw.direction;
          })
          .map((x) => x.label);
        const waitStr =
          waitingConfirmLabels.length > 0
            ? `${waitingConfirmLabels.join(' and ')} confirmation is still Waiting`
            : 'lower-timeframe confirmation is still Waiting or unconfirmed';
        const unrecordedSuffix =
          unrecordedLabels.length > 0 ? ` (${unrecordedLabels.join(' / ')} not recorded yet)` : '';
        crossTfSummary = `${htfLabel} Swing and ${matchingConfirmLabels.join(' / ')} point ${htfDir}, while ${waitStr}${unrecordedSuffix}.`;
      } else {
        contextTag = `${htfLabel} ${htfDir.toLowerCase()}`;
        const missingList = activeConfirmTfs.map((x) => x.label).join(' / ');
        crossTfSummary = `${htfLabel} Swing is ${htfDir}${
          htfSwing.confirmation ? ` (${htfSwing.confirmation})` : ''
        }. Record ${missingList} Internal/Swing structure to assess pullback vs alignment.`;
      }
    }
  } else if (htfSwing.direction === 'Neutral') {
    contextTag = 'Neutral HTF range';
    crossTfSummary = `${htfLabel} Swing is marked Neutral. Rely on confirmed boundaries or wait for a directional ${htfLabel} BOS/MSS.`;
  }

  return {
    scopeLabel: 'Focus alignment — selected timeframes',
    evaluatedSummary,
    withinTfSummary,
    crossTfSummary,
    contextTag,
    hasSufficientData,
  };
}

export function buildStructureFocusCollapsedSummary(data: AnalysisData): string {
  const config = normalizeStructureFocusConfig(data.focusConfig, data.timeframes);
  const htf = config.referenceHtf;
  const setup = config.confirmationLtf && config.confirmationLtf !== htf ? config.confirmationLtf : '';
  const entry = config.entryTf && config.entryTf !== htf && config.entryTf !== setup ? config.entryTf : '';

  const htfLabel = getTimeframeDisplayLabel(htf);
  const htfData = data.timeframes?.[htf];
  const htfSwing = normalizeStructureDirectionAndConfirmation(
    htfData?.swing?.direction,
    htfData?.swing?.confirmation
  );
  const htfInternal = normalizeStructureDirectionAndConfirmation(
    htfData?.internal?.direction,
    htfData?.internal?.confirmation
  );

  const setupData = setup ? data.timeframes?.[setup] : undefined;
  const setupInternal = normalizeStructureDirectionAndConfirmation(
    setupData?.internal?.direction,
    setupData?.internal?.confirmation
  );
  const setupSwing = normalizeStructureDirectionAndConfirmation(
    setupData?.swing?.direction,
    setupData?.swing?.confirmation
  );

  const entryData = entry ? data.timeframes?.[entry] : undefined;
  const entryInternal = normalizeStructureDirectionAndConfirmation(
    entryData?.internal?.direction,
    entryData?.internal?.confirmation
  );
  const entrySwing = normalizeStructureDirectionAndConfirmation(
    entryData?.swing?.direction,
    entryData?.swing?.confirmation
  );

  if (!htfSwing.direction) {
    return 'Structure Focus';
  }

  const dirText = htfSwing.direction.toLowerCase();
  if (htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish') {
    const oppDir = htfSwing.direction === 'Bullish' ? 'Bearish' : 'Bullish';
    if (
      htfInternal.direction === oppDir ||
      (setup && (setupInternal.direction === oppDir || setupSwing.direction === oppDir)) ||
      (entry && (entryInternal.direction === oppDir || entrySwing.direction === oppDir))
    ) {
      return `Structure Focus · ${htfLabel} ${dirText} · Pullback context`;
    }
    if (htfSwing.confirmation === 'Waiting') {
      return `Structure Focus · ${htfLabel} ${dirText} · Waiting confirmation`;
    }
    const primaryIntConfirmed = setup
      ? setupInternal.direction === htfSwing.direction && setupInternal.confirmation === 'Confirmed'
      : htfInternal.direction === htfSwing.direction && htfInternal.confirmation === 'Confirmed';
    const entryOk =
      !entry ||
      (entryInternal.direction === htfSwing.direction && entryInternal.confirmation === 'Confirmed');

    if (htfSwing.confirmation === 'Confirmed' && primaryIntConfirmed && entryOk) {
      return `Structure Focus · ${htfLabel} ${dirText} · Aligned`;
    }
    if (htfSwing.confirmation === 'Confirmed') {
      return `Structure Focus · ${htfLabel} ${dirText} · Confirmed`;
    }
  }

  return `Structure Focus · ${htfLabel} ${dirText}`;
}

function buildScenarioEvidenceKey(scenario: PlannedScenario): string {
  return [
    'scn',
    scenario.id || '',
    scenario.direction || '',
    (scenario.strategy || '').trim(),
    (scenario.description || '').trim(),
    (scenario.entryConditions || '').trim(),
    (scenario.invalidationConditions || '').trim(),
  ].join('|');
}

function buildLevelEvidenceKey(
  data: AnalysisData,
  focusTimeframes: TimeframeId[]
): { key: string; summary: string; detail: string; boundaries: string; hasArea: boolean } {
  const focusSet = new Set<TimeframeId>(focusTimeframes);
  const allSd = data.supplyDemandLevels || [];
  const matchingSd = allSd.filter((sd) => focusSet.has(sd.timeframe) && (sd.supply?.trim() || sd.demand?.trim()));
  const fallbackSd = matchingSd.length > 0 ? matchingSd : allSd.filter((sd) => sd.supply?.trim() || sd.demand?.trim());

  const locEntries: string[] = [];
  for (const tf of focusTimeframes) {
    const tfd = data.timeframes?.[tf];
    const loc = tfd?.priceLocation?.location || '';
    const range = (tfd?.priceLocation?.levelRange || '').trim();
    if (loc || range) {
      locEntries.push(`${getTimeframeDisplayLabel(tf)}: ${loc || 'Zone'}${range ? ` (${range})` : ''}`);
    }
    for (const sup of tfd?.supplyLevels || []) {
      if (sup.level?.trim()) locEntries.push(`${getTimeframeDisplayLabel(tf)} Supply ${sup.level.trim()}`);
    }
    for (const dem of tfd?.demandLevels || []) {
      if (dem.level?.trim()) locEntries.push(`${getTimeframeDisplayLabel(tf)} Demand ${dem.level.trim()}`);
    }
  }

  const sdSummaryParts = fallbackSd.map((sd) => {
    const parts: string[] = [];
    if (sd.demand?.trim()) parts.push(`Demand ${sd.demand.trim()}`);
    if (sd.supply?.trim()) parts.push(`Supply ${sd.supply.trim()}`);
    return `${getTimeframeDisplayLabel(sd.timeframe)} ${parts.join(' / ')}`;
  });

  const combined = [...sdSummaryParts, ...locEntries];
  if (combined.length === 0) {
    return {
      key: '',
      summary: 'No area recorded yet',
      detail: 'Link a Planned Scenario or record a Supply/Demand or Price Location zone below.',
      boundaries: 'Not recorded',
      hasArea: false,
    };
  }

  return {
    key: `lvl|${combined.join('|')}`,
    summary: combined.slice(0, 2).join(' · '),
    detail:
      combined.length > 2
        ? `${combined.slice(0, 2).join(' · ')} (+${combined.length - 2} more)`
        : combined.join(' · '),
    boundaries: combined.join(' · '),
    hasArea: true,
  };
}

export function computeLinkedAreaEvidence(
  data: AnalysisData,
  rawConfig?: Partial<StructureFocusConfig> | null
): LinkedAreaEvidence {
  const config = normalizeStructureFocusConfig(rawConfig, data.timeframes);
  const focusTfs = getSelectedFocusTimeframes(config);
  const htfLabel = getTimeframeDisplayLabel(config.referenceHtf);
  const setupLabel = config.confirmationLtf
    ? getTimeframeDisplayLabel(config.confirmationLtf)
    : htfLabel;
  const confirmTargetLabel = config.entryTf
    ? `${setupLabel} / ${getTimeframeDisplayLabel(config.entryTf)}`
    : setupLabel;

  const htfSwing = normalizeStructureDirectionAndConfirmation(
    data.timeframes?.[config.referenceHtf]?.swing?.direction,
    data.timeframes?.[config.referenceHtf]?.swing?.confirmation
  );
  const targetDirText =
    htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish'
      ? htfSwing.direction
      : 'HTF';

  const linkedScenario = config.linkedScenarioId
    ? (data.scenarios || []).find((s) => s.id === config.linkedScenarioId) || null
    : null;

  const fallbackLevels = buildLevelEvidenceKey(data, focusTfs);

  let sourceKind: LinkedAreaEvidence['sourceKind'] = 'none';
  let hasRecordedArea = false;
  let areaSummary = 'No area recorded yet';
  let areaDetail = 'Link a Planned Scenario or record a Supply/Demand or Price Location zone.';
  let zoneBoundaries = fallbackLevels.boundaries;
  let invalidationCondition = 'Not recorded';
  let currentKey = '';

  const scopeEvidenceKey = [
    data.pair || '',
    config.referenceHtf,
    config.confirmationLtf,
    config.entryTf || '',
    htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish'
      ? htfSwing.direction
      : '',
  ].join('|');

  if (linkedScenario) {
    sourceKind = 'scenario';
    currentKey = `${buildScenarioEvidenceKey(linkedScenario)}||${fallbackLevels.key}||${scopeEvidenceKey}`;
    const hasConditions = Boolean(
      (linkedScenario.entryConditions || '').trim() ||
        (linkedScenario.description || '').trim() ||
        (linkedScenario.strategy || '').trim() ||
        (linkedScenario.invalidationConditions || '').trim()
    );
    hasRecordedArea = hasConditions || fallbackLevels.hasArea;
    areaSummary = `${linkedScenario.label || 'Scenario'}${
      linkedScenario.direction ? ` · ${linkedScenario.direction}` : ''
    }${linkedScenario.strategy ? ` · ${linkedScenario.strategy}` : ''}`;
    areaDetail =
      (linkedScenario.entryConditions || '').trim() ||
      (linkedScenario.description || '').trim() ||
      (fallbackLevels.hasArea
        ? fallbackLevels.detail
        : 'Scenario linked — add entry area or zone details inside Planned Scenarios.');
    invalidationCondition =
      (linkedScenario.invalidationConditions || '').trim() || 'Not recorded';
    if (!fallbackLevels.hasArea && (linkedScenario.entryConditions || '').trim()) {
      zoneBoundaries = linkedScenario.entryConditions.trim();
    }
  } else if (fallbackLevels.hasArea) {
    sourceKind = 'levels';
    hasRecordedArea = true;
    currentKey = `${fallbackLevels.key}||${scopeEvidenceKey}`;
    areaSummary = fallbackLevels.summary;
    areaDetail = fallbackLevels.detail;
    zoneBoundaries = fallbackLevels.boundaries;
  }

  const areaCheckedManually = Boolean(config.areaCheckedManually);
  const areaCheckStale = Boolean(
    areaCheckedManually &&
      (!hasRecordedArea || !config.areaEvidenceKey || config.areaEvidenceKey !== currentKey)
  );
  const areaCheckedEffective = Boolean(
    hasRecordedArea && areaCheckedManually && !areaCheckStale
  );

  let locationStatusLabel = 'No area recorded yet';
  if (hasRecordedArea) {
    if (areaCheckStale) {
      locationStatusLabel = 'Planned area changed — re-confirm location';
    } else if (areaCheckedEffective) {
      locationStatusLabel = 'Location manually confirmed';
    } else {
      locationStatusLabel = 'Area recorded — location not confirmed';
    }
  }

  const htfIsDirConfirmed =
    (htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish') &&
    htfSwing.confirmation === 'Confirmed';
  const setupId = config.confirmationLtf && config.confirmationLtf !== config.referenceHtf ? config.confirmationLtf : '';
  const entryId =
    config.entryTf && config.entryTf !== config.referenceHtf && config.entryTf !== setupId
      ? config.entryTf
      : '';
  const targetDir = htfIsDirConfirmed ? htfSwing.direction : '';
  const checkTfIntConfirmed = (tfId: TimeframeId) => {
    if (!targetDir) return false;
    const norm = normalizeStructureDirectionAndConfirmation(
      data.timeframes?.[tfId]?.internal?.direction,
      data.timeframes?.[tfId]?.internal?.confirmation
    );
    return norm.direction === targetDir && norm.confirmation === 'Confirmed';
  };
  const allTargetIntConfirmed = Boolean(
    htfIsDirConfirmed &&
      (setupId ? checkTfIntConfirmed(setupId) : checkTfIntConfirmed(config.referenceHtf)) &&
      (!entryId || checkTfIntConfirmed(entryId))
  );
  const scenarioInv = Boolean(
    (linkedScenario && linkedScenario.validity === 'Invalid') || config.areaInvalidated
  );
  const scenarioNotReviewed = Boolean(linkedScenario && !scenarioInv && linkedScenario.validity !== 'Valid');

  const nextConfirmationCondition = !hasRecordedArea
    ? `Record or link a planned area, then confirm ${htfLabel} Swing and ${confirmTargetLabel} Internal confirmation.`
    : scenarioInv
    ? 'Setup marked Invalid — avoid entry unless setup conditions change.'
    : !areaCheckedEffective
    ? `Confirm price is at the planned area, then confirm/verify ${confirmTargetLabel} ${targetDirText} Internal confirmation (iBOS / MSS).`
    : allTargetIntConfirmed && scenarioNotReviewed
    ? `Mark ${linkedScenario?.label || 'linked scenario'} Valid after setup review.`
    : allTargetIntConfirmed
    ? `Planned area and ${confirmTargetLabel} ${targetDirText} Internal confirmation verified.`
    : `Wait for ${confirmTargetLabel} ${targetDirText} Internal confirmation (iBOS / MSS) at your planned area.`;

  return {
    hasRecordedArea,
    sourceKind,
    linkedScenario,
    areaSummary,
    areaDetail,
    zoneBoundaries,
    invalidationCondition,
    areaEvidenceKey: currentKey,
    areaCheckedManually,
    areaCheckedEffective,
    areaCheckStale,
    areaCheckedAt: config.areaCheckedAt,
    areaCheckedLabel: config.areaCheckedLabel,
    locationStatusLabel,
    nextConfirmationCondition,
  };
}

function scenarioMatchesDirection(
  scenario: PlannedScenario | null,
  dir: 'Bullish' | 'Bearish'
): boolean {
  if (!scenario || !scenario.direction) return true;
  if (scenario.direction === 'Buy') return dir === 'Bullish';
  if (scenario.direction === 'Sell') return dir === 'Bearish';
  return true;
}

function isScenarioInvalidated(scenario: PlannedScenario | null): boolean {
  if (!scenario) return false;
  if (scenario.validity === 'Invalid') return true;
  const anyScenario = scenario as unknown as Record<string, unknown>;
  if (anyScenario.isInvalid === true) return true;
  if (typeof anyScenario.status === 'string' && anyScenario.status.toLowerCase() === 'invalid') {
    return true;
  }
  return false;
}

export function evaluateAPlusStructureAlignment(
  data: AnalysisData,
  rawConfig?: Partial<StructureFocusConfig> | null
): APlusStructureEvaluation {
  const config = normalizeStructureFocusConfig(rawConfig, data.timeframes);
  const htf = config.referenceHtf;
  const setup = config.confirmationLtf && config.confirmationLtf !== htf ? config.confirmationLtf : '';
  const entry = config.entryTf && config.entryTf !== htf && config.entryTf !== setup ? config.entryTf : '';

  const htfLabel = getTimeframeDisplayLabel(htf);
  const setupLabel = setup ? getTimeframeDisplayLabel(setup) : '';
  const entryLabel = entry ? getTimeframeDisplayLabel(entry) : '';

  const htfData = data.timeframes?.[htf];
  const setupData = setup ? data.timeframes?.[setup] : undefined;
  const entryData = entry ? data.timeframes?.[entry] : undefined;

  const htfSwing = normalizeStructureDirectionAndConfirmation(
    htfData?.swing?.direction,
    htfData?.swing?.confirmation
  );
  const htfInternal = normalizeStructureDirectionAndConfirmation(
    htfData?.internal?.direction,
    htfData?.internal?.confirmation
  );
  const htfFractal = normalizeStructureDirectionAndConfirmation(
    htfData?.fractal?.direction,
    htfData?.fractal?.confirmation
  );

  const setupSwing = normalizeStructureDirectionAndConfirmation(
    setupData?.swing?.direction,
    setupData?.swing?.confirmation
  );
  const setupInternal = normalizeStructureDirectionAndConfirmation(
    setupData?.internal?.direction,
    setupData?.internal?.confirmation
  );

  const entrySwing = normalizeStructureDirectionAndConfirmation(
    entryData?.swing?.direction,
    entryData?.swing?.confirmation
  );
  const entryInternal = normalizeStructureDirectionAndConfirmation(
    entryData?.internal?.direction,
    entryData?.internal?.confirmation
  );

  const area = computeLinkedAreaEvidence(data, config);
  const invalidated =
    isScenarioInvalidated(area.linkedScenario) || Boolean(config.areaInvalidated);
  const linkedScenarioNotReviewed = Boolean(
    area.linkedScenario && !invalidated && area.linkedScenario.validity !== 'Valid'
  );

  const anyStructureRecorded = Boolean(
    htfSwing.direction ||
      htfSwing.confirmation ||
      htfInternal.direction ||
      htfInternal.confirmation ||
      htfFractal.direction ||
      htfFractal.confirmation ||
      setupSwing.direction ||
      setupSwing.confirmation ||
      setupInternal.direction ||
      setupInternal.confirmation ||
      entrySwing.direction ||
      entrySwing.confirmation ||
      entryInternal.direction ||
      entryInternal.confirmation
  );

  const htfDir: 'Bullish' | 'Bearish' | null =
    htfSwing.direction === 'Bullish' || htfSwing.direction === 'Bearish'
      ? htfSwing.direction
      : null;

  const htfConfirmed = Boolean(htfDir && htfSwing.confirmation === 'Confirmed');
  const scenarioDirectionCompatible = htfDir
    ? scenarioMatchesDirection(area.linkedScenario, htfDir)
    : false;

  // Confirmation structure gate adapts cleanly to 1-TF, 2-TF, or 3-TF focus
  let confirmGateLabel = `${htfLabel} Internal Confirmed in ${htfDir || 'Swing'} direction`;
  let confirmGatePassed = false;
  let confirmGateDetail = `${htfLabel} Internal not recorded`;

  if (setup) {
    confirmGateLabel = `${setupLabel}${entry ? ` & ${entryLabel}` : ''} Confirmed in ${htfDir || 'HTF'} direction`;
    const setupSwingOk = Boolean(
      htfDir && (!setupSwing.direction || (setupSwing.direction === htfDir && setupSwing.confirmation !== 'Waiting'))
    );
    const setupIntOk = Boolean(
      htfDir && setupInternal.direction === htfDir && setupInternal.confirmation === 'Confirmed'
    );
    const entryOk =
      !entry ||
      Boolean(
        htfDir &&
          entryInternal.direction === htfDir &&
          entryInternal.confirmation === 'Confirmed' &&
          (!entrySwing.direction || (entrySwing.direction === htfDir && entrySwing.confirmation !== 'Waiting'))
      );

    confirmGatePassed = Boolean(
      htfDir &&
        setupIntOk &&
        setupSwingOk &&
        entryOk &&
        (!area.linkedScenario || scenarioDirectionCompatible)
    );

    if (area.linkedScenario && htfDir && !scenarioDirectionCompatible) {
      confirmGateDetail = `Linked scenario direction (${area.linkedScenario.direction}) differs from ${htfLabel} (${htfDir})`;
    } else if (setupInternal.direction) {
      const entryPart = entry
        ? ` · ${entryLabel} Internal: ${entryInternal.direction || 'Unset'}${
            entryInternal.confirmation ? ` (${entryInternal.confirmation})` : ''
          }`
        : '';
      confirmGateDetail = `${setupLabel} Internal: ${setupInternal.direction} (${
        setupInternal.confirmation || 'status not set'
      })${
        setupSwing.direction
          ? ` · Swing: ${setupSwing.direction}${setupSwing.confirmation ? ` (${setupSwing.confirmation})` : ''}`
          : ''
      }${entryPart}`;
    } else {
      confirmGateDetail = `${setupLabel} Internal not recorded`;
    }
  } else if (entry) {
    confirmGateLabel = `${entryLabel} Internal Confirmed in ${htfDir || 'HTF'} direction`;
    const entrySwingOk = Boolean(
      htfDir && (!entrySwing.direction || (entrySwing.direction === htfDir && entrySwing.confirmation !== 'Waiting'))
    );
    const entryIntOk = Boolean(
      htfDir && entryInternal.direction === htfDir && entryInternal.confirmation === 'Confirmed'
    );
    confirmGatePassed = Boolean(
      htfDir &&
        entryIntOk &&
        entrySwingOk &&
        (!area.linkedScenario || scenarioDirectionCompatible)
    );
    confirmGateDetail =
      area.linkedScenario && htfDir && !scenarioDirectionCompatible
        ? `Linked scenario direction (${area.linkedScenario.direction}) differs from ${htfLabel} (${htfDir})`
        : entryInternal.direction
        ? `${entryLabel} Internal: ${entryInternal.direction} (${entryInternal.confirmation || 'status not set'})`
        : `${entryLabel} Internal not recorded`;
  } else {
    // Single-timeframe focus
    const htfIntOk = Boolean(
      htfDir && htfInternal.direction === htfDir && htfInternal.confirmation === 'Confirmed'
    );
    confirmGatePassed = Boolean(
      htfDir && htfIntOk && (!area.linkedScenario || scenarioDirectionCompatible)
    );
    confirmGateDetail =
      area.linkedScenario && htfDir && !scenarioDirectionCompatible
        ? `Linked scenario direction (${area.linkedScenario.direction}) differs from ${htfLabel} (${htfDir})`
        : htfInternal.direction
        ? `${htfLabel} Internal: ${htfInternal.direction} (${htfInternal.confirmation || 'status not set'})`
        : `${htfLabel} Internal not recorded`;
  }

  const structuresDirectionallyAligned = Boolean(
    htfConfirmed && scenarioDirectionCompatible && confirmGatePassed
  );

  const validityPassed = !invalidated && !linkedScenarioNotReviewed;
  const validityDetail = invalidated
    ? `${area.linkedScenario?.label || 'Linked setup'} is marked Invalid`
    : linkedScenarioNotReviewed
    ? `${area.linkedScenario?.label || 'Linked scenario'} validity is Not reviewed — mark Valid before A++ alignment`
    : area.linkedScenario
    ? `${area.linkedScenario.label || 'Linked scenario'} marked Valid`
    : 'No setup invalidation recorded';

  const gates: APlusChecklistGate[] = [
    {
      id: 'htf_swing',
      label: `${htfLabel} Swing directional & Confirmed`,
      passed: htfConfirmed,
      detail: htfDir
        ? `${htfSwing.direction} (${htfSwing.confirmation || 'status not set'})`
        : htfSwing.direction === 'Neutral'
        ? 'Neutral (no directional bias)'
        : 'Not recorded',
    },
    {
      id: 'planned_area',
      label: 'Price at planned area (manually verified)',
      passed: area.areaCheckedEffective,
      detail: area.areaCheckedEffective
        ? `${area.locationStatusLabel} · ${
            area.areaCheckedAt
              ? formatManualCheckTimestamp(area.areaCheckedAt)
              : area.areaCheckedLabel || 'Timestamp recorded'
          } (user check, not live price)`
        : area.locationStatusLabel,
    },
    {
      id: 'ltf_internal',
      label: confirmGateLabel,
      passed: confirmGatePassed,
      detail: confirmGateDetail,
    },
    {
      id: 'validity',
      label: 'Setup valid & no invalidation recorded',
      passed: validityPassed,
      detail: validityDetail,
    },
  ];

  const evaluatedScopeParts = [
    `${htfLabel} (HTF)`,
    setupLabel ? `${setupLabel} (Setup)` : null,
    entryLabel ? `${entryLabel} (Entry)` : null,
  ].filter(Boolean);
  const evaluatedScopeLabel =
    evaluatedScopeParts.length === 1
      ? `Focus scope: ${evaluatedScopeParts[0]} (Single TF) · independent of Overall Alignment`
      : `Focus scope: ${evaluatedScopeParts.join(' → ')} · independent of Overall Alignment`;

  let state: APlusStructureAlignmentState = 'Waiting for alignment';
  let resultDir: 'Bullish' | 'Bearish' | null = null;

  if (invalidated) {
    state = 'Setup invalidated';
  } else if (!anyStructureRecorded && !area.hasRecordedArea && !area.linkedScenario) {
    state = 'Not assessed';
  } else if (!htfConfirmed || (area.linkedScenario && !scenarioDirectionCompatible)) {
    state = 'Waiting for alignment';
  } else if (area.areaCheckedEffective && structuresDirectionallyAligned && validityPassed) {
    state =
      htfDir === 'Bullish'
        ? 'A++ Structure Alignment — Bullish'
        : 'A++ Structure Alignment — Bearish';
    resultDir = htfDir;
  } else if (area.areaCheckedEffective && (!structuresDirectionallyAligned || !validityPassed)) {
    state = 'At planned area — confirmation pending';
  } else if (!area.areaCheckedEffective && structuresDirectionallyAligned) {
    state = 'Aligned — area not confirmed';
    resultDir = htfDir;
  } else {
    state = 'Waiting for alignment';
  }

  return {
    state,
    direction: resultDir,
    isAPlus:
      state === 'A++ Structure Alignment — Bullish' ||
      state === 'A++ Structure Alignment — Bearish',
    evaluatedScopeLabel,
    gates,
  };
}
