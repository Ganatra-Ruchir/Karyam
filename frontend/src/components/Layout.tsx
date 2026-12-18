"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";

import Navbar from "./Navbar";
import { useMenuSections, type MenuItem } from "@/config/menuConfig";
import { resolveActiveMenuPath, resolvePageTitle } from "@/config/routeTitles";
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { MenuIcons } from "./MenuIcons";
import PolicyComplianceModal from "./policies/PolicyComplianceModal";
import PolicyBanner from "./policies/PolicyBanner";
import api from "@/lib/api";

interface LayoutProps {
  children: React.ReactNode;
}

/**
 * True below the dashboard layout, which renders the one real shell. Pages
 * still wrap themselves in `<Layout>` from before the shell was hoisted; inside
 * the shell that wrapper renders only its children, so navigation no longer
 * remounts the sidebar, refires its requests or resets its state.
 */
const LayoutNestingContext = createContext(false);

const COLLAPSE_KEY = "karyam.sidebar.collapsed";
const EXPANDED_KEY = "karyam.sidebar.expanded";

const readStored = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};

const writeStored = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the preference just won't survive a reload.
  }
};

/**
 * The dashboard chrome: sidebar, navbar, policy banner and compliance modal.
 *
 * Rendered once by `app/dashboard/layout.tsx`. A page that still renders
 * `<Layout>` gets a pass-through, so it is safe to leave in place.
 */
export default function Layout({ children }: LayoutProps) {
  const nested = useContext(LayoutNestingContext);
  if (nested) return <>{children}</>;
  return (
    <LayoutNestingContext.Provider value={true}>
      <AppShell>{children}</AppShell>
    </LayoutNestingContext.Provider>
  );
}

