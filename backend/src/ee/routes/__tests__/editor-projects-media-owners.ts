/**
 * Who made the media files the editor-project tests name: the rows of `jobs` and `assets` the platform's owner
 * judgment reads (lib/key-ownership.ts `judgeKeys`, asked by ee/lib/editor-projects/own-media.ts for what a connected
 * app's save adds). `supabaseWithMediaOwners(client)` answers those two tables from `mediaOwners` and hands every other
 * table to `client` (the editor-project fakes), so a test states who made each file it names.
 */
type Row = Record<string, unknown>

/** The harness's signed-in person and another account (`editor-projects-harness.ts` `ME` / `OTHER`). */
export const OWNER = "00000000-0000-4000-8000-000000000001"
export const STRANGER = "00000000-0000-4000-8000-000000000002"

export const mediaOwners = {
  jobs: [] as Row[],
  assets: [] as Row[],
  /** When set, every read of the two tables answers this error. */
  failure: null as { message: string } | null,
  /** The reads of the two tables, by table. */
  reads: [] as string[],
  /** Every value those reads asked for (`in` lists). */
  asked: [] as string[],
}

export function resetMediaOwners(): void {
  mediaOwners.jobs.length = 0
  mediaOwners.assets.length = 0
  mediaOwners.failure = null
  mediaOwners.reads.length = 0
  mediaOwners.asked.length = 0
}

/** The storing row an upload to `user`'s Media writes for `key` (`POST /v1/upload`'s shape). */
export function uploadedBy(user: string, key: string): void {
  mediaOwners.assets.push({
    id: `a-${mediaOwners.assets.length + 1}`,
    r2_key: key,
    user_id: user,
    upload_source: "manual_upload",
    size_bytes: 1000,
    job_id: null,
    pipeline_id: null,
    pipeline_entity_id: null,
    relay_job_id: null,
    recorded_reference: false,
  })
}

/** A row that only RECORDS a url `user` named (a library save): proof of nothing. */
export function recordedBy(user: string, key: string): void {
  mediaOwners.assets.push({ id: `a-${mediaOwners.assets.length + 1}`, r2_key: key, user_id: user, upload_source: "library", size_bytes: null, job_id: null, recorded_reference: true })
}

/** A job of `user`'s (its outputs are `<folder>/<jobId>[-<suffix>].<ext>`). */
export function jobOf(user: string, id: string): void {
  mediaOwners.jobs.push({ id, user_id: user })
}

function table(name: "jobs" | "assets") {
  const filters: Array<(row: Row) => boolean> = []
  const chain = {
    select: () => chain,
    eq: (col: string, val: unknown) => {
      filters.push((row) => row[col] === val)
      return chain
    },
    in: (col: string, vals: unknown[]) => {
      mediaOwners.asked.push(...vals.map(String))
      filters.push((row) => vals.includes(row[col]))
      return chain
    },
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
      mediaOwners.reads.push(name)
      const answer = mediaOwners.failure
        ? { data: null, error: mediaOwners.failure }
        : { data: mediaOwners[name].filter((row) => filters.every((f) => f(row))), error: null }
      return Promise.resolve(answer).then(resolve, reject)
    },
  }
  return chain
}

/** `client` with `jobs` and `assets` answered from `mediaOwners`; every other table, and `rpc`, the client's own. */
export function supabaseWithMediaOwners<T extends { from: (table: string) => unknown }>(client: T): T {
  return { ...client, from: (name: string) => (name === "jobs" || name === "assets" ? table(name) : client.from(name)) }
}
