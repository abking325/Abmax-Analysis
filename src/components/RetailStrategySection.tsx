import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Edit2,
  Trash2,
  Eye,
  Upload,
  Image as ImageIcon,
  Search,
  ChevronDown,
  ChevronUp,
  Check,
  X,
} from 'lucide-react';
import {
  ALL_TIMEFRAME_ORDER,
  CHART_PATTERN_PRESETS,
  PlannedScenario,
  RETAIL_INDICATOR_PRESETS,
  RetailStrategyEntry,
  RetailStrategyEntryType,
  StrategySnapshot,
  TIMEFRAME_ORDER,
  TimeframeId,
  TradingPair,
  getTimeframeDisplayLabel,
} from '../types/journal';
import { compressImageFile } from '../utils/analysisUtils';
import { deleteImage, saveImage } from '../services/db';
import { StrategySelector } from './StrategySelector';

interface RetailStrategySectionProps {
  entries: RetailStrategyEntry[];
  pair: TradingPair;
  enabledTimeframes: TimeframeId[];
  scenarios?: PlannedScenario[];
  onChange: (updated: RetailStrategyEntry[]) => void;
  onViewImage?: (imageId: string, title: string) => void;
  userId?: string | null;
  showExplanations?: boolean;
}

interface RetailDraftState {
  type: RetailStrategyEntryType;
  timeframe: TimeframeId;
  presetKey: string;
  title: string;
  interpretation: 'Bullish' | 'Bearish' | 'Neutral' | '';
  observationStatus: string;
  notes: string;
  chartImageId?: string;
  relatedScenarioId: string;
  strategyId?: string;
  strategyName: string;
  strategySnapshot?: StrategySnapshot;
  // Chart pattern optional fields
  necklineOrTrigger: string;
  keyZoneOrBoundary: string;
  breakoutStatus: string;
  volumeOrConfirmation: string;
  targetOrInvalidationNotes: string;
  // Indicator optional fields
  configuration: string;
  recordedValue: string;
  signalOrCondition: string;
  observationTimestamp: string;
}

const createEmptyDraft = (
  type: RetailStrategyEntryType,
  defaultTf: TimeframeId
): RetailDraftState => {
  const defaultPreset: string =
    type === 'chart_pattern' ? CHART_PATTERN_PRESETS[0] : RETAIL_INDICATOR_PRESETS[0];
  return {
    type,
    timeframe: defaultTf,
    presetKey: defaultPreset,
    title: defaultPreset === 'Custom' ? '' : defaultPreset,
    interpretation: '',
    observationStatus: '',
    notes: '',
    chartImageId: undefined,
    relatedScenarioId: '',
    strategyId: undefined,
    strategyName: '',
    strategySnapshot: undefined,
    necklineOrTrigger: '',
    keyZoneOrBoundary: '',
    breakoutStatus: '',
    volumeOrConfirmation: '',
    targetOrInvalidationNotes: '',
    configuration: '',
    recordedValue: '',
    signalOrCondition: '',
    observationTimestamp: '',
  };
};

const draftFromEntry = (entry: RetailStrategyEntry): RetailDraftState => ({
  type: entry.type,
  timeframe: entry.timeframe || '4H',
  presetKey: entry.presetKey || 'Custom',
  title: entry.title || '',
  interpretation: entry.interpretation || '',
  observationStatus: entry.observationStatus || '',
  notes: entry.notes || '',
  chartImageId: entry.chartImageId,
  relatedScenarioId: entry.relatedScenarioId || '',
  strategyId: entry.strategyId,
  strategyName: entry.strategySnapshot?.name || '',
  strategySnapshot: entry.strategySnapshot,
  necklineOrTrigger: entry.necklineOrTrigger || '',
  keyZoneOrBoundary: entry.keyZoneOrBoundary || '',
  breakoutStatus: entry.breakoutStatus || '',
  volumeOrConfirmation: entry.volumeOrConfirmation || '',
  targetOrInvalidationNotes: entry.targetOrInvalidationNotes || '',
  configuration: entry.configuration || '',
  recordedValue: entry.recordedValue || '',
  signalOrCondition: entry.signalOrCondition || '',
  observationTimestamp: entry.observationTimestamp || '',
});

