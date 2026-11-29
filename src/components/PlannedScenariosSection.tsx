import React, { useRef, useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  Check,
  Edit2,
  Radio,
  X,
  TrendingUp,
  Link2,
} from 'lucide-react';
import {
  normalizeScenarioMeta,
  PlannedScenario,
  RecordedTrade,
  RetailStrategyEntry,
  SCENARIO_GRADE_OPTIONS,
  ScenarioDisplayView,
  ScenarioExecution,
  ScenarioGrade,
  ScenarioSortMode,
  ScenarioValidity,
  TradeOutcome,
} from '../types/journal';
import { deepClone, sortScenariosByPreference } from '../utils/analysisUtils';
import { ImageAttachmentManager } from './ImageAttachmentManager';
import { ImageViewerModal } from './ImageViewerModal';
import { StrategySelector } from './StrategySelector';

interface PlannedScenariosSectionProps {
  scenarios: PlannedScenario[];
  onChange: (scenarios: PlannedScenario[]) => void;
  onSaveScenario?: (scenarioId: string) => Promise<void>;
  onCopyToLive?: (scenario: PlannedScenario) => Promise<void> | void;
  initialExpandedMap?: Record<string, boolean>;
  onExpandedMapChange?: (map: Record<string, boolean>) => void;
  userId?: string | null;
  scenarioView?: ScenarioDisplayView;
  scenarioSortMode?: ScenarioSortMode;
  trades?: RecordedTrade[];
  retailStrategies?: RetailStrategyEntry[];
  showExplanations?: boolean;
  onTakenScenario?: (scenario: PlannedScenario) => void;
  onViewScenarioTrades?: (scenario: PlannedScenario, linkedTrades: RecordedTrade[]) => void;
  onUpdateScenarioOutcome?: (scenarioId: string, outcome: TradeOutcome) => Promise<void> | void;
}

const VALIDITY_CHOICES: ScenarioValidity[] = ['Not reviewed', 'Valid', 'Invalid'];
const EXECUTION_CHOICES: ScenarioExecution[] = ['Waiting', 'Taken', 'Missed'];
const OUTCOME_CHOICES: TradeOutcome[] = ['Open', 'Win', 'Loss', 'Break-even'];

