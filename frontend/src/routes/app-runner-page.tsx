import { useEffect, useCallback, type ReactNode } from "react"
import { listingCeilingCredits } from "@/lib/listing-price"
import { appRunListedPrice } from "@/lib/run-price"
import { setEditPlanPerMinute } from "@/lib/edit-plan-modes"
import { useParams, useSearchParams, Link } from "react-router-dom"
import { Loader2, Clock, MoreVertical, Trash2, Link as LinkIcon } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { useSurfaceAvailabilityLoader } from "@/hooks/use-surface-availability-loader"
import { useIsMobile } from "@/hooks/use-is-mobile"
import { useAppRunnerStore } from "@/hooks/use-app-runner-store"
import { usePresentationStore } from "@/hooks/use-presentation-store"
import { PresentationView } from "@/components/presentation/presentation-view"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { DEFAULT_PRESENTATION_SETTINGS, type PresentationSettings } from "@/hooks/use-workflow-store"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { useRunSlots, AppRunnerLayout, RunsSidebar, MobileAppShell, ResumeRunDialog, ORIGINAL_SLOT_ID } from "@/components/app-runner"
import { updateAppRunInputs } from "@/lib/api"
import { AppRenderReviewProvider } from "@/components/render/app-render-review"
import { resolveViewMode } from "@/components/presentation/resolve-view-mode"
import { useT } from "@/lib/i18n"
import { useDocumentTitle } from "@/components/layout/page-title"
import { readLeftOutChoices } from "@nodaro/render-rules"

