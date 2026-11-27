import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { AppNotification } from '../types/journal';
import { registerBackHandler } from '../utils/backNavigation';

interface NotificationCentreModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: AppNotification[];
  onMarkRead: (id: string, read?: boolean) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onClearAll: () => Promise<void>;
  onSnoozeReminder: (id: string, hours?: number) => Promise<void>;
  onDismissNotification: (id: string) => Promise<void>;
  onOpenDeepLink: (notification: AppNotification) => void;
}

function getDayBucketLabel(ts: number, now: Date): 'Today' | 'Yesterday' | 'Earlier' {
  const target = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  const time = target.getTime();
  if (time >= startOfToday) return 'Today';
  if (time >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
}

function formatCompactTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const NotificationCentreModal: React.FC<NotificationCentreModalProps> = ({
  isOpen,
  onClose,
  notifications,
  onMarkRead,
  onMarkAllRead,
  onClearAll,
  onSnoozeReminder,
  onDismissNotification,
  onOpenDeepLink,
}) => {
  const [filterTab, setFilterTab] = useState<'all' | 'unread'>('all');
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const unregBack = registerBackHandler(() => onClose());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 10);
    return () => {
      window.clearTimeout(focusTimer);
      unregBack();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  const activeList = useMemo(
    () =>
      notifications
        .filter((n) => !n.dismissed)
        .slice()
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    [notifications]
  );

  const visibleList = useMemo(
    () => (filterTab === 'unread' ? activeList.filter((n) => !n.read) : activeList),
    [activeList, filterTab]
  );

  const groupedSections = useMemo(() => {
    const now = new Date();
    const buckets: Record<'Today' | 'Yesterday' | 'Earlier', AppNotification[]> = {
      Today: [],
      Yesterday: [],
      Earlier: [],
    };
    for (const item of visibleList) {
      buckets[getDayBucketLabel(item.createdAt || Date.now(), now)].push(item);
    }
    return (['Today', 'Yesterday', 'Earlier'] as const)
      .map((label) => ({ label, items: buckets[label] }))
      .filter((sec) => sec.items.length > 0);
  }, [visibleList]);

  if (!isOpen) return null;

  const unreadTotal = activeList.filter((n) => !n.read).length;

  const getTypeIcon = (type: AppNotification['type']) => {
    if (type === 'price_zone') {
      return {
        Icon: TrendingUp,
        iconBoxClass:
          'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
      };
    }
    if (type === 'confirmed_alignment' || type === 'daily_discipline') {
      return {
        Icon: CheckCircle2,
        iconBoxClass:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
      };
    }
    return {
      Icon: Calendar,
      iconBoxClass:
        'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60',
    };
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notifications"
      data-testid="notification-centre-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-start sm:justify-end bg-black/50 backdrop-blur-xs p-0 sm:p-4 sm:pt-16"
      onClick={onClose}
    >
      <div
        className="w-full sm:w-[420px] max-w-full max-h-[85dvh] sm:max-h-[78dvh] bg-app-main border border-app rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-app bg-app-secondary/50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 text-emerald-theme shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-app-main truncate">
              Notifications
            </h2>
            {unreadTotal > 0 && (
              <span className="text-xs font-semibold text-emerald-theme tabular-nums">
                ({unreadTotal} unread)
              </span>
            )}
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close Notifications"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-app-secondary hover:text-app-main hover:bg-app-field transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Subheader controls: All / Unread + Mark all read */}
        <div className="px-4 py-2 border-b border-app flex flex-wrap items-center justify-between gap-2 bg-app-main shrink-0">
          <div className="inline-flex rounded-lg border border-app bg-app-field p-0.5">
            <button
              type="button"
              onClick={() => setFilterTab('all')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                filterTab === 'all'
                  ? 'bg-app-main text-app-main shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              All ({activeList.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterTab('unread')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                filterTab === 'unread'
                  ? 'bg-app-main text-app-main shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              Unread ({unreadTotal})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {unreadTotal > 0 && (
              <button
                type="button"
                onClick={() => void onMarkAllRead()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-theme hover:bg-emerald-pale rounded-md transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
            {activeList.length > 0 && (
              <button
                type="button"
                onClick={() => void onClearAll()}
                title="Clear all notifications"
                aria-label="Clear all notifications"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-app-secondary hover:text-rose-600 dark:hover:text-rose-400 hover:bg-app-field rounded-md transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Chronological Grouped List */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-4">
          {visibleList.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-app-secondary border border-app flex items-center justify-center mx-auto">
                <Bell className="w-4 h-4 text-app-secondary opacity-70" />
              </div>
              <p className="text-sm font-semibold text-app-main">
                {filterTab === 'unread' ? 'All caught up' : 'No notifications'}
              </p>
              <p className="text-xs text-app-secondary max-w-[260px] mx-auto leading-relaxed">
                {filterTab === 'unread'
                  ? 'You have no unread alerts or reminders right now.'
                  : 'Price zone alerts, confirmed timeframe alignments, and previous-day review reminders will appear here.'}
              </p>
            </div>
          ) : (
            groupedSections.map((group) => (
              <section key={group.label} className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-app-secondary px-1">
                  {group.label}
                </h3>
                <div className="space-y-2">
                  {group.items.map((n) => {
                    const { Icon, iconBoxClass } = getTypeIcon(n.type);
                    return (
                      <div
                        key={n.id}
                        data-testid={`notification-item-${n.type}`}
                        className={`p-3 rounded-lg border transition-colors ${
                          n.read
                            ? 'bg-app-main border-app/80'
                            : 'bg-app-secondary/70 border-emerald-500/40'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${iconBoxClass}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {!n.read && (
                                  <span
                                    aria-label="Unread"
                                    className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                  />
                                )}
                                <h4 className="text-xs sm:text-sm font-semibold text-app-main leading-snug truncate">
                                  {n.title}
                                </h4>
                              </div>
                              <span className="text-[11px] text-app-secondary whitespace-nowrap shrink-0 tabular-nums">
                                {formatCompactTimestamp(n.createdAt)}
                              </span>
                            </div>

                            <p className="text-xs text-app-secondary leading-relaxed">
                              {n.message}
                            </p>

                            {n.triggerReason && n.triggerReason !== n.message && (
                              <p className="text-[11px] text-app-secondary/85 leading-snug">
                                {n.triggerReason}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {n.type === 'review_reminder' ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void onMarkRead(n.id, true);
                                        onOpenDeepLink(n);
                                        onClose();
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded-md transition-colors cursor-pointer"
                                    >
                                      Review day
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void onSnoozeReminder(n.id, 4)}
                                      className="px-2.5 py-1 text-xs font-medium text-app-main bg-app-field border border-app hover:bg-app-secondary rounded-md transition-colors cursor-pointer"
                                    >
                                      Remind later
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void onDismissNotification(n.id)}
                                      className="px-2 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded-md transition-colors cursor-pointer"
                                    >
                                      Dismiss
                                    </button>
                                  </>
                                ) : (
                                  n.deepLink && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void onMarkRead(n.id, true);
                                        onOpenDeepLink(n);
                                        onClose();
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:opacity-90 rounded-md transition-colors cursor-pointer"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      Open{' '}
                                      {n.deepLink.view === 'live'
                                        ? 'Live'
                                        : n.deepLink.view === 'reports'
                                        ? 'Reports'
                                        : n.deepLink.view === 'performance'
                                        ? 'Performance'
                                        : 'Analysis'}
                                    </button>
                                  )
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => void onMarkRead(n.id, !n.read)}
                                className="text-[11px] font-medium text-app-secondary hover:text-app-main transition-colors cursor-pointer"
                              >
                                {n.read ? 'Mark unread' : 'Mark read'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
