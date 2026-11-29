import React, { useState } from 'react';
import {
  Plus,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Edit2,
  Trash2,
  Check,
  X,
  Clock,
  ArrowRight,
} from 'lucide-react';
import {
  FractalDirection,
  StructureConfirmation,
  StructureDirection,
  StructureEvent,
  normalizeStructureDirectionAndConfirmation,
} from '../types/journal';

interface StructureTrackerProps {
  label: 'SWING' | 'INTERNAL';
  direction: StructureDirection;
  confirmation?: StructureConfirmation;
  high: string;
  low: string;
  brokenLevel: string;
  history?: StructureEvent[];
  onChange: (updated: {
    direction: StructureDirection;
    confirmation?: StructureConfirmation;
    high: string;
    low: string;
    brokenLevel: string;
    history?: StructureEvent[];
  }) => void;
  showTrackingControls?: boolean;
  showHistory?: boolean;
  fractalDirection?: FractalDirection;
  fractalLevel?: string;
  onConfirmCHoCH?: (event: StructureEvent, newFractalDir: FractalDirection, newFractalLevel: string) => void;
  onEditCHoCH?: (eventId: string, updatedFields: { brokenLevel: string; high: string; low: string }) => void;
  onDeleteCHoCH?: (eventId: string) => void;
  showExplanations?: boolean;
}

