import { providerDetailsHidden } from "../../lib/provider-details.js"
import { hiddenProviderNames, replaceProviderNames, withoutProviderNamesDeep } from "../../lib/provider-names.js"
import { priceIdShown } from "../billing/model-pricing-served.js"
import { CHECK_NAMES, type CheckName } from "./checks/compare.js"
import type { Sources } from "./compute.js"
import type { SourceValue, ValueTotals } from "./models/value.js"
import { statusOf, type StepDetail, type StepReport } from "./nightly.js"
import type { AtRiskPage, CheckRow, HealthView, Numbers } from "./read.js"
import { LANES, OTHER_NAME } from "./run-names.js"
import type { PersonExport } from "./warehouse/export-person.js"
import type { Row, WarehouseTable } from "./warehouse/types.js"

/**
 * The customer numbers as served where provider details are hidden
 * (lib/provider-details.ts): nothing of what runs cost the platform, nor
 * anything worked out from it (a customer's or a source's value, margin and
 * payback), nor the providers' invoices or the checks held to them, nor which
 * provider or lane served a run (a price id named for a lane reads as its
 * model's rung). Revenue, people and counts stay. One place, so the
 * admin's screens, the admin's assistant and the warehouse leave out the same.
 *
 * Each function answers its input as it came (the same object) unless details
 * are hidden, so with the variable unset every answer is the one served before.
 */

/** A source's fields that come from what its accounts' runs cost the platform. */
const SOURCE_COST_FIELDS = ["cost", "payersCost", "freeCost", "value", "valuePerSignup", "valuePerPayer", "marginPerPayer", "paybackMonths", "neverPaysBack"] as const
/** The totals' fields that come from it. */
const TOTALS_COST_FIELDS = ["cost", "value"] as const
/** The checks that hold what runs cost the platform to the invoices, or to itself counted another way. */
const COST_CHECKS: readonly CheckName[] = ["model-cost", "cost-agrees"]
const isCostCheck = (name: CheckName): boolean => COST_CHECKS.includes(name)
/** The nightly step that makes the checks: it names each that failed, and each that could not be made. */
const CHECKS_STEP = "checks"
/** Between two checks' problems (`<check>: <why>`, joined by "; " in checks/run.ts), whatever a why says. */
const PROBLEM_SEAM = new RegExp(`; (?=(?:${CHECK_NAMES.join("|")}): )`)

/**
 * Per table of a person's export and of the warehouse, the columns that name
 * the provider that served a run or say what it cost the platform (and the
 * value worked out from that cost). Held to the warehouse map by
 * provider-details-view.test.ts.
 */
export const EXPORT_COLUMNS_HIDDEN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  jobs: ["provider", "asked_provider", "provider_cost_usd"],
  copilot_turns: ["lane", "cost_usd"],
  llm_calls: ["lane", "cost_usd"],
  customer_days: ["cost_usd"],
  customer_old_days: ["cost_usd"],
  customer_health: ["value_usd"],
  deleted_runs: ["lane", "cost_usd"],
})

/**
 * Per table of a person's export and of the warehouse, the columns that hold
 * the price id a run was charged at (`usage_logs.action`), which can name the
 * lane that served it (`<feature>:premium-direct`): served through
 * `priceIdShown`, as the admin usage read serves it (migration 947). Held to
 * the warehouse map by provider-details-view.test.ts.
 */
export const PRICE_ID_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  usage: ["price_id"],
})

type Without<T, K extends PropertyKey> = Omit<T, Extract<keyof T, K>>

function omit<T extends object, K extends PropertyKey>(value: T, keys: readonly K[]): Without<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !(keys as readonly PropertyKey[]).includes(key))) as Without<T, K>
}

/** `row` with each of `columns` that holds a price id as `priceIdShown` serves it: the same row when none changes. Never mutates. */
function withPriceIdsShown<R extends Readonly<Record<string, unknown>>>(row: R, columns: readonly string[]): R {
  const changed = columns.flatMap((column) => {
    const id = row[column]
    if (typeof id !== "string") return []
    const shown = priceIdShown(id)
    return shown === id ? [] : [[column, shown] as const]
  })
  return changed.length === 0 ? row : ({ ...row, ...Object.fromEntries(changed) } as R)
}

export const sourceWithoutCost = (source: SourceValue) => omit(source, SOURCE_COST_FIELDS)
export const totalsWithoutCost = (totals: ValueTotals) => omit(totals, TOTALS_COST_FIELDS)

