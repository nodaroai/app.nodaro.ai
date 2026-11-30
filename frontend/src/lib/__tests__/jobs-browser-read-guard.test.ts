// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

/**
 * The browser reads `jobs` in exactly one place, and it is the Realtime hook.
 *
 * Browser roles may read only a job's id, owner and status, and only their own
 * jobs (migration 867, narrowing 347): `authenticated` holds SELECT on
 * {id, user_id, status} and nothing else. A job's result comes through the API
 * (GET /v1/jobs, GET /v1/jobs/status). PostgREST does not degrade gracefully
 * when a select names a column the role cannot read -- it answers 42501 for the
 * WHOLE request, so a reintroduced `.from("jobs")` naming any other column does
 * not lose a field, it loses the page (that is precisely what the admin Jobs
 * table did before it moved to GET /v1/admin/jobs).
 *
 * The migration guards (supabase/tests/jobs-browser-read.behavior.sql and
 * jobs-cost-privacy.behavior.sql) prove the database side. This proves the
 * client side: the grant is a MINIMUM, so any new browser read of jobs is a
 * design decision that has to be made deliberately -- by adding a GRANT in a
 * migration and an entry here -- rather than by a copy-paste that fails in
 * production. And the one allowed reader takes nothing but a job's id and
 * status from its Realtime events: a finished job is read through the API.
 *
 * Both spellings are banned: PostgREST (`.from("jobs")`) and Realtime channel
 * config (`table: "jobs"`). The allowlisted hook uses the SECOND form, so a
 * `.from`-only rule would miss the one file that has to be exempt.
 */

const ROOT = join(__dirname, "..", "..")

/** The only browser surface allowed to touch `jobs`. It reads a job's id and
 *  status from the Realtime event (JobRealtimeEvent) and the job itself from
 *  the API (getJobStatusBatch) once it has finished. */
const ALLOWLIST = new Set([
  "components/editor/location-studio/use-jobs-realtime-sync.ts",
])

const PATTERNS = [
  /\.from\(\s*["'`]jobs["'`]\s*\)/,
  /\btable:\s*["'`]jobs["'`]/,
]

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "node_modules") continue
    const full = join(dir, e.name)
    if (e.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(full)
  }
  return out
}

describe("the browser does not read the jobs table directly", () => {
  const files = sourceFiles(ROOT)

  it("finds source files to check (the guard is wired to something)", () => {
    expect(files.length).toBeGreaterThan(500)
  })

  it("only the Realtime job-sync hook touches `jobs`", () => {
    const offenders = files
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .filter((rel) => !ALLOWLIST.has(rel))
      .filter((rel) => {
        const src = readFileSync(join(ROOT, rel), "utf8")
        return PATTERNS.some((p) => p.test(src))
      })

    expect(
      offenders,
      offenders.length === 0
        ? ""
        : `These files read "jobs" with the browser Supabase client. Migration 867 ` +
          `grants \`authenticated\` SELECT on only (id, user_id, status), of its own ` +
          `jobs; PostgREST answers 42501 for a select naming anything else, so this ` +
          `fails in production, not in review:\n` +
          offenders.map((o) => `  - frontend/src/${o}`).join("\n") +
          `\n\nRead jobs through a backend route instead (admin listings: ` +
          `GET /v1/admin/jobs; user-facing: GET /v1/jobs, which redacts cost via ` +
          `sanitizeJobForPublic; a batch of job statuses: GET /v1/jobs/status). ` +
          `If a new Realtime column is genuinely needed, ` +
          `add an explicit GRANT in a migration, extend the behavior proof's ` +
          `expected column set, and allowlist the file here.`,
    ).toEqual([])
  })

  it("the allowlisted hook still exists (the exemption isn't stale)", () => {
    for (const rel of ALLOWLIST) {
      expect(statSync(join(ROOT, rel)).isFile()).toBe(true)
    }
  })

  it("the allowlisted hook never reads a job's output itself (it comes from the API)", () => {
    for (const rel of ALLOWLIST) {
      const src = readFileSync(join(ROOT, rel), "utf8")
      expect(src, rel).not.toMatch(/\.output_data\b|\[\s*["'`]output_data["'`]\s*\]/)
      expect(src, rel).toMatch(/getJobStatusBatch\(/)
    }
  })
})
