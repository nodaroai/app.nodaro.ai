import { config } from "../../../lib/config.js"
import { createTokenSource } from "../../lib/site-analytics/google-token.js"
import { keyFileText, parseServiceAccount, type ServiceAccount } from "../../lib/site-analytics/setup.js"
import { BIGQUERY_SCOPE, BigQueryStore } from "./bigquery.js"

/**
 * What the warehouse needs to be written: a Google service account's key, the
 * project and the dataset. Read on first use, never at import, so a value that
 * cannot be right shows as a problem on the admin page instead of stopping the
 * server. Without a key there is no warehouse and nothing is copied; the
 * numbers do not need it.
 */

export const DATASET_DESCRIPTION =
  "A nightly copy of what the app's data map allows, and the numbers worked out from it. No names, emails, addresses, prompts or files: a person is an internal id."

export interface WarehouseEnv {
  readonly serviceAccountJson: string
  readonly projectId: string
  readonly dataset: string
  readonly location: string
}

export interface WarehouseSetup {
  /** A key was set at all: without one the warehouse is off, which is not a problem. */
  readonly wanted: boolean
  readonly account: ServiceAccount | null
  readonly projectId: string | null
  readonly dataset: string
  readonly location: string
  /** One sentence per variable that cannot be right, naming it. */
  readonly problems: readonly string[]
}

const KEY = "ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON"
/** Google's own rule for a project's id. */
const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const DATASET = /^[a-z][a-z0-9_]{0,120}$/
const LOCATION = /^([A-Z]{2}|[a-z]+-[a-z]+\d)$/

function projectOfKey(raw: string): string {
  try {
    const file = JSON.parse(keyFileText(raw.trim()) ?? "{}") as { project_id?: unknown }
    return typeof file.project_id === "string" ? file.project_id.trim() : ""
  } catch {
    return ""
  }
}

export function resolveWarehouse(env: WarehouseEnv): WarehouseSetup {
  const dataset = env.dataset.trim()
  const location = env.location.trim()
  if (!env.serviceAccountJson.trim()) return { wanted: false, account: null, projectId: null, dataset, location, problems: [] }
  const parsed = parseServiceAccount(env.serviceAccountJson, KEY)
  const project = env.projectId.trim() || projectOfKey(env.serviceAccountJson)
  const problems = [
    parsed.ok ? null : parsed.problem,
    PROJECT.test(project) ? null : "ANALYTICS_WAREHOUSE_PROJECT_ID must be the Google Cloud project's id (the key file names one too).",
    DATASET.test(dataset) ? null : "ANALYTICS_WAREHOUSE_DATASET must be lower case letters, digits and _, starting with a letter.",
    LOCATION.test(location) ? null : "ANALYTICS_WAREHOUSE_LOCATION must be a BigQuery location such as EU, US or europe-west1.",
  ].filter((p): p is string => p !== null)
  return {
    wanted: true,
    account: parsed.ok ? parsed.account : null,
    projectId: PROJECT.test(project) ? project : null,
    dataset,
    location,
    problems,
  }
}

export function warehouseSetup(): WarehouseSetup {
  return resolveWarehouse({
    serviceAccountJson: config.ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON,
    projectId: config.ANALYTICS_WAREHOUSE_PROJECT_ID,
    dataset: config.ANALYTICS_WAREHOUSE_DATASET,
    location: config.ANALYTICS_WAREHOUSE_LOCATION,
  })
}

let shared: { readonly of: string; readonly store: BigQueryStore } | null = null

/** The warehouse, or null when there is none (or its settings cannot be right). One client per process, so its token is reused. */
export function warehouseStore(setup: WarehouseSetup = warehouseSetup()): BigQueryStore | null {
  if (!setup.account || !setup.projectId || setup.problems.length > 0) return null
  const of = [setup.account.clientEmail, setup.projectId, setup.dataset, setup.location].join("|")
  if (shared?.of === of) return shared.store
  const store = new BigQueryStore({
    projectId: setup.projectId,
    datasetId: setup.dataset,
    location: setup.location,
    getToken: createTokenSource(setup.account, { scope: BIGQUERY_SCOPE }),
  })
  shared = { of, store }
  return store
}
