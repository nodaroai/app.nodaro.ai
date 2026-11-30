// tools/__tests__/deferred-index-progress.test.mjs
// What the deferred-index runner says about a build's cost and progress
// (backend/scripts/lib/deferred-index-progress.mjs): the sample it takes, the
// scan that sample projects, whether a build fits the time left, and the line
// it prints for each progress reading.
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  budgetRefusal,
  checkedCount,
  checkedMemory,
  describeProjection,
  formatDuration,
  progressLine,
  projectScanSeconds,
  samplePercent,
} from "../../backend/scripts/lib/deferred-index-progress.mjs"

test("durations read as a person reads them", () => {
  assert.equal(formatDuration(0), "0s")
  assert.equal(formatDuration(42.4), "42s")
  assert.equal(formatDuration(89), "89s")
  assert.equal(formatDuration(12 * 60), "12m")
  assert.equal(formatDuration(3 * 3600 + 5 * 60), "3h 05m")
  assert.equal(formatDuration(47 * 3600), "47h 00m")
  assert.equal(formatDuration(52 * 3600), "2d 04h")
  assert.equal(formatDuration(-1), "unknown")
  assert.equal(formatDuration(Number.NaN), "unknown")
})

test("the sample is about 2000 rows by reltuples, else about 200 pages, between 0.01% and 100%", () => {
  assert.equal(samplePercent({ reltuples: 2_000_000, relpages: 400_000 }), 0.1)
  assert.equal(samplePercent({ reltuples: 40_000_000, relpages: 1 }), 0.01, "never below 0.01%")
  assert.equal(samplePercent({ reltuples: 500, relpages: 10 }), 100, "a small table is read whole")
  assert.equal(samplePercent({ reltuples: -1, relpages: 20_000 }), 1, "never analyzed: by pages")
  assert.equal(samplePercent({ reltuples: 0, relpages: 0 }), 100)
  assert.equal(samplePercent({}), 100)
  assert.equal(samplePercent({ reltuples: 3_000_000 }), 0.0667, "four decimals at most")
})

test("the scan is the sample's time scaled by its share of the blocks; a timed-out sample is a lower bound", () => {
  assert.deepEqual(projectScanSeconds({ sampleSeconds: 6, percent: 0.1 }), { seconds: 6000, lowerBound: false })
  assert.deepEqual(projectScanSeconds({ sampleSeconds: 120, percent: 0.05, timedOut: true }), { seconds: 240_000, lowerBound: true })
  assert.deepEqual(projectScanSeconds({ sampleSeconds: 0.02, percent: 100 }), { seconds: 0.02, lowerBound: false })
  assert.deepEqual(projectScanSeconds({ sampleSeconds: Number.NaN, percent: 1 }), { seconds: null, lowerBound: false })
  assert.deepEqual(projectScanSeconds({ sampleSeconds: 1, percent: 0 }), { seconds: null, lowerBound: false })
  assert.equal(describeProjection({ seconds: 6000, lowerBound: false }), "about 1h 40m")
  assert.equal(describeProjection({ seconds: 240_000, lowerBound: true }), "more than 2d 18h")
  assert.equal(describeProjection({ seconds: null, lowerBound: false }), "unknown")
})

test("a build projected past the time left, or with no time left, is not started; one that fits, or has no projection while time is left, or no limit, is", () => {
  const long = { seconds: 9 * 3600, lowerBound: false }
  const refusal = budgetRefusal({ projection: long, leftSeconds: 4 * 3600 })
  assert.match(refusal, /^not started: its scan alone is projected at about 9h 00m, longer than the 4h 00m this run has left \(MAX_BUILD_MINUTES\)$/)
  assert.match(budgetRefusal({ projection: { seconds: 600, lowerBound: true }, leftSeconds: 300 }), /more than 10m/)
  assert.equal(budgetRefusal({ projection: { seconds: 600, lowerBound: false }, leftSeconds: -5 }), "not started: this run has no time left (MAX_BUILD_MINUTES)")
  assert.equal(budgetRefusal({ projection: { seconds: null, lowerBound: false }, leftSeconds: 0 }), "not started: this run has no time left (MAX_BUILD_MINUTES)", "no estimate does not start a build with no time left")
  assert.equal(budgetRefusal({ projection: long, leftSeconds: 10 * 3600 }), null)
  assert.equal(budgetRefusal({ projection: { seconds: null, lowerBound: false }, leftSeconds: 1 }), null)
  assert.equal(budgetRefusal({ projection: long, leftSeconds: null }), null)
})

test("a progress reading names the phase, the blocks done and what is left at this rate", () => {
  assert.equal(
    progressLine({ state: "active", phase: "building index: scanning table", blocks_done: "250", blocks_total: "1000", tuples_done: "0", tuples_total: "0", lockers_done: "0", lockers_total: "0" }, 600),
    "building index: scanning table: 250 of 1000 blocks (25.0%), about 30m more at this rate; 10m so far",
  )
  assert.equal(
    progressLine({ state: "active", phase: "building index: loading tuples in tree", blocks_done: "0", blocks_total: "0", tuples_done: "40", tuples_total: "80", lockers_total: "0" }, 120),
    "building index: loading tuples in tree: 40 of 80 rows (50.0%); 2m so far",
  )
})

test("a progress reading names the transaction a build waits for, and a session with no progress row yet", () => {
  assert.equal(
    progressLine({
      state: "active", wait_event_type: "Lock", wait_event: "virtualxid",
      phase: "waiting for old snapshots", blocks_total: "0", tuples_total: "0",
      lockers_done: "1", lockers_total: "3", current_locker_pid: 4242,
      locker_state: "idle in transaction", locker_application: "worker", locker_xact_seconds: 7300,
    }, 1800),
    "waiting for old snapshots; waiting for transactions: 1 of 3 done (now pid 4242: idle in transaction, its transaction open 2h 02m, worker); waits on Lock/virtualxid; 30m so far",
  )
  assert.equal(progressLine({ state: "active", phase: null }, 30), "no progress reported yet (session active); 30s so far")
})

test("memory (at most 2GB), minutes and seconds are checked before they reach a SET", () => {
  for (const ok of ["1GB", "2GB", "2048MB", "512MB", "65536kB"]) assert.equal(checkedMemory(ok), ok)
  for (const bad of ["0MB", "1 GB", "1gb", "1TB", "3GB", "2049MB", "1GB'; SELECT 1", "", undefined]) assert.equal(checkedMemory(bad), null, String(bad))
  assert.equal(checkedCount("240"), 240)
  for (const bad of ["0", "-5", "1.5", "60s", "", undefined]) assert.equal(checkedCount(bad), null, String(bad))
})
