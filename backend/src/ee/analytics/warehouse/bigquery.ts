import { randomUUID } from "node:crypto"
import { GoogleApiError, googleErrorMessage, googleErrorReason, type FetchLike } from "../../lib/site-analytics/google-api.js"
import { LOAD_BATCH, mergeSql, parseRows, queryBody, tableResource, type ApiField, type QueryAnswer, type QueryParams } from "./bigquery-sql.js"
import { BigQueryJobError, notNowReason, whenThereIsRoom } from "./not-now.js"
import type { Row } from "./types.js"
import type { BqType } from "./types.js"

export { LOAD_BATCH } from "./bigquery-sql.js"

/**
 * The warehouse's BigQuery client: one dataset, its tables, and the one way
 * rows arrive. `merge` loads them into a staging table that expires by itself
 * and applies it in one statement, so a reader never sees half a night's copy
 * and a failure changes nothing. Every table and column carries its
 * description, so a person or an assistant reading the dataset knows what is
 * there and why.
 */

/** Read and write in BigQuery; nothing else in the project. */
export const BIGQUERY_SCOPE = "https://www.googleapis.com/auth/bigquery"

const API = "https://bigquery.googleapis.com/bigquery/v2"
const UPLOAD = "https://bigquery.googleapis.com/upload/bigquery/v2"
const REQUEST_TIMEOUT_MS = 60_000
const UPLOAD_TIMEOUT_MS = 300_000
const POLL_MS = 1_000
const POLL_LIMIT = 600
/** Google's own "try again" answers; each is asked again twice. */
const RETRY_STATUS: ReadonlySet<number> = new Set([429, 500, 502, 503, 504])
const RETRY_DELAYS_MS: readonly number[] = [1_000, 5_000]
/** BigQuery takes five changes of one table in ten seconds, and each part that is loaded is one. */
const LOAD_EVERY_MS = 2_500
/** A staging table left behind by a process that died goes by itself. */
const STAGING_LIFETIME_MS = 6 * 3_600_000
/** Deleted rows can be read back for this long (BigQuery's shortest), so a deletion is real within days. */
const TIME_TRAVEL_HOURS = 48
/** A mirror that would lose more than half its rows is a read that went wrong, not a change. */
const MIRROR_FLOOR_ROWS = 20
const MIRROR_FLOOR_SHARE = 0.5

const IDENTIFIER = /^[a-z][a-z0-9_]{0,120}$/

export interface ColumnSpec {
  readonly name: string
  readonly type: BqType
  readonly description: string
}

export interface TableSpec {
  readonly name: string
  readonly description: string
  readonly columns: readonly ColumnSpec[]
  /** A TIMESTAMP column days are partitioned by, for a table that keeps history. */
  readonly partitionBy?: string
  /** How long a day's rows are kept, for a table that keeps history. */
  readonly keepDays?: number
}

/** `history` adds and updates; `mirror` also removes the rows the source no longer has. */
export type MergeMode = "history" | "mirror"

export interface MergeResult {
  /** Rows read from the source. */
  readonly read: number
  /** Rows the warehouse table changed by. */
  readonly changed: number
}

/** A mirror's source suddenly held far fewer rows than the warehouse: nothing was changed. */
export class MirrorShrankError extends Error {
  constructor(readonly table: string, readonly had: number, readonly read: number) {
    super(`[warehouse] ${table} has ${had} rows and the source gave ${read}; nothing was removed`)
    this.name = "MirrorShrankError"
  }
}

export interface BigQueryDeps {
  readonly projectId: string
  readonly datasetId: string
  /** Where the data lives; a dataset's location cannot be changed later. */
  readonly location: string
  readonly getToken: () => Promise<string>
  readonly fetch?: FetchLike
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

interface ApiTable {
  description?: string
  numRows?: string
  schema?: { fields?: ApiField[] }
}

interface JobStatus {
  status?: { state?: string; errorResult?: { reason?: string; message?: string } }
  statistics?: { load?: { outputRows?: string }; query?: { numDmlAffectedRows?: string } }
}

export function assertIdentifier(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`[warehouse] "${name}" is not a table or column name`)
  return name
}

