"use client";

import { useState, useEffect, useRef, useMemo, useId, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Menu, Search, ChevronDown, Settings, LogOut, User, Bell, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { AuthedAvatarImage } from "@/components/ui/authed-image";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { useAuth } from "@/contexts/AuthContext";
import { notificationAPI } from "@/lib/api/notificationAPI";
import { getErrorMessage } from "@/lib/errorHandler";
import { isSocketLive, useSocketEvent } from "@/lib/socket";
import { useToast } from "@/components/ui/use-toast";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { MenuSection } from "@/config/menuConfig";

/** One row of the bell, as the notifications API returns it. */
interface AppNotification {
  _id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  /** Set on the types that carry one — see notificationTarget. */
  taskId?: string | { _id: string };
  policyId?: string | { _id: string };
  productId?: string | { _id: string };
}

/** A reference is stored as an id, or arrives populated. Either way we want the id. */
const refId = (ref?: string | { _id: string }): string | null => {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : (ref._id ?? null);
};

/**
 * Where a notification happened, so the bell can take you there.
 *
 * Notifications carry a type and, for three of them, the id of the thing they
 * are about; nothing stores a URL. The route is therefore derived here, which
 * keeps the backend free of any knowledge of the frontend's paths. A type with
 * no sensible destination returns null and its row stays unclickable rather
 * than dumping the reader somewhere arbitrary.
 */
const notificationTarget = (alert: AppNotification): string | null => {
  const task = refId(alert.taskId);
  const policy = refId(alert.policyId);

  switch (alert.type) {
    case 'TASK_ASSIGNED':
    case 'TASK_COMMENT':
    case 'TASK_STATUS_CHANGED':
    case 'TASK_UPDATED':
    case 'TASK_SUBMITTED':
    case 'TASK_REWORK_REQUESTED':
    case 'TASK_FEEDBACK':
    case 'TASK_SUBMISSION_DEADLINE':
      // `?task=` is what opens the detail modal on the tasks board.
      return task ? `/dashboard/tasks?task=${task}` : '/dashboard/tasks';

    case 'PLANNER_TASK_ASSIGNED':
      return '/dashboard/planner';

    case 'MEETING_SCHEDULED':
    case 'MEETING_UPDATED':
    case 'MEETING_CANCELLED':
    case 'MEETING_REMOVED':
      return '/dashboard/meetings';

    case 'ALLOCATION_ASSIGNED':
    case 'ALLOCATION_OVERLOAD':
      return '/dashboard/allocations';

    case 'MESSAGE_RECEIVED':
      return '/dashboard/messages';

    case 'CONTRACT_EXPIRING':
      return '/dashboard/contracts';

    case 'SERVICE_AGREEMENT_EXPIRING':
      return '/dashboard/service-agreements';

    case 'APPROVAL_REQUIRED':
      return '/dashboard/teams/approvals';

    case 'POLICY_PUBLISHED':
    case 'POLICY_REMINDER':
    case 'POLICY_OVERDUE':
      // The acknowledgement screen is where the reader has something to do.
      return policy ? `/dashboard/policies/acknowledge/${policy}` : '/dashboard/policies';

    case 'POLICY_EXPIRING':
      return '/dashboard/policies/management';

    case 'CHAMPION_NOMINATED':
    case 'CHAMPION_ANNOUNCED':
      return '/dashboard/performance/champion';

    case 'LEAVE_REQUEST_PENDING':
      return '/dashboard/teams/approvals?tab=leaves';

    case 'LEAVE_COMMENT_MENTION':
    case 'LEAVE_HANDOVER_ASSIGNED':
      return '/dashboard/teams/leaves';

    case 'LEAVE_APPROVED':
    case 'LEAVE_REJECTED':
    case 'ATTENDANCE_REVIEW_RESOLVED':
    case 'WORK_HOURS_ALERT':
    case 'REIMBURSEMENT_APPROVED':
    case 'REIMBURSEMENT_REJECTED':
      // The recipient's own record, which is what these are about.
      return '/dashboard/my-activity';

    case 'ATTENDANCE_REVIEW_REQUIRED':
      return '/dashboard/teams/approvals?tab=attendance';

    case 'SIGNUP_PENDING_APPROVAL':
      return '/dashboard/users?tab=approvals';

    case 'CONTACT_PENDING_APPROVAL':
    case 'CONTACT_APPROVED':
    case 'CONTACT_REJECTED':
      return '/dashboard/contacts';

    default:
      return null;
  }
};

/** Rows per bell page; older ones load on demand. */
const BELL_PAGE_SIZE = 20;

/** Newest first, no duplicates: `fresh` wins over what was already on screen. */
const mergeNewest = (fresh: AppNotification[], current: AppNotification[]): AppNotification[] => {
  const freshIds = new Set(fresh.map(n => n._id));
  return [...fresh, ...current.filter(n => !freshIds.has(n._id))];
};

interface SearchEntry {
  name: string;
  path: string;
  section: string;
}

/** Fixed destinations reachable from the user menu, searchable too. */
const ACCOUNT_ENTRIES: SearchEntry[] = [
  { name: "Profile", path: "/dashboard/profile", section: "Account" },
  { name: "Settings", path: "/dashboard/settings", section: "Account" },
];

interface NavbarProps {
  toggleSidebar: () => void;
  isMobile: boolean;
  pageTitle?: string;
  /** Mobile drawer state, for the toggle's aria-expanded. */
  sidebarOpen?: boolean;
  /**
   * The sidebar's sections, already filtered by permission. Search covers
   * exactly what the sidebar offers, so it never suggests a page that would
   * refuse the person.
   */
  menuSections?: MenuSection[];
}

export default function Navbar({
  toggleSidebar,
  isMobile,
  pageTitle = "Dashboard",
  sidebarOpen = false,
  menuSections = [],
}: NavbarProps) {
  const router = useRouter();
  const { user, logout } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // The server's count of every unread notification, not just the loaded page.
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadedPagesRef = useRef(0);
  const notificationsRef = useRef<AppNotification[]>([]);
  const unreadRef = useRef(0);
  useEffect(() => {
    notificationsRef.current = notifications;
    unreadRef.current = unreadAlertCount;
  }, [notifications, unreadAlertCount]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const alertsRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const { toast } = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();

  // Close alerts on outside click or Escape, returning focus to the bell.
  useEffect(() => {
    if (!alertsOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (alertsRef.current && !alertsRef.current.contains(e.target as Node)) {
        setAlertsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAlertsOpen(false);
        bellRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [alertsOpen]);

  // The newest page, newest first, every type; older pages load from the bell
  // on demand.
  const fetchNotifications = useCallback(async () => {
    try {
      const page = await notificationAPI.getPage<AppNotification>({ limit: BELL_PAGE_SIZE });
      const fresh = Array.isArray(page?.data) ? page.data : [];
      setUnreadAlertCount(Number(page?.unreadCount ?? 0));
      if (loadedPagesRef.current > 1) {
        // Older pages are on screen: put the newest in front and keep them.
        setNotifications(prev => mergeNewest(fresh, prev));
      } else {
        loadedPagesRef.current = 1;
        setNotifications(fresh);
        setOlderCursor(page?.hasMore ? page.nextCursor : null);
      }
    } catch (err) {
      // The poll below retries; a failed background refresh is not worth a toast.
      console.warn('[notifications] refresh failed', err);
    }
  }, []);

  const loadOlder = async () => {
    if (!olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await notificationAPI.getPage<AppNotification>({ before: olderCursor, limit: BELL_PAGE_SIZE });
      const older = Array.isArray(page?.data) ? page.data : [];
      setNotifications(prev => {
        const seen = new Set(prev.map(n => n._id));
        return [...prev, ...older.filter(n => !seen.has(n._id))];
      });
      setOlderCursor(page?.hasMore ? page.nextCursor : null);
      setUnreadAlertCount(Number(page?.unreadCount ?? 0));
      loadedPagesRef.current += 1;
    } catch (err) {
      toast({
        title: 'Could not load older notifications',
        description: getErrorMessage(err, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    loadedPagesRef.current = 0;
    fetchNotifications();
    // Fallback only while the socket is down: when it is live, notifications
    // arrive by push. The poll asks for the count alone and reloads the list
    // only when the count moved.
    const interval = setInterval(async () => {
      if (isSocketLive()) return;
      try {
        const count = await notificationAPI.getUnreadCount();
        if (count !== unreadRef.current) fetchNotifications();
      } catch (err) {
        console.warn('[notifications] unread count failed', err);
      }
    }, 60000);
    return () => clearInterval(interval);
  }, [user, fetchNotifications]);

  // Each time the socket (re)joins the user's room, reconcile anything pushed
  // while it was down.
  useSocketEvent('authenticated', () => {
    if (user) fetchNotifications();
  }, [user]);

  // Live delivery. The server pushes every notification it persists to the
  // recipient's own room under this one event.
  useSocketEvent<AppNotification>('notification:new', (incoming) => {
    if (!incoming?._id || notificationsRef.current.some(n => n._id === incoming._id)) return;
    setNotifications(prev => (prev.some(n => n._id === incoming._id) ? prev : [incoming, ...prev]));
    if (!incoming.isRead) setUnreadAlertCount(count => count + 1);
    toast({ title: incoming.title, description: incoming.message });
  });

  // Keyboard shortcut: Ctrl+K / Cmd+K to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        if (isMobile) setMobileSearchOpen(true);
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobile]);

  useEffect(() => {
    if (mobileSearchOpen) searchInputRef.current?.focus();
  }, [mobileSearchOpen]);

  const handleMarkAlertRead = async (id: string) => {
    const target = notifications.find(n => n._id === id);
    if (!target || target.isRead) return;
    try {
      await notificationAPI.markAsRead(id);
      setNotifications(prev => prev.map(n => n._id === id ? { ...n, isRead: true } : n));
      setUnreadAlertCount(count => Math.max(0, count - 1));
    } catch {
      toast({
        title: 'Could not mark as read',
        description: 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  /**
   * Opening a notification means going to what it is about. The read mark is
   * not awaited: the navigation is what was asked for, and a failed mark must
   * not swallow it.
   */
  const handleAlertOpen = (alert: AppNotification) => {
    void handleMarkAlertRead(alert._id);
    const target = notificationTarget(alert);
    if (!target) return;
    setAlertsOpen(false);
    router.push(target);
  };

  const handleMarkAllRead = async () => {
    if (unreadAlertCount === 0) return;
    try {
      await notificationAPI.markAllAsRead();
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      setUnreadAlertCount(0);
    } catch {
      toast({
        title: 'Could not mark all as read',
        description: 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  const searchIndex = useMemo(() => {
    const entries: SearchEntry[] = [];
    const seen = new Set<string>();
    const add = (entry: SearchEntry) => {
      if (seen.has(entry.path)) return;
      seen.add(entry.path);
      entries.push(entry);
    };
    for (const section of menuSections) {
      for (const item of section.items) {
        if (item.access === false) continue;
        add({ name: item.name, path: item.path, section: section.title });
        for (const sub of item.subItems ?? []) {
          add({ name: `${item.name} · ${sub.name}`, path: sub.path, section: section.title });
        }
      }
    }
    ACCOUNT_ENTRIES.forEach(add);
    return entries;
  }, [menuSections]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    return searchIndex
      .filter(entry => {
        const haystack = `${entry.name} ${entry.section}`.toLowerCase();
        return words.every(word => haystack.includes(word));
      })
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, 12);
  }, [searchQuery, searchIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [searchQuery]);

  const closeSearch = () => {
    setSearchQuery("");
    setSearchFocused(false);
    setMobileSearchOpen(false);
  };

  const handleSearch = (path: string) => {
    router.push(path);
    closeSearch();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      closeSearch();
      return;
    }
    if (!searchFocused || searchResults.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % searchResults.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(prev => (prev - 1 + searchResults.length) % searchResults.length);
    } else if (e.key === "Enter" && searchResults[selectedIndex]) {
      e.preventDefault();
      handleSearch(searchResults[selectedIndex].path);
    }
  };

  const getUserInitials = () => {
    if (!user?.name) return "U";
    const names = user.name.split(" ");
    if (names.length >= 2) {
      return `${names[0][0]}${names[1][0]}`.toUpperCase();
    }
    return user.name.substring(0, 2).toUpperCase();
  };

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  const showResults = searchFocused && searchQuery.trim().length > 0;
  const optionId = (index: number) => `${resultsId}-option-${index}`;

  const searchBox = (
    <div className="relative">
      <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
        <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </div>
      <Input
        ref={searchInputRef}
        type="search"
        placeholder={isMobile ? "Search pages…" : "Search pages… (Ctrl K)"}
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
        onKeyDown={handleKeyDown}
        className="w-full pl-10 pr-4 h-9 bg-muted/50 border-transparent hover:bg-muted/80 focus:border-border focus:bg-background transition-all duration-200 dark:bg-[rgba(255,255,255,0.04)] dark:hover:bg-[rgba(255,255,255,0.06)] dark:focus:bg-[rgba(255,255,255,0.06)]"
        aria-label="Search pages"
        role="combobox"
        aria-expanded={showResults}
        aria-controls={resultsId}
        aria-autocomplete="list"
        aria-activedescendant={showResults && searchResults[selectedIndex] ? optionId(selectedIndex) : undefined}
      />

      {showResults && (
        <div
          className="absolute top-full mt-2 w-full bg-card border border-border rounded-xl shadow-xl z-popover max-h-80 overflow-y-auto animate-scale-in dark:bg-[#0a0a0a] dark:border-[rgba(255,255,255,0.08)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.5)]"
        >
          {searchResults.length > 0 ? (
            <ul id={resultsId} role="listbox" aria-label="Pages" className="p-1.5">
              {searchResults.map((result, index) => (
                <li
                  key={result.path}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === selectedIndex}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSearch(result.path)}
                  className={`
                    w-full cursor-pointer text-left px-3 py-2.5 rounded-lg transition-all duration-150 ease-out
                    ${index === selectedIndex ? "bg-accent dark:bg-[rgba(255,255,255,0.06)]" : "hover:bg-accent/50 dark:hover:bg-[rgba(255,255,255,0.04)]"}
                  `}
                >
                  <div className="font-medium text-sm text-foreground">{result.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{result.section}</div>
                </li>
              ))}
            </ul>
          ) : (
            <div id={resultsId} role="status" className="p-4 text-center text-sm text-muted-foreground">
              No pages match &ldquo;{searchQuery}&rdquo;
            </div>
          )}
          {!isMobile && (
            <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground flex items-center gap-3" aria-hidden="true">
              <span><kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px] font-mono">↑↓</kbd> Navigate</span>
              <span><kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px] font-mono">↵</kbd> Open</span>
              <span><kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px] font-mono">Esc</kbd> Close</span>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <header className="relative h-navbar border-b border-border dark:border-[rgba(255,255,255,0.06)] bg-card/90 backdrop-blur-xl dark:bg-[rgba(10,10,10,0.9)] px-4 sm:px-6" suppressHydrationWarning>
      <div className="flex h-full items-center justify-between gap-4">
        {/* Left section */}
        <div className="flex min-w-0 items-center gap-3">
          {isMobile && (
            <Button
              onClick={toggleSidebar}
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              aria-label={sidebarOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={sidebarOpen}
              aria-controls="app-sidebar"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}

          <h1 className="truncate text-base font-semibold text-foreground md:text-lg">{pageTitle}</h1>
        </div>

        {/* Center: Search (desktop) */}
        {!isMobile && <div className="flex-1 max-w-md mx-auto">{searchBox}</div>}

        {/* Right section */}
        <div className="flex shrink-0 items-center gap-1">
          {isMobile && (
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              onClick={() => setMobileSearchOpen(open => !open)}
              aria-label={mobileSearchOpen ? "Close search" : "Search pages"}
              aria-expanded={mobileSearchOpen}
            >
              {mobileSearchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
            </Button>
          )}

          <ThemeSwitcher />

          {/* Notifications Bell */}
          <div className="sm:relative" ref={alertsRef}>
            <Button
              ref={bellRef}
              variant="ghost"
              size="icon"
              onClick={() => setAlertsOpen(prev => !prev)}
              className="relative h-9 w-9"
              aria-label={`Notifications${unreadAlertCount > 0 ? `, ${unreadAlertCount} unread` : ''}`}
              aria-expanded={alertsOpen}
              aria-haspopup="dialog"
            >
              <Bell className="h-4 w-4" />
              {unreadAlertCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 rounded-full bg-error text-white text-[10px] flex items-center justify-center font-bold animate-scale-in" aria-hidden="true">
                  {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                </span>
              )}
            </Button>

            {/* On phones the panel spans the viewport under the header; from sm it hangs off the bell. */}
            {alertsOpen && (
              <div
                className="fixed inset-x-4 top-[calc(var(--navbar-height)+0.5rem)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-card border border-border rounded-xl shadow-2xl z-popover max-h-[70vh] sm:max-h-96 flex flex-col overflow-hidden animate-scale-in dark:bg-[#0a0a0a] dark:border-[rgba(255,255,255,0.08)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.6)]"
                role="dialog"
                aria-label="Notifications"
              >
                <div className="flex items-center justify-between px-4 py-3 border-b border-border dark:border-[rgba(255,255,255,0.06)]">
                  <span className="font-semibold text-sm">Notifications</span>
                  <div className="flex items-center gap-1">
                    {unreadAlertCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-xs text-muted-foreground hover:text-foreground transition-colors duration-fast px-2 py-1 rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Mark all read
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { setAlertsOpen(false); bellRef.current?.focus(); }}
                      className="text-xs text-muted-foreground hover:text-foreground transition-colors duration-fast px-2 py-1 rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="overflow-y-auto flex-1 scrollbar-thin">
                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                      <Bell className="h-8 w-8 mx-auto mb-2 opacity-30" aria-hidden="true" />
                      No notifications
                    </div>
                  ) : (
                    <ul>
                      {notifications.map(alert => (
                        <li key={alert._id} className="border-b border-border dark:border-[rgba(255,255,255,0.06)] last:border-0">
                          <button
                            type="button"
                            onClick={() => handleAlertOpen(alert)}
                            className={`
                              w-full text-left px-4 py-3
                              transition-all duration-200 ease-out
                              focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring
                              ${alert.isRead
                                ? 'opacity-60 hover:opacity-80'
                                : 'bg-warning-subtle hover:bg-accent dark:bg-[rgba(251,191,36,0.05)] dark:hover:bg-[rgba(255,255,255,0.04)]'
                              }
                            `}
                          >
                            <div className="flex items-start gap-2.5">
                              <span className={`
                                mt-1.5 h-2 w-2 rounded-full flex-shrink-0
                                ${alert.isRead ? 'bg-muted-foreground/40' : 'bg-primary'}
                              `} aria-hidden="true" />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-foreground truncate">
                                  {!alert.isRead && <span className="sr-only">Unread: </span>}
                                  {alert.title}
                                </p>
                                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{alert.message}</p>
                                <time
                                  dateTime={alert.createdAt}
                                  title={formatDateTime(alert.createdAt)}
                                  className="block text-[11px] text-muted-foreground mt-1.5"
                                >
                                  {formatRelative(alert.createdAt)}
                                </time>
                              </div>
                            </div>
                          </button>
                        </li>
                      ))}
                      {olderCursor && (
                        <li className="p-2">
                          <button
                            type="button"
                            onClick={loadOlder}
                            disabled={loadingOlder}
                            aria-busy={loadingOlder}
                            className="w-full rounded-md px-3 py-2 text-xs font-medium text-muted-foreground transition-colors duration-fast hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                          >
                            {loadingOlder ? 'Loading…' : 'Load older notifications'}
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="flex items-center gap-2 px-2 py-1.5 h-auto hover:bg-accent rounded-lg"
                aria-label="User menu"
              >
                <Avatar className="h-8 w-8 ring-2 ring-border">
                  <AuthedAvatarImage src={user?.avatarUrl} alt={user?.name || 'User avatar'} />
                  <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">
                    {getUserInitials()}
                  </AvatarFallback>
                </Avatar>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                <div className="flex flex-col gap-1">
                  <span className="font-semibold text-sm">{user?.name || "User"}</span>
                  <span className="text-xs font-normal text-muted-foreground truncate">{user?.email || ""}</span>
                  {user?.role && (
                    <Badge variant={user.role === 'root' ? 'default' : 'secondary'} size="sm" className="w-fit mt-0.5 uppercase">
                      {user.role.replace(/_/g, ' ')}
                    </Badge>
                  )}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push('/dashboard/profile')} className="cursor-pointer">
                <User className="mr-2 h-4 w-4" /> Profile
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => router.push('/dashboard/settings')} className="cursor-pointer">
                <Settings className="mr-2 h-4 w-4" /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive cursor-pointer">
                <LogOut className="mr-2 h-4 w-4" /> Logout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile search drops under the header */}
      {isMobile && mobileSearchOpen && (
        <div className="absolute inset-x-0 top-full border-b border-border bg-card px-4 py-3 shadow-lg z-popover dark:bg-[#0a0a0a]">
          {searchBox}
        </div>
      )}
    </header>
  );
}
