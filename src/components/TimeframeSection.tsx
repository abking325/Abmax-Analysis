import React, { useRef, useState, useEffect } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Trash2,
  Eye,
  Check,
  Edit2,
  RotateCcw,
  Upload,
  Clipboard,
  Plus,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  DeepLevelEntry,
  FractalDirection,
  OverallBias,
  PriceLocation,
  StructureConfirmation,
  StructureDirection,
  SupplyDemandLevel,
  TIMEFRAME_ORDER,
  TimeframeData,
  TimeframeId,
  WorkspaceVisibilityConfig,
  MajorLiquidityItem,
  OpeningCandleEntry,
  getPersonalBiasLabel,
  getTimeframeDisplayLabel,
  isHigherPersonalBiasTimeframe,
  normalizeStructureDirectionAndConfirmation,
} from '../types/journal';
import {
  isDeepAnalysisAligned,
  isSingleTimeframeConfirmedAligned,
  compressImageFile,
  deepClone,
  deriveAutoOverallBiasFromStructure,
  getTimeframeStructureAlignment,
  getTimeframeOcLevel,
  getTimeframeLiquidityTaken,
  getTimeframePairAlignments,
  normalizePrice,
} from '../utils/analysisUtils';
import { StructureTracker } from './StructureTracker';
import { checkFractalSwingContradiction } from '../utils/structureFocus';
import type {
  UnfinishedTfLevelDraft,
  UnfinishedTfLevelEntryDraft,
} from '../services/sessionRestoration';

export type LevelKey =
  | 'supplyLevels'
  | 'demandLevels'
  | 'supportLevels'
  | 'resistanceLevels'
  | 'liquidityLevels';

interface LevelDraftFormState {
  price: string;
  note: string;
  targetTimeframes: TimeframeId[];
}

function normalizeLevelComparisonKey(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const single = normalizePrice(trimmed);
  if (single) return single;
  const rangeParts = trimmed.split(/\s*[-–—/]\s*/).filter(Boolean);
  if (rangeParts.length === 2) {
    const a = normalizePrice(rangeParts[0]) || rangeParts[0].trim().toLowerCase();
    const b = normalizePrice(rangeParts[1]) || rangeParts[1].trim().toLowerCase();
    return `${a}-${b}`;
  }
  return trimmed.replace(/\s+/g, ' ').toLowerCase();
}

function parseInitialLevelDrafts(raw?: UnfinishedTfLevelDraft): {
  addDraftsByKey: Partial<Record<LevelKey, LevelDraftFormState>>;
  editDraftsByKey: Partial<Record<LevelKey, Record<string, LevelDraftFormState>>>;
} {
  const addDraftsByKey: Partial<Record<LevelKey, LevelDraftFormState>> = {};
  const editDraftsByKey: Partial<Record<LevelKey, Record<string, LevelDraftFormState>>> = {};

  if (!raw || typeof raw !== 'object') {
    return { addDraftsByKey, editDraftsByKey };
  }

  if (raw.addDraftsByKey && typeof raw.addDraftsByKey === 'object') {
    for (const [k, v] of Object.entries(raw.addDraftsByKey)) {
      if (v && typeof v === 'object') {
        addDraftsByKey[k as LevelKey] = {
          price: typeof v.price === 'string' ? v.price : '',
          note: typeof v.note === 'string' ? v.note : '',
          targetTimeframes: Array.isArray(v.targetTimeframes) ? v.targetTimeframes : [],
        };
      }
    }
  } else if (raw.addingLevelKey) {
    addDraftsByKey[raw.addingLevelKey as LevelKey] = {
      price: typeof raw.newLevelPrice === 'string' ? raw.newLevelPrice : '',
      note: typeof raw.newLevelNote === 'string' ? raw.newLevelNote : '',
      targetTimeframes: [],
    };
  }

  if (raw.editDraftsByKey && typeof raw.editDraftsByKey === 'object') {
    for (const [k, entries] of Object.entries(raw.editDraftsByKey)) {
      if (!entries || typeof entries !== 'object') continue;
      const mapped: Record<string, LevelDraftFormState> = {};
      for (const [id, v] of Object.entries(entries)) {
        if (v && typeof v === 'object') {
          mapped[id] = {
            price: typeof v.price === 'string' ? v.price : '',
            note: typeof v.note === 'string' ? v.note : '',
            targetTimeframes: Array.isArray(v.targetTimeframes) ? v.targetTimeframes : [],
          };
        }
      }
      if (Object.keys(mapped).length > 0) {
        editDraftsByKey[k as LevelKey] = mapped;
      }
    }
  }

  return { addDraftsByKey, editDraftsByKey };
}

