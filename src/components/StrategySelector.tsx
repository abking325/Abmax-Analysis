import React, { useCallback, useEffect, useState } from 'react';
import { BookMarked, Check, Settings, Sparkles } from 'lucide-react';
import {
  getTimeframeDisplayLabel,
  RetailStrategyEntry,
  StrategySnapshot,
  TradingStrategy,
  createStrategySnapshot,
} from '../types/journal';
import { getStrategiesForScope, getStrategyById } from '../services/db';

export type StrategySourceType = 'saved_strategy' | 'retail_analysis' | 'custom';

export interface StrategySelectionChange {
  strategyId?: string;
  retailStrategyId?: string;
  strategySourceType?: StrategySourceType;
  strategy: string;
  strategySnapshot?: StrategySnapshot;
}

interface StrategySelectorProps {
  strategyId?: string;
  retailStrategyId?: string;
  strategySourceType?: StrategySourceType;
  strategy: string;
  strategySnapshot?: StrategySnapshot;
  retailStrategies?: RetailStrategyEntry[];
  userId?: string | null;
  onChange: (change: StrategySelectionChange) => void;
  /** Optional helper to populate target scenario fields ONLY on explicit user confirmation */
  hasExistingTargetContent?: boolean;
  onApplyStrategyRules?: (
    strategy: TradingStrategy | StrategySnapshot,
    mode: 'fill-empty' | 'replace'
  ) => void;
  onManageStrategies?: () => void;
  showManageShortcut?: boolean;
  label?: string;
  compact?: boolean;
}

const CUSTOM_SENTINEL = '__custom__';
const NONE_SENTINEL = '';
const RETAIL_PREFIX = 'retail::';

