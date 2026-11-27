import React, { useEffect, useState } from 'react';
import { Bell, Save, X } from 'lucide-react';
import {
  AlertRuleCondition,
  LiveLevelZone,
  LiveWatchScenario,
  PriceAlertRule,
  TradingPair,
} from '../types/journal';
import { parseLocaleDecimal } from '../utils/analysisUtils';
import { registerBackHandler } from '../utils/backNavigation';

interface PriceAlertModalProps {
  isOpen: boolean;
  onClose: () => void;
  pair: TradingPair;
  ownerScope: string;
  scenarios: LiveWatchScenario[];
  keyLevels: LiveLevelZone[];
  initialRule?: PriceAlertRule | null;
  onSaveRule: (rule: PriceAlertRule) => Promise<void>;
}

export const PriceAlertModal: React.FC<PriceAlertModalProps> = ({
  isOpen,
  onClose,
  pair,
  ownerScope,
  scenarios,
  keyLevels,
  initialRule,
  onSaveRule,
}) => {
  const [label, setLabel] = useState('');
  const [source, setSource] = useState<'public_rest' | 'manual'>('manual');
  const [condition, setCondition] = useState<AlertRuleCondition>('crosses_above');
  const [targetPrice, setTargetPrice] = useState('');
  const [zoneLow, setZoneLow] = useState('');
  const [zoneHigh, setZoneHigh] = useState('');
  const [planDirection, setPlanDirection] = useState<'' | 'Buy' | 'Sell'>('');
  const [linkedScenarioId, setLinkedScenarioId] = useState('');
  const [linkedLevelId, setLinkedLevelId] = useState('');
  const [onceOnly, setOnceOnly] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (initialRule) {
      setLabel(initialRule.label);
      setSource(initialRule.source);
      setCondition(initialRule.condition);
      setTargetPrice(initialRule.targetPrice ?? '');
      setZoneLow(initialRule.zoneLow ?? '');
      setZoneHigh(initialRule.zoneHigh ?? '');
      setPlanDirection(initialRule.planDirection || '');
      setLinkedScenarioId(initialRule.linkedScenarioId || '');
      setLinkedLevelId(initialRule.linkedLevelId || '');
      setOnceOnly(initialRule.onceOnly);
    } else {
      setLabel('');
      setSource(pair === 'BTCUSD' ? 'public_rest' : 'manual');
      setCondition('crosses_above');
      setTargetPrice('');
      setZoneLow('');
      setZoneHigh('');
      setPlanDirection('');
      setLinkedScenarioId('');
      setLinkedLevelId('');
      setOnceOnly(true);
    }
    setError(null);
  }, [isOpen, initialRule, pair]);

  useEffect(() => {
    if (!isOpen) return;
    const unreg = registerBackHandler(() => onClose());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unreg();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Alert label is required.');
      return;
    }

    let normalizedTarget: string | undefined;
    let normalizedLow: string | undefined;
    let normalizedHigh: string | undefined;

    if (condition === 'enters_zone') {
      const low = parseLocaleDecimal(zoneLow.trim());
      const high = parseLocaleDecimal(zoneHigh.trim());
      if (low === null || low <= 0 || high === null || high <= 0) {
        setError('Enter valid positive Zone Low and Zone High prices.');
        return;
      }
      normalizedLow = String(Math.min(low, high));
      normalizedHigh = String(Math.max(low, high));
    } else {
      const target = parseLocaleDecimal(targetPrice.trim());
      if (target === null || target <= 0) {
        setError('Enter a valid positive target price.');
        return;
      }
      normalizedTarget = String(target);
    }

    const now = Date.now();
    const rule: PriceAlertRule = {
      id: initialRule?.id || `par_${now}_${Math.random().toString(36).slice(2, 8)}`,
      ownerScope,
      pair,
      label: trimmedLabel,
      source,
      condition,
      targetPrice: normalizedTarget,
      zoneLow: normalizedLow,
      zoneHigh: normalizedHigh,
      planDirection: planDirection || '',
      linkedScenarioId: linkedScenarioId || undefined,
      linkedLevelId: linkedLevelId || undefined,
      onceOnly,
      enabled: initialRule ? initialRule.enabled : true,
      status: initialRule ? initialRule.status : 'armed',
      baselinePrice: initialRule?.baselinePrice,
      baselineTimestamp: initialRule?.baselineTimestamp,
      lastEvaluatedPrice: initialRule?.lastEvaluatedPrice,
      lastEvaluatedAt: initialRule?.lastEvaluatedAt,
      lastTriggeredAt: initialRule?.lastTriggeredAt,
      lastTriggeredReason: initialRule?.lastTriggeredReason,
      createdAt: initialRule?.createdAt || now,
      updatedAt: now,
    };

    setSaving(true);
    try {
      await onSaveRule(rule);
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not save alert rule.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={initialRule ? 'Edit Price Alert' : 'Add Price Alert'}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-app-main border border-app rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-app bg-app-secondary">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-theme" />
            <h2 className="text-sm font-bold text-app-main">
              {initialRule ? `Edit Price Alert (${pair})` : `Add Price Alert (${pair})`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close alert editor"
            className="p-1 text-app-secondary hover:text-app-main rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto space-y-3.5 text-xs flex-1">
          {error && (
            <div className="p-2.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-rose-700 dark:text-rose-300 font-medium">
              {error}
            </div>
          )}

          <div>
            <label className="block font-semibold text-app-main mb-1">
              Alert Label <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`e.g. ${pair} NY Supply Zone Entry`}
              className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-app-secondary mb-1">Monitoring Source</label>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value as 'public_rest' | 'manual')}
                className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
              >
                <option value="manual">Manual Observation (On Submit)</option>
                <option value="public_rest" disabled={pair !== 'BTCUSD'}>
                  Public Spot Feed {pair === 'BTCUSD' ? '(BTC-USD Coinbase)' : '(BTCUSD only)'}
                </option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-app-secondary mb-1">Condition</label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as AlertRuleCondition)}
                className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
              >
                <option value="crosses_above">Crosses Above Price</option>
                <option value="crosses_below">Crosses Below Price</option>
                <option value="enters_zone">Enters Price Zone [Low – High]</option>
              </select>
            </div>
          </div>

          {condition === 'enters_zone' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-app-secondary mb-1">
                  Zone Low <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={zoneLow}
                  onChange={(e) => setZoneLow(e.target.value)}
                  placeholder="e.g. 2680.00"
                  className="w-full px-3 py-2 rounded bg-app-field border border-app font-mono tabular-nums text-app-main"
                />
              </div>
              <div>
                <label className="block font-medium text-app-secondary mb-1">
                  Zone High <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={zoneHigh}
                  onChange={(e) => setZoneHigh(e.target.value)}
                  placeholder="e.g. 2685.50"
                  className="w-full px-3 py-2 rounded bg-app-field border border-app font-mono tabular-nums text-app-main"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block font-medium text-app-secondary mb-1">
                Target Price <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder={pair === 'BTCUSD' ? 'e.g. 95000' : 'e.g. 2685.50'}
                className="w-full px-3 py-2 rounded bg-app-field border border-app font-mono tabular-nums text-app-main"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-app-secondary mb-1">
                Plan Direction (Optional)
              </label>
              <select
                value={planDirection}
                onChange={(e) => setPlanDirection(e.target.value as '' | 'Buy' | 'Sell')}
                className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
              >
                <option value="">Any / Neutral</option>
                <option value="Buy">Buy Setup</option>
                <option value="Sell">Sell Setup</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-app-secondary mb-1">
                Link Scenario (Optional)
              </label>
              <select
                value={linkedScenarioId}
                onChange={(e) => setLinkedScenarioId(e.target.value)}
                className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
              >
                <option value="">None</option>
                {scenarios.map((sc) => (
                  <option key={sc.id} value={sc.sourceScenarioId || sc.id}>
                    {sc.name} ({sc.direction || 'Neutral'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {keyLevels.length > 0 && (
            <div>
              <label className="block font-medium text-app-secondary mb-1">
                Link Key Level (Optional)
              </label>
              <select
                value={linkedLevelId}
                onChange={(e) => setLinkedLevelId(e.target.value)}
                className="w-full px-3 py-2 rounded bg-app-field border border-app text-app-main cursor-pointer"
              >
                <option value="">None</option>
                {keyLevels.map((lvl) => (
                  <option key={lvl.id} value={lvl.id}>
                    {lvl.label} ({lvl.price})
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={onceOnly}
              onChange={(e) => setOnceOnly(e.target.checked)}
              className="rounded text-emerald-theme"
            />
            <span className="text-app-main font-medium">
              Trigger once only (marks Triggered until you tap Rearm)
            </span>
          </label>

          <div className="p-2.5 rounded-lg bg-app-secondary/50 border border-app text-[11px] text-app-secondary">
            {source === 'public_rest'
              ? 'Evaluates while ABMAX Analysis is open in the foreground using Coinbase BTC-USD spot polls. If price crosses while offline or paused and is still satisfied when monitoring resumes, ABMAX notes "Condition met when monitoring resumed".'
              : 'Manual rules evaluate strictly when you submit a new observation in Update Price. Existing stored prices on startup will not trigger alerts.'}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-app">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-app-secondary hover:text-app-main rounded cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-theme hover:bg-emerald-theme-hover text-white font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : initialRule ? 'Save Alert' : 'Create Alert'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