/** What each source of customers is worth, as served. */
export function sourcesAsServed(sources: Sources | null) {
  if (sources === null || !providerDetailsHidden()) return sources
  return { sources: sources.sources.map(sourceWithoutCost), totals: totalsWithoutCost(sources.totals) }
}

/** The company's numbers, as served: without what runs cost by month, and the sources without their cost. */
export function numbersAsServed(numbers: Numbers) {
  if (!providerDetailsHidden()) return numbers
  const { costs: _costs, ...rest } = numbers
  return { ...rest, sources: sourcesAsServed(rest.sources) }
}

/** The checks, as served: without those of what runs cost the platform. */
export function checksAsServed<C extends Pick<CheckRow, "name">>(checks: readonly C[]): readonly C[] {
  return providerDetailsHidden() ? checks.filter((c) => !isCostCheck(c.name)) : checks
}

const namesCostCheck = (words: string, after: string): boolean => COST_CHECKS.some((name) => words.startsWith(`${name}${after}`))

function problemWithoutCostChecks(problem: string): string | undefined {
  const kept = problem.split(PROBLEM_SEAM).filter((p) => !namesCostCheck(p, ": "))
  return kept.length > 0 ? kept.join("; ") : undefined
}

/**
 * The checks step's counts that name no check. How many of them were checks of
 * what runs cost is not kept with the run, so they cannot be counted again
 * without those checks, and are left out rather than served with them in.
 */
const COUNTS_OF_UNNAMED_CHECKS = ["passed", "notYet"] as const

/** `which` lists every check that failed (`<check> <period>`, joined by ", "), so `failed` is counted again from what is kept. */
function detailWithoutCostChecks(detail: StepDetail): StepDetail {
  const counted: StepDetail = omit(detail, COUNTS_OF_UNNAMED_CHECKS)
  const { which, failed } = detail
  if (typeof which !== "string") return counted
  const kept = which.split(", ").filter((w) => !namesCostCheck(w, " "))
  return { ...counted, which: kept.length > 0 ? kept.join(", ") : null, ...(typeof failed === "number" ? { failed: kept.length } : {}) }
}

/** A step of a run as it is read: its name, and how it went. */
type ServedStep = Pick<StepReport, "step"> & { readonly status?: string }

/**
 * The checks step of a run, as served: naming no check that is not served. A
 * step fails only by what it names (a check that could not be made, or a
 * throw), so one whose every problem was a check of what runs cost went well,
 * as served.
 */
function checksStepAsServed<S extends ServedStep>(step: S): S {
  if (step.step !== CHECKS_STEP) return step
  const { problem, detail, ...rest } = step as S & Partial<Pick<StepReport, "problem" | "detail">>
  const served = problem === undefined ? undefined : problemWithoutCostChecks(problem)
  const failedOnlyByHidden = step.status === "failed" && problem !== undefined && served === undefined
  return {
    ...rest,
    ...(failedOnlyByHidden ? { status: "ok" } : {}),
    ...(served === undefined ? {} : { problem: served }),
    ...(detail === undefined ? {} : { detail: detailWithoutCostChecks(detail) }),
  } as unknown as S
}

/**
 * A run with its steps as served. Its status is worked out from its steps
 * again, but only where it was worked out from them in the first place: a run
 * still going, or one that died and was closed as failed, keeps its own.
 */
function runAsServed<R extends { readonly status?: string; readonly steps: readonly ServedStep[] }>(run: R): R {
  const steps = run.steps.map(checksStepAsServed)
  const fromSteps = run.status === statusOf(run.steps)
  return { ...run, steps, ...(fromSteps ? { status: statusOf(steps) } : {}) }
}

/**
 * The nightly runs, as served: the checks step naming no check that is not
 * served, the step's and the run's status told by what is served, and what
 * went wrong in the platform's own words with no provider named in them.
 * Served before anything is taken out of them (a key reads no step's words),
 * so the status is told from the words as they were.
 */
export function runsAsServed<R extends { readonly status?: string; readonly steps: readonly ServedStep[] }>(runs: readonly R[]): readonly R[] {
  if (!providerDetailsHidden()) return runs
  return withoutProviderNamesDeep(runs.map(runAsServed))
}