export const PlannedScenariosSection: React.FC<PlannedScenariosSectionProps> = ({
  scenarios = [],
  onChange,
  onSaveScenario,
  onCopyToLive,
  initialExpandedMap,
  onExpandedMapChange,
  userId,
  scenarioView = 'classic',
  scenarioSortMode = 'number',
  trades = [],
  retailStrategies = [],
  showExplanations = false,
  onTakenScenario,
  onViewScenarioTrades,
  onUpdateScenarioOutcome,
}) => {
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null);
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>(() => initialExpandedMap || {});
  const [moreDetailsMap, setMoreDetailsMap] = useState<Record<string, boolean>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [copiedLiveId, setCopiedLiveId] = useState<string | null>(null);
  const [activeViewerImage, setActiveViewerImage] = useState<{ url: string; title: string } | null>(
    null
  );
  // Isolated editable copies so live scenario edits never mutate saved scenarios until Save is pressed
  const [editingDrafts, setEditingDrafts] = useState<Record<string, PlannedScenario>>({});
  const [activeNewScenarioId, setActiveNewScenarioId] = useState<string | null>(null);
  const editingOriginalsRef = useRef<Record<string, PlannedScenario>>({});
  const newlyCreatedIdsRef = useRef<Set<string>>(new Set());
  const scenarioCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const scrollToScenarioCard = (id: string) => {
    if (typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = scenarioCardRefs.current[id];
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = el.querySelector<HTMLElement>('select, input, textarea');
        focusable?.focus({ preventScroll: true });
      });
    });
  };

  const onExpandedMapChangeRef = useRef(onExpandedMapChange);
  useEffect(() => {
    onExpandedMapChangeRef.current = onExpandedMapChange;
  }, [onExpandedMapChange]);

  useEffect(() => {
    onExpandedMapChangeRef.current?.(expandedMap);
  }, [expandedMap]);

  const tradesByScenarioId = useMemo(() => {
    const map = new Map<string, RecordedTrade[]>();
    for (const tr of trades || []) {
      if (!tr || !tr.scenarioId) continue;
      const list = map.get(tr.scenarioId) || [];
      list.push(tr);
      map.set(tr.scenarioId, list);
    }
    return map;
  }, [trades]);

  const displayedScenarios = useMemo(() => {
    const sorted = sortScenariosByPreference(scenarios, scenarioSortMode);
    if (!activeNewScenarioId) return sorted;
    const pinnedNew = sorted.find((s) => s.id === activeNewScenarioId && !s.isSaved);
    if (!pinnedNew) return sorted;
    return [pinnedNew, ...sorted.filter((s) => s.id !== pinnedNew.id)];
  }, [scenarios, scenarioSortMode, activeNewScenarioId]);

  const handleAddScenario = () => {
    const existingUnsavedNewId =
      activeNewScenarioId && scenarios.some((s) => s.id === activeNewScenarioId && !s.isSaved)
        ? activeNewScenarioId
        : scenarios.find((s) => !s.isSaved && newlyCreatedIdsRef.current.has(s.id))?.id || null;

    if (existingUnsavedNewId) {
      setActiveNewScenarioId(existingUnsavedNewId);
      setExpandedMap((prev) => ({ ...prev, [existingUnsavedNewId]: true }));
      scrollToScenarioCard(existingUnsavedNewId);
      return;
    }

    const nextIndex = scenarios.length + 1;
    const now = Date.now();
    const newScenario: PlannedScenario = {
      id: `scn_${now}_${Math.random().toString(36).substring(2, 9)}`,
      label: `Scenario ${nextIndex}`,
      grade: '',
      validity: 'Not reviewed',
      executionStatus: 'Waiting',
      strategy: '',
      direction: '',
      description: '',
      entryConditions: '',
      invalidationConditions: '',
      images: [],
      isSaved: false,
      isInvalid: false,
      status: 'Active',
      createdAt: now,
      updatedAt: now,
    };
    newlyCreatedIdsRef.current.add(newScenario.id);
    setActiveNewScenarioId(newScenario.id);
    editingOriginalsRef.current[newScenario.id] = deepClone(newScenario);
    setEditingDrafts((prev) => ({ ...prev, [newScenario.id]: deepClone(newScenario) }));
    onChange([...scenarios, newScenario]);
    setExpandedMap((prev) => ({ ...prev, [newScenario.id]: true }));
    scrollToScenarioCard(newScenario.id);
  };

  const handleEditScenario = (id: string) => {
    const target = scenarios.find((s) => s.id === id);
    if (!target) return;
    editingOriginalsRef.current[id] = deepClone(target);
    setEditingDrafts((prev) => ({ ...prev, [id]: deepClone(target) }));
    setCancelConfirmId(null);
    setDeleteConfirmId(null);
    setExpandedMap((prev) => ({ ...prev, [id]: true }));
  };

  const handleUpdateDraftOrScenario = (id: string, updates: Partial<PlannedScenario>) => {
    if (editingDrafts[id]) {
      setEditingDrafts((prev) => ({
        ...prev,
        [id]: {
          ...prev[id],
          ...updates,
          updatedAt: Date.now(),
        },
      }));
      return;
    }
    const updated = scenarios.map((s) => {
      if (s.id === id) {
        return {
          ...s,
          ...updates,
          updatedAt: Date.now(),
        };
      }
      return s;
    });
    onChange(updated);
  };

  const handleValidityChange = (scenarioId: string, nextValidity: ScenarioValidity) => {
    handleUpdateDraftOrScenario(scenarioId, {
      validity: nextValidity,
      isInvalid: nextValidity === 'Invalid',
      status: nextValidity === 'Invalid' ? 'Invalid' : 'Active',
    });
  };

  const handleExecutionClick = (scenario: PlannedScenario, nextExec: ScenarioExecution) => {
    if (nextExec === 'Taken') {
      const linked = tradesByScenarioId.get(scenario.id) || [];
      if (linked.length > 0) {
        onViewScenarioTrades?.(scenario, linked);
        return;
      }
      // Taken is strictly gated behind Record Trade completion
      onTakenScenario?.(scenario);
      return;
    }
    handleUpdateDraftOrScenario(scenario.id, {
      executionStatus: nextExec,
    });
  };

  const isScenarioDraftDirty = (id: string): boolean => {
    const draft = editingDrafts[id];
    const orig = editingOriginalsRef.current[id];
    if (!draft || !orig) return false;
    const stripMeta = (s: PlannedScenario) => ({
      ...s,
      updatedAt: 0,
      isSaved: undefined,
    });
    return JSON.stringify(stripMeta(draft)) !== JSON.stringify(stripMeta(orig));
  };

  const executeCancelEdit = (id: string) => {
    const isNew = newlyCreatedIdsRef.current.has(id);
    const orig = editingOriginalsRef.current[id];
    setCancelConfirmId(null);
    setEditingDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    delete editingOriginalsRef.current[id];
    newlyCreatedIdsRef.current.delete(id);
    setActiveNewScenarioId((prev) => (prev === id ? null : prev));

    if (isNew) {
      const filtered = scenarios.filter((s) => s.id !== id).map((s, idx) => ({
        ...s,
        label: `Scenario ${idx + 1}`,
      }));
      onChange(filtered);
      return;
    }

    if (orig) {
      const restored = scenarios.map((s) => (s.id === id ? deepClone(orig) : s));
      onChange(restored);
      setExpandedMap((prev) => ({ ...prev, [id]: false }));
    } else {
      setExpandedMap((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleRequestCancelEdit = (id: string) => {
    if (isScenarioDraftDirty(id)) {
      setCancelConfirmId(id);
      return;
    }
    executeCancelEdit(id);
  };

  const handleRemoveScenario = (id: string) => {
    setEditingDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    delete editingOriginalsRef.current[id];
    newlyCreatedIdsRef.current.delete(id);
    setActiveNewScenarioId((prev) => (prev === id ? null : prev));
    const filtered = scenarios.filter((s) => s.id !== id);
    const renumbered = filtered.map((s, idx) => ({
      ...s,
      label: `Scenario ${idx + 1}`,
    }));
    onChange(renumbered);
    setDeleteConfirmId(null);
    setCancelConfirmId(null);
  };

  const toggleExpand = (id: string) => {
    const target = scenarios.find((s) => s.id === id);
    const currentlyExpanded = expandedMap[id] !== false && (!target?.isSaved || Boolean(editingDrafts[id]));
    if (currentlyExpanded && editingDrafts[id]) {
      handleRequestCancelEdit(id);
      return;
    }
    setExpandedMap((prev) => ({
      ...prev,
      [id]: prev[id] === undefined ? false : !prev[id],
    }));
  };

  const handleSaveIndividualScenario = async (scenarioId: string) => {
    const activeVersion = editingDrafts[scenarioId] || scenarios.find((s) => s.id === scenarioId);
    if (!activeVersion) return;

    const cardEl = scenarioCardRefs.current[scenarioId];
    const topBefore = cardEl?.getBoundingClientRect().top ?? null;

    setSavingId(scenarioId);
    try {
      const committed: PlannedScenario = {
        ...deepClone(activeVersion),
        isSaved: true,
        updatedAt: Date.now(),
      };
      const updatedList = scenarios.map((s) => (s.id === scenarioId ? committed : s));
      onChange(updatedList);

      setEditingDrafts((prev) => {
        const next = { ...prev };
        delete next[scenarioId];
        return next;
      });
      delete editingOriginalsRef.current[scenarioId];
      newlyCreatedIdsRef.current.delete(scenarioId);
      setActiveNewScenarioId((prev) => (prev === scenarioId ? null : prev));
      setCancelConfirmId(null);

      if (onSaveScenario) {
        await onSaveScenario(scenarioId);
      }

      setExpandedMap((prev) => ({ ...prev, [scenarioId]: false }));

      if (topBefore !== null) {
        const wasAboveViewport = topBefore < 0;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (cardEl) {
              if (wasAboveViewport) {
                cardEl.scrollIntoView({ block: 'nearest', behavior: 'instant' });
              } else {
                const diff = cardEl.getBoundingClientRect().top - topBefore;
                if (Math.abs(diff) > 1) {
                  window.scrollBy({ top: diff, behavior: 'instant' });
                }
              }
            }
          });
        });
      }
    } catch (e) {
      console.error('Failed to save scenario', e);
    } finally {
      setSavingId(null);
    }
  };

  const handleCopyScenarioLive = async (scenario: PlannedScenario) => {
    if (!onCopyToLive) return;
    await onCopyToLive(deepClone(scenario));
    setCopiedLiveId(scenario.id);
    setTimeout(() => {
      setCopiedLiveId((prev) => (prev === scenario.id ? null : prev));
    }, 2500);
  };

  const isMinimalView = scenarioView === 'minimal';
  const isDeskView = scenarioView === 'trading_desk';

  return (
    <div
      className={`rounded-lg bg-app-main p-4 sm:p-5 mb-6 shadow-2xs ${
        isDeskView ? 'border-2 border-slate-300 dark:border-slate-700' : 'border border-app'
      }`}
    >
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <div>
          <div className="text-xs font-bold text-app-main uppercase tracking-wider flex items-center gap-2 flex-wrap">
            <span>Planned Scenarios</span>
            {scenarios.length > 0 && (
              <span className="text-[11px] font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                {scenarios.length} {scenarios.length === 1 ? 'scenario' : 'scenarios'}
              </span>
            )}
            {scenarioSortMode === 'grade_desc' && scenarios.length > 1 && (
              <span className="text-[10px] font-medium text-app-secondary">
                Sorted by grade
              </span>
            )}
          </div>
          {!isMinimalView && showExplanations && (
            <p className="text-[11px] text-app-secondary mt-0.5">
              Pre-define strategic execution rules, grade setups, track validity, and log executions cleanly.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleAddScenario}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-2xs transition-colors shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Scenario
        </button>
      </div>

      {displayedScenarios.length === 0 ? (
        <div className="p-4 rounded border border-dashed border-app bg-app-secondary/30 text-center">
          <p className="text-xs text-app-secondary">
            No planned scenarios added yet. Click &ldquo;Add Scenario&rdquo; to outline your setup playbook.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5 mt-3">
          {displayedScenarios.map((parentScenario, index) => {
            const draftScenario = editingDrafts[parentScenario.id];
            const scenario = draftScenario || parentScenario;
            const isEditingCard = Boolean(draftScenario);
            const isExpanded =
              isEditingCard || (expandedMap[parentScenario.id] !== false && !parentScenario.isSaved);
            const isDeleting = deleteConfirmId === parentScenario.id;
            const isConfirmingCancel = cancelConfirmId === parentScenario.id;
            const linkedTrades = tradesByScenarioId.get(parentScenario.id) || [];
            const meta = normalizeScenarioMeta(scenario, linkedTrades.length);
            const isInvalid = meta.validity === 'Invalid';
            const isValid = meta.validity === 'Valid';
            const showMoreDetails = Boolean(moreDetailsMap[parentScenario.id]);
            const primaryTrade = linkedTrades[0];
            const effectiveOutcome = primaryTrade?.outcome || '';

            const deskDirectionBorder =
              isDeskView && scenario.direction === 'Buy'
                ? 'border-emerald-500/60'
                : isDeskView && scenario.direction === 'Sell'
                  ? 'border-rose-500/60'
                  : 'border-app';

            return (
              <div
                key={parentScenario.id}
                ref={(el) => {
                  scenarioCardRefs.current[parentScenario.id] = el;
                }}
                className={`relative rounded-md overflow-hidden transition-all ${
                  isDeskView
                    ? `border-2 ${deskDirectionBorder} bg-app-main shadow-sm`
                    : `border ${
                        isInvalid
                          ? 'border-rose-300 dark:border-rose-900/70 bg-rose-50/20 dark:bg-rose-950/10'
                          : 'border-app bg-app-secondary/30'
                      }`
                }`}
              >
                {/* Saved Invalid Card Bold Red Diagonal X Overlay (pointer-events-none so actions remain interactive) */}
                {parentScenario.isSaved && !isEditingCard && isInvalid && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 w-full h-full z-10 opacity-20"
                  >
                    <line
                      x1="4"
                      y1="4"
                      x2="96"
                      y2="96"
                      stroke="#dc2626"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                    <line
                      x1="96"
                      y1="4"
                      x2="4"
                      y2="96"
                      stroke="#dc2626"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                  </svg>
                )}

                {/* Header bar of the scenario card */}
                <div
                  className={`relative z-20 flex items-center justify-between px-3.5 py-2.5 border-b ${
                    isDeskView
                      ? 'bg-slate-900 text-white border-slate-800'
                      : 'bg-app-secondary/60 border-app/60'
                  }`}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-xs font-bold ${isDeskView ? 'tracking-wide uppercase text-white' : 'text-app-main'}`}>
                      {scenario.label || `Scenario ${index + 1}`}
                    </span>

                    {/* Scenario Grade Badge */}
                    {meta.grade && (
                      <span
                        className={`text-[10px] font-mono font-extrabold px-2 py-0.5 rounded border ${
                          isDeskView
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                        }`}
                        title={`Setup Grade: ${meta.grade}`}
                      >
                        {meta.grade}
                      </span>
                    )}

                    {/* Direction badge */}
                    {scenario.direction && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${
                          scenario.direction === 'Buy'
                            ? isDeskView
                              ? 'bg-emerald-500 text-white border-emerald-400'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                            : isDeskView
                              ? 'bg-rose-500 text-white border-rose-400'
                              : 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-700'
                        }`}
                      >
                        {scenario.direction}
                      </span>
                    )}

                    {/* Validity Visual Indicator */}
                    {isValid && (
                      <span
                        aria-label="Valid"
                        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700"
                      >
                        <Check className="w-3 h-3" /> Valid
                      </span>
                    )}
                    {isInvalid && (
                      <span
                        aria-label="Invalid"
                        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700"
                      >
                        <X className="w-3 h-3" /> Invalid
                      </span>
                    )}

                    {/* Linked Trades Badge (always visible even if scenario becomes Invalid) */}
                    {linkedTrades.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onViewScenarioTrades?.(parentScenario, linkedTrades)}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800 hover:opacity-90 cursor-pointer"
                        title="View recorded trade linked to this scenario"
                      >
                        <Link2 className="w-2.5 h-2.5" />
                        <span>
                          {linkedTrades.length} Linked {linkedTrades.length === 1 ? 'Trade' : 'Trades'}
                        </span>
                      </button>
                    )}

                    {scenario.strategy && !isDeskView && (
                      <span className="text-[11px] text-app-secondary truncate max-w-[180px]">
                        ({scenario.strategy})
                      </span>
                    )}

                    {parentScenario.isSaved && !isEditingCard && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-theme bg-emerald-pale px-2 py-0.5 rounded">
                        <Check className="w-2.5 h-2.5" /> Saved
                      </span>
                    )}

                    {isEditingCard && (
                      <span className="text-[10px] font-semibold text-amber-theme bg-amber-100 dark:bg-amber-950/40 px-2 py-0.5 rounded">
                        Editing
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {onCopyToLive && !isEditingCard && (
                      <button
                        type="button"
                        onClick={() => handleCopyScenarioLive(parentScenario)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                          isDeskView
                            ? 'text-emerald-300 hover:bg-slate-800'
                            : 'text-emerald-theme hover:bg-emerald-pale'
                        }`}
                        title="Copy scenario independently into Live workspace"
                      >
                        <Radio className="w-3 h-3" />
                        <span>{copiedLiveId === parentScenario.id ? 'Copied to Live' : 'Copy into Live'}</span>
                      </button>
                    )}

                    {isDeleting ? (
                      <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/40 p-1 rounded border border-rose-200 dark:border-rose-800 text-[11px]">
                        <span className="text-rose-700 dark:text-rose-300">Remove?</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveScenario(parentScenario.id)}
                          className="px-2 py-0.5 bg-rose-600 text-white rounded font-medium text-[10px] cursor-pointer"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          className="px-1.5 py-0.5 text-app-secondary hover:text-app-main text-[10px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(parentScenario.id)}
                        className="p-1.5 text-app-secondary hover:text-rose-500 rounded transition-colors cursor-pointer"
                        title="Remove scenario"
                        aria-label={`Remove ${scenario.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleExpand(parentScenario.id)}
                      className="p-1.5 text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
                      title={isExpanded ? 'Collapse' : 'Expand'}
                      aria-label={isExpanded ? 'Collapse scenario' : 'Expand scenario'}
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Collapsed Compact Summary (when saved & not editing) */}
                {!isExpanded && (
                  <div className="relative z-20 p-3 bg-app-main/95 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-app-secondary">
                      <span>
                        <strong className="text-app-main font-semibold">Direction:</strong>{' '}
                        {parentScenario.direction || '—'}
                      </span>
                      {meta.grade && (
                        <span>
                          <strong className="text-app-main font-semibold">Grade:</strong>{' '}
                          <span className="font-mono font-bold text-app-main">{meta.grade}</span>
                        </span>
                      )}
                      {parentScenario.strategy && (
                        <span>
                          <strong className="text-app-main font-semibold">Strategy:</strong>{' '}
                          {parentScenario.strategy}
                        </span>
                      )}
                      {isValid && (
                        <span>
                          <strong className="text-app-main font-semibold">Execution:</strong>{' '}
                          {meta.executionStatus}
                        </span>
                      )}
                      {effectiveOutcome && (
                        <span>
                          <strong className="text-app-main font-semibold">Outcome:</strong>{' '}
                          {effectiveOutcome}
                        </span>
                      )}
                      {parentScenario.description && (
                        <span className="truncate max-w-xs text-app-secondary">
                          {parentScenario.description}
                        </span>
                      )}
                      {(parentScenario.images?.length || 0) > 0 && (
                        <span className="text-emerald-theme font-medium">
                          {parentScenario.images?.length}{' '}
                          {parentScenario.images?.length === 1 ? 'chart' : 'charts'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {isValid && onTakenScenario && linkedTrades.length === 0 && (
                        <button
                          type="button"
                          onClick={() => onTakenScenario(parentScenario)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold text-white bg-emerald-theme hover:bg-emerald-theme-hover rounded cursor-pointer"
                        >
                          <TrendingUp className="w-3 h-3" />
                          Take Trade
                        </button>
                      )}
                      {isInvalid && (
                        <button
                          type="button"
                          onClick={() => handleValidityChange(parentScenario.id, 'Valid')}
                          className="px-2.5 py-1.5 min-h-[34px] text-xs font-semibold text-emerald-theme bg-emerald-pale rounded border border-emerald-500/30 cursor-pointer"
                        >
                          Restore
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMap((prev) => ({
                            ...prev,
                            [parentScenario.id]: true,
                          }))
                        }
                        className="px-2.5 py-1.5 min-h-[34px] text-xs text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
                      >
                        View Details
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditScenario(parentScenario.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] text-xs font-medium text-emerald-theme bg-emerald-pale rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/30 transition-colors cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" /> Edit Scenario
                      </button>
                    </div>
                  </div>
                )}

                {/* Expanded Editor / Details Body */}
                {isExpanded && (
                  <div className="relative z-20 p-3.5 sm:p-4 space-y-3.5 bg-app-main/90">
                    {isConfirmingCancel && (
                      <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span className="text-amber-800 dark:text-amber-200 font-medium">
                          Discard unsaved edits to {scenario.label || 'this scenario'}?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCancelConfirmId(null)}
                            className="px-2.5 py-1 text-xs font-medium text-app-main bg-app-main border border-app rounded cursor-pointer"
                          >
                            Keep editing
                          </button>
                          <button
                            type="button"
                            onClick={() => executeCancelEdit(parentScenario.id)}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded cursor-pointer"
                          >
                            Discard changes
                          </button>
                        </div>
                      </div>
                    )}

                    {/* VIEW 2 — MINIMAL ORDERED FLOW */}
                    {isMinimalView ? (
                      <>
                        {/* 1. Scenario Number already in Header above -> 2. Strategy selector */}
                        <StrategySelector
                          userId={userId}
                          strategyId={scenario.strategyId}
                          retailStrategyId={scenario.retailStrategyId}
                          strategySourceType={scenario.strategySourceType}
                          strategy={scenario.strategy}
                          strategySnapshot={scenario.strategySnapshot}
                          retailStrategies={retailStrategies}
                          onChange={({ strategyId, retailStrategyId, strategySourceType, strategy, strategySnapshot }) =>
                            handleUpdateDraftOrScenario(parentScenario.id, {
                              strategyId,
                              retailStrategyId,
                              strategySourceType,
                              strategy,
                              strategySnapshot: strategySnapshot ? deepClone(strategySnapshot) : undefined,
                            })
                          }
                          hasExistingTargetContent={Boolean(
                            scenario.description.trim() ||
                              scenario.entryConditions.trim() ||
                              scenario.invalidationConditions.trim()
                          )}
                          onApplyStrategyRules={(selectedStrat, mode) => {
                            handleUpdateDraftOrScenario(parentScenario.id, {
                              description:
                                mode === 'replace'
                                  ? selectedStrat.description || scenario.description
                                  : scenario.description.trim() || selectedStrat.description || '',
                              entryConditions:
                                mode === 'replace'
                                  ? selectedStrat.entryRules || scenario.entryConditions
                                  : scenario.entryConditions.trim() || selectedStrat.entryRules || '',
                              invalidationConditions:
                                mode === 'replace'
                                  ? selectedStrat.invalidationConditions || scenario.invalidationConditions
                                  : scenario.invalidationConditions.trim() ||
                                    selectedStrat.invalidationConditions ||
                                    '',
                            });
                          }}
                        />

                        {/* 3. Grade & 4. Buy or Sell */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-app-secondary mb-1">
                              Grade (Optional)
                            </label>
                            <select
                              value={meta.grade}
                              onChange={(e) =>
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  grade: e.target.value as ScenarioGrade,
                                })
                              }
                              aria-label={`${scenario.label} grade`}
                              className="w-full px-3 py-2 text-xs font-mono bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                            >
                              <option value="">Ungraded</option>
                              {SCENARIO_GRADE_OPTIONS.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-app-secondary mb-1">
                              Buy or Sell
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftOrScenario(parentScenario.id, {
                                    direction: scenario.direction === 'Buy' ? '' : 'Buy',
                                  })
                                }
                                className={`px-3 py-2 min-h-[38px] text-xs font-semibold rounded border transition-colors cursor-pointer text-center ${
                                  scenario.direction === 'Buy'
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-app-field text-app-main border-app hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                                }`}
                              >
                                Buy
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftOrScenario(parentScenario.id, {
                                    direction: scenario.direction === 'Sell' ? '' : 'Sell',
                                  })
                                }
                                className={`px-3 py-2 min-h-[38px] text-xs font-semibold rounded border transition-colors cursor-pointer text-center ${
                                  scenario.direction === 'Sell'
                                    ? 'bg-rose-600 text-white border-rose-600'
                                    : 'bg-app-field text-app-main border-app hover:bg-rose-50 dark:hover:bg-rose-950/30'
                                }`}
                              >
                                Sell
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* 5. Generous Scenario Description */}
                        <div>
                          <label className="block text-xs font-medium text-app-secondary mb-1">
                            Scenario Description
                          </label>
                          <textarea
                            rows={5}
                            spellCheck
                            autoCorrect="on"
                            autoCapitalize="sentences"
                            value={scenario.description}
                            onChange={(e) =>
                              handleUpdateDraftOrScenario(parentScenario.id, {
                                description: e.target.value,
                              })
                            }
                            placeholder="Write your narrative and plan freely..."
                            className="w-full px-3 py-2.5 text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 resize-y leading-relaxed"
                          />
                        </div>

                        {/* 6. Add image */}
                        <div className="pt-1 border-t border-app/60">
                          <ImageAttachmentManager
                            attachments={scenario.images || []}
                            onChange={(imgs) =>
                              handleUpdateDraftOrScenario(parentScenario.id, { images: imgs })
                            }
                            onViewImage={(url, title) => setActiveViewerImage({ url, title })}
                            label="Add image"
                          />
                        </div>

                        {/* Expandable More details (Entry, Invalidation, Validity, Execution) */}
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setMoreDetailsMap((prev) => ({
                                ...prev,
                                [parentScenario.id]: !prev[parentScenario.id],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-theme bg-emerald-pale/60 border border-emerald-500/30 rounded cursor-pointer"
                          >
                            {showMoreDetails ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            <span>{showMoreDetails ? 'Hide more details' : 'More details'}</span>
                          </button>

                          {showMoreDetails && (
                            <div className="mt-3 space-y-3 p-3 rounded border border-app bg-app-secondary/30">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-xs font-medium text-app-secondary mb-1">
                                    Entry Conditions / Rules
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={scenario.entryConditions}
                                    onChange={(e) =>
                                      handleUpdateDraftOrScenario(parentScenario.id, {
                                        entryConditions: e.target.value,
                                      })
                                    }
                                    placeholder="Confirmation trigger..."
                                    className="w-full px-3 py-2 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 resize-y"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-medium text-app-secondary mb-1">
                                    Invalidation Conditions
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={scenario.invalidationConditions}
                                    onChange={(e) =>
                                      handleUpdateDraftOrScenario(parentScenario.id, {
                                        invalidationConditions: e.target.value,
                                      })
                                    }
                                    placeholder="Invalidation price/structure..."
                                    className="w-full px-3 py-2 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-rose-500 resize-y"
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      /* VIEW 1 — CLASSIC & VIEW 3 — TRADING DESK */
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div className="sm:col-span-2">
                            <StrategySelector
                              userId={userId}
                              strategyId={scenario.strategyId}
                              retailStrategyId={scenario.retailStrategyId}
                              strategySourceType={scenario.strategySourceType}
                              strategy={scenario.strategy}
                              strategySnapshot={scenario.strategySnapshot}
                              retailStrategies={retailStrategies}
                              onChange={({ strategyId, retailStrategyId, strategySourceType, strategy, strategySnapshot }) =>
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  strategyId,
                                  retailStrategyId,
                                  strategySourceType,
                                  strategy,
                                  strategySnapshot: strategySnapshot ? deepClone(strategySnapshot) : undefined,
                                })
                              }
                              hasExistingTargetContent={Boolean(
                                scenario.description.trim() ||
                                  scenario.entryConditions.trim() ||
                                  scenario.invalidationConditions.trim()
                              )}
                              onApplyStrategyRules={(selectedStrat, mode) => {
                                const nextDescription =
                                  mode === 'replace'
                                    ? selectedStrat.description || scenario.description
                                    : scenario.description.trim()
                                      ? scenario.description
                                      : selectedStrat.description || '';
                                const nextEntry =
                                  mode === 'replace'
                                    ? selectedStrat.entryRules || scenario.entryConditions
                                    : scenario.entryConditions.trim()
                                      ? scenario.entryConditions
                                      : selectedStrat.entryRules || '';
                                const nextInvalidation =
                                  mode === 'replace'
                                    ? selectedStrat.invalidationConditions || scenario.invalidationConditions
                                    : scenario.invalidationConditions.trim()
                                      ? scenario.invalidationConditions
                                      : selectedStrat.invalidationConditions || '';
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  description: nextDescription,
                                  entryConditions: nextEntry,
                                  invalidationConditions: nextInvalidation,
                                });
                              }}
                            />
                          </div>

                          {/* Grade selector */}
                          <div>
                            <label className="block text-xs font-medium text-app-secondary mb-1">
                              Grade
                            </label>
                            <select
                              value={meta.grade}
                              onChange={(e) =>
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  grade: e.target.value as ScenarioGrade,
                                })
                              }
                              aria-label={`${scenario.label} grade`}
                              className="w-full px-2.5 py-1.5 min-h-[38px] text-xs font-mono font-semibold bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                            >
                              <option value="">Ungraded</option>
                              {SCENARIO_GRADE_OPTIONS.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* Direction Selection */}
                          <div>
                            <label className="block text-xs font-medium text-app-secondary mb-1">
                              Direction
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftOrScenario(parentScenario.id, {
                                    direction: scenario.direction === 'Buy' ? '' : 'Buy',
                                  })
                                }
                                className={`px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded border transition-colors cursor-pointer text-center ${
                                  scenario.direction === 'Buy'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                    : 'bg-app-field text-app-main border-app hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                                }`}
                              >
                                Buy
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftOrScenario(parentScenario.id, {
                                    direction: scenario.direction === 'Sell' ? '' : 'Sell',
                                  })
                                }
                                className={`px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded border transition-colors cursor-pointer text-center ${
                                  scenario.direction === 'Sell'
                                    ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                                    : 'bg-app-field text-app-main border-app hover:bg-rose-50 dark:hover:bg-rose-950/30'
                                }`}
                              >
                                Sell
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Scenario Description */}
                        <div>
                          <label className="block text-xs font-medium text-app-secondary mb-1">
                            Scenario Description
                          </label>
                          <textarea
                            rows={isDeskView ? 3 : 2}
                            spellCheck
                            autoCorrect="on"
                            autoCapitalize="sentences"
                            value={scenario.description}
                            onChange={(e) =>
                              handleUpdateDraftOrScenario(parentScenario.id, {
                                description: e.target.value,
                              })
                            }
                            placeholder="Expected narrative and context: how price delivers into the POI..."
                            className="w-full px-3 py-2 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 resize-y"
                          />
                        </div>

                        {/* Two-column layout for Entry & Invalidation */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className={isDeskView ? 'p-2.5 rounded border border-emerald-500/30 bg-emerald-50/20 dark:bg-emerald-950/10' : ''}>
                            <label className="block text-xs font-semibold text-app-secondary mb-1">
                              Entry Conditions / Rules
                            </label>
                            <textarea
                              rows={2}
                              spellCheck
                              autoCorrect="on"
                              autoCapitalize="sentences"
                              value={scenario.entryConditions}
                              onChange={(e) =>
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  entryConditions: e.target.value,
                                })
                              }
                              placeholder="e.g. Wait for 5M displacement body close, limit order at 50% discount..."
                              className="w-full px-3 py-2 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 resize-y"
                            />
                          </div>

                          <div className={isDeskView ? 'p-2.5 rounded border border-rose-500/30 bg-rose-50/20 dark:bg-rose-950/10' : ''}>
                            <label className="block text-xs font-semibold text-app-secondary mb-1">
                              Invalidation Conditions
                            </label>
                            <textarea
                              rows={2}
                              spellCheck
                              autoCorrect="on"
                              autoCapitalize="sentences"
                              value={scenario.invalidationConditions}
                              onChange={(e) =>
                                handleUpdateDraftOrScenario(parentScenario.id, {
                                  invalidationConditions: e.target.value,
                                })
                              }
                              placeholder="e.g. Candle close below prior swing low, clean breach without rejection..."
                              className="w-full px-3 py-2 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-rose-500 resize-y"
                            />
                          </div>
                        </div>

                        {/* Scenario Setup Images & Markups */}
                        <div className="pt-2 border-t border-app/60">
                          <ImageAttachmentManager
                            attachments={scenario.images || []}
                            onChange={(imgs) =>
                              handleUpdateDraftOrScenario(parentScenario.id, { images: imgs })
                            }
                            onViewImage={(url, title) => setActiveViewerImage({ url, title })}
                            label="Scenario Setup Charts & Markups (HTF, POI, Entry Setup)"
                          />
                        </div>
                      </>
                    )}

                    {/* Validity, Execution & Outcome Status Panel (visible in all views; in minimal collapsed unless More Details or already set/saved) */}
                    {(!isMinimalView || showMoreDetails || isValid || isInvalid || linkedTrades.length > 0) && (
                      <div className="p-3 rounded border border-app bg-app-secondary/35 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                            1. Setup Validity
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {VALIDITY_CHOICES.map((val) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => handleValidityChange(parentScenario.id, val)}
                                className={`px-2.5 py-1 min-h-[34px] text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                                  meta.validity === val
                                    ? val === 'Valid'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : val === 'Invalid'
                                        ? 'bg-rose-600 text-white border-rose-600'
                                        : 'bg-slate-600 text-white border-slate-600'
                                    : 'bg-app-field text-app-main border-app hover:bg-app-secondary'
                                }`}
                              >
                                {val}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Execution revealed ONLY when Validity === 'Valid' */}
                        {isValid && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-app/60">
                            <div>
                              <span className="text-[11px] font-bold uppercase tracking-wider text-app-secondary block">
                                2. Execution
                              </span>
                              {linkedTrades.length === 0 && onTakenScenario && (
                                <span className="text-[10px] text-app-secondary">
                                  &ldquo;Taken&rdquo; requires completing Record Trade
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {EXECUTION_CHOICES.map((exec) => {
                                const isActive = meta.executionStatus === exec;
                                const canTriggerTaken = exec === 'Taken' && Boolean(onTakenScenario || onViewScenarioTrades);
                                return (
                                  <button
                                    key={exec}
                                    type="button"
                                    disabled={exec === 'Taken' && !canTriggerTaken}
                                    onClick={() => handleExecutionClick(scenario, exec)}
                                    title={
                                      exec === 'Taken'
                                        ? linkedTrades.length > 0
                                          ? 'Open linked recorded trade'
                                          : 'Open Record Trade to mark as Taken'
                                        : undefined
                                    }
                                    className={`px-2.5 py-1 min-h-[34px] text-[11px] font-semibold rounded border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                      isActive
                                        ? exec === 'Taken'
                                          ? 'bg-emerald-600 text-white border-emerald-600'
                                          : exec === 'Missed'
                                            ? 'bg-amber-600 text-white border-amber-600'
                                            : 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-app-field text-app-main border-app hover:bg-app-secondary'
                                    }`}
                                  >
                                    {exec === 'Taken' && linkedTrades.length === 0 ? 'Taken (Record Trade)' : exec}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Outcome shown when Taken / linked trade exists (synced to authoritative trade) */}
                        {(meta.executionStatus === 'Taken' || linkedTrades.length > 0) && primaryTrade && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-app/60">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                              3. Authoritative Trade Outcome
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {OUTCOME_CHOICES.map((out) => (
                                <button
                                  key={out}
                                  type="button"
                                  disabled={!onUpdateScenarioOutcome}
                                  onClick={() => onUpdateScenarioOutcome?.(parentScenario.id, out)}
                                  className={`px-2.5 py-1 min-h-[34px] text-[11px] font-semibold rounded border transition-colors cursor-pointer disabled:opacity-50 ${
                                    primaryTrade.outcome === out
                                      ? out === 'Win'
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : out === 'Loss'
                                          ? 'bg-rose-600 text-white border-rose-600'
                                          : out === 'Break-even'
                                            ? 'bg-amber-600 text-white border-amber-600'
                                            : 'bg-blue-600 text-white border-blue-600'
                                      : 'bg-app-field text-app-main border-app hover:bg-app-secondary'
                                  }`}
                                >
                                  {out}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Action buttons inside scenario */}
                    <div className="pt-3 border-t border-app/60 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveIndividualScenario(parentScenario.id)}
                          disabled={savingId === parentScenario.id}
                          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {savingId === parentScenario.id ? 'Saving Scenario...' : 'Save Scenario'}
                        </button>

                        {isEditingCard ? (
                          <button
                            type="button"
                            onClick={() => handleRequestCancelEdit(parentScenario.id)}
                            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-app-secondary bg-app-field hover:bg-slate-200 dark:hover:bg-slate-800 border border-app rounded transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Cancel
                          </button>
                        ) : (
                          !parentScenario.isSaved && (
                            <button
                              type="button"
                              onClick={() => handleEditScenario(parentScenario.id)}
                              className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-emerald-theme bg-emerald-pale rounded transition-colors cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" /> Edit
                            </button>
                          )
                        )}
                      </div>

                      {!isEditingCard && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMap((prev) => ({ ...prev, [parentScenario.id]: false }))
                          }
                          className="px-3 py-2 min-h-[40px] text-xs font-medium text-app-secondary bg-app-field hover:bg-slate-200 dark:hover:bg-slate-800 rounded transition-colors cursor-pointer"
                        >
                          Collapse
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Fullscreen Image Viewer */}
      {activeViewerImage && (
        <ImageViewerModal
          isOpen={Boolean(activeViewerImage)}
          onClose={() => setActiveViewerImage(null)}
          imageUrl={activeViewerImage.url}
          title={activeViewerImage.title}
        />
      )}
    </div>
  );
};