export const RetailStrategySection: React.FC<RetailStrategySectionProps> = ({
  entries,
  pair,
  enabledTimeframes,
  scenarios = [],
  onChange,
  onViewImage,
  userId,
  showExplanations = false,
}) => {
  const defaultTf: TimeframeId = useMemo(() => {
    if (enabledTimeframes.includes('4H')) return '4H';
    if (enabledTimeframes.includes('1H')) return '1H';
    return enabledTimeframes[0] || TIMEFRAME_ORDER[3] || '4H';
  }, [enabledTimeframes]);

  const selectableTimeframes = useMemo(() => {
    const set = new Set<TimeframeId>(
      enabledTimeframes && enabledTimeframes.length > 0 ? enabledTimeframes : TIMEFRAME_ORDER
    );
    for (const entry of entries) {
      if (entry.timeframe) set.add(entry.timeframe);
    }
    return ALL_TIMEFRAME_ORDER.filter((tf) => set.has(tf));
  }, [enabledTimeframes, entries]);

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [editorMode, setEditorMode] = useState<'closed' | 'add' | 'edit'>('closed');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draft, setDraft] = useState<RetailDraftState>(() => createEmptyDraft('chart_pattern', defaultTf));
  const [presetSearch, setPresetSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const presetsList = useMemo(() => {
    const base =
      draft.type === 'chart_pattern'
        ? Array.from(CHART_PATTERN_PRESETS)
        : Array.from(RETAIL_INDICATOR_PRESETS);
    const q = presetSearch.trim().toLowerCase();
    if (!q) return base;
    const matched = base.filter((p) => p.toLowerCase().includes(q));
    return matched.includes('Custom') ? matched : [...matched, 'Custom'];
  }, [draft.type, presetSearch]);

  const handleOpenAdd = (type: RetailStrategyEntryType) => {
    setIsCollapsed(false);
    setEditorMode('add');
    setEditingEntryId(null);
    setPresetSearch('');
    setUploadError(null);
    setConfirmDeleteId(null);
    setDraft(createEmptyDraft(type, defaultTf));
  };

  const handleOpenEdit = (entry: RetailStrategyEntry) => {
    setIsCollapsed(false);
    setEditorMode('edit');
    setEditingEntryId(entry.id);
    setPresetSearch('');
    setUploadError(null);
    setConfirmDeleteId(null);
    setDraft(draftFromEntry(entry));
  };

  const handleCancelEditor = () => {
    setEditorMode('closed');
    setEditingEntryId(null);
    setPresetSearch('');
    setUploadError(null);
  };

  const handleTypeSwitch = (nextType: RetailStrategyEntryType) => {
    const nextDefaultPreset: string =
      nextType === 'chart_pattern' ? CHART_PATTERN_PRESETS[0] : RETAIL_INDICATOR_PRESETS[0];
    setPresetSearch('');
    setDraft((prev) => {
      const wasPrevPresetTitle = !prev.title.trim() || prev.title.trim() === prev.presetKey;
      return {
        ...prev,
        type: nextType,
        presetKey: nextDefaultPreset,
        title: wasPrevPresetTitle ? (nextDefaultPreset === 'Custom' ? '' : nextDefaultPreset) : prev.title,
      };
    });
  };

  const handlePresetChange = (presetKey: string) => {
    setDraft((prev) => {
      const wasPresetOrEmpty =
        !prev.title.trim() ||
        prev.title.trim() === prev.presetKey ||
        Array.from(CHART_PATTERN_PRESETS as readonly string[]).includes(prev.title.trim()) ||
        Array.from(RETAIL_INDICATOR_PRESETS as readonly string[]).includes(prev.title.trim());
      return {
        ...prev,
        presetKey,
        title:
          presetKey === 'Custom'
            ? wasPresetOrEmpty
              ? ''
              : prev.title
            : wasPresetOrEmpty
            ? presetKey
            : prev.title,
      };
    });
  };

  const handleAttachChartImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setIsUploadingImage(true);
    try {
      const dataUrl = await compressImageFile(file);
      if (draft.chartImageId) {
        await deleteImage(draft.chartImageId).catch(() => {});
      }
      const imgId = await saveImage(
        dataUrl,
        `Retail ${draft.type === 'chart_pattern' ? 'Pattern' : 'Indicator'} — ${draft.title || draft.presetKey}`
      );
      setDraft((prev) => ({ ...prev, chartImageId: imgId }));
    } catch (err) {
      setUploadError((err as Error).message || 'Could not process image file.');
    } finally {
      setIsUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveChartImage = async () => {
    if (draft.chartImageId) {
      await deleteImage(draft.chartImageId).catch(() => {});
    }
    setDraft((prev) => ({ ...prev, chartImageId: undefined }));
  };

  const handleSaveEntry = () => {
    const now = Date.now();
    const resolvedTitle =
      draft.title.trim() ||
      (draft.presetKey && draft.presetKey !== 'Custom'
        ? draft.presetKey
        : draft.type === 'chart_pattern'
        ? 'Chart Pattern Observation'
        : 'Indicator Observation');

    const basePayload: Omit<RetailStrategyEntry, 'id' | 'createdAt'> = {
      type: draft.type,
      timeframe: draft.timeframe || defaultTf,
      instrument: pair || 'XAUUSD',
      title: resolvedTitle,
      presetKey: draft.presetKey || 'Custom',
      interpretation: draft.interpretation,
      observationStatus: draft.observationStatus.trim() || undefined,
      notes: draft.notes.trim(),
      chartImageId: draft.chartImageId,
      relatedScenarioId: draft.relatedScenarioId || undefined,
      strategyId: draft.strategyId,
      strategySnapshot: draft.strategySnapshot,
      isSaved: true,
      updatedAt: now,
      ...(draft.type === 'chart_pattern'
        ? {
            necklineOrTrigger: draft.necklineOrTrigger.trim() || undefined,
            keyZoneOrBoundary: draft.keyZoneOrBoundary.trim() || undefined,
            breakoutStatus: draft.breakoutStatus.trim() || undefined,
            volumeOrConfirmation: draft.volumeOrConfirmation.trim() || undefined,
            targetOrInvalidationNotes: draft.targetOrInvalidationNotes.trim() || undefined,
            configuration: undefined,
            recordedValue: undefined,
            signalOrCondition: undefined,
            observationTimestamp: undefined,
          }
        : {
            configuration: draft.configuration.trim() || undefined,
            recordedValue: draft.recordedValue.trim() || undefined,
            signalOrCondition: draft.signalOrCondition.trim() || undefined,
            observationTimestamp: draft.observationTimestamp.trim() || undefined,
            necklineOrTrigger: undefined,
            keyZoneOrBoundary: undefined,
            breakoutStatus: undefined,
            volumeOrConfirmation: undefined,
            targetOrInvalidationNotes: undefined,
          }),
    };

    if (editorMode === 'edit' && editingEntryId) {
      const next = entries.map((item) =>
        item.id === editingEntryId
          ? {
              ...item,
              ...basePayload,
              id: item.id,
              createdAt: item.createdAt || now,
            }
          : item
      );
      onChange(next);
    } else {
      const created: RetailStrategyEntry = {
        ...basePayload,
        id: `rs_${now}_${Math.random().toString(36).substring(2, 7)}`,
        createdAt: now,
      };
      onChange([...entries, created]);
    }

    handleCancelEditor();
  };

  const handleConfirmDelete = async (entry: RetailStrategyEntry) => {
    if (entry.chartImageId) {
      await deleteImage(entry.chartImageId).catch(() => {});
    }
    onChange(entries.filter((e) => e.id !== entry.id));
    setConfirmDeleteId(null);
    if (editingEntryId === entry.id) {
      handleCancelEditor();
    }
  };

  const getScenarioLabelById = (scId?: string) => {
    if (!scId) return null;
    const found = scenarios.find((s) => s.id === scId);
    if (!found) return null;
    return `${found.label || 'Scenario'}${found.direction ? ` (${found.direction})` : ''}`;
  };

  return (
    <section
      aria-label="Retail Strategy"
      className="border border-app rounded-lg bg-app-main p-4 sm:p-5 mb-6 shadow-2xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => setIsCollapsed((c) => !c)}
          className="inline-flex items-center gap-2 text-left cursor-pointer group"
          aria-expanded={!isCollapsed}
        >
          <span className="p-1 rounded bg-app-secondary border border-app text-app-secondary group-hover:text-app-main transition-colors">
            {isCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold text-app-main uppercase tracking-wider">
                Retail Strategy
              </h3>
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-app-secondary border border-app text-app-secondary tabular-nums">
                {entries.length}
              </span>
            </div>
            {showExplanations && (
              <p className="text-[11px] text-app-secondary mt-0.5">
                Optional chart pattern and indicator observations. All values remain user-recorded or blank.
              </p>
            )}
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleOpenAdd('chart_pattern')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-950/40 rounded border border-emerald-500/30 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Chart Pattern
          </button>
          <button
            type="button"
            onClick={() => handleOpenAdd('indicator')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-app-main bg-app-secondary hover:bg-app-field rounded border border-app transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-theme" />
            Add Indicator
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="mt-4 space-y-3">
          {/* Saved Entries */}
          {entries.length === 0 && editorMode === 'closed' ? (
            <p className="text-xs text-app-secondary italic py-1.5">
              No chart pattern or indicator observations recorded. Use the buttons above to add one if your plan includes retail technical triggers.
            </p>
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry) => {
                const isDeleting = confirmDeleteId === entry.id;
                const linkedScenarioLabel = getScenarioLabelById(entry.relatedScenarioId);
                const interpBadgeClass =
                  entry.interpretation === 'Bullish'
                    ? 'bg-emerald-pale text-bullish border-emerald-500/30'
                    : entry.interpretation === 'Bearish'
                    ? 'bg-bearish-pale text-bearish border-rose-500/30'
                    : entry.interpretation === 'Neutral'
                    ? 'bg-slate-200 dark:bg-slate-800 text-app-main border-app'
                    : 'bg-app-field text-app-secondary border-app';

                return (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-lg bg-app-secondary/50 border border-app space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-app-main border border-app text-app-secondary">
                            {entry.type === 'chart_pattern' ? 'Chart Pattern' : 'Indicator'}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-app-main border border-app text-app-main">
                            {getTimeframeDisplayLabel(entry.timeframe)}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-app-field border border-app text-app-secondary">
                            {entry.instrument || pair}
                          </span>
                          {entry.interpretation && (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border ${interpBadgeClass}`}
                            >
                              {entry.interpretation}
                            </span>
                          )}
                          {entry.observationStatus && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-app-main border border-app text-app-secondary">
                              {entry.observationStatus}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-app-main">{entry.title}</div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {entry.chartImageId && onViewImage && (
                          <button
                            type="button"
                            onClick={() =>
                              onViewImage(
                                entry.chartImageId!,
                                `Retail ${entry.type === 'chart_pattern' ? 'Pattern' : 'Indicator'}: ${entry.title}`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-emerald-theme hover:bg-emerald-pale rounded transition-colors cursor-pointer"
                            title="View attached chart"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Chart</span>
                          </button>
                        )}
                        {!isDeleting ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(entry)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                              title="Edit observation"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(entry.id)}
                              className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                              title="Delete observation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 p-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded text-xs">
                            <span className="text-rose-700 dark:text-rose-300 text-xs">Remove?</span>
                            <button
                              type="button"
                              onClick={() => handleConfirmDelete(entry)}
                              className="px-2 py-0.5 bg-rose-600 text-white rounded text-xs font-bold cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 text-app-secondary hover:text-app-main text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Structured details */}
                    {entry.type === 'chart_pattern' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs text-app-secondary pt-1">
                        {entry.necklineOrTrigger && (
                          <div>
                            <span className="font-semibold text-app-main">Neckline / Trigger:</span>{' '}
                            <span className="font-mono tabular-nums">{entry.necklineOrTrigger}</span>
                          </div>
                        )}
                        {entry.keyZoneOrBoundary && (
                          <div>
                            <span className="font-semibold text-app-main">Key Zone:</span>{' '}
                            <span className="font-mono tabular-nums">{entry.keyZoneOrBoundary}</span>
                          </div>
                        )}
                        {entry.breakoutStatus && (
                          <div>
                            <span className="font-semibold text-app-main">Breakout:</span>{' '}
                            {entry.breakoutStatus}
                          </div>
                        )}
                        {entry.volumeOrConfirmation && (
                          <div>
                            <span className="font-semibold text-app-main">Confirmation:</span>{' '}
                            {entry.volumeOrConfirmation}
                          </div>
                        )}
                        {entry.targetOrInvalidationNotes && (
                          <div className="sm:col-span-2">
                            <span className="font-semibold text-app-main">Target / Invalidation:</span>{' '}
                            {entry.targetOrInvalidationNotes}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs text-app-secondary pt-1">
                        {entry.configuration && (
                          <div>
                            <span className="font-semibold text-app-main">Config:</span>{' '}
                            {entry.configuration}
                          </div>
                        )}
                        <div>
                          <span className="font-semibold text-app-main">Recorded Value:</span>{' '}
                          <span className="font-mono tabular-nums">
                            {entry.recordedValue || 'Not recorded'}
                          </span>
                        </div>
                        {entry.signalOrCondition && (
                          <div>
                            <span className="font-semibold text-app-main">Signal:</span>{' '}
                            {entry.signalOrCondition}
                          </div>
                        )}
                        {entry.observationTimestamp && (
                          <div>
                            <span className="font-semibold text-app-main">Observed:</span>{' '}
                            <span className="font-mono tabular-nums">{entry.observationTimestamp}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {(entry.strategySnapshot?.name || linkedScenarioLabel) && (
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-app-secondary pt-0.5">
                        {entry.strategySnapshot?.name && (
                          <span>
                            <strong className="text-app-main">Strategy:</strong> {entry.strategySnapshot.name}
                          </span>
                        )}
                        {linkedScenarioLabel && (
                          <span>
                            <strong className="text-app-main">Scenario:</strong> {linkedScenarioLabel}
                          </span>
                        )}
                      </div>
                    )}

                    {entry.notes && (
                      <p className="text-xs text-app-main/90 whitespace-pre-wrap leading-relaxed border-t border-app/60 pt-1.5">
                        {entry.notes}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Inline Add / Edit Form */}
          {editorMode !== 'closed' && (
            <div className="p-4 rounded-lg bg-emerald-50/25 dark:bg-emerald-950/20 border border-emerald-500/40 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app/60 pb-2.5">
                <span className="text-xs font-bold text-app-main uppercase tracking-wider">
                  {editorMode === 'edit' ? 'Edit Retail Observation' : 'New Retail Observation'}
                </span>
                <div className="inline-flex rounded border border-app bg-app-main p-0.5">
                  <button
                    type="button"
                    onClick={() => handleTypeSwitch('chart_pattern')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                      draft.type === 'chart_pattern'
                        ? 'bg-emerald-theme text-white'
                        : 'text-app-secondary hover:text-app-main'
                    }`}
                  >
                    Chart Pattern
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTypeSwitch('indicator')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                      draft.type === 'indicator'
                        ? 'bg-emerald-theme text-white'
                        : 'text-app-secondary hover:text-app-main'
                    }`}
                  >
                    Indicator
                  </button>
                </div>
              </div>

              {/* Preset filter + Preset selector + Timeframe + Interpretation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                    Preset ({draft.type === 'chart_pattern' ? 'Chart Patterns' : 'Indicators'})
                  </label>
                  <div className="relative mb-1.5">
                    <Search className="w-3 h-3 text-app-secondary absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={presetSearch}
                      onChange={(e) => setPresetSearch(e.target.value)}
                      placeholder="Filter presets..."
                      className="w-full pl-7 pr-2 py-1 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <select
                    value={draft.presetKey}
                    onChange={(e) => handlePresetChange(e.target.value)}
                    aria-label="Retail Preset"
                    className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 cursor-pointer"
                  >
                    {presetsList.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                    Title / Observation Label
                  </label>
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                    placeholder={
                      draft.type === 'chart_pattern' ? 'e.g., 4H Bullish Flag' : 'e.g., 1H RSI Divergence'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                  />
                  <div className="mt-1.5 text-[10px] text-app-secondary">
                    Instrument: <strong className="text-app-main">{pair}</strong>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                    Timeframe
                  </label>
                  <select
                    value={draft.timeframe}
                    onChange={(e) => setDraft((p) => ({ ...p, timeframe: e.target.value as TimeframeId }))}
                    aria-label="Retail Timeframe"
                    className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 cursor-pointer"
                  >
                    {selectableTimeframes.map((tf) => (
                      <option key={tf} value={tf}>
                        {getTimeframeDisplayLabel(tf)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Interpretation
                    </label>
                    <select
                      value={draft.interpretation}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          interpretation: e.target.value as RetailDraftState['interpretation'],
                        }))
                      }
                      aria-label="Retail Interpretation"
                      className="w-full px-2 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 cursor-pointer"
                    >
                      <option value="">Not set</option>
                      <option value="Bullish">Bullish</option>
                      <option value="Bearish">Bearish</option>
                      <option value="Neutral">Neutral</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Status
                    </label>
                    <input
                      type="text"
                      value={draft.observationStatus}
                      onChange={(e) => setDraft((p) => ({ ...p, observationStatus: e.target.value }))}
                      placeholder="Forming / Valid"
                      className="w-full px-2 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {/* Type-specific structured fields */}
              {draft.type === 'chart_pattern' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Neckline / Trigger
                    </label>
                    <input
                      type="text"
                      value={draft.necklineOrTrigger}
                      onChange={(e) => setDraft((p) => ({ ...p, necklineOrTrigger: e.target.value }))}
                      placeholder="e.g., 2652.50 break & close"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Key Zone / Boundary
                    </label>
                    <input
                      type="text"
                      value={draft.keyZoneOrBoundary}
                      onChange={(e) => setDraft((p) => ({ ...p, keyZoneOrBoundary: e.target.value }))}
                      placeholder="e.g., 2640.00 - 2644.00"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Breakout Status
                    </label>
                    <input
                      type="text"
                      value={draft.breakoutStatus}
                      onChange={(e) => setDraft((p) => ({ ...p, breakoutStatus: e.target.value }))}
                      placeholder="e.g., Awaiting retest"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Volume / Confirmation
                    </label>
                    <input
                      type="text"
                      value={draft.volumeOrConfirmation}
                      onChange={(e) => setDraft((p) => ({ ...p, volumeOrConfirmation: e.target.value }))}
                      placeholder="e.g., Rising volume on impulse"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Target / Invalidation Notes
                    </label>
                    <input
                      type="text"
                      value={draft.targetOrInvalidationNotes}
                      onChange={(e) => setDraft((p) => ({ ...p, targetOrInvalidationNotes: e.target.value }))}
                      placeholder="Measured move or invalidation boundary"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Configuration / Settings
                    </label>
                    <input
                      type="text"
                      value={draft.configuration}
                      onChange={(e) => setDraft((p) => ({ ...p, configuration: e.target.value }))}
                      placeholder="e.g., RSI (14, Close)"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Recorded Value
                    </label>
                    <input
                      type="text"
                      value={draft.recordedValue}
                      onChange={(e) => setDraft((p) => ({ ...p, recordedValue: e.target.value }))}
                      placeholder="Not recorded (enter observed reading)"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Signal / Condition
                    </label>
                    <input
                      type="text"
                      value={draft.signalOrCondition}
                      onChange={(e) => setDraft((p) => ({ ...p, signalOrCondition: e.target.value }))}
                      placeholder="e.g., Bullish hidden divergence"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                      Observation Time
                    </label>
                    <input
                      type="text"
                      value={draft.observationTimestamp}
                      onChange={(e) => setDraft((p) => ({ ...p, observationTimestamp: e.target.value }))}
                      placeholder="e.g., 09:30 NY"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                    />
                  </div>
                </div>
              )}

              {/* Optional Strategy Link, Scenario Link, Chart Image */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <StrategySelector
                    compact
                    label="Linked Strategy (Optional)"
                    strategyId={draft.strategyId}
                    strategy={draft.strategyName}
                    strategySnapshot={draft.strategySnapshot}
                    userId={userId}
                    onChange={(sel) =>
                      setDraft((p) => ({
                        ...p,
                        strategyId: sel.strategyId,
                        strategyName: sel.strategy,
                        strategySnapshot: sel.strategySnapshot,
                      }))
                    }
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-app-secondary mb-1.5">
                    Related Scenario (Optional)
                  </label>
                  <select
                    value={draft.relatedScenarioId}
                    onChange={(e) => setDraft((p) => ({ ...p, relatedScenarioId: e.target.value }))}
                    aria-label="Related Scenario"
                    className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 cursor-pointer"
                  >
                    <option value="">None linked</option>
                    {scenarios.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.label || 'Scenario'}
                        {sc.direction ? ` (${sc.direction})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-app-secondary mb-1.5">
                    Chart Image (Optional)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAttachChartImage}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isUploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-app-field border border-app hover:bg-app-main rounded text-app-main transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-theme" />
                      {isUploadingImage ? 'Compressing...' : draft.chartImageId ? 'Replace Image' : 'Attach Chart'}
                    </button>
                    {draft.chartImageId && (
                      <>
                        {onViewImage && (
                          <button
                            type="button"
                            onClick={() =>
                              onViewImage(
                                draft.chartImageId!,
                                `Retail ${draft.type === 'chart_pattern' ? 'Pattern' : 'Indicator'}: ${draft.title || draft.presetKey}`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-emerald-theme bg-emerald-pale rounded border border-emerald-500/30 cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleRemoveChartImage}
                          className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                          title="Remove attached image"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                  {uploadError && <p className="text-[11px] text-rose-600 mt-1">{uploadError}</p>}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-[10px] font-bold uppercase text-app-secondary mb-1">
                  Observation Notes
                </label>
                <textarea
                  rows={2}
                  spellCheck
                  value={draft.notes}
                  onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Context, confluence, or trigger criteria for this retail observation..."
                  className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCancelEditor}
                  className="px-3 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEntry}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {editorMode === 'edit' ? 'Save Changes' : 'Add Observation'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
