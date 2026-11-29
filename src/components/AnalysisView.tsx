import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Save,
  Bookmark,
  FolderOpen,
  Trash2,
  Clock,
  ArrowLeft,
  CheckCircle,
  AlertCircle,
  Plus,
  X,
  Check,
  RefreshCw,
  Edit2,
  Eye,
  Copy,
  FileUp,
  Undo2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  AnalysisTiming,
  AppFeaturePreferences,
  AppNotification,
  DEFAULT_INSTRUMENTS_CONFIG,
  DEFAULT_VISIBILITY_CONFIG,
  DeepLevelEntry,
  InstrumentsConfig,
  MajorLiquidityItem,
  OpeningCandleEntry,
  OpeningCandleSession,
  PlannedScenario,
  RecordedTrade,
  SavedReport,
  SavedTemplate,
  StructureFocusConfig,
  SupplyDemandLevel,
  TIMEFRAME_ORDER,
  TimeframeData,
  TimeframeId,
  TradeOutcome,
  TradingPair,
  TradingSession,
  WorkspaceVisibilityConfig,
  createDefaultAppFeaturePreferences,
  createEmptyTimeframeData,
  createInitialAnalysisData,
  getAlignmentTimeframes,
  getEnabledEditorTimeframes,
  getEnabledInstrumentSymbols,
  getSelectorInstrumentOptions,
  getTimeframeDisplayLabel,
  normalizeWorkspaceVisibilityConfig,
} from '../types/journal';
import {
  areRequiredTimeframesConfirmedAligned,
  calculateOverallAlignment,
  deepClone,
  formatDateInTimezone,
  formatTimeInTimezone,
  hasMeaningfulAnalysisWork,
} from '../utils/analysisUtils';
import { copyScenarioToLiveWorkspace } from '../services/liveMarketService';
import { exportTextOrDownload } from '../utils/nativeExport';
import { LevelKey, TimeframeSection } from './TimeframeSection';
import { StructureFocusSection } from './StructureFocusSection';
import {
  normalizeStructureFocusConfig,
  reconcileFocusConfigWithScenarios,
} from '../utils/structureFocus';
import {
  MajorLiquiditySection,
  SupplyDemandSection,
} from './LiquidityAndSupplyDemand';
import { RetailStrategySection } from './RetailStrategySection';
import { PlannedScenariosSection } from './PlannedScenariosSection';
import { SaveTemplateModal, LoadTemplateModal } from './TemplatesModal';
import { ImageViewerModal } from './ImageViewerModal';
import { TakeTradeModal } from './TakeTradeModal';
import { DocumentImportModal } from './DocumentImportModal';
import {
  ImportUndoRecord,
  undoLastImportFromDraft,
} from '../services/documentImport';
import {
  saveDraft,
  getDraft,
  clearDraft,
  saveReport,
  updateReportAtomically,
  getReportById,
  saveImage,
  deleteImage,
  getImage,
  saveTemplate,
  getTemplateById,
} from '../services/db';
import { ReportDetailsModal } from './ReportDetailsModal';
import { useAuth } from '../context/AuthContext';
import {
  uploadReportToCloud,
  uploadDraftToCloud,
  clearDraftFromCloud,
  uploadTemplateToCloud,
  normalizeReportForContentComparison,
  SyncState,
} from '../services/cloudSync';
import { SyncStatusBadge } from './SyncStatusBadge';
import { BackupModal } from './BackupModal';
import { ModifySaveChoiceModal } from './ModifySaveChoiceModal';
import { registerBackHandler } from '../utils/backNavigation';
import { sessionManager } from '../services/sessionRestoration';