interface TimeframeSectionProps {
  timeframe: TimeframeId;
  data: TimeframeData;
  allTimeframes?: Partial<Record<TimeframeId, TimeframeData>> & Record<string, TimeframeData>;
  enabledTimeframes?: TimeframeId[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onChangeOverallBias: (bias: OverallBias) => void;
  onUpdateField: (updater: (prev: TimeframeData) => TimeframeData) => void;
  onSaveDeep: () => Promise<{ success: boolean; error?: string } | void> | void;
  onCancelDeep?: (restoredData: TimeframeData) => Promise<void> | void;
  onEditDeep: () => void;
  onResetDeep: () => void;
  onAttachImage: (dataUrl: string) => Promise<void>;
  onRemoveImage: () => Promise<void>;
  onViewImage: (imageId: string, title: string) => void;
  onCopyLevelToTimeframes?: (params: {
    sourceTimeframe: TimeframeId;
    levelKey: LevelKey;
    entry: DeepLevelEntry;
    targetTimeframes: TimeframeId[];
  }) => void;
  visibleSupplyDemandLevels: SupplyDemandLevel[];
  visibilityConfig?: WorkspaceVisibilityConfig;
  initialLevelDraft?: UnfinishedTfLevelDraft;
  onLevelDraftChange?: (draft: UnfinishedTfLevelDraft) => void;
  openingCandles?: OpeningCandleEntry[];
  crossedLiquidity?: MajorLiquidityItem[];
  showAutoManualBiasControls?: boolean;
  showExplanations?: boolean;
  isAnimationPaused?: boolean;
  reportSessionKey?: string;
  focusScrollRequest?: { timeframe: TimeframeId; field: 'swing' | 'internal' | 'fractal'; seq: number } | null;
}

export const TimeframeSection: React.FC<TimeframeSectionProps> = ({
  timeframe,
  data,
  allTimeframes,
  enabledTimeframes,
  isExpanded,
  onToggleExpand,
  onChangeOverallBias,
  onUpdateField,
  onSaveDeep,
  onCancelDeep,
  onEditDeep,
  onResetDeep,
  onAttachImage,
  onRemoveImage,
  onViewImage,
  onCopyLevelToTimeframes,
  visibleSupplyDemandLevels,
  visibilityConfig,
  initialLevelDraft,
  onLevelDraftChange,
  openingCandles,
  crossedLiquidity,
  showAutoManualBiasControls = true,
  showExplanations = false,
  isAnimationPaused = false,
  reportSessionKey = 'default',
  focusScrollRequest = null,
}) => {
  const sectionRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addInputRefs = useRef<Partial<Record<LevelKey, HTMLInputElement | null>>>({});
  const editInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [showRemoveImageConfirm, setShowRemoveImageConfirm] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [isSavingDeep, setIsSavingDeep] = useState(false);
  const [deepSaveSuccessMsg, setDeepSaveSuccessMsg] = useState<string | null>(null);
  const [deepSaveErrorMsg, setDeepSaveErrorMsg] = useState<string | null>(null);
  const preEditSnapshotRef = useRef<TimeframeData>(deepClone(data));
  const wasExpandedRef = useRef<boolean>(isExpanded);

  useEffect(() => {
    if (isExpanded && !wasExpandedRef.current) {
      preEditSnapshotRef.current = deepClone(data);
      setShowCancelConfirm(false);
      setShowResetConfirm(false);
    }
    wasExpandedRef.current = isExpanded;
  }, [isExpanded, data]);

  useEffect(() => {
    if (!focusScrollRequest || focusScrollRequest.timeframe !== timeframe || !isExpanded) return;
    const timer = setTimeout(() => {
      const target = sectionRef.current?.querySelector(
        `[data-testid="tf-deep-${timeframe}-${focusScrollRequest.field}"]`
      ) as HTMLElement | null;
      const el = target || sectionRef.current;
      el?.scrollIntoView({ behavior: isAnimationPaused ? 'auto' : 'smooth', block: 'center' });
    }, 60);
    return () => clearTimeout(timer);
  }, [focusScrollRequest, timeframe, isExpanded, isAnimationPaused]);

  // Independent per-LevelKey add & edit drafts so switching between level keys never discards entered prices
  const [addDraftsByKey, setAddDraftsByKey] = useState<
    Partial<Record<LevelKey, LevelDraftFormState>>
  >(() => parseInitialLevelDrafts(initialLevelDraft).addDraftsByKey);
  const [editDraftsByKey, setEditDraftsByKey] = useState<
    Partial<Record<LevelKey, Record<string, LevelDraftFormState>>>
  >(() => parseInitialLevelDrafts(initialLevelDraft).editDraftsByKey);
  const [duplicateConflictPrompt, setDuplicateConflictPrompt] = useState<{
    mode: 'add' | 'edit';
    key: LevelKey;
    entryId?: string;
    duplicateTfs: TimeframeId[];
    nonDuplicateTfs: TimeframeId[];
  } | null>(null);

  const prevLevelSessionRef = useRef<string>(reportSessionKey);
  useEffect(() => {
    if (prevLevelSessionRef.current !== reportSessionKey) {
      prevLevelSessionRef.current = reportSessionKey;
      const parsed = parseInitialLevelDrafts(initialLevelDraft);
      setAddDraftsByKey(parsed.addDraftsByKey);
      setEditDraftsByKey(parsed.editDraftsByKey);
      setDuplicateConflictPrompt(null);
    }
  }, [reportSessionKey, initialLevelDraft]);

  const onLevelDraftChangeRef = useRef(onLevelDraftChange);
  useEffect(() => {
    onLevelDraftChangeRef.current = onLevelDraftChange;
  }, [onLevelDraftChange]);

  // Notify parent on draft updates
  useEffect(() => {
    const serializedAdd: Record<string, UnfinishedTfLevelEntryDraft> = {};
    for (const [k, v] of Object.entries(addDraftsByKey)) {
      if (v) {
        serializedAdd[k] = {
          price: v.price,
          note: v.note,
          targetTimeframes: v.targetTimeframes,
        };
      }
    }
    const serializedEdit: Record<string, Record<string, UnfinishedTfLevelEntryDraft>> = {};
    for (const [k, entries] of Object.entries(editDraftsByKey)) {
      if (!entries || Object.keys(entries).length === 0) continue;
      serializedEdit[k] = {};
      for (const [id, v] of Object.entries(entries)) {
        if (v) {
          serializedEdit[k][id] = {
            price: v.price,
            note: v.note,
            targetTimeframes: v.targetTimeframes,
          };
        }
      }
    }
    onLevelDraftChangeRef.current?.({
      addDraftsByKey: serializedAdd,
      editDraftsByKey: serializedEdit,
    });
  }, [addDraftsByKey, editDraftsByKey]);

  // Phase 2: Confirmation for removal
  const [confirmDeleteLevelId, setConfirmDeleteLevelId] = useState<string | null>(null);

  const deepAligned = isDeepAnalysisAligned(data);
  const singleConfirmed = isSingleTimeframeConfirmedAligned(data);
  const deepVis = visibilityConfig?.perTimeframeFields?.[timeframe] || visibilityConfig?.deepSections;
  const effectiveBiasMode: 'auto' | 'manual' = data.biasMode === 'auto' ? 'auto' : 'manual';

  // Track single-timeframe false -> true confirmed alignment transitions without firing on initial/template hydration
  const [singleAlignedCue, setSingleAlignedCue] = useState<'Bullish' | 'Bearish' | null>(null);
  const prevSingleSessionRef = useRef<string>(reportSessionKey);
  const prevSingleAlignedRef = useRef<boolean>(singleConfirmed.aligned);

  useEffect(() => {
    if (prevSingleSessionRef.current !== reportSessionKey) {
      prevSingleSessionRef.current = reportSessionKey;
      prevSingleAlignedRef.current = singleConfirmed.aligned;
      setSingleAlignedCue(null);
      return;
    }
    const wasAligned = prevSingleAlignedRef.current;
    const isNowAligned = singleConfirmed.aligned;
    if (!wasAligned && isNowAligned && singleConfirmed.bias) {
      setSingleAlignedCue(singleConfirmed.bias);
    } else if (!isNowAligned && singleAlignedCue !== null) {
      setSingleAlignedCue(null);
    }
    prevSingleAlignedRef.current = isNowAligned;
  }, [reportSessionKey, singleConfirmed.aligned, singleConfirmed.bias, singleAlignedCue]);

  const updateWithAutoBias = (updater: (prev: TimeframeData) => TimeframeData) => {
    onUpdateField((prev) => {
      const next = updater(prev);
      if (next.biasMode === 'auto') {
        return {
          ...next,
          overallBias: deriveAutoOverallBiasFromStructure(next),
        };
      }
      return next;
    });
  };

  const handleToggleBiasMode = (mode: 'auto' | 'manual') => {
    onUpdateField((prev) => {
      if (mode === 'auto') {
        const next: TimeframeData = { ...prev, biasMode: 'auto' };
        return {
          ...next,
          overallBias: deriveAutoOverallBiasFromStructure(next),
        };
      }
      return {
        ...prev,
        biasMode: 'manual',
      };
    });
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      await onAttachImage(compressed);
    } catch (err) {
      console.error('Error compressing image', err);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteImage = async () => {
    setPasteError(null);
    try {
      if (!navigator.clipboard?.read) {
        setPasteError('Direct paste not supported by browser. Use file select or paste in input.');
        return;
      }
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        for (const type of item.types) {
          if (type.startsWith('image/')) {
            const blob = await item.getType(type);
            const file = new File([blob], `${timeframe.toLowerCase()}_chart.png`, { type });
            const compressed = await compressImageFile(file);
            await onAttachImage(compressed);
            return;
          }
        }
      }
      setPasteError('No image found in clipboard.');
    } catch {
      setPasteError('Clipboard access denied. Use the Upload button or file picker.');
    }
  };

  const handleManualPasteTarget = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    setPasteError(null);
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          const compressed = await compressImageFile(file);
          await onAttachImage(compressed);
          e.preventDefault();
          return;
        }
      }
    }
    setPasteError('No image in pasted data');
  };

  // Phase 1: Save handler: persists deep analysis, verifies local write, collapses editor, keeps header comfortably visible
  const handleSaveTimeframe = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsSavingDeep(true);
    setDeepSaveSuccessMsg(null);
    setDeepSaveErrorMsg(null);
    try {
      const res = await onSaveDeep();
      if (res && typeof res === 'object' && res.success === false) {
        // Keep editor open, retain all entered values, show actionable error
        setDeepSaveErrorMsg(res.error || 'Failed to save deep analysis.');
      } else {
        preEditSnapshotRef.current = deepClone({ ...data, isSaved: true });
        setShowCancelConfirm(false);
        setDeepSaveSuccessMsg('Deep analysis saved');
        setTimeout(() => {
          setDeepSaveSuccessMsg(null);
        }, 4000);
      }
    } catch (err) {
      setDeepSaveErrorMsg((err as Error).message || 'Failed to save deep analysis.');
    } finally {
      setIsSavingDeep(false);
    }
  };

  const hasUnsavedDeepChanges = () => {
    if (Object.keys(addDraftsByKey).length > 0) {
      return true;
    }
    if (
      Object.values(editDraftsByKey).some(
        (entries) => Boolean(entries && Object.keys(entries).length > 0)
      )
    ) {
      return true;
    }
    try {
      return JSON.stringify(data) !== JSON.stringify(preEditSnapshotRef.current);
    } catch {
      return true;
    }
  };

  const executeCancelDeep = async () => {
    const restored = deepClone(preEditSnapshotRef.current || data);
    setAddDraftsByKey({});
    setEditDraftsByKey({});
    setDuplicateConflictPrompt(null);
    setConfirmDeleteLevelId(null);
    setShowResetConfirm(false);
    setShowRemoveImageConfirm(false);
    setShowCancelConfirm(false);
    setPasteError(null);
    setDeepSaveErrorMsg(null);
    onLevelDraftChangeRef.current?.({
      addDraftsByKey: {},
      editDraftsByKey: {},
    });
    if (onCancelDeep) {
      await onCancelDeep(restored);
    } else {
      onUpdateField(() => restored);
      onToggleExpand();
    }
  };

  const handleRequestCancelDeep = () => {
    if (hasUnsavedDeepChanges()) {
      setShowCancelConfirm(true);
    } else {
      executeCancelDeep();
    }
  };

  // Other visible timeframes for "Also add to" copying (distinguishes Monthly vs 1M (1 min))
  const copyTargetTimeframes = (
    enabledTimeframes && enabledTimeframes.length > 0 ? enabledTimeframes : TIMEFRAME_ORDER
  ).filter((tf) => tf !== timeframe);

  const findDuplicateCopyTargets = (
    key: LevelKey,
    rawPrice: string,
    targets: TimeframeId[]
  ): { duplicateTfs: TimeframeId[]; nonDuplicateTfs: TimeframeId[] } => {
    const candidateKey = normalizeLevelComparisonKey(rawPrice);
    const duplicateTfs: TimeframeId[] = [];
    const nonDuplicateTfs: TimeframeId[] = [];
    for (const targetTf of targets) {
      const existingList = allTimeframes?.[targetTf]?.[key] || [];
      const hasDup =
        Boolean(candidateKey) &&
        existingList.some((item) => normalizeLevelComparisonKey(item.level) === candidateKey);
      if (hasDup) {
        duplicateTfs.push(targetTf);
      } else {
        nonDuplicateTfs.push(targetTf);
      }
    }
    return { duplicateTfs, nonDuplicateTfs };
  };

  // Phase 2: Level array helpers & management (per-LevelKey draft isolation)
  const handleStartAddLevel = (key: LevelKey) => {
    setAddDraftsByKey((prev) => ({
      ...prev,
      [key]: prev[key] || { price: '', note: '', targetTimeframes: [] },
    }));
    setDuplicateConflictPrompt(null);
    setConfirmDeleteLevelId(null);
    requestAnimationFrame(() => {
      addInputRefs.current[key]?.focus();
    });
  };

  const handleCancelAddLevel = (key: LevelKey) => {
    setAddDraftsByKey((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (duplicateConflictPrompt?.mode === 'add' && duplicateConflictPrompt.key === key) {
      setDuplicateConflictPrompt(null);
    }
  };

  const commitNewLevel = (key: LevelKey, targetsToCopy: TimeframeId[]) => {
    const draft = addDraftsByKey[key];
    if (!draft) return;
    if (!draft.price.trim() && !draft.note.trim()) {
      handleCancelAddLevel(key);
      return;
    }
    const newEntry: DeepLevelEntry = {
      id: `lvl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      level: draft.price, // Keep exact price string, including trailing decimal zeros
      note: draft.note.trim(),
    };
    onUpdateField((prev) => ({
      ...prev,
      [key]: [...(prev[key] || []), newEntry],
    }));
    if (targetsToCopy.length > 0) {
      onCopyLevelToTimeframes?.({
        sourceTimeframe: timeframe,
        levelKey: key,
        entry: newEntry,
        targetTimeframes: targetsToCopy,
      });
    }
    handleCancelAddLevel(key);
  };

  const handleSaveNewLevel = (key: LevelKey) => {
    const draft = addDraftsByKey[key];
    if (!draft) return;
    if (!draft.price.trim() && !draft.note.trim()) {
      handleCancelAddLevel(key);
      return;
    }
    const targets = (draft.targetTimeframes || []).filter((t) => t !== timeframe);
    if (targets.length > 0) {
      const { duplicateTfs, nonDuplicateTfs } = findDuplicateCopyTargets(key, draft.price, targets);
      if (duplicateTfs.length > 0) {
        setDuplicateConflictPrompt({
          mode: 'add',
          key,
          duplicateTfs,
          nonDuplicateTfs,
        });
        return;
      }
    }
    commitNewLevel(key, targets);
  };

  const handleStartEditLevel = (key: LevelKey, entry: DeepLevelEntry) => {
    setEditDraftsByKey((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        [entry.id]: {
          price: entry.level,
          note: entry.note || '',
          targetTimeframes: [],
        },
      },
    }));
    setDuplicateConflictPrompt(null);
    setConfirmDeleteLevelId(null);
    requestAnimationFrame(() => {
      editInputRefs.current[`${key}::${entry.id}`]?.focus();
    });
  };

  const handleCancelEditLevel = (key: LevelKey, id: string) => {
    setEditDraftsByKey((prev) => {
      const keyMap = { ...(prev[key] || {}) };
      delete keyMap[id];
      const next = { ...prev };
      if (Object.keys(keyMap).length === 0) {
        delete next[key];
      } else {
        next[key] = keyMap;
      }
      return next;
    });
    if (
      duplicateConflictPrompt?.mode === 'edit' &&
      duplicateConflictPrompt.key === key &&
      duplicateConflictPrompt.entryId === id
    ) {
      setDuplicateConflictPrompt(null);
    }
  };

  const commitEditLevel = (key: LevelKey, id: string, targetsToCopy: TimeframeId[]) => {
    const draft = editDraftsByKey[key]?.[id];
    if (!draft) return;
    const savedEntry: DeepLevelEntry = {
      id,
      level: draft.price,
      note: draft.note.trim(),
    };
    onUpdateField((prev) => ({
      ...prev,
      [key]: (prev[key] || []).map((item) =>
        item.id === id
          ? { ...item, level: draft.price, note: draft.note.trim() }
          : item
      ),
    }));
    if (targetsToCopy.length > 0) {
      onCopyLevelToTimeframes?.({
        sourceTimeframe: timeframe,
        levelKey: key,
        entry: savedEntry,
        targetTimeframes: targetsToCopy,
      });
    }
    handleCancelEditLevel(key, id);
  };

  const handleSaveEditLevel = (key: LevelKey, id: string) => {
    const draft = editDraftsByKey[key]?.[id];
    if (!draft) return;
    const targets = (draft.targetTimeframes || []).filter((t) => t !== timeframe);
    if (targets.length > 0) {
      const { duplicateTfs, nonDuplicateTfs } = findDuplicateCopyTargets(key, draft.price, targets);
      if (duplicateTfs.length > 0) {
        setDuplicateConflictPrompt({
          mode: 'edit',
          key,
          entryId: id,
          duplicateTfs,
          nonDuplicateTfs,
        });
        return;
      }
    }
    commitEditLevel(key, id, targets);
  };

  const handleConfirmRemoveLevel = (key: LevelKey, id: string) => {
    onUpdateField((prev) => ({
      ...prev,
      [key]: (prev[key] || []).filter((item) => item.id !== id),
    }));
    setConfirmDeleteLevelId(null);
  };

  const renderCopyTargetChips = (
    selectedTargets: TimeframeId[],
    onToggleTarget: (targetTf: TimeframeId) => void
  ) => {
    if (copyTargetTimeframes.length === 0) return null;
    return (
      <div className="flex-1 min-w-0">
        <span className="block text-[10px] font-semibold uppercase text-app-secondary mb-1">
          Also add to
        </span>
        <div className="flex flex-wrap gap-1">
          {copyTargetTimeframes.map((targetTf) => {
            const isSelected = selectedTargets.includes(targetTf);
            return (
              <button
                key={targetTf}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onToggleTarget(targetTf)}
                className={`px-2 py-0.5 min-h-[26px] text-[11px] rounded border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-theme text-white border-emerald-600 font-semibold'
                    : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                }`}
              >
                {getTimeframeDisplayLabel(targetTf)}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderLevelSection = (
    title: string,
    buttonLabel: string,
    key: LevelKey,
    tagColor: string
  ) => {
    const list = data[key] || [];
    const addDraft = addDraftsByKey[key];
    const isAdding = Boolean(addDraft);
    const keyEditMap = editDraftsByKey[key] || {};

    return (
      <div className="py-2.5 border-b border-app last:border-b-0">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-app-main uppercase tracking-wider">
              {title}
            </span>
            {list.length > 0 && (
              <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${tagColor}`}>
                {list.length}
              </span>
            )}
          </div>
          {!isAdding && (
            <button
              type="button"
              onClick={() => handleStartAddLevel(key)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" /> {buttonLabel}
            </button>
          )}
        </div>

        {/* Existing saved entries list (compact saved boxes) */}
        {list.length === 0 && !isAdding ? (
          <p className="text-[11px] text-app-secondary italic py-1">No {title.toLowerCase()} added.</p>
        ) : (
          <div className="space-y-2 mt-1.5">
            {list.map((entry, idx) => {
              const entryId = entry.id || `lvl_fallback_${idx}`;
              const editDraft = keyEditMap[entryId];
              const isEditing = Boolean(editDraft);
              const isDeleting = confirmDeleteLevelId === entryId;
              const isEditDupConflict =
                duplicateConflictPrompt?.mode === 'edit' &&
                duplicateConflictPrompt.key === key &&
                duplicateConflictPrompt.entryId === entryId;

              if (isEditing && editDraft) {
                return (
                  <div
                    key={entryId}
                    className="p-2.5 rounded bg-emerald-50/30 dark:bg-emerald-950/20 border border-emerald-500/40 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2">
                      <div className="flex-1">
                        <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                          Price or range (exact)
                        </label>
                        <input
                          ref={(el) => {
                            editInputRefs.current[`${key}::${entryId}`] = el;
                          }}
                          type="text"
                          value={editDraft.price}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditDraftsByKey((prev) => ({
                              ...prev,
                              [key]: {
                                ...(prev[key] || {}),
                                [entryId]: { ...editDraft, price: val },
                              },
                            }));
                            if (isEditDupConflict) setDuplicateConflictPrompt(null);
                          }}
                          placeholder="e.g. 2685.50 or 2685.50 - 2690.00"
                          className="w-full px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                        />
                      </div>
                      {renderCopyTargetChips(editDraft.targetTimeframes, (targetTf) => {
                        const nextTargets = editDraft.targetTimeframes.includes(targetTf)
                          ? editDraft.targetTimeframes.filter((t) => t !== targetTf)
                          : [...editDraft.targetTimeframes, targetTf];
                        setEditDraftsByKey((prev) => ({
                          ...prev,
                          [key]: {
                            ...(prev[key] || {}),
                            [entryId]: { ...editDraft, targetTimeframes: nextTargets },
                          },
                        }));
                        if (isEditDupConflict) setDuplicateConflictPrompt(null);
                      })}
                    </div>

                    {isEditDupConflict && duplicateConflictPrompt && (
                      <div
                        data-testid={`level-copy-conflict-${timeframe}-${key}`}
                        className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[11px] space-y-1.5"
                      >
                        <div className="text-amber-900 dark:text-amber-200 font-medium">
                          Matching level already exists in{' '}
                          {duplicateConflictPrompt.duplicateTfs
                            .map((t) => getTimeframeDisplayLabel(t))
                            .join(', ')}
                          .
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              commitEditLevel(key, entryId, duplicateConflictPrompt.nonDuplicateTfs)
                            }
                            className="px-2 py-1 rounded bg-emerald-theme text-white font-semibold cursor-pointer"
                          >
                            Skip duplicates
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              commitEditLevel(key, entryId, [
                                ...duplicateConflictPrompt.nonDuplicateTfs,
                                ...duplicateConflictPrompt.duplicateTfs,
                              ])
                            }
                            className="px-2 py-1 rounded bg-amber-600 text-white font-semibold cursor-pointer"
                          >
                            Add anyway
                          </button>
                          <button
                            type="button"
                            onClick={() => setDuplicateConflictPrompt(null)}
                            className="px-2 py-1 text-app-secondary hover:text-app-main cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSaveEditLevel(key, entryId)}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
                      >
                        Save Changes
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelEditLevel(key, entryId)}
                        className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              }

              // Compact Saved Box
              const isLevelMissing = !entry.level || !entry.level.trim();
              const hasNote = Boolean(entry.note && entry.note.trim());

              return (
                <div
                  key={entryId}
                  className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 p-2 rounded bg-app-secondary border border-app transition-colors"
                >
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs min-w-0 flex-1">
                    {/* Exact Price/Range in Mono font */}
                    {!isLevelMissing ? (
                      <span className="font-mono font-bold text-app-main tabular-nums bg-app-main px-2 py-0.5 rounded border border-app">
                        {entry.level}
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded border border-amber-300">
                        Incomplete: no level
                      </span>
                    )}

                    {/* Note if present */}
                    {hasNote && (
                      <span className="text-app-main text-xs truncate max-w-md">
                        {entry.note}
                      </span>
                    )}
                  </div>

                  {/* Actions: Edit, Remove (with confirmation) */}
                  <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                    {!isDeleting ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStartEditLevel(key, entry)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                          title="Edit level"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span className="text-[11px]">Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteLevelId(entryId)}
                          className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                          title="Remove level"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 p-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded text-xs">
                        <span className="text-rose-700 dark:text-rose-300 text-[11px]">Remove?</span>
                        <button
                          type="button"
                          onClick={() => handleConfirmRemoveLevel(key, entryId)}
                          className="px-2 py-0.5 bg-rose-600 text-white rounded text-[11px] font-bold cursor-pointer"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteLevelId(null)}
                          className="px-1.5 py-0.5 text-app-secondary hover:text-app-main text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Inline Add Editor for new entry */}
        {isAdding && addDraft && (
          <div className="mt-2 p-2.5 rounded bg-emerald-50/30 dark:bg-emerald-950/20 border border-emerald-500/40 space-y-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2">
              <div className="flex-1">
                <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                  Price or range (exact)
                </label>
                <input
                  ref={(el) => {
                    addInputRefs.current[key] = el;
                  }}
                  type="text"
                  data-testid={`level-add-input-${timeframe}-${key}`}
                  value={addDraft.price}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAddDraftsByKey((prev) => ({
                      ...prev,
                      [key]: { ...addDraft, price: val },
                    }));
                    if (
                      duplicateConflictPrompt?.mode === 'add' &&
                      duplicateConflictPrompt.key === key
                    ) {
                      setDuplicateConflictPrompt(null);
                    }
                  }}
                  placeholder="e.g. 2685.50 or 2685.50 - 2690.00"
                  className="w-full px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                />
              </div>
              {renderCopyTargetChips(addDraft.targetTimeframes, (targetTf) => {
                const nextTargets = addDraft.targetTimeframes.includes(targetTf)
                  ? addDraft.targetTimeframes.filter((t) => t !== targetTf)
                  : [...addDraft.targetTimeframes, targetTf];
                setAddDraftsByKey((prev) => ({
                  ...prev,
                  [key]: { ...addDraft, targetTimeframes: nextTargets },
                }));
                if (
                  duplicateConflictPrompt?.mode === 'add' &&
                  duplicateConflictPrompt.key === key
                ) {
                  setDuplicateConflictPrompt(null);
                }
              })}
            </div>

            {duplicateConflictPrompt?.mode === 'add' &&
              duplicateConflictPrompt.key === key && (
                <div
                  data-testid={`level-copy-conflict-${timeframe}-${key}`}
                  className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[11px] space-y-1.5"
                >
                  <div className="text-amber-900 dark:text-amber-200 font-medium">
                    Matching level already exists in{' '}
                    {duplicateConflictPrompt.duplicateTfs
                      .map((t) => getTimeframeDisplayLabel(t))
                      .join(', ')}
                    .
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        commitNewLevel(key, duplicateConflictPrompt.nonDuplicateTfs)
                      }
                      className="px-2 py-1 rounded bg-emerald-theme text-white font-semibold cursor-pointer"
                    >
                      Skip duplicates
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitNewLevel(key, [
                          ...duplicateConflictPrompt.nonDuplicateTfs,
                          ...duplicateConflictPrompt.duplicateTfs,
                        ])
                      }
                      className="px-2 py-1 rounded bg-amber-600 text-white font-semibold cursor-pointer"
                    >
                      Add anyway
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicateConflictPrompt(null)}
                      className="px-2 py-1 text-app-secondary hover:text-app-main cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveNewLevel(key)}
                className="px-3 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => handleCancelAddLevel(key)}
                className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const noteLabel = `${timeframe} Note`;

  // Reactive compact timeframe information summary
  const structureStatus = getTimeframeStructureAlignment(data);
  const pairAlignments = allTimeframes
    ? getTimeframePairAlignments(timeframe, allTimeframes, visibilityConfig?.timeframes)
    : [];
  const ocLevel = getTimeframeOcLevel(timeframe, openingCandles);
  const liquidityTaken = getTimeframeLiquidityTaken(timeframe, crossedLiquidity);

  return (
    <section
      ref={sectionRef}
      id={`section-${timeframe}`}
      data-timeframe-confirmed={singleAlignedCue ? singleAlignedCue : undefined}
      className={`border rounded-lg bg-app-main mb-3 transition-all shadow-2xs overflow-hidden ${
        singleAlignedCue === 'Bullish'
          ? `border-emerald-500 ring-2 ring-emerald-500/25 ${!isAnimationPaused ? 'duration-300 motion-reduce:transition-none' : ''}`
          : singleAlignedCue === 'Bearish'
          ? `border-rose-500 ring-2 ring-rose-500/25 ${!isAnimationPaused ? 'duration-300 motion-reduce:transition-none' : ''}`
          : 'border-app'
      }`}
    >
      {/* Timeframe Header Bar (Always visible) */}
      <div className="p-3 sm:p-4 bg-app-secondary border-b border-app space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-bold text-app-main tracking-tight">
                {getTimeframeDisplayLabel(timeframe)} Overall
              </h3>

              {singleAlignedCue && (
                <span
                  data-testid={`timeframe-confirmed-cue-${timeframe}`}
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    singleAlignedCue === 'Bullish'
                      ? 'text-bullish bg-emerald-pale border-emerald-500/40'
                      : 'text-bearish bg-bearish-pale border-rose-500/40'
                  }`}
                >
                  <Check className="w-3 h-3" />
                  Confirmed {singleAlignedCue}
                </span>
              )}

              {isExpanded && data.isSaved && !deepSaveSuccessMsg && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-theme bg-emerald-pale px-2 py-0.5 rounded">
                  <Check className="w-3 h-3" /> Saved
                </span>
              )}
              {isExpanded && deepSaveSuccessMsg && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-theme bg-emerald-pale border border-emerald-500/40 px-2 py-0.5 rounded">
                  <Check className="w-3 h-3" /> Deep analysis saved
                </span>
              )}

              {isExpanded && deepAligned && (deepVis as any)?.deepAlignment !== false && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-theme bg-emerald-pale border border-emerald-theme/30 px-2 py-0.5 rounded">
                  Deep Analysis Aligned ({data.swing.direction})
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleExpand}
              className="md:hidden inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-app-secondary hover:text-app-main hover:bg-app-field rounded border border-app transition-colors cursor-pointer"
              aria-label={isExpanded ? `Collapse ${timeframe} Deep Analysis` : `Expand ${timeframe} Deep Analysis`}
              aria-expanded={isExpanded}
            >
              <span>Deep</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Bias Mode Toggle (Auto/Manual) + Bias Buttons */}
          <div className="flex items-center gap-1.5 flex-wrap justify-between md:justify-end">
            {showAutoManualBiasControls && (
              <div
                className="inline-flex items-center rounded border border-app bg-app-main p-0.5 text-[10px] font-semibold"
                role="group"
                aria-label={`${timeframe} Bias Mode`}
              >
                <button
                  type="button"
                  data-testid={`bias-mode-auto-${timeframe}`}
                  onClick={() => handleToggleBiasMode('auto')}
                  className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                    effectiveBiasMode === 'auto'
                      ? 'bg-emerald-theme text-white'
                      : 'text-app-secondary hover:text-app-main'
                  }`}
                  title="Derive timeframe bias automatically when Swing, Internal, and Fractal are Confirmed and aligned"
                >
                  Auto
                </button>
                <button
                  type="button"
                  data-testid={`bias-mode-manual-${timeframe}`}
                  onClick={() => handleToggleBiasMode('manual')}
                  className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                    effectiveBiasMode === 'manual'
                      ? 'bg-slate-700 text-white dark:bg-slate-600'
                      : 'text-app-secondary hover:text-app-main'
                  }`}
                  title="Manually override timeframe overall bias"
                >
                  Manual
                </button>
              </div>
            )}

            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
              {(['Bullish', 'Neutral', 'Bearish', 'Not sure'] as const).map((b) => {
                const isSelected = data.overallBias === b;
                let selectedStyle = 'border-app text-app-secondary hover:bg-app-field';
                if (isSelected) {
                  if (b === 'Bullish') {
                    selectedStyle = 'bg-emerald-pale text-bullish border-emerald-500 font-semibold shadow-2xs';
                  } else if (b === 'Bearish') {
                    selectedStyle = 'bg-bearish-pale text-bearish border-rose-500 font-semibold shadow-2xs';
                  } else if (b === 'Neutral') {
                    selectedStyle = 'bg-slate-200 dark:bg-slate-700 text-app-main border-slate-400 font-semibold shadow-2xs';
                  } else {
                    selectedStyle = 'bg-amber-100 dark:bg-amber-950/40 text-amber-theme border-amber-400 font-semibold shadow-2xs';
                  }
                }

                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      if (effectiveBiasMode === 'auto') {
                        onUpdateField((prev) => ({
                          ...prev,
                          biasMode: 'manual',
                          overallBias: b,
                        }));
                      } else {
                        onChangeOverallBias(b);
                      }
                    }}
                    className={`px-2.5 py-1 text-xs sm:text-xs rounded border transition-colors whitespace-nowrap ${selectedStyle}`}
                  >
                    {b}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onToggleExpand}
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-app-secondary hover:text-app-main hover:bg-app-field rounded border border-app transition-colors ml-1 cursor-pointer"
              aria-label={isExpanded ? `Collapse ${timeframe} Deep Analysis` : `Expand ${timeframe} Deep Analysis`}
              aria-expanded={isExpanded}
            >
              <span>Deep Analysis</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Compact Information Summary (Structure alignment, Opening Candle, Liquidity Taken) */}
        {deepVis?.timeframeInfoSection !== false && (
          <div className="pt-2 border-t border-app flex flex-wrap items-center gap-2 text-xs">
            {/* Structure Alignment Status */}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                structureStatus.status === 'aligned'
                  ? structureStatus.direction === 'Bullish'
                    ? 'bg-emerald-pale text-bullish border-emerald-500/40'
                    : 'bg-bearish-pale text-bearish border-rose-500/40'
                  : structureStatus.status === 'mixed'
                  ? 'bg-slate-200 dark:bg-slate-800 text-app-secondary border-app'
                  : 'bg-amber-50 dark:bg-amber-950/30 text-amber-theme border-amber-400/40'
              }`}
            >
              {structureStatus.label}
            </span>

            {/* Timeframe-Pair Alignment Indicators */}
            {pairAlignments.map((pair) => (
              <span
                key={`${pair.localTf}-${pair.partnerTf}`}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                  pair.status === 'aligned'
                    ? pair.direction === 'Bullish'
                      ? 'bg-emerald-pale text-bullish border-emerald-500/40'
                      : 'bg-bearish-pale text-bearish border-rose-500/40'
                    : pair.status === 'differing'
                    ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-theme border-amber-400/40'
                    : 'bg-app-field text-app-secondary border-app'
                }`}
              >
                {pair.label}
              </span>
            ))}

            {/* Opening Candle (OC) if recorded for this timeframe */}
            {ocLevel && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-app-field border border-app text-app-main font-mono">
                <span className="font-sans font-semibold text-app-secondary">OC:</span>
                <span>{ocLevel}</span>
              </span>
            )}

            {/* Liquidity Taken if matching this timeframe */}
            {liquidityTaken && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-800">
                {liquidityTaken}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Deep Analysis Body (Kept mounted to preserve unsaved form inputs, but completely hidden when collapsed) */}
      <div className={isExpanded ? "p-3.5 sm:p-5 bg-app-main divide-y divide-[var(--border-color)]" : "hidden"} aria-hidden={!isExpanded}>
        {/* Visible General Supply & Demand summary badges inside deep analysis body */}
        {visibleSupplyDemandLevels.length > 0 && (
          <div className="pb-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-app-secondary font-medium text-[11px] uppercase tracking-wider">
              S/D Manager:
            </span>
            {visibleSupplyDemandLevels.map((sd) => (
              <span
                key={sd.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-app-field border border-app text-app-main text-[11px]"
              >
                {sd.supply && <span className="text-bearish">Supply: {sd.supply}</span>}
                {sd.supply && sd.demand && <span className="opacity-40">|</span>}
                {sd.demand && <span className="text-bullish">Demand: {sd.demand}</span>}
              </span>
            ))}
          </div>
        )}
          {/* 1. Overall Interpretation (biasSpecific) */}
          {deepVis?.overallInterpretation !== false && (
            <div className="pb-4">
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1">
                1. Overall Interpretation
              </label>
              <input
                type="text"
                spellCheck
                autoCorrect="on"
                autoCapitalize="sentences"
                value={data.biasSpecific}
                onChange={(e) =>
                  onUpdateField((prev) => ({ ...prev, biasSpecific: e.target.value }))
                }
                placeholder={`Specific ${timeframe} contextual bias, order flow notes, or HTF intent...`}
                className="w-full px-3 py-2 text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors"
              />
            </div>
          )}

          {/* 1B. Personal Higher-Timeframe Bias (Monthly, Weekly, Daily ONLY) */}
          {isHigherPersonalBiasTimeframe(timeframe) && deepVis?.personalBiasNotes !== false && (
            <div className="py-4">
              <label className="block text-xs font-bold text-app-main uppercase tracking-wider mb-1">
                {getPersonalBiasLabel(timeframe)}
              </label>
              <textarea
                rows={3}
                spellCheck
                autoCorrect="on"
                autoCapitalize="sentences"
                value={data.personalBiasNotes || ''}
                onChange={(e) =>
                  onUpdateField((prev) => ({ ...prev, personalBiasNotes: e.target.value }))
                }
                placeholder={`Optional — write your personal ${timeframe.toLowerCase()} bias thesis in your own words...`}
                className="w-full px-3 py-2 text-sm font-bold bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors resize-y leading-relaxed"
              />
            </div>
          )}

          {/* Previous-Period High/Low Levels (Monthly PMH/PML, Weekly PWH/PWL, Daily PDH/PDL) */}
          {timeframe === 'Monthly' && (deepVis?.pmh !== false || deepVis?.pml !== false) && (
            <div className="py-4">
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1.5">
                Previous Month Levels (PMH / PML)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {deepVis?.pmh !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pmh`}
                      title="PMH (Previous Month High)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PMH
                    </label>
                    <input
                      id={`tf-${timeframe}-pmh`}
                      type="text"
                      inputMode="decimal"
                      value={data.pmh ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pmh: e.target.value }))
                      }
                      placeholder="e.g. 2685.50"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
                {deepVis?.pml !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pml`}
                      title="PML (Previous Month Low)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PML
                    </label>
                    <input
                      id={`tf-${timeframe}-pml`}
                      type="text"
                      inputMode="decimal"
                      value={data.pml ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pml: e.target.value }))
                      }
                      placeholder="e.g. 2530.00"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {timeframe === 'Weekly' && (deepVis?.pwh !== false || deepVis?.pwl !== false) && (
            <div className="py-4">
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1.5">
                Previous Week Levels (PWH / PWL)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {deepVis?.pwh !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pwh`}
                      title="PWH (Previous Week High)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PWH
                    </label>
                    <input
                      id={`tf-${timeframe}-pwh`}
                      type="text"
                      inputMode="decimal"
                      value={data.pwh ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pwh: e.target.value }))
                      }
                      placeholder="e.g. 2650.50"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
                {deepVis?.pwl !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pwl`}
                      title="PWL (Previous Week Low)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PWL
                    </label>
                    <input
                      id={`tf-${timeframe}-pwl`}
                      type="text"
                      inputMode="decimal"
                      value={data.pwl ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pwl: e.target.value }))
                      }
                      placeholder="e.g. 2580.20"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {timeframe === 'Daily' && (deepVis?.pdh !== false || deepVis?.pdl !== false) && (
            <div className="py-4">
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1.5">
                Previous Day Levels (PDH / PDL)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {deepVis?.pdh !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pdh`}
                      title="PDH (Previous Day High)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PDH
                    </label>
                    <input
                      id={`tf-${timeframe}-pdh`}
                      type="text"
                      inputMode="decimal"
                      value={data.pdh ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pdh: e.target.value }))
                      }
                      placeholder="e.g. 2635.80"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
                {deepVis?.pdl !== false && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`tf-${timeframe}-pdl`}
                      title="PDL (Previous Day Low)"
                      className="w-10 shrink-0 text-[11px] font-semibold text-app-secondary whitespace-nowrap"
                    >
                      PDL
                    </label>
                    <input
                      id={`tf-${timeframe}-pdl`}
                      type="text"
                      inputMode="decimal"
                      value={data.pdl ?? ''}
                      onChange={(e) =>
                        onUpdateField((prev) => ({ ...prev, pdl: e.target.value }))
                      }
                      placeholder="e.g. 2605.10"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3, 4, 5. Swing, Internal & Fractal Structure Columns */}
          <div className="py-3 sm:py-4 space-y-2.5">
            {showExplanations && (
              <p className="text-[11px] text-app-secondary">
                Structure events are user-recorded: Swing BOS marks continuation and MSS marks a candle-close reversal; Internal tracks iBOS/MSS; Fractal (CHoCH) tracks character shifts.
              </p>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
              {/* 3. SWING Structure */}
              {deepVis?.swingStructure !== false && (
                <div data-testid={`tf-deep-${timeframe}-swing`}>
                  <StructureTracker
                    label="SWING"
                    direction={data.swing.direction}
                    confirmation={data.swing.confirmation}
                    high={data.swing.high}
                    low={data.swing.low}
                    brokenLevel={data.swing.bosAt}
                    history={data.swing.history}
                    showTrackingControls={deepVis?.structureTrackingControls !== false}
                    showHistory={deepVis?.structureHistory !== false}
                    showExplanations={showExplanations}
                    onChange={(updated) =>
                      updateWithAutoBias((prev) => ({
                        ...prev,
                        swing: {
                          direction: updated.direction,
                          confirmation: updated.confirmation,
                          high: updated.high,
                          low: updated.low,
                          bosAt: updated.brokenLevel,
                          history: updated.history,
                        },
                      }))
                    }
                  />
                </div>
              )}

              {/* 4. INTERNAL Structure */}
              {deepVis?.internalStructure !== false && (
                <div data-testid={`tf-deep-${timeframe}-internal`}>
                  <StructureTracker
                  label="INTERNAL"
                  direction={data.internal.direction}
                  confirmation={data.internal.confirmation}
                  high={data.internal.high}
                  low={data.internal.low}
                  brokenLevel={data.internal.ibosAt}
                  history={data.internal.history}
                  showTrackingControls={deepVis?.structureTrackingControls !== false}
                  showHistory={deepVis?.structureHistory !== false}
                  showExplanations={showExplanations}
                  fractalDirection={data.fractal.direction}
                  fractalLevel={data.fractal.fractalBosAt}
                  onChange={(updated) =>
                    updateWithAutoBias((prev) => ({
                      ...prev,
                      internal: {
                        direction: updated.direction,
                        confirmation: updated.confirmation,
                        high: updated.high,
                        low: updated.low,
                        ibosAt: updated.brokenLevel,
                        history: updated.history,
                      },
                    }))
                  }
                  onConfirmCHoCH={(chochEvent, newFractalDir, newFractalLevel) => {
                    updateWithAutoBias((prev) => ({
                      ...prev,
                      fractal: {
                        ...prev.fractal,
                        direction: newFractalDir,
                        fractalBosAt: newFractalLevel,
                        history: [chochEvent, ...(prev.fractal.history || [])],
                      },
                    }));
                  }}
                  onEditCHoCH={(eventId, updatedFields) => {
                    onUpdateField((prev) => {
                      const updatedFractalHistory = (prev.fractal.history || []).map((e) =>
                        e.id === eventId
                          ? {
                              ...e,
                              brokenLevel: updatedFields.brokenLevel,
                              high: updatedFields.high,
                              low: updatedFields.low,
                            }
                          : e
                      );
                      const isLatest = prev.fractal.history?.[0]?.id === eventId;
                      return {
                        ...prev,
                        fractal: {
                          ...prev.fractal,
                          fractalBosAt: isLatest && updatedFields.brokenLevel ? updatedFields.brokenLevel : prev.fractal.fractalBosAt,
                          history: updatedFractalHistory,
                        },
                      };
                    });
                  }}
                  onDeleteCHoCH={(eventId) => {
                    onUpdateField((prev) => {
                      const fractalHist = prev.fractal.history || [];
                      const deletedEvt = fractalHist.find((e) => e.id === eventId);
                      const remaining = fractalHist.filter((e) => e.id !== eventId);
                      const isLatest = fractalHist[0]?.id === eventId;

                      if (isLatest) {
                        const prevEvt = remaining[0];
                        if (prevEvt) {
                          return {
                            ...prev,
                            fractal: {
                              ...prev.fractal,
                              direction: (prevEvt.direction as FractalDirection),
                              fractalBosAt: prevEvt.newActiveLevel || prevEvt.brokenLevel || '',
                              history: remaining,
                            },
                          };
                        } else if (deletedEvt?.previousSnapshot) {
                          return {
                            ...prev,
                            fractal: {
                              ...prev.fractal,
                              direction: (deletedEvt.previousSnapshot.direction as FractalDirection) || '',
                              confirmation: deletedEvt.previousSnapshot.confirmation ?? prev.fractal.confirmation,
                              fractalBosAt: deletedEvt.previousSnapshot.fractalLevel || '',
                              history: remaining,
                            },
                          };
                        } else {
                          return {
                            ...prev,
                            fractal: {
                              ...prev.fractal,
                              history: remaining,
                            },
                          };
                        }
                      }
                      return {
                        ...prev,
                        fractal: {
                          ...prev.fractal,
                          history: remaining,
                        },
                      };
                    });
                  }}
                  />
                </div>
              )}

              {/* 5. Fractal (CHoCH) Structure */}
              {deepVis?.fractalStructure !== false && (() => {
                const fractalNorm = normalizeStructureDirectionAndConfirmation(
                  data.fractal.direction,
                  data.fractal.confirmation
                );
                const fractalRelation = data.fractal.swingRelation || '';
                const contradictionNotice = checkFractalSwingContradiction(
                  data.swing?.direction,
                  fractalNorm.direction,
                  fractalRelation
                );
                return (
                <div
                  data-testid={`tf-deep-${timeframe}-fractal`}
                  className="p-3 rounded border border-app bg-app-secondary space-y-2.5"
                >
                  <div className="pb-1 border-b border-app space-y-0.5">
                    <div className="text-xs font-bold tracking-wider text-app-main flex items-center justify-between gap-2 flex-wrap">
                      <span>Fractal (CHoCH)</span>
                      {(fractalNorm.direction || fractalNorm.confirmation) && (
                        <div className="flex items-center gap-1 flex-wrap">
                          {fractalNorm.direction && (
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                fractalNorm.direction === 'Bullish'
                                  ? 'bg-emerald-pale text-bullish border border-emerald-500/30'
                                  : fractalNorm.direction === 'Bearish'
                                  ? 'bg-bearish-pale text-bearish border border-rose-500/30'
                                  : 'bg-slate-200 dark:bg-slate-700 text-app-main border border-slate-400/40'
                              }`}
                            >
                              {fractalNorm.direction}
                            </span>
                          )}
                          {fractalNorm.confirmation && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border normal-case ${
                                fractalNorm.confirmation === 'Confirmed'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : 'bg-amber-100 dark:bg-amber-950/40 text-amber-theme border-amber-400/40'
                              }`}
                            >
                              {fractalNorm.confirmation}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    {showExplanations && (
                      <div className="text-[10px] text-app-secondary font-normal">
                        Sub-Internal CHoCH · Confirmations are user-recorded
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div>
                      <label className="block text-[11px] font-medium text-app-secondary mb-1">
                        Direction
                      </label>
                      <div className="grid grid-cols-3 gap-1">
                        {(['Bullish', 'Bearish', 'Neutral'] as const).map((dir) => {
                          const isSel = fractalNorm.direction === dir;
                          return (
                            <button
                              key={dir}
                              type="button"
                              onClick={() =>
                                updateWithAutoBias((prev) => ({
                                  ...prev,
                                  fractal: {
                                    ...prev.fractal,
                                    direction: isSel ? ('' as FractalDirection) : dir,
                                    confirmation: fractalNorm.confirmation,
                                  },
                                }))
                              }
                              className={`py-1.5 px-1 sm:px-1.5 min-h-[36px] text-[11px] sm:text-xs rounded border transition-colors text-center truncate cursor-pointer ${
                                isSel
                                  ? dir === 'Bullish'
                                    ? 'bg-emerald-pale text-bullish border-emerald-500 font-semibold'
                                    : dir === 'Bearish'
                                    ? 'bg-bearish-pale text-bearish border-rose-500 font-semibold'
                                    : 'bg-slate-200 dark:bg-slate-700 text-app-main border-slate-400 font-semibold'
                                  : 'border-app text-app-secondary hover:bg-app-field'
                              }`}
                            >
                              {dir}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-app-secondary shrink-0">
                        Status:
                      </span>
                      <div className="grid grid-cols-2 gap-1 flex-1">
                        {(['Waiting', 'Confirmed'] as const).map((conf) => {
                          const isSel = fractalNorm.confirmation === conf;
                          return (
                            <button
                              key={conf}
                              type="button"
                              onClick={() =>
                                updateWithAutoBias((prev) => ({
                                  ...prev,
                                  fractal: {
                                    ...prev.fractal,
                                    direction: fractalNorm.direction,
                                    confirmation: isSel ? ('' as StructureConfirmation) : conf,
                                  },
                                }))
                              }
                              className={`py-1 min-h-[34px] text-[11px] rounded border transition-colors cursor-pointer ${
                                isSel
                                  ? conf === 'Confirmed'
                                    ? 'bg-emerald-pale text-bullish border-emerald-500 font-semibold'
                                    : 'bg-amber-100 dark:bg-amber-950/40 text-amber-theme border-amber-400 font-semibold'
                                  : 'border-app text-app-secondary hover:bg-app-field'
                              }`}
                            >
                              {conf}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Inline Fractal Field Layout: Label and input placed inline */}
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-medium text-app-secondary shrink-0 whitespace-nowrap">
                        Fractal BOS At
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={data.fractal.fractalBosAt}
                        onChange={(e) =>
                          onUpdateField((prev) => ({
                            ...prev,
                            fractal: { ...prev.fractal, fractalBosAt: e.target.value },
                          }))
                        }
                        placeholder="Fractal break level"
                        className="flex-1 px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                      />
                    </div>

                    {/* Compact Fractal History Drawer (linked to CHoCH events) */}
                    {deepVis?.structureHistory !== false && (
                      <div className="pt-1.5 border-t border-app">
                        <div className="flex items-center justify-between text-[11px] text-app-secondary">
                          <span className="font-medium">
                            Fractal Events ({data.fractal.history?.length || 0})
                          </span>
                          {data.fractal.history && data.fractal.history.length > 0 && (
                            <span className="text-[10px] text-amber-theme font-mono">
                              Latest: {data.fractal.history[0].type} {data.fractal.history[0].direction}
                            </span>
                          )}
                        </div>
                        {data.fractal.history && data.fractal.history.length > 0 && (
                          <div className="mt-1.5 space-y-1 max-h-36 overflow-y-auto">
                            {data.fractal.history.map((evt) => (
                              <div
                                key={evt.id}
                                className="flex items-center justify-between p-1.5 rounded bg-app-main border border-app text-[10px] font-mono"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold">
                                    {evt.type}
                                  </span>
                                  <span className={evt.direction === 'Bullish' ? 'text-bullish font-bold' : 'text-bearish font-bold'}>
                                    {evt.direction}
                                  </span>
                                  {evt.brokenLevel && (
                                    <span className="text-app-main">@{evt.brokenLevel}</span>
                                  )}
                                  {evt.newActiveLevel && evt.newActiveLevel !== evt.brokenLevel && (
                                    <span className="text-emerald-theme">&rarr; {evt.newActiveLevel}</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    // Synchronized deletion removes from both Fractal and Internal history
                                    onUpdateField((prev) => {
                                      const internalHist = (prev.internal.history || []).filter((e) => e.id !== evt.id);
                                      const fractalHist = prev.fractal.history || [];
                                      const remaining = fractalHist.filter((e) => e.id !== evt.id);
                                      const isLatest = fractalHist[0]?.id === evt.id;
                                      const prevEvt = remaining[0];

                                      return {
                                        ...prev,
                                        internal: {
                                          ...prev.internal,
                                          history: internalHist,
                                        },
                                        fractal: {
                                          ...prev.fractal,
                                          direction: isLatest
                                            ? prevEvt ? (prevEvt.direction as FractalDirection) : (evt.previousSnapshot?.direction as FractalDirection) || ''
                                            : prev.fractal.direction,
                                          fractalBosAt: isLatest
                                            ? prevEvt ? (prevEvt.newActiveLevel || prevEvt.brokenLevel || '') : (evt.previousSnapshot?.fractalLevel || '')
                                            : prev.fractal.fractalBosAt,
                                          history: remaining,
                                        },
                                      };
                                    });
                                  }}
                                  className="text-rose-500 hover:text-rose-700 p-0.5 cursor-pointer"
                                  title="Remove linked CHoCH event"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Pullback / Main Trend relative to Swing (stored fractal.interpretation remains intact) */}
                    <div className="pt-2 border-t border-app space-y-2">
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              { value: 'pullback', label: 'Pullback' },
                              { value: 'main_trend', label: 'Main Trend' },
                            ] as const
                          ).map((opt) => {
                            const isSel = fractalRelation === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                data-testid={`fractal-relation-${timeframe}-${opt.value}`}
                                aria-pressed={isSel}
                                onClick={() =>
                                  onUpdateField((prev) => ({
                                    ...prev,
                                    fractal: {
                                      ...prev.fractal,
                                      swingRelation: isSel ? '' : opt.value,
                                    },
                                  }))
                                }
                                className={`py-1.5 px-1.5 sm:px-2 min-h-[36px] text-[11px] sm:text-xs rounded border transition-colors text-center truncate cursor-pointer ${
                                  isSel
                                    ? 'bg-emerald-pale text-bullish border-emerald-500 font-semibold'
                                    : 'border-app text-app-secondary hover:bg-app-field'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                        {showExplanations && (
                          <div className="text-[11px] font-medium text-app-secondary">
                            Relative to this timeframe&apos;s Swing.
                          </div>
                        )}
                      </div>

                      {contradictionNotice && (
                        <div
                          data-testid={`fractal-contradiction-${timeframe}`}
                          className="p-2 rounded border border-amber-400/50 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] text-amber-theme flex items-start gap-1.5"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{contradictionNotice}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                );
              })()}
            </div>
          </div>

          {/* Supply Levels */}
          {deepVis?.supplyLevels !== false &&
            renderLevelSection('Supply Levels', 'Add Supply', 'supplyLevels', 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300')}

          {/* Demand Levels */}
          {deepVis?.demandLevels !== false &&
            renderLevelSection('Demand Levels', 'Add Demand', 'demandLevels', 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300')}

          {/* Support Levels */}
          {deepVis?.supportLevels !== false &&
            renderLevelSection('Support Levels', 'Add Support', 'supportLevels', 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300')}

          {/* Resistance Levels */}
          {deepVis?.resistanceLevels !== false &&
            renderLevelSection('Resistance Levels', 'Add Resistance', 'resistanceLevels', 'bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300')}

          {/* Liquidity Levels */}
          {deepVis?.liquidityLevels !== false &&
            renderLevelSection('Liquidity Levels', 'Add Liquidity', 'liquidityLevels', 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300')}

          {/* Equilibrium / Price Location — positioned directly above Timeframe Note */}
          {deepVis?.priceLocation !== false && (
            <div className="py-4" data-testid={`price-location-${timeframe}`}>
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1.5">
                Equilibrium / Price Location
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-app-secondary mb-1">
                    Market Location
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['Discount', 'Equilibrium', 'Premium'] as const).map((loc) => {
                      const isSel = data.priceLocation?.location === loc;
                      return (
                        <button
                          key={loc}
                          type="button"
                          onClick={() =>
                            onUpdateField((prev) => ({
                              ...prev,
                              priceLocation: {
                                location: isSel ? '' : (loc as PriceLocation),
                                levelRange: prev.priceLocation?.levelRange || '',
                              },
                            }))
                          }
                          className={`py-1.5 min-h-[38px] text-xs rounded border transition-colors cursor-pointer ${
                            isSel
                              ? loc === 'Discount'
                                ? 'bg-emerald-pale text-bullish border-emerald-500 font-semibold'
                                : loc === 'Premium'
                                ? 'bg-bearish-pale text-bearish border-rose-500 font-semibold'
                                : 'bg-slate-200 dark:bg-slate-700 text-app-main border-slate-400 font-semibold'
                              : 'border-app text-app-secondary hover:bg-app-field'
                          }`}
                        >
                          {loc}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-app-secondary mb-1">
                    Level / Range
                  </label>
                  <input
                    type="text"
                    value={data.priceLocation?.levelRange || ''}
                    onChange={(e) =>
                      onUpdateField((prev) => ({
                        ...prev,
                        priceLocation: {
                          location: prev.priceLocation?.location || '',
                          levelRange: e.target.value,
                        },
                      }))
                    }
                    placeholder="Enter level or range"
                    className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Timeframe Note */}
          {deepVis?.timeframeNotes !== false && (
            <div className="py-4" data-testid={`timeframe-note-${timeframe}`}>
              <label className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1">
                {noteLabel}
              </label>
              <textarea
                rows={2}
                spellCheck
                autoCorrect="on"
                autoCapitalize="sentences"
                value={data.note}
                onChange={(e) =>
                  onUpdateField((prev) => ({ ...prev, note: e.target.value }))
                }
                placeholder={`Key observations, inducement, liquidity pools, or order blocks in ${timeframe}...`}
                className="w-full px-3 py-2 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors resize-y"
              />
            </div>
          )}

          {/* 12. Chart Attachments */}
          {deepVis?.chartAttachments !== false && (
            <div className="py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-app-main mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-app-secondary" />
                  12. {timeframe} Chart Screenshot (Optional)
                </span>
                {data.chartImageId && (
                  <span className="text-[11px] font-normal text-emerald-theme">
                    Image attached
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileInput}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-app-main border border-app text-app-main hover:bg-app-field rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-app-secondary" />
                  {data.chartImageId ? 'Replace Image' : 'Add Image'}
                </button>

                <button
                  type="button"
                  onClick={handlePasteImage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-app-main border border-app text-app-main hover:bg-app-field rounded transition-colors"
                >
                  <Clipboard className="w-3.5 h-3.5 text-app-secondary" />
                  Paste Image
                </button>

                {/* Paste fallback target input for restrictive browsers */}
                <input
                  type="text"
                  placeholder="Or paste screenshot here (Ctrl+V)"
                  onPaste={handleManualPasteTarget}
                  className="px-2.5 py-1 text-xs bg-app-field border border-dashed border-app rounded text-app-secondary focus:outline-hidden focus:border-emerald-600 w-52"
                />

                {data.chartImageId && (
                  <>
                    <button
                      type="button"
                      onClick={() => onViewImage(data.chartImageId!, `${timeframe} Chart`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-theme bg-emerald-pale hover:bg-emerald-100 rounded transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View Image
                    </button>

                    {!showRemoveImageConfirm ? (
                      <button
                        type="button"
                        onClick={() => setShowRemoveImageConfirm(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-xs p-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 rounded">
                        <span className="text-rose-700 dark:text-rose-300 text-[11px]">Remove image?</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await onRemoveImage();
                            setShowRemoveImageConfirm(false);
                          }}
                          className="px-2 py-0.5 bg-rose-600 text-white rounded text-[11px] font-semibold"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRemoveImageConfirm(false)}
                          className="px-2 py-0.5 text-app-secondary rounded text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {pasteError && (
                <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{pasteError}</p>
              )}
            </div>
          )}

          {/* Deep Save feedback message if any */}
          {deepSaveSuccessMsg && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 my-2 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-xs font-semibold animate-fade-in">
              <Check className="w-3.5 h-3.5" />
              <span>Deep analysis saved</span>
            </div>
          )}

          {deepSaveErrorMsg && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 my-2 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs">
              <div className="flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{deepSaveErrorMsg}</span>
              </div>
              <button
                type="button"
                onClick={handleSaveTimeframe}
                className="font-bold underline hover:no-underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* 13. Save, Cancel, Collapse, Reset actions */}
          {showCancelConfirm && (
            <div className="my-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-amber-900 dark:text-amber-200">
                Discard unsaved changes in {timeframe} Deep Analysis?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(false)}
                  className="px-2.5 py-1 text-xs font-medium text-app-main bg-app-main border border-app rounded hover:bg-app-field cursor-pointer"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={executeCancelDeep}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                >
                  Discard changes
                </button>
              </div>
            </div>
          )}

          {/* Bottom action bar: Clean single primary row (Save Deep Analysis | Cancel | Collapse [ChevronUp]) + separated Reset */}
          <div className="pt-4 space-y-2.5">
            <div
              data-testid={`tf-deep-actions-${timeframe}`}
              className="flex items-center justify-between gap-1.5 sm:gap-2 flex-nowrap"
            >
              <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap min-w-0">
                <button
                  type="button"
                  onClick={handleSaveTimeframe}
                  disabled={isSavingDeep}
                  aria-label={`Save ${timeframe} Deep Analysis`}
                  className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-4 py-2 min-h-[44px] text-[11px] sm:text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded-md shadow-2xs transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isSavingDeep ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isSavingDeep ? 'Saving...' : 'Save Deep Analysis'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleRequestCancelDeep}
                  disabled={isSavingDeep}
                  aria-label={`Cancel ${timeframe} Deep Analysis edits`}
                  className="inline-flex items-center justify-center px-2.5 sm:px-3 py-2 min-h-[44px] text-[11px] sm:text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app hover:bg-app-secondary rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleExpand}
                aria-label={`Collapse ${timeframe} Deep Analysis`}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] text-[11px] sm:text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app hover:bg-slate-200 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ml-auto"
              >
                <span>Collapse</span>
                <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            </div>

            {/* Reset kept separated below primary action row */}
            <div className="pt-2 border-t border-app flex items-center justify-end">
              {!showResetConfirm ? (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset {timeframe} Fields
                </button>
              ) : (
                <div className="inline-flex flex-wrap items-center gap-2 text-xs p-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 rounded">
                  <span className="text-rose-700 dark:text-rose-300 text-xs">
                    Clear {timeframe} deep fields &amp; chart?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onResetDeep();
                      setShowResetConfirm(false);
                    }}
                    className="px-2.5 py-1 min-h-[34px] bg-rose-600 text-white rounded text-xs font-semibold cursor-pointer"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowResetConfirm(false)}
                    className="px-2 py-1 min-h-[34px] text-app-secondary rounded text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
    </section>
  );
};
