import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, Outlet } from "react-router-dom"
import { useGalleryReportCount } from "@/hooks/queries/use-gallery-queries"
import { useQuery } from "@tanstack/react-query"
import { listHeldJobs } from "@/ee/lib/review-api"
import { ProviderAlertsBanner } from "@/ee/components/admin/provider-alerts-banner"
import { useProviderDetailsShown } from "@/ee/components/admin/provider-detail-page"
import { useT } from "@/lib/i18n"
import type { MessageKey } from "@/lib/i18n/en"
import {
  BarChart3,
  Users,
  Lightbulb,
  Ban,
  Briefcase,
  Activity,
  Gauge,
  ArrowLeft,
  LogOut,
  Settings,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Bell,
  Cpu,
  CreditCard,
  BrainCircuit,
  DollarSign,
  Flag,
  AppWindow,
  Scale,
  HeartPulse,
  AlertTriangle,
  ShieldCheck,
  ScanEye,
  Gift,
  Wallet,
  Server,
  PlayCircle,
  Sliders,
  FolderTree,
  Puzzle,
  GraduationCap,
  Blocks,
  Building2,
  Inbox,
  ToggleRight,
  ShieldAlert,
  ShieldBan,
  LayoutTemplate,
  TrendingUp,
  Clapperboard,
  PanelTop,
  Radar,
  Gavel,
  Receipt,
  OctagonAlert,
  Route,
  Filter,
  CalendarDays,
  ChartNoAxesCombined,
  PanelsTopLeft,
  type LucideIcon,
} from "lucide-react"
import { useAdminComplaintCount } from "@/ee/hooks/queries/use-admin-complaints-queries"
import { useAdminPanels } from "@/ee/hooks/queries/use-admin-panels"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { panelTitleOf } from "@/ee/lib/admin-panels-api"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useAuth } from "@/hooks/use-auth"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { hasCredits, hasOrganizations, isCloud, isFeatureEnabled } from "@/lib/edition"

const STORAGE_KEY = "nodaro-admin-sidebar-collapsed"