interface AnalysisViewProps {
  initialData: AnalysisData;
  isEditingExistingReport: boolean;
  onNavigateHome: () => void;
  onReportSavedSuccessfully: (reportId: string) => void;
  workspaceVisibility?: WorkspaceVisibilityConfig;
  initialSessionUI?: {
    expandedTimeframes?: Partial<Record<TimeframeId, boolean>>;
    unfinishedOc?: {
      isAdding: boolean;
      session: OpeningCandleSession;
      level: string;
      editingId: string | null;
      editSession: OpeningCandleSession;
      editLevel: string;
    };
    unfinishedSupplyDemand?: any;
    unfinishedTfLevels?: Record<string, any>;
    expandedScenarios?: Record<string, boolean>;
  };
  onSessionUIChange?: (ui: {
    expandedTimeframes: Partial<Record<TimeframeId, boolean>>;
    unfinishedOc?: {
      isAdding: boolean;
      session: OpeningCandleSession;
      level: string;
      editingId: string | null;
      editSession: OpeningCandleSession;
      editLevel: string;
    };
    unfinishedSupplyDemand?: any;
    unfinishedTfLevels?: Record<string, any>;
    expandedScenarios?: Record<string, boolean>;
  }) => void;
  onAnalysisDataChange?: (data: AnalysisData) => void;
  initialIsBoundReport?: boolean;
  registerFlushHandler?: (fn: (() => Promise<void>) | null) => void;
  onEditingExistingChange?: (isEditing: boolean) => void;
  onBoundReportChange?: (isBound: boolean, activeReportId?: string) => void;
  instrumentsConfig?: InstrumentsConfig;
  featurePreferences?: AppFeaturePreferences;
  onEmitNotification?: (
    input: Omit<AppNotification, 'id' | 'ownerScope' | 'createdAt' | 'read'>
  ) => Promise<void> | void;
  isAnimationPaused?: boolean;
  enterScrollTrigger?: number;
}

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  initialData,
  isEditingExistingReport,
  onNavigateHome,
  onReportSavedSuccessfully,
  workspaceVisibility,
  initialSessionUI,
  onSessionUIChange,
  onAnalysisDataChange,
  initialIsBoundReport = false,
  registerFlushHandler,
  onEditingExistingChange,
  onBoundReportChange,
  instrumentsConfig = DEFAULT_INSTRUMENTS_CONFIG,
  featurePreferences = createDefaultAppFeaturePreferences(),
  onEmitNotification,
  isAnimationPaused = false,
  enterScrollTrigger = 0,
}) => {
  const { user } = useAuth();
  const [data, setData] = useState<AnalysisData>(initialData);
  const [reportHydrationSeq, setReportHydrationSeq] = useState<number>(1);
  const [isMetadataOpen, setIsMetadataOpen] = useState<boolean>(true);
  const [expandedTimeframes, setExpandedTimeframes] = useState<Partial<Record<TimeframeId, boolean>>>(() => {
    return (
      initialSessionUI?.expandedTimeframes || {
        Monthly: false,
        Weekly: false,
        Daily: false,
        '4H': false,
        '1H': false,
        '15M': false,
        '5M': false,
        '1M': false,
      }
    );
  });

  useEffect(() => {
    if (enterScrollTrigger <= 0) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      });
    });
  }, [enterScrollTrigger]);

  // Live local clock state for display
  const [liveClock, setLiveClock] = useState(() => {
    return new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  });

  // Autosave & sync status state
  const [autosaveStatus, setAutosaveStatus] = useState<string>('Ready');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncState>('local');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const autosaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSavingReportRef = useRef(false);

  // Report binding state and baseline snapshot
  const computeInitialBound = Boolean(
    initialIsBoundReport ||
      isEditingExistingReport ||
      (initialData?.originalId &&
        initialData.originalId !== 'active_draft' &&
        initialData.originalId !== 'draft')
  );
  const [isBoundToReport, setIsBoundToReport] = useState<boolean>(computeInitialBound);
  const isBoundRef = useRef<boolean>(computeInitialBound);
  // Start empty until verified against the persisted report on disk so resumed unsaved edits are never skipped as "no new changes"
  const lastSavedSnapshotRef = useRef<string>('');

  // Modals state
  const [isSaveTemplateOpen, setIsSaveTemplateOpen] = useState(false);
  const [isLoadTemplateOpen, setIsLoadTemplateOpen] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [activeViewerImage, setActiveViewerImage] = useState<{ url: string; title: string } | null>(
    null
  );
  const [saveReportError, setSaveReportError] = useState<string | null>(null);
  const [isSavingReport, setIsSavingReport] = useState(false);
  const [saveStage, setSaveStage] = useState<'idle' | 'saving_local' | 'saved_local' | 'pending_cloud' | 'synced' | 'failed'>('idle');
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isDocumentImportOpen, setIsDocumentImportOpen] = useState(false);
  const [lastImportUndo, setLastImportUndo] = useState<ImportUndoRecord | null>(null);
  const [isNameReportModalOpen, setIsNameReportModalOpen] = useState(false);
  const [reportNameToSave, setReportNameToSave] = useState('');
  const [copyToLiveBanner, setCopyToLiveBanner] = useState<string | null>(null);
  const [takeTradeScenarioTarget, setTakeTradeScenarioTarget] = useState<PlannedScenario | null>(null);
  const [editingScenarioTrade, setEditingScenarioTrade] = useState<RecordedTrade | null>(null);
  const [scenarioTradeNotice, setScenarioTradeNotice] = useState<string | null>(null);
  const [focusScrollRequest, setFocusScrollRequest] = useState<{
    timeframe: TimeframeId;
    field: 'swing' | 'internal' | 'fractal';
    seq: number;
  } | null>(null);
  const [focusNavNotice, setFocusNavNotice] = useState<string | null>(null);

  // Opening Candle state
  const [isAddingOc, setIsAddingOc] = useState(initialSessionUI?.unfinishedOc?.isAdding || false);
  const [newOcSession, setNewOcSession] = useState<OpeningCandleSession>(
    initialSessionUI?.unfinishedOc?.session || 'London'
  );
  const [newOcLevel, setNewOcLevel] = useState(initialSessionUI?.unfinishedOc?.level || '');
  const [editingOcId, setEditingOcId] = useState<string | null>(
    initialSessionUI?.unfinishedOc?.editingId || null
  );
  const [editOcSession, setEditOcSession] = useState<OpeningCandleSession>(
    initialSessionUI?.unfinishedOc?.editSession || 'London'
  );
  const [editOcLevel, setEditOcLevel] = useState(initialSessionUI?.unfinishedOc?.editLevel || '');
  const [confirmDeleteOcId, setConfirmDeleteOcId] = useState<string | null>(null);

  // Sub-section drafts state stored in refs to avoid triggering unnecessary re-renders of AnalysisView
  const unfinishedSupplyDemandRef = useRef(initialSessionUI?.unfinishedSupplyDemand || null);
  const unfinishedTfLevelsRef = useRef<Record<string, any>>(initialSessionUI?.unfinishedTfLevels || {});
  const expandedScenariosRef = useRef<Record<string, boolean>>(initialSessionUI?.expandedScenarios || {});
  const pendingSessionCopiesRef = useRef<
    Partial<Record<TimeframeId, Array<{ targetTf: TimeframeId; levelKey: LevelKey; entryId: string }>>>
  >({});

  // Stable ref for onSessionUIChange to prevent dependency loop
  const onSessionUIChangeRef = useRef(onSessionUIChange);
  useEffect(() => {
    onSessionUIChangeRef.current = onSessionUIChange;
  }, [onSessionUIChange]);

  const notifySessionUIChange = useCallback(() => {
    onSessionUIChangeRef.current?.({
      expandedTimeframes,
      unfinishedOc: {
        isAdding: isAddingOc,
        session: newOcSession,
        level: newOcLevel,
        editingId: editingOcId,
        editSession: editOcSession,
        editLevel: editOcLevel,
      },
      unfinishedSupplyDemand: unfinishedSupplyDemandRef.current,
      unfinishedTfLevels: unfinishedTfLevelsRef.current,
      expandedScenarios: expandedScenariosRef.current,
    });
  }, [
    expandedTimeframes,
    isAddingOc,
    newOcSession,
    newOcLevel,
    editingOcId,
    editOcSession,
    editOcLevel,
  ]);

  // Notify parent of UI session changes
  useEffect(() => {
    notifySessionUIChange();
  }, [notifySessionUIChange]);

  // Stable callbacks for child draft changes: updates refs and notifies session without re-rendering AnalysisView
  const handleLevelDraftChange = useCallback((tf: string, levelDraft: any) => {
    unfinishedTfLevelsRef.current = {
      ...unfinishedTfLevelsRef.current,
      [tf]: levelDraft,
    };
    notifySessionUIChange();
  }, [notifySessionUIChange]);

  const handleSupplyDemandDraftChange = useCallback((sdDraft: any) => {
    unfinishedSupplyDemandRef.current = sdDraft;
    notifySessionUIChange();
  }, [notifySessionUIChange]);

  const handleExpandedScenariosChange = useCallback((scnMap: Record<string, boolean>) => {
    expandedScenariosRef.current = scnMap;
    notifySessionUIChange();
  }, [notifySessionUIChange]);

  // Template confirmation state (Phase 3)
  const [templateToConfirm, setTemplateToConfirm] = useState<SavedTemplate | null>(null);

  // Synchronous reference to latest analysis data to prevent stale closures during saves
  const dataRef = useRef<AnalysisData>(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  // Run live clock timer
  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClock(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Update data if initialData changes externally (e.g. from template or report loading)
  useEffect(() => {
    if (initialData && initialData !== dataRef.current) {
      setData(initialData);
      dataRef.current = initialData;
      const bound = Boolean(
        initialIsBoundReport ||
          isEditingExistingReport ||
          (initialData.originalId &&
            initialData.originalId !== 'active_draft' &&
            initialData.originalId !== 'draft')
      );
      setIsBoundToReport(bound);
      isBoundRef.current = bound;
      lastSavedSnapshotRef.current = '';
      prevConfirmedAlignedRef.current = null;
      setAlignmentCelebrationBanner(null);
      setReportHydrationSeq((s) => s + 1);
    }
  }, [initialData, initialIsBoundReport, isEditingExistingReport]);

  // Verify resumed bound analysis against persisted disk report before treating it as having no new changes
  useEffect(() => {
    let cancelled = false;
    const bound = Boolean(
      isBoundRef.current ||
        isEditingExistingReport ||
        (initialData?.originalId &&
          initialData.originalId !== 'active_draft' &&
          initialData.originalId !== 'draft')
    );
    if (!bound) {
      lastSavedSnapshotRef.current = '';
      return;
    }
    const targetId =
      initialData?.originalId &&
      initialData.originalId !== 'active_draft' &&
      initialData.originalId !== 'draft'
        ? initialData.originalId
        : initialData?.id && initialData.id !== 'active_draft' && initialData.id !== 'draft'
        ? initialData.id
        : '';
    if (!targetId) {
      lastSavedSnapshotRef.current = '';
      return;
    }
    getReportById(targetId)
      .then((diskReport) => {
        if (cancelled) return;
        if (diskReport) {
          lastSavedSnapshotRef.current = normalizeReportForContentComparison(diskReport);
        } else {
          lastSavedSnapshotRef.current = '';
        }
      })
      .catch(() => {
        if (!cancelled) lastSavedSnapshotRef.current = '';
      });
    return () => {
      cancelled = true;
    };
  }, [initialData, initialIsBoundReport, isEditingExistingReport]);

  const lastAutosaveCallRef = useRef<number>(0);
  const activeUserIdRef = useRef<string | null>(user?.id || null);

  useEffect(() => {
    activeUserIdRef.current = user?.id || null;
  }, [user?.id]);

  // Monotonic draft sequence counter to protect against in-flight autosave resurrection
  const draftVersionRef = useRef<number>(1);
  const savedReportDraftVersionRef = useRef<number>(0);
  // Stable operation identity and mode for retries of logical save operations
  const pendingSaveIdRef = useRef<string | null>(null);
  const pendingSaveModeRef = useRef<'direct' | 'update_existing' | 'save_as_new'>('direct');
  const pendingSaveTitleRef = useRef<string | undefined>(undefined);

  // Review latest report state for concurrency inspection without losing draft
  const [reviewingReport, setReviewingReport] = useState<SavedReport | null>(null);

  // Synchronous flush handler so leaving AnalysisView (Back, Header nav, Home, Continue Later) preserves pending edits
  const flushPendingWork = useCallback(async () => {
    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    lastAutosaveCallRef.current = 0;
    notifySessionUIChange();

    const latest = dataRef.current || data;
    const bound = Boolean(
      isBoundRef.current ||
        isEditingExistingReport ||
        (latest.originalId && latest.originalId !== 'active_draft' && latest.originalId !== 'draft')
    );

    if (bound || hasMeaningfulAnalysisWork(latest, bound)) {
      await saveDraft(latest);
      if (user && activeUserIdRef.current === user.id) {
        const isAutoSyncOff =
          typeof localStorage !== 'undefined' &&
          localStorage.getItem('abmax_auto_sync_disabled') === 'true';
        if (!isAutoSyncOff) {
          uploadDraftToCloud(user.id, latest).catch(() => {});
        }
      }
    } else {
      // Untouched blank new form: clear any phantom draft so Home doesn't falsely show Continue Analysis
      sessionManager.clearPendingAnalysis();
      await clearDraft().catch(() => {});
    }
  }, [data, isEditingExistingReport, notifySessionUIChange, user]);

  useEffect(() => {
    registerFlushHandler?.(flushPendingWork);
    return () => {
      registerFlushHandler?.(null);
    };
  }, [registerFlushHandler, flushPendingWork]);

  // Clean up pending autosave timers on unmount
  useEffect(() => {
    return () => {
      if (autosaveTimeoutRef.current) {
        clearTimeout(autosaveTimeoutRef.current);
      }
    };
  }, []);

  // Debounced draft autosave with continuous typing bounded maxWait (3000ms)
  const triggerAutosave = useCallback((currentData: AnalysisData) => {
    if (isSavingReportRef.current) return;

    const currentDraftVersion = draftVersionRef.current;
    const initiatingUserId = user?.id || null;
    const now = Date.now();
    const timeSinceFirstKeystroke = lastAutosaveCallRef.current ? now - lastAutosaveCallRef.current : 0;
    const MAX_WAIT_MS = 3000;

    const executeSave = async () => {
      // Abort if a report save is running or if this draft version was already superseded by a successful save
      if (isSavingReportRef.current || currentDraftVersion <= savedReportDraftVersionRef.current) return;
      lastAutosaveCallRef.current = 0;
      try {
        await saveDraft(currentData);

        // Re-check after async write: if a report save succeeded while saveDraft was awaiting, do not resurrect
        if (currentDraftVersion <= savedReportDraftVersionRef.current) {
          await clearDraft(currentData.updatedAt).catch(() => {});
          return;
        }

        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setAutosaveStatus(`Draft autosaved at ${timeStr}`);

        // Cloud synchronization only if user is still logged into the SAME account and Auto-Sync is not disabled
        const isAutoSyncOff = typeof localStorage !== 'undefined' && localStorage.getItem('abmax_auto_sync_disabled') === 'true';

        if (initiatingUserId && activeUserIdRef.current === initiatingUserId && !isAutoSyncOff) {
          setSyncStatus('syncing');
          await uploadDraftToCloud(initiatingUserId, currentData);
          if (activeUserIdRef.current === initiatingUserId) {
            setSyncStatus('synced');
            setLastSyncedAt(Date.now());
          }
        } else {
          setSyncStatus('local');
        }
      } catch (err) {
        console.error('Autosave failed', err);
        setAutosaveStatus('Autosave failed (local storage full or blocked)');
        if (initiatingUserId) setSyncStatus('error');
      }
    };

    setAutosaveStatus('Saving changes...');

    // If typing continuously and maxWait has elapsed, flush immediately
    if (lastAutosaveCallRef.current > 0 && timeSinceFirstKeystroke >= MAX_WAIT_MS) {
      if (autosaveTimeoutRef.current) {
        clearTimeout(autosaveTimeoutRef.current);
      }
      executeSave();
      return;
    }

    if (!lastAutosaveCallRef.current) {
      lastAutosaveCallRef.current = now;
    }

    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
    }

    autosaveTimeoutRef.current = setTimeout(executeSave, 800);
  }, [user]);

  // Modify report save choices state (Safe save choices when modifying an existing report)
  const [isModifySaveChoiceOpen, setIsModifySaveChoiceOpen] = useState(false);
  const [modifyConflictState, setModifyConflictState] = useState<{
    type: 'deleted' | 'concurrency';
    message: string;
    currentRevision?: number;
    expectedRevision?: number;
  } | null>(null);

  const onAnalysisDataChangeRef = useRef(onAnalysisDataChange);
  useEffect(() => {
    onAnalysisDataChangeRef.current = onAnalysisDataChange;
  }, [onAnalysisDataChange]);

  // Synchronous and pure state updater: notifies autosave and parent outside of React's render/reconciliation phase
  const updateAnalysis = (updater: (prev: AnalysisData) => AnalysisData) => {
    draftVersionRef.current++;
    const prev = dataRef.current || data;
    const next = updater(prev);
    dataRef.current = next;
    setData(next);
    triggerAutosave(next);
    onAnalysisDataChangeRef.current?.(next);
  };

  // Determine active visibility configuration
  const activeVisibility: WorkspaceVisibilityConfig =
    workspaceVisibility || data.visibilityConfig || DEFAULT_VISIBILITY_CONFIG;

  // Separate UI-visible editor timeframes from alignment scope timeframes
  const enabledTimeframes = getEnabledEditorTimeframes(activeVisibility);
  const alignmentTimeframes = getAlignmentTimeframes(activeVisibility);

  // Alignment Calculation strictly across selected alignment timeframes
  const alignment = calculateOverallAlignment(data.timeframes, alignmentTimeframes);
  const confirmedAlignment = areRequiredTimeframesConfirmedAligned(
    data.timeframes,
    alignmentTimeframes
  );
  const [alignmentCelebrationBanner, setAlignmentCelebrationBanner] = useState<{
    bias: 'Bullish' | 'Bearish';
    count: number;
  } | null>(null);
  const prevConfirmedAlignedRef = useRef<boolean | null>(null);

  const onEmitNotificationRef = useRef(onEmitNotification);
  useEffect(() => {
    onEmitNotificationRef.current = onEmitNotification;
  }, [onEmitNotification]);

  useEffect(() => {
    const isNowAligned = confirmedAlignment.aligned;
    if (prevConfirmedAlignedRef.current === null) {
      prevConfirmedAlignedRef.current = isNowAligned;
      return;
    }
    if (!prevConfirmedAlignedRef.current && isNowAligned && confirmedAlignment.bias) {
      if (featurePreferences.enableAlignmentCelebration !== false) {
        setAlignmentCelebrationBanner({
          bias: confirmedAlignment.bias,
          count: alignmentTimeframes.length,
        });
      }
      if (featurePreferences.enableAlignmentNotifications !== false && onEmitNotificationRef.current) {
        const latest = dataRef.current || data;
        const targetReportId = isBoundRef.current ? (latest.originalId || latest.id) : undefined;
        onEmitNotificationRef.current({
          type: 'confirmed_alignment',
          title: `All alignment timeframes aligned — ${confirmedAlignment.bias}`,
          message: `${latest.pair} confirmed ${confirmedAlignment.bias} alignment across ${alignmentTimeframes.length} alignment timeframes.`,
          triggerReason: `Confirmed alignment across: ${alignmentTimeframes.map((t) => getTimeframeDisplayLabel(t)).join(', ')}`,
          pair: latest.pair,
          dedupeKey: `align_${latest.id}_${confirmedAlignment.bias}_${alignmentTimeframes.join('_')}`,
          deepLink: {
            view: 'analysis',
            reportId: targetReportId,
          },
        });
      }
    } else if (!isNowAligned) {
      setAlignmentCelebrationBanner(null);
    }
    prevConfirmedAlignedRef.current = isNowAligned;
  }, [
    confirmedAlignment.aligned,
    confirmedAlignment.bias,
    alignmentTimeframes,
    featurePreferences.enableAlignmentCelebration,
    featurePreferences.enableAlignmentNotifications,
  ]);

  // Timeframe expansion toggle
  // Keep the same timeframe header visible after collapse or save, preventing jump to scenarios or bottom
  const keepTimeframeHeaderVisible = (tf: TimeframeId) => {
    // Double requestAnimationFrame ensures React has committed the DOM update and the browser has recalculated the collapsed layout
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById(`section-${tf}`);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const navOffset = window.scrollY <= 80 ? 75 : 20;
        // If the header is outside the comfortable viewport window (scrolled above or pushed below)
        if (rect.top < 60 || rect.top > window.innerHeight - 100) {
          const targetY = window.scrollY + rect.top - navOffset;
          window.scrollTo({ top: Math.max(0, targetY), behavior: 'auto' });
        }
      });
    });
  };

  // Timeframe expansion toggle (preserves entered values and maintains header visibility on manual collapse)
  const toggleTimeframeExpand = (tf: TimeframeId) => {
    setExpandedTimeframes((prev) => {
      const willExpand = !prev[tf];
      if (!willExpand) {
        keepTimeframeHeaderVisible(tf);
      }
      return {
        ...prev,
        [tf]: willExpand,
      };
    });
  };

  // Overall Bias change
  const handleOverallBiasChange = (tf: TimeframeId, bias: TimeframeData['overallBias']) => {
    updateAnalysis((prev) => ({
      ...prev,
      timeframes: {
        ...prev.timeframes,
        [tf]: {
          ...(prev.timeframes[tf] || createEmptyTimeframeData(tf)),
          overallBias: bias,
        },
      },
    }));
  };

  // Deep field updates
  const handleUpdateDeepTimeframe = (
    tf: TimeframeId,
    updater: (prev: TimeframeData) => TimeframeData
  ) => {
    updateAnalysis((prev) => ({
      ...prev,
      timeframes: {
        ...prev.timeframes,
        [tf]: updater(prev.timeframes[tf] || createEmptyTimeframeData(tf)),
      },
    }));
  };

  // Phase 1: Save deep analysis across any timeframe: immediately persists draft to IndexedDB, verifies read-back, automatically collapses editor, keeps header visible
  const handleSaveDeep = async (tf: TimeframeId): Promise<{ success: boolean; error?: string }> => {
    try {
      const currentLatest = dataRef.current || data;
      const currentTfData = currentLatest.timeframes[tf] || createEmptyTimeframeData(tf);
      const updatedData: AnalysisData = {
        ...currentLatest,
        timeframes: {
          ...currentLatest.timeframes,
          [tf]: {
            ...currentTfData,
            isSaved: true,
          },
        },
      };
      // Persist draft to IndexedDB immediately
      await saveDraft(updatedData);
      const verifiedDraft = await getDraft();
      if (!verifiedDraft) {
        throw new Error('Local draft verification failed after saving deep analysis.');
      }
      delete pendingSessionCopiesRef.current[tf];
      dataRef.current = updatedData;
      setData(updatedData);
      // Automatically collapse the editor
      setExpandedTimeframes((prev) => ({
        ...prev,
        [tf]: false,
      }));
      setAutosaveStatus(
        `Draft saved locally at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      );
      if (user) {
        uploadDraftToCloud(user.id, updatedData).catch((err) =>
          console.warn('Background cloud draft sync failed:', err)
        );
      }
      // Single layout-aware repositioning: keep that same timeframe's header comfortably visible below navigation. Never jump to scenarios or bottom of page.
      keepTimeframeHeaderVisible(tf);
      return { success: true };
    } catch (err) {
      console.error(`Failed to save deep analysis for timeframe ${tf}:`, err);
      const msg = (err as Error).message || 'Failed to persist deep analysis to local storage.';
      return { success: false, error: msg };
    }
  };

  // Phase 1: Edit deep analysis (unlocks fields, expands timeframe, keeps user at that timeframe)
  const handleEditDeep = (tf: TimeframeId) => {
    updateAnalysis((prev) => ({
      ...prev,
      timeframes: {
        ...prev.timeframes,
        [tf]: {
          ...(prev.timeframes[tf] || createEmptyTimeframeData(tf)),
          isSaved: false,
        },
      },
    }));
    setExpandedTimeframes((prev) => ({ ...prev, [tf]: true }));
    keepTimeframeHeaderVisible(tf);
  };

  // Copy a newly saved or edited Deep Level independently into selected target timeframes
  const handleCopyLevelToTimeframes = ({
    sourceTimeframe,
    levelKey,
    entry,
    targetTimeframes,
  }: {
    sourceTimeframe: TimeframeId;
    levelKey: LevelKey;
    entry: DeepLevelEntry;
    targetTimeframes: TimeframeId[];
  }) => {
    const cleanTargets = (targetTimeframes || []).filter((t) => t !== sourceTimeframe);
    if (cleanTargets.length === 0) return;
    const baseTs = Date.now();
    const plannedCopies = cleanTargets.map((targetTf, idx) => ({
      targetTf,
      entryId: `lvl_${baseTs}_${idx}_${Math.random().toString(36).substring(2, 7)}`,
    }));
    const createdTracker: Array<{ targetTf: TimeframeId; levelKey: LevelKey; entryId: string }> = [];
    updateAnalysis((prev) => {
      const nextTimeframes = { ...prev.timeframes };
      plannedCopies.forEach(({ targetTf, entryId }) => {
        const prevTf = nextTimeframes[targetTf] || createEmptyTimeframeData(targetTf);
        const existingList = prevTf[levelKey] || [];
        const normalizedCandidate = (entry.level || '').trim().toLowerCase();
        const alreadyExists = existingList.some(
          (item) =>
            (item.sourceTimeframe === sourceTimeframe && item.sourceLevelId === entry.id) ||
            (normalizedCandidate && (item.level || '').trim().toLowerCase() === normalizedCandidate)
        );
        if (alreadyExists) return;
        const copiedEntry: DeepLevelEntry = {
          id: entryId,
          level: entry.level,
          note: entry.note,
          sourceTimeframe,
          sourceLevelId: entry.id,
        };
        createdTracker.push({ targetTf, levelKey, entryId });
        nextTimeframes[targetTf] = {
          ...prevTf,
          [levelKey]: [...existingList, copiedEntry],
        };
      });
      return {
        ...prev,
        timeframes: nextTimeframes,
      };
    });
    if (createdTracker.length > 0) {
      pendingSessionCopiesRef.current[sourceTimeframe] = [
        ...(pendingSessionCopiesRef.current[sourceTimeframe] || []),
        ...createdTracker,
      ];
    }
  };

  // Cancel deep analysis edits: discards unsaved changes, removes any copies spawned during the cancelled edit, stops debounced autosave resurrection, restores exact snapshot
  const handleCancelDeep = async (tf: TimeframeId, restoredTfData: TimeframeData) => {
    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    lastAutosaveCallRef.current = 0;

    if (unfinishedTfLevelsRef.current && unfinishedTfLevelsRef.current[tf]) {
      const nextLevelsDraft = { ...unfinishedTfLevelsRef.current };
      delete nextLevelsDraft[tf];
      unfinishedTfLevelsRef.current = nextLevelsDraft;
      notifySessionUIChange();
    }

    const sessionCopies = pendingSessionCopiesRef.current[tf] || [];
    delete pendingSessionCopiesRef.current[tf];

    const currentLatest = dataRef.current || data;
    const nextTimeframes: AnalysisData['timeframes'] = {
      ...currentLatest.timeframes,
      [tf]: deepClone(restoredTfData),
    };
    if (sessionCopies.length > 0) {
      const copyIdsByTarget = new Map<string, Set<string>>();
      for (const item of sessionCopies) {
        const key = `${item.targetTf}::${item.levelKey}`;
        const set = copyIdsByTarget.get(key) || new Set<string>();
        set.add(item.entryId);
        copyIdsByTarget.set(key, set);
      }
      for (const [compoundKey, idSet] of copyIdsByTarget.entries()) {
        const [targetTf, levelKey] = compoundKey.split('::') as [TimeframeId, LevelKey];
        if (targetTf === tf) continue;
        const targetData = nextTimeframes[targetTf];
        if (targetData && Array.isArray(targetData[levelKey])) {
          nextTimeframes[targetTf] = {
            ...targetData,
            [levelKey]: (targetData[levelKey] || []).filter((entry) => !idSet.has(entry.id)),
          };
        }
      }
    }

    const nextData: AnalysisData = {
      ...currentLatest,
      timeframes: nextTimeframes,
    };
    dataRef.current = nextData;
    setData(nextData);
    onAnalysisDataChangeRef.current?.(nextData);

    setExpandedTimeframes((prev) => ({
      ...prev,
      [tf]: false,
    }));

    const bound = Boolean(
      isBoundRef.current ||
        isEditingExistingReport ||
        (nextData.originalId && nextData.originalId !== 'active_draft' && nextData.originalId !== 'draft')
    );
    if (bound || hasMeaningfulAnalysisWork(nextData, bound)) {
      await saveDraft(nextData).catch(() => {});
    } else {
      await clearDraft().catch(() => {});
    }
    keepTimeframeHeaderVisible(tf);
  };

  // Reset deep analysis (clears deep fields & chart image after confirmation, preserves overall bias)
  const handleResetDeep = async (tf: TimeframeId) => {
    const existingImgId = data.timeframes[tf]?.chartImageId;
    if (existingImgId) {
      await deleteImage(existingImgId);
    }

    const empty = createEmptyTimeframeData(tf);
    updateAnalysis((prev) => ({
      ...prev,
      timeframes: {
        ...prev.timeframes,
        [tf]: {
          ...empty,
          overallBias: prev.timeframes[tf]?.overallBias || '',
          biasMode: prev.timeframes[tf]?.biasMode,
          isSaved: false,
        },
      },
    }));
  };

  // Image attachment
  const handleAttachImage = async (tf: TimeframeId, dataUrl: string) => {
    try {
      const existingImgId = data.timeframes[tf]?.chartImageId;
      if (existingImgId) {
        await deleteImage(existingImgId);
      }
      const newId = await saveImage(dataUrl, `${tf} Chart`);
      updateAnalysis((prev) => ({
        ...prev,
        timeframes: {
          ...prev.timeframes,
          [tf]: {
            ...(prev.timeframes[tf] || createEmptyTimeframeData(tf)),
            chartImageId: newId,
          },
        },
      }));
    } catch (e) {
      console.error('Failed to attach chart image', e);
    }
  };

  // Image remove
  const handleRemoveImage = async (tf: TimeframeId) => {
    const existingImgId = data.timeframes[tf]?.chartImageId;
    if (existingImgId) {
      await deleteImage(existingImgId);
      updateAnalysis((prev) => ({
        ...prev,
        timeframes: {
          ...prev.timeframes,
          [tf]: {
            ...(prev.timeframes[tf] || createEmptyTimeframeData(tf)),
            chartImageId: undefined,
          },
        },
      }));
    }
  };

  // View image
  const handleViewImage = async (imageId: string, title: string) => {
    const url = await getImage(imageId);
    if (url) {
      setActiveViewerImage({ url, title });
    }
  };

  // Major Liquidity Toggle
  const handleToggleLiquidity = (item: MajorLiquidityItem) => {
    updateAnalysis((prev) => {
      const current = prev.crossedLiquidity || [];
      const exists = current.includes(item);
      return {
        ...prev,
        crossedLiquidity: exists
          ? current.filter((x) => x !== item)
          : [...current, item],
      };
    });
  };

  // Supply & Demand Handlers
  const handleAddSDLevel = (level: SupplyDemandLevel) => {
    updateAnalysis((prev) => ({
      ...prev,
      supplyDemandLevels: [...(prev.supplyDemandLevels || []), level],
    }));
  };

  const handleUpdateSDLevel = (updated: SupplyDemandLevel) => {
    updateAnalysis((prev) => ({
      ...prev,
      supplyDemandLevels: (prev.supplyDemandLevels || []).map((l) =>
        l.id === updated.id ? updated : l
      ),
    }));
  };

  const handleRemoveSDLevel = (id: string) => {
    updateAnalysis((prev) => ({
      ...prev,
      supplyDemandLevels: (prev.supplyDemandLevels || []).filter((l) => l.id !== id),
    }));
  };

  const handleToggleSDVisibility = (id: string) => {
    updateAnalysis((prev) => ({
      ...prev,
      supplyDemandLevels: (prev.supplyDemandLevels || []).map((l) =>
        l.id === id ? { ...l, showInTimeframe: !l.showInTimeframe } : l
      ),
    }));
  };

  // Opening Candle Handlers (Phase 3)
  const handleStartAddOc = () => {
    setIsAddingOc(true);
    setNewOcSession('London');
    setNewOcLevel('');
    setEditingOcId(null);
    setConfirmDeleteOcId(null);
  };

  const handleCancelAddOc = () => {
    setIsAddingOc(false);
    setNewOcSession('London');
    setNewOcLevel('');
  };

  const handleSaveNewOc = () => {
    if (!newOcLevel.trim()) {
      handleCancelAddOc();
      return;
    }
    const newEntry: OpeningCandleEntry = {
      id: `oc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      session: newOcSession,
      level: newOcLevel, // preserves exact price string including trailing zeros
    };
    updateAnalysis((prev) => ({
      ...prev,
      openingCandles: [...(prev.openingCandles || []), newEntry],
    }));
    setIsAddingOc(false);
    setNewOcSession('London');
    setNewOcLevel('');
  };

  const handleStartEditOc = (entry: OpeningCandleEntry) => {
    setEditingOcId(entry.id);
    setEditOcSession(entry.session);
    setEditOcLevel(entry.level);
    setIsAddingOc(false);
    setConfirmDeleteOcId(null);
  };

  const handleCancelEditOc = () => {
    setEditingOcId(null);
    setEditOcLevel('');
  };

  const handleSaveEditOc = (id: string) => {
    updateAnalysis((prev) => ({
      ...prev,
      openingCandles: (prev.openingCandles || []).map((entry) =>
        entry.id === id ? { ...entry, session: editOcSession, level: editOcLevel } : entry
      ),
    }));
    setEditingOcId(null);
    setEditOcLevel('');
  };

  const handleConfirmRemoveOc = (id: string) => {
    updateAnalysis((prev) => ({
      ...prev,
      openingCandles: (prev.openingCandles || []).filter((entry) => entry.id !== id),
    }));
    setConfirmDeleteOcId(null);
  };


  // In-memory recovery backup export when save fails (Phase 2)
  const handleExportInMemoryBackup = async () => {
    try {
      const currentLatest = dataRef.current || data;
      const backup = {
        version: 1,
        exportedAt: new Date().toISOString(),
        app: 'ABMAX_ANALYSIS' as const,
        recoveredAnalysis: currentLatest,
        note: 'In-memory recovery snapshot exported due to local storage save interruption.',
      };
      const jsonStr = JSON.stringify(backup, null, 2);
      const filename = `abmax_recovery_${currentLatest.pair || 'analysis'}_${new Date().toISOString().slice(0, 10)}.json`;
      await exportTextOrDownload(jsonStr, filename, 'application/json');
    } catch (e) {
      console.error('Failed to export in-memory recovery backup', e);
    }
  };

  // Save Scenario directly (persists to draft if new, or to report if editing)
  const handleSaveScenarioDirectly = async () => {
    const currentLatest = dataRef.current || data;
    if (isEditingExistingReport) {
      const now = Date.now();
      const updatedReport: SavedReport = {
        ...currentLatest,
        updatedAt: now,
        status: 'Modified',
        isModified: true,
      };
      await saveReport(updatedReport);
      if (user) {
        uploadReportToCloud(user.id, updatedReport).catch(console.error);
      }
    } else {
      await saveDraft(currentLatest);
      if (user) {
        uploadDraftToCloud(user.id, currentLatest).catch(console.error);
      }
    }
  };

  // Execute Save Report with specified or existing title and explicit saveMode (Phase 2, Phase 3, Safe Save Choices)
  const executeSaveReport = async (
    overrideTitle?: string,
    saveMode: 'direct' | 'update_existing' | 'save_as_new' = 'direct'
  ) => {
    if (isSavingReportRef.current) return;
    isSavingReportRef.current = true;
    pendingSaveModeRef.current = saveMode;
    pendingSaveTitleRef.current = overrideTitle;
    setIsSavingReport(true);
    setSaveReportError(null);
    setSaveStage('saving_local');
    setAutosaveStatus('Saving on this device…');

    // Cancel pending draft autosave so it cannot resurrect after clearDraft
    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }

    const now = Date.now();
    const latestData = dataRef.current || data;
    const isSaveAsNew = saveMode === 'save_as_new';
    const isUpdateExisting = saveMode === 'update_existing';
    const isEditing = isSaveAsNew ? false : (isUpdateExisting || isEditingExistingReport);

    // Determine genuine stable report ID: never leak active_draft
    let targetId: string;
    if (isSaveAsNew) {
      // Only reuse pendingSaveId when retrying a failed Save as New; otherwise mint a fresh ID
      targetId =
        pendingSaveIdRef.current ||
        `rep_${now}_${Math.random().toString(36).substring(2, 9)}`;
      pendingSaveIdRef.current = targetId;
    } else if (isUpdateExisting) {
      targetId =
        latestData.originalId &&
        latestData.originalId !== 'active_draft' &&
        latestData.originalId !== 'draft'
          ? latestData.originalId
          : initialData?.id && initialData.id !== 'active_draft' && initialData.id !== 'draft'
          ? initialData.id
          : latestData.id && latestData.id !== 'active_draft' && latestData.id !== 'draft'
          ? latestData.id
          : `rep_${now}_${Math.random().toString(36).substring(2, 9)}`;
    } else {
      targetId =
        isEditingExistingReport &&
        initialData?.id &&
        initialData.id !== 'active_draft' &&
        initialData.id !== 'draft'
          ? initialData.id
          : latestData.id && latestData.id !== 'active_draft' && latestData.id !== 'draft'
          ? latestData.id
          : latestData.originalId &&
            latestData.originalId !== 'active_draft' &&
            latestData.originalId !== 'draft'
          ? latestData.originalId
          : `rep_${now}_${Math.random().toString(36).substring(2, 9)}`;
    }

    // Clean title: use overrideTitle if provided, else latestData.title
    const effectiveTitle = overrideTitle !== undefined ? overrideTitle : (latestData.title || '');
    const cleanTitle = effectiveTitle.trim();

    // Ensure core timeframes exist and preserve all extended/hidden/unrecognized keys
    const cleanTimeframes = { ...latestData.timeframes };
    for (const tf of TIMEFRAME_ORDER) {
      if (!cleanTimeframes[tf]) {
        cleanTimeframes[tf] = createEmptyTimeframeData(tf);
      }
    }

    // Preserve existing OC entries and capture unfinished non-empty inputs
    let finalOpeningCandles = [...(latestData.openingCandles || [])];
    if (isAddingOc && newOcLevel.trim()) {
      finalOpeningCandles.push({
        id: `oc_${now}_${Math.random().toString(36).substring(2, 7)}`,
        session: newOcSession,
        level: newOcLevel.trim(),
      });
    } else if (editingOcId && editOcLevel.trim()) {
      finalOpeningCandles = finalOpeningCandles.map((entry) =>
        entry.id === editingOcId ? { ...entry, session: editOcSession, level: editOcLevel.trim() } : entry
      );
    }

    const effectiveCreatedAt = isSaveAsNew
      ? now
      : (isEditing && (initialData.createdAt || latestData.createdAt)
          ? (initialData.createdAt || latestData.createdAt)
          : (latestData.createdAt || now));

    // Preserve genuine entered analysis date and time; do not replace with today on Save as New
    const effectiveDate = latestData.date || new Date().toISOString().slice(0, 10);
    const effectiveTime = latestData.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

    const effectiveStatus: 'Original' | 'Modified' = isSaveAsNew ? 'Original' : (isEditing ? 'Modified' : 'Original');
    const effectiveIsModified = isSaveAsNew ? false : isEditing;
    const effectiveCopiedFrom = isSaveAsNew
      ? (initialData?.id || latestData.originalId || latestData.id)
      : (latestData.copiedFromId || (initialData as any)?.copiedFromId || undefined);

    const reportPayload: SavedReport = {
      ...latestData,
      id: targetId,
      originalId: isSaveAsNew ? undefined : latestData.originalId,
      sourceRevision: isSaveAsNew ? undefined : latestData.sourceRevision,
      title: cleanTitle || undefined,
      pair: latestData.pair || 'XAUUSD',
      date: effectiveDate,
      time: effectiveTime,
      session: latestData.session || 'London',
      analysisTiming: latestData.analysisTiming || 'On time',
      timeframes: cleanTimeframes,
      crossedLiquidity: latestData.crossedLiquidity || [],
      majorLiquidityWatchlist: latestData.majorLiquidityWatchlist || '',
      supplyDemandLevels: latestData.supplyDemandLevels || [],
      openingCandles: finalOpeningCandles,
      retailStrategies: latestData.retailStrategies || [],
      scenarios: latestData.scenarios || [],
      // Avoid duplicating or double-counting recorded trade history in Save as New
      trades: isSaveAsNew ? [] : (latestData.trades || []),
      overallNotes: latestData.overallNotes || '',
      visibilityConfig: activeVisibility,
      focusConfig: latestData.focusConfig
        ? deepClone(latestData.focusConfig)
        : undefined,
      updatedAt: now,
      createdAt: effectiveCreatedAt,
      status: effectiveStatus,
      isModified: effectiveIsModified,
      copiedFromId: effectiveCopiedFrom,
      revision: isSaveAsNew ? 1 : latestData.revision,
    };
    delete (reportPayload as any).pendingSaveId;

    console.info(`[Report Lifecycle] Operation=save_report ID=${targetId} Mode=${saveMode} IsEditing=${isEditing} TargetRev=${(latestData.revision || 0) + 1}`);

    try {
      const saveSnapshotVersion = draftVersionRef.current;
      savedReportDraftVersionRef.current = saveSnapshotVersion;

      let savedRecord: SavedReport;

      if (saveMode === 'update_existing') {
        const sourceRev = latestData.sourceRevision || (initialData as any)?.sourceRevision || initialData?.revision || 1;
        const atomicRes = await updateReportAtomically(reportPayload, sourceRev);

        if (atomicRes.notFound) {
          setIsSavingReport(false);
          isSavingReportRef.current = false;
          setModifyConflictState({
            type: 'deleted',
            message: 'The original report was not found in storage. It may have been deleted in another window, session, or device. Would you like to save your edits as a new report instead?',
          });
          setIsModifySaveChoiceOpen(true);
          return;
        }

        if (atomicRes.conflict) {
          setIsSavingReport(false);
          isSavingReportRef.current = false;
          setModifyConflictState({
            type: 'concurrency',
            message: `The report on disk has been updated to revision ${atomicRes.currentRevision} (your editing baseline was revision ${atomicRes.expectedRevision}).`,
            currentRevision: atomicRes.currentRevision,
            expectedRevision: atomicRes.expectedRevision,
          });
          setIsModifySaveChoiceOpen(true);
          return;
        }

        if (!atomicRes.success || !atomicRes.report) {
          throw new Error(atomicRes.error || 'Failed to update report atomically');
        }

        savedRecord = atomicRes.report;
      } else {
        savedRecord = await saveReport(reportPayload);
      }

      console.info(`[Report Lifecycle] Operation=save_report_success ID=${savedRecord.id} Revision=${savedRecord.revision} TxResult=COMMITTED`);
      setSaveStage('saved_local');
      setAutosaveStatus('Saved on this device');

      // 2. Draft clearing & input preservation: only clear draft if user didn't type new inputs during async save
      if (draftVersionRef.current === saveSnapshotVersion) {
        await clearDraft(now);
      } else {
        // User typed inputs while saving: preserve their new keystrokes in draft
        await saveDraft(dataRef.current);
      }

      // Clear pending save operation identity now that the save has successfully committed
      if (latestData.pendingSaveId) delete latestData.pendingSaveId;
      if (dataRef.current.pendingSaveId) delete dataRef.current.pendingSaveId;
      pendingSaveIdRef.current = null;

      // Update in-memory state with finalized report ID and revision
      // If Save as New, transition identity so future saves target the new report, never the old one
      const nextOriginalId = isSaveAsNew ? savedRecord.id : (latestData.originalId || savedRecord.id);
      const nextSourceRev = savedRecord.revision || 1;

      const nextDataState: AnalysisData = {
        ...dataRef.current,
        ...savedRecord,
        originalId: nextOriginalId,
        sourceRevision: nextSourceRev,
        isModified: false,
      };
      dataRef.current = nextDataState;
      setData(nextDataState);
      onAnalysisDataChangeRef.current?.(nextDataState);

      // 3. Cloud synchronization if user is signed in
      if (user) {
        setSaveStage('pending_cloud');
        setSyncStatus('syncing');
        setAutosaveStatus('Pending cloud sync');
        try {
          console.info(`[Report Lifecycle] Operation=cloud_upload_start ID=${savedRecord.id} Revision=${savedRecord.revision}`);
          const cloudRes = await uploadReportToCloud(user.id, savedRecord);
          if (cloudRes.success) {
            if (draftVersionRef.current === saveSnapshotVersion) {
              await clearDraftFromCloud(user.id);
            } else {
              await uploadDraftToCloud(user.id, dataRef.current).catch(() => {});
            }
            setSaveStage('synced');
            setSyncStatus('synced');
            setAutosaveStatus('Synced');
            setLastSyncedAt(Date.now());
            console.info(`[Report Lifecycle] Operation=cloud_upload_success ID=${savedRecord.id}`);
          } else if (cloudRes.conflict) {
            setSaveStage('pending_cloud');
            setSyncStatus('error');
            console.warn(`[Report Lifecycle] Operation=cloud_upload_conflict ID=${savedRecord.id}`);
          } else {
            setSaveStage('pending_cloud');
            setSyncStatus('error');
            console.warn(`[Report Lifecycle] Operation=cloud_upload_pending ID=${savedRecord.id}: ${cloudRes.error}`);
          }
        } catch (cloudErr) {
          console.warn('[Report Lifecycle] Operation=cloud_upload_network_error', cloudErr);
          setSaveStage('pending_cloud');
          setSyncStatus('error');
        }
      }

      // 4. Keep editor open, bound to the saved report
      pendingSaveIdRef.current = null;
      pendingSessionCopiesRef.current = {};
      setIsBoundToReport(true);
      isBoundRef.current = true;
      lastSavedSnapshotRef.current = normalizeReportForContentComparison(savedRecord);
      onBoundReportChange?.(true, savedRecord.id);
      if (isSaveAsNew) {
        onEditingExistingChange?.(false);
      }

      const noticeMsg = isSaveAsNew
        ? `Saved as new report (${cleanTitle || savedRecord.pair})${
            (latestData.trades || []).length > 0
              ? ' — saved trades remain on original report'
              : ''
          }`
        : isUpdateExisting
        ? `Updated report (Rev ${nextSourceRev})`
        : `Saved report (${cleanTitle || savedRecord.pair})`;
      setAutosaveStatus(noticeMsg);
      setSaveNotice(noticeMsg);
      setTimeout(() => {
        setSaveNotice((prev) => (prev === noticeMsg ? null : prev));
      }, 4500);
    } catch (err) {
      console.error(`[Report Lifecycle] Operation=save_report_failed ID=${targetId}:`, err);
      setSaveStage('failed');
      setAutosaveStatus('Save failed — your analysis is still open');
      setSaveReportError((err as Error).message || 'Save failed — your analysis is still open');
    } finally {
      setIsSavingReport(false);
      isSavingReportRef.current = false;
    }
  };

  // Handler for Option 1 in ModifySaveChoiceModal: Update Existing Report (Atomic Single-Transaction)
  const handleConfirmUpdateExisting = async () => {
    setModifyConflictState(null);
    setIsModifySaveChoiceOpen(false);
    const latestData = dataRef.current || data;
    await executeSaveReport(latestData.title, 'update_existing');
  };

  // Handler for Review Latest Version during concurrency conflict (does NOT discard current draft)
  const handleReviewLatest = async () => {
    const latestData = dataRef.current || data;
    const targetId = (latestData.originalId && latestData.originalId !== 'active_draft' && latestData.originalId !== 'draft')
      ? latestData.originalId
      : (initialData?.id && initialData.id !== 'active_draft' ? initialData.id : latestData.id);
    const rep = await getReportById(targetId);
    if (rep) {
      setReviewingReport(rep);
    }
  };

  // Handler for Option 2 in ModifySaveChoiceModal: Save as New Report
  const handleConfirmSaveAsNew = async () => {
    setModifyConflictState(null);
    setIsModifySaveChoiceOpen(false);
    const latestData = dataRef.current || data;
    await executeSaveReport(latestData.title, 'save_as_new');
  };

  // Retry failed save using the exact failed logical save mode (direct, update_existing, or save_as_new)
  const handleRetrySave = () => {
    if (isSavingReportRef.current) return;
    if (saveStage === 'failed') {
      executeSaveReport(pendingSaveTitleRef.current, pendingSaveModeRef.current);
      return;
    }
    handleSaveReport();
  };

  // Register inline AnalysisView dialogs on the Android hardware back LIFO stack
  useEffect(() => {
    if (!templateToConfirm) return;
    return registerBackHandler(() => setTemplateToConfirm(null));
  }, [templateToConfirm]);

  useEffect(() => {
    if (!isNameReportModalOpen) return;
    return registerBackHandler(() => setIsNameReportModalOpen(false));
  }, [isNameReportModalOpen]);

  useEffect(() => {
    if (!isModifySaveChoiceOpen) return;
    return registerBackHandler(() => {
      if (!isSavingReportRef.current) {
        setIsModifySaveChoiceOpen(false);
        setModifyConflictState(null);
      }
    });
  }, [isModifySaveChoiceOpen]);

  // Primary Save button click:
  // If bound to an existing saved report, updates it in place (opening conflict dialog only on deleted/concurrency error).
  // If fresh analysis, prompts for optional title if missing and saves new report.
  const handleSaveReport = () => {
    if (isSavingReportRef.current) return;
    const latestData = dataRef.current || data;
    const isBound = Boolean(
      isBoundRef.current ||
        isEditingExistingReport ||
        (latestData.originalId && latestData.originalId !== 'active_draft' && latestData.originalId !== 'draft')
    );

    if (isBound) {
      const currentContent = normalizeReportForContentComparison(latestData);
      if (lastSavedSnapshotRef.current && currentContent === lastSavedSnapshotRef.current) {
        const msg = 'Saved · no new changes';
        setAutosaveStatus(msg);
        setSaveNotice(msg);
        setSaveStage('saved_local');
        setTimeout(() => setSaveNotice((prev) => (prev === msg ? null : prev)), 3000);
        return;
      }

      executeSaveReport(latestData.title, 'update_existing');
      return;
    }

    const currentTitle = (latestData.title || '').trim();
    if (currentTitle.length > 0) {
      executeSaveReport(currentTitle, 'direct');
    } else {
      setReportNameToSave('');
      setIsNameReportModalOpen(true);
    }
  };

  // Explicit Save as New Report: always creates a distinct new report copy even if content hasn't changed,
  // preserves original untouched, excludes saved trades, and binds editor to the newly created report.
  const handleSaveAsNewReport = () => {
    if (isSavingReportRef.current) return;
    const latestData = dataRef.current || data;
    executeSaveReport(latestData.title, 'save_as_new');
  };

  // Continue Later (flushes pending draft & UI state cleanly and returns Home)
  const handleContinueLater = async () => {
    try {
      await flushPendingWork();
      onNavigateHome();
    } catch (err) {
      console.error('Failed to save draft for later', err);
    }
  };

  // Save Template (Phase 3: includes timeframes, OC levels, retail strategies, notes, scenarios; excludes executed trades)
  const handleSaveTemplate = async (templateName: string) => {
    const latest = dataRef.current || data;
    const tmplId = `tmpl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const tmpl: SavedTemplate = {
      id: tmplId,
      name: templateName,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      data: {
        pair: latest.pair,
        title: latest.title,
        session: latest.session,
        timezone: latest.timezone,
        analysisTiming: latest.analysisTiming,
        timeframes: JSON.parse(JSON.stringify(latest.timeframes || {})),
        crossedLiquidity: [...(latest.crossedLiquidity || [])],
        majorLiquidityWatchlist: latest.majorLiquidityWatchlist || '',
        supplyDemandLevels: JSON.parse(JSON.stringify(latest.supplyDemandLevels || [])),
        openingCandles: JSON.parse(JSON.stringify(latest.openingCandles || [])),
        retailStrategies: JSON.parse(JSON.stringify(latest.retailStrategies || [])),
        scenarios: (latest.scenarios || []).map((s) => ({
          ...s,
          id: `scn_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })),
        overallNotes: latest.overallNotes || '',
        visibilityConfig: activeVisibility,
        focusConfig: latest.focusConfig ? deepClone(latest.focusConfig) : undefined,
      },
    };
    await saveTemplate(tmpl);
    if (user) {
      uploadTemplateToCloud(user.id, tmpl).catch((cloudErr) => {
        console.warn('[Template Cloud Sync] Failed to upload template to cloud, saved locally:', cloudErr);
      });
    }
  };

  // Replace Existing Template (preserves original ID, creation metadata, updates content and modification timestamp)
  const handleReplaceTemplate = async (existingTemplate: SavedTemplate) => {
    const latest = dataRef.current || data;
    const current = await getTemplateById(existingTemplate.id);
    if (!current) {
      throw new Error('The selected template no longer exists. Please choose another or save as new.');
    }

    const updatedTmpl: SavedTemplate = {
      ...current,
      updatedAt: Date.now(),
      data: {
        pair: latest.pair,
        title: latest.title,
        session: latest.session,
        timezone: latest.timezone,
        analysisTiming: latest.analysisTiming,
        timeframes: JSON.parse(JSON.stringify(latest.timeframes || {})),
        crossedLiquidity: [...(latest.crossedLiquidity || [])],
        majorLiquidityWatchlist: latest.majorLiquidityWatchlist || '',
        supplyDemandLevels: JSON.parse(JSON.stringify(latest.supplyDemandLevels || [])),
        openingCandles: JSON.parse(JSON.stringify(latest.openingCandles || [])),
        retailStrategies: JSON.parse(JSON.stringify(latest.retailStrategies || [])),
        scenarios: (latest.scenarios || []).map((s) => ({
          ...s,
          id: s.id || `scn_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
          createdAt: s.createdAt || Date.now(),
          updatedAt: Date.now(),
        })),
        overallNotes: latest.overallNotes || '',
        visibilityConfig: activeVisibility,
        focusConfig: latest.focusConfig ? deepClone(latest.focusConfig) : undefined,
      },
    };

    await saveTemplate(updatedTmpl);
    if (user) {
      uploadTemplateToCloud(user.id, updatedTmpl).catch((cloudErr) => {
        console.warn('[Template Cloud Sync] Failed to upload updated template to cloud, saved locally:', cloudErr);
      });
    }
  };

  // Apply template in explicit mode:
  // 'start_new' -> creates a genuine fresh analysis with new ID, original status, empty trades, local timezone date
  // 'apply_to_current' -> fills template fields onto the currently active analysis without altering its identity/trades
  const applyTemplate = async (
    template: SavedTemplate,
    mode: 'start_new' | 'apply_to_current' = 'start_new'
  ) => {
    if (!template || !template.data) {
      setAutosaveStatus('Cannot load template: missing template data.');
      setTemplateToConfirm(null);
      setIsLoadTemplateOpen(false);
      return;
    }

    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    lastAutosaveCallRef.current = 0;

    try {
      const now = new Date();
      const currentLatest = dataRef.current || data;
      const tz =
        template.data.timezone ||
        currentLatest.timezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        'UTC';
      const dateStr = formatDateInTimezone(now, tz);
      const timeStr = formatTimeInTimezone(now, tz);

      const scenarioIdMap = new Map<string, string>();
      const templatedScenarios = (template.data.scenarios || []).map((s, idx) => {
        const nextId = `scn_${now.getTime()}_${Math.random().toString(36).substring(2, 9)}_${idx}`;
        if (s.id) scenarioIdMap.set(s.id, nextId);
        return {
          ...deepClone(s),
          id: nextId,
          createdAt: now.getTime(),
          updatedAt: now.getTime(),
        };
      });

      const templatedRetailStrategies = (template.data.retailStrategies || []).map((r, idx) => ({
        ...deepClone(r),
        id: `rs_${now.getTime()}_${Math.random().toString(36).substring(2, 9)}_${idx}`,
        relatedScenarioId: r.relatedScenarioId
          ? scenarioIdMap.get(r.relatedScenarioId) || r.relatedScenarioId
          : undefined,
        createdAt: now.getTime(),
        updatedAt: now.getTime(),
      }));

      // Preserve all template timeframe keys (core + extended + any unknown legacy keys)
      const rawTfs = template.data.timeframes || {};
      const templatedTfs = deepClone(rawTfs) as Record<string, TimeframeData>;
      for (const tf of ALL_TIMEFRAME_ORDER) {
        if (rawTfs[tf]) {
          templatedTfs[tf] = {
            ...createEmptyTimeframeData(tf),
            ...deepClone(rawTfs[tf]),
          };
        } else if ((TIMEFRAME_ORDER as TimeframeId[]).includes(tf)) {
          templatedTfs[tf] = createEmptyTimeframeData(tf);
        }
      }

      const normalizedVis = normalizeWorkspaceVisibilityConfig(
        template.data.visibilityConfig || activeVisibility
      );

      const templatedFocusConfig = template.data.focusConfig
        ? {
            ...normalizeStructureFocusConfig(template.data.focusConfig, templatedTfs as AnalysisData['timeframes']),
            linkedScenarioId: template.data.focusConfig.linkedScenarioId
              ? scenarioIdMap.get(template.data.focusConfig.linkedScenarioId) || ''
              : '',
            areaCheckedManually: mode === 'start_new' ? false : Boolean(template.data.focusConfig.areaCheckedManually),
            areaCheckedAt: mode === 'start_new' ? undefined : template.data.focusConfig.areaCheckedAt,
            areaCheckedLabel: mode === 'start_new' ? undefined : template.data.focusConfig.areaCheckedLabel,
            areaEvidenceKey: mode === 'start_new' ? undefined : template.data.focusConfig.areaEvidenceKey,
          }
        : undefined;

      let nextAnalysis: AnalysisData;

      if (mode === 'start_new') {
        const freshId = `rep_${now.getTime()}_${Math.random().toString(36).substring(2, 7)}`;
        pendingSaveIdRef.current = null;
        nextAnalysis = {
          id: freshId,
          templateId: template.id,
          originalId: undefined,
          copiedFromId: undefined,
          revision: undefined,
          sourceRevision: undefined,
          pendingSaveId: undefined,
          isModified: false,
          title: template.data.title || '',
          pair: template.data.pair || 'XAUUSD',
          date: dateStr,
          time: timeStr,
          timezone: tz,
          session: template.data.session || 'London',
          analysisTiming: template.data.analysisTiming || 'On time',
          timeframes: templatedTfs as AnalysisData['timeframes'],
          crossedLiquidity: [...(template.data.crossedLiquidity || [])],
          majorLiquidityWatchlist: template.data.majorLiquidityWatchlist || '',
          supplyDemandLevels: deepClone(template.data.supplyDemandLevels || []),
          openingCandles: template.data.openingCandles
            ? deepClone(template.data.openingCandles)
            : [],
          retailStrategies: templatedRetailStrategies,
          scenarios: templatedScenarios,
          trades: [],
          overallNotes: template.data.overallNotes || '',
          visibilityConfig: normalizedVis,
          focusConfig: templatedFocusConfig,
          createdAt: now.getTime(),
          updatedAt: now.getTime(),
        };

        setIsBoundToReport(false);
        isBoundRef.current = false;
        lastSavedSnapshotRef.current = '';
        setLastImportUndo(null);
        onEditingExistingChange?.(false);
        onBoundReportChange?.(false, undefined);
      } else {
        nextAnalysis = {
          ...currentLatest,
          templateId: template.id,
          title: template.data.title || currentLatest.title || '',
          pair: template.data.pair || currentLatest.pair || 'XAUUSD',
          timezone: tz,
          session: template.data.session || currentLatest.session || 'London',
          analysisTiming: template.data.analysisTiming || currentLatest.analysisTiming || 'On time',
          timeframes: templatedTfs as AnalysisData['timeframes'],
          crossedLiquidity: [...(template.data.crossedLiquidity || [])],
          majorLiquidityWatchlist: template.data.majorLiquidityWatchlist || '',
          supplyDemandLevels: deepClone(template.data.supplyDemandLevels || []),
          openingCandles: template.data.openingCandles
            ? deepClone(template.data.openingCandles)
            : [],
          retailStrategies: templatedRetailStrategies,
          scenarios: templatedScenarios,
          overallNotes: template.data.overallNotes || '',
          visibilityConfig: normalizedVis,
          focusConfig: templatedFocusConfig || currentLatest.focusConfig,
          updatedAt: now.getTime(),
        };
      }

      draftVersionRef.current++;
      prevConfirmedAlignedRef.current = areRequiredTimeframesConfirmedAligned(
        nextAnalysis.timeframes,
        getAlignmentTimeframes(normalizedVis)
      ).aligned;
      setAlignmentCelebrationBanner(null);
      setReportHydrationSeq((s) => s + 1);
      dataRef.current = nextAnalysis;
      setData(nextAnalysis);
      onAnalysisDataChangeRef.current?.(nextAnalysis);
      await saveDraft(nextAnalysis);
      const notice =
        mode === 'start_new'
          ? `Started new analysis from template "${template.name}"`
          : `Applied template "${template.name}" to current analysis`;
      setAutosaveStatus(notice);
      setSaveNotice(notice);
      setTimeout(() => setSaveNotice((prev) => (prev === notice ? null : prev)), 4000);
      if (user) {
        uploadDraftToCloud(user.id, nextAnalysis).catch((err) =>
          console.warn('Background cloud draft sync failed on template load:', err)
        );
      }
    } catch (err) {
      console.error('[AnalysisView] Failed to apply template:', err);
      setAutosaveStatus('Failed to apply template: template format unsupported.');
    } finally {
      setTemplateToConfirm(null);
      setIsLoadTemplateOpen(false);
    }
  };

  // Load Template (offers explicit choice if editing or non-empty work exists, else starts new directly)
  const handleLoadTemplate = (template: SavedTemplate) => {
    setIsLoadTemplateOpen(false);
    const currentLatest = dataRef.current || data;
    const bound = Boolean(
      isBoundRef.current ||
        isEditingExistingReport ||
        (currentLatest.originalId &&
          currentLatest.originalId !== 'active_draft' &&
          currentLatest.originalId !== 'draft')
    );
    if (bound || hasMeaningfulAnalysisWork(currentLatest, bound)) {
      setTemplateToConfirm(template);
    } else {
      applyTemplate(template, 'start_new');
    }
  };

  // Clear Analysis
  const handleClearAnalysis = async () => {
    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    lastAutosaveCallRef.current = 0;
    pendingSaveIdRef.current = null;
    const defaultPair = getEnabledInstrumentSymbols(instrumentsConfig)[0] || 'XAUUSD';
    const fresh = createInitialAnalysisData(defaultPair, activeVisibility);
    const defaultMode = featurePreferences.defaultTimeframeBiasMode === 'manual' ? 'manual' : 'auto';
    for (const tf of ALL_TIMEFRAME_ORDER) {
      if (fresh.timeframes[tf] || (TIMEFRAME_ORDER as TimeframeId[]).includes(tf) || activeVisibility.timeframes?.[tf]) {
        fresh.timeframes[tf] = {
          ...(fresh.timeframes[tf] || createEmptyTimeframeData(tf)),
          biasMode: defaultMode,
        };
      }
    }
    prevConfirmedAlignedRef.current = false;
    setAlignmentCelebrationBanner(null);
    setLastImportUndo(null);
    unfinishedTfLevelsRef.current = {};
    unfinishedSupplyDemandRef.current = null;
    expandedScenariosRef.current = {};
    pendingSessionCopiesRef.current = {};
    notifySessionUIChange();
    dataRef.current = fresh;
    setData(fresh);
    setIsBoundToReport(false);
    isBoundRef.current = false;
    lastSavedSnapshotRef.current = '';
    onEditingExistingChange?.(false);
    onBoundReportChange?.(false, undefined);
    onAnalysisDataChangeRef.current?.(fresh);
    sessionManager.clearPendingAnalysis();
    await clearDraft();
    if (user) {
      await clearDraftFromCloud(user.id);
    }
    setShowClearConfirm(false);
  };

  return (
    <div className="max-w-[1100px] mx-auto px-3.5 sm:px-6 py-6 sm:py-8">
      {/* 1. Market Analysis Heading & Back Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-4 border-b border-app">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={async () => {
              await flushPendingWork();
              onNavigateHome();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-app-main bg-app-secondary border border-app hover:bg-app-field rounded transition-colors cursor-pointer"
            title="Save progress and return Home"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-app-secondary" />
            <span>Back</span>
          </button>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-app-main">
            Market Analysis
          </h2>
          {isEditingExistingReport && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-theme border border-amber-300 dark:bg-amber-950/40">
              Editing Report ({data.id})
            </span>
          )}
        </div>

        {/* Actionable error status only (informational "Saved on this device | Ready" status row removed) */}
        {(saveStage === 'failed' || syncStatus === 'error') && (
          <div className="flex items-center gap-2 text-xs">
            <SyncStatusBadge
              status="failed"
              lastSyncedAt={lastSyncedAt}
              onRetry={() => triggerAutosave(data)}
            />
          </div>
        )}
      </div>

      {/* Report Title & Top Load Template Placement */}
      <div className="p-3.5 sm:p-4 rounded-lg bg-app-secondary border border-app mb-4 shadow-2xs space-y-2.5">
        <div>
          <label className="block text-xs font-bold text-app-main uppercase tracking-wider mb-1.5">
            Report Title
          </label>
          <input
            type="text"
            spellCheck
            autoCorrect="on"
            autoCapitalize="sentences"
            value={data.title || ''}
            onChange={(e) => updateAnalysis((prev) => ({ ...prev, title: e.target.value }))}
            placeholder="Optional — name this analysis"
            className="w-full px-3 py-2 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors font-medium"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsLoadTemplateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-app-main bg-app-field border border-app hover:bg-app-main rounded transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-theme" />
              Load Template
            </button>
            <button
              type="button"
              onClick={() => setIsDocumentImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-app-main bg-app-field border border-app hover:bg-app-main rounded transition-colors cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5 text-emerald-theme" />
              Import PDF / Image
            </button>
            {lastImportUndo && (
              <button
                type="button"
                onClick={() => {
                  const latest = dataRef.current || data;
                  const reverted = undoLastImportFromDraft(latest, lastImportUndo);
                  const revertedFile = lastImportUndo.fileName;
                  setLastImportUndo(null);
                  draftVersionRef.current++;
                  dataRef.current = reverted;
                  setData(reverted);
                  triggerAutosave(reverted);
                  onAnalysisDataChangeRef.current?.(reverted);
                  const msg = `Undid last import from "${revertedFile}" (unrelated subsequent edits preserved).`;
                  setSaveNotice(msg);
                  setTimeout(() => setSaveNotice((prev) => (prev === msg ? null : prev)), 4500);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 rounded transition-colors cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo Last Import
              </button>
            )}
          </div>
          {data.templateId && (
            <span className="text-[11px] text-app-secondary">
              Template attached
            </span>
          )}
        </div>
      </div>

      {/* 2. Collapsible Metadata and Timestamps */}
      {activeVisibility.otherSections.metadataAndTimestamps !== false && (
        <div
          data-testid="analysis-metadata-section"
          className="rounded-lg bg-app-secondary border border-app mb-4 shadow-2xs overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setIsMetadataOpen((open) => !open)}
            aria-expanded={isMetadataOpen}
            data-testid="analysis-metadata-toggle"
            className="w-full px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-app-field/50 transition-colors"
          >
            <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xs font-bold text-app-main uppercase tracking-wider shrink-0">
                Metadata and Timestamps
              </span>
              {!isMetadataOpen && (
                <span
                  data-testid="analysis-metadata-summary"
                  className="text-xs text-app-secondary font-medium truncate tabular-nums"
                >
                  {data.pair} · {data.date} · {liveClock} ({data.timezone || 'Local'}) · {data.session} · {data.analysisTiming}
                </span>
              )}
            </div>
            <span className="inline-flex items-center gap-1 text-xs text-app-secondary shrink-0">
              {isMetadataOpen ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          </button>

          {isMetadataOpen && (
            <div className="px-3.5 sm:px-4 pb-3.5 sm:pb-4 pt-2 border-t border-app grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              {/* Pair */}
              <div>
                <label className="block text-xs font-medium text-app-secondary mb-1">Pair</label>
                <select
                  value={data.pair}
                  onChange={(e) =>
                    updateAnalysis((prev) => ({ ...prev, pair: e.target.value as TradingPair }))
                  }
                  aria-label="Analysis Pair"
                  className="w-full px-3 py-1.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main font-semibold focus:outline-hidden focus:border-emerald-600"
                >
                  {getSelectorInstrumentOptions(instrumentsConfig, [data.pair]).map((opt) => (
                    <option key={opt.symbol} value={opt.symbol}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date */}
              <div>
                <label className="block text-xs font-medium text-app-secondary mb-1">
                  Analysis Date
                </label>
                <input
                  type="date"
                  value={data.date}
                  onChange={(e) =>
                    updateAnalysis((prev) => ({ ...prev, date: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                />
              </div>

              {/* Time with timezone label */}
              <div>
                <label className="block text-xs font-medium text-app-secondary mb-1">
                  Live Time ({data.timezone || 'Local'})
                </label>
                <div className="px-3 py-1.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main font-mono tabular-nums flex items-center justify-between">
                  <span>{liveClock}</span>
                  <span className="text-[10px] text-emerald-theme uppercase font-semibold">Live</span>
                </div>
              </div>

              {/* Session */}
              <div>
                <label className="block text-xs font-medium text-app-secondary mb-1">Session</label>
                <select
                  value={data.session}
                  onChange={(e) =>
                    updateAnalysis((prev) => ({
                      ...prev,
                      session: e.target.value as TradingSession,
                    }))
                  }
                  className="w-full px-3 py-1.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                >
                  <option value="Asian">Asian</option>
                  <option value="London">London</option>
                  <option value="NY AM">NY AM</option>
                  <option value="NY PM">NY PM</option>
                </select>
              </div>

              {/* Timing */}
              <div>
                <label className="block text-xs font-medium text-app-secondary mb-1">Timing</label>
                <select
                  value={data.analysisTiming}
                  onChange={(e) =>
                    updateAnalysis((prev) => ({
                      ...prev,
                      analysisTiming: e.target.value as AnalysisTiming,
                    }))
                  }
                  className="w-full px-3 py-1.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600"
                >
                  <option value="On time">On time</option>
                  <option value="Before session">Before session</option>
                  <option value="Before 1 day">Before 1 day</option>
                </select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Expandable Structure Focus Section (immediately below Metadata and Timestamps) */}
      {featurePreferences.showStructureFocus !== false && (
        <>
          <StructureFocusSection
            data={data}
            defaultOpen={Boolean(featurePreferences.openStructureFocusByDefault)}
            isAnimationPaused={isAnimationPaused}
            showExplanations={Boolean(featurePreferences.showAnalysisExplanations)}
            reportSessionKey={`${data.id || 'draft'}::${reportHydrationSeq}`}
            onUpdateFocusConfig={(updater) =>
              updateAnalysis((prev) => ({
                ...prev,
                focusConfig: updater(normalizeStructureFocusConfig(prev.focusConfig, prev.timeframes)),
              }))
            }
            onNavigateToField={(tf, field) => {
              if (!enabledTimeframes.includes(tf)) {
                const msg = `${getTimeframeDisplayLabel(tf)} is currently hidden in Settings -> Workspace timeframes. Enable it there to edit its Deep Analysis fields.`;
                setFocusNavNotice(msg);
                setTimeout(() => setFocusNavNotice((prev) => (prev === msg ? null : prev)), 4000);
                return;
              }
              setFocusNavNotice(null);
              setExpandedTimeframes((prev) => ({
                ...prev,
                [tf]: true,
              }));
              setFocusScrollRequest({
                timeframe: tf,
                field,
                seq: Date.now(),
              });
            }}
          />
          {focusNavNotice && (
            <div className="mb-4 px-3 py-2 rounded border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-theme">
              {focusNavNotice}
            </div>
          )}
        </>
      )}

      {/* 3. Overall Alignment Status Card */}
      <div className="p-4 rounded-lg bg-app-secondary border border-app mb-5 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              alignment.status === 'ALIGNED'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                : alignment.status === 'WAITING'
                ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {alignment.status === 'ALIGNED' ? (
              <CheckCircle className="w-5 h-5" />
            ) : (
              <AlertCircle className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-app-secondary">
                Overall Alignment
              </span>
              <span className="text-[11px] text-app-secondary tabular-nums">
                ({alignmentTimeframes.length} selected for alignment · default 8)
              </span>
            </div>
            <div className="text-base sm:text-lg font-extrabold text-app-main flex items-center gap-2">
              <span>{alignment.label}</span>
            </div>
            <p className="text-xs text-app-secondary mt-0.5">{alignment.detail}</p>
          </div>
        </div>

        {/* Enabled Timeframes quick-status boxes in exact order with readable direction labels */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {enabledTimeframes.map((tf) => {
            const b = data.timeframes[tf]?.overallBias;
            const inAlignScope = alignmentTimeframes.includes(tf);
            return (
              <span
                key={tf}
                title={`${getTimeframeDisplayLabel(tf)}: ${b || 'Not selected'}${inAlignScope ? ' (in alignment scope)' : ' (excluded from alignment)'}`}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                  b === 'Bullish'
                    ? 'bg-emerald-pale text-bullish border-emerald-500/40'
                    : b === 'Bearish'
                    ? 'bg-bearish-pale text-bearish border-rose-500/40'
                    : b === 'Neutral'
                    ? 'bg-slate-200 dark:bg-slate-700 text-app-main border-slate-300 dark:border-slate-600'
                    : 'bg-app-field text-app-secondary border-app'
                } ${!inAlignScope ? 'opacity-75 border-dashed' : ''}`}
              >
                <span className="font-bold">{getTimeframeDisplayLabel(tf)}:</span>
                <span className="font-semibold">{b || '—'}</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Dismissible Alignment Celebration Banner (triggers once per false->true confirmed alignment transition) */}
      {alignmentCelebrationBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="alignment-celebration-banner"
          className={`mb-5 p-3.5 sm:p-4 rounded-lg border shadow-xs flex items-start justify-between gap-3 ${
            isAnimationPaused ? '' : 'animate-in fade-in duration-200 motion-reduce:animate-none'
          } ${
            alignmentCelebrationBanner.bias === 'Bullish'
              ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-500/50 text-emerald-950 dark:text-emerald-100'
              : 'bg-rose-50 dark:bg-rose-950/35 border-rose-500/50 text-rose-950 dark:text-rose-100'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                alignmentCelebrationBanner.bias === 'Bullish'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            />
            <div className="space-y-0.5">
              <div className="text-sm font-bold">
                All active timeframes aligned — {alignmentCelebrationBanner.bias}
              </div>
              <p className="text-xs opacity-90">
                Directional bias and confirmed market structure now match across your {alignmentCelebrationBanner.count} enabled timeframes. Stay patient for your planned scenario trigger and risk rules.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAlignmentCelebrationBanner(null)}
            aria-label="Dismiss alignment banner"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0 -m-1.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4-11: Timeframe Sections in exact order (Monthly, Weekly, Daily, 4H, 1H, 15M, 5M, 1M) with bold ~3px separators */}
      <div className="space-y-3 mb-6">
        {enabledTimeframes.map((tf, idx) => {
          const visibleSd = (data.supplyDemandLevels || []).filter(
            (sd) => sd.timeframe === tf && sd.showInTimeframe
          );

          return (
            <React.Fragment key={tf}>
              {idx > 0 && (
                <div
                  className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-4 rounded-full"
                  role="separator"
                  aria-orientation="horizontal"
                />
              )}
              <TimeframeSection
                key={tf}
                timeframe={tf}
                data={data.timeframes[tf] || createEmptyTimeframeData(tf)}
                allTimeframes={data.timeframes}
                enabledTimeframes={enabledTimeframes}
                isExpanded={Boolean(expandedTimeframes[tf])}
                onToggleExpand={() => toggleTimeframeExpand(tf)}
                onChangeOverallBias={(b) => handleOverallBiasChange(tf, b)}
                onUpdateField={(updater) => handleUpdateDeepTimeframe(tf, updater)}
                onSaveDeep={() => handleSaveDeep(tf)}
                onCancelDeep={(restored) => handleCancelDeep(tf, restored)}
                onEditDeep={() => handleEditDeep(tf)}
                onResetDeep={() => handleResetDeep(tf)}
                onAttachImage={(dataUrl) => handleAttachImage(tf, dataUrl)}
                onRemoveImage={() => handleRemoveImage(tf)}
                onViewImage={(imgId, title) => handleViewImage(imgId, title)}
                onCopyLevelToTimeframes={handleCopyLevelToTimeframes}
                visibleSupplyDemandLevels={visibleSd}
                visibilityConfig={activeVisibility}
                initialLevelDraft={unfinishedTfLevelsRef.current[tf]}
                onLevelDraftChange={(levelDraft) => handleLevelDraftChange(tf, levelDraft)}
                openingCandles={data.openingCandles || []}
                crossedLiquidity={data.crossedLiquidity || []}
                showAutoManualBiasControls={featurePreferences.showAutoManualBiasControls !== false}
                showExplanations={Boolean(featurePreferences.showAnalysisExplanations)}
                isAnimationPaused={isAnimationPaused}
                reportSessionKey={`${data.id || 'draft'}::${reportHydrationSeq}`}
                focusScrollRequest={focusScrollRequest}
              />
            </React.Fragment>
          );
        })}
      </div>

      {/* Major Liquidity (Checklist & Watchlist) */}
      {(activeVisibility.otherSections.majorLiquidityChecklist !== false ||
        activeVisibility.otherSections.majorLiquidityWatchlist !== false) && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <MajorLiquiditySection
            selectedItems={data.crossedLiquidity || []}
            onToggleItem={handleToggleLiquidity}
            watchlist={data.majorLiquidityWatchlist || ''}
            onChangeWatchlist={(val) =>
              updateAnalysis((prev) => ({ ...prev, majorLiquidityWatchlist: val }))
            }
            showChecklist={activeVisibility.otherSections.majorLiquidityChecklist !== false}
            showWatchlist={activeVisibility.otherSections.majorLiquidityWatchlist !== false}
            majorLiquidityConfig={featurePreferences.majorLiquidityConfig}
            showExplanations={Boolean(featurePreferences.showAnalysisExplanations)}
          />
        </>
      )}

      {/* Supply & Demand Levels (General Manager) */}
      {activeVisibility.otherSections.supplyDemandManager !== false && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <SupplyDemandSection
            levels={data.supplyDemandLevels || []}
            enabledTimeframes={enabledTimeframes}
            onAddLevel={handleAddSDLevel}
            onUpdateLevel={handleUpdateSDLevel}
            onRemoveLevel={handleRemoveSDLevel}
            onToggleVisibility={handleToggleSDVisibility}
            initialDraft={unfinishedSupplyDemandRef.current}
            onDraftChange={handleSupplyDemandDraftChange}
          />
        </>
      )}

      {/* Opening Candle (OC) Section - Immediately ABOVE Overall Notes */}
      {activeVisibility.otherSections.openingCandle !== false && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <div className="border border-app rounded-lg bg-app-main p-4 sm:p-5 mb-6 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-xs font-bold text-app-main uppercase tracking-wider">
                  Opening Candle (OC)
                </h3>
                {featurePreferences.showAnalysisExplanations && (
                  <p className="text-[11px] text-app-secondary mt-0.5">
                    Record session and timeframe opening levels for bias and confluence.
                  </p>
                )}
              </div>
              {!isAddingOc && (
                <button
                  type="button"
                  onClick={handleStartAddOc}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-950/40 rounded transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add OC Level
                </button>
              )}
            </div>

            {/* List of compact saved OC boxes */}
            {(!data.openingCandles || data.openingCandles.length === 0) && !isAddingOc ? (
              <p className="text-xs text-app-secondary italic py-2">
                No opening candle levels recorded. Click &quot;Add OC Level&quot; to add a session or timeframe opening price.
              </p>
            ) : (
              <div className="space-y-2 mt-2">
                {(data.openingCandles || []).map((entry, idx) => {
                  const entryId = entry.id || `oc_fallback_${idx}`;
                  const isEditing = editingOcId === entryId;
                  const isDeleting = confirmDeleteOcId === entryId;

                  if (isEditing) {
                    // Inline editor for editing existing entry
                    return (
                      <div
                        key={entryId}
                        className="p-3 rounded bg-emerald-50/30 dark:bg-emerald-950/20 border border-emerald-500/40 space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <div className="w-full sm:w-48 shrink-0">
                            <label className="block text-[10px] uppercase font-bold text-app-secondary mb-1">
                              Opening Period / Session
                            </label>
                            <select
                              value={editOcSession}
                              onChange={(e) => setEditOcSession(e.target.value as OpeningCandleSession)}
                              className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors cursor-pointer"
                            >
                              <option value="Yearly">Yearly</option>
                              <option value="Quarterly">Quarterly</option>
                              <option value="Monthly">Monthly</option>
                              <option value="Weekly">Weekly</option>
                              <option value="London">London</option>
                              <option value="New York">New York</option>
                              <option value="Asia">Asia</option>
                            </select>
                          </div>
                          <div className="flex-1">
                            <label className="block text-[10px] uppercase font-bold text-app-secondary mb-1">
                              Opening Level (exact)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={editOcLevel}
                              onChange={(e) => setEditOcLevel(e.target.value)}
                              placeholder="Enter opening price (e.g. 5500.25)"
                              className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors"
                              autoFocus
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleSaveEditOc(entryId)}
                            className="px-3 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
                          >
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelEditOc}
                            className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    );
                  }

                  // Compact Saved Box for OC (e.g. London — 5500)
                  const isLevelMissing = !entry.level || !entry.level.trim();

                  return (
                    <div
                      key={entryId}
                      className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 p-2.5 rounded bg-app-secondary/50 border border-app hover:border-app-secondary transition-colors"
                    >
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="font-semibold text-xs px-2.5 py-0.5 rounded bg-emerald-pale text-bullish border border-emerald-500/30 font-sans">
                          {entry.session}
                        </span>
                        <span className="text-app-secondary text-xs">—</span>
                        {!isLevelMissing ? (
                          <span className="font-mono font-bold text-sm text-app-main tabular-nums bg-app-main px-2.5 py-0.5 rounded border border-app/60">
                            {entry.level}
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-300">
                            Incomplete: no level
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                        {!isDeleting ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEditOc(entry)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                              title="Edit OC entry"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span className="text-xs">Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteOcId(entryId)}
                              className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                              title="Remove OC entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 p-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded text-xs">
                            <span className="text-rose-700 dark:text-rose-300 text-xs">Delete {entry.session} OC?</span>
                            <button
                              type="button"
                              onClick={() => handleConfirmRemoveOc(entryId)}
                              className="px-2 py-0.5 bg-rose-600 text-white rounded text-xs font-bold cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteOcId(null)}
                              className="px-1.5 py-0.5 text-app-secondary hover:text-app-main text-xs cursor-pointer"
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

            {/* Inline Add Editor for new OC Level */}
            {isAddingOc && (
              <div className="mt-2 p-3 rounded bg-emerald-50/30 dark:bg-emerald-950/20 border border-emerald-500/40 space-y-2">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="w-full sm:w-48 shrink-0">
                    <label className="block text-[10px] uppercase font-bold text-app-secondary mb-1">
                      Opening Period / Session
                    </label>
                    <select
                      value={newOcSession}
                      onChange={(e) => setNewOcSession(e.target.value as OpeningCandleSession)}
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors cursor-pointer"
                    >
                      <option value="Yearly">Yearly</option>
                      <option value="Quarterly">Quarterly</option>
                      <option value="Monthly">Monthly</option>
                      <option value="Weekly">Weekly</option>
                      <option value="London">London</option>
                      <option value="New York">New York</option>
                      <option value="Asia">Asia</option>
                    </select>
                  </div>
                  <div className="flex-1">
                    <label className="block text-[10px] uppercase font-bold text-app-secondary mb-1">
                      Opening Level (exact)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={newOcLevel}
                      onChange={(e) => setNewOcLevel(e.target.value)}
                      placeholder="Enter opening price (e.g. 5500.25)"
                      className="w-full px-2.5 py-1.5 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors"
                      autoFocus
                    />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSaveNewOc}
                    className="px-3 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelAddOc}
                    className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Optional Retail Strategy Section */}
      {activeVisibility.otherSections.retailStrategy !== false && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <RetailStrategySection
            entries={data.retailStrategies || []}
            pair={data.pair || 'XAUUSD'}
            enabledTimeframes={enabledTimeframes}
            scenarios={data.scenarios || []}
            onChange={(updated) =>
              updateAnalysis((prev) => ({ ...prev, retailStrategies: updated }))
            }
            onViewImage={handleViewImage}
            userId={user?.id}
            showExplanations={Boolean(featurePreferences.showAnalysisExplanations)}
          />
        </>
      )}

      {/* Planned Scenarios */}
      {activeVisibility.otherSections.plannedScenarios !== false && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <PlannedScenariosSection
            scenarios={data.scenarios || []}
            trades={data.trades || []}
            retailStrategies={data.retailStrategies || []}
            scenarioView={featurePreferences.scenarioView}
            scenarioSortMode={featurePreferences.scenarioSortMode}
            showExplanations={Boolean(featurePreferences.showAnalysisExplanations)}
            onChange={(updatedScenarios) =>
              updateAnalysis((prev) => ({
                ...prev,
                scenarios: updatedScenarios,
                focusConfig: prev.focusConfig
                  ? reconcileFocusConfigWithScenarios(prev.focusConfig, updatedScenarios)
                  : prev.focusConfig,
              }))
            }
            onSaveScenario={handleSaveScenarioDirectly}
            onTakenScenario={(scenario) => {
              const latest = dataRef.current || data;
              const bound = Boolean(
                isBoundRef.current ||
                  isEditingExistingReport ||
                  (latest.originalId && latest.originalId !== 'active_draft' && latest.originalId !== 'draft')
              );
              if (!bound) {
                setScenarioTradeNotice(
                  'Save this analysis report first before recording an executed trade. Saving binds this trade directly to your report.'
                );
                return;
              }
              const linked = (latest.trades || []).filter((t) => t.scenarioId === scenario.id);
              setScenarioTradeNotice(null);
              if (linked.length > 0) {
                setEditingScenarioTrade(linked[0]);
                setTakeTradeScenarioTarget(scenario);
              } else {
                setEditingScenarioTrade(null);
                setTakeTradeScenarioTarget(scenario);
              }
            }}
            onViewScenarioTrades={(scenario) => {
              const latest = dataRef.current || data;
              const linked = (latest.trades || []).filter((t) => t.scenarioId === scenario.id);
              if (linked.length > 0) {
                setEditingScenarioTrade(linked[0]);
                setTakeTradeScenarioTarget(scenario);
              }
            }}
            onUpdateScenarioOutcome={async (tradeId, outcome: TradeOutcome) => {
              const now = Date.now();
              const closedDate = outcome === 'Open' ? undefined : new Date().toISOString().slice(0, 10);
              const closedTime =
                outcome === 'Open'
                  ? undefined
                  : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
              updateAnalysis((prev) => ({
                ...prev,
                trades: (prev.trades || []).map((t) =>
                  t.id === tradeId
                    ? {
                        ...t,
                        outcome,
                        closedAt: outcome === 'Open' ? undefined : t.closedAt || now,
                        closedDate: outcome === 'Open' ? undefined : t.closedDate || closedDate,
                        closedTime: outcome === 'Open' ? undefined : t.closedTime || closedTime,
                        updatedAt: now,
                      }
                    : t
                ),
                updatedAt: now,
              }));
            }}
            onCopyToLive={async (scenario) => {
              const latest = dataRef.current || data;
              await copyScenarioToLiveWorkspace({
                scenario,
                pair: latest.pair || 'XAUUSD',
                userId: user?.id,
                sourceReportId: isBoundRef.current
                  ? latest.originalId || latest.id
                  : undefined,
                sourceReportTitle: latest.title,
              });
              const msg = `Copied "${scenario.label || 'Scenario'}" into Live (${latest.pair || 'XAUUSD'})`;
              setCopyToLiveBanner(msg);
              setTimeout(() => setCopyToLiveBanner((prev) => (prev === msg ? null : prev)), 4000);
            }}
            initialExpandedMap={expandedScenariosRef.current}
            onExpandedMapChange={handleExpandedScenariosChange}
            userId={user?.id}
          />
        </>
      )}

      {/* Overall Notes (last content section above action bar) */}
      {activeVisibility.otherSections.overallNotes !== false && (
        <>
          <div
            className="border-t-[3px] border-slate-300 dark:border-slate-700/80 my-7 rounded-full"
            role="separator"
            aria-orientation="horizontal"
          />
          <div
            data-testid="analysis-overall-notes-section"
            className="border border-app rounded-lg bg-app-main p-4 sm:p-5 mb-6 shadow-2xs"
          >
            <label className="block text-xs font-bold text-app-main uppercase tracking-wider mb-2">
              Overall Notes
            </label>
            <textarea
              rows={4}
              spellCheck
              autoCorrect="on"
              autoCapitalize="sentences"
              value={data.overallNotes}
              onChange={(e) =>
                updateAnalysis((prev) => ({ ...prev, overallNotes: e.target.value }))
              }
              placeholder="Comprehensive trade thesis, high-probability execution zones, key invalidations, risk parameters, and news catalysts..."
              className="w-full px-3 py-2.5 text-xs sm:text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main resize-y transition-colors leading-relaxed"
            />
          </div>
        </>
      )}

      {scenarioTradeNotice && (
        <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>{scenarioTradeNotice}</span>
          <button
            type="button"
            onClick={() => setScenarioTradeNotice(null)}
            className="text-amber-700 dark:text-amber-300 hover:opacity-80 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {copyToLiveBanner && (
        <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-emerald-pale border border-emerald-500/40 text-xs font-semibold text-emerald-theme flex items-center justify-between gap-2">
          <span>{copyToLiveBanner}</span>
          <button
            type="button"
            onClick={() => setCopyToLiveBanner(null)}
            className="text-emerald-theme hover:opacity-80 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {saveNotice && (
        <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-emerald-pale/80 border border-emerald-500/40 text-xs font-medium text-app-main flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <CheckCircle className="w-3.5 h-3.5 text-emerald-theme shrink-0" />
            {saveNotice}
          </span>
          <button
            type="button"
            onClick={() => setSaveNotice(null)}
            className="text-app-secondary hover:text-app-main cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Save report error indicator if any */}
      {(saveStage === 'failed' || saveReportError) && (
        <div className="p-3.5 mb-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <strong className="text-sm font-bold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-rose-600" />
                Save failed — your analysis is still open
              </strong>
              <p className="opacity-90">
                {saveReportError || 'Could not verify storage persistence on this device. All entered fields and data are preserved.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRetrySave}
                className="px-3 py-1.5 bg-rose-600 text-white font-semibold rounded text-xs hover:bg-rose-700 transition-colors cursor-pointer"
              >
                Retry Save
              </button>
              <button
                type="button"
                onClick={handleExportInMemoryBackup}
                className="px-3 py-1.5 bg-app-field border border-app text-app-main font-semibold rounded text-xs hover:bg-app-secondary transition-colors cursor-pointer"
              >
                Export Backup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Action buttons in normal page flow */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-app">
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary: Save */}
          <button
            type="button"
            onClick={handleSaveReport}
            disabled={isSavingReport}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saveStage === 'saving_local' || isSavingReport ? 'Saving…' : 'Save'}
          </button>

          {/* Explicit Save as New Report */}
          <button
            type="button"
            onClick={handleSaveAsNewReport}
            disabled={isSavingReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-app-main bg-app-secondary border border-app hover:bg-app-field rounded transition-colors disabled:opacity-50 cursor-pointer"
            title="Save a separate new report copy without overwriting the existing report"
          >
            <Copy className="w-3.5 h-3.5 text-emerald-theme" />
            Save as New Report
          </button>

          {/* View Report if bound */}
          {Boolean(isBoundToReport || isEditingExistingReport || (data.originalId && data.originalId !== 'active_draft' && data.originalId !== 'draft')) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const latest = dataRef.current || data;
                  await saveDraft(latest);
                  if (onAnalysisDataChange) {
                    onAnalysisDataChange(latest);
                  }
                  if (user) {
                    uploadDraftToCloud(user.id, latest).catch(console.error);
                  }
                  onReportSavedSuccessfully(data.originalId || data.id);
                } catch (e) {
                  console.error('Failed to preserve draft on View Report click:', e);
                  setAutosaveStatus('Failed to save draft before viewing report. Please try again.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold bg-app-field border border-emerald-500/50 text-emerald-theme hover:bg-emerald-pale rounded transition-colors cursor-pointer"
              title="View saved report details"
            >
              <Eye className="w-4 h-4 text-emerald-theme" />
              <span>View Report</span>
            </button>
          )}

          {/* Continue Later: saves draft & returns Home */}
          <button
            type="button"
            onClick={handleContinueLater}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium bg-app-secondary border border-app text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-app-secondary" />
            Continue Later
          </button>
        </div>

        {/* Secondary: Templates & Clear Analysis */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsSaveTemplateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-app-main bg-app-secondary border border-app hover:bg-app-field rounded transition-colors cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5 text-emerald-theme" />
            Save as Template
          </button>

          <button
            type="button"
            onClick={() => setIsLoadTemplateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-app-main bg-app-secondary border border-app hover:bg-app-field rounded transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-app-secondary" />
            Load Template
          </button>

          {/* Clear Analysis */}
          {!showClearConfirm ? (
            <button
              type="button"
              onClick={() => setShowClearConfirm(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded border border-transparent transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Analysis
            </button>
          ) : (
            <div className="inline-flex items-center gap-2 text-xs p-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 rounded">
              <span className="text-rose-700 dark:text-rose-300 text-xs">Clear all fields?</span>
              <button
                type="button"
                onClick={handleClearAnalysis}
                className="px-2.5 py-1 bg-rose-600 text-white rounded text-xs font-semibold cursor-pointer"
              >
                Yes, Clear
              </button>
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="px-2 py-1 text-app-secondary rounded text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <SaveTemplateModal
        isOpen={isSaveTemplateOpen}
        onClose={() => setIsSaveTemplateOpen(false)}
        onSave={handleSaveTemplate}
        onReplaceExisting={handleReplaceTemplate}
      />

      <LoadTemplateModal
        isOpen={isLoadTemplateOpen}
        onClose={() => setIsLoadTemplateOpen(false)}
        onSelectTemplate={handleLoadTemplate}
      />

      {/* Choice dialog when loading a template while editing or having non-empty work */}
      {templateToConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="replace-unfinished-analysis-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setTemplateToConfirm(null)}
        >
          <div
            className="w-full max-w-md bg-app-main border border-app rounded-lg shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="replace-unfinished-analysis-title" className="text-base font-bold text-app-main">
              How should &ldquo;{templateToConfirm.name}&rdquo; be loaded?
            </h3>
            <p className="text-xs text-app-secondary leading-relaxed">
              Choose whether to start a completely fresh analysis from this template (new ID, Original status, no saved report overwrite) or apply the template fields onto your current analysis.
            </p>
            <div className="flex flex-col gap-2 pt-2 border-t border-app">
              <button
                type="button"
                onClick={() => applyTemplate(templateToConfirm, 'start_new')}
                className="w-full px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer text-left"
              >
                Start new analysis from template
              </button>
              <button
                type="button"
                onClick={() => applyTemplate(templateToConfirm, 'apply_to_current')}
                className="w-full px-4 py-2 text-xs font-semibold text-app-main bg-app-secondary border border-app hover:bg-app-field rounded transition-colors cursor-pointer text-left"
              >
                Apply template fields to current analysis
              </button>
              <button
                type="button"
                onClick={() => setTemplateToConfirm(null)}
                className="w-full px-3.5 py-1.5 text-xs text-app-secondary hover:bg-app-field rounded cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {activeViewerImage && (
        <ImageViewerModal
          isOpen={Boolean(activeViewerImage)}
          onClose={() => setActiveViewerImage(null)}
          imageUrl={activeViewerImage.url}
          title={activeViewerImage.title}
        />
      )}

      {/* Emergency Backup / Recovery Modal */}
      <BackupModal
        isOpen={isBackupModalOpen}
        onClose={() => setIsBackupModalOpen(false)}
        onDataChanged={() => {}}
      />

      {/* Phase 3: Name this report dialog (when title is blank) */}
      {isNameReportModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="name-report-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md bg-app-main border border-app rounded-lg shadow-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-app pb-3">
              <h3 id="name-report-title" className="text-base font-bold text-app-main">
                Name this report
              </h3>
              <button
                type="button"
                onClick={() => setIsNameReportModalOpen(false)}
                aria-label="Close dialog"
                className="p-1 text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="report-name-input" className="block text-xs font-semibold text-app-main uppercase tracking-wider mb-1.5">
                Report name
              </label>
              <input
                id="report-name-input"
                type="text"
                autoFocus
                value={reportNameToSave}
                onChange={(e) => setReportNameToSave(e.target.value)}
                placeholder="Optional — enter a name"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const name = reportNameToSave.trim();
                    setIsNameReportModalOpen(false);
                    executeSaveReport(name);
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 focus:bg-app-main transition-colors"
              />
              <p className="text-[11px] text-app-secondary mt-1.5 leading-relaxed">
                If left blank, your report will be saved using the standard automated convention ({data.pair || 'XAUUSD'} — {data.date || new Date().toISOString().slice(0, 10)}).
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-app">
              <button
                type="button"
                onClick={() => setIsNameReportModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-app-secondary hover:bg-app-field rounded transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsNameReportModalOpen(false);
                  executeSaveReport('');
                }}
                disabled={isSavingReport}
                className="px-3.5 py-1.5 text-xs font-medium text-app-main bg-app-field hover:bg-slate-200 dark:hover:bg-slate-800 border border-app rounded transition-colors cursor-pointer"
              >
                Save without a title
              </button>
              <button
                type="button"
                onClick={() => {
                  const name = reportNameToSave.trim();
                  setIsNameReportModalOpen(false);
                  executeSaveReport(name);
                }}
                disabled={isSavingReport}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Save Choices Modal when modifying an existing report */}
      <ModifySaveChoiceModal
        isOpen={isModifySaveChoiceOpen}
        onClose={() => {
          setIsModifySaveChoiceOpen(false);
          setModifyConflictState(null);
        }}
        reportTitle={data.title || initialData?.title}
        reportPair={data.pair || initialData?.pair || 'XAUUSD'}
        reportDate={data.date || initialData?.date || ''}
        onUpdateExisting={handleConfirmUpdateExisting}
        onSaveAsNew={handleConfirmSaveAsNew}
        onReviewLatest={handleReviewLatest}
        isSaving={isSavingReport}
        conflictState={modifyConflictState}
      />

      {/* Record / Edit Trade from Planned Scenario on a Bound Report */}
      {takeTradeScenarioTarget && (
        <TakeTradeModal
          isOpen={Boolean(takeTradeScenarioTarget)}
          onClose={() => {
            setTakeTradeScenarioTarget(null);
            setEditingScenarioTrade(null);
          }}
          report={{
            ...(data as SavedReport),
            id: data.originalId && data.originalId !== 'active_draft' && data.originalId !== 'draft'
              ? data.originalId
              : data.id,
            status: isEditingExistingReport ? 'Modified' : 'Original',
          }}
          tradeToEdit={editingScenarioTrade}
          scenarioView={featurePreferences.scenarioView}
          existingScenarioTradesCount={
            (data.trades || []).filter((t) => t.scenarioId === takeTradeScenarioTarget.id).length
          }
          onAddAnotherTradeForScenario={() => {
            setEditingScenarioTrade(null);
          }}
          initialTradeDraft={
            editingScenarioTrade
              ? undefined
              : {
                  selectedScenarioId: takeTradeScenarioTarget.id,
                  direction:
                    takeTradeScenarioTarget.direction === 'Buy' ||
                    takeTradeScenarioTarget.direction === 'Sell'
                      ? takeTradeScenarioTarget.direction
                      : 'Buy',
                  session: data.session || 'London',
                  timeframeTaken: '5M',
                  entryPrice: '',
                  stopLoss: '',
                  takeProfit: '',
                  exitPrice: '',
                  riskReward: '',
                  outcome: 'Open',
                  rulesFollowed: true,
                  tradeDate: data.date || new Date().toISOString().slice(0, 10),
                  tradeTime:
                    data.time ||
                    new Date().toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hour12: false,
                    }),
                  notes: `Trade executed on ${takeTradeScenarioTarget.label || 'Scenario'}: ${
                    takeTradeScenarioTarget.description || ''
                  }`,
                }
          }
          userId={user?.id}
          onSaveTrade={async (savedTrade) => {
            const now = Date.now();
            const currentLatest = dataRef.current || data;
            const currentTrades = currentLatest.trades || [];
            const exists = currentTrades.some((t) => t.id === savedTrade.id);
            const updatedTrades = exists
              ? currentTrades.map((t) => (t.id === savedTrade.id ? savedTrade : t))
              : [savedTrade, ...currentTrades];
            const updatedScenarios = (currentLatest.scenarios || []).map((sc) =>
              sc.id === (savedTrade.scenarioId || takeTradeScenarioTarget.id)
                ? { ...sc, executionStatus: 'Taken' as const, updatedAt: now }
                : sc
            );
            const targetReportId =
              currentLatest.originalId &&
              currentLatest.originalId !== 'active_draft' &&
              currentLatest.originalId !== 'draft'
                ? currentLatest.originalId
                : currentLatest.id;
            const existingDisk = await getReportById(targetReportId);
            if (existingDisk) {
              const savedDisk = await saveReport({
                ...existingDisk,
                trades: updatedTrades,
                scenarios: (existingDisk.scenarios || []).map((sc) =>
                  sc.id === (savedTrade.scenarioId || takeTradeScenarioTarget.id)
                    ? { ...sc, executionStatus: 'Taken' as const, updatedAt: now }
                    : sc
                ),
                updatedAt: now,
              });
              updateAnalysis((prev) => ({
                ...prev,
                trades: updatedTrades,
                scenarios: updatedScenarios,
                revision: savedDisk.revision,
                sourceRevision: savedDisk.revision || prev.sourceRevision,
                updatedAt: now,
              }));
              lastSavedSnapshotRef.current = normalizeReportForContentComparison({
                ...currentLatest,
                trades: updatedTrades,
                scenarios: updatedScenarios,
              });
              if (user) {
                uploadReportToCloud(user.id, savedDisk).catch(() => {});
              }
            } else {
              updateAnalysis((prev) => ({
                ...prev,
                trades: updatedTrades,
                scenarios: updatedScenarios,
                updatedAt: now,
              }));
            }
            setTakeTradeScenarioTarget(null);
            setEditingScenarioTrade(null);
          }}
        />
      )}

      {/* Document Import Wizard Modal (PDF / Image) */}
      <DocumentImportModal
        isOpen={isDocumentImportOpen}
        onClose={() => setIsDocumentImportOpen(false)}
        currentDraft={data}
        visibilityConfig={activeVisibility}
        instrumentsConfig={instrumentsConfig}
        userId={user?.id}
        onApplyToDraft={async ({ nextDraft, undoRecord, appliedCount, hiddenAppliedCount, fileName }) => {
          setLastImportUndo(undoRecord);
          draftVersionRef.current++;
          dataRef.current = nextDraft;
          setData(nextDraft);
          onAnalysisDataChangeRef.current?.(nextDraft);
          await saveDraft(nextDraft).catch(() => {});
          if (user) {
            uploadDraftToCloud(user.id, nextDraft).catch(() => {});
          }
          setReportHydrationSeq((s) => s + 1);
          const msg = `Imported ${appliedCount} field${appliedCount === 1 ? '' : 's'} from "${fileName}" into draft${
            hiddenAppliedCount > 0 ? ` (${hiddenAppliedCount} hidden section/timeframe kept in draft)` : ''
          }.`;
          setAutosaveStatus(msg);
          setSaveNotice(msg);
          setTimeout(() => setSaveNotice((prev) => (prev === msg ? null : prev)), 5000);
        }}
      />

      {/* Review Latest Report Modal during concurrency conflict (inspects disk version without losing draft) */}
      {reviewingReport && (
        <ReportDetailsModal
          isOpen={true}
          report={reviewingReport}
          onClose={() => setReviewingReport(null)}
          onModify={() => {}}
          onCopy={() => {}}
          onDelete={() => {}}
        />
      )}
    </div>
  );
};