export const StructureTracker: React.FC<StructureTrackerProps> = ({
  label,
  direction,
  confirmation = '',
  high,
  low,
  brokenLevel,
  history = [],
  onChange,
  showTrackingControls = true,
  showHistory = true,
  fractalDirection = '',
  fractalLevel = '',
  onConfirmCHoCH,
  onEditCHoCH,
  showExplanations = false,
  onDeleteCHoCH,
}) => {
  const normalizedState = normalizeStructureDirectionAndConfirmation(direction, confirmation);
  const cleanDirection = normalizedState.direction;
  const cleanConfirmation = normalizedState.confirmation;
  // Panel toggles for inline BOS, MSS, and CHoCH actions
  const [activeAction, setActiveAction] = useState<'bos' | 'mss' | 'choch' | null>(null);

  // BOS action state
  const [bosDirection, setBosDirection] = useState<'Bullish' | 'Bearish'>('Bullish');
  const [bosBrokenLevel, setBosBrokenLevel] = useState('');
  const [bosHigh, setBosHigh] = useState('');
  const [bosLow, setBosLow] = useState('');
  const [bosValidationError, setBosValidationError] = useState<string | null>(null);

  // MSS action state
  const [mssProposedDir, setMssProposedDir] = useState<'Bullish' | 'Bearish'>('Bullish');
  const [mssBrokenLevel, setMssBrokenLevel] = useState('');
  const [mssHigh, setMssHigh] = useState('');
  const [mssLow, setMssLow] = useState('');
  const [mssValidationError, setMssValidationError] = useState<string | null>(null);

  // CHoCH action state (Internal structure only)
  const [chochDirection, setChochDirection] = useState<'Bullish' | 'Bearish'>('Bullish');
  const [chochBrokenLevel, setChochBrokenLevel] = useState('');
  const [chochNewActiveLevel, setChochNewActiveLevel] = useState('');
  const [chochValidationError, setChochValidationError] = useState<string | null>(null);

  // History section expansion
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // History inline edit state
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editBrokenLevel, setEditBrokenLevel] = useState('');
  const [editHigh, setEditHigh] = useState('');
  const [editLow, setEditLow] = useState('');
  const [editValidationError, setEditValidationError] = useState<string | null>(null);

  // History delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Format compact timestamp for history entries
  const formatCompactTime = (ts: number): string => {
    if (!ts) return '';
    const d = new Date(ts);
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const monthStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${monthStr} ${timeStr}`;
  };

  // Helper: validate high > low if numeric
  const validatePriceLevels = (h: string, l: string): string | null => {
    const numH = parseFloat(h.trim());
    const numL = parseFloat(l.trim());
    if (!isNaN(numH) && !isNaN(numL)) {
      if (numH <= numL) {
        return 'High price must be strictly greater than Low price.';
      }
    }
    return null;
  };

  // Open BOS panel with smart prefilling based on active direction
  const handleOpenBOS = () => {
    if (activeAction === 'bos') {
      setActiveAction(null);
      return;
    }
    setBosValidationError(null);
    const activeDir: 'Bullish' | 'Bearish' = cleanDirection === 'Bearish' ? 'Bearish' : 'Bullish';
    setBosDirection(activeDir);

    if (activeDir === 'Bullish') {
      // In bullish BOS, price breaks the prior swing high to create a higher high
      // Broken level = current high; carry forward current low; open blank new high
      setBosBrokenLevel(high || '');
      setBosLow(low || '');
      setBosHigh('');
    } else {
      // In bearish BOS, price breaks the prior swing low to create a lower low
      // Broken level = current low; carry forward current high; open blank new low
      setBosBrokenLevel(low || '');
      setBosHigh(high || '');
      setBosLow('');
    }
    setActiveAction('bos');
  };

  // Confirm BOS
  const handleConfirmBOS = () => {
    const error = validatePriceLevels(bosHigh, bosLow);
    if (error) {
      setBosValidationError(error);
      return;
    }
    setBosValidationError(null);

    const now = Date.now();
    const newEvent: StructureEvent = {
      id: `bos_${now}_${Math.random().toString(36).substring(2, 7)}`,
      type: 'BOS',
      direction: bosDirection,
      brokenLevel: bosBrokenLevel.trim(),
      high: bosHigh.trim(),
      low: bosLow.trim(),
      timestamp: now,
      previousSnapshot: {
        direction: cleanDirection,
        confirmation: cleanConfirmation,
        high,
        low,
        brokenLevel,
      },
    };

    const updatedHistory = [newEvent, ...(history || [])];

    onChange({
      direction: cleanDirection || bosDirection,
      confirmation: cleanConfirmation || 'Confirmed',
      high: bosHigh.trim() || high,
      low: bosLow.trim() || low,
      brokenLevel: bosBrokenLevel.trim(),
      history: updatedHistory,
    });

    setActiveAction(null);
  };

  // Open MSS panel with proposed direction reversal
  const handleOpenMSS = () => {
    if (activeAction === 'mss') {
      setActiveAction(null);
      return;
    }
    setMssValidationError(null);

    // Propose direction reversal: Bullish -> Bearish, Bearish -> Bullish
    if (cleanDirection === 'Bullish') {
      setMssProposedDir('Bearish');
      // Market shifts to bearish: breaks the swing low
      setMssBrokenLevel(low || '');
      setMssHigh(high || '');
      setMssLow('');
    } else if (cleanDirection === 'Bearish') {
      setMssProposedDir('Bullish');
      // Market shifts to bullish: breaks the swing high
      setMssBrokenLevel(high || '');
      setMssLow(low || '');
      setMssHigh('');
    } else {
      // Neutral or Waiting: default to Bullish proposal
      setMssProposedDir('Bullish');
      setMssBrokenLevel(high || low || '');
      setMssHigh(high || '');
      setMssLow(low || '');
    }

    setActiveAction('mss');
  };

  // Confirm MSS (requires explicit confirmation before changing active direction)
  const handleConfirmMSS = () => {
    const error = validatePriceLevels(mssHigh, mssLow);
    if (error) {
      setMssValidationError(error);
      return;
    }
    setMssValidationError(null);

    const now = Date.now();
    const newEvent: StructureEvent = {
      id: `mss_${now}_${Math.random().toString(36).substring(2, 7)}`,
      type: 'MSS',
      direction: mssProposedDir,
      brokenLevel: mssBrokenLevel.trim(),
      high: mssHigh.trim(),
      low: mssLow.trim(),
      timestamp: now,
      previousSnapshot: {
        direction: cleanDirection,
        confirmation: cleanConfirmation,
        high,
        low,
        brokenLevel,
      },
    };

    const updatedHistory = [newEvent, ...(history || [])];

    onChange({
      direction: mssProposedDir, // Structure direction reversed upon confirmed MSS
      confirmation: cleanConfirmation || 'Confirmed',
      high: mssHigh.trim() || high,
      low: mssLow.trim() || low,
      brokenLevel: mssBrokenLevel.trim(),
      history: updatedHistory,
    });

    setActiveAction(null);
  };

  // Open CHoCH panel (Internal only) with proposed Fractal direction reversal
  const handleOpenCHoCH = () => {
    if (activeAction === 'choch') {
      setActiveAction(null);
      return;
    }
    setChochValidationError(null);

    // Propose opposite direction to active Fractal direction
    if (fractalDirection === 'Bullish') {
      setChochDirection('Bearish');
      setChochBrokenLevel(fractalLevel || '');
    } else if (fractalDirection === 'Bearish') {
      setChochDirection('Bullish');
      setChochBrokenLevel(fractalLevel || '');
    } else {
      // Waiting or unset: propose Bullish by default
      setChochDirection('Bullish');
      setChochBrokenLevel(fractalLevel || '');
    }
    setChochNewActiveLevel('');
    setActiveAction('choch');
  };

  // Confirm CHoCH (manual action: updates active Fractal direction and level, creates canonical CHoCH event)
  const handleConfirmCHoCH = () => {
    if (!chochBrokenLevel.trim()) {
      setChochValidationError('Please enter the broken Fractal level.');
      return;
    }
    setChochValidationError(null);

    const now = Date.now();
    const eventId = `choch_${now}_${Math.random().toString(36).substring(2, 7)}`;
    const newEvent: StructureEvent = {
      id: eventId,
      type: 'CHoCH',
      direction: chochDirection,
      brokenLevel: chochBrokenLevel.trim(),
      high: high || '',
      low: low || '',
      newActiveLevel: chochNewActiveLevel.trim() || chochBrokenLevel.trim(),
      affectedStructure: 'Fractal',
      timestamp: now,
      previousSnapshot: {
        direction: fractalDirection,
        fractalLevel: fractalLevel,
        brokenLevel: brokenLevel,
      },
    };

    // 1. Add to Internal structure history while preserving active Internal direction and levels
    const updatedInternalHistory = [newEvent, ...(history || [])];
    onChange({
      direction: cleanDirection,
      confirmation: cleanConfirmation,
      high,
      low,
      brokenLevel,
      history: updatedInternalHistory,
    });

    // 2. Call onConfirmCHoCH callback to record canonical event in Fractal history and update Fractal direction/level
    if (onConfirmCHoCH) {
      onConfirmCHoCH(
        newEvent,
        chochDirection,
        chochNewActiveLevel.trim() || chochBrokenLevel.trim()
      );
    }

    setActiveAction(null);
  };

  // Start inline editing of history event
  const handleStartEditEvent = (evt: StructureEvent) => {
    setEditingEventId(evt.id);
    setEditBrokenLevel(evt.brokenLevel);
    setEditHigh(evt.high);
    setEditLow(evt.low);
    setEditValidationError(null);
    setConfirmDeleteId(null);
  };

  // Save inline edit of history event
  const handleSaveEditEvent = (evtId: string) => {
    const error = validatePriceLevels(editHigh, editLow);
    if (error) {
      setEditValidationError(error);
      return;
    }
    setEditValidationError(null);

    const updatedHistory = (history || []).map((e) =>
      e.id === evtId
        ? {
            ...e,
            brokenLevel: editBrokenLevel.trim(),
            high: editHigh.trim(),
            low: editLow.trim(),
          }
        : e
    );

    // If the edited event is the latest one (index 0), synchronize active structure fields
    const isLatest = history[0]?.id === evtId;
    onChange({
      direction: cleanDirection,
      confirmation: cleanConfirmation,
      high: isLatest ? editHigh.trim() : high,
      low: isLatest ? editLow.trim() : low,
      brokenLevel: isLatest ? editBrokenLevel.trim() : brokenLevel,
      history: updatedHistory,
    });

    // If the edited event is a CHoCH event, synchronize Fractal history
    const editedEvt = history.find((e) => e.id === evtId);
    if (editedEvt?.type === 'CHoCH' && onEditCHoCH) {
      onEditCHoCH(evtId, {
        brokenLevel: editBrokenLevel.trim(),
        high: editHigh.trim(),
        low: editLow.trim(),
      });
    }

    setEditingEventId(null);
  };

  // Delete history event
  const handleConfirmDeleteEvent = (evtId: string) => {
    const isLatest = history[0]?.id === evtId;
    const deletedEvt = history.find((e) => e.id === evtId);
    const remaining = (history || []).filter((e) => e.id !== evtId);

    if (isLatest) {
      const previous = remaining[0];
      // Check if user made manual modifications that diverge from the deleted event
      const userEditedHigh = deletedEvt ? (high !== deletedEvt.high && high !== '') : false;
      const userEditedLow = deletedEvt ? (low !== deletedEvt.low && low !== '') : false;
      const userEditedDir = deletedEvt ? (cleanDirection !== deletedEvt.direction && cleanDirection !== '') : false;

      if (previous) {
        onChange({
          direction: userEditedDir ? cleanDirection : previous.direction,
          confirmation: cleanConfirmation,
          high: userEditedHigh ? high : previous.high,
          low: userEditedLow ? low : previous.low,
          brokenLevel: previous.brokenLevel,
          history: remaining,
        });
      } else if (deletedEvt?.previousSnapshot) {
        // Restoring baseline original structure before this only event was created
        onChange({
          direction: userEditedDir ? cleanDirection : (deletedEvt.previousSnapshot.direction as StructureDirection) || '',
          confirmation: deletedEvt.previousSnapshot.confirmation ?? cleanConfirmation,
          high: userEditedHigh ? high : (deletedEvt.previousSnapshot.high || ''),
          low: userEditedLow ? low : (deletedEvt.previousSnapshot.low || ''),
          brokenLevel: deletedEvt.previousSnapshot.brokenLevel || '',
          history: remaining,
        });
      } else {
        onChange({
          direction: cleanDirection,
          confirmation: cleanConfirmation,
          high,
          low,
          brokenLevel: '',
          history: remaining,
        });
      }
    } else {
      // Deleting older history event leaves current active structure and manual changes untouched
      onChange({
        direction: cleanDirection,
        confirmation: cleanConfirmation,
        high,
        low,
        brokenLevel,
        history: remaining,
      });
    }

    if (deletedEvt?.type === 'CHoCH' && onDeleteCHoCH) {
      onDeleteCHoCH(evtId);
    }

    setConfirmDeleteId(null);
  };

  const normalizedDirection = cleanDirection;

  return (
    <div className="p-3 rounded border border-app bg-app-secondary space-y-2.5">
      {/* Title & Active Direction + Confirmation Display */}
      <div className="pb-1 border-b border-app space-y-0.5">
        <div className="text-xs font-bold uppercase tracking-wider text-app-main flex items-center justify-between gap-2 flex-wrap">
          <span className="flex items-center gap-1.5">
            <span>{label}</span>
          </span>
          {(normalizedDirection || cleanConfirmation) && (
            <div className="flex items-center gap-1 flex-wrap">
              {normalizedDirection && (
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                    normalizedDirection === 'Bullish'
                      ? 'bg-emerald-pale text-bullish border border-emerald-500/30'
                      : normalizedDirection === 'Bearish'
                      ? 'bg-bearish-pale text-bearish border border-rose-500/30'
                      : 'bg-slate-200 dark:bg-slate-700 text-app-main border border-slate-400/40'
                  }`}
                >
                  {normalizedDirection}
                </span>
              )}
              {cleanConfirmation && (
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border normal-case ${
                    cleanConfirmation === 'Confirmed'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-100 dark:bg-amber-950/40 text-amber-theme border-amber-400/40'
                  }`}
                >
                  {cleanConfirmation}
                </span>
              )}
            </div>
          )}
        </div>
        {showExplanations && (
          <div className="text-[10px] text-app-secondary font-normal">
            {label === 'SWING'
              ? 'BOS = Swing continuation · MSS = candle-close reversal (user-recorded)'
              : 'iBOS = Internal continuation · MSS = candle-close shift · CHoCH (user-recorded)'}
          </div>
        )}
      </div>

      {/* Direction Choices, Confirmation Choices & Action Buttons */}
      <div className="space-y-2">
        <div>
          <label className="block text-[11px] font-medium text-app-secondary mb-1">
            Direction
          </label>
          <div className="grid grid-cols-3 gap-1">
            {(['Bullish', 'Bearish', 'Neutral'] as const).map((dir) => {
              const isSelected = normalizedDirection === dir;
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() =>
                    onChange({
                      direction: isSelected ? '' : dir,
                      confirmation: cleanConfirmation,
                      high,
                      low,
                      brokenLevel,
                      history,
                    })
                  }
                  className={`py-1.5 px-1 sm:px-1.5 min-h-[36px] text-[11px] sm:text-xs rounded border transition-colors text-center truncate cursor-pointer ${
                    isSelected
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

        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <span className="text-[11px] font-medium text-app-secondary shrink-0">
              Status:
            </span>
            <div className="grid grid-cols-2 gap-1 flex-1">
              {(['Waiting', 'Confirmed'] as const).map((conf) => {
                const isSelected = cleanConfirmation === conf;
                return (
                  <button
                    key={conf}
                    type="button"
                    onClick={() =>
                      onChange({
                        direction: cleanDirection,
                        confirmation: isSelected ? '' : conf,
                        high,
                        low,
                        brokenLevel,
                        history,
                      })
                    }
                    className={`py-1 px-1.5 sm:px-2 min-h-[34px] text-[11px] rounded border transition-colors text-center truncate cursor-pointer ${
                      isSelected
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

          {/* Action Buttons: + BOS, + MSS (Controlled by showTrackingControls toggle) */}
          {showTrackingControls && (
            <div className="flex items-center gap-1 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleOpenBOS}
                className={`px-1.5 sm:px-2 py-1 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded border transition-colors cursor-pointer flex items-center gap-0.5 sm:gap-1 ${
                  activeAction === 'bos'
                    ? 'bg-emerald-theme text-white border-emerald-600 shadow-2xs'
                    : 'bg-app-field border-app text-app-main hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-500'
                }`}
                title={label === 'SWING' ? 'Record Break of Structure (BOS)' : 'Record Internal Break of Structure (iBOS)'}
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>{label === 'SWING' ? 'BOS' : 'iBOS'}</span>
              </button>

              <button
                type="button"
                onClick={handleOpenMSS}
                className={`px-1.5 sm:px-2 py-1 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded border transition-colors cursor-pointer flex items-center gap-0.5 sm:gap-1 ${
                  activeAction === 'mss'
                    ? 'bg-purple-600 text-white border-purple-700 shadow-2xs'
                    : 'bg-app-field border-app text-app-main hover:bg-purple-50 dark:hover:bg-purple-950/30 hover:border-purple-500'
                }`}
                title="Record Market Structure Shift (MSS)"
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>MSS</span>
              </button>

              {label === 'INTERNAL' && (
                <button
                  type="button"
                  onClick={handleOpenCHoCH}
                  className={`px-1.5 sm:px-2 py-1 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded border transition-colors cursor-pointer flex items-center gap-0.5 sm:gap-1 ${
                    activeAction === 'choch'
                      ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                      : 'bg-app-field border-app text-app-main hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-500'
                  }`}
                  title="CHoCH — Change of Character (Fractal Shift)"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  <span>CHoCH</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Inline BOS Configuration Panel */}
      {activeAction === 'bos' && (
        <div className="p-3 rounded-md bg-emerald-50/40 dark:bg-emerald-950/30 border border-emerald-500/50 space-y-2.5 animate-in fade-in duration-100">
          <div className="flex items-center justify-between pb-1.5 border-b border-emerald-500/30">
            <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
              <span>
                {label === 'SWING'
                  ? '+ Record Break of Structure (BOS)'
                  : '+ Record Internal Break (iBOS)'}
              </span>
              <span className="text-[10px] font-normal text-app-secondary">
                ({bosDirection} continuation)
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="text-app-secondary hover:text-app-main p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {bosValidationError && (
            <div className="p-1.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{bosValidationError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                Broken Level (Price)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={bosBrokenLevel}
                onChange={(e) => setBosBrokenLevel(e.target.value)}
                placeholder="Broken price level"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                New High {bosDirection === 'Bullish' && '(Blank / Enter)'}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={bosHigh}
                onChange={(e) => setBosHigh(e.target.value)}
                placeholder="High price"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                autoFocus={bosDirection === 'Bullish'}
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                New Low {bosDirection === 'Bearish' && '(Blank / Enter)'}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={bosLow}
                onChange={(e) => setBosLow(e.target.value)}
                placeholder="Low price"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600"
                autoFocus={bosDirection === 'Bearish'}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmBOS}
              className="px-3 py-1 text-xs font-semibold text-white bg-emerald-theme hover:bg-emerald-700 rounded transition-colors cursor-pointer shadow-2xs"
            >
              Confirm {label === 'SWING' ? 'BOS' : 'iBOS'}
            </button>
          </div>
        </div>
      )}

      {/* Inline MSS Configuration Panel */}
      {activeAction === 'mss' && (
        <div className="p-3 rounded-md bg-purple-50/40 dark:bg-purple-950/30 border border-purple-500/50 space-y-2.5 animate-in fade-in duration-100">
          <div className="flex items-center justify-between pb-1.5 border-b border-purple-500/30">
            <span className="text-xs font-bold text-purple-900 dark:text-purple-300 flex items-center gap-1.5 flex-wrap">
              <span>+ Record Market Structure Shift (MSS)</span>
              <span className="text-[10px] font-normal text-app-secondary">
                (Candle-close reversal)
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="text-app-secondary hover:text-app-main p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {mssValidationError && (
            <div className="p-1.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{mssValidationError}</span>
            </div>
          )}

          {/* Direction Shift Reversal Proposal */}
          <div>
            <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-1">
              Proposed Direction Shift (Requires Confirmation)
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs text-app-secondary">Current:</span>
              <span className="font-bold text-xs text-app-main">{cleanDirection || 'None'}</span>
              <ArrowRight className="w-3.5 h-3.5 text-purple-500" />
              <div className="inline-flex rounded border border-purple-500/40 overflow-hidden">
                {(['Bullish', 'Bearish'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setMssProposedDir(dir)}
                    className={`px-2.5 py-0.5 text-xs font-semibold transition-colors cursor-pointer ${
                      mssProposedDir === dir
                        ? dir === 'Bullish'
                          ? 'bg-emerald-theme text-white'
                          : 'bg-rose-600 text-white'
                        : 'bg-app-main text-app-secondary hover:bg-app-field'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                Shift Broken Level
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={mssBrokenLevel}
                onChange={(e) => setMssBrokenLevel(e.target.value)}
                placeholder="Shift break level"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-purple-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                High Price
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={mssHigh}
                onChange={(e) => setMssHigh(e.target.value)}
                placeholder="High price"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-purple-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                Low Price
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={mssLow}
                onChange={(e) => setMssLow(e.target.value)}
                placeholder="Low price"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-purple-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmMSS}
              className="px-3 py-1 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded transition-colors cursor-pointer shadow-2xs"
            >
              Confirm MSS Shift to {mssProposedDir}
            </button>
          </div>
        </div>
      )}

      {/* Inline CHoCH Configuration Panel (Internal structure only) */}
      {label === 'INTERNAL' && activeAction === 'choch' && (
        <div className="p-3 rounded-md bg-amber-50/40 dark:bg-amber-950/30 border border-amber-500/50 space-y-2.5 animate-in fade-in duration-100">
          <div className="flex items-center justify-between pb-1.5 border-b border-amber-500/30">
            <span className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
              <span>+ Record CHoCH (Change of Character)</span>
              <span className="text-[10px] font-normal text-app-secondary">
                (Fractal Shift)
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="text-app-secondary hover:text-app-main p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {chochValidationError && (
            <div className="p-1.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{chochValidationError}</span>
            </div>
          )}

          {/* Current vs Proposed Fractal Direction */}
          <div>
            <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-1">
              Active Fractal Direction &amp; Shift Proposal
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-app-secondary">Fractal:</span>
              <span className="font-bold text-xs text-app-main">
                {fractalDirection || 'Waiting/Unset'} {fractalLevel ? `(${fractalLevel})` : ''}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-amber-500" />
              <div className="inline-flex rounded border border-amber-500/40 overflow-hidden">
                {(['Bullish', 'Bearish'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setChochDirection(dir)}
                    className={`px-2.5 py-0.5 text-xs font-semibold transition-colors cursor-pointer ${
                      chochDirection === dir
                        ? dir === 'Bullish'
                          ? 'bg-emerald-theme text-white'
                          : 'bg-rose-600 text-white'
                        : 'bg-app-main text-app-secondary hover:bg-app-field'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                Broken Fractal Level <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={chochBrokenLevel}
                onChange={(e) => setChochBrokenLevel(e.target.value)}
                placeholder="e.g. 2670.00"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-app-secondary mb-0.5">
                New Active Fractal Level
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={chochNewActiveLevel}
                onChange={(e) => setChochNewActiveLevel(e.target.value)}
                placeholder="New Fractal level (or default to broken)"
                className="w-full px-2 py-1 text-xs bg-app-main border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="px-2.5 py-1 text-xs text-app-secondary hover:text-app-main rounded transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmCHoCH}
              className="px-3 py-1 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded transition-colors cursor-pointer shadow-2xs"
            >
              Confirm CHoCH Shift to {chochDirection}
            </button>
          </div>
        </div>
      )}

      {/* Compact Same-Row Reference-Level Inputs: High, Low, BOS/iBOS At */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <label
            className="w-[76px] shrink-0 text-[11px] font-medium text-app-secondary whitespace-nowrap truncate"
            title={`${label === 'SWING' ? 'Swing' : 'Internal'} High`}
          >
            {label === 'SWING' ? 'Swing High' : 'Internal High'}
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={high}
            onChange={(e) =>
              onChange({
                direction: cleanDirection,
                confirmation: cleanConfirmation,
                high: e.target.value,
                low,
                brokenLevel,
                history,
              })
            }
            placeholder="e.g. 2685.50"
            className="flex-1 min-w-0 px-2 py-1 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
          />
        </div>
        <div className="flex items-center gap-2">
          <label
            className="w-[76px] shrink-0 text-[11px] font-medium text-app-secondary whitespace-nowrap truncate"
            title={`${label === 'SWING' ? 'Swing' : 'Internal'} Low`}
          >
            {label === 'SWING' ? 'Swing Low' : 'Internal Low'}
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={low}
            onChange={(e) =>
              onChange({
                direction: cleanDirection,
                confirmation: cleanConfirmation,
                high,
                low: e.target.value,
                brokenLevel,
                history,
              })
            }
            placeholder="e.g. 2652.00"
            className="flex-1 min-w-0 px-2 py-1 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
          />
        </div>
        <div className="flex items-center gap-2">
          <label
            className="w-[76px] shrink-0 text-[11px] font-medium text-app-secondary whitespace-nowrap truncate"
            title={label === 'SWING' ? 'BOS At' : 'iBOS At'}
          >
            {label === 'SWING' ? 'BOS At' : 'iBOS At'}
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={brokenLevel}
            onChange={(e) =>
              onChange({
                direction: cleanDirection,
                confirmation: cleanConfirmation,
                high,
                low,
                brokenLevel: e.target.value,
                history,
              })
            }
            placeholder="Break level"
            className="flex-1 min-w-0 px-2 py-1 text-xs bg-app-field border border-app rounded text-app-main font-mono tabular-nums focus:outline-hidden focus:border-emerald-600 focus:bg-app-main"
          />
        </div>
      </div>

      {/* History Section: Collapsed by default (Controlled by showHistory toggle) */}
      {showHistory && (
        <div className="pt-1.5 border-t border-app">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setIsHistoryOpen(!isHistoryOpen)}
              className="inline-flex items-center gap-1.5 text-xs text-app-secondary hover:text-app-main font-medium py-1 cursor-pointer transition-colors"
            >
              <Clock className="w-3.5 h-3.5 text-app-secondary" />
              <span>History ({history?.length || 0})</span>
              {isHistoryOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            {history && history.length > 0 && (
              <span className="text-[10px] text-app-secondary">
                Latest: {history[0].type === 'BOS' && label === 'INTERNAL' ? 'iBOS' : history[0].type} {history[0].direction}
              </span>
            )}
          </div>

          {/* Expanded History List */}
          {isHistoryOpen && (
            <div className="mt-2 space-y-1.5 animate-in fade-in duration-100">
              {(!history || history.length === 0) ? (
                <div className="p-2 text-center text-xs text-app-secondary bg-app-field border border-dashed border-app rounded">
                  No structure events recorded yet. Use <strong className="text-emerald-theme">{label === 'SWING' ? '+ BOS' : '+ iBOS'}</strong> or <strong className="text-purple-600 dark:text-purple-400">+ MSS</strong> above.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {history.map((evt, idx) => {
                    const isLatest = idx === 0;
                    const isEditing = editingEventId === evt.id;
                    const isConfirmingDelete = confirmDeleteId === evt.id;

                    return (
                      <div
                        key={evt.id}
                        className={`p-2 rounded border text-xs transition-colors ${
                          isLatest
                            ? 'bg-app-main border-emerald-500/40 shadow-2xs'
                            : 'bg-app-field border-app'
                        }`}
                      >
                        {!isEditing ? (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                            {/* Left: Type badge, direction, broken, high, low, timestamp */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* Event Badge */}
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  evt.type === 'BOS'
                                    ? evt.direction === 'Bullish'
                                      ? 'bg-emerald-pale text-bullish border border-emerald-500/40'
                                      : 'bg-bearish-pale text-bearish border border-rose-500/40'
                                    : evt.type === 'MSS'
                                    ? 'bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-500/40'
                                    : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-500/40'
                                }`}
                              >
                                {evt.type === 'BOS' && label === 'INTERNAL' ? 'iBOS' : evt.type}
                              </span>

                              <span
                                className={`text-[11px] font-semibold ${
                                  evt.direction === 'Bullish'
                                    ? 'text-bullish'
                                    : 'text-bearish'
                                }`}
                              >
                                {evt.direction}
                              </span>

                              {evt.brokenLevel && (
                                <span className="font-mono text-[11px] text-app-main bg-app-field px-1.5 py-0.5 rounded border border-app">
                                  Broken: {evt.brokenLevel}
                                </span>
                              )}

                              {(evt.high || evt.low) && (
                                <span className="font-mono text-[11px] text-app-secondary">
                                  H:{evt.high || '—'} L:{evt.low || '—'}
                                </span>
                              )}

                              <span className="text-[10px] text-app-secondary">
                                {formatCompactTime(evt.timestamp)}
                              </span>

                              {isLatest && (
                                <span className="text-[10px] font-semibold text-emerald-theme bg-emerald-pale px-1.5 py-0.2 rounded border border-emerald-500/30">
                                  Active State
                                </span>
                              )}
                            </div>

                            {/* Actions: Edit, Delete */}
                            <div className="flex items-center gap-1 self-end sm:self-center">
                              {!isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditEvent(evt)}
                                    className="p-1 text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
                                    title="Edit event"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(evt.id)}
                                    className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
                                    title="Delete event"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              ) : (
                                <div className="p-1.5 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-[11px] space-y-1">
                                  {isLatest && (
                                    <p className="text-rose-700 dark:text-rose-300 font-medium">
                                      Deleting the latest event restores previous structure. Continue?
                                    </p>
                                  )}
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmDeleteEvent(evt.id)}
                                      className="px-2 py-0.5 bg-rose-600 text-white rounded font-bold cursor-pointer"
                                    >
                                      Yes, Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="px-1.5 py-0.5 text-app-secondary hover:text-app-main cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          /* Inline Edit Row */
                          <div className="space-y-2 p-1">
                            {editValidationError && (
                              <div className="p-1.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{editValidationError}</span>
                              </div>
                            )}
                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[10px] text-app-secondary">Broken</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={editBrokenLevel}
                                  onChange={(e) => setEditBrokenLevel(e.target.value)}
                                  className="w-full px-1.5 py-0.5 text-xs bg-app-field border border-app rounded font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-app-secondary">High</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={editHigh}
                                  onChange={(e) => setEditHigh(e.target.value)}
                                  className="w-full px-1.5 py-0.5 text-xs bg-app-field border border-app rounded font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-app-secondary">Low</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={editLow}
                                  onChange={(e) => setEditLow(e.target.value)}
                                  className="w-full px-1.5 py-0.5 text-xs bg-app-field border border-app rounded font-mono"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSaveEditEvent(evt.id)}
                                className="px-2 py-0.5 bg-emerald-theme text-white text-[11px] font-semibold rounded cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditValidationError(null);
                                  setEditingEventId(null);
                                }}
                                className="px-2 py-0.5 text-app-secondary text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
