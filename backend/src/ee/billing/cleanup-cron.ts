import cron from "node-cron"
import { reconcileExternalWallet } from "./external-wallet.js"
import {
  purgeSignupAddresses,
  cleanupFreeUserMedia,
  cleanupCanceledUserMedia,
  expireSubscriptions,
  renewSubscriptionCredits,
  sendStorageWarnings,
  sweepSoftDeletedLocationAssets,
  sweepVideoAnalysisTmp,
  sweepEditPlanTmp,
  sweepEditorFramesTmp,
  expireTopupCredits,
} from "./cleanup-service.js"
import { grantYearlyPlanMonthlyCredits } from "./yearly-plan-monthly-credits.js"
import { recordKieCreditSnapshot, fetchKieCreditReadingsSince } from "../routes/admin-kie-credits.js"
import { kieRunwayAlert } from "./kie-low-balance-alert.js"
import { retryRoutedSettlements } from "./video-route-settlement.js"
import { runAccountReconciliationOnce, runBalanceCheckOnce, runOncePerEnvironment, runReconciliationOnce } from "./video-route-watch.js"
import { videoRouteSchemaState } from "../../lib/video-route-schema.js"
import { sweepStaleDcrRegistrations } from "../../lib/oauth-dcr-sweep.js"
import { sweepAbandonedCopilotWorkflows } from "../copilot/abandoned-sweep.js"
import { sweepUnsyncedConsents } from "../lib/consent-loops-sync.js"
import { runFounderNotifyTick } from "../notifications/founder-notify.js"
import { maybeSendMonthlyStatements } from "../notifications/monthly-statement.js"
import { sendOutputsPublicNotices } from "../notifications/outputs-public-notice.js"
import { getNotifyConfig } from "../notifications/notify-config.js"
import { runCostShortfallSweep } from "./cost-shortfall-store.js"
import { COST_SHORTFALL_SWEEP } from "./cost-shortfall.js"
import { sweepFirstRemakeOffers } from "../lib/first-remake-offer.js"
import { DEFERRED_CHILD_SWEEP, sweepDeferredChildSettlements } from "../../lib/deferred-child-settlement-sweep.js"
import { RUN_RELEASE_SWEEP, sweepRunReleases } from "../../lib/run-release.js"

/**
 * Start all billing cleanup cron jobs.
 *
 * Schedule:
 * - expireSubscriptions:        every hour at :00
 * - renewSubscriptionCredits:   every hour at :30
 * - grantYearlyPlanMonthlyCredits: every hour at :40 (monthly credits on yearly plans)
 * - recordKieCreditSnapshot:    every hour at :15 (also runs kieRunwayAlert)
 * - cleanupFreeUserMedia:       daily at 03:00 UTC
 * - cleanupCanceledUserMedia:   daily at 03:30 UTC
 * - sweepSoftDeletedLocationAssets: daily at 04:00 UTC (Phase 2 #8)
 * - sweepVideoAnalysisTmp:      daily at 04:30 UTC (double-stall orphan reaper; with
 *   sweepEditPlanTmp and sweepEditorFramesTmp, the editor agent's day-old frames)
 * - sweepAbandonedCopilotWorkflows: every hour at :45 (#904)
 * - sweepEndedJobsStoredObjects: every hour at :50 (ended jobs' kept originals)
 * - releaseUnfinishedUploads: hourly at :40 (large uploads' unfinished files, once their upload can no longer complete)
 * - returnStaleUploadReservations: daily at 04:50 UTC (old storage reservations)
 * - sendStorageWarnings:        daily at 09:00 UTC
 *
 * All jobs are idempotent and wrapped in try/catch to prevent server crashes.
 * Only runs in production or when ENABLE_CLEANUP_CRON=true.
 */
