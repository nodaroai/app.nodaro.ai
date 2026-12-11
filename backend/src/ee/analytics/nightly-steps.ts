import { config } from "../../lib/config.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { recordMissedFirstPayments } from "../billing/first-payment-repair.js"
import { getStripe } from "../billing/stripe-client.js"
import { isLoopsConfigured } from "../lib/loops-client.js"
import { runChecks, saveChecks } from "./checks/run.js"
import { pullClarity } from "./clarity.js"
import { compute, type Computed } from "./compute.js"
import { loadFacts, type Facts } from "./facts/load.js"
import { FIRST_DAY, REFRESH_DAYS, refreshDays, unsettledFrom } from "./facts/refresh.js"
import { dayNumber, dayOf } from "./facts/types.js"
import { readAllNames } from "./known-names.js"
import type { ExperimentSettings, Member } from "./models/experiment.js"
import type { StartedBy } from "./cron.js"
import type { NightlyStep, StepOutcome } from "./nightly.js"
import { warehouseRowsAsCopied, warehouseTablesAsCopied } from "./provider-details-view.js"
import { clearSegments, segmentDeps, syncSegments, type SegmentReport } from "./segments.js"
import { forgetOld, readExperiment, readMembers, saveComputed } from "./store.js"
import { pullPayments } from "./stripe/pull-payments.js"
import { paymentsOff } from "./stripe/source.js"
import { countAccountsFrom, daysState, kindReadAt, moneyReadAt, warehouseState } from "./sync-state.js"
import { copyTables, type TableCopy } from "./warehouse/copy.js"
import { USERS_TABLE, WAREHOUSE_TABLES } from "./warehouse/data-map.js"
import { forgetDeleted } from "./warehouse/forget.js"
import { DATASET_DESCRIPTION, warehouseSetup, warehouseStore } from "./warehouse/setup.js"
import { needsOf, type RowContext } from "./warehouse/rows.js"
import { readCreditUnitChange, readSource } from "./warehouse/source-reader.js"
import type { Row, WarehouseTable } from "./warehouse/types.js"

/**
 * The steps of a night, in order: the money first, then the days, then the
 * numbers from both, the checks that hold them to what is outside, what the
 * mailing tool is told, and at the end the warehouse, so it has tonight's
 * numbers: the accounts, forgetting who is not among them, and then the rest.
 */

interface Night {
  facts: Facts | null
  computed: Computed | null
  experiment: { settings: ExperimentSettings; members: readonly Member[] } | null
  /** When the copy of the accounts began. */
  accountsAt: string
}

/** "3 of 8 failed: charges: rate limited". */
function problemOf(what: string, failed: readonly { readonly name: string; readonly problem?: string }[], of: number): string | undefined {
  if (failed.length === 0) return undefined
  return `${failed.length} of ${of} ${what} failed: ${failed.map((f) => `${f.name}: ${f.problem ?? "no reason"}`).join("; ")}`
}

function outcome(problem: string | undefined, detail: StepOutcome["detail"]): StepOutcome {
  return { ...(problem ? { problem } : {}), ...(detail ? { detail } : {}) }
}

/** What a plan's first payment is found in: without a fresh read of both, nothing is written from them. */
const FIRST_PAYMENT_KINDS: ReadonlySet<string> = new Set(["invoices", "charges"])

/** A plan's first payment the webhook could not record, written from what was just read (ee/billing/first-payment-repair.ts). */
async function firstPayments(failed: readonly { readonly name: string }[]): Promise<{ readonly written?: number; readonly problem?: string }> {
  if (failed.some((f) => FIRST_PAYMENT_KINDS.has(f.name))) return {}
  try {
    return { written: (await recordMissedFirstPayments()).written }
  } catch (err) {
    return { problem: `first payments: ${err instanceof Error ? err.message : String(err)}` }
  }
}

async function money(): Promise<StepOutcome> {
  const pulls = await pullPayments()
  const failed = pulls.filter((p) => p.status === "failed").map((p) => ({ name: p.kind, problem: p.problem }))
  const repair = await firstPayments(failed)
  const problem = [problemOf("kinds", failed, pulls.length), repair.problem].filter((p): p is string => p !== undefined).join("; ") || undefined
  return outcome(problem, {
    rows: pulls.reduce((sum, p) => sum + p.rows, 0),
    kinds: pulls.length - failed.length,
    ...(repair.written !== undefined ? { firstPayments: repair.written } : {}),
  })
}

