import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../supabase.js"
import { isMissingFunctionError, isMissingTableError } from "../postgrest-errors.js"
import { NamesJobKilled, NamesReadFailed, NamesReadUnavailable, readNamesInThread, stopNamesThread, type NamesClaim } from "./names-thread.js"
import {
  LEASE_SECONDS, MAX_STORED_BYTES, PAGE, SLICE_BYTES, SMALL_BATCH_STORED_BYTES, STORED_FILE_NAME_PLACES,
  storedFileNamesSettings, type StoredFileNamePlace, type StoredFileNamesSettings,
} from "./settings.js"

/**
 * The pass that records the file names of settled jobs, workflow runs and app
 * runs (migration 884). A write to one of those rows queues it as unread
 * (`file_names_unread`); this pass reads the unread rows and records the names
 * they hold (`stored_file_names`), which is what a deletion asks before it
 * removes a file. It runs in every edition, every replica, from `server.ts`.
 *
 * Per place, a page at a time (`file_names_unread_page`, which claims its rows
 * for `LEASE_SECONDS`, so no other pass or process takes them meanwhile, and
 * hands out at most one large row at a time across every process), until the
 * pass has claimed `passStoredBytes` or a page comes back empty. A page holds
 * at most one large row, so a queue of large rows is drained one page each:
 * recording or backing off a large row releases its claim for the next. A row
 * the pass has already handled that comes back (written since and queued
 * again, or its back-off or claim run out) is backed off, never read twice in
 * one pass; a page that brings nothing new ends the place's paging. Each pass
 * starts at the next place in turn (`firstPlace`), so a backlog in one never
 * starves the others.
 *
 *   - a row stored past `MAX_STORED_BYTES` is recorded too large, unread, with
 *     the version its page answered. So is a row the page answered with no
 *     version (gone since it was queued), which the database answers `gone`;
 *   - the row the page hands out large (`large`: stored from
 *     `SMALL_ROW_STORED_BYTES`, or marked by a refused upgrade, below) is read
 *     alone, in slices of `SLICE_BYTES` of text (only its names are kept
 *     between slices); small rows whole and together up to
 *     `SMALL_BATCH_STORED_BYTES` stored. Each is read on the names thread
 *     (names-thread.ts) and recorded with the version the read answered
 *     (`file_names_record`, which writes nothing for a row written since:
 *     `stale`, still queued). A small row claimed before (`attempts` over 1)
 *     is read alone too. Between two slices of a large row the worker pauses
 *     `pauseMs`, then renews the row's claim and reads the next slice back to
 *     back; one written (or recorded, or released, or whose lease ran out)
 *     between two of its slices is backed off: it is read again on a later
 *     pass, and backing it off releases the large claim at once;
 *   - a small row a whole call of several rows did not read (its text did not
 *     fit what the call may still return) is read whole and alone next, once
 *     the rows the call did read are recorded: a row merely crowded out of the
 *     batch fits a call of its own and is read so, without the large slot.
 *     One that a call of its own cannot read either costs what a large row
 *     costs to read in slices, so it is read only as one: its claim asks for
 *     the one large slot (`file_names_claim_large`), one such row at a time
 *     (a row read alone from the start, claimed before, asks at once).
 *     Granted, it is read alone in slices under that claim and recorded (or
 *     backed off), as a large row is, which lets the slot go before the next
 *     one asks. Refused
 *     (the slot is another's), it is not read now, not recorded, never backed
 *     off: the database lets it go marked, and a later page hands it out as
 *     the large row; if that happens in this same pass, it is read then (it
 *     was never read). An upgrade call that fails is not answered for either:
 *     the row's claim runs out;
 *   - a single row whose extraction is killed for time or memory is recorded
 *     too large. A killed BATCH backs off every row in it (which one caused
 *     it is unknown), and each is then read alone on a later pass, where only
 *     the heavy one is killed again and recorded too large;
 *   - any other failure (a failed read, a crashed worker, a failed record
 *     call) backs the rows off (`file_names_defer`: 2, 4, 8 minutes … 6 hours)
 *     and never marks them too large. Only size does.
 *
 * A claim is this pass's by its page's `queued_at` and `attempts` together
 * (the page's count, this claim included): the renewal and every back-off
 * name both, so neither touches a claim another process has taken since, nor
 * one a write has queued again. The `queued_at` goes back exactly as the page
 * answered it (a string, never a Date, whose milliseconds would match
 * nothing).
 *
 * A pause of `pauseMs` comes before each of the pass's calls but the first
 * (and between two slices of a large row, before the claim's renewal). A database
 * without the functions yet (staging runs ahead of the migration) is a pass
 * that does nothing, logged once per process. A pass never throws. Logs carry
 * counts only, never a name or a row's content.
 */

