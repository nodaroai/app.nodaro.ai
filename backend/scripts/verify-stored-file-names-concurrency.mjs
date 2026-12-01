// @reads supabase/migrations/**
// Disposable migration-test databases only; no remote or cloud URL is allowed.
//
// Stored file names (migrations 884, 890 and 893): what the backend filler's functions do
// when several sessions call them at once, which one psql session cannot show.
// So this proof opens three connections:
//   1. `file_names_record` never waits on a writer: while another session
//      holds a job's row in an open transaction (a write of a column the
//      trigger does not watch, then one it does, whose trigger also holds the
//      row's queue entry), recording that row answers `stale` at once, under a
//      short statement_timeout, and records nothing;
//   2. at most one large row is claimed at a time, across sessions and places:
//      while one session's page holds a large claim (its transaction open,
//      then committed), another session's pages, of any place, hand out no
//      large row and never wait; once the claim is recorded, the next page
//      hands out another; and many pages racing at once claim one in all;
//   3. two pagers never get the same row: two sessions paging at once (each
//      in an open transaction, then racing freely) get disjoint rows, every
//      queued row exactly once;
//   4. a claim's renewal and its back-off never wait on a writer either: while
//      another session holds the row's queue entry in an open transaction (a
//      write of a watched column, which queues the row again), the renewal
//      answers false at once and the back-off changes nothing; and once that
//      write is committed the old claim renews nothing, while one the writer
//      rolled back is renewed again;
//   5. a claim whose lease has run out is not renewed: once it has, another
//      session is handed a large row elsewhere, and the first session's late
//      renewal answers false, so one large claim is live, never two; and a
//      back-off acts on its caller's own claim only: after a write queued the
//      row again and another session claimed it (its first attempt again,
//      under a new queue time), the first session's late back-off changes
//      nothing of that claim;
//   6. a row a whole read did not read takes that one large slot before it
//      is read in slices (`file_names_claim_large`), and never beside another
//      large claim: while another session's page is claiming a large row (its
//      transaction open) an upgrade is refused at once, without waiting, and
//      once that claim is committed it is refused still; while an upgrade
//      holds the slot, no page of any place hands out a large row, nor the
//      rows refused (let go, to be handed out only as large); one upgrade held
//      open refuses another at once; upgrades racing take the slot once in
//      all; and a record, a back-off and a lease running out each let it go;
//   7. a renewal or an upgrade made late in a transaction that began before
//      its lease ran out answers false (the lease is judged by the clock), so
//      one large claim stays live, never two;
//   8. 886's drops of the three old file-name indexes (its own block, read off
//      the migration): with another session reading jobs all along, they try
//      again a few times, then drop the two they can lock, leave jobs' in
//      place with a notice, and the block ends without an error, in bounded
//      time; with nothing reading, the same block drops all three;
//   9. those drops caught in a deadlock: while a try holds app_runs and waits
//      for jobs, another session that already read jobs asks for app_runs. The
//      try is the one aborted (it waited first); the block catches it, lets go
//      of the try's locks (the other session goes on), tries again, drops all
//      three and commits;
//  10. a stopping process hands its claims back (890's `file_names_release`,
//      893's release-once): while a writer holds the entry, the release
//      answers at once and changes nothing; released, the large claim is
//      unclaimed with its attempts as they were, a second release of it, from
//      another session after the first committed, lets go of nothing, and
//      another session's page of another place takes a large row at once; a
//      late release, after another session has claimed the row again, changes
//      nothing; releases racing one claim let it go once, and one after the
//      other let it go once too.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import pg from "pg"

const url = new URL(process.env.DATABASE_URL ?? "")
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("This proof requires a disposable local database")
const admin = new pg.Client({ connectionString: url.href })
const clients = [0, 1, 2].map(() => new pg.Client({ connectionString: url.href }))
await admin.connect()
await Promise.all(clients.map((client) => client.connect()))

const user = randomUUID()
// queued_at goes back to the record exactly as the page gave it (text: a JS
// Date would drop its microseconds, and every record would answer stale).
const PAGE = "SELECT row_id, stored_bytes, version, queued_at::text AS queued_at FROM public.file_names_unread_page($1, $2, 600)"
// Content no compression shrinks much: about 128 KB, a large row.
const LARGE = "jsonb_build_object('blob', (SELECT string_agg(md5($2 || g::text), '') FROM generate_series(1, 4000) AS g))"

