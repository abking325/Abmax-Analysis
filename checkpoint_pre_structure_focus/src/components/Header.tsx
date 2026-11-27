import React, { useEffect, useRef, useState } from 'react';
import { Bell, Moon, Sun } from 'lucide-react';
import { NavigationDrawer } from './NavigationDrawer';

export type ActiveView = 'home' | 'analysis' | 'reports' | 'journal' | 'performance' | 'live';

interface HeaderProps {
  activeView: ActiveView;
  onNavigate: (view: ActiveView) => void;
  onOpenSettings: () => void;
  effectiveTheme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  hasUnsavedDraft?: boolean;
  hidden?: boolean;
  isReportDetailsOpen?: boolean;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeView,
  onNavigate,
  onOpenSettings,
  effectiveTheme = 'light',
  onToggleTheme,
  hidden = false,
  isReportDetailsOpen = false,
  unreadNotificationsCount = 0,
  onOpenNotifications,
}) => {
  // Local state tracking whether header is visible (only when on top of page <= 80px)
  const [isVisible, setIsVisible] = useState(true);
  const [headerHeight, setHeaderHeight] = useState(58);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  // Measure header height for layout spacer to prevent page content jumps
  useEffect(() => {
    if (!headerRef.current) return;
    const updateHeight = () => {
      if (headerRef.current) {
        setHeaderHeight(headerRef.current.offsetHeight);
      }
    };
    updateHeight();

    const ro = new ResizeObserver(() => {
      updateHeight();
    });
    ro.observe(headerRef.current);
    return () => ro.disconnect();
  }, []);

  // Reset to visible whenever navigating to a view or when report details are open
  useEffect(() => {
    setIsVisible(true);
  }, [activeView, isReportDetailsOpen]);

  // Scroll event listener tracking window.scrollY:
  // Nav bar is visible only when at the top of the page (scrollY <= 80px) on Analysis & Reports.
  // Home view and Normal report details always keep the header visible.
  useEffect(() => {
    const handleScroll = () => {
      // Home page and Normal report details header remains stationary and visible
      if (activeView === 'home' || isReportDetailsOpen) {
        setIsVisible(true);
        return;
      }

      // Do not alter header visibility when background scrolling is locked by a modal
      if (document.body.style.overflow === 'hidden') return;

      const currentScrollY = window.scrollY;
      if (currentScrollY <= 80) {
        setIsVisible(true);
      } else {
        setIsVisible(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll(); // Check initial position
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [activeView]);

  // Keyboard focus management: blur active element if header hides
  useEffect(() => {
    if (!isVisible && headerRef.current?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement)?.blur();
    }
  }, [isVisible]);

  // Tab index for interactive elements: -1 when hidden so hidden elements cannot be focused
  const buttonTabIndex = isVisible ? 0 : -1;
  const isDark = effectiveTheme === 'dark';

  if (hidden) {
    return null;
  }

  return (
    <>
      {/* Layout Spacer to guarantee zero content jumps */}
      <div
        style={{ height: `${headerHeight}px` }}
        aria-hidden="true"
        className="w-full shrink-0 select-none pointer-events-none no-print"
      />

      {/* Header container applying header-visible / header-hidden & pointer-events: none when hidden */}
      <header
        ref={headerRef}
        inert={!isVisible ? true : undefined}
        aria-hidden={!isVisible ? 'true' : undefined}
        className={`fixed top-0 left-0 right-0 z-40 w-full border-b border-app bg-app-main/95 backdrop-blur-xs header-transition no-print ${
          isVisible ? 'header-visible shadow-2xs' : 'header-hidden pointer-events-none'
        }`}
      >
        <div className="w-full px-2 sm:px-6 py-1.5 sm:py-2 flex items-center justify-between gap-x-1 sm:gap-x-4 pl-[max(0.5rem,env(safe-area-inset-left,0px))] pr-[max(0.5rem,env(safe-area-inset-right,0px))]">
          {/* Left: Brand Zone - Two-line wordmark with right-aligned smaller Analysis */}
          <button
            type="button"
            tabIndex={buttonTabIndex}
            onClick={() => onNavigate('home')}
            className="flex flex-col items-end justify-center text-right focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md transition-opacity hover:opacity-90 shrink-0 cursor-pointer select-none group py-0.5"
            title="AbMax Analysis - Go to Home"
            aria-label="AbMax Analysis Home"
          >
            <span className="font-extrabold text-[19px] sm:text-[25px] leading-none tracking-tight text-emerald-theme whitespace-nowrap block">
              AbMax
            </span>
            <span className="text-[8px] sm:text-[10px] font-semibold tracking-[0.16em] sm:tracking-[0.18em] uppercase text-app-secondary dark:text-slate-400 -mt-0.5 block self-end whitespace-nowrap">
              Analysis
            </span>
          </button>

          {/* Center: Compact Navigation Bar (Always visible: Home | Analysis | Reports) */}
          <nav className="flex items-center gap-0.5 sm:gap-1.5 shrink-0" aria-label="Main Navigation">
            <button
              type="button"
              tabIndex={buttonTabIndex}
              onClick={() => onNavigate('home')}
              className={`px-1.5 sm:px-3 py-1.5 min-h-[36px] text-[11px] sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer ${
                activeView === 'home'
                  ? 'bg-emerald-pale text-emerald-theme font-semibold'
                  : 'text-app-secondary hover:text-app-main hover:bg-app-field'
              }`}
            >
              Home
            </button>

            <button
              type="button"
              tabIndex={buttonTabIndex}
              onClick={() => onNavigate('analysis')}
              className={`px-1.5 sm:px-3 py-1.5 min-h-[36px] text-[11px] sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer ${
                activeView === 'analysis'
                  ? 'bg-emerald-pale text-emerald-theme font-semibold'
                  : 'text-app-secondary hover:text-app-main hover:bg-app-field'
              }`}
            >
              Analysis
            </button>

            <button
              type="button"
              tabIndex={buttonTabIndex}
              onClick={() => onNavigate('reports')}
              className={`px-1.5 sm:px-3 py-1.5 min-h-[36px] text-[11px] sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer ${
                activeView === 'reports'
                  ? 'bg-emerald-pale text-emerald-theme font-semibold'
                  : 'text-app-secondary hover:text-app-main hover:bg-app-field'
              }`}
            >
              Reports
            </button>
          </nav>

          {/* Right: Compact Notification Bell + Theme Switch + Hamburger Menu Button */}
          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 z-20">
            {onOpenNotifications && (
              <button
                type="button"
                tabIndex={buttonTabIndex}
                onClick={onOpenNotifications}
                data-testid="header-notifications-button"
                aria-label={
                  unreadNotificationsCount > 0
                    ? `Notifications (${unreadNotificationsCount} unread)`
                    : 'Notifications'
                }
                title="Notifications"
                className="relative w-9 h-9 sm:w-10 sm:h-10 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-app-secondary hover:text-app-main hover:bg-app-field transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500 shrink-0"
              >
                <Bell className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                {unreadNotificationsCount > 0 && (
                  <span
                    data-testid="header-notifications-badge"
                    className="absolute top-1 right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-emerald-600 text-white text-[9px] font-bold leading-none flex items-center justify-center shadow-2xs"
                  >
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </button>
            )}

            {onToggleTheme && (
              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Dark mode active — switch to Light' : 'Light mode active — switch to Dark'}
                tabIndex={buttonTabIndex}
                onClick={onToggleTheme}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500 shrink-0"
              >
                <span
                  aria-hidden="true"
                  className={`relative inline-flex items-center w-[42px] h-[24px] rounded-full transition-colors duration-200 border ${
                    isDark
                      ? 'bg-emerald-600 border-emerald-500'
                      : 'bg-slate-200 border-slate-300'
                  }`}
                >
                  <span
                    className={`inline-flex items-center justify-center w-[18px] h-[18px] rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      isDark ? 'translate-x-[20px]' : 'translate-x-[2px]'
                    }`}
                  >
                    {isDark ? (
                      <Moon className="w-2.5 h-2.5 text-emerald-700" />
                    ) : (
                      <Sun className="w-2.5 h-2.5 text-amber-500" />
                    )}
                  </span>
                </span>
              </button>
            )}

            <button
              type="button"
              tabIndex={buttonTabIndex}
              onClick={() => setIsMenuOpen(true)}
              aria-label="Open navigation menu"
              title="Menu"
              className="w-11 h-11 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-500 shrink-0 relative pointer-events-auto shadow-2xs"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-5 h-5 shrink-0 text-slate-800 dark:text-slate-100 pointer-events-none"
                aria-hidden="true"
              >
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="18" x2="20" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* Slide-in Navigation Drawer */}
      <NavigationDrawer
        isOpen={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        activeView={activeView}
        onNavigate={onNavigate}
        onOpenSettings={onOpenSettings}
        unreadNotificationsCount={unreadNotificationsCount}
        onOpenNotifications={onOpenNotifications}
      />
    </>
  );
};