const resumeFrom = (countedTo: string | null): string => {
  const from = countedTo === null ? FIRST_DAY : dayOf(dayNumber(countedTo) - REFRESH_DAYS)
  return from > FIRST_DAY ? from : FIRST_DAY
}

async function days(now: number): Promise<StepOutcome> {
  const state = daysState()
  const { full, countedTo, countedOn } = await state.read()
  const today = new Date(now).toISOString().slice(0, 10)
  // The first time counts everything, and goes on where it stopped: what it counted last may have been a day that was not over.
  const since = full ? (countedOn === null ? null : unsettledFrom(countedOn, today)) : resumeFrom(countedTo)
  // It notes only how much further it got: cut short again, it would else begin further back each time.
  const note = async (to: string): Promise<void> => (countedTo === null || to > countedTo ? state.note(to) : undefined)
  const counted = await refreshDays(today, since, full ? {} : { counted: note })
  await state.save(counted.customerDays + counted.modelDays, !full)
  return { detail: { ...counted, full: !full } }
}

async function numbers(night: Night, now: number): Promise<StepOutcome> {
  const moneyAt = await moneyReadAt()
  // Half of it read would say that nobody paid, and that would be kept and told.
  if (moneyAt === null && paymentsOff() === null) throw new Error("the payment account was not read whole yet, so nobody's money can be told")
  const settings = await readExperiment()
  const members = await readMembers(settings.key)
  const facts = await loadFacts(now, { moneyAt, plansAt: await kindReadAt("subscriptions"), invoicesAt: await kindReadAt("invoices") })
  const computed = compute({ facts, experiment: { settings, members } })
  const saved = await saveComputed(computed, facts.today, settings.key, now)
  night.facts = facts
  night.computed = computed
  night.experiment = { settings, members: [...members, ...computed.entering] }
  return { detail: { customers: saved.saved, days: saved.days, entering: computed.entering.length } }
}

async function checks(night: Night, now: number): Promise<StepOutcome> {
  if (!night.computed) throw new Error("there are no numbers to check")
  const stripe = paymentsOff() === null ? { client: getStripe(), apiKey: config.STRIPE_SECRET_KEY ?? "" } : null
  const report = await runChecks({ now, results: night.computed.results, stripe })
  await saveChecks(report.checks, now)
  const passed = report.checks.filter((c) => c.ok === true).length
  const failed = report.checks.filter((c) => c.ok === false)
  return outcome(report.problems.length > 0 ? report.problems.join("; ") : undefined, {
    passed, notYet: report.checks.filter((c) => c.ok === null).length, failed: failed.length, which: failed.map((c) => `${c.name} ${c.period}`).join(", ") || null,
  })
}

const toldOf = (report: SegmentReport): StepOutcome["detail"] => ({
  changed: report.changed, sent: report.sent, cleared: report.cleared, notThere: report.notThere, failed: report.failed, waiting: report.waiting,
})

async function segments(night: Night): Promise<StepOutcome> {
  // What may no longer be told is taken back also when there is nothing new to tell.
  if (!night.computed || !night.facts || !night.experiment) return outcome("there are no numbers to tell", toldOf(await clearSegments(segmentDeps())))
  const report = await syncSegments(night.computed.health, night.experiment, night.facts.consented, segmentDeps())
  return outcome(report.problem, toldOf(report))
}

/** How many accounts the list must have, for one that lost most of them to be told from a read that went wrong. */
const expectedRows = async (table: WarehouseTable, startedAt: number): Promise<number | undefined> =>
  table.name === USERS_TABLE.name ? countAccountsFrom(new Date(startedAt).toISOString()) : undefined

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What was read; null where it was not asked for, or could not be, and then why. */
interface ReadOrNot<T> {
  readonly value: T | null
  readonly problem?: string
}

async function readIf<T>(wanted: boolean, read: () => Promise<T>): Promise<ReadOrNot<T>> {
  if (!wanted) return { value: null }
  try {
    return { value: await read() }
  } catch (err) {
    return { value: null, problem: wordsOf(err) }
  }
}