function AppShell({ children }: LayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<string[]>([]);
  const [teamMemberId, setTeamMemberId] = useState<string>("");
  const [hasBlockingPolicies, setHasBlockingPolicies] = useState(false);
  const pathname = usePathname() ?? "";
  const { user } = useAuth();
  const menuSections = useMenuSections();

  const currentPageTitle = useMemo(() => resolvePageTitle(pathname, menuSections), [pathname, menuSections]);

  const activePath = useMemo(() => {
    const paths: string[] = [];
    for (const section of menuSections) {
      for (const item of section.items) {
        paths.push(item.path);
        for (const sub of item.subItems ?? []) if (!sub.path.includes("#")) paths.push(sub.path);
      }
    }
    return resolveActiveMenuPath(pathname, paths);
  }, [pathname, menuSections]);

  useEffect(() => {
    document.title = `${currentPageTitle} | Karyam`;
  }, [currentPageTitle]);

  useEffect(() => {
    setCollapsed(readStored(COLLAPSE_KEY, false));
    setExpandedMenus(readStored<string[]>(EXPANDED_KEY, []));
  }, []);

  useEffect(() => {
    if (!user || user.role === "root") {
      setTeamMemberId("");
      return;
    }
    let cancelled = false;
    api
      .get("/team-members/me")
      .then((response) => {
        if (!cancelled) setTeamMemberId(response.data?._id || "");
      })
      .catch(() => {
        // Accounts with no team-member record (system users) have no policies to sign.
        if (!cancelled) setTeamMemberId("");
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const checkScreenSize = () => setIsMobile(window.innerWidth < 768);
    checkScreenSize();
    window.addEventListener("resize", checkScreenSize);
    return () => window.removeEventListener("resize", checkScreenSize);
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen]);

  const toggleSidebar = useCallback(() => {
    if (isMobile) {
      setSidebarOpen((open) => !open);
      return;
    }
    setCollapsed((prev) => {
      writeStored(COLLAPSE_KEY, !prev);
      return !prev;
    });
  }, [isMobile]);

  const toggleMenu = (path: string) => {
    setExpandedMenus((prev) => {
      const next = prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path];
      writeStored(EXPANDED_KEY, next);
      return next;
    });
  };

  // The rail is a desktop affordance; on a phone the drawer always shows labels.
  const showCollapsed = collapsed && !isMobile;
  const drawerHidden = isMobile && !sidebarOpen;

  const getIcon = (iconName?: string) => MenuIcons[iconName || "default"] || MenuIcons.default;

  const isItemActive = (item: MenuItem) =>
    activePath === item.path || (item.subItems ?? []).some((sub) => sub.path === activePath);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <aside
        id="app-sidebar"
        className={`
          ${isMobile
            ? `fixed inset-y-0 left-0 z-overlay w-64 transform transition-transform duration-300 ease-out
               ${sidebarOpen ? "translate-x-0" : "-translate-x-full invisible"}`
            : `${showCollapsed ? "w-sidebar-collapsed" : "w-sidebar"} transition-all duration-300 ease-out`
          }
          flex flex-col h-full bg-card/95 backdrop-blur-xl border-r border-border
          dark:bg-[rgba(10,10,10,0.95)] dark:border-[rgba(255,255,255,0.06)]
        `}
        aria-label="Main navigation"
        aria-hidden={drawerHidden || undefined}
        inert={drawerHidden || undefined}
        suppressHydrationWarning
      >
        <div className="flex items-center justify-between p-4 border-b border-border dark:border-[rgba(255,255,255,0.06)] h-navbar">
          <Link
            href="/dashboard"
            className={`flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${showCollapsed ? "mx-auto" : ""}`}
            aria-label="Karyam home"
          >
            <span className="w-9 h-9 flex items-center justify-center flex-shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/karyam-logo.svg" alt="" width={36} height={36} className="w-9 h-9 object-contain" />
            </span>
            {!showCollapsed && (
              <span className="text-[17px] leading-tight tracking-tight font-bold gradient-text">Karyam</span>
            )}
          </Link>
          {!isMobile && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleSidebar}
              className="p-1.5 h-7 w-7 hover:bg-accent rounded-md"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-controls="app-sidebar"
              aria-expanded={!collapsed}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </Button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto scrollbar-thin p-3" aria-label="Sidebar navigation">
          {hasBlockingPolicies && (
            <div className="mb-3 px-2 py-2 rounded-lg bg-error-subtle border border-destructive/30 text-xs text-destructive text-center font-medium" role="alert">
              Sign mandatory policies to unlock navigation
            </div>
          )}
          <div
            className={`space-y-5 ${hasBlockingPolicies ? "pointer-events-none opacity-40 select-none" : ""}`}
            inert={hasBlockingPolicies || undefined}
          >
            <TooltipProvider delayDuration={0}>
              {menuSections.map((section) => {
                const headingId = `nav-section-${section.title.replace(/\W+/g, "-").toLowerCase()}`;
                return (
                  <div key={section.title}>
                    {showCollapsed ? (
                      <div className="h-px bg-border my-2" aria-hidden="true" />
                    ) : (
                      <h3 id={headingId} className="px-2 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                        {section.title}
                      </h3>
                    )}
                    <ul className="space-y-0.5" aria-labelledby={showCollapsed ? undefined : headingId} aria-label={showCollapsed ? section.title : undefined}>
                      {section.items.map((item) => {
                        if (item.access === false) return null;

                        const isActive = isItemActive(item);
                        const hasSubItems = !!item.subItems?.length;
                        const isExpanded = expandedMenus.includes(item.path);
                        const submenuId = `submenu-${item.path.replace(/\W+/g, "-")}`;
                        const itemClass = `
                          flex w-full items-center px-3 py-2.5 text-sm font-medium rounded-xl
                          transition-all duration-200 ease-out
                          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
                          ${isActive
                            ? "bg-primary text-primary-foreground shadow-md dark:shadow-[0_0_12px_rgba(59,130,246,0.25)]"
                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-[rgba(255,255,255,0.05)]"
                          }
                        `;
                        const badge = item.badge ? (
                          showCollapsed ? (
                            <span
                              className={`absolute -top-1.5 -right-1.5 h-3.5 min-w-3.5 px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${
                                item.badgeTone === "waiting" ? "bg-muted text-foreground border border-border" : "bg-error text-white"
                              }`}
                              aria-hidden="true"
                            >
                              {item.badge > 9 ? "9+" : item.badge}
                            </span>
                          ) : (
                            <span
                              className={`ml-auto h-5 min-w-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                                item.badgeTone === "waiting" ? "bg-muted text-muted-foreground border border-border" : "bg-error text-white"
                              }`}
                              aria-hidden="true"
                            >
                              {item.badge > 99 ? "99+" : item.badge}
                            </span>
                          )
                        ) : null;
                        const accessibleName = `${item.name}${item.badge ? `, ${item.badge} ${item.badgeLabel ?? "waiting"}` : ""}`;

                        return (
                          <li key={`${item.path}-${item.name}`}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                {hasSubItems ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleMenu(item.path)}
                                    className={`${itemClass} justify-between`}
                                    aria-expanded={isExpanded}
                                    aria-controls={submenuId}
                                    aria-label={showCollapsed ? accessibleName : undefined}
                                  >
                                    <span className="flex items-center">
                                      {getIcon(item.icon)}
                                      {!showCollapsed && <span className="ml-3">{item.name}</span>}
                                    </span>
                                    {!showCollapsed && (
                                      isExpanded
                                        ? <ChevronUp className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                                        : <ChevronDown className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                                    )}
                                  </button>
                                ) : (
                                  <Link
                                    href={item.path}
                                    className={itemClass}
                                    aria-current={isActive ? "page" : undefined}
                                    aria-label={showCollapsed || item.badge ? accessibleName : undefined}
                                  >
                                    <span className="relative flex-shrink-0" aria-hidden="true">
                                      {getIcon(item.icon)}
                                      {showCollapsed && badge}
                                    </span>
                                    {!showCollapsed && <span className="ml-3">{item.name}</span>}
                                    {!showCollapsed && badge}
                                  </Link>
                                )}
                              </TooltipTrigger>
                              {showCollapsed && (
                                <TooltipContent side="right" sideOffset={8}>
                                  {accessibleName}
                                </TooltipContent>
                              )}
                            </Tooltip>

                            {hasSubItems && isExpanded && !showCollapsed && (
                              <ul id={submenuId} className="ml-8 mt-1 space-y-0.5">
                                {item.subItems!.map((subItem) => {
                                  const subActive = pathname === subItem.path || activePath === subItem.path;
                                  return (
                                    <li key={subItem.path}>
                                      <Link
                                        href={subItem.path}
                                        className={`
                                          block px-3 py-1.5 text-sm rounded-lg transition-all duration-200 ease-out
                                          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
                                          ${subActive
                                            ? "bg-primary/10 text-primary font-medium border-l-2 border-primary dark:bg-[rgba(59,130,246,0.1)]"
                                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-[rgba(255,255,255,0.04)]"
                                          }
                                        `}
                                        aria-current={subActive ? "page" : undefined}
                                      >
                                        {subItem.name}
                                      </Link>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </TooltipProvider>
          </div>
        </nav>
      </aside>

      {isMobile && sidebarOpen && (
        <div
          className="fixed inset-0 z-header bg-black/60 backdrop-blur-sm animate-fade-in"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="sticky top-0 z-header">
          <Navbar
            toggleSidebar={toggleSidebar}
            isMobile={isMobile}
            pageTitle={currentPageTitle}
            sidebarOpen={sidebarOpen}
            menuSections={menuSections}
          />
        </div>

        <main id="main-content" className="flex-1 overflow-y-auto scrollbar-thin" tabIndex={-1}>
          {teamMemberId && <PolicyBanner teamMemberId={teamMemberId} />}
          {children}
        </main>
      </div>

      {teamMemberId && <PolicyComplianceModal teamMemberId={teamMemberId} onBlockingStatusChange={setHasBlockingPolicies} />}
    </div>
  );
}
