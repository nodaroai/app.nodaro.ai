// What the deferred-index runner (build-deferred-indexes.mjs) says about a
// build's cost and progress: how much of a table it samples, what that sample
// projects for the whole scan, whether a build fits the time a run has left,
// and one line per progress reading of pg_stat_progress_create_index.
//
// Pure: every function takes numbers or a row its caller read and reads
// nothing itself. Tested by tools/__tests__/deferred-index-progress.test.mjs.

/** A duration in seconds, as a person reads it: "40s", "12m", "3h 05m", "2d 04h". */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "unknown"
  if (seconds < 90) return `${Math.round(seconds)}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`
  return `${Math.floor(hours / 24)}d ${String(hours % 24).padStart(2, "0")}h`
}

const SAMPLE_ROWS = 2000
const SAMPLE_PAGES = 200

/**
 * The share of a table's blocks (TABLESAMPLE SYSTEM, in percent) whose rows
 * make a sample of about 2000 rows, by the table's statistics (pg_class):
 * reltuples when the table was ever analyzed, else relpages (about 200 pages).
 * Between 0.01 and 100, four decimals at most (a literal in the query).
 */
export function samplePercent({ reltuples, relpages }) {
  let percent = 100
  if (Number.isFinite(reltuples) && reltuples > 0) percent = (SAMPLE_ROWS / reltuples) * 100
  else if (Number.isFinite(relpages) && relpages > 0) percent = (SAMPLE_PAGES / relpages) * 100
  return Math.min(100, Math.max(0.01, Math.round(percent * 10_000) / 10_000))
}

/**
 * The time the whole table's scan takes at the sample's rate. SYSTEM sampling
 * reads `percent` of the blocks and runs the index's function on each of
 * their rows the index covers, as the build does on all of them, so the scan
 * is the sample's time scaled by 100 / percent. A sample the statement timeout
 * stopped gives a lower bound. GIN's own work (sorting and writing the
 * entries, the second scan that validates the index) comes on top.
 */
export function projectScanSeconds({ sampleSeconds, percent, timedOut = false }) {
  if (!Number.isFinite(sampleSeconds) || sampleSeconds < 0 || !(percent > 0)) return { seconds: null, lowerBound: false }
  return { seconds: sampleSeconds * (100 / percent), lowerBound: Boolean(timedOut) }
}

/** "about 3h 05m", "more than 9h 10m" or "unknown", for a projection. */
export function describeProjection({ seconds, lowerBound }) {
  if (seconds === null) return "unknown"
  return `${lowerBound ? "more than" : "about"} ${formatDuration(seconds)}`
}

/**
 * Why a build is not started under a time budget, or null when it fits: the
 * run has no time left, or the build's projected scan alone is longer than
 * the time it has. A build with no projection is started while time is left
 * (nothing says it will not fit).
 */
export function budgetRefusal({ projection, leftSeconds }) {
  if (leftSeconds === null) return null
  if (leftSeconds <= 0) return "not started: this run has no time left (MAX_BUILD_MINUTES)"
  if (projection.seconds === null || projection.seconds <= leftSeconds) return null
  return `not started: its scan alone is projected at ${describeProjection(projection)}, longer than the ${formatDuration(Math.max(0, leftSeconds))} this run has left (MAX_BUILD_MINUTES)`
}

const num = (v) => (v === null || v === undefined ? null : Number(v))
const pct = (done, total) => `${((done / total) * 100).toFixed(1)}%`

/**
 * One reading of a build in progress, from its row of pg_stat_activity joined
 * to its row of pg_stat_progress_create_index and to the session it waits on
 * (`current_locker_pid`), if any. `elapsedSeconds` is the build's time so far;
 * a scan's remaining time is projected from it.
 */
export function progressLine(row, elapsedSeconds) {
  const parts = []
  if (!row.phase) {
    parts.push(`no progress reported yet (session ${row.state ?? "unknown"})`)
  } else {
    const blocksTotal = num(row.blocks_total)
    const blocksDone = num(row.blocks_done)
    const tuplesTotal = num(row.tuples_total)
    const tuplesDone = num(row.tuples_done)
    let line = row.phase
    if (blocksTotal > 0) {
      line += `: ${blocksDone} of ${blocksTotal} blocks (${pct(blocksDone, blocksTotal)})`
      if (blocksDone > 0 && blocksDone < blocksTotal && elapsedSeconds > 0) {
        line += `, about ${formatDuration((elapsedSeconds * (blocksTotal - blocksDone)) / blocksDone)} more at this rate`
      }
    } else if (tuplesTotal > 0) {
      line += `: ${tuplesDone} of ${tuplesTotal} rows (${pct(tuplesDone, tuplesTotal)})`
    }
    parts.push(line)
    const lockersTotal = num(row.lockers_total)
    if (lockersTotal > 0) {
      let wait = `waiting for transactions: ${num(row.lockers_done)} of ${lockersTotal} done`
      if (row.current_locker_pid) {
        const age = num(row.locker_xact_seconds)
        wait += ` (now pid ${row.current_locker_pid}: ${row.locker_state ?? "unknown"}${age !== null ? `, its transaction open ${formatDuration(age)}` : ""}${row.locker_application ? `, ${row.locker_application}` : ""})`
      }
      parts.push(wait)
    }
  }
  if (row.wait_event_type) parts.push(`waits on ${row.wait_event_type}/${row.wait_event}`)
  return `${parts.join("; ")}; ${formatDuration(elapsedSeconds)} so far`
}

const MAX_MEMORY_KB = 2 * 1024 * 1024

/**
 * A maintenance_work_mem value (`512MB`, `2GB`, `65536kB`) of at most 2GB, or
 * null. A GIN build holds its entries in up to this much of the database
 * server's memory; past what the server has, it is killed and every session
 * restarts.
 */
export function checkedMemory(value) {
  const m = typeof value === "string" ? /^([1-9][0-9]*)(kB|MB|GB)$/.exec(value) : null
  if (!m) return null
  const kb = Number(m[1]) * { kB: 1, MB: 1024, GB: 1024 * 1024 }[m[2]]
  return kb <= MAX_MEMORY_KB ? value : null
}

/** A whole number of minutes or seconds above 0, or null. */
export function checkedCount(value) {
  return typeof value === "string" && /^[1-9][0-9]*$/.test(value) ? Number(value) : null
}