/** What the tables' rows are told by, read only where one of them needs it: what cannot be read stops those that do, and never the list of accounts, by which who is gone is forgotten. */
async function tellingOf(tables: readonly WarehouseTable[]) {
  const needs = new Set(tables.flatMap(needsOf))
  const names = await readIf(needs.has("names"), readAllNames)
  const unit = await readIf(needs.has("creditUnit"), async () => ({ changedAt: await readCreditUnitChange() }))
  return {
    context: { creditUnit: unit.value, names: names.value },
    missing: { ...(names.problem ? { names: names.problem } : {}), ...(unit.problem ? { creditUnit: unit.problem } : {}) },
  }
}

/** A table's rows as the warehouse is given them where provider details are hidden: without those that are not served (provider-details-view.ts). */
async function* readAsCopied(table: WarehouseTable, since: string | null, context: RowContext): AsyncGenerator<readonly Row[]> {
  for await (const rows of readSource(table, since, context)) yield warehouseRowsAsCopied(table.name, rows)
}

async function copy(all: typeof WAREHOUSE_TABLES): Promise<StepOutcome> {
  const store = warehouseStore()
  if (!store) throw new Error(warehouseSetup().problems.join(" ") || "the warehouse is not set up")
  await store.ensureDataset(DATASET_DESCRIPTION)
  const tables = warehouseTablesAsCopied(all)
  const read = providerDetailsHidden() ? { read: readAsCopied } : {}
  const copies: readonly TableCopy[] = await copyTables(tables, { store, state: warehouseState(), ...(await tellingOf(tables)), expected: expectedRows, ...read })
  // Also one that was copied and could not be remembered: it would be read again from where it was, for ever.
  const problems = copies.filter((c) => c.problem !== undefined).map((c) => ({ name: c.table, problem: c.problem }))
  return outcome(problemOf("tables", problems, copies.length), {
    tables: copies.filter((c) => c.status === "ok").length, read: copies.reduce((sum, c) => sum + c.read, 0), changed: copies.reduce((sum, c) => sum + c.changed, 0),
  })
}

async function accounts(night: Night, now: number): Promise<StepOutcome> {
  night.accountsAt = new Date(now).toISOString()
  return copy([USERS_TABLE])
}

async function forget(night: Night): Promise<StepOutcome> {
  const store = warehouseStore()
  if (!store) throw new Error("the warehouse is not set up")
  const tables = await forgetDeleted(WAREHOUSE_TABLES, { store, users: USERS_TABLE, accountsInApp: () => countAccountsFrom(night.accountsAt) })
  const failed = tables.filter((t) => t.status !== "ok").map((t) => ({ name: t.table, problem: t.problem }))
  return outcome(problemOf("tables", failed, tables.length), { people: Math.max(0, ...tables.map((t) => t.people)), rows: tables.reduce((sum, t) => sum + t.rows, 0) })
}

/** The recording tool answers for the 24 hours before it is asked: only the night's own run asks, so no hour is counted twice. */
function recordingsOff(startedBy: StartedBy): string | null {
  if (config.CLARITY_EXPORT_TOKEN.trim() === "") return "there is no token of the recording tool"
  return startedBy === "schedule" ? null : "it is read by the night's own run only"
}

export function nightlySteps(now: () => number = Date.now, startedBy: StartedBy = "schedule"): readonly NightlyStep[] {
  const night: Night = { facts: null, computed: null, experiment: null, accountsAt: "" }
  const today = () => new Date(now()).toISOString().slice(0, 10)
  const noWarehouse = () => (warehouseSetup().wanted ? null : "there is no warehouse")
  return [
    { name: "money", off: paymentsOff, run: money },
    { name: "days", run: () => days(now()) },
    { name: "numbers", needs: ["days"], run: () => numbers(night, now()) },
    { name: "checks", needs: ["numbers"], run: () => checks(night, now()) },
    {
      name: "recordings",
      off: () => recordingsOff(startedBy),
      run: async () => ({ detail: await pullClarity({ token: config.CLARITY_EXPORT_TOKEN.trim(), now: now() }) }),
    },
    { name: "segments", off: () => (isLoopsConfigured() ? null : "there is no mailing tool here"), run: () => segments(night) },
    { name: "accounts", off: noWarehouse, run: () => accounts(night, now()) },
    { name: "forget", needs: ["accounts"], off: noWarehouse, run: () => forget(night) },
    { name: "warehouse", off: noWarehouse, run: () => copy(WAREHOUSE_TABLES.filter((t) => t.name !== USERS_TABLE.name)) },
    { name: "old", run: async () => ({ detail: await forgetOld(today()) }) },
  ]
}