export function buildRetailStrategySnapshot(rs: RetailStrategyEntry): StrategySnapshot {
  const tfLabel = getTimeframeDisplayLabel(rs.timeframe);
  const titleText = (rs.title || '').trim() || rs.presetKey || 'Retail Setup';
  const name = `${tfLabel} — ${titleText}`;
  const description = [
    `Retail Setup (${tfLabel})`,
    rs.presetKey ? `Preset: ${rs.presetKey}` : '',
    rs.interpretation ? `Interpretation: ${rs.interpretation}` : '',
    rs.keyZoneOrBoundary ? `Zone: ${rs.keyZoneOrBoundary}` : '',
    rs.configuration ? `Config: ${rs.configuration}` : '',
    rs.recordedValue ? `Value: ${rs.recordedValue}` : '',
    rs.notes ? `Notes: ${rs.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const entryRules = [
    rs.necklineOrTrigger ? `Trigger: ${rs.necklineOrTrigger}` : '',
    rs.signalOrCondition ? `Signal: ${rs.signalOrCondition}` : '',
    rs.breakoutStatus ? `Breakout: ${rs.breakoutStatus}` : '',
    rs.volumeOrConfirmation ? `Confirmation: ${rs.volumeOrConfirmation}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const invalidationConditions = rs.targetOrInvalidationNotes
    ? `Target / Invalidation: ${rs.targetOrInvalidationNotes}`
    : '';
  return {
    id: rs.id,
    name,
    description,
    entryRules,
    invalidationConditions,
    notes: rs.notes || '',
    capturedAt: rs.updatedAt || Date.now(),
  };
}

export const StrategySelector: React.FC<StrategySelectorProps> = ({
  strategyId,
  retailStrategyId,
  strategySourceType,
  strategy,
  strategySnapshot,
  retailStrategies = [],
  userId,
  onChange,
  hasExistingTargetContent = false,
  onApplyStrategyRules,
  onManageStrategies,
  showManageShortcut = true,
  label = 'Strategy Used',
  compact = false,
}) => {
  const [strategies, setStrategies] = useState<TradingStrategy[]>([]);
  const [referencedStrategy, setReferencedStrategy] = useState<TradingStrategy | null>(null);
  const isRetailSelected = Boolean(
    (strategySourceType === 'retail_analysis' || (!strategyId && retailStrategyId)) &&
      retailStrategyId
  );
  const [isCustomMode, setIsCustomMode] = useState<boolean>(() =>
    Boolean(
      !strategyId &&
        !isRetailSelected &&
        (strategySourceType === 'custom' || (strategy && strategy.trim().length > 0))
    )
  );
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);

  const loadStrategies = useCallback(() => {
    getStrategiesForScope(userId)
      .then((list) => setStrategies(list))
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    loadStrategies();
    const onUpdated = () => loadStrategies();
    if (typeof window !== 'undefined') {
      window.addEventListener('abmax:strategies-updated', onUpdated);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('abmax:strategies-updated', onUpdated);
      }
    };
  }, [loadStrategies]);

  useEffect(() => {
    if (isRetailSelected) {
      setReferencedStrategy(null);
      setIsCustomMode(false);
      return;
    }
    if (!strategyId) {
      setReferencedStrategy(null);
      if (strategySourceType === 'custom' || (strategy && strategy.trim().length > 0)) {
        setIsCustomMode(true);
      }
      return;
    }
    setIsCustomMode(false);
    const localFound = strategies.find((s) => s.id === strategyId);
    if (localFound) {
      setReferencedStrategy(localFound);
      return;
    }
    let mounted = true;
    getStrategyById(strategyId)
      .then((found) => {
        if (mounted && found) setReferencedStrategy(found);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [strategyId, isRetailSelected, strategySourceType, strategies, strategy]);

  const activeStrategies = strategies.filter((s) => !s.isArchived);
  const showArchivedLinked =
    Boolean(strategyId) && !activeStrategies.some((s) => s.id === strategyId);

  const selectedRetailEntry = isRetailSelected
    ? retailStrategies.find((rs) => rs.id === retailStrategyId) || null
    : null;
  const showMissingLinkedRetail =
    Boolean(isRetailSelected && retailStrategyId) && !selectedRetailEntry;

  const selectedStrategyObj: TradingStrategy | StrategySnapshot | null = isRetailSelected
    ? (selectedRetailEntry ? buildRetailStrategySnapshot(selectedRetailEntry) : strategySnapshot || null)
    : (strategyId && (strategies.find((s) => s.id === strategyId) || referencedStrategy || strategySnapshot)) ||
      null;

  const selectValue = isCustomMode
    ? CUSTOM_SENTINEL
    : isRetailSelected && retailStrategyId
      ? `${RETAIL_PREFIX}${retailStrategyId}`
      : strategyId || NONE_SENTINEL;

  const handleSelectChange = (val: string) => {
    setConfirmApplyOpen(false);
    if (val === NONE_SENTINEL) {
      setIsCustomMode(false);
      onChange({
        strategyId: undefined,
        retailStrategyId: undefined,
        strategySourceType: undefined,
        strategy: '',
        strategySnapshot: undefined,
      });
      return;
    }

    if (val === CUSTOM_SENTINEL) {
      setIsCustomMode(true);
      onChange({
        strategyId: undefined,
        retailStrategyId: undefined,
        strategySourceType: 'custom',
        strategy: strategy || '',
        strategySnapshot: undefined,
      });
      return;
    }

    if (val.startsWith(RETAIL_PREFIX)) {
      const targetRetailId = val.slice(RETAIL_PREFIX.length);
      const pickedRetail = retailStrategies.find((rs) => rs.id === targetRetailId);
      setIsCustomMode(false);
      if (pickedRetail) {
        const snap = buildRetailStrategySnapshot(pickedRetail);
        onChange({
          strategyId: undefined,
          retailStrategyId: pickedRetail.id,
          strategySourceType: 'retail_analysis',
          strategy: snap.name,
          strategySnapshot: snap,
        });
      } else if (strategySnapshot && retailStrategyId === targetRetailId) {
        onChange({
          strategyId: undefined,
          retailStrategyId: targetRetailId,
          strategySourceType: 'retail_analysis',
          strategy: strategySnapshot.name || strategy,
          strategySnapshot,
        });
      }
      return;
    }

    const picked =
      strategies.find((s) => s.id === val) ||
      (referencedStrategy?.id === val ? referencedStrategy : null);

    if (picked) {
      setIsCustomMode(false);
      onChange({
        strategyId: picked.id,
        retailStrategyId: undefined,
        strategySourceType: 'saved_strategy',
        strategy: picked.name,
        strategySnapshot: createStrategySnapshot(picked),
      });
    } else if (strategySnapshot && val === strategyId) {
      setIsCustomMode(false);
      onChange({
        strategyId,
        retailStrategyId: undefined,
        strategySourceType: 'saved_strategy',
        strategy: strategySnapshot.name || strategy,
        strategySnapshot,
      });
    }
  };

  const canApplyRules = Boolean(
    onApplyStrategyRules &&
      selectedStrategyObj &&
      (selectedStrategyObj.description ||
        selectedStrategyObj.entryRules ||
        selectedStrategyObj.invalidationConditions)
  );

  const handleApplyClick = () => {
    if (!selectedStrategyObj || !onApplyStrategyRules) return;
    if (hasExistingTargetContent) {
      setConfirmApplyOpen(true);
    } else {
      onApplyStrategyRules(selectedStrategyObj, 'fill-empty');
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label
          className={`block font-medium text-app-secondary ${
            compact ? 'text-[11px]' : 'text-xs'
          }`}
        >
          {label}
        </label>
        <div className="flex items-center gap-2.5 flex-wrap">
          {canApplyRules && (
            <button
              type="button"
              onClick={handleApplyClick}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-theme hover:underline cursor-pointer"
            >
              <BookMarked className="w-3 h-3" />
              <span>Apply strategy rules</span>
            </button>
          )}
          {showManageShortcut && (
            <button
              type="button"
              data-testid="manage-strategies-shortcut"
              onClick={() => {
                if (onManageStrategies) {
                  onManageStrategies();
                } else if (typeof window !== 'undefined') {
                  window.dispatchEvent(
                    new CustomEvent('abmax:open-settings', {
                      detail: { tab: 'strategies', elevated: true },
                    })
                  );
                }
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-app-secondary hover:text-emerald-theme hover:underline cursor-pointer"
            >
              <Settings className="w-3 h-3" />
              <span>Manage Strategies</span>
            </button>
          )}
        </div>
      </div>

      <select
        value={selectValue}
        onChange={(e) => handleSelectChange(e.target.value)}
        className={`w-full bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
        }`}
        aria-label={label}
      >
        <option value={NONE_SENTINEL}>No strategy selected</option>
        {(activeStrategies.length > 0 || showArchivedLinked) && (
          <optgroup label="Saved Strategies">
            {activeStrategies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {showArchivedLinked && strategyId && (
              <option value={strategyId}>
                {referencedStrategy?.name || strategySnapshot?.name || strategy || 'Linked Strategy'} (Archived)
              </option>
            )}
          </optgroup>
        )}
        {(retailStrategies.length > 0 || showMissingLinkedRetail) && (
          <optgroup label="Retail Setups from this Analysis">
            {retailStrategies.map((rs) => {
              const tfLabel = getTimeframeDisplayLabel(rs.timeframe);
              const titleText = (rs.title || '').trim() || rs.presetKey || 'Retail Setup';
              return (
                <option key={rs.id} value={`${RETAIL_PREFIX}${rs.id}`}>
                  {tfLabel} — {titleText}
                </option>
              );
            })}
            {showMissingLinkedRetail && retailStrategyId && (
              <option value={`${RETAIL_PREFIX}${retailStrategyId}`}>
                {strategySnapshot?.name || strategy || 'Linked Retail Setup'} (Snapshot)
              </option>
            )}
          </optgroup>
        )}
        <option value={CUSTOM_SENTINEL}>Custom / type manually</option>
      </select>

      {isCustomMode && (
        <input
          type="text"
          value={strategy}
          onChange={(e) =>
            onChange({
              strategyId: undefined,
              retailStrategyId: undefined,
              strategySourceType: 'custom',
              strategy: e.target.value,
              strategySnapshot: undefined,
            })
          }
          placeholder="Type custom strategy name..."
          className={`w-full bg-app-field border border-app rounded text-app-main focus:outline-hidden focus:border-emerald-600 ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
          }`}
        />
      )}

      {confirmApplyOpen && selectedStrategyObj && onApplyStrategyRules && (
        <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[11px] space-y-1.5">
          <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1">
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>Existing scenario fields contain text. How would you like to apply strategy rules?</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onApplyStrategyRules(selectedStrategyObj, 'fill-empty');
                setConfirmApplyOpen(false);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-theme text-white font-semibold cursor-pointer"
            >
              <Check className="w-3 h-3" />
              Fill empty fields only
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyStrategyRules(selectedStrategyObj, 'replace');
                setConfirmApplyOpen(false);
              }}
              className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold cursor-pointer"
            >
              Replace existing fields
            </button>
            <button
              type="button"
              onClick={() => setConfirmApplyOpen(false)}
              className="px-2 py-0.5 text-app-secondary hover:text-app-main cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
