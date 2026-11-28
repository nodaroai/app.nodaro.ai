import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SortHeader } from "@/components/ui/sort-header"
import {
  useAdminUsers,
  USER_SORT_DEFAULT_DIR,
  type SortDir,
  type UserSortBy,
} from "@/ee/hooks/queries/use-admin-queries"
import { useAdminBlocks } from "@/ee/hooks/queries/use-admin-access"
import { useAuth } from "@/hooks/use-auth"
import { hasCredits } from "@/lib/edition"
import { ClusterToolbar, ClusterToolbarSkeleton } from "@/ee/components/admin/users-linkage/cluster-toolbar"
import { ClusterDetailCard } from "@/ee/components/admin/users-linkage/cluster-detail-card"
import { useUsersLinkage } from "@/ee/components/admin/users-linkage/use-users-linkage"
import { sameTarget, visibleUsers } from "@/ee/components/admin/users-linkage/linkage-model"
import type { ActiveTarget, LinkageCluster } from "@/ee/components/admin/users-linkage/types"
import "@/ee/components/admin/users-linkage/users-linkage.css"
import { useFirstTouches, useJourneySources, useSourceMembers, type SignupRange } from "@/ee/components/admin/journey/source-api"
import { isUnknownSource } from "@/ee/components/admin/journey/sources"
import { FirstTouchFilter } from "@/ee/components/admin/journey/channel-badge"
import { FIRST_TOUCH_UNKNOWN } from "@/ee/components/admin/journey/channels"
import { UserRow, type RowLinkage } from "./user-row"
import { useDeploymentPayerMode } from "./user-admin-helpers"
import { MapFallback, ViewToggle, type UsersView } from "./view-toggle"
import { AtRiskButton } from "./at-risk-button"
import { SignupRangeFilter } from "./signup-range-filter"
import { ALL_TIME, type SignupPreset } from "./signup-range"
import { SourceBar } from "./source-bar"
import { SourceWorthTable } from "./source-worth-table"

// three.js and the map load only when the admin opens the map.
const UsersMapView = lazy(() => import("@/ee/components/admin/users-map/users-map-view"))

const VIEW_STORAGE_KEY = "nodaro-admin-users-view"
const DEFAULT_VIEW: UsersView = "map"
const PAGE_SIZE = 50