const ADMIN_NAV = [
  { href: "/admin", label: "Dashboard", icon: BarChart3 },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/blocks", label: "Blocks", icon: Ban },
  // Beside Users and Blocks, where an admin deciding about one account looks
  // (low in this long list it was out of sight without scrolling).
  ...(hasCredits() ? [{ href: "/admin/free-grants", label: "Free Grants", icon: Gift }] : []),
  ...(hasCredits() ? [{ href: "/admin/payment-checks", label: "Payment checks", icon: CreditCard }] : []),
  ...(hasOrganizations() ? [{ href: "/admin/organizations", label: "Organizations", icon: Building2 }] : []),
  { href: "/admin/jobs", label: "Jobs", icon: Briefcase },
  { href: "/admin/usage", label: "Usage", icon: Activity },
  { href: "/admin/live-usage", label: "Live usage", icon: Gauge },
  { href: "/admin/site-analytics", label: "Site Analytics", icon: TrendingUp },
  { href: "/admin/journey-funnel", label: "Funnel", icon: Filter },
  ...(hasCredits() ? [{ href: "/admin/numbers", label: "Numbers", icon: ChartNoAxesCombined }] : []),
  ...(hasCredits() ? [{ href: "/admin/weekly", label: "Weekly summary", icon: CalendarDays }] : []),
  ...(isCloud() ? [{ href: "/admin/header-versions", label: "Header versions", icon: PanelTop }] : []),
  { href: "/admin/alerts", label: "Alerts", icon: Bell },
  { href: "/admin/models", label: "Models", icon: Cpu },
  // Right after Models, named in the panels' language and marked new, as its approved drawing has it (6 December 2026).
  ...(hasCredits() ? [{ href: "/admin/pricing-page", label: "Pricing page", words: { en: "Pricing page", he: "דף המחירים" }, isNew: true, icon: DollarSign }] : []),
  { href: "/admin/node-defaults", label: "Node Defaults", icon: Sliders },
  { href: "/admin/availability", label: "Availability", icon: ToggleRight },
  { href: "/admin/llm-models", label: "LLM Models", icon: BrainCircuit },
  { href: "/admin/miniapps", label: "MiniApps", icon: AppWindow },
  { href: "/admin/client-apps", label: "Client Apps", icon: Blocks },
  { href: "/admin/reports", label: "Reports", icon: Flag },
  { href: "/admin/gallery-moderation", label: "Gallery Moderation", labelKey: "galleryModeration.navLabel" as MessageKey, icon: ShieldBan },
  // Translated entries: the pages behind them are `useT()` admin surfaces,
  // so their nav labels follow the same dictionary. Unconditional —
  // there is no admin `NavKey` and `nav.hide`'s vocabulary is the END-USER
  // nav; the whole /admin block is already edition-gated by hasAdmin().
  { href: "/admin/provider-safety", label: "Provider Safety", icon: ShieldCheck },
  { href: "/admin/content-check", label: "Content Check", words: { en: "Content Check", he: "בדיקת תוכן" }, isNew: true, icon: ScanEye },
  ...(hasCredits() ? [{ href: "/admin/video-route", label: "Video Route", icon: Route }] : []),
  { href: "/admin/review", label: "Content Review", labelKey: "adminReview.navLabel" as MessageKey, icon: ShieldAlert },
  { href: "/admin/pricing", label: "Pricing", icon: DollarSign },
  { href: "/admin/credit-audit", label: "Credit Audit", icon: Scale },
  { href: "/admin/credit-anomalies", label: "Credit Anomalies", icon: AlertTriangle },
  { href: "/admin/picker-gaps", label: "Picker Gaps", icon: Puzzle },
  ...(hasCredits() ? [{ href: "/admin/copilot-gaps", label: "Copilot Gaps", icon: GraduationCap }] : []),
  ...(hasCredits() ? [{ href: "/admin/agent-suggestions", label: "Suggestions from agents", words: { en: "Suggestions from agents", he: "הצעות מסוכנים" }, isNew: true, icon: Lightbulb }] : []),
  { href: "/admin/app-reports", label: "App Reports", icon: Inbox },
  { href: "/admin/complaints", label: "Complaints", icon: Gavel },
  { href: "/admin/kie-credits", label: "KIE Credits", icon: Wallet },
  ...(hasCredits() ? [{ href: "/admin/hosted-deployments", label: "Hosted Deployments", icon: Server }] : []),
  { href: "/admin/subscriptions", label: "Subscriptions", icon: HeartPulse },
  { href: "/admin/stuck-pipelines", label: "Stuck Pipelines", icon: AlertTriangle },
  { href: "/admin/templates", label: "Templates", icon: LayoutTemplate },
  ...(hasCredits() ? [{ href: "/admin/trends", label: "Trends", icon: TrendingUp }] : []),
  ...(hasCredits() ? [{ href: "/admin/trend-radar", label: "Trend Radar", icon: Radar }] : []),
  ...(hasCredits() ? [{ href: "/admin/video-remake", label: "Video Remake", icon: Clapperboard }] : []),
  ...(hasCredits() ? [{ href: "/admin/motion-price-check", label: "Video Remake price check", icon: Receipt }] : []),
  ...(hasCredits() ? [{ href: "/admin/remake-faults", label: "Video Remake faults", icon: OctagonAlert }] : []),
  { href: "/admin/tutorial-categories", label: "Tutorial Categories", icon: FolderTree },
  { href: "/admin/tutorials", label: "Tutorials", icon: PlayCircle },
  { href: "/admin/settings", label: "Settings", icon: Settings },
] as const

/**
 * The held-review queue depth, for the nav badge.
 *
 * Not decoration: a review queue nobody looks at holds the requester's credits
 * (on a hosted instance, the payer's balance) for as long as it is ignored, and
 * this number is the only notification the product has — there is no push
 * channel in the repo. The key sits under the page's own `["admin","review"]`
 * prefix so resolving a job refreshes the badge with no extra wiring.
 */