export class BigQueryStore {
  private readonly fetch: FetchLike
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number

  constructor(private readonly deps: BigQueryDeps) {
    this.fetch = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = deps.now ?? Date.now
    assertIdentifier(deps.datasetId)
  }

  /** Where it is: another project, dataset or location is another warehouse. */
  place(): string {
    return `${this.deps.projectId}.${this.deps.datasetId}@${this.deps.location}`
  }

  /** Creates the dataset if it is not there. Looked for first: making one is a right of the project, which the key need not keep. */
  async ensureDataset(description: string): Promise<void> {
    const { projectId, datasetId, location } = this.deps
    try {
      await this.json("GET", `${API}/projects/${projectId}/datasets/${datasetId}`)
      return
    } catch (err) {
      if (!(err instanceof GoogleApiError) || err.status !== 404) throw err
    }
    try {
      await this.json("POST", `${API}/projects/${projectId}/datasets`, {
        datasetReference: { projectId, datasetId }, location, description, maxTimeTravelHours: String(TIME_TRAVEL_HOURS),
      })
    } catch (err) {
      if (!(err instanceof GoogleApiError) || err.status !== 409) throw err
    }
  }

  /** Whether a table is there. */
  async exists(table: string): Promise<boolean> {
    return (await this.tableOrNull(assertIdentifier(table))) !== null
  }

  /**
   * Creates the table, or adds the columns it is missing; whether it holds
   * nothing: it was not there, or the whole copy that was to fill it failed. A
   * column that changed type is an error, never rewritten.
   */
  async ensureTable(spec: TableSpec): Promise<boolean> {
    const resource = tableResource(spec, this.ref(assertIdentifier(spec.name)))
    const fields = resource.schema.fields
    const existing = await this.tableOrNull(spec.name)
    if (!existing) {
      await this.json("POST", this.tablesUrl(), resource)
      return true
    }
    const have = new Map((existing.schema?.fields ?? []).map((f) => [f.name, f]))
    for (const wanted of fields) {
      const current = have.get(wanted.name)
      if (current && current.type !== wanted.type) {
        throw new Error(`[warehouse] ${spec.name}.${wanted.name} is ${current.type} in BigQuery and ${wanted.type} in the map; a column never changes type`)
      }
    }
    const described = new Map(fields.map((f) => [f.name, f.description]))
    const kept = [...have.values()].map((f) => ({ ...f, description: described.get(f.name) ?? f.description }))
    const missing = fields.filter((f) => !have.has(f.name))
    const same = missing.length === 0 && existing.description === spec.description && kept.every((f) => f.description === have.get(f.name)?.description)
    if (!same) await this.json("PATCH", this.tableUrl(spec.name), { description: spec.description, schema: { fields: [...kept, ...missing] } })
    return Number(existing.numRows ?? 0) === 0
  }

  /**
   * Applies the rows to the table in one statement. `history` keeps what the
   * source no longer has; `mirror` removes it, unless far too much would go
   * (a read that went wrong), which changes nothing and is an error. `isReal`
   * says of so many rows that they are all there are.
   */
  async merge(spec: TableSpec, keys: readonly string[], batches: AsyncIterable<readonly Row[]>, mode: MergeMode, isReal: (read: number) => Promise<boolean> = async () => false): Promise<MergeResult> {
    const staging = `${assertIdentifier(spec.name)}__staging_${randomUUID().replace(/-/g, "").slice(0, 12)}`
    try {
      await this.json("POST", this.tablesUrl(), {
        ...tableResource({ ...spec, description: `Staging for ${spec.name}`, partitionBy: undefined }, this.ref(staging)),
        expirationTime: String(this.now() + STAGING_LIFETIME_MS),
      })
      const read = await this.loadAll(spec, staging, batches)
      if (mode === "mirror") await this.assertNotShrunk(spec.name, read, isReal)
      if (mode === "history" && read === 0) return { read, changed: 0 }
      const { affected } = await this.run(mergeSql({
        target: this.qualified(spec.name),
        staging: this.qualified(staging),
        columns: spec.columns.map((c) => assertIdentifier(c.name)),
        keys: keys.map(assertIdentifier),
        mode,
      }))
      return { read, changed: affected }
    } finally {
      await this.dropTable(staging)
    }
  }