export interface FillResult {
  readonly filled: number
  readonly tooLarge: number
  readonly left: number
}

interface UnreadRow {
  row_id: string
  queued_at: string
  stored_bytes: number | string
  /** How many times the row has been claimed, this claim included. */
  attempts: number
  /** The row's version at page time; null when the row was already gone. */
  version: string | null
  /** Handed out as the one large row: read in slices, under that claim. */
  large: boolean
}

interface RecordEntry {
  row_id: string
  version: string | null
  queued_at: string
  names: string[]
  too_large: boolean
}

interface Counts {
  filled: number
  tooLarge: number
  left: number
}

export interface FillDeps {
  rpc?: typeof supabase.rpc
  read?: typeof readNamesInThread
  sleep?: (ms: number) => Promise<void>
  /** True once the filler is stopping: the pass ends at its next call. */
  stopped?: () => boolean
  /** The index in `STORED_FILE_NAME_PLACES` of the place the pass starts at (the cron turns it each pass). */
  firstPlace?: number
}

/** The database has no filler functions yet. */
class Missing extends Error {}
/** The pass ends here (a page call failed, or the filler is stopping). */
class EndPass extends Error {}

let missingLogged = false

/** Test hook: the "not in the database yet" line may be logged again. */
export function __resetStoredFileNamesFillerForTests(): void {
  missingLogged = false
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref()
  })

const sizeOf = (row: UnreadRow) => Number(row.stored_bytes)
const isMissing = (error: { code?: string | null } | null | undefined) => isMissingFunctionError(error) || isMissingTableError(error)
/** A database error's code, never its message (which can quote a value). */
const codeOf = (error: { code?: unknown } | null | undefined) => (typeof error?.code === "string" && error.code !== "" ? error.code : "error")
/** Why a read failed, in words that carry no row content. */
const reasonOf = (err: unknown) =>
  err instanceof NamesReadFailed ? err.reason : err instanceof NamesJobKilled ? `killed-${err.why}` : err instanceof Error ? err.name : "error"

const tooLargeEntry = (row: UnreadRow, version: string | null): RecordEntry => ({ row_id: row.row_id, version, queued_at: row.queued_at, names: [], too_large: true })