export default function AppRunnerPage() {
  const t = useT()
  const { slug } = useParams<{ slug: string }>()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  // What this install runs, as the editor reads it: the live estimate prices a
  // node the way the run takes it (a mode this install cannot run is not quoted).
  useSurfaceAvailabilityLoader()

  // Deep-linking query params
  const initialRunId = searchParams.get("run") ?? undefined
  const initialSidebar = searchParams.get("sidebar") as "open" | "closed" | null

  // App runner store
  const loadApp = useAppRunnerStore((s) => s.loadApp)
  const app = useAppRunnerStore((s) => s.app)
  const errorMessage = useAppRunnerStore((s) => s.errorMessage)
  const cancel = useAppRunnerStore((s) => s.cancel)
  const reset = useAppRunnerStore((s) => s.reset)
  useDocumentTitle(app?.name ?? null)

  // Load app on mount — don't wait for auth (app is public)
  useEffect(() => {
    if (slug) loadApp(slug)
    return () => { reset() }
  }, [slug, loadApp, reset])

  // Clear presentation store immediately on slug change (before new app loads)
  // This prevents stale images/text from the previous app showing during the fetch
  useEffect(() => {
    usePresentationStore.setState({
      nodes: [],
      edges: [],
      inputValues: {},
      listedPrice: null,
      leftOutChoices: null,
      nodeStates: {},
      executionId: null,
      executionStatus: "idle",
      completedNodes: 0,
      totalNodes: 0,
      errorMessage: null,
    })
  }, [slug])

  // Seed presentation store when app loads (structural data only —
  // nodeStates + executionStatus are managed by the auto-select in useRunSlots)
  useEffect(() => {
    if (!app) return
    const snapshotSettings = (app.snapshotSettings ?? {}) as Record<string, unknown>
    const presentationSettings = (snapshotSettings.presentationSettings ?? DEFAULT_PRESENTATION_SETTINGS) as PresentationSettings
    // Before the nodes land, so the first live estimate prices Edit Plan the
    // way the run reserves it (per started minute or the step; review round F1).
    setEditPlanPerMinute(app.editPlanPerMinute)
    usePresentationStore.setState({
      workflowId: app.workflowId,
      workflowName: app.name,
      nodes: app.snapshotNodes as WorkflowNode[],
      edges: app.snapshotEdges as WorkflowEdge[],
      isOwner: false,
      // The figure that never under-quotes before the live estimate is in: a
      // per-minute listing at the longest recording (decided 2026-10-07).
      // Never below what a run can cost: the "up to" when the app's user has pricier choices.
      estimatedCost: listingCeilingCredits(Math.max(app.estimatedCredits ?? 0, app.maxEstimatedCredits ?? 0), Math.max(app.perMinuteCredits ?? 0, app.maxPerMinuteCredits ?? 0)),
      // The listing holds a metered LLM estimate (Task 12 / R47): the seeded figure reads `≈N`.
      estimatedCostIsEstimate: app.estimatedCreditsIsEstimate === true,
      // The Run button lists the app run alone, its Render final part left out (review round F4).
      listedPrice: appRunListedPrice(app),
      // The choices the app left out at publish: its cards do not offer them.
      leftOutChoices: readLeftOutChoices(snapshotSettings),
      presentationSettings,
    })
  }, [app])

  // Run slots hook — all slot state, CRUD, DB sync
  const runSlots = useRunSlots({ slug, user, persistRuns: !!user, initialRunId, initialSidebar })

  const isMobile = useIsMobile()

  // Persist hidden output cards to the backend when the user hides/unhides them
  const handleHiddenNodesChange = useCallback((nodeIds: string[]) => {
    const activeId = runSlots.activeSlotId
    if (activeId && activeId !== ORIGINAL_SLOT_ID && slug) {
      updateAppRunInputs(slug, activeId, undefined, undefined, nodeIds).catch(() => {})
    }
  }, [runSlots.activeSlotId, slug])

  // Persist edited node states (from media edit) to the backend. The run's
  // edits are one column the PATCH replaces whole, so the store merges this
  // edit into the run's known edits and writes the merged whole.
  const handleNodeStatesChange = useCallback((editedNodeStates: Record<string, unknown>) => {
    const activeId = runSlots.activeSlotId
    if (activeId && activeId !== ORIGINAL_SLOT_ID && slug) {
      useAppRunnerStore.getState().saveRunEdits(activeId, editedNodeStates).catch(() => {})
    }
  }, [runSlots.activeSlotId, slug])

  // Loading / error states — show spinner until app is loaded (no blank flash)
  if (errorMessage && !app) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-background">
        <div className="text-center max-w-md">
          <h1 className="text-2xl font-bold mb-2">{t("runner.appNotFound")}</h1>
          <p className="text-muted-foreground mb-4">{errorMessage}</p>
          <Link to="/projects" className="text-primary-ink hover:underline">
            {t("present.goToDashboard")}
          </Link>
        </div>
      </div>
    )
  }

  if (!app) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  // In chat mode the thread IS the run history, so the runs sidebar is redundant.
  const appSnapshotSettings = (app.snapshotSettings ?? {}) as Record<string, unknown>
  const appPresentationSettings = (appSnapshotSettings.presentationSettings ?? DEFAULT_PRESENTATION_SETTINGS) as PresentationSettings
  const isChatMode = resolveViewMode(appPresentationSettings, searchParams.get("view"), true) === "chat"

  const deleteDialog = (
    <Dialog open={runSlots.deleteConfirmSlotId !== null} onOpenChange={(open) => { if (!open) runSlots.setDeleteConfirmSlotId(null) }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("runner.moveToArchive")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("runner.archiveDescPre")}{t("common.fragmentGap")}<Link to="/archived-runs" className="underline">{t("runner.archivedRuns")}</Link>{t("common.sentenceEnd")}
        </p>
        <DialogFooter className="flex gap-2 sm:justify-end">
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the confirmation the user's Delete opened; Cancel is the safe first focus */}
          <Button variant="outline" onClick={() => runSlots.setDeleteConfirmSlotId(null)} autoFocus>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" onClick={runSlots.handleConfirmDelete}>
            {t("runner.moveToArchive")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  // Retry of a failed run: always confirmed, naming the steps that run again and their price.
  const resumeDialog = (
    <ResumeRunDialog
      state={runSlots.resumeDialog}
      onConfirm={() => void runSlots.confirmResume()}
      onStartOver={runSlots.handleStartOver}
      onCancel={runSlots.closeResumeDialog}
    />
  )

  // Render final in the app runner: the run on show's render cards carry it,
  // and the cards of the nodes that waited for it say so.
  const reviewRunId = runSlots.activeSlotId && runSlots.activeSlotId !== ORIGINAL_SLOT_ID ? runSlots.activeSlotId : null
  const withReview = (children: ReactNode) => (
    <AppRenderReviewProvider
      runId={reviewRunId}
      executionId={runSlots.activeSlot?.executionId ?? null}
      inputValues={runSlots.activeSlot?.inputValues ?? null}
      finalExecution={runSlots.activeSlot?.finalExecution ?? null}
    >
      {children}
    </AppRenderReviewProvider>
  )

  if (isMobile) {
    return (
      <>
        {withReview(
          <MobileAppShell
            app={app}
            user={user ?? null}
            runSlots={runSlots}
            cancel={cancel}
            initialRunId={initialRunId}
          />,
        )}
        {deleteDialog}
        {resumeDialog}
      </>
    )
  }

  return (
    <AppRunnerLayout
      showHistory={runSlots.showHistory && !!user && !isChatMode}
      collapsed={runSlots.sidebarCollapsed}
      onCloseHistory={() => runSlots.setShowHistory(false)}
      sidebar={user && !isChatMode ? (
        <RunsSidebar
          slots={runSlots.slots}
          activeSlotId={runSlots.activeSlotId}
          onSelectSlot={runSlots.handleSelectSlot}
          onCreateNew={runSlots.handleCreateNew}
          onDuplicateSlot={runSlots.handleDuplicateSlot}
          onDeleteSlot={runSlots.handleRequestDelete}
          onRenameSlot={runSlots.handleRenameSlot}
          onClose={runSlots.handleCloseSidebar}
          collapsed={runSlots.sidebarCollapsed}
          isLoadingRuns={runSlots.isLoadingRuns}
          versions={runSlots.versions}
          selectedVersion={runSlots.selectedVersion}
          onSelectVersion={runSlots.setSelectedVersion}
          latestVersion={runSlots.latestVersion}
        />
      ) : null}
    >
      {runSlots.isLoadingRun ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3 px-8 py-6 rounded-2xl bg-card/60 backdrop-blur-md border border-border/50 shadow-lg">
            <Loader2 className="h-6 w-6 animate-spin text-primary-ink" />
            <span className="text-sm text-muted-foreground">{t("runner.loadingRun")}</span>
          </div>
        </div>
      ) : withReview(
        <PresentationView
          mode="fullscreen"
          isOwner={false}
          onCancel={cancel}
          runSlots={runSlots}
          onNewRun={user ? runSlots.handleHeaderAction : undefined}
          newRunAction={runSlots.newRunAction}
          inputsReadOnly={runSlots.inputsReadOnlyValue}
          suppressOutputFallback={(runSlots.activeSlotId !== null && runSlots.activeSlotId !== ORIGINAL_SLOT_ID) || !!initialRunId}
          showFullscreenToggle
          onHiddenNodesChange={handleHiddenNodesChange}
          onNodeStatesChange={handleNodeStatesChange}
          headerLeft={
            user && !runSlots.showHistory && !isChatMode ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => runSlots.setShowHistory(true)}
                className="h-8 border-border bg-card/80 backdrop-blur-sm text-muted-foreground hover:text-foreground hover:bg-muted touch-manipulation shrink-0 md:hidden"
              >
                <Clock className="h-4 w-4 me-1" />
                {t("runner.runs")}
              </Button>
            ) : null
          }
          headerActions={
            user && runSlots.activeSlotId && runSlots.activeSlotId !== ORIGINAL_SLOT_ID ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                    aria-label={t("runner.runActions")}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      const url = new URL(window.location.href)
                      url.searchParams.set("run", runSlots.activeSlotId!)
                      navigator.clipboard.writeText(url.toString()).then(
                        () => toast.success(t("runner.linkCopied")),
                        () => toast.error(t("runner.failedCopyLink")),
                      )
                    }}
                  >
                    <LinkIcon className="h-4 w-4 me-2" />
                    {t("runner.copyLinkToRun")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => runSlots.handleRequestDelete(runSlots.activeSlotId!)}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-4 w-4 me-2" />
                    {t("runner.moveToArchive")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null
          }
        />,
      )}
      {deleteDialog}
      {resumeDialog}
    </AppRunnerLayout>
  )
}