  /** Runs a statement and waits for it. */
  run(sql: string, params: QueryParams = {}): Promise<{ affected: number }> {
    return whenThereIsRoom(() => this.runOnce(sql, params), this.sleep)
  }

  /** The rows a query answers with. */
  rows(sql: string, params: QueryParams = {}): Promise<Row[]> {
    return whenThereIsRoom(() => this.rowsOnce(sql, params), this.sleep)
  }

  /** A table of the dataset, quoted for a statement. */
  qualified(table: string): string {
    return `\`${this.deps.projectId}.${this.deps.datasetId}.${assertIdentifier(table)}\``
  }

  // --- internals ---

  private async runOnce(sql: string, params: QueryParams): Promise<{ affected: number }> {
    const started = await this.startQuery(sql, params)
    if (started.jobComplete) return { affected: Number(started.numDmlAffectedRows ?? 0) }
    const done = await this.waitForJob(this.jobIdOf(started), started.jobReference?.location ?? this.deps.location)
    return { affected: Number(done.statistics?.query?.numDmlAffectedRows ?? 0) }
  }

  private async rowsOnce(sql: string, params: QueryParams): Promise<Row[]> {
    const first = await this.startQuery(sql, params)
    const jobId = this.jobIdOf(first)
    const location = first.jobReference?.location ?? this.deps.location
    if (!first.jobComplete) await this.waitForJob(jobId, location)
    let page: QueryAnswer = first.jobComplete ? first : await this.resultPage(jobId, location, undefined)
    const schema = page.schema
    let out = parseRows(schema, page.rows)
    while (page.pageToken) {
      page = await this.resultPage(jobId, location, page.pageToken)
      out = [...out, ...parseRows(schema ?? page.schema, page.rows)]
    }
    return out
  }

  private ref(table: string) {
    return { projectId: this.deps.projectId, datasetId: this.deps.datasetId, tableId: table }
  }

  private tablesUrl(): string {
    return `${API}/projects/${this.deps.projectId}/datasets/${this.deps.datasetId}/tables`
  }

  private tableUrl(table: string): string {
    return `${this.tablesUrl()}/${assertIdentifier(table)}`
  }

  private async assertNotShrunk(table: string, read: number, isReal: (read: number) => Promise<boolean>): Promise<void> {
    const had = Number((await this.tableOrNull(table))?.numRows ?? 0)
    if (had >= MIRROR_FLOOR_ROWS && read < had * MIRROR_FLOOR_SHARE && !(await isReal(read))) throw new MirrorShrankError(table, had, read)
  }

  /** Loads every batch into the staging table, in requests of at most LOAD_BATCH rows, no faster than BigQuery takes them. */
  private async loadAll(spec: TableSpec, staging: string, batches: AsyncIterable<readonly Row[]>): Promise<number> {
    let read = 0
    let waiting: readonly Row[] = []
    let last: number | null = null
    const loadNext = async (part: readonly Row[]): Promise<void> => {
      const early = last === null ? 0 : last + LOAD_EVERY_MS - this.now()
      if (early > 0) await this.sleep(early)
      last = this.now()
      await whenThereIsRoom(() => this.loadOnce(spec, staging, part), this.sleep)
    }
    for await (const batch of batches) {
      read += batch.length
      waiting = [...waiting, ...batch]
      while (waiting.length >= LOAD_BATCH) {
        await loadNext(waiting.slice(0, LOAD_BATCH))
        waiting = waiting.slice(LOAD_BATCH)
      }
    }
    if (waiting.length > 0) await loadNext(waiting)
    return read
  }