function useHeldJobCount(enabled: boolean): number {
  const { data } = useQuery({
    queryKey: ["admin", "review", "count"],
    queryFn: () => listHeldJobs({ pageSize: 1 }).then((page) => page.total),
    enabled,
    // A deployment with no policy registered answers 0 forever; a failure must
    // not retry-storm the admin chrome on every page.
    retry: false,
    refetchInterval: 60_000,
    staleTime: 30_000,
  })
  return data ?? 0
}

/** The company's money and customers: not shown where a deployment pays for everybody, as on the Users page. */
const COMPANY_NUMBERS: ReadonlySet<string> = new Set(["/admin/numbers", "/admin/weekly"])

/**
 * The pages whose every figure names a provider, what it cost or the routing between providers: listed only once the
 * deployment is known to show its provider details (`useProviderDetailsShown`), so never where it hides them, since
 * the server serves none of them there, and not for a moment while that is still unknown.
 */
const PROVIDER_DETAIL_PAGES: ReadonlySet<string> = new Set([
  "/admin/video-route",
  "/admin/kie-credits",
  "/admin/credit-audit",
  "/admin/motion-price-check",
  "/admin/provider-safety",
  "/admin/credit-anomalies",
])

interface AdminNavItem {
  readonly href: string
  readonly label: string
  readonly labelKey?: MessageKey
  /** A label in the panels' language (`usePanelLanguage`), as a plugin panel's title is. */
  readonly words?: { readonly en: string; readonly he: string }
  /** Marked new beside its label. */
  readonly isNew?: boolean
  readonly icon: LucideIcon
}

const NEW_WORDS = { en: "New", he: "חדש" } as const

/**
 * The panels the server's plugins declare (GET /v1/admin/panels), one entry
 * each after the fixed ones, titled in the language chosen on the panel pages.
 * None where the server lists none (or has no such route).
 */
function usePluginPanelNav(enabled: boolean): readonly AdminNavItem[] {
  const { data: panels = [] } = useAdminPanels(enabled)
  const [lang] = usePanelLanguage()
  return panels.map((panel) => ({ href: `/admin/panels/${panel.id}`, label: panelTitleOf(panel, lang), ...(panel.isNew === true ? { isNew: true } : {}), icon: PanelsTopLeft }))
}