async function job(metadata) {
  const id = randomUUID()
  if (metadata) await admin.query(`INSERT INTO public.jobs (id, user_id, status, metadata) VALUES ($1, '${user}', 'completed', ${LARGE})`, [id, id])
  else await admin.query("INSERT INTO public.jobs (id, user_id, status, output_data) VALUES ($1, $2, 'completed', '{\"a\": 1}')", [id, user])
  return id
}

async function largeRun() {
  const id = randomUUID()
  await admin.query(`INSERT INTO public.workflow_executions (id, user_id, status, inline_graph, node_states) VALUES ($1, '${user}', 'completed', '{}', ${LARGE})`, [id, id])
  return id
}

const liveLargeClaims = async () =>
  Number((await admin.query("SELECT count(*) AS n FROM public.file_names_unread WHERE claimed_large AND claimed_until > now()")).rows[0].n)

async function timed(promise) {
  const t0 = Date.now()
  const value = await promise
  return { value, ms: Date.now() - t0 }
}

try {
  await admin.query("INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES ($1, $2, '{}', 'authenticated', 'authenticated')", [user, `${user}@test.invalid`])
  // Only this proof's rows in the queue.
  await admin.query("DELETE FROM public.file_names_unread")
  // No step may wait long: a wait that should not happen fails here instead of hanging.
  for (const client of clients) await client.query("SET ROLE service_role; SET statement_timeout = '10s'")
  const [a, b, c] = clients

  // 1. The record never waits on a writer.
  {
    const x = await job(false)
    const { rows: [entry] } = await admin.query(
      "SELECT j.xmin::text AS version, u.queued_at::text AS queued_at FROM public.jobs AS j JOIN public.file_names_unread AS u ON u.place = 'jobs' AND u.row_id = j.id WHERE j.id = $1", [x])
    const record = () => c.query("SELECT row_id, outcome FROM public.file_names_record('jobs', $1)", [JSON.stringify([{ row_id: x, version: entry.version, queued_at: entry.queued_at, names: [], too_large: false }])])
    await c.query("SET statement_timeout = '3s'")
    for (const write of ["UPDATE public.jobs SET progress = 1 WHERE id = $1", "UPDATE public.jobs SET output_data = '{\"a\": 2}' WHERE id = $1"]) {
      await a.query("BEGIN")
      await a.query(write, [x])
      const { value: { rows }, ms } = await timed(record())
      assert.deepEqual(rows.map((r) => r.outcome), ["stale"], `a row a writer holds is stale (${write})`)
      assert.ok(ms < 2000, `the record did not wait on the writer (${ms} ms)`)
      await a.query("ROLLBACK")
    }
    await c.query("SET statement_timeout = '10s'")
    const { rows: [stored] } = await admin.query("SELECT count(*) AS n FROM public.stored_file_names WHERE place = 'jobs' AND row_id = $1", [x])
    assert.equal(Number(stored.n), 0, "nothing was recorded")
    // Control: with the writers gone (both rolled back), the same record stores.
    assert.deepEqual((await record()).rows.map((r) => r.outcome), ["stored"], "the same entry, no writer: stored")
    await admin.query("DELETE FROM public.jobs WHERE id = $1", [x])
  }

  // 2. One large row at a time, across sessions and places.
  {
    const [l1, l2, r1] = [await job(true), await job(true), await largeRun()]
    const small = await job(false)
    await a.query("BEGIN")
    const first = (await a.query(PAGE, ["jobs", 10])).rows
    const firstLarge = first.filter((r) => Number(r.stored_bytes) >= 65536)
    assert.equal(firstLarge.length, 1, "the first page hands out one large row")
    // While it is claimed (its transaction still open), another session's
    // pages hand out no large row, in either place, without waiting.
    await b.query("SET statement_timeout = '3s'")
    const { value: runs, ms } = await timed(b.query(PAGE, ["workflow_executions", 10]))
    assert.deepEqual(runs.rows, [], "no large run is handed out beside it")
    assert.ok(ms < 2000, `the page did not wait (${ms} ms)`)
    const others = (await b.query(PAGE, ["jobs", 10])).rows
    assert.deepEqual(others.filter((r) => Number(r.stored_bytes) >= 65536), [], "no other large job either")
    await b.query("SET statement_timeout = '10s'")
    await a.query("COMMIT")
    assert.equal(await liveLargeClaims(), 1, "one large claim, committed")
    assert.deepEqual((await b.query(PAGE, ["workflow_executions", 10])).rows, [], "after the commit, still none beside it")
    // Recorded, the next page hands out another.
    const held = firstLarge[0]
    const { rows: [rec] } = await a.query("SELECT outcome FROM public.file_names_record('jobs', $1)", [JSON.stringify([{ row_id: held.row_id, version: held.version, queued_at: held.queued_at, too_large: true }])])
    assert.equal(rec.outcome, "too_large")
    const next = (await b.query(PAGE, ["workflow_executions", 10])).rows
    assert.deepEqual(next.map((r) => r.row_id), [r1], "after the record, the next page hands out another")
    // Many pages racing at once claim one large row in all.
    await admin.query("UPDATE public.file_names_unread SET claimed_until = NULL, claimed_large = false, too_large = false, attempts = 0")
    const raced = (await Promise.all(clients.flatMap((client, i) => [client.query(PAGE, [i % 2 ? "jobs" : "workflow_executions", 10])]))).flatMap((r) => r.rows)
    assert.equal(raced.filter((r) => Number(r.stored_bytes) >= 65536).length, 1, "racing pages hand out one large row in all")
    assert.equal(await liveLargeClaims(), 1)
    for (const id of [l1, l2, small]) await admin.query("DELETE FROM public.jobs WHERE id = $1", [id])
    await admin.query("DELETE FROM public.workflow_executions WHERE id = $1", [r1])
  }

  // 3. Two pagers never get the same row.
  {
    const ids = []
    for (let i = 0; i < 40; i += 1) ids.push(await job(false))
    await a.query("BEGIN")
    await b.query("BEGIN")
    const fromA = (await a.query(PAGE, ["jobs", 15])).rows.map((r) => r.row_id)
    const fromB = (await b.query(PAGE, ["jobs", 15])).rows.map((r) => r.row_id)
    assert.equal(fromA.length, 15)
    assert.equal(fromB.length, 15, "the second pager skips the rows the first holds, it does not wait for them")
    assert.equal(new Set([...fromA, ...fromB]).size, 30, "in open transactions, the two pages are disjoint")
    await a.query("COMMIT")
    await b.query("COMMIT")
    // The rest, racing freely: every row once.
    const raced = (await Promise.all([a, b, c].map((client) => client.query(PAGE, ["jobs", 8])))).flatMap((r) => r.rows.map((x) => x.row_id))
    const all = [...fromA, ...fromB, ...raced]
    assert.equal(new Set(all).size, all.length, "no row handed out twice")
    assert.deepEqual([...new Set(all)].sort(), [...ids].sort(), "every queued row handed out exactly once")
    for (const id of ids) await admin.query("DELETE FROM public.jobs WHERE id = $1", [id])
  }

  // 4. A renewal and a back-off never wait on a writer.
  {
    const x = await job(false)
    const CLAIM = "SELECT row_id, queued_at::text AS queued_at, attempts FROM public.file_names_unread_page('jobs', 10, 600)"
    const { rows: [claim] } = await a.query(CLAIM)
    assert.equal(claim.row_id, x)
    const renew = (lease) => c.query("SELECT public.file_names_renew_claim('jobs', $1, $2, $3, $4) AS renewed", [x, claim.queued_at, claim.attempts, lease])
    const entry = async () => (await admin.query(
      "SELECT round(extract(epoch FROM claimed_until - now())) AS lease, attempts, queued_at::text AS queued_at FROM public.file_names_unread WHERE place = 'jobs' AND row_id = $1", [x])).rows[0]
    assert.equal((await renew(900)).rows[0].renewed, true, "its own live claim is renewed")
    assert.ok(Math.abs(Number((await entry()).lease) - 900) <= 2, "the lease starts again")
    await c.query("SET statement_timeout = '3s'")
    // A writer queues the row again and holds its entry: neither waits, neither changes it.
    await b.query("BEGIN")
    await b.query("UPDATE public.jobs SET output_data = '{\"a\": 3}' WHERE id = $1", [x])
    const held = await timed(renew(1200))
    assert.equal(held.value.rows[0].renewed, false, "an entry a writer holds is not renewed")
    assert.ok(held.ms < 2000, `the renewal did not wait on the writer (${held.ms} ms)`)
    const deferred = await timed(c.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[x], [claim.queued_at], [claim.attempts]]))
    assert.ok(deferred.ms < 2000, `the back-off did not wait on the writer (${deferred.ms} ms)`)
    // The writer gives up: the claim still stands, as it was, and is renewed again.
    await b.query("ROLLBACK")
    assert.ok(Math.abs(Number((await entry()).lease) - 900) <= 5, "neither changed the entry the writer held")
    assert.equal((await renew(1200)).rows[0].renewed, true, "the writer gone, the claim is renewed again")
    // The writer commits: the row is queued again, and the old claim renews nothing.
    await b.query("UPDATE public.jobs SET output_data = '{\"a\": 4}' WHERE id = $1", [x])
    assert.equal((await renew(900)).rows[0].renewed, false, "a claim from before the row was queued again renews nothing")
    const after = await entry()
    assert.deepEqual([after.lease, after.attempts, after.queued_at !== claim.queued_at], [null, 0, true], "the entry is queued anew, unclaimed")
    // Two processes renewing one claim at once: neither waits. At least one
    // renews (the other, when it finds the entry locked, answers false at
    // once), and the entry has one lease.
    const { rows: [again] } = await a.query(CLAIM)
    const both = await Promise.all([a, b].map((client) =>
      client.query("SELECT public.file_names_renew_claim('jobs', $1, $2, $3, 900) AS renewed", [x, again.queued_at, again.attempts])))
    assert.ok(both.some((r) => r.rows[0].renewed), "racing renewals of one claim: at least one renews, none waits")
    assert.ok(Math.abs(Number((await entry()).lease) - 900) <= 2)
    await c.query("SET statement_timeout = '10s'")
    await admin.query("DELETE FROM public.jobs WHERE id = $1", [x])
  }

  // 5. A claim whose lease has run out is not renewed, and a back-off acts on
  //    the caller's own claim only.
  {
    const [l1, r1] = [await job(true), await largeRun()]
    const CLAIM = "SELECT row_id, queued_at::text AS queued_at, attempts FROM public.file_names_unread_page($1, 10, $2)"
    const large = async (id) => (await admin.query(
      "SELECT claimed_large, claimed_until > now() AS live, attempts FROM public.file_names_unread WHERE row_id = $1", [id])).rows[0]
    // Session a claims the large job on a lease of one second, and lets it run out.
    const { rows: [mine] } = await a.query(CLAIM, ["jobs", 1])
    assert.equal(mine.row_id, l1)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    // Session b is handed the large run: the one large slot is its own now.
    const { rows: theirs } = await b.query(CLAIM, ["workflow_executions", 600])
    assert.deepEqual(theirs.map((r) => r.row_id), [r1], "the lease over, another session is handed a large row")
    // Session a's renewal, late, must not bring its claim back beside it.
    const { rows: [late] } = await a.query("SELECT public.file_names_renew_claim('jobs', $1, $2, $3, 900) AS renewed", [l1, mine.queued_at, mine.attempts])
    assert.equal(late.renewed, false, "a claim whose lease has run out is not renewed")
    assert.equal(await liveLargeClaims(), 1, "one large claim is live: the other session's")
    // A write queues the job again (attempts from 0); session c claims it once
    // b's run is recorded: its first attempt again, under a new queue time.
    await admin.query("DELETE FROM public.file_names_unread WHERE row_id = $1", [r1])
    await admin.query("UPDATE public.jobs SET metadata = metadata WHERE id = $1", [l1])
    const { rows: [fresh] } = await c.query(CLAIM, ["jobs", 600])
    assert.deepEqual([fresh.row_id, fresh.attempts, fresh.queued_at !== mine.queued_at], [l1, mine.attempts, true], "claimed again at the same attempt, under another queue time")
    // Session a's back-off, late, changes nothing of that claim.
    await a.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[l1], [mine.queued_at], [mine.attempts]])
    assert.deepEqual(await large(l1), { claimed_large: true, live: true, attempts: fresh.attempts }, "a back-off from before the row was queued again leaves the new claim as it is")
    const leaseLeft = Number((await admin.query("SELECT round(extract(epoch FROM claimed_until - now())) AS s FROM public.file_names_unread WHERE row_id = $1", [l1])).rows[0].s)
    assert.ok(Math.abs(leaseLeft - 600) <= 5, "its lease too")
    // Session c's own back-off works.
    await c.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[l1], [fresh.queued_at], [fresh.attempts]])
    assert.equal((await large(l1)).claimed_large, false, "the claim's own back-off lets go of the large slot")
    await admin.query("DELETE FROM public.jobs WHERE id = $1", [l1])
    await admin.query("DELETE FROM public.workflow_executions WHERE id = $1", [r1])
  }

  // Sections 6 and 7 hand out claims by page, then upgrade them by the claim each page answered.
  const CLAIMED = "SELECT row_id, version, queued_at::text AS queued_at, attempts, large FROM public.file_names_unread_page($1, 10, $2)"
  const upgrade = async (client, claim, lease = 600) =>
    (await client.query("SELECT public.file_names_claim_large('jobs', $1, $2, $3, $4) AS won", [claim.row_id, claim.queued_at, claim.attempts, lease])).rows[0].won
  const entry = async (id) => (await admin.query(
    "SELECT claimed_large, large_text, claimed_until IS NULL AS unclaimed, attempts FROM public.file_names_unread WHERE row_id = $1", [id])).rows[0]
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const forget = (ids) => admin.query("DELETE FROM public.file_names_unread WHERE row_id = ANY ($1::uuid[])", [ids])

  // 6. A row a whole read did not read takes the one large slot first.
  {
    // Session c is handed six small rows (rows a whole read could leave unread).
    const smalls = []
    for (let i = 0; i < 6; i += 1) smalls.push(await job(false))
    const handed = (await c.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual(handed.map((r) => r.row_id).sort(), [...smalls].sort())
    assert.ok(handed.every((r) => r.large === false), "all handed out small")
    const [s1, s2, s3, s4, s5, s6] = smalls.map((id) => handed.find((r) => r.row_id === id))

    // Page, then upgrade: while session a's page claims a large job (its transaction open), b's upgrade is refused at once.
    const l1 = await job(true)
    await a.query("BEGIN")
    const page = (await a.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual(page.map((r) => [r.row_id, r.large]), [[l1, true]], "the page hands out the large job, as large")
    await b.query("SET statement_timeout = '3s'")
    const held = await timed(upgrade(b, s1))
    assert.equal(held.value, false, "while another session's page claims a large row, an upgrade is refused")
    assert.ok(held.ms < 2000, `the upgrade did not wait (${held.ms} ms)`)
    await a.query("COMMIT")
    assert.equal(await upgrade(b, s2), false, "that claim committed, an upgrade is refused still")
    assert.equal(await liveLargeClaims(), 1, "one large claim: the page's")
    assert.deepEqual(await entry(s1.row_id), { claimed_large: false, large_text: true, unclaimed: true, attempts: 1 },
      "a refused row is let go, marked to be read as large, its attempts as they were")
    // Its record lets the slot go.
    await a.query("SELECT public.file_names_record('jobs', $1)", [JSON.stringify([{ row_id: l1, version: page[0].version, queued_at: page[0].queued_at, too_large: true }])])
    assert.equal(await liveLargeClaims(), 0, "the page's row recorded, the slot is free")

    // Upgrade, then page: while an upgrade holds the slot, no page hands out a large row, in any place, nor the rows refused.
    assert.equal(await upgrade(b, s3), true, "the slot free, an upgrade takes it")
    const r1 = await largeRun()
    assert.deepEqual((await a.query(CLAIMED, ["workflow_executions", 600])).rows, [], "no large run is handed out beside it")
    assert.deepEqual((await a.query(CLAIMED, ["jobs", 600])).rows, [], "nor the jobs refused before (handed out only as large)")
    // Its back-off lets the slot go, and says it backed one row off.
    const { rows: [backedOff] } = await b.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[]) AS n", [[s3.row_id], [s3.queued_at], [s3.attempts]])
    assert.equal(backedOff.n, 1)
    assert.equal(await liveLargeClaims(), 0, "backed off, the slot is free")
    await forget([s1.row_id, s2.row_id, r1])

    // One upgrade held open refuses another at once.
    await a.query("BEGIN")
    assert.equal(await upgrade(a, s4), true)
    const open = await timed(upgrade(b, s5))
    assert.equal(open.value, false, "an upgrade beside one held open is refused")
    assert.ok(open.ms < 2000, `and did not wait (${open.ms} ms)`)
    await a.query("COMMIT")
    assert.equal(await liveLargeClaims(), 1)
    await a.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[s4.row_id], [s4.queued_at], [s4.attempts]])
    await forget([s4.row_id, s5.row_id])

    // Upgrades racing take the slot once in all.
    const [z1, z2] = [await job(false), await job(false)]
    const zs = (await a.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual(zs.map((r) => r.row_id).sort(), [z1, z2].sort())
    const won = await Promise.all([upgrade(a, zs[0]), upgrade(b, zs[1]), upgrade(c, s6)])
    assert.equal(won.filter(Boolean).length, 1, "racing upgrades: one takes the slot")
    assert.equal(await liveLargeClaims(), 1)
    const winner = [zs[0], zs[1], s6][won.indexOf(true)]
    await a.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[winner.row_id], [winner.queued_at], [winner.attempts]])
    assert.equal(await liveLargeClaims(), 0)
    await forget([z1, z2, s6.row_id])

    // A lease running out lets it go: an upgrade on a one-second lease, then another session's upgrade.
    const [y1, y2] = [await job(false), await job(false)]
    const ys = (await a.query(CLAIMED, ["jobs", 600])).rows
    const [mine, theirs] = [ys.find((r) => r.row_id === y1), ys.find((r) => r.row_id === y2)]
    assert.equal(await upgrade(a, mine, 1), true)
    await sleep(1500)
    assert.equal(await upgrade(b, theirs), true, "the upgraded claim's lease over, another upgrade takes the slot")
    const { rows: [lateRenewal] } = await a.query("SELECT public.file_names_renew_claim('jobs', $1, $2, $3, 900) AS renewed", [mine.row_id, mine.queued_at, mine.attempts])
    assert.equal(lateRenewal.renewed, false, "the first upgrade's late renewal answers false")
    assert.equal(await liveLargeClaims(), 1, "one large claim is live: the second's")
    await b.query("SELECT public.file_names_defer('jobs', $1::uuid[], $2::timestamptz[], $3::integer[])", [[theirs.row_id], [theirs.queued_at], [theirs.attempts]])
    await b.query("SET statement_timeout = '10s'")
    await forget([y1, y2])
    for (const id of [...smalls, l1, z1, z2, y1, y2]) await admin.query("DELETE FROM public.jobs WHERE id = $1", [id])
    await admin.query("DELETE FROM public.workflow_executions WHERE id = $1", [r1])
  }

  // 7. A renewal or an upgrade made late in a transaction that began before its lease ran out.
  {
    // Session a is handed a large job on a one-second lease, then opens a transaction and waits past the lease.
    const l2 = await job(true)
    const [mine] = (await a.query(CLAIMED, ["jobs", 1])).rows
    assert.deepEqual([mine.row_id, mine.large], [l2, true])
    await a.query("BEGIN")
    await a.query("SELECT now()")
    await sleep(1500)
    const r2 = await largeRun()
    const theirs = (await b.query(CLAIMED, ["workflow_executions", 600])).rows
    assert.deepEqual(theirs.map((r) => [r.row_id, r.large]), [[r2, true]], "the lease over, another session is handed a large row")
    const { rows: [late] } = await a.query("SELECT public.file_names_renew_claim('jobs', $1, $2, $3, 900) AS renewed", [l2, mine.queued_at, mine.attempts])
    assert.equal(late.renewed, false, "a renewal late in a transaction begun before the lease ran out answers false")
    await a.query("COMMIT")
    assert.equal(await liveLargeClaims(), 1, "one large claim is live: the other session's")
    await b.query("SELECT public.file_names_defer('workflow_executions', $1::uuid[], $2::timestamptz[], $3::integer[])", [[r2], [theirs[0].queued_at], [theirs[0].attempts]])
    await forget([l2, r2])

    // The same for an upgrade: a small claim whose lease runs out while a's transaction is open, the slot free.
    const s7 = await job(false)
    const [small] = (await a.query(CLAIMED, ["jobs", 1])).rows
    assert.deepEqual([small.row_id, small.large], [s7, false])
    await a.query("BEGIN")
    await a.query("SELECT now()")
    await sleep(1500)
    assert.equal(await upgrade(a, small), false, "an upgrade late in a transaction begun before its lease ran out answers false")
    await a.query("COMMIT")
    assert.equal(await liveLargeClaims(), 0, "no large claim was made")
    await forget([s7])
    for (const id of [l2, s7]) await admin.query("DELETE FROM public.jobs WHERE id = $1", [id])
    await admin.query("DELETE FROM public.workflow_executions WHERE id = $1", [r2])
  }

  // 8. The old indexes' drops: retried, then left when their table stays busy.
  {
    const migration = readFileSync(new URL("../../supabase/migrations/886_stored_file_names_lookup.sql", import.meta.url), "utf8")
    const begin = migration.indexOf("-- old-index-drops:begin")
    const end = migration.indexOf("-- old-index-drops:end")
    assert.ok(begin > 0 && end > begin, "886 marks its drops of the old indexes")
    const drops = migration.slice(begin, end)
    const OLD = { jobs: "idx_jobs_named_file_tokens", workflow_executions: "idx_workflow_executions_named_file_tokens", app_runs: "idx_app_runs_named_file_tokens" }
    const present = async () => (await admin.query(
      "SELECT coalesce(string_agg(c.relname, ',' ORDER BY c.relname), '') AS names FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY ($1)",
      [Object.values(OLD)])).rows[0].names
    // The three old indexes, as a database that never dropped them has them (their definitions do not matter here).
    for (const [table, name] of Object.entries(OLD)) await admin.query(`CREATE INDEX ${name} ON public.${table} (id)`)
    const notices = []
    const onNotice = (n) => notices.push(n.message)
    admin.on("notice", onNotice)
    try {
      // Session a reads jobs and keeps reading (its transaction open): the drop of jobs' index cannot get its lock.
      await a.query("BEGIN")
      await a.query("SELECT 1 FROM public.jobs LIMIT 1")
      // (The block sets its own 2 s lock_timeout: six waits at most, half a second apart.)
      const busy = await timed(admin.query(`BEGIN; ${drops} COMMIT;`))
      await a.query("COMMIT")
      assert.equal(await present(), OLD.jobs, "the two it could lock are dropped; jobs', its table busy, is left in place")
      assert.ok(busy.ms < 30000, `the block ended in bounded time (${busy.ms} ms)`)
      assert.ok(notices.some((m) => m.includes(OLD.jobs) && /left in place/.test(m)), `a notice names the index left: ${JSON.stringify(notices)}`)
      // Nothing reading: the same block drops the one left, and says nothing.
      notices.length = 0
      await admin.query(`BEGIN; ${drops} COMMIT;`)
      assert.equal(await present(), "", "with nothing reading, the block drops it")
      assert.deepEqual(notices.filter((m) => /left in place/.test(m)), [])
    } finally {
      admin.off("notice", onNotice)
      await a.query("ROLLBACK").catch(() => {})
      for (const name of Object.values(OLD)) await admin.query(`DROP INDEX IF EXISTS public.${name}`)
    }

    // 9. A deadlock: session a has read jobs; the block's first try drops the runs' and app runs' indexes (holding
    //    their tables) and waits for jobs; then a asks for app_runs. The cycle aborts the try, which waited first.
    for (const [table, name] of Object.entries(OLD)) await admin.query(`CREATE INDEX ${name} ON public.${table} (id)`)
    try {
      await a.query("BEGIN")
      await a.query("SELECT 1 FROM public.jobs LIMIT 1")
      const started = Date.now()
      const block = admin.query(`BEGIN; ${drops} COMMIT;`).then(() => null, (err) => err)
      await sleep(300)
      // Waits for the try's lock on app_runs, until the deadlock aborts the try and lets it go.
      await a.query("SELECT 1 FROM public.app_runs LIMIT 1")
      await a.query("COMMIT")
      const failed = await block
      const ms = Date.now() - started
      assert.equal(failed, null, `the block caught the deadlock and committed (${failed?.code ?? ""} ${failed?.message ?? ""})`)
      assert.equal(await present(), "", "it tried again and dropped all three")
      assert.ok(ms < 30000, `in bounded time (${ms} ms)`)
    } finally {
      await a.query("ROLLBACK").catch(() => {})
      await admin.query("ROLLBACK").catch(() => {})
      for (const name of Object.values(OLD)) await admin.query(`DROP INDEX IF EXISTS public.${name}`)
    }
  }

  // 10. A stopping process hands its claims back (890).
  {
    await admin.query("DELETE FROM public.file_names_unread")
    const release = (client, place, claim) =>
      client.query("SELECT public.file_names_release($1, $2::uuid[], $3::timestamptz[], $4::integer[]) AS n", [place, [claim.row_id], [claim.queued_at], [claim.attempts]])
    const released = async (client, place, claim) => Number((await release(client, place, claim)).rows[0].n)
    const [l1, r1] = [await job(true), await largeRun()]
    // Session a is handed the large job: the slot is its own, so b's page of runs hands out nothing.
    const [mine] = (await a.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual([mine.row_id, mine.large], [l1, true])
    assert.deepEqual((await b.query(CLAIMED, ["workflow_executions", 600])).rows, [], "while it is claimed, no large run is handed out")
    // A writer holds the entry (its transaction open): the release answers at once and changes nothing.
    await b.query("SET statement_timeout = '3s'")
    await c.query("BEGIN")
    await c.query("UPDATE public.jobs SET metadata = metadata WHERE id = $1", [l1])
    const held = await timed(released(b, "jobs", mine))
    assert.equal(held.value, 0, "an entry a writer holds is not released")
    assert.ok(held.ms < 2000, `the release did not wait on the writer (${held.ms} ms)`)
    await c.query("ROLLBACK")
    assert.equal(await liveLargeClaims(), 1, "the writer gone, the claim stands as it was")
    // Released, it is unclaimed with its attempts as they were, and another session's page takes a large row at once.
    assert.equal(await released(a, "jobs", mine), 1)
    assert.deepEqual(await entry(l1), { claimed_large: false, large_text: false, unclaimed: true, attempts: mine.attempts }, "released: unclaimed, its attempts as they were")
    // Released already, the same claim released again (another session, the first release committed) lets go of nothing (893).
    assert.equal(await released(b, "jobs", mine), 0, "a claim handed back is not counted again")
    assert.deepEqual(await entry(l1), { claimed_large: false, large_text: false, unclaimed: true, attempts: mine.attempts }, "and the row stays as the first release left it")
    const next = (await b.query(CLAIMED, ["workflow_executions", 600])).rows
    assert.deepEqual(next.map((r) => [r.row_id, r.large]), [[r1, true]], "the slot free, another session's page of another place hands out its large row at once")
    // That one released too, session c is handed the job again, one attempt more; a's late release changes nothing of it.
    assert.equal(await released(b, "workflow_executions", next[0]), 1)
    const [again] = (await c.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual([again.row_id, again.large, again.attempts], [l1, true, mine.attempts + 1], "handed out again at once, its next claim one attempt more")
    assert.equal(await released(a, "jobs", mine), 0, "a late release, the row claimed again since, releases nothing")
    assert.deepEqual(await entry(l1), { claimed_large: true, large_text: false, unclaimed: false, attempts: again.attempts }, "the new claim stands")
    assert.equal(await liveLargeClaims(), 1)
    // Releases racing one claim: it is let go once, whether they overlap (SKIP LOCKED) or not (893: only a row still
    // claimed is released), and a release after both lets go of nothing.
    const raced = await Promise.all([a, b].map((client) => released(client, "jobs", again)))
    assert.equal(raced.reduce((sum, n) => sum + n, 0), 1, "racing releases of one claim let it go once")
    assert.equal(await liveLargeClaims(), 0)
    assert.equal(await released(c, "jobs", again), 0, "released already, a third release of the claim lets go of nothing")
    // One after the other, deterministically: a new claim, released by a and then by b.
    const [third] = (await c.query(CLAIMED, ["jobs", 600])).rows
    assert.deepEqual([third.row_id, third.large, third.attempts], [l1, true, again.attempts + 1], "handed out again, one attempt more")
    assert.deepEqual([await released(a, "jobs", third), await released(b, "jobs", third)], [1, 0], "releases of one claim one after the other let it go once")
    assert.equal(await liveLargeClaims(), 0)
    await b.query("SET statement_timeout = '10s'")
    await forget([l1, r1])
    await admin.query("DELETE FROM public.jobs WHERE id = $1", [l1])
    await admin.query("DELETE FROM public.workflow_executions WHERE id = $1", [r1])
  }

  process.stdout.write("Stored file names concurrency proof passed: a record, a renewal, a back-off and a release never wait on a writer, one large row is claimed at a time across sessions (by a page or by the upgrade of a row a whole read did not read, never waiting; a claim past its lease, even judged late in an old transaction, is neither renewed nor upgraded; a back-off and a release act on their caller's claim only, and a release frees the slot for another session at once), two pagers never get the same row, and the old indexes' drops leave one whose table stays busy, and come through a deadlock, instead of failing\n")
} finally {
  for (const client of clients) await client.query("ROLLBACK").catch(() => {})
  await admin.query("DELETE FROM public.jobs WHERE user_id = $1", [user])
  await admin.query("DELETE FROM public.workflow_executions WHERE user_id = $1", [user])
  await admin.query("DELETE FROM auth.users WHERE id = $1", [user])
  await Promise.all(clients.map((client) => client.end()))
  await admin.end()
}
