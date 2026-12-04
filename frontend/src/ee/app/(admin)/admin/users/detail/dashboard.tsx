import { useCallback, useMemo, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { useAdminBlocks } from "@/ee/hooks/queries/use-admin-access"
import { JourneyPanel, sameDeviceCount } from "@/ee/components/admin/journey/journey-panel"
import { useUserJourney } from "@/ee/components/admin/journey/api"
import { useFirstTouches } from "@/ee/components/admin/journey/source-api"
import { clarityRecordingsUrl, clarityVisitRecordingUrl } from "@/ee/components/admin/journey/format"
import { useUsersLinkage } from "@/ee/components/admin/users-linkage/use-users-linkage"
import "@/ee/components/admin/users-linkage/users-linkage.css"
import { hasCredits } from "@/lib/edition"
import { useUserOverview, useUserProfit, useUserPurchases } from "./api"
import { MONEY_TABS, TABS, tabOfHash, type TabId } from "./format"
import { UserHeader } from "./user-header"
import { ActionRow, HealthSection, MilestonesSection } from "./health-section"
import { GlanceCards } from "./glance-cards"
import { MessagesSection } from "./messages-section"
import { ProfitSection } from "./profit-section"
import { VisitsSection } from "./visits-section"
import { PaymentsPanel } from "./payments-panel"
import { AccessPanel, CreditsPanel, SignalsBlock, StoragePanel, TransactionsPanel } from "./tab-panels"

const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_ID as string | undefined

/** The latest of two moments, either of which may be missing. */
function latest(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return Date.parse(a) >= Date.parse(b) ? a : b
}

function scrollTo(id: string): void {
  document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" })
}

export interface DashboardProps {
  readonly user: AdminUser
  readonly payerMode: boolean
  readonly currentUserRole: string
  readonly currentUserId: string
  readonly onChanged: () => void
}

export function UserDashboard({ user, payerMode, currentUserRole, currentUserId, onChanged }: DashboardProps) {
  const navigate = useNavigate()
  const location = useLocation()
  // Money is Cloud's alone, and not this admin's business under a payer.
  const showMoney = hasCredits() && !payerMode
  const tabs = TABS.filter((t) => showMoney || !MONEY_TABS.has(t.id))
  const hashTab = tabOfHash(location.hash)
  const tab: TabId = tabs.some((t) => t.id === hashTab) ? hashTab : "all"
  const setTab = useCallback((next: TabId) => navigate({ hash: next === "all" ? "" : next }, { replace: true }), [navigate])

  const overview = useUserOverview(user.id)
  const journey = useUserJourney(user.id)
  const profitAll = useUserProfit(user.id, "all", showMoney)
  const purchases = useUserPurchases(user.id, showMoney)
  const touches = useFirstTouches([user.id], !payerMode)
  const { data: blocks } = useAdminBlocks()

  // The linked-account marks: only where the free signup grant exists, as on the Users page.
  const linkageOn = hasCredits() && !payerMode
  const { data: linkageData } = useUsersLinkage([user.id], linkageOn)
  const linkage = useMemo(() => {
    if (!linkageOn || !linkageData || linkageData.unavailable) return null
    const mark = linkageData.users[user.id]
    if (!mark?.signals) return null
    const cluster = mark.clusterId != null ? (linkageData.clusters.find((c) => c.id === mark.clusterId) ?? null) : null
    return { mark, cluster, partial: linkageData.partial }
  }, [linkageOn, linkageData, user.id])
  const sameDevice = sameDeviceCount(linkage?.mark ?? null)
  const showOnMap = linkageOn && linkageData && !linkageData.unavailable
    ? () => navigate(`/admin/users?map=${encodeURIComponent(user.email)}`)
    : undefined

  // The composer opens on a template; null is closed.
  const [composerTemplate, setComposerTemplate] = useState<string | null>(null)
  const scrollToMessages = useCallback(() => scrollTo("messages"), [])
  // A next action that names a tab is far above the tabs: open it and go there.
  const openTab = useCallback(
    (next: TabId) => {
      setTab(next)
      scrollTo("account-tools")
    },
    [setTab],
  )
  const openComposer = useCallback(
    (templateId: string) => {
      setComposerTemplate(templateId)
      scrollToMessages()
    },
    [scrollToMessages],
  )

  const jobsPath = overview.data?.jobs.adminJobsPath ?? null
  const recordingsUrl = clarityRecordingsUrl(CLARITY_PROJECT_ID, user.id)
  const lastSeenAt = latest(journey.data && !journey.data.unavailable ? journey.data.user.lastTouch?.at : null, overview.data?.jobs.allTime.lastAt)
  const blockedIds = new Set((blocks?.users ?? []).map((b) => b.userId))
  const quietIds = new Set((blocks?.quiet ?? []).map((q) => q.userId))
  const panelUser = { user, payerMode, adminUserId: currentUserId, onChanged }
  const show = (id: TabId) => tab === "all" || tab === id

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6 p-6">
      <UserHeader
        user={user}
        lastSeenAt={lastSeenAt}
        linkage={linkage}
        isBlocked={blockedIds.has(user.id)}
        isQuietStopped={quietIds.has(user.id)}
        consentStatus={overview.data?.consent.status}
        currentUserRole={currentUserRole}
        currentUserId={currentUserId}
        // The same gate as the Access tab's free-credit controls.
        showFreeCredits={showMoney}
        onChanged={onChanged}
        onOpenMessages={scrollToMessages}
      />
      <ActionRow
        jobsPath={jobsPath}
        recordingsUrl={recordingsUrl}
        stripeUrl={showMoney ? (purchases.data?.customer?.stripeUrl ?? null) : null}
        exportUserId={showMoney ? user.id : null}
        onMessage={() => openComposer("general_followup")}
      />

      <HealthSection overview={overview} onMessage={openComposer} onTab={openTab} />
      <MilestonesSection overview={overview} />
      <GlanceCards
        user={user}
        payerMode={payerMode}
        touch={touches.data ? (touches.data.users[user.id] ?? null) : payerMode ? null : undefined}
        touchesUnavailable={payerMode || touches.data?.unavailable === true}
        profitAll={showMoney ? profitAll.data : null}
        purchases={showMoney ? purchases.data : null}
        sameDevice={sameDevice}
        jobs={overview.data?.jobs.allTime}
        jobsPath={jobsPath}
        onShowCluster={showOnMap}
      />
      <MessagesSection
        userId={user.id}
        email={user.email}
        overview={overview}
        composerTemplate={composerTemplate}
        onCompose={openComposer}
        onClose={() => setComposerTemplate(null)}
      />
      {showMoney && <ProfitSection userId={user.id} />}
      <VisitsSection userId={user.id} jobsPath={jobsPath} recordingUrlFor={(visit) => clarityVisitRecordingUrl(CLARITY_PROJECT_ID, user.id, visit)} />
      <SignalsBlock linkage={linkage} onShowOnMap={showOnMap} />
      <div className="rounded-xl border-2 border-purple-500/60">
        <JourneyPanel userId={user.id} email={user.email} linkage={linkage?.mark ?? null} onShowOnMap={showOnMap ? () => showOnMap() : undefined} />
      </div>

      {/* The account's tools. Everything above stays in sight whichever tab is open. */}
      <div id="account-tools" role="tablist" aria-label="Account tools" className="flex flex-wrap gap-1 border-b">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${t.id === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {show("credits") && <CreditsPanel {...panelUser} />}
      {showMoney && show("payments") && <PaymentsPanel userId={user.id} />}
      {show("storage") && <StoragePanel user={user} onChanged={onChanged} />}
      {show("transactions") && <TransactionsPanel userId={user.id} jobsPath={jobsPath} />}
      {show("access") && (
        <AccessPanel
          user={user}
          isSuperAdmin={currentUserRole === "super_admin"}
          payerMode={payerMode}
          onChanged={onChanged}
          linkage={linkage}
          sameDevice={sameDevice}
          onShowOnMap={showOnMap}
        />
      )}
    </div>
  )
}