export function startCleanupCron(): void {
  const env = process.env.NODE_ENV ?? "development"
  const forceEnable = process.env.ENABLE_CLEANUP_CRON === "true"

  if (env !== "production" && !forceEnable) {
    console.log("[cron] Cleanup cron disabled (not production, ENABLE_CLEANUP_CRON not set)")
    return
  }

  // "First Remake on us" (ee/lib/first-remake-offer.ts) -- every 5 minutes:
  // finalizes an offer still in use whose run ended without its trigger
  // finalizing it, and alerts on a cover that could not all be taken back.
  cron.schedule("*/5 * * * *", () => { void sweepFirstRemakeOffers() })
  // Deferred child settlements (lib/deferred-child-settlement-sweep.ts) --
  // every 5 minutes: a plugin's engine child still held after its run ended is
  // settled (run completed) or released (run failed, cancelled, gone, or
  // running implausibly long). Idempotent per child; never throws.
  cron.schedule(`*/${DEFERRED_CHILD_SWEEP.everyMinutes} * * * *`, async () => {
    try {
      const result = await sweepDeferredChildSettlements()
      if (result.settled > 0 || result.released > 0 || result.healed > 0 || result.errors > 0) {
        console.log(`[cron] deferred child settlements: scanned=${result.scanned} settled=${result.settled} released=${result.released} healed=${result.healed} errors=${result.errors}`)
      }
    } catch (err) {
      console.error("[cron] deferred child settlement sweep failed:", err)
    }
  })
  // Runs given back whole (lib/run-release.ts) -- every 5 minutes: a release a
  // restart, a step still running or a failed call left open is carried out
  // again (each charge is given back once). Never throws.
  cron.schedule(`*/${RUN_RELEASE_SWEEP.everyMinutes} * * * *`, async () => {
    try {
      const result = await sweepRunReleases()
      if (result.scanned > 0) {
        console.log(`[cron] run releases: scanned=${result.scanned} released=${result.released} closed=${result.closed} open=${result.open}`)
      }
    } catch (err) {
      console.error("[cron] run release sweep failed:", err)
    }
  })
  // Expire subscriptions -- every hour
  cron.schedule("* * * * *", () => { void reconcileExternalWallet() })
  // Stale dynamic-client registrations (MCP clients + community instances
  // that started a connection and never consented) — every hour at :15. See
  // lib/oauth-dcr-sweep.ts (#708).
  cron.schedule("15 * * * *", async () => {
    try {
      const { deleted, keptAuthorized } = await sweepStaleDcrRegistrations()
      if (deleted > 0 || keptAuthorized > 0) {
        console.log(`[cron] stale DCR registrations swept: ${deleted} deleted, ${keptAuthorized} kept (consented but unclaimed — see migration 323)`)
      }
    } catch (err) {
      console.error("[cron] stale DCR sweep failed:", err)
    }
  })

  // Loops contact backfill -- reconcile any consent rows whose Loops state is
  // stale (a failed immediate push, or a change made while Loops was down).
  // Every hour at :50. No-ops when LOOPS_API_KEY is unset.
  cron.schedule("50 * * * *", async () => {
    try {
      const synced = await sweepUnsyncedConsents()
      if (synced > 0) console.log(`[cron] consent->Loops backfill: ${synced} contact(s) reconciled`)
    } catch (err) {
      console.error("[cron] consent->Loops backfill failed:", err)
    }
  })

  // Internal founder notifications (Cloud, internal-only) -- every 5 minutes.
  // Drives the every-signup + first-generation polls and the once-a-day digest
  // (which self-gates on the configured Israel hour). Fully dormant until an
  // admin sets notify_slack_webhook_url; runFounderNotifyTick never throws.
  cron.schedule("*/5 * * * *", async () => {
    try {
      await runFounderNotifyTick()
    } catch (err) {
      console.error("[cron] founder notify tick failed:", err)
    }
    // The monthly credit statement to each person who opted in: from the digest
    // hour of the 1st (Israel time) until the month is closed. Dormant without
    // LOOPS_MONTHLY_STATEMENT_ID, and on the standby sender; never throws.
    try {
      await maybeSendMonthlyStatements(new Date(), (await getNotifyConfig()).digestHour)
    } catch (err) {
      console.error("[cron] monthly statement tick failed:", err)
    }
    // The one email per plan-drop reset of private outputs to public (enqueued
    // by the database on the reset itself). Dormant without
    // LOOPS_OUTPUTS_PUBLIC_ID, and on the standby sender; never throws.
    try {
      await sendOutputsPublicNotices(new Date())
    } catch (err) {
      console.error("[cron] outputs-public notice tick failed:", err)
    }
  })

  // Jobs charged less than their provider cost -- every 5 minutes. Reads settled
  // jobs back, records each loss, alerts, and switches off a model that keeps
  // losing (cost-shortfall-sweep.ts). Idempotent in the database, so replicas and
  // staging sharing production's database can all run it; never throws.
  cron.schedule(`*/${COST_SHORTFALL_SWEEP.everyMinutes} * * * *`, async () => {
    const result = await runCostShortfallSweep()
    if (result && (result.recorded > 0 || result.paused.length > 0)) {
      console.log(`[cron] cost-shortfall sweep: scanned=${result.scanned} recorded=${result.recorded} alerted=${result.alerted} paused=${result.paused.join(",") || "none"}`)
    }
  })

  cron.schedule("0 * * * *", async () => {
    console.log("[cron] Starting subscription expiry check...")
    const start = Date.now()
    try {
      const result = await expireSubscriptions()
      console.log(
        `[cron] Subscription expiry done: ${result.usersDowngraded} downgraded (${Date.now() - start}ms)`
      )
    } catch (err) {
      console.error("[cron] Subscription expiry failed:", err)
    }
  })

  // Renew subscription credits (safety net) -- every hour at :30
  cron.schedule("30 * * * *", async () => {
    console.log("[cron] Starting subscription credit renewal check...")
    const start = Date.now()
    try {
      const result = await renewSubscriptionCredits()
      console.log(
        `[cron] Credit renewal done: ${result.usersRenewed} renewed (${Date.now() - start}ms)`
      )
    } catch (err) {
      console.error("[cron] Credit renewal failed:", err)
    }
  })

  // Monthly credits on yearly plans -- every hour at :40 (decided 2026-10-15).
  // A yearly price moves its billing period once a year, so the renewal above
  // fires once a year; this step SETs the plan's monthly credits at each
  // monthly anchor in between. Idempotent per anchor in the database
  // (migration 527), so replicas, and staging sharing production's database,
  // can all run it.
  cron.schedule("40 * * * *", async () => {
    const start = Date.now()
    try {
      const result = await grantYearlyPlanMonthlyCredits()
      if (result.granted > 0 || result.refused > 0 || result.errors > 0) {
        console.log(
          `[cron] Yearly-plan monthly credits: ${result.granted} granted, ${result.refused} refused, ${result.errors} errors (${Date.now() - start}ms)`,
        )
      }
    } catch (err) {
      console.error("[cron] Yearly-plan monthly credits failed:", err)
    }
  })

  // suno-voice sweep migrated to unified reconcile cron:
  //   kie-suno-voice-create   → sync-sweep refunds at 2h
  //   kie-suno-voice-validate → sync-sweep marks failed at 24h
  // See lib/reconcile/types.ts STALE_THRESHOLD_MS.

  // Free user media cleanup -- daily at 03:00 UTC
  // Routed video jobs whose settlement could not complete (a failed read, no
  // receipt from the metered settle) are settled again every 15 minutes. Best
  // effort, never throws (ee/billing/video-route-settlement.ts).
  cron.schedule("*/15 * * * *", () => { void runOncePerEnvironment("settle-sweep", 15 * 60_000, () => retryRoutedSettlements()) })
  // The alternate route's daily reconciliation — yesterday's recorded cost of
  // routed jobs against the route's own spend — at 00:20 (the servers run on UTC). Best effort,
  // never throws; a no-op with no route here or no routing ever saved.
  cron.schedule("20 0 * * *", () => { void runReconciliationOnce() })
  // The route's whole account, once per account (ee/billing/video-route-account.ts): tried every hour,
  // so a pass that failed, or could not read the account's spend, is retried the same day. A day
  // already done costs one settings read. Never throws; a no-op with no route or no routing saved.
  cron.schedule("40 * * * *", () => { void runAccountReconciliationOnce() })
  // The routed-video schema check (lib/video-route-schema.ts) -- every minute, on
  // EVERY server and outside any once-per-environment lease: each process keeps
  // its own answer, for at most VIDEO_ROUTE_SCHEMA_RECHECK_MS, and asks the
  // database again only once that answer is stale (a tick in between reads
  // nothing). So a newly applied schema file, or a piece that goes missing, is
  // noticed and alerted on without a save or a restart. Never throws into the cron.
  cron.schedule("* * * * *", () => { void videoRouteSchemaState().catch(() => {}) })

  cron.schedule("0 3 * * *", async () => {
    console.log("[cron] Starting free user media cleanup...")
    const start = Date.now()
    try {
      const result = await cleanupFreeUserMedia()
      console.log(
        `[cron] Free cleanup done: ${result.filesDeleted} files, ${result.bytesFreed} bytes (${Date.now() - start}ms)`
      )
    } catch (err) {
      console.error("[cron] Free cleanup failed:", err)
    }
  })

  // Canceled user media cleanup -- daily at 03:30 UTC
  cron.schedule("30 3 * * *", async () => {
    console.log("[cron] Starting canceled user media cleanup...")
    const start = Date.now()
    try {
      const result = await cleanupCanceledUserMedia()
      console.log(
        `[cron] Canceled cleanup done: ${result.filesDeleted} files, ${result.bytesFreed} bytes (${Date.now() - start}ms)`
      )
    } catch (err) {
      console.error("[cron] Canceled cleanup failed:", err)
    }
  })

  // Soft-deleted location asset purge (Phase 2 #8) -- daily at 04:00 UTC.
  // 30-day grace period from `deleted_at`; sweep makes the R2 keys 404 from
  // direct CDN URLs without touching the DB row (so the location can still
  // be inspected post-purge, just without working images).
  cron.schedule("0 4 * * *", async () => {
    console.log("[cron] Starting soft-deleted location asset sweep...")
    const start = Date.now()
    try {
      const result = await sweepSoftDeletedLocationAssets()
      console.log(
        `[cron] Location quarantine sweep done: ` +
        `rowsScanned=${result.rowsScanned} rowsPurged=${result.rowsPurged} ` +
        `r2KeysDeleted=${result.r2KeysDeleted} errors=${result.errors} ` +
        `(${Date.now() - start}ms)`,
      )
    } catch (err) {
      console.error("[cron] Location quarantine sweep failed:", err)
    }
  })

  // Signup addresses (migration 507) are kept 60 days for measuring the
  // free-grant gate's network rules, then dropped -- daily at 04:15 UTC.
  cron.schedule("15 4 * * *", async () => {
    try {
      const purged = await purgeSignupAddresses()
      if (purged > 0) console.log(`[cron] Signup addresses purged: ${purged}`)
    } catch (err) {
      console.error("[cron] Signup address purge failed:", err)
    }
  })

  // Large uploads' unfinished files (migration 988) -- hourly at :40.
  // Storage reserved for a completion that stopped before recording its file
  // (reserved longer ago than an upload token lives, plus an hour: no
  // completion of it can start any more), and releases that stopped: each
  // file is deleted (only while it carries its upload's tag), then its
  // storage given back (lib/large-upload-release.ts). One database call when
  // there is nothing to do.
  cron.schedule("40 * * * *", async () => {
    try {
      const { releaseUnfinishedUploads } = await import("../../lib/large-upload-release.js")
      let released = 0
      let failed = 0
      // Short batches (each one database call that locks the accounts it takes, in one order), as many in a run.
      const BATCH = 100
      for (let i = 0; i < 40; i++) {
        const batch = await releaseUnfinishedUploads(console, BATCH)
        if (batch === null) break
        released += batch.released
        failed += batch.failed
        if (batch.released + batch.failed < BATCH) break
      }
      if (released > 0 || failed > 0) console.info(`[cron] Unfinished uploads released: ${released}, left for the next run: ${failed}`)
    } catch (err) {
      console.error("[cron] Unfinished upload release failed:", err)
    }
  })

  // Large uploads' storage reservations (migrations 983, 988) -- daily at 04:50 UTC.
  // A reservation older than two days is removed, and one never recorded gives
  // its bytes back. Bounded batches, at most 20 a run.
  cron.schedule("50 4 * * *", async () => {
    try {
      const { returnStaleUploadReservations } = await import("../../lib/upload-storage-ledger.js")
      let removed = 0
      for (let i = 0; i < 20; i++) {
        const batch = await returnStaleUploadReservations(500)
        removed += batch
        if (batch < 500) break
      }
      if (removed > 0) console.info(`[cron] Stale upload reservations removed: ${removed}`)
    } catch (err) {
      console.error("[cron] Stale upload reservation sweep failed:", err)
    }
  })

  // Video-analysis tmp orphan reaper -- daily at 04:30 UTC.
  // The video-analysis worker best-effort deletes its jobId-scoped
  // `video-analysis-tmp/<jobId>/` intermediates in its `finally`; a
  // double-stall / crash skips that teardown and NO DB-driven reaper covers
  // these (they're referenced by nothing in the DB). This sweep reaps whatever
  // is older than 24h — prefix-scoped so it can never touch real outputs.
  cron.schedule("30 4 * * *", async () => {
    console.log("[cron] Starting video-analysis tmp orphan sweep...")
    const start = Date.now()
    try {
      // Both cloud-plugin JSON producers key transient intermediates under their
      // own `*-tmp/` prefix and self-delete in `finally`; a double-stall skips
      // that, and no DB reaper covers them. Sweep both, each prefix-scoped, and
      // the frames editor agent sessions keep for a day (editor-frames-tmp/).
      const result = await sweepVideoAnalysisTmp()
      const editPlan = await sweepEditPlanTmp()
      const editorFrames = await sweepEditorFramesTmp()
      console.log(
        `[cron] tmp orphan sweep done: ` +
        `video-analysis(listed=${result.objectsListed} deleted=${result.deleted} failed=${result.failed}) ` +
        `edit-plan(listed=${editPlan.objectsListed} deleted=${editPlan.deleted} failed=${editPlan.failed}) ` +
        `editor-frames(listed=${editorFrames.objectsListed} deleted=${editorFrames.deleted} failed=${editorFrames.failed}) ` +
        `(${Date.now() - start}ms)`,
      )
    } catch (err) {
      console.error("[cron] tmp orphan sweep failed:", err)
    }
  })

  // Ended jobs' kept originals (decided 2026-11-23) -- every hour at :50. A
  // cancelled or failed job whose record still holds stored objects (a cancel
  // no worker was alive to act on, a discard that failed) has them claimed,
  // deleted and given back, a bounded number a run
  // (lib/job-server-output.ts `sweepEndedJobsStoredObjects`).
  cron.schedule("50 * * * *", async () => {
    try {
      const { sweepEndedJobsStoredObjects } = await import("../../lib/job-server-output.js")
      const result = await sweepEndedJobsStoredObjects()
      if (result.jobs > 0 || result.failed > 0) {
        console.log(`[cron] ended jobs' stored objects: ${result.jobs} job(s) swept, ${result.refunded} bytes given back, ${result.failed} left for the next run`)
      }
    } catch (err) {
      console.error("[cron] ended jobs' stored-objects sweep failed:", err)
    }
  })

  // Top-up credit expiry (90 days from each grant since migration 906; a grant made before keeps
  // its 12-month date) -- daily at 04:45 UTC.
  // Expires the unconsumed remainder of topup_grants past expires_at, FIFO,
  // via the expire_topup_credits RPC (migration 314). Logs each expiry to
  // credit_transactions (source 'expiry') and invalidates the balance cache.
  cron.schedule("45 4 * * *", async () => {
    console.log("[cron] Starting topup credit expiry sweep...")
    const start = Date.now()
    try {
      const result = await expireTopupCredits()
      console.log(
        `[cron] Topup expiry sweep done: users=${result.usersSwept} ` +
        `expired=${result.creditsExpired} errors=${result.errors} ` +
        `(${Date.now() - start}ms)`,
      )
    } catch (err) {
      console.error("[cron] Topup expiry sweep failed:", err)
    }
  })

  // Storage warnings -- daily at 09:00 UTC
  cron.schedule("0 9 * * *", async () => {
    console.log("[cron] Starting storage warning check...")
    const start = Date.now()
    try {
      const result = await sendStorageWarnings()
      console.log(
        `[cron] Storage warnings done: ${result.warnings80} at 80%, ${result.warnings95} at 95%, ${result.warningsFull} full (${Date.now() - start}ms)`
      )
    } catch (err) {
      console.error("[cron] Storage warnings failed:", err)
    }
  })

  // KIE.ai credit balance snapshot -- every hour at :15
  cron.schedule("15 * * * *", async () => {
    console.log("[cron] Recording KIE credit snapshot...")
    const start = Date.now()
    try {
      const result = await recordKieCreditSnapshot()
      if (result) {
        console.log(`[cron] KIE credit snapshot: ${result.credits} credits (${Date.now() - start}ms)`)
      } else {
        console.log(`[cron] KIE credit snapshot skipped (no API key or fetch failed)`)
      }
    } catch (err) {
      console.error("[cron] KIE credit snapshot failed:", err)
    }

    // The admin's balance floors (Admin → Video route): the alternate route's
    // account and the default provider's, read after the snapshot above.
    // Best effort, never throws (ee/billing/video-route-watch.ts).
    await runBalanceCheckOnce()

    // Low-balance runway alert, ahead of the account actually hitting zero
    // (2026-08-31 20:31Z: the first signal was four user jobs failing with
    // "[ALERT] KIE.ai account balance exhausted" mid-generation). Runs
    // hourly right alongside the snapshot it reads, so "once per hour" dedup
    // is free -- no extra state. Own try/catch: a failure here must never be
    // reported as the snapshot itself failing, and must never take the cron
    // down.
    try {
      // This environment's readings; with none of its own, every environment's, and the alert says so.
      const readings = await fetchKieCreditReadingsSince(36)
      const alert = kieRunwayAlert(readings.rows, new Date())
      if (alert) {
        console.error(readings.sameEnvironment ? alert : `${alert} (read from another environment's balance readings: this one has none yet)`)
      }
    } catch (err) {
      console.error("[cron] KIE low-balance check failed:", err)
    }
  })

  // Empty workflows a failed home-page copilot handoff left behind (#904) --
  // every hour at :45. See ee/copilot/abandoned-sweep.ts; a no-op until
  // migration 346 reaches the database.
  cron.schedule("45 * * * *", async () => {
    try {
      const result = await sweepAbandonedCopilotWorkflows()
      // Saturation means the pass deleted nothing because it could not PROVE
      // the batch was unspoken — the one outcome that must never read as a
      // quiet "nothing to do".
      if (result.saturated) {
        console.warn("[cron] abandoned copilot seed sweep deferred: the turn probe came back at its ceiling")
      } else if (result.deleted > 0 || result.kept > 0) {
        console.log(
          `[cron] abandoned copilot seeds swept: ${result.deleted} deleted, ` +
          `${result.kept} kept (canvas in use, or touched recently)`,
        )
      }
    } catch (err) {
      console.error("[cron] abandoned copilot workflow sweep failed:", err)
    }
  })

  // NOTE: the external-call reconciliation sweep (reconcileInflightJobs) is
  // deliberately NOT here anymore. It is a core correctness mechanism, not
  // billing — scheduling it behind hasCredits() left Community/Business with
  // no reconcile at all (audit B2). It now starts unconditionally from
  // server.ts via lib/reconcile/start.ts.

  console.log("[cron] Billing cleanup cron jobs started (10 schedules)")
}
