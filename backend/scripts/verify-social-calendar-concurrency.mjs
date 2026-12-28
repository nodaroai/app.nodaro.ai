// Two runs, and two attempts of one job, at the same moment: no post twice and
// no hour given twice (social_calendar_place, migration 999018). Run against
// the migrated disposable database, never the shared cloud project.
import pg from "pg"

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error("DATABASE_URL is required")
const { hostname } = new URL(connectionString)
if (!["localhost", "127.0.0.1", "postgres"].includes(hostname)) throw new Error("refusing to run against anything but a local database")

const id = (n) => `00000000-0000-4000-8000-0000999006${String(n).padStart(2, "0")}`
const USER = id(1), ACCOUNT = id(2), WORKFLOW = id(3)
const SLOTS = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2099, 0, i + 1, 18)).toISOString())
const POSTS = JSON.stringify([{ connection_id: ACCOUNT, action: "post-tweet", payload: {}, media: [], status: "queued", slots: SLOTS }])

const pool = new pg.Pool({ connectionString, max: 20 })
const place = (job, run, at) => pool.query("SELECT social_calendar_place($1,$2,$3,'step',$4,$5,$6::jsonb) AS placed", [USER, job, WORKFLOW, run, at, POSTS])
const rows = async () => (await pool.query("SELECT group_id, scheduled_at FROM scheduled_posts WHERE user_id = $1", [USER])).rows
const check = (label, ok) => {
  if (!ok) throw new Error(`FAILED: ${label}`)
  console.log(`ok  ${label}`)
}

async function clean() {
  await pool.query("DELETE FROM scheduled_posts WHERE user_id = $1", [USER])
  await pool.query("DELETE FROM jobs WHERE user_id = $1", [USER])
  await pool.query("DELETE FROM auth.users WHERE id = $1", [USER])
}

try {
  await clean()
  await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, 'calendar-race@test.invalid')", [USER])
  await pool.query("INSERT INTO social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES ($1, $2, 'x', 'race', 't')", [ACCOUNT, USER])
  const jobs = Array.from({ length: 20 }, (_, i) => id(10 + i))
  await Promise.all(jobs.map((job) => pool.query("INSERT INTO jobs (id, user_id, status) VALUES ($1, $2, 'processing')", [job, USER])))

  await Promise.all(jobs.map((job) => place(job, id(50), "2098-01-01")))
  const items = await rows()
  check("20 items of one run: 20 posts, 20 different hours", items.length === 20 && new Set(items.map((r) => +r.scheduled_at)).size === 20)

  await pool.query("DELETE FROM scheduled_posts WHERE user_id = $1", [USER])
  await Promise.all(Array.from({ length: 10 }, () => place(jobs[0], id(50), "2098-01-01")))
  check("10 attempts of one job: one post", (await rows()).length === 1)

  await pool.query("DELETE FROM scheduled_posts WHERE user_id = $1", [USER])
  await Promise.all(jobs.map((job, i) => place(job, id(60 + i), new Date(Date.UTC(2098, 0, i + 1)))))
  const left = await rows()
  check("20 runs at once: only the newest run's post is left", left.length === 1 && left[0].group_id === jobs.at(-1))
} finally {
  await clean()
  await pool.end()
}
