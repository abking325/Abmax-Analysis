import React, { useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Clock,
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
    return () => {
      unregBack();
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const visibleList = notifications.filter((n) => {
    if (n.dismissed) return false;
    if (filterTab === 'unread') return !n.read;
    return true;
  });

  const unreadTotal = notifications.filter((n) => !n.read && !n.dismissed).length;

  const formatTs = (ts: number) => {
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
  };

  const getTypeBadge = (type: AppNotification['type']) => {
    if (type === 'price_zone') {
      return {
        label: 'Price Alert',
        className:
          'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
        Icon: TrendingUp,
      };
    }
    if (type === 'confirmed_alignment') {
      return {
        label: 'Confirmed Alignment',
        className:
          'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
        Icon: CheckCircle2,
      };
    }
    return {
      label: 'Review Reminder',
      className:
        'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
      Icon: Calendar,
    };
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notification Centre"
      data-testid="notification-centre-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] bg-app-main border border-app rounded-t-xl sm:rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-app bg-app-secondary/60 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 text-emerald-theme shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-app-main truncate">
              Notification Centre
            </h2>
            {unreadTotal > 0 && (
              <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-emerald-theme text-white">
                {unreadTotal} unread
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Notification Centre"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-app-secondary hover:text-app-main hover:bg-app-field transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-4 py-2.5 border-b border-app flex flex-wrap items-center justify-between gap-2 bg-app-main shrink-0">
          <div className="inline-flex rounded-md border border-app overflow-hidden bg-app-field p-0.5">
            <button
              type="button"
              onClick={() => setFilterTab('all')}
              className={`px-3 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                filterTab === 'all'
                  ? 'bg-app-main text-app-main shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              All ({notifications.filter((n) => !n.dismissed).length})
            </button>
            <button
              type="button"
              onClick={() => setFilterTab('unread')}
              className={`px-3 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                filterTab === 'unread'
                  ? 'bg-app-main text-app-main shadow-2xs'
                  : 'text-app-secondary hover:text-app-main'
              }`}
            >
              Unread ({unreadTotal})
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {unreadTotal > 0 && (
              <button
                type="button"
                onClick={() => void onMarkAllRead()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-theme hover:bg-emerald-pale rounded transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
            {notifications.length > 0 && (
              <button
                type="button"
                onClick={() => void onClearAll()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
          {visibleList.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <Bell className="w-7 h-7 text-app-secondary opacity-40 mx-auto" />
              <p className="text-sm font-medium text-app-main">
                {filterTab === 'unread' ? 'No unread notifications' : 'No notifications yet'}
              </p>
              <p className="text-xs text-app-secondary max-w-xs mx-auto">
                In-app alerts for armed price zones, confirmed multi-timeframe alignment, and previous-day review reminders appear here.
              </p>
            </div>
          ) : (
            visibleList.map((n) => {
              const badge = getTypeBadge(n.type);
              const TypeIcon = badge.Icon;
              return (
                <div
                  key={n.id}
                  data-testid={`notification-item-${n.type}`}
                  className={`p-3 rounded-lg border transition-colors space-y-1.5 ${
                    n.read
                      ? 'bg-app-main border-app opacity-85'
                      : 'bg-app-secondary border-emerald-500/40 shadow-2xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${badge.className}`}
                      >
                        <TypeIcon className="w-3 h-3" />
                        {badge.label}
                      </span>
                      {n.pair && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-app-field border border-app text-app-main font-mono">
                          {n.pair}
                        </span>
                      )}
                      {!n.read && (
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                          title="Unread"
                        />
                      )}
                    </div>
                    <span className="text-[11px] text-app-secondary whitespace-nowrap flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatTs(n.createdAt)}
                    </span>
                  </div>

                  <div className="text-xs sm:text-sm font-bold text-app-main">{n.title}</div>
                  <p className="text-xs text-app-secondary leading-relaxed">{n.message}</p>
                  {n.triggerReason && (
                    <div className="text-[11px] text-app-secondary bg-app-field/80 border border-app/60 rounded px-2 py-1 font-mono">
                      Why: {n.triggerReason}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer"
                          >
                            Review day
                          </button>
                          <button
                            type="button"
                            onClick={() => void onSnoozeReminder(n.id, 4)}
                            className="px-2.5 py-1 text-xs font-medium text-app-main bg-app-field border border-app hover:bg-app-secondary rounded transition-colors cursor-pointer"
                          >
                            Remind me later
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDismissNotification(n.id)}
                            className="px-2 py-1 text-xs text-app-secondary hover:text-app-main hover:bg-app-field rounded transition-colors cursor-pointer"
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-theme bg-emerald-pale hover:opacity-90 rounded transition-colors cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open {n.deepLink.view === 'live' ? 'Live' : n.deepLink.view === 'reports' ? 'Reports' : 'Analysis'}
                          </button>
                        )
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void onMarkRead(n.id, !n.read)}
                      className="text-[11px] font-medium text-app-secondary hover:text-app-main underline cursor-pointer"
                    >
                      {n.read ? 'Mark unread' : 'Mark read'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
