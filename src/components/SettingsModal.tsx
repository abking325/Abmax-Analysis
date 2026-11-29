import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  User,
  Sun,
  Moon,
  LogOut,
  Play,
  Pause,
  Shield,
  Monitor,
  Sliders,
  RotateCcw,
  Check,
  AlertTriangle,
  FileText,
  Eye,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Upload,
  Copy,
  Key,
  BookOpen,
  TrendingUp,
  Layers,
  Plus,
  Trash2,
  ShieldAlert,
  Layout,
  Bell,
  Clock,
  Globe,
  Compass,
  Sparkles,
  BookMarked,
  Pencil,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOptionalMonitoring } from '../context/MonitoringContext';
import { BackupModal } from './BackupModal';
import { AccountResetModal } from './AccountResetModal';
import { StrategiesSection } from './StrategiesSection';
import {
  ALL_TIMEFRAME_ORDER,
  AppFeaturePreferences,
  createDefaultAlignmentTimeframesMap,
  createDefaultAppFeaturePreferences,
  createDefaultDailyDisciplineGoalsConfig,
  createDefaultMajorLiquidityConfig,
  createDefaultPerTimeframeFields,
  DEFAULT_DEEP_FIELDS_VISIBILITY,
  DEFAULT_INSTRUMENTS_CONFIG,
  DEFAULT_JOURNAL_VISIBILITY_CONFIG,
  DEFAULT_PERFORMANCE_VISIBILITY_CONFIG,
  DEFAULT_REPORT_PRESENTATION,
  DEFAULT_REPORT_VISIBILITY,
  DEFAULT_VISIBILITY_CONFIG,
  EXTENDED_TIMEFRAME_ORDER,
  getResolvedDefaultTimezone,
  getTimeframeDisplayLabel,
  getTimeframeLongLabel,
  InstrumentCategory,
  InstrumentsConfig,
  JournalVisibilityConfig,
  LiveDisplayView,
  normalizeInstrumentsConfig,
  normalizeJournalVisibilityConfig,
  normalizeMajorLiquidityConfig,
  normalizePerformanceVisibilityConfig,
  normalizeReportVisibilityConfig,
  normalizeWorkspaceVisibilityConfig,
  PerformanceVisibilityConfig,
  ReportPresentationConfig,
  ReportVisibilityConfig,
  ReportsDisplayView,
  ScenarioDisplayView,
  ScenarioSortMode,
  TIMEFRAME_ORDER,
  TimeframeDeepFieldsVisibility,
  TimeframeId,
  validateInstrumentSymbol,
  WorkspaceVisibilityConfig,
} from '../types/journal';
import {
  getUserReportPresentationConfig,
  saveUserReportPresentationConfig,
  saveUserJournalVisibilityConfig,
  saveUserPerformanceVisibilityConfig,
} from '../services/db';
import { uploadPreferencesToCloud } from '../services/cloudSync';
import { checkAndPrepareLiveDailyRollover } from '../services/monitoringService';
import { formatDateInTimezone } from '../utils/analysisUtils';
import { registerBackHandler } from '../utils/backNavigation';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: 'light' | 'dark' | 'system';
  effectiveTheme?: 'light' | 'dark';
  onChangeTheme?: (theme: 'light' | 'dark' | 'system') => void;
  onToggleTheme: () => void;
  onOpenAccount: () => void;
  isAnimationPaused: boolean;
  onTogglePauseAnimation: () => void;
  visibilityConfig: WorkspaceVisibilityConfig;
  onChangeVisibilityConfig: (config: WorkspaceVisibilityConfig) => void;
  onApplyVisibilityToCurrentAnalysis?: () => void;
  hasActiveAnalysis?: boolean;
  journalVisibilityConfig?: JournalVisibilityConfig;
  onChangeJournalVisibilityConfig?: (config: JournalVisibilityConfig) => void;
  performanceVisibilityConfig?: PerformanceVisibilityConfig;
  onChangePerformanceVisibilityConfig?: (config: PerformanceVisibilityConfig) => void;
  instrumentsConfig?: InstrumentsConfig;
  onChangeInstrumentsConfig?: (config: InstrumentsConfig) => void;
  onAccountDataReset?: () => Promise<void> | void;
  isElevated?: boolean;
  initialTab?:
    | 'general'
    | 'display_workflow'
    | 'strategies'
    | 'admin'
    | 'journal_visibility'
    | 'performance_visibility'
    | 'instruments';
}

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function isValidIanaTimezone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  theme,
  effectiveTheme = theme === 'dark' ? 'dark' : 'light',
  onChangeTheme,
  onToggleTheme,
  onOpenAccount,
  isAnimationPaused,
  onTogglePauseAnimation,
  visibilityConfig,
  onChangeVisibilityConfig,
  onApplyVisibilityToCurrentAnalysis,
  hasActiveAnalysis = false,
  journalVisibilityConfig = DEFAULT_JOURNAL_VISIBILITY_CONFIG,
  onChangeJournalVisibilityConfig,
  performanceVisibilityConfig = DEFAULT_PERFORMANCE_VISIBILITY_CONFIG,
  onChangePerformanceVisibilityConfig,
  instrumentsConfig = DEFAULT_INSTRUMENTS_CONFIG,
  onChangeInstrumentsConfig,
  onAccountDataReset,
  isElevated = false,
  initialTab,
}) => {
  const { user, signOut } = useAuth();
  const monitoring = useOptionalMonitoring();
  const featurePrefs: AppFeaturePreferences =
    monitoring?.featurePreferences || createDefaultAppFeaturePreferences();
  const [activeTab, setActiveTab] = useState<
    | 'general'
    | 'display_workflow'
    | 'strategies'
    | 'admin'
    | 'journal_visibility'
    | 'performance_visibility'
    | 'instruments'
  >(initialTab || 'general');
  const [pendingTimezone, setPendingTimezone] = useState<string>(featurePrefs.timezone);
  const [customTimezoneInput, setCustomTimezoneInput] = useState<string>('');
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [timezoneNotice, setTimezoneNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (isOpen) {
      setPendingTimezone(featurePrefs.timezone);
      setCustomTimezoneInput('');
      setTimezoneError(null);
      setTimezoneNotice(null);
    }
  }, [isOpen, featurePrefs.timezone]);
  const [adminSubTab, setAdminSubTab] = useState<'editor_visibility' | 'report_presentation'>('editor_visibility');
  const [presentationConfig, setPresentationConfig] = useState<ReportPresentationConfig>(DEFAULT_REPORT_PRESENTATION);
  const [appliedNotice, setAppliedNotice] = useState(false);
  const [selectedEditorTf, setSelectedEditorTf] = useState<TimeframeId>('Monthly');
  const [selectedReportTf, setSelectedReportTf] = useState<TimeframeId>('Monthly');
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [newSymbolInput, setNewSymbolInput] = useState('');
  const [newNameInput, setNewNameInput] = useState('');
  const [newCategoryInput, setNewCategoryInput] = useState<InstrumentCategory>('Forex');
  const [instrumentError, setInstrumentError] = useState<string | null>(null);
  const [newLiqOptionInput, setNewLiqOptionInput] = useState('');
  const [liqOptionError, setLiqOptionError] = useState<string | null>(null);
  const [editingLiqOptionId, setEditingLiqOptionId] = useState<string | null>(null);
  const [editingLiqOptionLabel, setEditingLiqOptionLabel] = useState('');
  const [copiedBase64, setCopiedBase64] = useState(false);
  const [isAutoSyncEnabled, setIsAutoSyncEnabled] = useState<boolean>(() => {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('abmax_auto_sync_disabled') !== 'true' : true;
  });
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const toggleAutoSync = () => {
    setIsAutoSyncEnabled((prev) => {
      const next = !prev;
      if (typeof localStorage !== 'undefined') {
        if (!next) {
          localStorage.setItem('abmax_auto_sync_disabled', 'true');
        } else {
          localStorage.removeItem('abmax_auto_sync_disabled');
        }
      }
      return next;
    });
  };

  // Load report presentation preferences on mount
  useEffect(() => {
    getUserReportPresentationConfig().then(setPresentationConfig);
  }, [isOpen]);

  // Focus management and background scroll lock
  useEffect(() => {
    if (isOpen) {
      previouslyFocusedRef.current = document.activeElement as HTMLElement;
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      setTimeout(() => {
        closeBtnRef.current?.focus();
      }, 50);

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !isBackupModalOpen && !isResetModalOpen) {
          e.preventDefault();
          onClose();
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      const unregBack = registerBackHandler(() => onClose());

      return () => {
        document.body.style.overflow = originalOverflow;
        window.removeEventListener('keydown', handleKeyDown);
        unregBack();
        if (previouslyFocusedRef.current && typeof previouslyFocusedRef.current.focus === 'function') {
          previouslyFocusedRef.current.focus();
        }
      };
    }
  }, [isOpen, onClose, isBackupModalOpen, isResetModalOpen]);

  if (!isOpen) return null;

  const handleOpenAccountDialog = () => {
    onClose();
    onOpenAccount();
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handleCopyKeystoreBase64 = async () => {
    try {
      const res = await fetch('/download-keystore-base64');
      if (!res.ok) throw new Error('Failed to fetch keystore base64');
      const text = await res.text();
      await navigator.clipboard.writeText(text.trim());
      setCopiedBase64(true);
      setTimeout(() => setCopiedBase64(false), 2500);
    } catch (err) {
      console.error('Copy keystore error:', err);
    }
  };

  const toggleTimeframeVis = (tf: TimeframeId) => {
    const isCurrentlyShown = visibilityConfig.timeframes?.[tf] !== false;
    const nextVal = !isCurrentlyShown;
    onChangeVisibilityConfig({
      ...visibilityConfig,
      timeframes: {
        ...visibilityConfig.timeframes,
        [tf]: nextVal,
      },
    });
  };

  const toggleAlignmentTimeframe = (tf: TimeframeId) => {
    const currentMap =
      visibilityConfig.alignmentTimeframes || createDefaultAlignmentTimeframesMap();
    const isCurrentlyIncluded = currentMap[tf] === true;
    onChangeVisibilityConfig({
      ...visibilityConfig,
      alignmentTimeframes: {
        ...currentMap,
        [tf]: !isCurrentlyIncluded,
      },
    });
  };

  const toggleEditorTimeframeField = (tf: TimeframeId, field: keyof TimeframeDeepFieldsVisibility) => {
    const currentPerTf = visibilityConfig.perTimeframeFields || createDefaultPerTimeframeFields();
    const currentTfFields = currentPerTf[tf] || { ...DEFAULT_DEEP_FIELDS_VISIBILITY };
    const isCurrentlyShown = (currentTfFields as any)[field] !== false;
    const nextVal = !isCurrentlyShown;

    const updatedTfFields: TimeframeDeepFieldsVisibility = {
      ...currentTfFields,
      [field]: nextVal,
    };
    if (field === 'chartAttachments') {
      updatedTfFields.timeframeImages = nextVal;
    } else if (field === 'timeframeImages') {
      updatedTfFields.chartAttachments = nextVal;
    }

    const updatedConfig: WorkspaceVisibilityConfig = {
      ...visibilityConfig,
      perTimeframeFields: {
        ...currentPerTf,
        [tf]: updatedTfFields,
      },
    };
    onChangeVisibilityConfig(updatedConfig);
  };

  const toggleOtherSectionVis = (key: keyof WorkspaceVisibilityConfig['otherSections']) => {
    const isCurrentlyShown = visibilityConfig.otherSections?.[key] !== false;
    const nextVal = !isCurrentlyShown;
    onChangeVisibilityConfig({
      ...visibilityConfig,
      otherSections: {
        ...visibilityConfig.otherSections,
        [key]: nextVal,
      },
    });
  };

  const handleRestoreDefaults = () => {
    onChangeVisibilityConfig(normalizeWorkspaceVisibilityConfig(DEFAULT_VISIBILITY_CONFIG));
  };

  const handleApplyToCurrent = () => {
    if (onApplyVisibilityToCurrentAnalysis) {
      onApplyVisibilityToCurrentAnalysis();
      setAppliedNotice(true);
      setTimeout(() => setAppliedNotice(false), 3000);
    }
  };

  // Report Section Visibility helpers
  const toggleReportVisibility = (
    group: 'general' | 'timeframeFields' | 'notesAndLevels' | 'scenariosAndTrades',
    key: string
  ) => {
    const currentVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
    const groupObj = (currentVis as any)[group] || {};
    const isCurrentlyShown = groupObj[key] !== false;
    const nextVal = !isCurrentlyShown;
    const updatedVis: ReportVisibilityConfig = {
      ...currentVis,
      [group]: {
        ...groupObj,
        [key]: nextVal,
      },
    };
    const updatedConfig: ReportPresentationConfig = {
      ...presentationConfig,
      sectionVisibility: updatedVis,
    };
    setPresentationConfig(updatedConfig);
    saveUserReportPresentationConfig(updatedConfig);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { presentationConfig: updatedConfig });
    }
  };

  const toggleReportTimeframe = (tf: TimeframeId) => {
    const currentVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
    const isCurrentlyShown = currentVis.timeframes?.[tf] !== false;
    const nextVal = !isCurrentlyShown;
    const updatedVis: ReportVisibilityConfig = {
      ...currentVis,
      timeframes: {
        ...currentVis.timeframes,
        [tf]: nextVal,
      },
    };
    const updatedConfig: ReportPresentationConfig = {
      ...presentationConfig,
      sectionVisibility: updatedVis,
    };
    setPresentationConfig(updatedConfig);
    saveUserReportPresentationConfig(updatedConfig);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { presentationConfig: updatedConfig });
    }
  };

  const toggleReportTimeframeField = (tf: TimeframeId, field: keyof TimeframeDeepFieldsVisibility) => {
    const currentVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
    const currentPerTf = currentVis.perTimeframeFields || createDefaultPerTimeframeFields();
    const currentTfFields = currentPerTf[tf] || { ...DEFAULT_DEEP_FIELDS_VISIBILITY };
    const isCurrentlyShown = (currentTfFields as any)[field] !== false;
    const nextVal = !isCurrentlyShown;

    const updatedTfFields: TimeframeDeepFieldsVisibility = {
      ...currentTfFields,
      [field]: nextVal,
    };
    if (field === 'chartAttachments') {
      updatedTfFields.timeframeImages = nextVal;
    } else if (field === 'timeframeImages') {
      updatedTfFields.chartAttachments = nextVal;
    }

    const updatedVis: ReportVisibilityConfig = {
      ...currentVis,
      perTimeframeFields: {
        ...currentPerTf,
        [tf]: updatedTfFields,
      },
    };
    const updatedConfig: ReportPresentationConfig = {
      ...presentationConfig,
      sectionVisibility: updatedVis,
    };
    setPresentationConfig(updatedConfig);
    saveUserReportPresentationConfig(updatedConfig);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { presentationConfig: updatedConfig });
    }
  };

  const handleRestoreReportVisibilityDefaults = async () => {
    const updatedConfig: ReportPresentationConfig = {
      ...presentationConfig,
      sectionVisibility: normalizeReportVisibilityConfig(DEFAULT_REPORT_VISIBILITY),
    };
    setPresentationConfig(updatedConfig);
    await saveUserReportPresentationConfig(updatedConfig);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { presentationConfig: updatedConfig });
    }
  };

  const handleShowAllReportVisibility = async () => {
    const allTimeframesMap = ALL_TIMEFRAME_ORDER.reduce((acc, tf) => {
      acc[tf] = true;
      return acc;
    }, {} as Record<TimeframeId, boolean>);
    const allVisible = normalizeReportVisibilityConfig({
      general: {
        metadataAndTimestamps: true,
        overallAlignment: true,
        majorLiquidityChecklist: true,
        majorLiquidityWatchlist: true,
      },
      timeframes: allTimeframesMap,
      notesAndLevels: {
        openingCandleLevels: true,
        generalSupplyDemand: true,
        retailStrategy: true,
        overallNotes: true,
        matchingValues: true,
      },
      scenariosAndTrades: {
        plannedScenarios: true,
        scenarioImages: true,
        tradesTaken: true,
        tradeImages: true,
      },
      perTimeframeFields: createDefaultPerTimeframeFields(),
    });
    const updatedConfig: ReportPresentationConfig = {
      ...presentationConfig,
      sectionVisibility: allVisible,
    };
    setPresentationConfig(updatedConfig);
    await saveUserReportPresentationConfig(updatedConfig);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { presentationConfig: updatedConfig });
    }
  };

  const timeframesList: { id: TimeframeId; label: string }[] = ALL_TIMEFRAME_ORDER.map((tf) => ({
    id: tf,
    label: getTimeframeDisplayLabel(tf),
  }));

  const DEEP_ANALYSIS_FIELDS: { key: keyof TimeframeDeepFieldsVisibility; label: string }[] = [
    { key: 'overallInterpretation', label: 'Overall interpretation' },
    { key: 'priceLocation', label: 'Price location / equilibrium' },
    { key: 'timeframeInfoSection', label: 'Analysis information top section' },
    { key: 'swingStructure', label: 'Swing structure' },
    { key: 'internalStructure', label: 'Internal structure' },
    { key: 'fractalStructure', label: 'Fractal structure' },
    { key: 'structureTrackingControls', label: 'Structure tracking controls (BOS/MSS)' },
    { key: 'structureHistory', label: 'Structure history' },
    { key: 'deepAlignment', label: 'Deep alignment' },
    { key: 'supplyLevels', label: 'Supply levels' },
    { key: 'demandLevels', label: 'Demand levels' },
    { key: 'supportLevels', label: 'Support levels' },
    { key: 'resistanceLevels', label: 'Resistance levels' },
    { key: 'liquidityLevels', label: 'Liquidity levels' },
    { key: 'timeframeNotes', label: 'Timeframe notes' },
    { key: 'chartAttachments', label: 'Chart images' },
  ];

  const getDeepAnalysisFieldsForTf = (tf: TimeframeId): { key: keyof TimeframeDeepFieldsVisibility; label: string }[] => {
    const list = [...DEEP_ANALYSIS_FIELDS];
    if (tf === 'Monthly') {
      list.splice(1, 0, { key: 'personalBiasNotes', label: 'My Monthly Bias' });
      list.push(
        { key: 'pmh', label: 'Previous Month High (PMH)' },
        { key: 'pml', label: 'Previous Month Low (PML)' }
      );
    } else if (tf === 'Weekly') {
      list.splice(1, 0, { key: 'personalBiasNotes', label: 'My Weekly Bias' });
      list.push(
        { key: 'pwh', label: 'Previous Week High (PWH)' },
        { key: 'pwl', label: 'Previous Week Low (PWL)' }
      );
    } else if (tf === 'Daily') {
      list.splice(1, 0, { key: 'personalBiasNotes', label: 'My Daily Bias' });
      list.push(
        { key: 'pdh', label: 'Previous Day High (PDH)' },
        { key: 'pdl', label: 'Previous Day Low (PDL)' }
      );
    }
    return list;
  };

  const otherSectionsList: { key: keyof WorkspaceVisibilityConfig['otherSections']; label: string }[] = [
    { key: 'metadataAndTimestamps', label: 'Metadata and Timestamps' },
    { key: 'majorLiquidityChecklist', label: 'Major Liquidity Checklist' },
    { key: 'majorLiquidityWatchlist', label: 'Major Liquidity Watchlist' },
    { key: 'supplyDemandManager', label: 'General Supply/Demand Manager' },
    { key: 'openingCandle', label: 'Opening Candle (OC)' },
    { key: 'retailStrategy', label: 'Retail Strategy (Patterns & Indicators)' },
    { key: 'overallNotes', label: 'Overall Notes' },
    { key: 'plannedScenarios', label: 'Planned Scenarios' },
  ];

  /* ================= JOURNAL VISIBILITY HELPERS ================= */
  const JOURNAL_VISIBILITY_ITEMS: { key: keyof JournalVisibilityConfig; label: string; description: string }[] = [
    { key: 'myJournal', label: 'Personal notes in Journal', description: 'Show Quick Personal Note composer and Personal Note entries in the unified Journal list' },
    { key: 'summaryCards', label: 'Summary cards', description: 'Quick metric cards and stats overview at the top of the trading journal' },
    { key: 'dailyPreparation', label: 'Daily preparation', description: 'Pre-market intention, prioritized trading rules, and session preparation plan' },
    { key: 'preTradeChecklist', label: 'Pre-trade checklist', description: 'Confirmation rules checklist, setup tag, and planned risk metrics' },
    { key: 'inTradeManagement', label: 'In-trade management', description: 'Position adjustments, emotional observations, and trade timeline log' },
    { key: 'postTradeReview', label: 'Post-trade review', description: 'Post-trade execution grading, rule-adherence tracking, and repeat/improve notes' },
    { key: 'dailyReflection', label: 'Daily reflection', description: 'End-of-day reflection on what worked, what did not, and session commitments' },
    { key: 'moodReadiness', label: 'Mood / emotional readiness', description: 'Psychological readiness state selector and focus indicators' },
    { key: 'tagsAndLessons', label: 'Tags and lessons', description: 'Categorization tags for setups, mistakes, and reusable trading lessons' },
    { key: 'linkedAnalysisTrade', label: 'Linked analysis & trade info', description: 'Cross-links connecting notes to specific pairs, sessions, and market reports' },
    { key: 'attachments', label: 'Attachments & chart screenshots', description: 'Image attachments and screenshot proof' },
  ];

  const toggleJournalVis = (key: keyof JournalVisibilityConfig) => {
    if (!onChangeJournalVisibilityConfig) return;
    const currentVal = journalVisibilityConfig[key] !== false;
    const nextVal = !currentVal;
    const updated: JournalVisibilityConfig = {
      ...journalVisibilityConfig,
      [key]: nextVal,
    };
    onChangeJournalVisibilityConfig(updated);
    saveUserJournalVisibilityConfig(updated);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { journalVisibilityConfig: updated });
    }
  };

  const handleShowAllJournalVis = () => {
    if (!onChangeJournalVisibilityConfig) return;
    const allVisible: JournalVisibilityConfig = {
      myJournal: true,
      dailyPreparation: true,
      preTradeChecklist: true,
      inTradeManagement: true,
      postTradeReview: true,
      dailyReflection: true,
      moodReadiness: true,
      tagsAndLessons: true,
      linkedAnalysisTrade: true,
      attachments: true,
      summaryCards: true,
    };
    onChangeJournalVisibilityConfig(allVisible);
    saveUserJournalVisibilityConfig(allVisible);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { journalVisibilityConfig: allVisible });
    }
  };

  const handleRestoreJournalVisDefaults = () => {
    if (!onChangeJournalVisibilityConfig) return;
    const def = normalizeJournalVisibilityConfig(DEFAULT_JOURNAL_VISIBILITY_CONFIG);
    onChangeJournalVisibilityConfig(def);
    saveUserJournalVisibilityConfig(def);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { journalVisibilityConfig: def });
    }
  };

  /* ================= PERFORMANCE VISIBILITY HELPERS ================= */
  const PERFORMANCE_VISIBILITY_ITEMS: { key: keyof PerformanceVisibilityConfig; label: string; description: string }[] = [
    { key: 'dailyDiscipline', label: 'Daily Discipline', description: 'Daily process consistency card tracking saved analyses, closing assessments, and weekly/monthly progress' },
    { key: 'totalsSummary', label: 'Analysis and trade totals', description: 'Top metric overview cards: Discipline Rate, Trades Recorded, Analyses Created, Win Rate' },
    { key: 'activeDays', label: 'Active-day statistics', description: 'Summary counters for distinct trading days and market analysis days' },
    { key: 'disciplineCompliance', label: 'Rule-compliance statistics', description: 'Visual breakdown of rules followed vs rules broken with compliance progress bar' },
    { key: 'reviewCompletion', label: 'Review completion', description: 'Percentage of recorded trades with completed post-trade evaluations' },
    { key: 'outcomeDistribution', label: 'Outcome statistics', description: 'Visual distribution of closed trades: Wins, Losses, Breakeven, and Open' },
    { key: 'activityCalendar', label: 'Activity chart / period filters', description: 'Period filter controls (Today, This Week, This Month, All Time, Custom Range)' },
    { key: 'instrumentBreakdown', label: 'Instrument breakdown', description: 'Distribution of trades and execution counts across pairs and assets' },
    { key: 'sessionBreakdown', label: 'Session breakdown', description: 'Distribution of trading activity across London, New York, and Asia sessions' },
    { key: 'setupBreakdown', label: 'Setup breakdown', description: 'Execution breakdown and distribution by entry setup model' },
    { key: 'mistakesAndLessons', label: 'Mistake / lesson analysis', description: 'Identified recurring mistake patterns and discipline improvement opportunities' },
    { key: 'metricDefinitions', label: 'Metric definitions & mathematical transparency', description: 'Formulas and invariants explaining how every metric is derived' },
  ];

  const togglePerformanceVis = (key: keyof PerformanceVisibilityConfig) => {
    if (!onChangePerformanceVisibilityConfig) return;
    const currentVal = performanceVisibilityConfig[key] !== false;
    const nextVal = !currentVal;
    const updated: PerformanceVisibilityConfig = {
      ...performanceVisibilityConfig,
      [key]: nextVal,
    };
    onChangePerformanceVisibilityConfig(updated);
    saveUserPerformanceVisibilityConfig(updated);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { performanceVisibilityConfig: updated });
    }
  };

  const handleShowAllPerformanceVis = () => {
    if (!onChangePerformanceVisibilityConfig) return;
    const allVisible: PerformanceVisibilityConfig = {
      dailyDiscipline: true,
      totalsSummary: true,
      activeDays: true,
      disciplineCompliance: true,
      reviewCompletion: true,
      outcomeDistribution: true,
      activityCalendar: true,
      instrumentBreakdown: true,
      sessionBreakdown: true,
      setupBreakdown: true,
      mistakesAndLessons: true,
      metricDefinitions: true,
    };
    onChangePerformanceVisibilityConfig(allVisible);
    saveUserPerformanceVisibilityConfig(allVisible);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { performanceVisibilityConfig: allVisible });
    }
  };

  const handleRestorePerformanceVisDefaults = () => {
    if (!onChangePerformanceVisibilityConfig) return;
    const def = normalizePerformanceVisibilityConfig(DEFAULT_PERFORMANCE_VISIBILITY_CONFIG);
    onChangePerformanceVisibilityConfig(def);
    saveUserPerformanceVisibilityConfig(def);
    if (user) {
      uploadPreferencesToCloud(user.id, theme, { performanceVisibilityConfig: def });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      className={`fixed inset-0 ${isElevated ? 'z-[70]' : 'z-50'} flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-app-main border border-app rounded-lg shadow-xl overflow-hidden flex flex-col text-app-main animate-in fade-in zoom-in-95 duration-150 max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-app bg-app-secondary shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-app-main tracking-tight">Settings</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 text-app-secondary hover:text-app-main hover:bg-app-field rounded-md transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Navigation: 1. General | 2. Display & Alerts | 3. Workspace | 4. Journal Sections | 5. Performance Sections | 6. Instruments */}
        <div className="flex border-b border-app bg-app-secondary/40 shrink-0 px-2 sm:px-4 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('general')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              activeTab === 'general'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            General
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('display_workflow')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'display_workflow'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <Layout className="w-3.5 h-3.5" />
            Display &amp; Alerts
          </button>
          <button
            type="button"
            data-testid="settings-tab-strategies"
            onClick={() => setActiveTab('strategies')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'strategies'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <BookMarked className="w-3.5 h-3.5" />
            Strategies
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('admin')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'admin'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Workspace
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('journal_visibility')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'journal_visibility'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Journal Sections
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('performance_visibility')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'performance_visibility'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            Performance Sections
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('instruments')}
            className={`py-2 px-2.5 sm:px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              activeTab === 'instruments'
                ? 'border-emerald-600 text-emerald-theme'
                : 'border-transparent text-app-secondary hover:text-app-main'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Instruments
          </button>
        </div>

        {/* Settings Content - Scrollable */}
        <div className="p-4 sm:p-5 space-y-5 text-xs overflow-y-auto flex-1">
          {activeTab === 'general' && (
            <>
              {/* SECTION 1: ACCOUNT */}
              <section className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-emerald-theme" />
                  <span>Account</span>
                </div>

                <div className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  {user ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="min-w-0">
                          <span className="text-[10px] text-app-secondary block uppercase font-medium">
                            Signed in as
                          </span>
                          <span className="font-semibold text-app-main truncate block text-xs sm:text-sm">
                            {user.email}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-pale text-emerald-theme border border-emerald-500/30">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Active
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-app/60">
                        <button
                          type="button"
                          onClick={handleOpenAccountDialog}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-2xs transition-colors cursor-pointer"
                        >
                          <Shield className="w-3.5 h-3.5" />
                          Manage Account
                        </button>

                        <button
                          type="button"
                          onClick={handleSignOut}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 bg-app-field border border-app hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Sign Out
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-app-secondary text-[11px] leading-relaxed">
                        Sign in to synchronize analyses, chart screenshots, and templates securely to your cloud workspace.
                      </p>
                      <button
                        type="button"
                        onClick={handleOpenAccountDialog}
                        className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-2xs transition-colors cursor-pointer"
                      >
                        <User className="w-3.5 h-3.5" />
                        Sign In / Create Account
                      </button>
                    </div>
                  )}

                  {/* Automatic Sync Switch */}
                  <div className="pt-2.5 border-t border-app flex items-center justify-between gap-3">
                    <div>
                      <span className="text-xs font-semibold text-app-main block">
                        Automatic Cloud Sync
                      </span>
                      <span className="text-[10px] text-app-secondary">
                        {isAutoSyncEnabled
                          ? 'Continuous sync on save and network reconnect'
                          : 'Sync paused — saving locally on this device only'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={toggleAutoSync}
                      className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer shrink-0 min-h-[32px] ${
                        isAutoSyncEnabled
                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-300'
                          : 'bg-emerald-theme text-white hover:bg-emerald-theme-hover'
                      }`}
                    >
                      {isAutoSyncEnabled ? 'Turn Off' : 'Turn On'}
                    </button>
                  </div>
                </div>
              </section>

              {/* SECTION 2: APPEARANCE & THEME */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary flex items-center gap-1.5">
                    <Monitor className="w-3.5 h-3.5 text-emerald-theme" />
                    <span>Appearance &amp; Theme</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-medium text-app-secondary">
                      UI-only · Device + Cloud
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('display_workflow')}
                      className="text-[10px] font-semibold text-emerald-theme hover:underline cursor-pointer"
                    >
                      Configure Workspace Views &rarr;
                    </button>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (onChangeTheme) {
                          onChangeTheme('light');
                        } else if (theme !== 'light') {
                          onToggleTheme();
                        }
                      }}
                      className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-md text-xs font-semibold border transition-all cursor-pointer min-h-[44px] ${
                        theme === 'light'
                          ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                          : 'bg-app-field text-app-main border-app hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                      aria-pressed={theme === 'light'}
                    >
                      <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>Light</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onChangeTheme) {
                          onChangeTheme('dark');
                        } else if (theme !== 'dark') {
                          onToggleTheme();
                        }
                      }}
                      className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-md text-xs font-semibold border transition-all cursor-pointer min-h-[44px] ${
                        theme === 'dark'
                          ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                          : 'bg-app-field text-app-main border-app hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                      aria-pressed={theme === 'dark'}
                    >
                      <Moon className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      <span>Dark</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onChangeTheme) {
                          onChangeTheme('system');
                        } else {
                          onToggleTheme();
                        }
                      }}
                      className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-md text-xs font-semibold border transition-all cursor-pointer min-h-[44px] ${
                        theme === 'system'
                          ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                          : 'bg-app-field text-app-main border-app hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                      aria-pressed={theme === 'system'}
                    >
                      <Monitor className="w-3.5 h-3.5 shrink-0" />
                      <span>System</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-app-secondary">
                    Preference: <strong className="text-app-main font-semibold capitalize">{theme}</strong>
                    {theme === 'system' ? ` (active: ${effectiveTheme})` : ''}. Synced with the header switch and saved automatically.
                  </p>
                </div>
              </section>

              {/* SECTION 3: ANIMATION */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary flex items-center gap-1.5">
                    <Play className="w-3.5 h-3.5 text-emerald-theme" />
                    <span>Chart Animation</span>
                  </div>
                  <span className="text-[10px] font-medium text-app-secondary">
                    UI-only · Local-only
                  </span>
                </div>

                <div className="p-3.5 rounded-lg border border-app bg-app-secondary/40 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-app-main text-xs">Hero Candlestick Motion</div>
                    <div className="text-[11px] text-app-secondary">
                      {isAnimationPaused ? 'Chart motion is currently stopped' : 'Chart is moving continuously'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onTogglePauseAnimation}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                      isAnimationPaused
                        ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                        : 'bg-app-field text-app-main border-app hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isAnimationPaused ? (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Play</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              {/* SECTION 4: REPORT BACKUP */}
              <section className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-emerald-theme" />
                  <span>Report Backup</span>
                </div>

                <div className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  <p className="text-[11px] text-app-secondary leading-relaxed">
                    Create a portable, versioned JSON backup of your reports, scenarios, recorded trades, structure histories, and chart images, or restore a backup safely without overwriting current data.
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsBackupModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white transition-colors cursor-pointer shadow-2xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Report Backup</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsBackupModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-app-field hover:bg-app-main text-app-main border border-app transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-theme" />
                      <span>Restore Report Backup</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* SECTION 5: ANDROID RELEASE KEYSTORE BACKUP */}
              <section className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary flex items-center gap-1.5">
                  <Key className="w-3.5 h-3.5 text-amber-500" />
                  <span>Android Signing Keystore &amp; GitHub Secret</span>
                </div>

                <div className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  <p className="text-[11px] text-app-secondary leading-relaxed">
                    Permanent release signing credentials for GitHub Actions APK automated delivery. Kept strictly private and ignored by git.
                  </p>

                  <div className="p-2.5 rounded bg-app-field border border-app font-mono text-[10px] space-y-1 text-app-secondary">
                    <div><strong className="text-app-main">Alias:</strong> abmax</div>
                    <div><strong className="text-app-main">Password:</strong> abmaxandroid2026</div>
                    <div><strong className="text-app-main">Cert SHA-256:</strong> C9:E6:DF:37:89:CC:1F:25:1C:B0:69:38:60:68:1C:10:E2:4F:C1:08:AC:75:93:D6:CD:9A:B7:CE:36:2F:16:E5</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleCopyKeystoreBase64}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white transition-colors cursor-pointer shadow-2xs"
                    >
                      {copiedBase64 ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedBase64 ? 'Copied to Clipboard!' : 'Copy KEYSTORE_BASE64 Secret'}</span>
                    </button>

                    <a
                      href="/download-keystore-base64"
                      download="abmax-permanent-base64.txt"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-app-field hover:bg-app-main text-app-main border border-app transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-theme" />
                      <span>Download Base64 (.txt)</span>
                    </a>

                    <a
                      href="/download-keystore-file"
                      download="abmax-permanent.keystore"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-app-field hover:bg-app-main text-app-main border border-app transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-amber-500" />
                      <span>Download Keystore (.keystore)</span>
                    </a>
                  </div>
                </div>
              </section>

              {/* SECTION 6: PROTECTED FULL ACCOUNT-DATA RESET */}
              <section className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Full Account-Data Reset</span>
                </div>

                <div className="p-3.5 rounded-lg border border-rose-300/70 dark:border-rose-900/70 bg-rose-50/40 dark:bg-rose-950/15 space-y-2.5">
                  <p className="text-[11px] text-app-secondary leading-relaxed">
                    Permanently erase all cloud and local records for your active account (reports, templates, screenshots, Journal, My Journal, Strategies, Live notes, custom instruments, and drafts) while preserving your login identity and other users&rsquo; data. Requires fresh authentication, optional backup check, exact confirmation, and live server reset deployment.
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] text-app-secondary">
                      {user
                        ? `Account scope: ${user.email || user.id}`
                        : 'Sign in with your account to review or run a full account-data reset.'}
                    </span>
                    <button
                      type="button"
                      disabled={!user}
                      onClick={() => setIsResetModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Review Full Account Reset...</span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}


          {/* SECTION: DISPLAY VIEWS, ANALYSIS BEHAVIOR, NOTIFICATIONS & TIMEZONE */}
          {activeTab === 'display_workflow' && (() => {
            const systemTz = getResolvedDefaultTimezone();
            const tzOptions = Array.from(
              new Set([
                systemTz,
                featurePrefs.timezone,
                pendingTimezone,
                ...COMMON_TIMEZONES,
              ].filter(Boolean))
            );
            const activeTodayKey = formatDateInTimezone(new Date(), featurePrefs.timezone);
            const pendingValid = isValidIanaTimezone(pendingTimezone);
            const proposedTodayKey = pendingValid
              ? formatDateInTimezone(new Date(), pendingTimezone)
              : activeTodayKey;
            const rolloverPreview =
              monitoring && pendingValid
                ? checkAndPrepareLiveDailyRollover({
                    workspace: monitoring.liveWorkspace,
                    todayDateKey: proposedTodayKey,
                    targetTimezone: pendingTimezone,
                    existingArchives: monitoring.liveDailyArchives,
                  })
                : null;
            const hasPendingTzChange =
              pendingValid && pendingTimezone !== featurePrefs.timezone;

            const handleApplyTimezone = async () => {
              if (!monitoring || !pendingValid) return;
              setTimezoneError(null);
              await monitoring.updateFeaturePreferences({ timezone: pendingTimezone });
              setTimezoneNotice(
                `Timezone updated to ${pendingTimezone} (session date: ${proposedTodayKey}).`
              );
              setTimeout(() => setTimezoneNotice(null), 4000);
            };

            const handleApplyCustomTz = () => {
              const trimmed = customTimezoneInput.trim();
              if (!isValidIanaTimezone(trimmed)) {
                setTimezoneError(
                  `Invalid IANA timezone "${trimmed}". Use identifiers like Europe/London, America/New_York, Asia/Tokyo, or UTC.`
                );
                return;
              }
              setTimezoneError(null);
              setPendingTimezone(trimmed);
              setCustomTimezoneInput('');
            };

            return (
              <div className="space-y-5">
                <div className="p-3 rounded-lg bg-emerald-pale/60 border border-emerald-500/30 text-[11px] text-app-main leading-relaxed space-y-1">
                  <div className="font-bold text-emerald-theme flex items-center justify-between gap-2 flex-wrap">
                    <span>Organized Display, Alignment, Alerts &amp; Timezone Controls</span>
                    <span className="text-[10px] font-medium text-app-secondary">
                      {user ? 'Cloud-synced with account' : 'Saved on this device'}
                    </span>
                  </div>
                  <p className="text-app-secondary">
                    Visual views (<strong className="text-app-main">UI-only</strong>) change layout density and presentation without altering data. Workflow &amp; timezone controls (<strong className="text-app-main">Behavior</strong>) govern auto-bias confirmation, alerts, reminders, and daily Live rollovers.
                  </p>
                </div>

                {/* GROUP 1: DISPLAY VIEWS */}
                <section className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-app/60 pb-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-app-main flex items-center gap-1.5">
                        <Layout className="w-3.5 h-3.5 text-emerald-theme" />
                        <span>Display Views</span>
                      </div>
                      <span className="text-[10px] text-app-secondary">
                        UI-only · {user ? 'Cloud-synced' : 'Local'} · Defaults preserve Classic layouts
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        monitoring?.resetFeaturePreferenceGroup([
                          'scenarioView',
                          'scenarioSortMode',
                          'liveView',
                          'reportsView',
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore Defaults</span>
                    </button>
                  </div>

                  {/* Scenarios & Trades View */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-app-main">
                      Scenarios &amp; Trade Interfaces
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'classic', title: 'View 1 — Classic', desc: 'Original full structured layout' },
                          { id: 'minimal', title: 'View 2 — Minimal', desc: 'Restrained compact cards & quick add' },
                          { id: 'trading_desk', title: 'View 3 — Trading Desk', desc: 'Bold contrast & execution desk cards' },
                        ] as Array<{ id: ScenarioDisplayView; title: string; desc: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => monitoring?.updateFeaturePreferences({ scenarioView: opt.id })}
                          aria-pressed={featurePrefs.scenarioView === opt.id}
                          className={`text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                            featurePrefs.scenarioView === opt.id
                              ? 'bg-emerald-pale border-emerald-500 text-app-main'
                              : 'bg-app-main border-app text-app-secondary hover:text-app-main'
                          }`}
                        >
                          <div className="text-xs font-bold text-app-main">{opt.title}</div>
                          <div className="text-[10px] text-app-secondary mt-0.5">{opt.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Scenario Sort Order */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-app-main">
                      Scenario Sort Order
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'number', title: 'Scenario Number (#1, #2...)' },
                          { id: 'grade_desc', title: 'Highest Grade First (A++ to C)' },
                        ] as Array<{ id: ScenarioSortMode; title: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => monitoring?.updateFeaturePreferences({ scenarioSortMode: opt.id })}
                          aria-pressed={featurePrefs.scenarioSortMode === opt.id}
                          className={`px-3 py-2 rounded-md border text-xs font-semibold text-left transition-colors cursor-pointer ${
                            featurePrefs.scenarioSortMode === opt.id
                              ? 'bg-emerald-theme text-white border-emerald-600'
                              : 'bg-app-main border-app text-app-main hover:bg-app-field'
                          }`}
                        >
                          {opt.title}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Live Workspace View (Strictly 2 views) */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-app-main">
                      Live Workspace
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'classic', title: 'View 1 — Classic', desc: 'Full 2-column execution board' },
                          { id: 'focus', title: 'View 2 — Focus', desc: 'Single-column 8-step priority sequence' },
                        ] as Array<{ id: LiveDisplayView; title: string; desc: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => monitoring?.updateFeaturePreferences({ liveView: opt.id })}
                          aria-pressed={featurePrefs.liveView === opt.id}
                          className={`text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                            featurePrefs.liveView === opt.id
                              ? 'bg-emerald-pale border-emerald-500 text-app-main'
                              : 'bg-app-main border-app text-app-secondary hover:text-app-main'
                          }`}
                        >
                          <div className="text-xs font-bold text-app-main">{opt.title}</div>
                          <div className="text-[10px] text-app-secondary mt-0.5">{opt.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Analysis Reports List View */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-app-main">
                      Analysis Reports List
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'classic', title: 'View 1 — Classic', desc: 'Clean report cards & tags' },
                          { id: 'calendar', title: 'View 2 — Calendar', desc: 'Month / Week grid & daily reviews' },
                        ] as Array<{ id: ReportsDisplayView; title: string; desc: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => monitoring?.updateFeaturePreferences({ reportsView: opt.id })}
                          aria-pressed={featurePrefs.reportsView === opt.id}
                          className={`text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                            featurePrefs.reportsView === opt.id
                              ? 'bg-emerald-pale border-emerald-500 text-app-main'
                              : 'bg-app-main border-app text-app-secondary hover:text-app-main'
                          }`}
                        >
                          <div className="text-xs font-bold text-app-main">{opt.title}</div>
                          <div className="text-[10px] text-app-secondary mt-0.5">{opt.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Calendar Cell Visibility Options */}
                  <div className="space-y-2 pt-2 border-t border-app/60">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-xs font-semibold text-app-main">
                          Calendar Cell Items
                        </div>
                        <div className="text-[10px] text-app-secondary">
                          Choose which details appear inside Calendar day cells (clean defaults keep cells calm).
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          monitoring?.resetFeaturePreferenceGroup([
                            'calendarShowAnalysisCount',
                            'calendarShowTradeCount',
                            'calendarShowScenarioCount',
                            'calendarShowReviewIndicator',
                            'calendarShowEmptyDayLabels',
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset Calendar Defaults</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {(
                        [
                          { key: 'calendarShowAnalysisCount', label: 'Analysis count' },
                          { key: 'calendarShowTradeCount', label: 'Trade count' },
                          { key: 'calendarShowScenarioCount', label: 'Scenario count' },
                          { key: 'calendarShowReviewIndicator', label: 'Review status indicator' },
                          { key: 'calendarShowEmptyDayLabels', label: 'Empty-day labels' },
                        ] as Array<{
                          key:
                            | 'calendarShowAnalysisCount'
                            | 'calendarShowTradeCount'
                            | 'calendarShowScenarioCount'
                            | 'calendarShowReviewIndicator'
                            | 'calendarShowEmptyDayLabels';
                          label: string;
                        }>
                      ).map((item) => (
                        <label
                          key={item.key}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded border border-app bg-app-main cursor-pointer text-[11px] font-medium text-app-main"
                        >
                          <span>{item.label}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(featurePrefs[item.key])}
                            onChange={(e) =>
                              monitoring?.updateFeaturePreferences({ [item.key]: e.target.checked })
                            }
                            className="w-4 h-4 accent-emerald-600 cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                </section>

                {/* GROUP 2: ANALYSIS & ALIGNMENT */}
                <section className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-app/60 pb-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-app-main flex items-center gap-1.5">
                        <Compass className="w-3.5 h-3.5 text-emerald-theme" />
                        <span>Analysis &amp; Alignment</span>
                      </div>
                      <span className="text-[10px] text-app-secondary">
                        Logic / Behavior · {user ? 'Cloud-synced' : 'Local'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        monitoring?.resetFeaturePreferenceGroup([
                          'defaultTimeframeBiasMode',
                          'enableAlignmentCelebration',
                          'enableAlignmentNotifications',
                          'showStructureFocus',
                          'openStructureFocusByDefault',
                          'showAnalysisExplanations',
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore Defaults</span>
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-app-main">
                      Default Timeframe Overall Bias Mode (New Analyses)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          monitoring?.updateFeaturePreferences({ defaultTimeframeBiasMode: 'auto' })
                        }
                        aria-pressed={featurePrefs.defaultTimeframeBiasMode === 'auto'}
                        className={`p-2 rounded-md border text-left transition-colors cursor-pointer ${
                          featurePrefs.defaultTimeframeBiasMode === 'auto'
                            ? 'bg-emerald-theme text-white border-emerald-600'
                            : 'bg-app-main border-app text-app-main hover:bg-app-field'
                        }`}
                      >
                        <div className="text-xs font-bold">Auto</div>
                        <div className="text-[10px] opacity-85">
                          Auto-confirms when Swing, Internal &amp; Fractal are all Confirmed and match
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          monitoring?.updateFeaturePreferences({ defaultTimeframeBiasMode: 'manual' })
                        }
                        aria-pressed={featurePrefs.defaultTimeframeBiasMode === 'manual'}
                        className={`p-2 rounded-md border text-left transition-colors cursor-pointer ${
                          featurePrefs.defaultTimeframeBiasMode === 'manual'
                            ? 'bg-emerald-theme text-white border-emerald-600'
                            : 'bg-app-main border-app text-app-main hover:bg-app-field'
                        }`}
                      >
                        <div className="text-xs font-bold">Manual</div>
                        <div className="text-[10px] opacity-85">
                          Never overrides Overall Bias automatically
                        </div>
                      </button>
                    </div>
                  </div>

                  <label className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-app-main flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-theme" />
                        <span>Alignment Visual Celebration</span>
                        <span className="text-[10px] font-normal text-app-secondary">(UI-only)</span>
                      </div>
                      <div className="text-[11px] text-app-secondary">
                        Show a subtle confirmation glow/cue when a timeframe alignment becomes Confirmed.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={featurePrefs.enableAlignmentCelebration}
                      onChange={(e) =>
                        monitoring?.updateFeaturePreferences({
                          enableAlignmentCelebration: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-app-main">
                        Confirmed Alignment Notifications{' '}
                        <span className="text-[10px] font-normal text-app-secondary">(Behavior)</span>
                      </div>
                      <div className="text-[11px] text-app-secondary">
                        Record an in-app Notification Centre item when timeframe or report alignment becomes Confirmed.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={featurePrefs.enableAlignmentNotifications}
                      onChange={(e) =>
                        monitoring?.updateFeaturePreferences({
                          enableAlignmentNotifications: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-app-main">
                        Show Structure Focus{' '}
                        <span className="text-[10px] font-normal text-app-secondary">(UI-only)</span>
                      </div>
                      <div className="text-[11px] text-app-secondary">
                        Display the expandable Structure Focus summary card at the top of Analysis. Hiding it never erases data, alters alignment calculations, or affects saving.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      data-testid="toggle-show-structure-focus"
                      checked={featurePrefs.showStructureFocus !== false}
                      onChange={(e) =>
                        monitoring?.updateFeaturePreferences({
                          showStructureFocus: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-app-main">
                        Open Structure Focus by default{' '}
                        <span className="text-[10px] font-normal text-app-secondary">(UI-only)</span>
                      </div>
                      <div className="text-[11px] text-app-secondary">
                        Expand Structure Focus automatically when opening Analysis. Collapsing it never alters stored data or alignment math.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      data-testid="toggle-open-structure-focus-default"
                      checked={Boolean(featurePrefs.openStructureFocusByDefault)}
                      onChange={(e) =>
                        monitoring?.updateFeaturePreferences({
                          openStructureFocusByDefault: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-app-main">
                        Show analysis explanations{' '}
                        <span className="text-[10px] font-normal text-app-secondary">(UI-only · Default OFF)</span>
                      </div>
                      <div className="text-[11px] text-app-secondary">
                        Display helper explanations inside Deep Analysis, Opening Candle, Liquidity, Retail Strategy, and Scenarios. Labels, warnings, confirmations, and scope text remain visible when off.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      data-testid="toggle-show-analysis-explanations"
                      checked={Boolean(featurePrefs.showAnalysisExplanations)}
                      onChange={(e) =>
                        monitoring?.updateFeaturePreferences({
                          showAnalysisExplanations: e.target.checked,
                        })
                      }
                      className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                    />
                  </label>
                </section>

                {/* GROUP 3: NOTIFICATIONS & REVIEW REMINDERS */}
                <section className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-app/60 pb-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-app-main flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5 text-emerald-theme" />
                        <span>Notifications &amp; Review Reminders</span>
                      </div>
                      <span className="text-[10px] text-app-secondary">
                        Behavior &amp; UI · {user ? 'Cloud-synced' : 'Local'} · Foreground in-app only
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        monitoring?.resetFeaturePreferenceGroup([
                          'enablePriceAlertNotifications',
                          'enableReviewReminders',
                          'includeEmptyReviewReminderDays',
                          'weeklyCompletesDailyReview',
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore Defaults</span>
                    </button>
                  </div>

                  {(
                    [
                      {
                        key: 'enablePriceAlertNotifications',
                        label: 'Price Alert Notifications',
                        tag: 'Behavior',
                        desc: 'Emit Notification Centre entries when armed Live price rules cross target or enter zone.',
                      },
                      {
                        key: 'enableReviewReminders',
                        label: 'Previous-Day Final Review Reminders',
                        tag: 'Behavior',
                        desc: 'Create up to 1 grouped daily reminder on first app open if recent prior days are unfinalized.',
                      },
                      {
                        key: 'includeEmptyReviewReminderDays',
                        label: 'Include Empty Days in Review Reminders',
                        tag: 'Behavior',
                        desc: 'Also remind for yesterday even if zero reports, trades, or daily notes were logged.',
                      },
                      {
                        key: 'weeklyCompletesDailyReview',
                        label: 'Finalized Weekly Review Satisfies Daily Reminder',
                        tag: 'Behavior',
                        desc: 'Suppress daily review reminders for days covered by a finalized Weekly Review.',
                      },
                    ] as Array<{
                      key:
                        | 'enablePriceAlertNotifications'
                        | 'enableReviewReminders'
                        | 'includeEmptyReviewReminderDays'
                        | 'weeklyCompletesDailyReview';
                      label: string;
                      tag: string;
                      desc: string;
                    }>
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start justify-between gap-3 p-2.5 rounded-md bg-app-main border border-app cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-app-main">
                          {item.label}{' '}
                          <span className="text-[10px] font-normal text-app-secondary">({item.tag})</span>
                        </div>
                        <div className="text-[11px] text-app-secondary">{item.desc}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(featurePrefs[item.key])}
                        onChange={(e) =>
                          monitoring?.updateFeaturePreferences({ [item.key]: e.target.checked })
                        }
                        className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer"
                      />
                    </label>
                  ))}
                </section>

                {/* GROUP 4: TIMEZONE & LIVE DAILY LIFECYCLE */}
                <section className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-app/60 pb-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-app-main flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-emerald-theme" />
                        <span>Timezone &amp; Live Daily Rollover</span>
                      </div>
                      <span className="text-[10px] text-app-secondary">
                        Logic / Behavior · {user ? 'Cloud-synced' : 'Local'} · Governs Calendar days, Reviews &amp; Live rollover
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const sys = getResolvedDefaultTimezone();
                        setPendingTimezone(sys);
                        monitoring?.resetFeaturePreferenceGroup(['timezone']);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore System ({systemTz})</span>
                    </button>
                  </div>

                  <div className="p-2.5 rounded-md bg-app-main border border-app text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-app-secondary">Active timezone:</span>
                      <span className="font-mono font-bold text-app-main">{featurePrefs.timezone}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-app-secondary">Current date in active timezone:</span>
                      <span className="font-mono font-semibold text-emerald-theme">{activeTodayKey}</span>
                    </div>
                    {monitoring?.liveWorkspace.sessionDate && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-app-secondary">Active Live session date:</span>
                        <span className="font-mono text-app-main">{monitoring.liveWorkspace.sessionDate}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="settings-timezone-select" className="block text-[10px] font-semibold uppercase tracking-wider text-app-secondary mb-1">
                        Select Timezone
                      </label>
                      <select
                        id="settings-timezone-select"
                        value={pendingTimezone}
                        onChange={(e) => {
                          setTimezoneError(null);
                          setTimezoneNotice(null);
                          setPendingTimezone(e.target.value);
                        }}
                        className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-xs font-mono text-app-main"
                      >
                        {tzOptions.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}{tz === systemTz ? ' (Device System)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="settings-custom-tz" className="block text-[10px] font-semibold uppercase tracking-wider text-app-secondary mb-1">
                        Or Custom IANA Timezone
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          id="settings-custom-tz"
                          type="text"
                          value={customTimezoneInput}
                          onChange={(e) => setCustomTimezoneInput(e.target.value)}
                          placeholder="e.g. Asia/Kolkata"
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-app-main border border-app text-xs font-mono text-app-main"
                        />
                        <button
                          type="button"
                          onClick={handleApplyCustomTz}
                          className="px-2.5 py-1.5 rounded bg-app-field border border-app text-xs font-semibold text-app-main hover:bg-app-main cursor-pointer shrink-0"
                        >
                          Preview
                        </button>
                      </div>
                    </div>
                  </div>

                  {timezoneError && (
                    <div className="p-2 rounded bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300">
                      {timezoneError}
                    </div>
                  )}

                  {timezoneNotice && (
                    <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{timezoneNotice}</span>
                    </div>
                  )}

                  {hasPendingTzChange && rolloverPreview && (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 space-y-2 text-[11px]">
                      <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>Rollover Impact Preview: {pendingTimezone}</span>
                      </div>
                      <div className="text-amber-800 dark:text-amber-300 space-y-1">
                        <div>
                          Calendar date in <span className="font-mono font-semibold">{pendingTimezone}</span> is{' '}
                          <span className="font-mono font-bold">{proposedTodayKey}</span> (currently{' '}
                          <span className="font-mono">{activeTodayKey}</span>).
                        </div>
                        {rolloverPreview.rolledOver ? (
                          <div className="font-semibold">
                            {rolloverPreview.archiveToSave
                              ? `Applying will archive your active Live session (${rolloverPreview.archiveToSave.sessionDate}) to Previous Live Days and start a fresh Live session for ${proposedTodayKey}.`
                              : `Applying will advance your empty Live session date to ${proposedTodayKey}.`}
                          </div>
                        ) : (
                          <div>
                            Applying updates your timezone cleanly without archiving or resetting your active Live session.
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setPendingTimezone(featurePrefs.timezone)}
                          className="px-2.5 py-1 rounded border border-app bg-app-main text-xs font-medium text-app-secondary hover:text-app-main cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleApplyTimezone}
                          className="px-3 py-1 rounded bg-emerald-theme hover:bg-emerald-theme-hover text-white text-xs font-semibold cursor-pointer"
                        >
                          Apply Timezone
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            );
          })()}

          {/* SECTION: STRATEGIES MANAGEMENT */}
          {activeTab === 'strategies' && (
            <div className="space-y-3">
              <StrategiesSection
                userId={user?.id}
                onStrategiesChanged={() => {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('abmax:strategies-updated'));
                  }
                }}
              />
            </div>
          )}

          {/* SECTION: JOURNAL VISIBILITY */}
          {activeTab === 'journal_visibility' && (
            <div className="space-y-4">
              <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-xs">
                  <BookOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Journal — Show/Hide Sections</span>
                </div>
                <p className="text-emerald-800 dark:text-emerald-300">
                  Select which cards, prep workflows, and reflection modules appear on your Journal page. Hiding any section only conceals it visually; your recorded notes, checklist items, and autosaved data remain completely preserved and intact.
                </p>
              </div>

              {/* Show All & Restore Defaults Buttons */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleShowAllJournalVis}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-950/40 rounded transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Show All
                </button>
                <button
                  type="button"
                  onClick={handleRestoreJournalVisDefaults}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore Defaults
                </button>
              </div>

              {/* Labeled Checkboxes */}
              <div className="divide-y divide-app border border-app rounded-lg bg-app-field/30 overflow-hidden">
                {JOURNAL_VISIBILITY_ITEMS.map(({ key, label, description }) => {
                  const isVisible = journalVisibilityConfig[key] !== false;
                  return (
                    <label
                      key={key}
                      className="flex items-start justify-between p-3 hover:bg-app-field/60 cursor-pointer transition-colors gap-3"
                    >
                      <div className="space-y-0.5 min-w-0 pr-2">
                        <span className="text-xs font-semibold text-app-main block">{label}</span>
                        <span className="text-[11px] text-app-secondary block leading-snug">{description}</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={isVisible}
                        onChange={() => toggleJournalVis(key)}
                        className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600"
                        aria-label={`Toggle visibility of ${label}`}
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* SECTION: PERFORMANCE VISIBILITY */}
          {activeTab === 'performance_visibility' && (
            <div className="space-y-4">
              <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-xs">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Performance — Show/Hide Sections</span>
                </div>
                <p className="text-emerald-800 dark:text-emerald-300">
                  Select which analytics summaries, compliance bars, and distribution charts are rendered on your Performance page. Changes are purely presentation-level and never alter calculations, win rates, or underlying trades.
                </p>
              </div>

              {/* Show All & Restore Defaults Buttons */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleShowAllPerformanceVis}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-950/40 rounded transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Show All
                </button>
                <button
                  type="button"
                  onClick={handleRestorePerformanceVisDefaults}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore Defaults
                </button>
              </div>

              {/* Labeled Checkboxes */}
              <div className="divide-y divide-app border border-app rounded-lg bg-app-field/30 overflow-hidden">
                {PERFORMANCE_VISIBILITY_ITEMS.map(({ key, label, description }) => {
                  const isVisible = performanceVisibilityConfig[key] !== false;
                  return (
                    <label
                      key={key}
                      className="flex items-start justify-between p-3 hover:bg-app-field/60 cursor-pointer transition-colors gap-3"
                    >
                      <div className="space-y-0.5 min-w-0 pr-2">
                        <span className="text-xs font-semibold text-app-main block">{label}</span>
                        <span className="text-[11px] text-app-secondary block leading-snug">{description}</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={isVisible}
                        onChange={() => togglePerformanceVis(key)}
                        className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600"
                        aria-label={`Toggle visibility of ${label}`}
                      />
                    </label>
                  );
                })}
              </div>

              {/* Daily Discipline Goals Configuration */}
              {(() => {
                const dd = featurePrefs.dailyDiscipline || createDefaultDailyDisciplineGoalsConfig();
                const weekdays: Array<{ num: number; short: string }> = [
                  { num: 1, short: 'Mon' },
                  { num: 2, short: 'Tue' },
                  { num: 3, short: 'Wed' },
                  { num: 4, short: 'Thu' },
                  { num: 5, short: 'Fri' },
                  { num: 6, short: 'Sat' },
                  { num: 7, short: 'Sun' },
                ];
                return (
                  <section
                    data-testid="daily-discipline-goals-settings"
                    className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app/60 pb-2">
                      <div>
                        <div className="text-xs font-bold text-app-main flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-emerald-theme" />
                          <span>Daily Discipline Goals</span>
                        </div>
                        <p className="text-[11px] text-app-secondary">
                          Process consistency goals (analyses + closing assessments). Target changes apply from today ({formatDateInTimezone(new Date(), featurePrefs.timezone)}) without altering earlier days.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-app bg-app-main cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-app-main">Enable Daily Goals</div>
                          <div className="text-[10px] text-app-secondary">Track daily process targets</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={dd.enabled}
                          onChange={(e) =>
                            void monitoring?.updateDailyDisciplineGoals({ enabled: e.target.checked })
                          }
                          className="w-4 h-4 accent-emerald-600 cursor-pointer"
                        />
                      </label>

                      <label className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-app bg-app-main cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-app-main">Show Daily Discipline Card</div>
                          <div className="text-[10px] text-app-secondary">Visible at top of Performance</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={dd.showCard}
                          onChange={(e) =>
                            void monitoring?.updateDailyDisciplineGoals({ showCard: e.target.checked })
                          }
                          className="w-4 h-4 accent-emerald-600 cursor-pointer"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-2.5 rounded-md border border-app bg-app-main space-y-1">
                        <label
                          htmlFor="dd-analysis-target"
                          className="block text-[11px] font-semibold text-app-main"
                        >
                          Analysis target per day
                        </label>
                        <input
                          id="dd-analysis-target"
                          type="number"
                          min={1}
                          max={20}
                          inputMode="numeric"
                          value={dd.analysisTargetPerDay}
                          onChange={(e) => {
                            const parsed = parseInt(e.target.value, 10);
                            if (Number.isFinite(parsed) && parsed >= 1) {
                              void monitoring?.updateDailyDisciplineGoals({
                                analysisTargetPerDay: parsed,
                              });
                            }
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-app bg-app-field text-xs font-semibold text-app-main tabular-nums"
                        />
                        <span className="text-[10px] text-app-secondary block">
                          Positive integer (default 1)
                        </span>
                      </div>

                      <div className="p-2.5 rounded-md border border-app bg-app-main space-y-1">
                        <label
                          htmlFor="dd-assessment-target"
                          className="block text-[11px] font-semibold text-app-main"
                        >
                          Closing-assessment target per day
                        </label>
                        <input
                          id="dd-assessment-target"
                          type="number"
                          min={1}
                          max={20}
                          inputMode="numeric"
                          value={dd.closingAssessmentTargetPerDay}
                          onChange={(e) => {
                            const parsed = parseInt(e.target.value, 10);
                            if (Number.isFinite(parsed) && parsed >= 1) {
                              void monitoring?.updateDailyDisciplineGoals({
                                closingAssessmentTargetPerDay: parsed,
                              });
                            }
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-app bg-app-field text-xs font-semibold text-app-main tabular-nums"
                        />
                        <span className="text-[10px] text-app-secondary block">
                          Positive integer (default 1)
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-md border border-app bg-app-main space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-app-main">Active days</span>
                        <div className="inline-flex rounded-md border border-app bg-app-field p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              void monitoring?.updateDailyDisciplineGoals({
                                activeDaysMode: 'every_day',
                              })
                            }
                            className={`px-2.5 py-1 rounded font-semibold cursor-pointer transition-colors ${
                              dd.activeDaysMode === 'every_day'
                                ? 'bg-emerald-theme text-white'
                                : 'text-app-secondary hover:text-app-main'
                            }`}
                          >
                            Every day
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void monitoring?.updateDailyDisciplineGoals({
                                activeDaysMode: 'weekdays',
                              })
                            }
                            className={`px-2.5 py-1 rounded font-semibold cursor-pointer transition-colors ${
                              dd.activeDaysMode === 'weekdays'
                                ? 'bg-emerald-theme text-white'
                                : 'text-app-secondary hover:text-app-main'
                            }`}
                          >
                            Custom weekdays
                          </button>
                        </div>
                      </div>

                      {dd.activeDaysMode === 'weekdays' && (
                        <div className="flex flex-wrap gap-1.5">
                          {weekdays.map((wd) => {
                            const selected = dd.activeWeekdays.includes(wd.num);
                            return (
                              <button
                                key={wd.num}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => {
                                  const next = selected
                                    ? dd.activeWeekdays.filter((d) => d !== wd.num)
                                    : [...dd.activeWeekdays, wd.num].sort((a, b) => a - b);
                                  if (next.length > 0) {
                                    void monitoring?.updateDailyDisciplineGoals({
                                      activeWeekdays: next,
                                    });
                                  }
                                }}
                                className={`px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-emerald-theme text-white border-emerald-600'
                                    : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                                }`}
                              >
                                {wd.short}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-app bg-app-main cursor-pointer">
                      <div>
                        <div className="text-xs font-semibold text-app-main">
                          Optional in-app Daily Discipline reminder
                        </div>
                        <div className="text-[10px] text-app-secondary">
                          Gentle Notification Centre nudge once per active day when targets remain open (local only)
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={dd.enableInAppReminder}
                        onChange={(e) =>
                          void monitoring?.updateDailyDisciplineGoals({
                            enableInAppReminder: e.target.checked,
                          })
                        }
                        className="w-4 h-4 accent-emerald-600 cursor-pointer"
                      />
                    </label>
                  </section>
                );
              })()}
            </div>
          )}

          {activeTab === 'admin' && (
            <div className="space-y-5">
              {/* Admin Panel Sub-tabs */}
              <div className="flex border-b border-app pb-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAdminSubTab('editor_visibility')}
                  className={`px-3 py-1.5 rounded font-semibold transition-colors cursor-pointer ${
                    adminSubTab === 'editor_visibility'
                      ? 'bg-emerald-theme text-white shadow-2xs'
                      : 'text-app-secondary hover:text-app-main hover:bg-app-field'
                  }`}
                >
                  Editor Sections
                </button>
                <button
                  type="button"
                  onClick={() => setAdminSubTab('report_presentation')}
                  className={`px-3 py-1.5 rounded font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    adminSubTab === 'report_presentation'
                      ? 'bg-emerald-theme text-white shadow-2xs'
                      : 'text-app-secondary hover:text-app-main hover:bg-app-field'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Report Presentation
                </button>
              </div>

              {adminSubTab === 'editor_visibility' ? (
                <>
                  {/* Workspace visibility notice */}
                  <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Workspace Section Visibility
                    </div>
                    <p className="text-emerald-800 dark:text-emerald-300">
                      Toggle which timeframes and analysis blocks appear in your editor. Switching off hides sections but never erases existing content, images, scenarios, or trades.
                    </p>
                  </div>

                  {/* Workspace Timeframes & Alignment Matrix */}
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-app-secondary">
                          Timeframes &amp; Alignment Scope
                        </div>
                        <p className="text-[11px] text-app-secondary">
                          Core 8 timeframes remain default. Optional extended timeframes stay hidden and excluded from Overall Alignment unless you turn them on. <strong>1M</strong> is strictly 1 Minute.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[11px] font-bold text-app-main">Core Timeframes (8)</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {TIMEFRAME_ORDER.map((tf) => {
                          const shown = visibilityConfig.timeframes?.[tf] !== false;
                          const aligned =
                            (visibilityConfig.alignmentTimeframes ||
                              createDefaultAlignmentTimeframesMap())[tf] === true;
                          return (
                            <div
                              key={tf}
                              data-testid={`tf-matrix-row-${tf}`}
                              className="p-2.5 rounded-lg border border-app bg-app-main flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-app-main truncate">
                                  {getTimeframeDisplayLabel(tf)}
                                </div>
                                <div className="text-[10px] text-app-secondary truncate">
                                  {getTimeframeLongLabel(tf)}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={shown}
                                    onChange={() => toggleTimeframeVis(tf)}
                                    className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                                  />
                                  <span className="text-app-secondary">Show</span>
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={aligned}
                                    onChange={() => toggleAlignmentTimeframe(tf)}
                                    className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                                  />
                                  <span className="text-app-secondary">Align</span>
                                </label>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="text-[11px] font-bold text-app-main">
                        Optional Extended Timeframes (15)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {EXTENDED_TIMEFRAME_ORDER.map((tf) => {
                          const shown = visibilityConfig.timeframes?.[tf] === true;
                          const aligned =
                            (visibilityConfig.alignmentTimeframes ||
                              createDefaultAlignmentTimeframesMap())[tf] === true;
                          return (
                            <div
                              key={tf}
                              data-testid={`tf-matrix-row-${tf}`}
                              className="p-2.5 rounded-lg border border-app bg-app-secondary/40 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-app-main truncate">
                                  {getTimeframeDisplayLabel(tf)}
                                </div>
                                <div className="text-[10px] text-app-secondary truncate">
                                  {getTimeframeLongLabel(tf)}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={shown}
                                    onChange={() => toggleTimeframeVis(tf)}
                                    className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                                  />
                                  <span className="text-app-secondary">Show</span>
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={aligned}
                                    onChange={() => toggleAlignmentTimeframe(tf)}
                                    className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                                  />
                                  <span className="text-app-secondary">Align</span>
                                </label>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Timeframe Dropdown and Per-Timeframe Visibility in Editor */}
                  <section className="space-y-4">
                    <div>
                      <label htmlFor="editor-timeframe-select" className="block text-xs font-semibold uppercase tracking-wider text-app-secondary mb-1.5">
                        Configure Deep Fields for Timeframe
                      </label>
                      <div className="relative inline-block w-full sm:w-64">
                        <select
                          id="editor-timeframe-select"
                          value={selectedEditorTf}
                          onChange={(e) => setSelectedEditorTf(e.target.value as TimeframeId)}
                          className="w-full bg-app-field border border-app rounded-lg px-3 py-2 text-sm font-semibold text-app-main focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer appearance-none pr-8"
                        >
                          {timeframesList.map(({ id, label }) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-app-secondary absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    </div>

                    {/* Show this timeframe & Include in alignment switches */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="flex items-center justify-between p-3 rounded-lg border border-app bg-app-secondary/50 gap-2">
                        <div>
                          <div className="text-xs font-bold text-app-main">Show in Analysis</div>
                          <div className="text-[11px] text-app-secondary">
                            Visibility of {getTimeframeDisplayLabel(selectedEditorTf)} in editor
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleTimeframeVis(selectedEditorTf)}
                          className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer border shrink-0 ${
                            visibilityConfig.timeframes[selectedEditorTf] !== false
                              ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                              : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                          }`}
                          aria-pressed={visibilityConfig.timeframes[selectedEditorTf] !== false}
                          aria-label={`${visibilityConfig.timeframes[selectedEditorTf] !== false ? 'Hide' : 'Show'} ${selectedEditorTf} timeframe`}
                        >
                          {visibilityConfig.timeframes[selectedEditorTf] !== false ? 'Hide' : 'Show'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between p-3 rounded-lg border border-app bg-app-secondary/50 gap-2">
                        <div>
                          <div className="text-xs font-bold text-app-main">Include in alignment</div>
                          <div className="text-[11px] text-app-secondary">
                            Count {getTimeframeDisplayLabel(selectedEditorTf)} in Overall Alignment
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleAlignmentTimeframe(selectedEditorTf)}
                          className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer border shrink-0 ${
                            (visibilityConfig.alignmentTimeframes ||
                              createDefaultAlignmentTimeframesMap())[selectedEditorTf] === true
                              ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                              : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                          }`}
                          aria-pressed={
                            (visibilityConfig.alignmentTimeframes ||
                              createDefaultAlignmentTimeframesMap())[selectedEditorTf] === true
                          }
                          aria-label={`Toggle ${selectedEditorTf} in Overall Alignment`}
                        >
                          {(visibilityConfig.alignmentTimeframes ||
                            createDefaultAlignmentTimeframesMap())[selectedEditorTf] === true
                            ? 'Included'
                            : 'Excluded'}
                        </button>
                      </div>
                    </div>

                    {/* Deep Analysis */}
                    <div className="space-y-2 pt-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-app-secondary flex items-center justify-between">
                        <span>Deep Analysis</span>
                        <span className="text-[11px] font-semibold text-emerald-theme lowercase">
                          ({selectedEditorTf})
                        </span>
                      </div>

                      {/* Visibility Control for Auto/Manual Bias Selector */}
                      <div className="flex items-center justify-between gap-3 p-2.5 sm:px-3 rounded-lg border border-app bg-app-main">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-semibold text-app-main">
                            Show Auto / Manual Bias Controls
                          </div>
                          <div className="text-[11px] text-app-secondary">
                            Controls whether the Auto/Manual selector appears inside Deep Analysis. Active mode remains{' '}
                            <strong className="text-app-main capitalize">{featurePrefs.defaultTimeframeBiasMode}</strong>{' '}
                            and hiding the selector never alters values or calculations.{' '}
                            <button
                              type="button"
                              onClick={() => setActiveTab('display_workflow')}
                              className="text-emerald-theme font-semibold hover:underline cursor-pointer"
                            >
                              Manage Bias Calculation &rarr;
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid="toggle-show-auto-manual-bias-controls"
                          onClick={() =>
                            monitoring?.updateFeaturePreferences({
                              showAutoManualBiasControls: !featurePrefs.showAutoManualBiasControls,
                            })
                          }
                          aria-pressed={featurePrefs.showAutoManualBiasControls}
                          className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border shrink-0 ${
                            featurePrefs.showAutoManualBiasControls
                              ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                              : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                          }`}
                        >
                          {featurePrefs.showAutoManualBiasControls ? 'Hide' : 'Show'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-3 p-2.5 sm:px-3 rounded-lg border border-app bg-app-main">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-semibold text-app-main">
                            Structure Focus Card
                          </div>
                          <div className="text-[11px] text-app-secondary">
                            {featurePrefs.showStructureFocus !== false ? 'Shown' : 'Hidden'} ·{' '}
                            {featurePrefs.openStructureFocusByDefault ? 'Open by default' : 'Collapsed by default'}.{' '}
                            <button
                              type="button"
                              onClick={() => setActiveTab('display_workflow')}
                              className="text-emerald-theme font-semibold hover:underline cursor-pointer"
                            >
                              Configure Structure Focus &rarr;
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="divide-y divide-app border border-app rounded-lg bg-app-field/30 overflow-hidden">
                        {getDeepAnalysisFieldsForTf(selectedEditorTf).map(({ key, label }) => {
                          const currentPerTf = visibilityConfig.perTimeframeFields || createDefaultPerTimeframeFields();
                          const tfFields = currentPerTf[selectedEditorTf] || { ...DEFAULT_DEEP_FIELDS_VISIBILITY };
                          const isShown = (tfFields as any)[key] !== false;

                          return (
                            <div
                              key={key}
                              className="flex items-center justify-between p-2.5 sm:px-3 hover:bg-app-field/50 transition-colors"
                            >
                              <span className={`text-xs font-medium ${isShown ? 'text-app-main' : 'text-app-secondary'}`}>
                                {label}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleEditorTimeframeField(selectedEditorTf, key)}
                                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                  isShown
                                    ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                    : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                                }`}
                                aria-pressed={isShown}
                                aria-label={`${isShown ? 'Hide' : 'Show'} ${label}`}
                              >
                                {isShown ? 'Hide' : 'Show'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Group 3: OTHER ANALYSIS SECTIONS */}
                  <section className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                      Other Analysis Sections
                    </div>
                    <div className="space-y-1.5">
                      {otherSectionsList.map(({ key, label }) => {
                        const isEnabled = visibilityConfig.otherSections[key] !== false;
                        return (
                          <div
                            key={key}
                            className={`flex items-center justify-between p-2 rounded border text-xs font-medium transition-colors ${
                              isEnabled
                                ? 'bg-app-main text-app-main border-emerald-500/60 shadow-2xs'
                                : 'bg-app-field border-app text-app-secondary opacity-75'
                            }`}
                          >
                            <span className={isEnabled ? '' : 'line-through text-app-secondary'}>{label}</span>
                            <button
                              type="button"
                              onClick={() => toggleOtherSectionVis(key)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                isEnabled
                                  ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                  : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                              }`}
                              aria-pressed={isEnabled}
                              aria-label={`${isEnabled ? 'Hide' : 'Show'} ${label}`}
                            >
                              {isEnabled ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Group 4: MAJOR LIQUIDITY CHECKLIST OPTIONS */}
                  {(() => {
                    const liqCfg = normalizeMajorLiquidityConfig(featurePrefs.majorLiquidityConfig);
                    const saveLiqItems = (items: typeof liqCfg.items) => {
                      monitoring?.updateFeaturePreferences({
                        majorLiquidityConfig: normalizeMajorLiquidityConfig({
                          items,
                          updatedAt: Date.now(),
                        }),
                      });
                    };
                    const handleAddCustomLiq = () => {
                      const clean = newLiqOptionInput.trim().slice(0, 60);
                      if (!clean) {
                        setLiqOptionError('Enter a checklist label (e.g. Tokyo High, Asia Mid).');
                        return;
                      }
                      if (liqCfg.items.some((it) => it.label.toLowerCase() === clean.toLowerCase())) {
                        setLiqOptionError(`"${clean}" already exists.`);
                        return;
                      }
                      setLiqOptionError(null);
                      const newItem = {
                        id: `liq_opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        label: clean,
                        enabled: true,
                        isPreset: false,
                      };
                      saveLiqItems([...liqCfg.items, newItem]);
                      setNewLiqOptionInput('');
                    };
                    const handleCommitRename = (id: string) => {
                      const clean = editingLiqOptionLabel.trim().slice(0, 60);
                      if (!clean) {
                        setLiqOptionError('Label cannot be blank.');
                        return;
                      }
                      if (
                        liqCfg.items.some(
                          (it) => it.id !== id && it.label.toLowerCase() === clean.toLowerCase()
                        )
                      ) {
                        setLiqOptionError(`"${clean}" already exists.`);
                        return;
                      }
                      setLiqOptionError(null);
                      saveLiqItems(
                        liqCfg.items.map((it) => (it.id === id ? { ...it, label: clean } : it))
                      );
                      setEditingLiqOptionId(null);
                      setEditingLiqOptionLabel('');
                    };
                    return (
                      <section
                        data-testid="major-liquidity-options-settings"
                        className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-app-main">
                              Major Liquidity Checklist Options
                            </div>
                            <p className="text-[11px] text-app-secondary">
                              Show, hide, rename, or add custom liquidity checklist items. Saved reports retain historical checked items safely.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setLiqOptionError(null);
                              setEditingLiqOptionId(null);
                              monitoring?.updateFeaturePreferences({
                                majorLiquidityConfig: createDefaultMajorLiquidityConfig(),
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore Defaults</span>
                          </button>
                        </div>

                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            aria-label="New major liquidity option"
                            value={newLiqOptionInput}
                            onChange={(e) => {
                              setNewLiqOptionInput(e.target.value);
                              if (liqOptionError) setLiqOptionError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustomLiq();
                              }
                            }}
                            placeholder="Add custom option (e.g., Tokyo High, Asia Mid)"
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-app-main border border-app text-xs text-app-main"
                          />
                          <button
                            type="button"
                            onClick={handleAddCustomLiq}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-theme bg-emerald-theme-hover text-white text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Option</span>
                          </button>
                        </div>

                        {liqOptionError && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400">
                            {liqOptionError}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                          {liqCfg.items.map((item) => {
                            const isEditing = editingLiqOptionId === item.id;
                            return (
                              <div
                                key={item.id}
                                className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded border text-xs ${
                                  item.enabled
                                    ? 'bg-app-main border-app text-app-main'
                                    : 'bg-app-field/50 border-app text-app-secondary opacity-75'
                                }`}
                              >
                                {isEditing ? (
                                  <div className="flex items-center gap-1 flex-1 min-w-0">
                                    <input
                                      type="text"
                                      aria-label={`Rename ${item.label}`}
                                      value={editingLiqOptionLabel}
                                      onChange={(e) => setEditingLiqOptionLabel(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleCommitRename(item.id);
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          setEditingLiqOptionId(null);
                                        }
                                      }}
                                      className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-app-field border border-emerald-500 text-xs text-app-main"
                                      autoFocus
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleCommitRename(item.id)}
                                      aria-label="Save option label"
                                      className="p-1 text-emerald-theme hover:bg-app-field rounded cursor-pointer"
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingLiqOptionId(null)}
                                      aria-label="Cancel rename"
                                      className="p-1 text-app-secondary hover:text-app-main rounded cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={item.enabled}
                                        onChange={() =>
                                          saveLiqItems(
                                            liqCfg.items.map((it) =>
                                              it.id === item.id
                                                ? { ...it, enabled: !it.enabled }
                                                : it
                                            )
                                          )
                                        }
                                        className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer shrink-0"
                                      />
                                      <span
                                        className={`truncate ${
                                          item.enabled ? 'text-app-main font-medium' : 'line-through text-app-secondary'
                                        }`}
                                      >
                                        {item.label}
                                      </span>
                                    </label>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        aria-label={`Rename ${item.label}`}
                                        onClick={() => {
                                          setEditingLiqOptionId(item.id);
                                          setEditingLiqOptionLabel(item.label);
                                          setLiqOptionError(null);
                                        }}
                                        className="p-1 text-app-secondary hover:text-app-main rounded cursor-pointer"
                                        title="Rename"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      {!item.isPreset && (
                                        <button
                                          type="button"
                                          aria-label={`Remove ${item.label}`}
                                          onClick={() =>
                                            saveLiqItems(
                                              liqCfg.items.filter((it) => it.id !== item.id)
                                            )
                                          }
                                          className="p-1 text-app-secondary hover:text-rose-600 rounded cursor-pointer"
                                          title="Remove custom option"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })()}

                  {/* Apply / Restore Controls */}
                  <div className="pt-3 border-t border-app space-y-2">
                    {hasActiveAnalysis && (
                      <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Applying changes hides selected sections on your active analysis without altering their stored values.
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleRestoreDefaults}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore Default Visibility
                      </button>

                      {hasActiveAnalysis && (
                        <button
                          type="button"
                          onClick={handleApplyToCurrent}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded shadow-2xs transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {appliedNotice ? 'Applied to Current!' : 'Apply to Current Analysis'}
                        </button>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                /* Report Presentation Section Visibility (Phase 5) */
                <div className="space-y-5">
                  <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Report Section Visibility
                    </div>
                    <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                      Control which details appear when viewing saved reports in Standard Details and Organized View. Switching off sections affects current workspace display only and never deletes records, attachments, or data from exports.
                    </p>
                  </div>

                  {/* Group 1: General Report Details */}
                  <section className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                      General Report Details
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        { key: 'metadataAndTimestamps', label: 'Metadata and Timestamps' },
                        { key: 'overallAlignment', label: 'Overall Alignment Status' },
                        { key: 'majorLiquidityChecklist', label: 'Major Liquidity Checklist' },
                        { key: 'majorLiquidityWatchlist', label: 'Major Liquidity to Watch Today' },
                      ].map(({ key, label }) => {
                        const secVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
                        const isEnabled = (secVis.general as any)[key] !== false;
                        return (
                          <div
                            key={key}
                            className={`flex items-center justify-between p-2 rounded border text-xs font-medium transition-colors ${
                              isEnabled
                                ? 'bg-app-main text-app-main border-emerald-500/60 shadow-2xs'
                                : 'bg-app-field border-app text-app-secondary opacity-75'
                            }`}
                          >
                            <span className={isEnabled ? '' : 'line-through text-app-secondary'}>{label}</span>
                            <button
                              type="button"
                              onClick={() => toggleReportVisibility('general', key)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                isEnabled
                                  ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                  : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                              }`}
                              aria-pressed={isEnabled}
                              aria-label={`${isEnabled ? 'Hide' : 'Show'} ${label}`}
                            >
                              {isEnabled ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Timeframe Dropdown and Per-Timeframe Visibility in Report Presentation */}
                  <section className="space-y-4">
                    <div>
                      <label htmlFor="report-timeframe-select" className="block text-xs font-semibold uppercase tracking-wider text-app-secondary mb-1.5">
                        Timeframe
                      </label>
                      <div className="relative inline-block w-full sm:w-64">
                        <select
                          id="report-timeframe-select"
                          value={selectedReportTf}
                          onChange={(e) => setSelectedReportTf(e.target.value as TimeframeId)}
                          className="w-full bg-app-field border border-app rounded-lg px-3 py-2 text-sm font-semibold text-app-main focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer appearance-none pr-8"
                        >
                          {timeframesList.map(({ id, label }) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-app-secondary absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    </div>

                    {/* Show this timeframe switch */}
                    <div className="flex items-center justify-between p-3 rounded-lg border border-app bg-app-secondary/50">
                      <div>
                        <div className="text-xs font-bold text-app-main">Show this timeframe</div>
                        <div className="text-[11px] text-app-secondary">
                          Control overall visibility of {selectedReportTf} in saved reports
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleReportTimeframe(selectedReportTf)}
                        className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer border ${
                          (presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY).timeframes[selectedReportTf] !== false
                            ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                            : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                        }`}
                        aria-pressed={(presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY).timeframes[selectedReportTf] !== false}
                        aria-label={`${(presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY).timeframes[selectedReportTf] !== false ? 'Hide' : 'Show'} ${selectedReportTf} timeframe`}
                      >
                        {(presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY).timeframes[selectedReportTf] !== false ? 'Hide' : 'Show'}
                      </button>
                    </div>

                    {/* Deep Analysis */}
                    <div className="space-y-2 pt-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-app-secondary flex items-center justify-between">
                        <span>Deep Analysis</span>
                        <span className="text-[11px] font-semibold text-emerald-theme lowercase">
                          ({selectedReportTf})
                        </span>
                      </div>

                      <div className="divide-y divide-app border border-app rounded-lg bg-app-field/30 overflow-hidden">
                        {getDeepAnalysisFieldsForTf(selectedReportTf).map(({ key, label }) => {
                          const secVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
                          const currentPerTf = secVis.perTimeframeFields || createDefaultPerTimeframeFields();
                          const tfFields = currentPerTf[selectedReportTf] || { ...DEFAULT_DEEP_FIELDS_VISIBILITY };
                          const isShown = (tfFields as any)[key] !== false;

                          return (
                            <div
                              key={key}
                              className="flex items-center justify-between p-2.5 sm:px-3 hover:bg-app-field/50 transition-colors"
                            >
                              <span className={`text-xs font-medium ${isShown ? 'text-app-main' : 'text-app-secondary'}`}>
                                {label}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleReportTimeframeField(selectedReportTf, key)}
                                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                  isShown
                                    ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                    : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                                }`}
                                aria-pressed={isShown}
                                aria-label={`${isShown ? 'Hide' : 'Show'} ${label}`}
                              >
                                {isShown ? 'Hide' : 'Show'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Group 4: Notes and Levels */}
                  <section className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                      Notes and Levels
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        { key: 'openingCandleLevels', label: 'Opening Candle Levels' },
                        { key: 'generalSupplyDemand', label: 'General Supply & Demand Entries' },
                        { key: 'retailStrategy', label: 'Retail Strategy' },
                        { key: 'overallNotes', label: 'Overall Notes' },
                        { key: 'matchingValues', label: 'Matching Values' },
                      ].map(({ key, label }) => {
                        const secVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
                        const isEnabled = (secVis.notesAndLevels as any)[key] !== false;
                        return (
                          <div
                            key={key}
                            className={`flex items-center justify-between p-2 rounded border text-xs font-medium transition-colors ${
                              isEnabled
                                ? 'bg-app-main text-app-main border-emerald-500/60 shadow-2xs'
                                : 'bg-app-field border-app text-app-secondary opacity-75'
                            }`}
                          >
                            <span className={isEnabled ? '' : 'line-through text-app-secondary'}>{label}</span>
                            <button
                              type="button"
                              onClick={() => toggleReportVisibility('notesAndLevels', key)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                isEnabled
                                  ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                  : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                              }`}
                              aria-pressed={isEnabled}
                              aria-label={`${isEnabled ? 'Hide' : 'Show'} ${label}`}
                            >
                              {isEnabled ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Group 5: Scenarios and Trades */}
                  <section className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                      Scenarios and Trades
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        { key: 'plannedScenarios', label: 'Planned Scenarios' },
                        { key: 'scenarioImages', label: 'Scenario Images' },
                        { key: 'tradesTaken', label: 'Trades Taken' },
                        { key: 'tradeImages', label: 'Trade Images' },
                      ].map(({ key, label }) => {
                        const secVis = presentationConfig.sectionVisibility || DEFAULT_REPORT_VISIBILITY;
                        const isEnabled = (secVis.scenariosAndTrades as any)[key] !== false;
                        return (
                          <div
                            key={key}
                            className={`flex items-center justify-between p-2 rounded border text-xs font-medium transition-colors ${
                              isEnabled
                                ? 'bg-app-main text-app-main border-emerald-500/60 shadow-2xs'
                                : 'bg-app-field border-app text-app-secondary opacity-75'
                            }`}
                          >
                            <span className={isEnabled ? '' : 'line-through text-app-secondary'}>{label}</span>
                            <button
                              type="button"
                              onClick={() => toggleReportVisibility('scenariosAndTrades', key)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                                isEnabled
                                  ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                                  : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                              }`}
                              aria-pressed={isEnabled}
                              aria-label={`${isEnabled ? 'Hide' : 'Show'} ${label}`}
                            >
                              {isEnabled ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Show All and Restore Report Visibility Defaults */}
                  <div className="pt-3 border-t border-app flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-app-secondary">
                      Configure visibility of report sections. Hiding never deletes data or excludes export content.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleShowAllReportVisibility}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:bg-emerald-100 dark:hover:bg-emerald-950/40 rounded transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Show All
                      </button>
                      <button
                        type="button"
                        onClick={handleRestoreReportVisibilityDefaults}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore Defaults
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SECTION: INSTRUMENTS CONFIGURATION */}
          {activeTab === 'instruments' && (() => {
            const normalizedCfg = normalizeInstrumentsConfig(instrumentsConfig);
            const enabledCount = normalizedCfg.items.filter((i) => i.enabled).length;

            const handleAddInstrument = (e: React.FormEvent) => {
              e.preventDefault();
              setInstrumentError(null);
              const validation = validateInstrumentSymbol(newSymbolInput);
              if (!validation.valid) {
                setInstrumentError(validation.error || 'Invalid instrument symbol.');
                return;
              }
              if (normalizedCfg.items.some((i) => i.symbol === validation.symbol)) {
                setInstrumentError(`${validation.symbol} is already configured.`);
                return;
              }
              const nextCfg = normalizeInstrumentsConfig({
                items: [
                  ...normalizedCfg.items,
                  {
                    symbol: validation.symbol,
                    name: newNameInput.trim() || undefined,
                    category: newCategoryInput,
                    enabled: true,
                    isDefault: false,
                    supportsLiveFeed: false,
                    createdAt: Date.now(),
                  },
                ],
              });
              onChangeInstrumentsConfig?.(nextCfg);
              setNewSymbolInput('');
              setNewNameInput('');
            };

            const handleToggleInstrumentEnabled = (symbol: string) => {
              setInstrumentError(null);
              const target = normalizedCfg.items.find((i) => i.symbol === symbol);
              if (!target) return;
              if (target.enabled && enabledCount <= 1) {
                setInstrumentError('At least one instrument must remain enabled.');
                return;
              }
              const nextCfg = normalizeInstrumentsConfig({
                items: normalizedCfg.items.map((item) =>
                  item.symbol === symbol ? { ...item, enabled: !item.enabled } : item
                ),
              });
              onChangeInstrumentsConfig?.(nextCfg);
            };

            const handleRemoveCustomInstrument = (symbol: string) => {
              setInstrumentError(null);
              const target = normalizedCfg.items.find((i) => i.symbol === symbol);
              if (!target || target.isDefault) return;
              const remaining = normalizedCfg.items.filter((i) => i.symbol !== symbol);
              const nextCfg = normalizeInstrumentsConfig({ items: remaining });
              onChangeInstrumentsConfig?.(nextCfg);
            };

            const handleRestoreInstrumentDefaults = () => {
              setInstrumentError(null);
              const customOnly = normalizedCfg.items.filter((i) => !i.isDefault);
              const nextCfg = normalizeInstrumentsConfig({
                items: [
                  ...DEFAULT_INSTRUMENTS_CONFIG.items.map((d) => ({ ...d, enabled: true })),
                  ...customOnly,
                ],
              });
              onChangeInstrumentsConfig?.(nextCfg);
            };

            return (
              <div className="space-y-4">
                <div className="p-3 rounded-lg bg-emerald-pale/60 border border-emerald-500/30 text-[11px] text-app-main leading-relaxed space-y-1">
                  <div className="font-bold text-emerald-theme">
                    Custom Instruments &amp; Price Feed Disclosure
                  </div>
                  <p className="text-app-secondary">
                    Enabled instruments (including custom Forex, Indices, Stocks, Commodities, or Crypto symbols) appear across Analysis, Reports filters, Journal, Performance breakdown, and Live workspace tabs. Historical reports, journal entries, and Live notes remain preserved even if an instrument is disabled or removed.
                  </p>
                  <p className="text-app-secondary">
                    <strong className="text-app-main">Note on Live Feeds:</strong> Adding an instrument does not imply a live price feed exists. Only <code className="font-mono font-bold">BTCUSD</code> has Coinbase public spot polling; all other instruments default to manual price observation in Live.
                  </p>
                </div>

                {/* Add Instrument Form */}
                <form
                  onSubmit={handleAddInstrument}
                  className="p-3.5 rounded-lg border border-app bg-app-secondary/40 space-y-2.5"
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                    Add Custom Instrument
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-semibold text-app-secondary mb-1">
                        Symbol *
                      </label>
                      <input
                        type="text"
                        value={newSymbolInput}
                        onChange={(e) => setNewSymbolInput(e.target.value)}
                        placeholder="GBPUSD, US30, AAPL"
                        aria-label="New instrument symbol"
                        className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-xs font-mono uppercase text-app-main"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-semibold text-app-secondary mb-1">
                        Label (Optional)
                      </label>
                      <input
                        type="text"
                        value={newNameInput}
                        onChange={(e) => setNewNameInput(e.target.value)}
                        placeholder="British Pound / USD"
                        aria-label="New instrument name"
                        className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-xs text-app-main"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-semibold text-app-secondary mb-1">
                        Category
                      </label>
                      <select
                        value={newCategoryInput}
                        onChange={(e) => setNewCategoryInput(e.target.value as InstrumentCategory)}
                        aria-label="New instrument category"
                        className="w-full px-2.5 py-1.5 rounded bg-app-main border border-app text-xs text-app-main"
                      >
                        <option value="Forex">Forex</option>
                        <option value="Indices">Indices</option>
                        <option value="Stocks">Stocks</option>
                        <option value="Commodities">Commodities</option>
                        <option value="Crypto">Crypto</option>
                        <option value="Custom">Custom</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {instrumentError ? (
                      <span className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                        {instrumentError}
                      </span>
                    ) : (
                      <span className="text-[10px] text-app-secondary">
                        Normalized automatically to uppercase (slashes &amp; spaces stripped).
                      </span>
                    )}
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-emerald-theme hover:bg-emerald-theme-hover text-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Instrument</span>
                    </button>
                  </div>
                </form>

                {/* Active & Configured Instruments List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                      Configured Instruments ({enabledCount} enabled of {normalizedCfg.items.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleRestoreInstrumentDefaults}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Re-enable Defaults</span>
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {normalizedCfg.items.map((item) => (
                      <div
                        key={item.symbol}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs ${
                          item.enabled
                            ? 'bg-app-main border-emerald-500/40'
                            : 'bg-app-field/60 border-app opacity-75'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold font-mono text-app-main">{item.symbol}</span>
                            <span className="px-1.5 py-0.5 rounded bg-app-secondary border border-app text-[10px] font-medium text-app-secondary">
                              {item.category}
                            </span>
                            {item.isDefault && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-pale text-emerald-theme text-[10px] font-semibold">
                                Default
                              </span>
                            )}
                            <span className="text-[10px] text-app-secondary">
                              {item.supportsLiveFeed ? 'Public spot (BTC-USD) / Manual' : 'Manual observation'}
                            </span>
                          </div>
                          {item.name && (
                            <div className="text-[10px] text-app-secondary truncate mt-0.5">
                              {item.name}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleInstrumentEnabled(item.symbol)}
                            aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.symbol}`}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
                              item.enabled
                                ? 'bg-emerald-theme text-white border-emerald-600'
                                : 'bg-app-field text-app-secondary border-app hover:text-app-main'
                            }`}
                          >
                            {item.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                          {!item.isDefault && (
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomInstrument(item.symbol)}
                              aria-label={`Remove ${item.symbol}`}
                              title="Remove custom instrument (historical records remain preserved)"
                              className="p-1.5 rounded text-app-secondary hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-4 sm:px-5 py-2.5 border-t border-app bg-app-secondary shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-app-secondary hover:text-app-main hover:bg-app-field border border-app rounded-md transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      <BackupModal
        isOpen={isBackupModalOpen}
        onClose={() => setIsBackupModalOpen(false)}
        onDataChanged={() => {}}
      />

      <AccountResetModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        onResetCompleted={onAccountDataReset}
      />
    </div>
  );
};