/** One account's health, as served: without its value (what it paid less what its runs cost). */
export function healthAsServed<H extends HealthView>(health: H) {
  return providerDetailsHidden() ? omit(health, ["valueUsd"] as const) : health
}

export function healthMapAsServed(byId: Readonly<Record<string, HealthView>>) {
  if (!providerDetailsHidden()) return byId
  return Object.fromEntries(Object.entries(byId).map(([id, health]) => [id, healthAsServed(health)]))
}

export function atRiskAsServed(page: AtRiskPage) {
  return providerDetailsHidden() ? { ...page, rows: page.rows.map(healthAsServed) } : page
}

/** Where an id is cut into its parts: "runway-kie" is "runway" and "kie". */
const ID_PARTS = /[-_:/.\s]+/

/** Whether `model` says who served the run: a lane, a provider's name, or an id with one as a part. */
function namesWhoServed(model: string): boolean {
  if ((LANES as readonly string[]).includes(model) || replaceProviderNames(model) !== model) return true
  const { words } = hiddenProviderNames()
  const hidden = new Set(words.map((word) => word.toLowerCase()))
  return model.toLowerCase().split(ID_PARTS).some((part) => hidden.has(part))
}

/**
 * A run's model, as served. A run that names no model is counted under who
 * served it (migration 870's analytics_run_model ends with the run's provider),
 * so a "model" that is a lane, or that names a provider, says where the run
 * ran: it reads as a model the app's lists do not have.
 */
export function modelAsServed(model: string): string {
  if (!providerDetailsHidden()) return model
  return namesWhoServed(model) ? OTHER_NAME : model
}

/** A person's export, as served: without the columns that name a provider or say what a run cost the platform, and no price id naming a lane. */
export function exportAsServed(result: PersonExport): PersonExport {
  if (!providerDetailsHidden()) return result
  return {
    ...result,
    tables: result.tables.map((table) => {
      const hidden = EXPORT_COLUMNS_HIDDEN[table.table]
      const priceIds = PRICE_ID_COLUMNS[table.table] ?? []
      if (!hidden && priceIds.length === 0) return table
      return {
        ...table,
        rows: table.rows.map((row) => withPriceIdsShown<Readonly<Record<string, unknown>>>(hidden ? omit(row, hidden) : row, priceIds)),
      }
    }),
  }
}

/**
 * The warehouse's tables that are not copied where details are hidden: the
 * providers' invoices, and the model days, whose rows are told apart by the
 * provider that served them (it is in their key), so they cannot go without it.
 */
export const WAREHOUSE_TABLES_HIDDEN: readonly string[] = Object.freeze(["model_days", "provider_invoices"])

/**
 * The warehouse's tables, as copied: without the tables above, and without the
 * columns a person's export leaves out. A copy never drops a table or a column
 * the warehouse already has (warehouse/bigquery.ts), and writes only the
 * columns it copies: what was copied before is kept as it was until somebody
 * drops it, and a row copied since holds nothing in those columns.
 */
export function warehouseTablesAsCopied(tables: readonly WarehouseTable[]): readonly WarehouseTable[] {
  if (!providerDetailsHidden()) return tables
  return tables
    .filter((table) => !WAREHOUSE_TABLES_HIDDEN.includes(table.name))
    .map((table) => {
      const hidden = EXPORT_COLUMNS_HIDDEN[table.name]
      return hidden ? { ...table, fields: table.fields.filter((f) => !hidden.includes(f.name)) } : table
    })
}

/** The warehouse table of the checks, and its column that names the check. */
const CHECKS_TABLE = "checks"
const CHECK_COLUMN = "check_id"

/**
 * A table's rows, as copied: the checks without those of what runs cost, and
 * no price id naming the lane that served a run (`PRICE_ID_COLUMNS`). The
 * checks are made the same as their source every night, so the ones copied
 * before go too; a price id is rewritten on every row a night reads again (a
 * history's last days), and one copied before that is kept as it was, as the
 * columns left out are.
 */
export function warehouseRowsAsCopied(table: string, rows: readonly Row[]): readonly Row[] {
  if (!providerDetailsHidden()) return rows
  if (table === CHECKS_TABLE) {
    return rows.filter((row) => {
      const check = row[CHECK_COLUMN]
      return !(typeof check === "string" && isCostCheck(check as CheckName))
    })
  }
  const priceIds = PRICE_ID_COLUMNS[table]
  return priceIds ? rows.map((row) => withPriceIdsShown(row, priceIds)) : rows
}
