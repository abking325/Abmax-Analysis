import React, { useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FilePlus2,
  ClipboardCheck,
  Sliders,
} from 'lucide-react';
import {
  AppFeaturePreferences,
  FinalReviewSnapshot,
  SavedReport,
} from '../types/journal';
import {
  computeDailyDisciplineRangeStats,
  formatDateInTimezone,
  getEligibleUnassessedAnalysesForDate,
  getPreviousCalendarDate,
} from '../utils/analysisUtils';

interface DailyDisciplineCardProps {
  reports: SavedReport[];
  finalReviews: FinalReviewSnapshot[];
  featurePreferences: AppFeaturePreferences;
  timezone: string;
  onNavigateToCreateAnalysis: () => void;
  onOpenEligibleReview: (dateKey: string) => void;
  onOpenSettings: () => void;
}

function addDaysToDateKey(dateKey: string, delta: number): string {
  const parts = dateKey.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta));
  return d.toISOString().slice(0, 10);
}

export const DailyDisciplineCard: React.FC<DailyDisciplineCardProps> = ({
  reports,
  finalReviews,
  featurePreferences,
  timezone,
  onNavigateToCreateAnalysis,
  onOpenEligibleReview,
  onOpenSettings,
}) => {
  const todayKey = useMemo(() => formatDateInTimezone(new Date(), timezone), [timezone]);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);

  // Keep selected date clamped cleanly to <= todayKey
  const activeDateKey = selectedDateKey > todayKey ? todayKey : selectedDateKey;
  const config = featurePreferences.dailyDiscipline;

  const rangeStats = useMemo(
    () =>
      computeDailyDisciplineRangeStats({
        anchorDateKey: activeDateKey,
        reports,
        finalReviews,
        featurePreferences,
        timezone,
        todayDateKey: todayKey,
      }),
    [activeDateKey, reports, finalReviews, featurePreferences, timezone, todayKey]
  );

  const dayStatus = rangeStats.selectedDay;
  const weekSummary = rangeStats.weekly;
  const monthSummary = rangeStats.monthly;

  const eligibleUnassessed = useMemo(
    () =>
      getEligibleUnassessedAnalysesForDate({
        dateKey: activeDateKey,
        reports,
        finalReviews,
        timezone,
      }),
    [activeDateKey, reports, finalReviews, timezone]
  );

  if (config?.showCard === false) {
    return null;
  }

  const analysisPct =
    dayStatus.analysisTarget > 0
      ? Math.min(100, Math.round((dayStatus.analysesCompleted / dayStatus.analysisTarget) * 100))
      : 100;
  const assessmentPct =
    dayStatus.closingAssessmentTarget > 0
      ? Math.min(
          100,
          Math.round((dayStatus.closingAssessmentsCompleted / dayStatus.closingAssessmentTarget) * 100)
        )
      : 100;

  const lateCountForDay = dayStatus.completedAssessments.filter((c) => c.isLateCompletion).length;

  const statusBadgeClass =
    dayStatus.status === 'Completed'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
      : dayStatus.status === 'In progress'
      ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60'
      : dayStatus.status === 'Rest day' || dayStatus.status === 'Disabled'
      ? 'bg-app-field text-app-secondary border-app'
      : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60';

  return (
    <section
      data-testid="daily-discipline-card"
      className="p-4 sm:p-5 rounded-xl border border-app bg-app-main shadow-2xs space-y-4"
    >
      {/* Card Header + Date Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Award className="w-4 h-4 text-emerald-theme shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-app-main">
              Daily Discipline
            </h2>
            <span
              data-testid="daily-discipline-status-badge"
              className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${statusBadgeClass}`}
            >
              {dayStatus.status}
            </span>
          </div>
          <p className="text-[11px] text-app-secondary">
            Process consistency tracker ({timezone}) · No-trade days can fully satisfy goals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-lg border border-app bg-app-field p-0.5">
            <button
              type="button"
              onClick={() => setSelectedDateKey(getPreviousCalendarDate(activeDateKey))}
              aria-label="Previous day"
              className="p-1.5 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-app-secondary hover:text-app-main hover:bg-app-main transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDateKey(todayKey)}
              className="px-2.5 py-1 text-xs font-semibold text-app-main tabular-nums hover:text-emerald-theme transition-colors cursor-pointer flex items-center gap-1.5"
              title="Jump to today"
            >
              <Calendar className="w-3.5 h-3.5 text-emerald-theme" />
              <span>{activeDateKey === todayKey ? `Today (${activeDateKey})` : activeDateKey}</span>
            </button>
            <button
              type="button"
              disabled={activeDateKey >= todayKey}
              onClick={() => {
                const next = addDaysToDateKey(activeDateKey, 1);
                setSelectedDateKey(next > todayKey ? todayKey : next);
              }}
              aria-label="Next day"
              className="p-1.5 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-app-secondary hover:text-app-main hover:bg-app-main disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-app-secondary hover:text-app-main bg-app-field border border-app rounded-lg transition-colors cursor-pointer"
            title="Configure Daily Discipline Goals"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Goals</span>
          </button>
        </div>
      </div>

      {dayStatus.status === 'Disabled' ? (
        <div className="p-3 rounded-lg bg-app-field border border-app text-xs text-app-secondary flex flex-wrap items-center justify-between gap-2">
          <span>
            Daily Discipline goals are currently paused. Past history remains intact.
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs font-semibold text-emerald-theme hover:underline cursor-pointer"
          >
            Enable in Settings
          </button>
        </div>
      ) : (
        <>
          {/* Progress Meters */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Goal 1: Saved Analyses */}
            <div className="p-3 rounded-lg border border-app bg-app-secondary/50 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-app-main">Analyses Completed</span>
                <span
                  data-testid="daily-discipline-analyses-count"
                  className="font-bold text-app-main tabular-nums"
                >
                  {dayStatus.analysesCompleted} / {dayStatus.analysisTarget}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-app-field overflow-hidden border border-app/60">
                <div
                  className={`h-full transition-all duration-300 ${
                    dayStatus.analysesCompleted >= dayStatus.analysisTarget
                      ? 'bg-emerald-500'
                      : 'bg-sky-500'
                  }`}
                  style={{ width: `${analysisPct}%` }}
                />
              </div>
              <p className="text-[11px] text-app-secondary">
                {dayStatus.analysesCompleted >= dayStatus.analysisTarget
                  ? 'Daily analysis target met.'
                  : `${Math.max(0, dayStatus.analysisTarget - dayStatus.analysesCompleted)} more saved analysis needed for ${activeDateKey}.`}
              </p>
            </div>

            {/* Goal 2: Final Closing Assessments */}
            <div className="p-3 rounded-lg border border-app bg-app-secondary/50 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-app-main">
                  Final Closing Assessments
                </span>
                <span
                  data-testid="daily-discipline-assessments-count"
                  className="font-bold text-app-main tabular-nums"
                >
                  {dayStatus.closingAssessmentsCompleted} / {dayStatus.closingAssessmentTarget}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-app-field overflow-hidden border border-app/60">
                <div
                  className={`h-full transition-all duration-300 ${
                    dayStatus.closingAssessmentsCompleted >= dayStatus.closingAssessmentTarget
                      ? 'bg-emerald-500'
                      : 'bg-sky-500'
                  }`}
                  style={{ width: `${assessmentPct}%` }}
                />
              </div>
              <p className="text-[11px] text-app-secondary">
                {dayStatus.closingAssessmentsCompleted >= dayStatus.closingAssessmentTarget
                  ? 'Daily closing assessment target met.'
                  : `${Math.max(0, dayStatus.closingAssessmentTarget - dayStatus.closingAssessmentsCompleted)} closing assessment needed for analyses dated ${activeDateKey}.`}
              </p>
            </div>
          </div>

          {/* Late Completion Attribution Notice */}
          {lateCountForDay > 0 && (
            <div className="p-2.5 rounded-lg border border-sky-200 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/30 text-[11px] text-sky-900 dark:text-sky-200 flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  {lateCountForDay} late closing{' '}
                  {lateCountForDay === 1 ? 'assessment' : 'assessments'} attributed to {activeDateKey}:
                </span>{' '}
                Completed on a later calendar date without creating a duplicate analysis for that later day.
              </div>
            </div>
          )}

          {/* Non-punitive Period Summary Strip + Direct Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1 border-t border-app/70">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-app-secondary tabular-nums">
              <span>
                This week:{' '}
                <strong className="text-app-main">
                  {weekSummary.completedDays}/{weekSummary.activeDaysElapsed}
                </strong>{' '}
                active days ({weekSummary.completionRatePct}%)
              </span>
              <span>
                This month:{' '}
                <strong className="text-app-main">
                  {monthSummary.completedDays}/{monthSummary.activeDaysElapsed}
                </strong>{' '}
                active days ({monthSummary.completionRatePct}%)
              </span>
              <span>
                Streak:{' '}
                <strong className="text-emerald-theme">
                  {rangeStats.currentStreakDays}d
                </strong>
              </span>
              {(weekSummary.lateCompletionsCount > 0 || monthSummary.lateCompletionsCount > 0) && (
                <span>
                  Late completions (month):{' '}
                  <strong className="text-app-main">{monthSummary.lateCompletionsCount}</strong>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {eligibleUnassessed.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenEligibleReview(activeDateKey)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-emerald-theme bg-emerald-pale hover:opacity-90 border border-emerald-500/30 rounded-lg transition-colors cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>
                    Complete Closing Assessment ({eligibleUnassessed.length})
                  </span>
                </button>
              )}
              {activeDateKey === todayKey && (
                <button
                  type="button"
                  onClick={onNavigateToCreateAnalysis}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded-lg transition-colors cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>New Analysis</span>
                </button>
              )}
            </div>
          </div>

          {dayStatus.status === 'Completed' && (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Daily process discipline completed for {activeDateKey}.</span>
            </div>
          )}
        </>
      )}
    </section>
  );
};
