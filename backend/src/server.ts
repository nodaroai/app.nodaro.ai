import { config, hasAdmin, hasCredits, isCloud, isMultiUser } from "./lib/config.js"
import { buildApp } from "./app.js"
import { startCommunityReaperCron } from "./ee/services/community/reaper.js"
import { startAnalyticsCron } from "./ee/analytics/cron.js"
import { startWeeklyCron } from "./ee/analytics/weekly/run.js"
import { startCleanupCron } from "./ee/billing/cleanup-cron.js"
import { releaseVideoRouteLeases } from "./ee/billing/video-route-watch.js"
// Registers the routed-node estimators the price table prices a routed node with (every process that estimates).
import "./ee/billing/video-route-admission.js"
import { startReconcileCron } from "./lib/reconcile/start.js"
import { startAppReportSweepCron } from "./lib/app-report-sweep.js"
import { startScene3DArtifactCleanup } from "./lib/scene3d-artifact-cleanup.js"
import { startRetainedImageCleanup } from "./lib/retained-image-cleanup.js"
import { startUnconfirmedImportsSweep } from "./lib/unconfirmed-imports.js"
import { startSpeakerFramesCacheSweep } from "./lib/speaker-frames-cache-sweep.js"
import { startTemplateKeptSweep } from "./lib/template-kept-sweep.js"
import { startCastSwapDepthClipsSweep } from "./lib/cast-swap-depth-clips-sweep.js"
import { startJobTrashPurge } from "./lib/job-trash-purge.js"
import { startJobScratchSweep } from "./lib/job-scratch-sweep.js"
import { startStorageDeleteRetry } from "./lib/storage-delete-retries.js"
import { startStoredFileNamesFiller } from "./lib/stored-file-names/filler.js"
import { startEditorProjectNamesBackfill } from "./ee/lib/editor-projects/named-files-backfill.js"
import { drainDeletedJobFileRemovals } from "./lib/workflow-delete.js"
import { startWebhookDispatcher } from "./lib/webhooks/dispatcher.js"
import { startScheduleCron, stopScheduleCron } from "./lib/schedule-cron.js"
import { SHUTDOWN_DRAIN_MS } from "./lib/worker-drain.js"
import { seedTutorialTemplates } from "./lib/tutorial-seed/index.js"
import { startScheduledPostsCron, stopScheduledPostsCron } from "./lib/scheduled-posts-cron.js"
import { startRecastDriverCron, stopRecastDriverCron } from "./lib/recast-driver-cron.js"
import { startCompetitorScanCron, stopCompetitorScanCron } from "./lib/competitor-scan-cron.js"
import { startTrendRadarCron, stopTrendRadarCron } from "./lib/trend-radar-cron.js"
import { createSocialPublishWorker } from "./workers/social-publish-worker.js"
import { createIgAutoreplyWorker } from "./workers/ig-autoreply-worker.js"
import {
  startWorkflowExecutionsReconcileCron,
  stopWorkflowExecutionsReconcileCron,
} from "./lib/reconcile/workflow-executions-cron.js"
import {
  startPipelinesReconcileCron,
  stopPipelinesReconcileCron,
} from "./ee/pipelines/reconcile-cron.js"
import { createOrchestratorWorker } from "./workers/orchestrator-worker.js"
import { createVideoDirectorWorker } from "./workers/video-director-worker.js"
import { logFfmpegVersion } from "./providers/video/ffmpeg-utils.js"
import { startProcessShortageWatch } from "./lib/process-shortage.js"
import { assertClientAddressConfig, describeClientAddressConfig } from "./lib/client-address.js"
import { watchProviderCredentials } from "./providers/index.js"
import { warmHeygenCatalog } from "./providers/heygen/catalog.js"
import { warmVoiceLibraryCatalog } from "./providers/elevenlabs/voice-library-catalog.js"
import { watchTitleColumn } from "./lib/jobs-title-column.js"
import { watchCoverColumn } from "./lib/jobs-cover-column.js"
import { watchShareLocaleColumn } from "./lib/share-links/locale-column.js"
import { watchFavoritesTables } from "./lib/favorites-tables.js"
import { watchViewLinksTable } from "./lib/workflow-view/table.js"
import { watchSocialCalendar } from "./lib/social-calendar-column.js"
import { watchSocialAutoAccept } from "./lib/social-auto-accept-column.js"
import { watchAutoreplyFacebook } from "./lib/autoreply-facebook-column.js"
import { watchSocialPostTimes } from "./lib/social-post-times-column.js"
import { startInstagramAutoAcceptCron, stopInstagramAutoAcceptCron } from "./lib/instagram-auto-accept-cron.js"
import { ensureStorageBucket } from "./lib/storage.js"
import { logStorageDeletesAtBoot } from "./lib/storage-deletes-setting.js"
import { providerDetailsBootLine } from "./lib/provider-details.js"
import { startProviderDetailsCopy } from "./lib/provider-details-db.js"
import { archiveThisBuild } from "./lib/site-asset-archive.js"
import { initTelegramRoutingTable } from "./lib/telegram-router.js"
import { pipelineEvents } from "./ee/pipelines/events.js"
import { startEnforcementMirror } from "./lib/concurrency-lanes/enforcement.js"
import { startLaneParking } from "./lib/concurrency-lanes/park.js"
import { startServerOccupancyPublisher } from "./lib/concurrency-lanes/server-occupancy.js"
import { startPlatformClaimHeartbeat } from "./ee/lib/engine-environments.js"