/** The view this browser last chose, else the map. */
function readStoredView(): UsersView {
  try {
    const stored = localStorage.getItem(VIEW_STORAGE_KEY)
    return stored === "table" || stored === "map" ? stored : DEFAULT_VIEW
  } catch {
    return DEFAULT_VIEW
  }
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function AdminUsersPage() {
  const { user: currentUser, role: currentUserRole } = useAuth()
  const { payerMode, ready: surfaceReady } = useDeploymentPayerMode()
  // The badge only: the expanded row reads each account's real state itself.
  const { data: blocks } = useAdminBlocks()
  const blockedIds = useMemo(() => new Set((blocks?.users ?? []).map((b) => b.userId)), [blocks])
  // Quietly stopped accounts wear a badge in the row and a held screen on the
  // map: the owner should not have to open each account to learn it.
  const quietIds = useMemo(() => new Set((blocks?.quiet ?? []).map((q) => q.userId)), [blocks])
  const [page, setPage] = useState(0)
  const [searchQuery, setSearchQuery] = useState("")
  // The search runs on the server over every user, so wait for a pause in
  // typing rather than querying on each keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])
  // The map opens first (owner's call, 2026-10-13); a switch is remembered on this browser.
  const [view, setViewRaw] = useState<UsersView>(() => readStoredView())
  const setView = useCallback((v: UsersView) => {
    setViewRaw(v)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, v)
    } catch {
      // Private mode or blocked storage: the choice lasts the page's life.
    }
  }, [])
  const navigate = useNavigate()
  const [sortBy, setSortBy] = useState<UserSortBy>("created_at")
  const [sortDir, setSortDir] = useState<SortDir>("desc")
  // The first-touch channel filter (browser-direct source only: the payer route has no such filter).
  const [firstTouch, setFirstTouchRaw] = useState("")
  // A source chip of "Where they came from" (a source key, backend touch-source.ts); it and the channel menu exclude each other.
  // A link from Site Analytics names a source and a sign-up start (`?source=<key>&from=<iso>`).
  const [linkParams] = useSearchParams()
  const linkedFrom = linkParams.get("from")
  const linkedRange: SignupRange | null =
    linkedFrom && Number.isFinite(Date.parse(linkedFrom)) ? { from: new Date(linkedFrom).toISOString(), to: null } : null
  const [sourceKey, setSourceKeyRaw] = useState<string | null>(() => linkParams.get("source"))
  const setFirstTouch = (value: string) => {
    setFirstTouchRaw(value)
    setSourceKeyRaw(null)
    setPage(0)
  }
  const setSourceKey = (key: string | null) => {
    setSourceKeyRaw(key)
    setFirstTouchRaw("")
    setPage(0)
  }
  // The sign-up range of the table and of the source counts.
  const [signupPreset, setSignupPreset] = useState<SignupPreset>(linkedRange ? "custom" : "all")
  const [signupRange, setSignupRange] = useState<SignupRange>(linkedRange ?? ALL_TIME)
  const pickSignupRange = (preset: SignupPreset, range: SignupRange) => {
    setSignupPreset(preset)
    setSignupRange(range)
    setPage(0)
  }
  // Sources live on the journey, read through the backend (browser-direct only: the payer route has none).
  const touchesOn = surfaceReady && !payerMode
  const sources = useJourneySources(signupRange, touchesOn)
  // An unknown chip is the channel filter's "before tracking"; any other source is a page of ids the server sorted.
  const serverSource = touchesOn && sourceKey !== null && !isUnknownSource(sourceKey) ? sourceKey : null
  const members = useSourceMembers(
    serverSource
      ? { key: serverSource, range: signupRange, search: debouncedSearch, sortBy, sortDir, page, pageSize: PAGE_SIZE }
      : null,
  )
  const effectiveFirstTouch = touchesOn && sourceKey !== null && isUnknownSource(sourceKey) ? FIRST_TOUCH_UNKNOWN : firstTouch
  // The source is decided here, not inside the hook: under a payer the rows
  // come from the service-role route (payer row omitted, credit columns
  // withheld), and until the surface has answered we fetch from neither —
  // `deploymentPayer` reads false while it loads, and acting on that default
  // would flash the wrong source at a deployment admin.
  const {
    data: users = [],
    isLoading: loading,
    isFetching,
    refetch: loadUsers,
  } = useAdminUsers(
    page,
    PAGE_SIZE,
    sortBy,
    sortDir,
    { viaRoute: payerMode, ready: surfaceReady },
    debouncedSearch,
    payerMode ? "" : effectiveFirstTouch,
    payerMode
      ? {}
      : { from: signupRange.from, to: signupRange.to, ids: serverSource ? (members.data?.ids ?? []) : null },
  )
  const membersPending = serverSource !== null && members.data === undefined

  // A direct link (`?user=<id>`, e.g. from "Signed in now") opens that person's page.
  const [searchParams] = useSearchParams()
  const linkedId = searchParams.get("user")
  // That person now has a page of their own: the link goes straight to it.
  useEffect(() => {
    if (linkedId) navigate(`/admin/users/${encodeURIComponent(linkedId)}`, { replace: true })
  }, [linkedId, navigate])
  // "Show on map" from the per-user dashboard (`?map=<email>`): the map opens
  // with the address in the search box, as a row's own "Show on map" does.
  const mapQuery = searchParams.get("map")
  useEffect(() => {
    if (!mapQuery) return
    setSearchQuery(mapQuery)
    setView("map")
  }, [mapQuery, setView])
  // While a source's ids load, the rows on screen belong to the last filter: show none.
  const shownUsers = membersPending ? [] : users
  const listedUsers = shownUsers

  // Linked-account marking. Only where the free signup grant exists (credits
  // on, nobody paying for everyone); and the page stays exactly as it was
  // until the marks are here and the clusters RPC exists on this database.
  // A cluster is selected by its KEY, never by its "#n": the number is a
  // position by size and moves when a cluster grows between refreshes.
  const [pointer, setPointer] = useState<ActiveTarget | null>(null)
  const [pinned, setPinned] = useState<ActiveTarget | null>(null)
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [selectedClusterKey, setSelectedClusterKey] = useState<string | null>(null)
  const linkageOn = hasCredits() && surfaceReady && !payerMode
  const markedIds = useMemo(() => users.map((u) => u.id), [users])
  const { data: linkageData } = useUsersLinkage(markedIds, linkageOn)
  // First touch (channel and source) and last touch of the rows on screen, from the journey (migrations 270, 795, 797).
  const { data: touchesData } = useFirstTouches(markedIds, touchesOn)
  const touches = touchesData?.users ?? {}
  const linkage = linkageOn && linkageData && !linkageData.unavailable ? linkageData : null
  // Once the marks have answered, the map stays offered: a search or a page
  // turn refetches them under a new key, and the open map must not unmount
  // while they reload.
  const [marksSeen, setMarksSeen] = useState(false)
  useEffect(() => {
    if (linkage) setMarksSeen(true)
  }, [linkage])
  // The marks arrive a few seconds after the rows (the cluster walk is the
  // slow read). Until then the page keeps the marked layout — the toolbar's
  // place, the Signals column, the wider main area — as skeletons, so nothing
  // jumps when they land. An unmarked answer (`unavailable`) collapses it.
  const linkageLoading = linkageOn && linkageData === undefined
  // "Show on map" from a table row: the map opens with the account's address
  // in the search box, which flies to it and lights its cluster (focusForQuery).
  // A hook, so it lives ABOVE the loading return below — placed after it, the
  // hook count changed once the rows arrived (React #310, staging 2026-10-13).
  const showOnMap = useMemo(
    () =>
      linkageOn && marksSeen
        ? (email: string) => {
            setSearchQuery(email)
            setView("map")
          }
        : undefined,
    [linkageOn, marksSeen, setView],
  )
  const markedLayout = linkage !== null || linkageLoading
  const marks = linkage?.users ?? {}
  const active = pointer ?? pinned
  const clusterById = useMemo(
    () => new Map<number, LinkageCluster>((linkage?.clusters ?? []).map((c) => [c.id, c])),
    [linkage],
  )
  const selectedCluster = linkage?.clusters.find((c) => c.key === selectedClusterKey) ?? null

  // What the admin was pointing at belongs to the rows that were on screen.
  const forgetPointer = () => {
    setPointer(null)
    setPinned(null)
  }

  const handleSort = (field: UserSortBy) => {
    if (field === sortBy) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setSortBy(field)
      setSortDir(USER_SORT_DEFAULT_DIR[field])
    }
    setPage(0)
    forgetPointer()
  }

  const turnPage = (delta: number) => {
    setPage((p) => p + delta)
    forgetPointer()
  }

  const filteredUsers = visibleUsers(listedUsers, marks, {
    onlyFlagged: linkage ? onlyFlagged : false,
    clusterId: selectedCluster ? selectedCluster.id : null,
  })
  const filtering = (linkage !== null && (onlyFlagged || selectedCluster !== null)) || firstTouch !== "" || sourceKey !== null || signupPreset !== "all"
  // The last column opens the per-user dashboard.
  const columnCount = payerMode ? 8 : markedLayout ? 12 : 11

  // A row opens the account's own dashboard page.
  const openUser = (userId: string) => navigate(`/admin/users/${encodeURIComponent(userId)}`)
  const togglePin = (target: ActiveTarget) => {
    setPinned((prev) => (prev && sameTarget(prev, target) ? null : target))
  }
  const selectCluster = (clusterKey: string) => {
    setSelectedClusterKey((prev) => (prev === clusterKey ? null : clusterKey))
  }
  const rowLinkage = (userId: string): RowLinkage | null => {
    if (!linkage) return null
    const mark = marks[userId]
    return {
      users: marks,
      mark,
      cluster: (mark?.clusterId != null && clusterById.get(mark.clusterId)) || null,
      partial: linkage.partial,
      pointer: active,
      onPoint: setPointer,
      onPin: togglePin,
    }
  }

  // `!surfaceReady` too: with the query disabled until the surface answers,
  // react-query reports isLoading false, and the table would flash "No users
  // found." at an admin who has users.
  if ((loading || !surfaceReady) && users.length === 0) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  // The map is a picture of the clusters, so it is offered only where the marks are.
  const mapOn = view === "map" && linkageOn && marksSeen
  const header = (
    <div className="flex items-center justify-between gap-4 mb-6">
      <h1 className="text-xl font-bold">Users</h1>
      <div className="flex items-center gap-3">
        {linkageOn && marksSeen && <ViewToggle view={view} onView={setView} />}
        {touchesOn && !mapOn && <FirstTouchFilter value={firstTouch} onChange={setFirstTouch} unknownValue={FIRST_TOUCH_UNKNOWN} />}
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Filter by email or name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8 pr-8 h-8 text-sm"
          />
          {isFetching && searchQuery.trim() && !mapOn && (
            <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
          )}
        </div>
      </div>
    </div>
  )

  if (mapOn) {
    return (
      <div className="p-6 mx-auto max-w-[1560px]">
        {header}
        <Suspense fallback={<MapFallback />}>
          <UsersMapView
            query={searchQuery}
            blockedIds={blockedIds}
            quietIds={quietIds}
            canAct={currentUserRole === "super_admin"}
            viewerId={currentUser?.id ?? ""}
          />
        </Suspense>
      </div>
    )
  }

  // "At risk of leaving" sits beside "Flagged only" when the cluster toolbar shows it, else in the filter row.
  const flaggedSwitchShown = linkage !== null && linkage.clusters.length > 0
  const sourceTotal = serverSource ? (members.data?.total ?? null) : null
  const lastPage = sourceTotal !== null ? (page + 1) * PAGE_SIZE >= sourceTotal : users.length < PAGE_SIZE

  return (
    // The full width of the main area (the admin sidebar folds to icons): the
    // table fits without scrolling sideways; anything wider scrolls in its box.
    <div className="p-6 w-full min-w-0">
      {header}

      {touchesOn && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <SignupRangeFilter preset={signupPreset} onChange={pickSignupRange} />
            {!flaggedSwitchShown && <AtRiskButton />}
          </div>
          <SourceBar data={sources.data} selectedKey={sourceKey} onSelect={setSourceKey} />
          <SourceWorthTable data={sources.data} />
        </>
      )}

      {!linkage && linkageLoading && <ClusterToolbarSkeleton />}
      {linkage && (
        <>
          <ClusterToolbar
            linkage={linkage}
            users={marks}
            active={active}
            onActive={setPointer}
            selectedKey={selectedCluster?.key ?? null}
            onSelect={selectCluster}
            onlyFlagged={onlyFlagged}
            onToggleFlagged={() => setOnlyFlagged((v) => !v)}
            pinned={pinned}
            onUnpin={() => setPinned(null)}
            besideFlagged={<AtRiskButton />}
          />
          {selectedCluster && (
            <ClusterDetailCard
              cluster={selectedCluster}
              onPage={users.filter((u) => marks[u.id]?.clusterId === selectedCluster.id).length}
              active={active}
              pinned={pinned}
              onActive={setPointer}
              onPin={togglePin}
              onClose={() => setSelectedClusterKey(null)}
              canAct={currentUserRole === "super_admin"}
              blockedIds={blockedIds}
              viewerId={currentUser?.id ?? ""}
              onChanged={() => void loadUsers()}
            />
          )}
        </>
      )}

      {/* overflow-x-auto, NOT overflow-hidden: the table is wider than the
          container on smaller viewports — hidden silently clipped the
          Role/Joined columns with no scrollbar. */}
      <div className="border rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            {payerMode ? (
              /* Under a payer the rows come from GET /v1/admin/users, which
                 orders by join date and takes no sort parameter — so these are
                 plain headers, not arrows that would do nothing when clicked.
                 The three allowance columns replace the four credit columns. */
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="text-left px-3 py-2 font-medium">Email</th>
                <th className="text-left px-3 py-2 font-medium">Name</th>
                <th className="text-left px-3 py-2 font-medium">Tier</th>
                <th className="text-right px-3 py-2 font-medium">Granted</th>
                <th className="text-right px-3 py-2 font-medium">Remaining</th>
                <th className="text-right px-3 py-2 font-medium">Spent</th>
                <th className="text-left px-3 py-2 font-medium">Signed up</th>
              </tr>
            ) : (
            <tr>
              <th className="w-8 px-2 py-2" />
              <SortHeader
                label="Email"
                field="email"
                active={sortBy === "email"}
                dir={sortDir}
                onSort={handleSort}
              />
              <th className="text-left px-3 py-2 font-medium">Name</th>
              <SortHeader
                label="Tier"
                field="tier"
                active={sortBy === "tier"}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortHeader
                label="Sub CR"
                field="subscription_credits"
                align="right"
                active={sortBy === "subscription_credits"}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortHeader
                label="Topup CR"
                field="topup_credits"
                align="right"
                active={sortBy === "topup_credits"}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortHeader
                label="Total"
                field="total_credits"
                align="right"
                active={sortBy === "total_credits"}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortHeader
                label="Daily Spent"
                field="daily_spent_credits"
                align="right"
                active={sortBy === "daily_spent_credits"}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortHeader
                label="Signed up"
                field="created_at"
                active={sortBy === "created_at"}
                dir={sortDir}
                onSort={handleSort}
              />
              <th className="text-left px-3 py-2 font-medium whitespace-nowrap">Source</th>
              <th className="text-left px-3 py-2 font-medium whitespace-nowrap">Last visit from</th>
              {markedLayout && <th className="text-left px-2 py-2 font-medium">Signals</th>}
            </tr>
            )}
          </thead>
          <tbody>
            {filteredUsers.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                onOpen={() => openUser(user.id)}
                onCreditsAdjusted={loadUsers}
                currentUserRole={currentUserRole}
                currentUserId={currentUser?.id ?? ""}
                isBlocked={blockedIds.has(user.id)}
                isQuietStopped={quietIds.has(user.id)}
                columnCount={columnCount}
                linkage={rowLinkage(user.id)}
                touch={payerMode ? undefined : (touches[user.id] ?? null)}
                signalsPending={linkageLoading && !linkage}
                onShowOnMap={showOnMap}
              />
            ))}
            {filteredUsers.length === 0 && (
              <tr>
                <td colSpan={columnCount} className="px-3 py-8 text-center text-muted-foreground">
                  {membersPending
                    ? "Finding the users from this source…"
                    : debouncedSearch
                    ? "No users match your search."
                    : filtering
                      ? "No users match your filter."
                      : "No users found."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {linkage && linkage.clusters.length > 0 && (
        <p className="mt-2.5 text-xs text-muted-foreground">
          Each cluster has a number; the colour is its size tier. Click a cluster to filter the table and see its
          shared keys. Point at a cluster, a flagged row or a key to see every account sharing that device, browser
          profile or network; click a key to keep it lit. Open a row for the details.
        </p>
      )}

      <div className="flex gap-2 mt-4">
        <Button
          variant="outline"
          size="sm"
          disabled={page === 0}
          onClick={() => turnPage(-1)}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={lastPage}
          onClick={() => turnPage(1)}
        >
          Next
        </Button>
      </div>
    </div>
  )
}