export default function AdminLayout() {
  const { surface } = useBillingSurface()
  const providerDetailsHidden = useProviderDetailsHidden()
  const providerDetailsShown = useProviderDetailsShown()
  const location = useLocation()
  const pathname = location.pathname
  const navigate = useNavigate()
  const { user, isAdmin, loading, roleLoaded, signOut } = useAuth()
  const panelNav = usePluginPanelNav(Boolean(user?.id) && isAdmin)
  const [panelLang] = usePanelLanguage()
  const leftOut = (href: string): boolean =>
    (surface.deploymentPayer === true && COMPANY_NUMBERS.has(href)) || (!providerDetailsShown && PROVIDER_DETAIL_PAGES.has(href))
  const fixedNav: readonly AdminNavItem[] = ADMIN_NAV.filter((item) => !leftOut(item.href))
  const nav: readonly AdminNavItem[] = [...fixedNav, ...panelNav]
  const [checked, setChecked] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const { data: pendingReportsCount = 0 } = useGalleryReportCount()
  const t = useT()
  const pendingReviewCount = useHeldJobCount(Boolean(user?.id) && isAdmin)
  const { data: openComplaintsCount = 0 } = useAdminComplaintCount(Boolean(user?.id) && isAdmin)

  // Load collapsed state from localStorage on mount
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored !== null) {
      setCollapsed(stored === "true")
    }
    setMounted(true)
  }, [])

  // Every admin page names people, so a session recording shows none of it: the
  // frame is masked below, and here the dialogs and menus that open outside it.
  useEffect(() => {
    document.body.setAttribute("data-clarity-mask", "true")
    return () => document.body.removeAttribute("data-clarity-mask")
  }, [])

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [pathname])

  // Escape closes the mobile menu, as a press on its backdrop does.
  useEffect(() => {
    if (!mobileMenuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [mobileMenuOpen])

  useEffect(() => {
    if (loading) return
    if (!user) {
      navigate("/projects", { replace: true })
      return
    }
    // Wait for role to be fetched before making admin decision
    if (!roleLoaded) return
    if (!isFeatureEnabled("adminPanel") || !isAdmin) {
      navigate("/projects", { replace: true })
    } else {
      setChecked(true)
    }
  }, [user, isAdmin, loading, roleLoaded, navigate])

  const toggleCollapsed = () => {
    const newValue = !collapsed
    setCollapsed(newValue)
    localStorage.setItem(STORAGE_KEY, String(newValue))
  }

  if (!checked || !mounted) {
    return (
      <div className="flex justify-center items-center h-screen bg-background">
        <div className="animate-spin h-6 w-6 border-2 border-[#ff0073] border-t-transparent rounded-full" />
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={0}>
      <div className="flex h-screen overflow-hidden bg-background" data-clarity-mask="true">
        {/* Mobile overlay */}
        {mobileMenuOpen && (
          <div
            role="presentation"
            className="fixed inset-0 z-30 bg-black/50 md:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Sidebar */}
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-40 flex flex-col border-r transition-all duration-300 ease-in-out md:static",
            // Theme-aware background
            "bg-white dark:bg-zinc-950",
            // Theme-aware border
            "border-zinc-200 dark:border-zinc-800",
            collapsed ? "w-14" : "w-56",
            mobileMenuOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
          )}
        >
          {/* Header */}
          <div className="flex items-center h-14 px-3 border-b border-zinc-200 dark:border-zinc-800">
            <div className={cn("flex items-center gap-2", collapsed ? "justify-center w-full" : "")}>
              {collapsed ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link to="/projects">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </Button>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="bg-white text-zinc-900 border-zinc-200 dark:bg-zinc-800 dark:text-white dark:border-zinc-700">
                    Back to Projects
                  </TooltipContent>
                </Tooltip>
              ) : (
                <>
                  <Link to="/projects">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                  </Link>
                  <span className="text-lg font-bold text-primary-ink">Admin</span>
                </>
              )}
            </div>
            {/* Mobile close button */}
            {!collapsed && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 ml-auto md:hidden text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>

          {/* Navigation */}
          <nav className="flex-1 min-h-0 overflow-y-auto px-2 py-3 flex flex-col gap-1">
            {nav.map((item) => {
              // A page and its child pages; never a sibling whose address merely
              // starts the same (one panel's id a prefix of another's).
              const isActive =
                item.href === "/admin"
                  ? pathname === "/admin"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`)

              const isReportsItem = item.href === "/admin/reports"
              const isReviewItem = item.href === "/admin/review"
              const isComplaintsItem = item.href === "/admin/complaints"
              const badgeCount = isReportsItem
                ? pendingReportsCount
                : isReviewItem
                  ? pendingReviewCount
                  : isComplaintsItem
                    ? openComplaintsCount
                    : 0
              const showBadge = badgeCount > 0
              // The rest of this nav is hardcoded English; the review entry is
              // translated because the page behind it is.
              const labelKey = (item as { labelKey?: MessageKey }).labelKey
              const words = (item as { words?: AdminNavItem["words"] }).words
              const isNew = (item as { isNew?: boolean }).isNew === true
              const label = labelKey ? t(labelKey) : words ? words[panelLang] : item.label

              const linkContent = (
                <Link
                  key={item.href}
                  to={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-all duration-200",
                    collapsed ? "justify-center px-0" : "",
                    isActive
                      ? "bg-pink-50 dark:bg-[#ff0073]/10 text-primary-ink border-l-2 border-[#ff0073] -ml-0.5 pl-[10px]"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-white",
                  )}
                >
                  <span className="relative flex-shrink-0">
                    <item.icon className={cn("h-5 w-5", isActive && "text-primary-ink")} />
                    {showBadge && collapsed && (
                      <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-[#ff0073]" />
                    )}
                  </span>
                  {!collapsed && (
                    <>
                      {/* A panel's title may be Hebrew. */}
                      <span dir="auto">{label}</span>
                      {isNew && (
                        <span dir="auto" className="ml-auto rounded-full bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white">
                          {NEW_WORDS[panelLang]}
                        </span>
                      )}
                      {showBadge && (
                        <span className="ml-auto px-1.5 py-0.5 text-xs font-medium bg-cta text-white rounded-full">
                          {badgeCount}
                        </span>
                      )}
                    </>
                  )}
                </Link>
              )

              if (collapsed) {
                return (
                  <Tooltip key={item.href}>
                    <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
                    <TooltipContent side="right" className="bg-white text-zinc-900 border-zinc-200 dark:bg-zinc-800 dark:text-white dark:border-zinc-700">
                      {label}
                    </TooltipContent>
                  </Tooltip>
                )
              }

              return <div key={item.href}>{linkContent}</div>
            })}
          </nav>

          {/* Bottom section */}
          <div className="px-2 py-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
            {/* Collapse toggle */}
            <div className="hidden md:block">
              {collapsed ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full h-9 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                      onClick={toggleCollapsed}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="bg-white text-zinc-900 border-zinc-200 dark:bg-zinc-800 dark:text-white dark:border-zinc-700">
                    Expand sidebar
                  </TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full h-9 justify-start gap-3 px-3 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                  onClick={toggleCollapsed}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span className="text-sm">Collapse</span>
                </Button>
              )}
            </div>

            {/* User info */}
            {user && (
              <div
                className={cn(
                  "flex items-center gap-2",
                  collapsed ? "justify-center" : "justify-between",
                )}
              >
                {collapsed ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-9 w-9 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
                        onClick={signOut}
                      >
                        <div className="h-6 w-6 rounded-full bg-[#ff0073]/20 flex items-center justify-center text-primary-ink text-xs font-medium">
                          {user.email?.[0]?.toUpperCase() || "U"}
                        </div>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="bg-white text-zinc-900 border-zinc-200 dark:bg-zinc-800 dark:text-white dark:border-zinc-700">
                      <div className="text-xs">{user.email}</div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">Click to sign out</div>
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <>
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-6 w-6 rounded-full bg-[#ff0073]/20 flex items-center justify-center text-primary-ink text-xs font-medium flex-shrink-0">
                        {user.email?.[0]?.toUpperCase() || "U"}
                      </div>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{user.email}</span>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 flex-shrink-0"
                          onClick={signOut}
                        >
                          <LogOut className="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="bg-white text-zinc-900 border-zinc-200 dark:bg-zinc-800 dark:text-white dark:border-zinc-700">
                        Sign out
                      </TooltipContent>
                    </Tooltip>
                  </>
                )}
              </div>
            )}

            {/* Theme toggle */}
            {collapsed ? (
              <div className="flex justify-center">
                <ThemeToggle />
              </div>
            ) : (
              <ThemeToggle />
            )}
          </div>
        </aside>

        {/* Main content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Mobile header */}
          <header className="flex items-center gap-3 px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 md:hidden">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="text-sm font-bold text-primary-ink">Admin</span>
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          </header>
          <main className="flex-1 overflow-auto">
            {/* The alerts name provider accounts: asked for only once the deployment is known to show them. */}
            {!providerDetailsHidden && (
              <ProviderAlertsBanner enabled={Boolean(user?.id) && isAdmin && hasCredits() && providerDetailsShown} />
            )}
            <Outlet />
          </main>
        </div>
      </div>
    </TooltipProvider>
  )
}