process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err)
})
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err)
  process.exit(1)
})

async function main() {
  // Before anything listens: a half-configured client-address setup would
  // quietly key every limit and signal on the wrong thing (lib/client-address.ts).
  assertClientAddressConfig()
  const app = await buildApp()
  let stopScene3DArtifactCleanup: (() => Promise<void>) | undefined
  let stopRetainedImageCleanup: (() => Promise<void>) | undefined
  let stopSpeakerFramesCacheSweep: (() => Promise<void>) | undefined
  let stopTemplateKeptSweep: (() => Promise<void>) | undefined
  let stopCastSwapDepthClipsSweep: (() => Promise<void>) | undefined
  let stopJobScratchSweep: (() => Promise<void>) | undefined
  let stopStorageDeleteRetry: (() => Promise<void>) | undefined
  let stopStoredFileNamesFiller: (() => Promise<void>) | undefined
  let stopEditorProjectNamesBackfill: (() => Promise<void>) | undefined
  let stopWebhookDispatcher: (() => Promise<void>) | undefined
  let stopJobTrashPurge: (() => Promise<void>) | undefined
  let stopUnconfirmedImportsSweep: (() => Promise<void>) | undefined
  let stopPlatformClaimHeartbeat: (() => void) | undefined
  app.addHook("onClose", async () => { stopPlatformClaimHeartbeat?.() })
  app.addHook("onClose", async () => { await stopScene3DArtifactCleanup?.() })
  app.addHook("onClose", async () => { await stopRetainedImageCleanup?.() })
  app.addHook("onClose", async () => { await stopSpeakerFramesCacheSweep?.() })
  app.addHook("onClose", async () => { await stopTemplateKeptSweep?.() })
  app.addHook("onClose", async () => { await stopCastSwapDepthClipsSweep?.() })
  app.addHook("onClose", async () => { await stopJobScratchSweep?.() })
  app.addHook("onClose", async () => { await stopStorageDeleteRetry?.() })
  app.addHook("onClose", async () => { await stopStoredFileNamesFiller?.() })
  app.addHook("onClose", async () => { await stopEditorProjectNamesBackfill?.() })
  // The file removal a delete for good started after answering (lib/workflow-delete.ts).
  app.addHook("onClose", async () => { await drainDeletedJobFileRemovals() })
  app.addHook("onClose", async () => { await stopWebhookDispatcher?.() })
  app.addHook("onClose", async () => { await stopJobTrashPurge?.() })
  app.addHook("onClose", async () => { await stopUnconfirmedImportsSweep?.() })

  // Load Telegram routing table before accepting traffic
  try {
    await initTelegramRoutingTable()
  } catch (err) {
    console.error("[telegram] Failed to load routing table:", err)
  }

  // Self-host storage bootstrap: create the bucket + public-read policy on a
  // custom S3 endpoint (MinIO in the community compose). No-op on cloud R2;
  // failures log and never block boot (surfaced by /v1/setup/status instead).
  await ensureStorageBucket()

  await app.listen({ port: config.PORT, host: config.HOST })

  // Trends: this environment's platform claim (what this app takes of the shared data; its engine record is written
  // at boot, by buildApp), made only now that the server listens, then every 5 minutes while it runs, and stopped
  // first thing on SIGTERM; a claim lapses 15 minutes after its last beat (ee/lib/engine-environments.ts, the
  // heartbeat; it never throws, and runs on cloud + Railway only).
  stopPlatformClaimHeartbeat = startPlatformClaimHeartbeat()

  // One line, on boot: which ffmpeg does this process render with? Output is
  // version-dependent (see the Dockerfile FFMPEG_VERSION pin), and "which
  // ffmpeg?" is the first question when production output changes.
  logFfmpegVersion("server")
  // And the process limit this container really has, then one line whenever the kernel refuses it a
  // process or a thread: this program starts others too (probes, downloads), and a launch that fails
  // is judged by how recently one was refused (providers/video/box-shortage.ts). Stopped on shutdown.
  const stopShortageWatch = startProcessShortageWatch("server")
  // And which client address — the line to compare across environments after
  // NETWORK_HASH_SECRET changes (staging and production share one database).
  console.info(describeClientAddressConfig())
  // And, on a deployment that deletes nothing from storage (STORAGE_DELETES=skip,
  // a copy of another deployment's database on shared media), one line saying
  // so: the check an operator makes before such a deployment runs any job.
  logStorageDeletesAtBoot("server")
  // And, on a deployment that hides its provider details (HIDE_PROVIDER_DETAILS),
  // one line saying so: what an operator checks before the site's admins sign in.
  const providerDetailsLine = providerDetailsBootLine("server")
  if (providerDetailsLine) console.warn(providerDetailsLine)
  // ...and the database's copy of it, which the admin policies of the tables
  // holding those details ask (migration 947): written only where the variable
  // is set and only by the production install (the database is shared), tried
  // again on a timer that never holds the process open, never in the start's way.
  const providerDetailsCopy = startProviderDetailsCopy()

  // Start billing cleanup cron jobs (cloud edition only)
  if (hasCredits()) {
    startCleanupCron()
    // The customer numbers, once a night (production only).
    startAnalyticsCron()
    // What users did in the week, every Monday morning (production only).
    startWeeklyCron()
  }

  // External-call reconciliation sweep — ALL editions (audit B2 / decision
  // D1). Recovers stuck provider jobs and fail+refunds dead ones; previously
  // gated behind hasCredits() inside the billing cleanup cron, which left
  // Community/Business with no reconcile tick at all.
  startReconcileCron()

  // Classify recent failed jobs into app_reports (model rejections) — a
  // sweep, because job failure has no single write choke point.
  startAppReportSweepCron()
  stopScene3DArtifactCleanup = startScene3DArtifactCleanup((message) => app.log.warn(message))
  stopRetainedImageCleanup = startRetainedImageCleanup((message) => app.log.warn(message))
  // Speaker Frames checkpoints left by a crashed attempt — ALL editions (the
  // prefix simply never exists where the plugin does not run).
  stopSpeakerFramesCacheSweep = startSpeakerFramesCacheSweep((message) => app.log.warn(message))
  // A switched-off template's kept example run, 30 days on — ALL editions (one query where no
  // template ever kept a run).
  stopTemplateKeptSweep = startTemplateKeptSweep((message) => app.log.warn(message))
  // Video Remake's coloured depth maps of finished runs, past their Full Quality window — ALL editions
  // (the prefix never exists where the plugin does not run; a trend's stored clip is never one it deletes).
  stopCastSwapDepthClipsSweep = startCastSwapDepthClipsSweep((message) => app.log.warn(message))
  // Temporary provider uploads a job's end did not empty (a crashed attempt,
  // a job the reconcile cron ended), older than 7 days — ALL editions.
  stopJobScratchSweep = startJobScratchSweep((message) => app.log.warn(message))
  // Jobs deleted more than 30 days ago, out of the Trash for good — ALL
  // editions, where scheduled workflows fire (on Railway, production only:
  // staging shares its database). Idempotent; the age is re-checked under a lock.
  stopJobTrashPurge = startJobTrashPurge((message) => app.log.warn(message))
  // The count of imports without a declaration, past the 90 days the admin
  // screen reads — admin editions, the only ones that count.
  stopUnconfirmedImportsSweep = startUnconfirmedImportsSweep((message) => app.log.warn(message))
  // Storage deletes that failed, retried — ALL editions: every delete path
  // records into storage_delete_retries (lib/storage-delete.ts).
  stopStorageDeleteRetry = startStorageDeleteRetry((message) => app.log.warn(message))
  // The file names settled jobs, runs and app runs hold, recorded from the
  // rows a write queued as unread (migration 884; lib/stored-file-names/):
  // what a deletion asks before it removes a file — ALL editions, every
  // replica (rows are claimed and leased, so no two passes read one row).
  // Idles while the database does not have the functions yet.
  stopStoredFileNamesFiller = startStoredFileNamesFiller(app.log)
  // The file names existing video-editor projects hold, read once from their
  // files (migration 858; ee/lib/editor-projects/named-files-backfill.ts):
  // until then a job deleted for good keeps every file. Cloud only, where
  // editor projects exist; idempotent, so every replica may run it.
  if (isCloud()) stopEditorProjectNamesBackfill = startEditorProjectNamesBackfill(app.log)
  // Outbound webhooks: sends what the trigger on `jobs` records (migration
  // 521) — ALL editions, every replica (the claim is SKIP LOCKED + leased),
  // each environment only its own endpoints (staging and production share one
  // database). Idles while the database does not have the functions yet.
  stopWebhookDispatcher = startWebhookDispatcher((message) => app.log.warn(message))

  // Built-in guided tutorials. Self-host only — Cloud already has these rows,
  // and staging/production share one Supabase project, so this must never run
  // there. Fire-and-forget: tutorials are not worth delaying boot for, and the
  // seeder swallows its own failures.
  void seedTutorialTemplates()

  // This build's styling files into the archive of past builds, so pages it
  // served keep their stylesheet after the next deploy. Background, one log
  // line, never throws; a no-op unless the archive is on.
  void archiveThisBuild((message) => app.log.info(message))

  // Operator-supplied provider keys (pasted on /setup, stored encrypted).
  // The API process reads keys too (LLM lanes, setup status) and is where
  // the pastes happen; load the store now and keep it fresh on the TTL.
  watchProviderCredentials()

  // HeyGen catalogs (≈7,000 avatar looks over ≈140 pages, ≈2,500 voices in
  // one slow call): start both fills now, in the background, so the first
  // picker opened after a deploy usually finds them done. Fire-and-forget;
  // no-op without a key.
  warmHeygenCatalog()

  // Does this database have `jobs.title` yet (migration 609)? Staging runs dev
  // against the shared database before the promotion applies it, so every
  // read names the column only once a probe has seen it (lib/jobs-title-column.ts).
  watchTitleColumn()
  // And `jobs.cover_url` (migration 686), the owner's cover: the same rule (lib/jobs-cover-column.ts).
  watchCoverColumn()
  watchShareLocaleColumn()

  // The same for the upload and catalog favorites tables (migration 688): every
  // read names them only once a probe has seen them (lib/favorites-tables.ts).
  watchFavoritesTables()
  // And a workflow's view links (migration 691, lib/workflow-view/table.ts).
  watchViewLinksTable()
  // And the social calendar's columns (migration 999018, lib/social-calendar-column.ts).
  watchSocialCalendar()
  watchSocialAutoAccept()
  // And Nodaro Chat on a Facebook Page (migration 999131, lib/autoreply-facebook-column.ts).
  watchAutoreplyFacebook()
  watchSocialPostTimes()

  // The shared Voice Library (≈21,700 voices over ≈220 pages, what the facet
  // counts read): adopt the Redis snapshot, or start the one walk per
  // environment now. Fire-and-forget; no-op without a speech key.
  warmVoiceLibraryCatalog()

  // Concurrency lanes: copy this environment's `lanes_enforced` setting (or
  // LANES_ENFORCED) and the provider ceilings into the gate's Redis every 30 s
  // — ALL editions. Never throws; an error is retried on the next pass.
  // Registered first: the off-transition (seen here by the mirror or the admin
  // switch) wakes every parked job by its stored id. Subscribed to the run
  // queues this process works (below): the orchestrator's always, the
  // director's on Cloud, the pipeline's when it runs in-process.
  const stopLaneParking = await startLaneParking([
    "workflow-orchestration",
    ...(hasCredits() ? (["video-director"] as const) : []),
    ...(hasCredits() && process.env.PIPELINE_WORKER_INPROCESS === "true" ? (["pipeline-orchestration"] as const) : []),
  ])
  const stopEnforcementMirror = startEnforcementMirror()
  // This process's share of the pools it sizes (the orchestrator's, the
  // director's, the in-process pipeline's — each sized when its worker is
  // created below), published every 5 s for the Live usage page. Stopped on
  // shutdown.
  const stopServerOccupancy = startServerOccupancyPublisher()
  // The lanes' daily history for Admin → Live usage (admin editions): this
  // environment's gate sampled every minute, its rows written every 5 minutes
  // and kept 90 days; it also counts queue timeouts and live-wait expiries and
  // answers the switch's "days of measure-only data". Never throws; stopped on
  // shutdown.
  let stopLaneHistory: (() => void) | null = null
  if (hasAdmin()) {
    try {
      const { startLaneHistory } = await import("./ee/concurrency-lanes/history.js")
      stopLaneHistory = await startLaneHistory()
    } catch (err) {
      console.error("[concurrency-lanes] the daily lane history did not start:", err)
    }
  }

  // Start schedule cron for workflow triggers
  startScheduleCron()

  // Scheduled social posts: 60s due-row scanner + in-process publish worker.
  // Not edition-gated — scheduling works on self-host too (credit calls
  // inside the worker no-op when !hasCredits()).
  startScheduledPostsCron()
  startInstagramAutoAcceptCron()
  const socialPublishWorker = createSocialPublishWorker()
  console.log("[social-publish] Worker started in-process")
  // Instagram auto-replies: answers the events the webhook stored. Idle (no
  // jobs) unless INSTAGRAM_AUTOREPLY is on for someone.
  const igAutoreplyWorker = createIgAutoreplyWorker()

  // Recast's server-side driver — see recast-driver-cron.ts. OFF by default;
  // it spends credits, so it is enabled deliberately per environment.
  startRecastDriverCron(app)

  // Scheduled competitor scans — see competitor-scan-cron.ts. OFF by default
  // for the same reason: a scheduled scan spends the owner's credits.
  startCompetitorScanCron(app)
  // The Trend Radar's daily run — see trend-radar-cron.ts. OFF by default:
  // it reads other sites and spends the runner's searches.
  startTrendRadarCron(app)

  // Backstop reaper for orphaned community-listing blobs (multi-user editions)
  if (isMultiUser()) startCommunityReaperCron()

  // Periodic reconciler for stuck workflow_executions — catches executions
  // that the orchestrator failed to advance (lost wake-ups, DB write
  // failures, mid-flight crashes). Boot-time `cleanupStaleExecutions`
  // handles the at-boot case; this fills the gap while the process stays
  // alive. Worst-case stuck window is ~90s.
  startWorkflowExecutionsReconcileCron()

  // Same pattern for Film Director pipelines (Cloud only — pipelines are
  // an EE feature). Catches pipelines whose BullMQ orchestration job was
  // lost (see `ee/pipelines/reconcile-cron.ts` for root-cause taxonomy).
  //
  // DISABLED BY DEFAULT — opt in via PIPELINE_RECONCILE_CRON_ENABLED=true.
  // This cron previously failed healthy manual-mode pipelines paused waiting
  // for user approval (they sit at status='running', which it mistook for a
  // stall, re-enqueued to MAX_RESUME, then marked failed). The false-positive
  // guard now lives in reconcile-cron.ts (hasPendingUserAction); this env flag
  // is the kill-switch so the cron can be toggled off without a code rollback
  // if it ever regresses again.
  if (hasCredits() && process.env.PIPELINE_RECONCILE_CRON_ENABLED === "true") {
    startPipelinesReconcileCron()
  } else if (hasCredits()) {
    console.log(
      "[reconcile/pipelines] disabled (set PIPELINE_RECONCILE_CRON_ENABLED=true to enable)",
    )
  }

  // Start orchestrator worker (workflow execution engine) in-process
  const orchestratorWorker = createOrchestratorWorker()
  console.log("[orchestrator] Worker started in-process")

  // Start the video-director worker in-process (Cloud edition only).
  // The director chain (author → speech → alignment → bake → render) is
  // an EE feature gated on credits; running it in Community/Business editions
  // would fail at the first createSpeechJob call (no credit guard wired).
  // Mirrors the pipeline-worker in-process startup block below.
  let videoDirectorWorker: { close: () => Promise<unknown> } | null = null
  if (hasCredits()) {
    videoDirectorWorker = createVideoDirectorWorker(app)
    console.log("[video-director] Worker started in-process")
    // The standalone workers/video-director.ts entrypoint is not wired into any deploy; even if both somehow ran, BullMQ's per-job Redis lock + idempotent CAS-on-reserved commit/refund prevent double-processing or double-charge.
  }

  // Start the Story→Video pipeline worker in-process too — opt-in via
  // PIPELINE_WORKER_INPROCESS=true. The workflow orchestrator above already
  // runs in-process; enabling this lets `npm run dev` alone drive the pipeline
  // end-to-end in dev / self-host, with no separate `pipeline-worker` process
  // (the #1 "my film is stuck at queued" footgun). Leave it OFF in production,
  // where the worker runs as its own container process — running both would
  // double-consume the queue (the documented "locked by another worker" stall).
  // Dynamic import keeps the EE module out of the core bundle on other editions.
  let pipelineWorker: { close: () => Promise<unknown> } | null = null
  if (hasCredits() && process.env.PIPELINE_WORKER_INPROCESS === "true") {
    try {
      const { startPipelineWorker } = await import("./ee/workers/pipeline-worker.js")
      pipelineWorker = startPipelineWorker()
      console.log("[pipeline-worker] started in-process (PIPELINE_WORKER_INPROCESS=true)")
    } catch (err) {
      console.error("[pipeline-worker] in-process start failed:", err)
    }
  }

  // Boot the cross-process pipeline event bridge so events published by
  // the pipeline-worker (separate process) reach SSE subscribers here.
  // Without this, every pipelineEvents.publish() from the worker hits a
  // dead local EventEmitter and the browser never sees real-time updates
  // (stage:progress, entity:status, stage:status, etc. — they all go
  // through this broker). 3s React Query polling masks the gap for most
  // events but transient sub-second events like stage:progress are
  // completely lost without the bridge.
  if (hasCredits()) {
    try {
      await pipelineEvents.startCrossProcessBridge()
    } catch (err) {
      console.error("[pipelineEvents] Failed to start cross-process bridge:", err)
    }
  }

  // Graceful shutdown, capped at the shared SHUTDOWN_DRAIN_MS so logs flush
  // before Railway's SIGKILL. Deliberately NO drain flag set here: this
  // process also serves HTTP, and the drain flag is process-global — flipping
  // it would make in-flight provider polls inside request handlers throw
  // DrainAbortError, which lib/http-errors.ts files as a 500 and the sweep
  // files as an `internal-error` app-report row (the B5 class W0 just fixed).
  // The in-process orchestrator worker recovers instead through the short,
  // auto-renewed lock + 60s stall checks (ORCHESTRATOR_LOCK_MS).
  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    // First: no platform claim from a process on its way out (a beat already in flight may still land; that claim
    // then lapses within its TTL). The engine record is never the heartbeat's.
    stopPlatformClaimHeartbeat?.()
    stopShortageWatch()
    providerDetailsCopy.stop()
    const hardExit = setTimeout(() => {
      console.error("[server] Shutdown timed out, forcing exit")
      process.exit(1)
    }, SHUTDOWN_DRAIN_MS)
    // Deliberately NOT unref'd (mirrors worker.ts): the in-flight closes below
    // hold ioredis/HTTP handles open anyway, so the timer fires regardless —
    // and a ref'd timer GUARANTEES the "timed out → exit 1" diagnostic
    // instead of a silent exit 0.
    try {
      stopScheduleCron()
      stopLaneParking()
      stopEnforcementMirror()
      stopServerOccupancy()
      stopLaneHistory?.()
      stopScheduledPostsCron()
      stopInstagramAutoAcceptCron()
      stopRecastDriverCron()
      stopCompetitorScanCron()
      stopTrendRadarCron()
      stopWorkflowExecutionsReconcileCron()
      stopPipelinesReconcileCron()
      // The stored-file-names filler hands back the rows it has claimed (the one large slot among them), so another
      // replica reads them at once instead of waiting out their lease. Started now, beside the closes below: a worker
      // still running a job holds its close open, and app.close() (whose hook awaits this same stop) may never come
      // before the drain cap. Bounded to a few seconds; never throws.
      const storedFileNamesStopped = stopStoredFileNamesFiller?.()
      // The routed-video sweeps' "running" leases, so the next process's pass is not held off for their TTL.
      await releaseVideoRouteLeases()
      await orchestratorWorker.close()
      if (videoDirectorWorker) await videoDirectorWorker.close()
      if (pipelineWorker) await pipelineWorker.close()
      await socialPublishWorker.close()
      await igAutoreplyWorker.close()
      await storedFileNamesStopped
      await app.close()
    } catch (err) {
      console.error("[server] Error during shutdown:", err)
    } finally {
      clearTimeout(hardExit)
      process.exit(0)
    }
  }
  process.on("SIGTERM", shutdown)
  process.on("SIGINT", shutdown)
}

main().catch((err) => {
  console.error("Failed to start server:", err)
  process.exit(1)
})