/** Small rows in batches of at most `SMALL_BATCH_STORED_BYTES` stored. */
function smallBatches(rows: UnreadRow[]): UnreadRow[][] {
  const batches: UnreadRow[][] = []
  let batch: UnreadRow[] = []
  let bytes = 0
  for (const row of rows) {
    if (batch.length > 0 && bytes + sizeOf(row) > SMALL_BATCH_STORED_BYTES) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(row)
    bytes += sizeOf(row)
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

/** One pass over every place. Never throws. */
export async function fillStoredFileNamesOnce(log: FastifyBaseLogger, settings: StoredFileNamesSettings, deps: FillDeps = {}): Promise<FillResult> {
  const rpc = deps.rpc ?? supabase.rpc.bind(supabase)
  const read = deps.read ?? readNamesInThread
  const sleep = deps.sleep ?? pause
  const stopped = deps.stopped ?? (() => false)
  const total: Counts = { filled: 0, tooLarge: 0, left: 0 }
  let calls = 0
  let spent = 0

  /** Before every call: the pause (none before the pass's first), and the stop. */
  const beforeCall = async (): Promise<void> => {
    if (stopped()) throw new EndPass()
    if (calls++ > 0 && settings.pauseMs > 0) await sleep(settings.pauseMs)
    if (stopped()) throw new EndPass()
  }

  /** Each row this pass claimed, by place and id: its claim (the page's `queued_at` as it came, and `attempts`). */
  const claims = new Map<string, NamesClaim>()
  const claimKey = (place: StoredFileNamePlace, rowId: string) => `${place}/${rowId}`
  /** A row's claim; every row read or backed off came from a page, so it is always there. */
  const claimOf = (place: StoredFileNamePlace, rowId: string): NamesClaim => claims.get(claimKey(place, rowId)) ?? { queuedAt: "", attempts: 0 }
  /**
   * Per place, the rows a whole read did not read that are waiting for the large slot (asking for it, or refused it).
   * Each is counted left once, when the place ends, unless the pass reads it after all (handed out again as large).
   */
  const waitingFor = new Map<StoredFileNamePlace, Set<string>>()
  const waiting = (place: StoredFileNamePlace): Set<string> => {
    let set = waitingFor.get(place)
    if (!set) waitingFor.set(place, (set = new Set()))
    return set
  }

  /** Backs `rowIds` off; `counted`: already counted as left this pass (queued again after a `stale`). */
  const defer = async (place: StoredFileNamePlace, rowIds: string[], counts: Counts, counted = false): Promise<void> => {
    if (!counted) counts.left += rowIds.length
    await beforeCall()
    // Only this pass's claims: a row queued again or claimed again since is left to that claim.
    const own = rowIds.map((id) => claimOf(place, id))
    const { data, error } = await rpc("file_names_defer", {
      p_place: place,
      p_row_ids: rowIds,
      p_queued_ats: own.map((c) => c.queuedAt),
      p_attempts: own.map((c) => c.attempts),
    })
    if (!error) {
      // Fewer backed off than named: a claim was no longer this pass's (queued again by a write, claimed again, held by a
      // writer, or gone). Ordinary churn, so counted only.
      const backedOff = typeof data === "number" ? data : typeof data === "string" && /^\d{1,9}$/.test(data) ? Number(data) : null
      if (backedOff !== null && backedOff < rowIds.length) {
        log.info({ place, rows: rowIds.length, missed: rowIds.length - backedOff }, "[stored-file-names] some rows were not backed off: their claim was no longer this pass's")
      }
      return
    }
    if (isMissing(error)) throw new Missing()
    // The rows stay claimed until their lease ends, then are read again.
    log.warn({ place, rows: rowIds.length, error: codeOf(error) }, "[stored-file-names] backing rows off failed; their claim runs out instead")
  }

  const record = async (place: StoredFileNamePlace, entries: RecordEntry[], counts: Counts): Promise<void> => {
    await beforeCall()
    const { data, error } = await rpc("file_names_record", { p_place: place, p_entries: entries })
    if (error) {
      if (isMissing(error)) {
        counts.left += entries.length
        throw new Missing()
      }
      log.warn({ place, rows: entries.length, error: codeOf(error) }, "[stored-file-names] recording names failed; the rows are backed off")
      await defer(place, entries.map((e) => e.row_id), counts)
      return
    }
    const outcomes = new Map(((data ?? []) as Array<{ row_id: string; outcome: string }>).map((o) => [o.row_id, o.outcome]))
    for (const entry of entries) {
      switch (outcomes.get(entry.row_id)) {
        case "stored":
          counts.filled++
          break
        case "too_large":
          counts.tooLarge++
          break
        // Its entry is dropped: a row deleted, or back in flight (searched as such).
        case "gone":
        case "in_flight":
          break
        // `stale` (written since it was read: still queued), or no answer.
        default:
          counts.left++
      }
    }
  }

  /**
   * Asks for the one large slot for a row a whole read did not read (its claim, by the page's `queued_at` as it came
   * and its `attempts`, made the large claim): true when granted. Refused, the database has let the row go, marked to
   * be handed out only as large; a call that fails is not answered for either (the row's claim runs out). Neither is
   * a failure of the row's: nothing is backed off.
   */
  const claimLarge = async (place: StoredFileNamePlace, row: UnreadRow): Promise<boolean> => {
    await beforeCall()
    const claim = claimOf(place, row.row_id)
    const { data, error } = await rpc("file_names_claim_large", {
      p_place: place, p_row_id: row.row_id, p_queued_at: claim.queuedAt, p_attempts: claim.attempts, p_lease_seconds: LEASE_SECONDS,
    })
    if (!error) return data === true
    if (isMissing(error)) throw new Missing()
    log.warn({ place, error: codeOf(error) }, "[stored-file-names] asking for the large-row slot failed; the row's claim runs out instead")
    return false
  }

  /** Reads `unit` (one large row, in slices, or small rows whole) and records what it holds. */
  const readAndRecord = async (place: StoredFileNamePlace, unit: UnreadRow[], counts: Counts, sliced = false): Promise<void> => {
    await beforeCall()
    let rows: Awaited<ReturnType<typeof readNamesInThread>>
    try {
      const ids = unit.map((r) => r.row_id)
      // A large row's claim goes with it: its slices renew it. A whole read renews nothing.
      rows = await read(place, ids, settings.maxTextBytes, sliced
        ? { sliced: true, claims: ids.map((id) => claimOf(place, id)), sliceBytes: SLICE_BYTES, pauseMs: settings.pauseMs }
        : { sliced: false })
    } catch (err) {
      // A read the stop ended: the rows stay claimed until their lease ends.
      if (stopped()) {
        counts.left += unit.length
        throw new EndPass()
      }
      if (err instanceof NamesReadUnavailable) {
        counts.left += unit.length
        throw new Missing()
      }
      if (err instanceof NamesJobKilled && (err.why === "timeout" || err.why === "memory")) {
        if (unit.length === 1) {
          // Its extraction is past what one worker may spend: recorded too large, with its page's version.
          await record(place, [tooLargeEntry(unit[0]!, unit[0]!.version)], counts)
          return
        }
        // A batch: which row was too heavy is unknown, so every row backs off, never marked too large. Each
        // is read alone when it comes back (attempts over 1), and only a row killed alone is too large.
        log.warn({ place, rows: unit.length, error: reasonOf(err) }, "[stored-file-names] a batch's extraction was killed; its rows are backed off and read alone later")
        await defer(place, unit.map((r) => r.row_id), counts)
        return
      }
      // Written between two of its slices: ordinary, and read again later.
      if (!(err instanceof NamesReadFailed && err.reason === "row-changed")) {
        log.warn({ place, rows: unit.length, error: reasonOf(err) }, "[stored-file-names] reading names failed; the rows are backed off")
      }
      await defer(place, unit.map((r) => r.row_id), counts)
      return
    }
    const byId = new Map(rows.map((r) => [r.rowId, r]))
    const entries: RecordEntry[] = []
    const notRead: UnreadRow[] = []
    for (const row of unit) {
      const got = byId.get(row.row_id)
      // Not returned: the row is gone (its delete dropped its entry) or was never there; its claim runs out.
      if (!got) {
        counts.left++
        continue
      }
      // Not read by the whole call: nothing is known of its names yet.
      if ("notRead" in got) {
        notRead.push(row)
        continue
      }
      entries.push({ row_id: row.row_id, version: got.version, queued_at: row.queued_at, names: got.tooLarge ? [] : (got.names ?? []), too_large: got.tooLarge })
    }
    if (entries.length > 0) await record(place, entries, counts)
    // Each row not read, one at a time. Crowded out of a call of several rows, it is read whole and alone first (its
    // own text may fit a call of its own, which reads it without the large slot). Not read by a call of its own: the
    // large slot first, then its slices under it (whose record or back-off lets the slot go before the next asks).
    // Waiting until it is read, so a pass that ends first counts it left.
    for (const row of notRead) waiting(place).add(row.row_id)
    for (const row of notRead) {
      if (unit.length > 1) {
        waiting(place).delete(row.row_id)
        await readAndRecord(place, [row], counts)
        continue
      }
      if (!(await claimLarge(place, row))) continue
      waiting(place).delete(row.row_id)
      await readAndRecord(place, [row], counts, true)
    }
  }

  const page = async (place: StoredFileNamePlace, rows: UnreadRow[], counts: Counts): Promise<void> => {
    const large: UnreadRow[] = []
    const unreadRecord: UnreadRow[] = []
    const alone: UnreadRow[] = []
    const small: UnreadRow[] = []
    for (const row of rows) {
      const size = sizeOf(row)
      // Gone at page time (no version), or stored past the ceiling: recorded without a read, with the
      // page's version as it is (a gone row's null is never replaced: the database answers it `gone`).
      // Too large either way, so a row that is somehow there is never stored as naming nothing.
      if (row.version === null || size > MAX_STORED_BYTES) unreadRecord.push(row)
      // The page's lane: the one row it handed out large (stored large, or marked when its upgrade was refused).
      else if (row.large === true) large.push(row)
      // Claimed before and not recorded (backed off, or its claim ran out): alone, so a heavy row is found.
      else if (Number(row.attempts) > 1) alone.push(row)
      else small.push(row)
    }
    // The large row first: until it is recorded or backed off, no process is handed another.
    for (const row of large) await readAndRecord(place, [row], counts, true)
    if (unreadRecord.length > 0) await record(place, unreadRecord.map((row) => tooLargeEntry(row, row.version)), counts)
    for (const row of alone) await readAndRecord(place, [row], counts)
    for (const batch of smallBatches(small)) await readAndRecord(place, batch, counts)
  }

  const logPlace = (place: StoredFileNamePlace, counts: Counts) => {
    // The rows still waiting for the large slot are left: read on a later page, as large.
    counts.left += waiting(place).size
    waiting(place).clear()
    total.filled += counts.filled
    total.tooLarge += counts.tooLarge
    total.left += counts.left
    if (counts.filled > 0 || counts.tooLarge > 0 || counts.left > 0) {
      log.info({ place, filled: counts.filled, tooLarge: counts.tooLarge, left: counts.left }, "[stored-file-names] recorded the file names of settled rows")
    }
  }

  const first = ((Math.trunc(deps.firstPlace ?? 0) % STORED_FILE_NAME_PLACES.length) + STORED_FILE_NAME_PLACES.length) % STORED_FILE_NAME_PLACES.length
  const places = [...STORED_FILE_NAME_PLACES.slice(first), ...STORED_FILE_NAME_PLACES.slice(0, first)]
  for (const place of places) {
    const counts: Counts = { filled: 0, tooLarge: 0, left: 0 }
    /** The rows this pass has handled in this place. */
    const seen = new Set<string>()
    try {
      while (spent < settings.passStoredBytes) {
        await beforeCall()
        const { data, error } = await rpc("file_names_unread_page", { p_place: place, p_limit: PAGE, p_lease_seconds: LEASE_SECONDS })
        if (error) {
          if (isMissing(error)) throw new Missing()
          log.warn({ place, error: codeOf(error) }, "[stored-file-names] claiming unread rows failed; the next pass goes on")
          throw new EndPass()
        }
        const rows = (Array.isArray(data) ? data : []) as UnreadRow[]
        if (rows.length === 0) break
        // Every row of the page is claimed by this pass now, by its queued_at as the page spelled it and its attempts
        // (a row handed out again by its new claim's).
        for (const row of rows) claims.set(claimKey(place, row.row_id), { queuedAt: row.queued_at, attempts: Number(row.attempts) })
        // A row a whole read did not read, refused the large slot, and now handed out as the large row: never read
        // in this pass, so read now, under this page's claim (its stored bytes already counted against the pass).
        const back = (row: UnreadRow) => row.large === true && waiting(place).has(row.row_id)
        const again = rows.filter((row) => seen.has(row.row_id) && !back(row))
        const fresh = rows.filter((row) => !seen.has(row.row_id) || back(row))
        for (const row of fresh) {
          if (waiting(place).delete(row.row_id)) continue
          seen.add(row.row_id)
          const size = sizeOf(row)
          if (Number.isFinite(size)) spent += size
        }
        // Handled earlier in this pass and handed out again (written since, a back-off or a claim run out):
        // read on a later pass, never twice in one. Backed off first, so a large one's claim is released
        // before the fresh rows are read. (One that was waiting for the large slot is counted left here, once.)
        if (again.length > 0) {
          const uncounted = again.filter((row) => waiting(place).delete(row.row_id)).length
          await defer(place, again.map((row) => row.row_id), counts, true)
          counts.left += uncounted
        }
        // Nothing new: the queue has come round to rows this pass has had.
        if (fresh.length === 0) break
        await page(place, fresh, counts)
      }
    } catch (err) {
      if (err instanceof Missing) {
        logPlace(place, counts)
        if (!missingLogged) {
          missingLogged = true
          log.info("[stored-file-names] the database has no stored-file-names functions yet; the filler waits for them")
        }
        return total
      }
      logPlace(place, counts)
      if (!(err instanceof EndPass)) log.warn({ place, error: reasonOf(err) }, "[stored-file-names] the pass stopped; the next pass goes on")
      return total
    }
    logPlace(place, counts)
    if (spent >= settings.passStoredBytes) break
  }
  return total
}

/**
 * Runs a pass at once, then every `intervalMs` (a pass still running skips its
 * turn), each pass starting at the next place in turn.
 * `STORED_FILE_NAMES_FILLER=off`: nothing runs. Returns the stop the server's
 * `onClose` awaits: it ends the running pass at its next call (and a read in
 * progress with its worker), and waits for it.
 */
export function startStoredFileNamesFiller(log: FastifyBaseLogger): () => Promise<void> {
  const settings = storedFileNamesSettings()
  if (!settings.enabled) {
    log.info("[stored-file-names] the filler is off (STORED_FILE_NAMES_FILLER=off)")
    return async () => {}
  }
  let stopped = false
  let pending: Promise<void> | undefined
  let passes = 0
  const tick = (): void => {
    if (stopped || pending) return
    // Each pass starts at the next place, so a backlog in one cannot starve the others.
    pending = fillStoredFileNamesOnce(log, settings, { stopped: () => stopped, firstPlace: passes++ })
      .then(() => undefined, () => undefined)
      .finally(() => {
        pending = undefined
      })
  }
  const timer = setInterval(tick, settings.intervalMs)
  timer.unref()
  tick()
  return async () => {
    stopped = true
    clearInterval(timer)
    if (pending) {
      await stopNamesThread()
      await pending
    }
  }
}