  private async loadOnce(spec: TableSpec, table: string, rows: readonly Row[]): Promise<void> {
    const jobId = `nodaro_${randomUUID()}`
    const boundary = `nodaro-${randomUUID()}`
    const meta = JSON.stringify({
      jobReference: { projectId: this.deps.projectId, jobId, location: this.deps.location },
      configuration: {
        load: {
          destinationTable: this.ref(table),
          schema: tableResource(spec, this.ref(table)).schema,
          sourceFormat: "NEWLINE_DELIMITED_JSON",
          createDisposition: "CREATE_NEVER",
          writeDisposition: "WRITE_APPEND",
        },
      },
    })
    const payload = [
      `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", meta,
      `--${boundary}`, "Content-Type: application/octet-stream", "", rows.map((r) => JSON.stringify(r)).join("\n"),
      `--${boundary}--`, "",
    ].join("\r\n")
    try {
      await this.request(`${UPLOAD}/projects/${this.deps.projectId}/jobs?uploadType=multipart`, {
        method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body: payload,
      }, UPLOAD_TIMEOUT_MS)
    } catch (err) {
      // A retried upload whose first try did start: the job id is ours, so it is the same job.
      if (!(err instanceof GoogleApiError) || err.status !== 409) throw err
    }
    await this.waitForJob(jobId, this.deps.location)
  }

  private startQuery(sql: string, params: QueryParams): Promise<QueryAnswer> {
    return this.json<QueryAnswer>("POST", `${API}/projects/${this.deps.projectId}/queries`, queryBody(sql, params, this.deps.location, randomUUID()))
  }

  private jobIdOf(answer: QueryAnswer): string {
    const jobId = answer.jobReference?.jobId
    if (!jobId) throw new Error("[warehouse] BigQuery started no job for the statement")
    return jobId
  }

  private resultPage(jobId: string, location: string, pageToken: string | undefined): Promise<QueryAnswer> {
    const query = new URLSearchParams({ location, "formatOptions.useInt64Timestamp": "true", ...(pageToken ? { pageToken } : {}) })
    return this.json<QueryAnswer>("GET", `${API}/projects/${this.deps.projectId}/queries/${encodeURIComponent(jobId)}?${query}`)
  }

  private async waitForJob(jobId: string, location: string): Promise<JobStatus> {
    for (let i = 0; i < POLL_LIMIT; i++) {
      const job = await this.json<JobStatus>("GET", `${API}/projects/${this.deps.projectId}/jobs/${encodeURIComponent(jobId)}?location=${encodeURIComponent(location)}`)
      if (job.status?.state === "DONE") {
        const failure = job.status.errorResult
        if (failure) throw new BigQueryJobError(failure.reason ?? "error", failure.message ?? "")
        return job
      }
      await this.sleep(POLL_MS)
    }
    throw new Error("[warehouse] BigQuery did not finish the job in time")
  }

  private async dropTable(table: string): Promise<void> {
    try {
      await this.json("DELETE", this.tableUrl(table))
    } catch (err) {
      // It expires by itself: a staging table that could not be dropped is not worth a failed copy.
      if (!(err instanceof GoogleApiError)) throw err
    }
  }

  private async tableOrNull(table: string): Promise<ApiTable | null> {
    try {
      return await this.json<ApiTable>("GET", this.tableUrl(table))
    } catch (err) {
      if (err instanceof GoogleApiError && err.status === 404) return null
      throw err
    }
  }

  private async json<T = unknown>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<T> {
    const text = await this.request(url, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }, REQUEST_TIMEOUT_MS)
    return (text ? JSON.parse(text) : {}) as T
  }

  private async request(url: string, init: { method: string; headers?: Record<string, string>; body?: string }, timeoutMs: number): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${await this.deps.getToken()}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
      const text = await res.text()
      if (res.ok) return text
      const delay = RETRY_STATUS.has(res.status) ? RETRY_DELAYS_MS[attempt] : undefined
      if (delay === undefined) {
        const parsed = parseJson(text)
        throw new GoogleApiError(res.status, googleErrorMessage(parsed, res.status), notNowReason(parsed) ?? googleErrorReason(parsed))
      }
      await this.sleep(delay)
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
