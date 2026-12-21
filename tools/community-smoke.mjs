#!/usr/bin/env node
/**
 * Community edition contract probe.
 *
 * Runs a REAL path through a booted community install — sign up, create a
 * workflow, submit a generation, watch the job land — and asserts the promises
 * that edition makes to a self-hoster. Cloud is the configuration we run every
 * day; community is defined by SUBTRACTION (no keys, no credits, no admin, no
 * public media host) and nothing exercised that shape before this script.
 *
 * The four bug families it exists to catch, each of which shipped at least
 * once:
 *   1. assumed a key exists      -> a raw vendor 401 or a stack trace reaches
 *                                   the user instead of "add a key / connect"
 *   2. assumed credits exist     -> ee billing routes answer on an edition
 *                                   with no billing
 *   3. assumed the cloud's shape -> discovery advertises nodes only Cloud can
 *                                   run
 *   4. assumed it can reach the DB/queue at all -> a job enqueues and then
 *                                   sits `pending` forever
 *
 * Usage:
 *   node tools/community-smoke.mjs [baseUrl] [--strict-keyless] [--keyed]
 *
 *   baseUrl           defaults to $NODARO_BASE_URL, then http://localhost:3000
 *   --strict-keyless  fail (instead of skip) when the install under test has a
 *                     provider key or a cloud connection. CI passes this; a
 *                     founder pointing the script at their own configured
 *                     install does not, and gets the edition checks that still
 *                     apply.
 *   --live-connect    ALSO call POST /v1/nodaro-connect/start against a
 *                     REACHABLE cloud. Off by default: on a real cloud that
 *                     step registers a client for this address, and unfinished
 *                     registrations count against a per-address daily cap
 *                     (#708). CI runs the step anyway because its cloud URL is
 *                     unreachable (error branch, nothing registered).
 *   --keyed           ALSO walk the bring-your-own-key SUCCESS path (#648) —
 *                     the configuration most self-hosters actually run: submit
 *                     one real generation on the cheapest model, follow it to
 *                     `completed`, and assert the media landed in the
 *                     install's own storage rather than on a transient vendor
 *                     URL. Opt-in BECAUSE it spends real provider budget (one
 *                     Z-Image image, typically under a cent); without the flag
 *                     the probe never spends anything. Mutually exclusive with
 *                     --strict-keyless.
 *
 * Exits non-zero on the first failing contract, after running every check.
 */

import { readFileSync, readdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const args = process.argv.slice(2)
const STRICT_KEYLESS = args.includes("--strict-keyless")
const KEYED = args.includes("--keyed")
// Starting the nodaro.ai connection REGISTERS a real client on the cloud when
// the install can reach it. Five unfinished ones in a day from one address
// lock that address out of connecting (#708) — so a local run of this probe
// against a reachable cloud never does it unless asked. CI points
// NODARO_CLOUD_URL at an unreachable host and exercises the error branch.
const LIVE_CONNECT = args.includes("--live-connect")
if (STRICT_KEYLESS && KEYED) {
  console.error("--strict-keyless asserts the keyless shape; --keyed needs a key. Pick one.")
  process.exit(2)
}
const BASE = (args.find((a) => !a.startsWith("--")) ?? process.env.NODARO_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "")

// Job wait budget. A keyless job fails as soon as the worker resolves a
// provider — ~30s on a warm local stack — so this is generous only to absorb a
// cold worker start on a CI runner. Raising it hides a strand; lowering it
// turns a slow runner into a false alarm.
const JOB_TIMEOUT_MS = Number(process.env.SMOKE_JOB_TIMEOUT_MS ?? 120_000)

// The keyed SUCCESS-path budget. The quickstart's promise is "Z-Image answers
// in seconds"; 180s absorbs a cold worker plus the storage re-host without
// letting "slow" pass for "working".
const KEYED_JOB_TIMEOUT_MS = Number(process.env.SMOKE_KEYED_TIMEOUT_MS ?? 180_000)

const results = []
let aborted = null

function record(name, status, detail) {
  results.push({ name, status, detail })
  const mark = { pass: "PASS", fail: "FAIL", skip: "SKIP" }[status]
  console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ""}`)
}

/** Run one contract check. `required` aborts the remaining checks on failure. */
async function check(name, fn, { required = false } = {}) {
  if (aborted) return record(name, "skip", `blocked by: ${aborted}`)
  try {
    const detail = await fn()
    if (detail === SKIP) return
    record(name, "pass", typeof detail === "string" ? detail : undefined)
  } catch (err) {
    record(name, "fail", err instanceof Error ? err.message : String(err))
    if (required) aborted = name
  }
}

/** Returned by a check body that already recorded itself as skipped. */
const SKIP = Symbol("skip")

function skip(name, why) {
  record(name, "skip", why)
  return SKIP
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function api(path, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  return { status: res.status, json, text }
}

// ---------------------------------------------------------------------------
// Shared state across checks
// ---------------------------------------------------------------------------

const ctx = { token: null, keyless: false, connected: false, keys: {} }

/**
 * Vendor noise that must never reach a self-hoster. A raw provider rejection,
 * a Node error code or a stack frame in `error_message` means the failure was
 * never translated into something the user can act on.
 */
const RAW_ERROR_MARKERS = [
  "ECONNREFUSED",
  "ENOTFOUND",
  "Unauthorized",
  "unauthorized",
  "401",
  "403",
  "TypeError",
  "ReferenceError",
  "    at ",
  "undefined",
  "[object Object]",
]

/**
 * The half of the contract EVERY refusal owes the reader, whatever caused it:
 * something rendered, nothing leaked. A refusal that is not about a missing
 * credential — an engine this deployment does not have, say — has no key to
 * point at, so it is held to this and not to the vocabulary below.
 */
function assertRenderable(message, label) {
  assert(typeof message === "string" && message.trim().length > 0, `${label}: empty message`)
  const noise = RAW_ERROR_MARKERS.find((m) => message.includes(m))
  assert(!noise, `${label}: leaks raw vendor/runtime detail (${JSON.stringify(noise)}) — "${message}"`)
  // The same string renders inside a node card and a toast; past regressions
  // were "correct but 230 chars", truncated to uselessness in both.
  assert(message.length <= 200, `${label}: ${message.length} chars, too long to render — "${message}"`)
}

function assertActionable(message, label) {
  assertRenderable(message, label)
  const actionable = /nodaro\.ai|API key|api key|_API_KEY|_API_TOKEN|provider|Integrations/.test(message)
  assert(actionable, `${label}: says nothing the user can act on — "${message}"`)
}

// ---------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------

await check(
  "install reports itself as community and healthy",
  async () => {
    const { status, json } = await api("/v1/setup/status")
    assert(status === 200, `expected 200, got ${status}`)
    assert(json?.edition === "community", `expected edition=community, got ${json?.edition}`)
    const checks = json?.checks ?? {}
    for (const dep of ["database", "redis", "storage"]) {
      assert(checks[dep]?.ok === true, `${dep} is not ok: ${JSON.stringify(checks[dep])}`)
    }
    ctx.connected = checks.providers?.nodaroCloud === true
    ctx.keyless = checks.providers?.ok !== true
    ctx.keys = checks.providers?.keys ?? {}
    if (!ctx.keyless || ctx.connected) {
      const how = ctx.connected ? "connected to nodaro.ai" : "has a provider key"
      assert(!STRICT_KEYLESS, `--strict-keyless was passed but this install ${how}`)
    }
    return `db/redis/storage ok, keyless=${ctx.keyless}, cloud=${ctx.connected}`
  },
  { required: true },
)

await check("the health address (/health) is the API server's own answer, never the app's page", async () => {
  // What the compose health check and any deploy gate read. The proxy's own
  // page fallback answered it 200 whatever the API did, so the container stayed
  // healthy through an API outage; the proxy now hands it to the API
  // (frontend/Caddyfile), which answers JSON while it is up.
  const { status, json, text } = await api("/health")
  assert(status === 200, `expected 200 from /health, got ${status}`)
  assert(json?.status === "healthy", `/health is not the API's answer: ${text.slice(0, 120)}`)
  return `version ${json.version ?? "unknown"}`
})

await check("community serves the stock surface — no surface block in /config.js (d2)", async () => {
  // The surface profile (B1) is a business+ capability: a community install must
  // ignore NODARO_SURFACE_PROFILE entirely and emit no `surface` key, so the
  // browser inherits the stock default. Boot-writer gate: tools/build-runtime-config.mjs.
  const res = await fetch(`${BASE}/config.js`)
  assert(res.status === 200, `expected 200 from /config.js, got ${res.status}`)
  const text = await res.text()
  const m = text.match(/window\.__NODARO_RUNTIME__\s*=\s*(\{[\s\S]*?\})\s*;?\s*$/)
  assert(m, `/config.js did not define window.__NODARO_RUNTIME__: ${text.slice(0, 200)}`)
  const cfg = JSON.parse(m[1])
  assert(
    !("surface" in cfg),
    `community must ignore NODARO_SURFACE_PROFILE, but /config.js carried a surface block: ${JSON.stringify(cfg.surface)}`,
  )
  return "no surface block — the surface profile is business+ only"
})

await check("a community page never asks for the hosted Nodaro header", async () => {
  // The hosted header's loader is named only in a chunk a Cloud build emits
  // (frontend/src/ee/shell/hosted-header.tsx, reached behind the build flag every
  // other edition compiles to off). A browser can only request what a served
  // script names, so this walks the app shell's scripts and every chunk they
  // reach — bounded, generous for a real bundle — for the loader's address.
  // Not the whole address: the header package writes it as a template (a bundle holds "/_header/v${major}/loader.js").
  const LOADER = /\/_header\/v/
  const REFERENCE = /(?:\.\/|\/?assets\/)([\w.-]+\.js)\b/g
  const refs = (text) => [...text.matchAll(REFERENCE)].map((m) => m[1])
  const shell = await fetch(`${BASE}/`)
  assert(shell.status === 200, `GET / answered ${shell.status}`)
  const html = await shell.text()
  assert(!LOADER.test(html), "the app shell names the hosted header's loader")
  const seen = new Set()
  let frontier = [...new Set(refs(html))]
  assert(frontier.length > 0, "the app shell names no script under /assets/ — nothing to check")
  while (frontier.length > 0 && seen.size < 5000) {
    const batch = frontier.splice(0, 16).filter((name) => !seen.has(name))
    for (const name of batch) seen.add(name)
    const bodies = await Promise.all(
      batch.map(async (name) => {
        const res = await fetch(`${BASE}/assets/${name}`)
        return res.ok ? res.text() : ""
      }),
    )
    for (const [i, body] of bodies.entries()) {
      assert(!LOADER.test(body), `/assets/${batch[i]} names the hosted header's loader`)
      for (const ref of refs(body)) if (!seen.has(ref)) frontier.push(ref)
    }
  }
  assert(seen.size > 0, "no chunk was reached from the app shell — the walk proves nothing")
  return `${seen.size} script(s) walked from the app shell; none names the hosted header's loader`
})

await check("a fresh install reports no operator account yet", async () => {
  const { json } = await api("/v1/setup/status")
  if (json?.hasUsers === true) {
    return skip("a fresh install reports no operator account yet", "install already has users")
  }
  assert(json?.hasUsers === false, `expected hasUsers=false, got ${JSON.stringify(json?.hasUsers)}`)
  return "hasUsers=false — the setup screen leads with 'create your account'"
})

await check(
  "a real operator account can be created against this server",
  async () => {
    const email = `smoke-${Date.now()}-${Math.floor(Math.random() * 1e6)}@nodaro-smoke.test`
    const password = `Smoke-${Math.random().toString(36).slice(2)}-${Date.now()}`
    const res = await fetch(`${BASE}/supabase/auth/v1/signup`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.SUPABASE_ANON_KEY ? { apikey: process.env.SUPABASE_ANON_KEY } : {}),
      },
      body: JSON.stringify({ email, password }),
    })
    const body = await res.json().catch(() => ({}))
    assert(res.status < 300, `signup failed (${res.status}): ${JSON.stringify(body).slice(0, 300)}`)
    // Autoconfirm is on in the bundled stack, so signup returns a session. A
    // stack with SMTP configured returns a user and no token — that is a valid
    // install, just not one this probe can drive.
    assert(
      body.access_token,
      "signup returned no session — email confirmation is enabled, so this probe cannot authenticate",
    )
    ctx.token = body.access_token
    return "signed up through the app origin and got a session"
  },
  { required: true },
)

await check("the new account is visible to the setup screen", async () => {
  const { json } = await api("/v1/setup/status")
  assert(json?.hasUsers === true, "hasUsers is still false after a real signup — the profiles trigger did not fire")
  return "hasUsers=true"
})

await check("an authenticated user can create a workflow", async () => {
  const { status, json } = await api("/v1/workflows", {
    method: "POST",
    token: ctx.token,
    body: { name: "community smoke", nodes: [], edges: [] },
  })
  assert(status < 300, `expected 2xx, got ${status}: ${JSON.stringify(json).slice(0, 300)}`)
  assert(json?.id || json?.data?.id, `no workflow id in response: ${JSON.stringify(json).slice(0, 200)}`)
  return "created — auth, PostgREST and RLS all answer through the app origin"
})

// The saved-entity lists' `?q=` (backend/src/lib/text-search.ts) through a REAL
// PostgREST, which no unit test has: the text is split on whitespace into
// words, each matched as written and ignoring case (`imatch` on an escaped
// regex, double-quoted inside `or=(…)`), and every word must occur in the name
// or the description. The names are chosen so a wrong reading shows: were `*`
// a wildcard (it is, through `ilike`), "a*b" would also find "aXb" and "a\b";
// a comma that broke out of PostgREST's grammar would be an error rather than
// "Smith, John"; a backslash read as an escape would miss "a\b"; and "CAR red"
// finds "Red car, fast" only when the words are matched separately, in any
// order and any case. Characters cost nothing to create, so this needs no key.
// They go in a project of their own: a database built from the migrations has
// characters.project_id NOT NULL (migration 001), so a create without one is a
// 500 on a fresh install. Only the rows created here are compared, so anything
// else in the account (a seeded starter, a re-used install) cannot move the
// result.
const ENTITY_SEARCH = "a character search (?q=) matches every word literally, in any order and any case"
await check(ENTITY_SEARCH, async () => {
  const project = await api("/v1/projects", { method: "POST", token: ctx.token, body: { name: "community smoke search" } })
  const projectId = project.json?.data?.id
  assert(project.status < 300 && projectId, `creating a project answered ${project.status}: ${project.text.slice(0, 200)}`)
  const names = ["a*b", "aXb", "Smith, John", "a\\b", "Red car, fast"]
  const ours = new Set()
  for (const name of names) {
    const { status, json } = await api("/v1/characters", {
      method: "POST",
      token: ctx.token,
      body: { name, nodeId: "community-smoke-search", projectId },
    })
    assert(status < 300 && json?.id, `creating the character ${JSON.stringify(name)} answered ${status}: ${JSON.stringify(json).slice(0, 200)}`)
    ours.add(json.id)
  }
  const found = async (q) => {
    const { status, json, text } = await api(`/v1/characters?limit=100&q=${encodeURIComponent(q)}`, { token: ctx.token })
    assert(status === 200, `?q=${JSON.stringify(q)} answered ${status}: ${text.slice(0, 200)}`)
    return (json?.characters ?? []).filter((c) => ours.has(c.id)).map((c) => c.name).sort()
  }
  const expectations = [
    ["a*b", ["a*b"]],
    ["Smith, John", ["Smith, John"]],
    ["a\\b", ["a\\b"]],
    ["CAR red", ["Red car, fast"]],
    ["%", []],
    ["   ", names],
  ]
  for (const [q, want] of expectations) {
    const got = await found(q)
    const expected = [...want].sort()
    assert(
      JSON.stringify(got) === JSON.stringify(expected),
      `?q=${JSON.stringify(q)} found ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`,
    )
  }
  return `${expectations.length} searches found exactly the expected characters`
})

await check("a keyless generation fails honestly instead of hanging or crashing", async () => {
  if (!ctx.keyless) {
    return skip(
      "a keyless generation fails honestly instead of hanging or crashing",
      "install has a provider — nothing to assert about a missing key",
    )
  }
  const submitted = await api("/v1/generate-image", {
    method: "POST",
    token: ctx.token,
    body: { prompt: "a community edition smoke test" },
  })
  // A synchronous refusal is an acceptable shape too, as long as it is
  // actionable — what must never happen is a 500 or a raw vendor body.
  if (submitted.status >= 400) {
    assert(submitted.status !== 500, `route 500'd: ${submitted.text.slice(0, 300)}`)
    assertActionable(submitted.json?.error?.message, "generate-image refusal")
    return `refused synchronously with ${submitted.status} and an actionable message`
  }

  const jobId = submitted.json?.jobId ?? submitted.json?.id
  assert(jobId, `no jobId in response: ${JSON.stringify(submitted.json).slice(0, 200)}`)

  const deadline = Date.now() + JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = json?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  assert(
    last?.status === "failed",
    `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s — a keyless install must fail it, not strand it`,
  )
  assertActionable(last.error_message, "keyless job error_message")
  return `job failed with: "${last.error_message}"`
})

await check("the voice list says why it is limited without a key", async () => {
  if (ctx.keys.elevenlabs) {
    return skip("the voice list says why it is limited without a key", "install has an ElevenLabs key")
  }
  const { status, json } = await api("/v1/voices", { token: ctx.token })
  assert(status === 200, `expected 200, got ${status}`)
  // The static list must SURVIVE — TTS still runs through the connection (or a
  // later-added key); what changed in #647 is that the response admits why the
  // list is limited instead of pretending it is the real catalog.
  assert(
    Array.isArray(json?.voices) && json.voices.length > 0,
    "keyless install must still offer the built-in voice list",
  )
  assert(json?.keyMissing === true, "keyless voices response does not admit the key is missing")
  assertActionable(json?.hint, "voices keyless hint")
  return `${json.voices.length} built-in voices + an actionable hint`
})

await check("a keyless dialogue generation fails honestly (direct-ElevenLabs path)", async () => {
  // Dialogue left the KIE proxy for the direct ElevenLabs API — a keyless
  // install must now reach the SHARED missing-key ladder (key → connection →
  // requireProviderKey), never a hang, a 500, or a raw vendor error.
  if (ctx.keys.elevenlabs) {
    return skip(
      "a keyless dialogue generation fails honestly (direct-ElevenLabs path)",
      "install has an ElevenLabs key",
    )
  }
  const submitted = await api("/v1/text-to-dialogue", {
    method: "POST",
    token: ctx.token,
    body: {
      dialogue: [
        { text: "Community smoke line one.", voice: "Rachel" },
        { text: "And line two.", voice: "Daniel" },
      ],
    },
  })
  if (submitted.status >= 400) {
    assert(submitted.status !== 500, `route 500'd: ${submitted.text.slice(0, 300)}`)
    assertActionable(submitted.json?.error?.message, "text-to-dialogue refusal")
    return `refused synchronously with ${submitted.status} and an actionable message`
  }
  const jobId = submitted.json?.jobId
  assert(jobId, `no jobId in response: ${JSON.stringify(submitted.json).slice(0, 200)}`)

  const deadline = Date.now() + JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = json?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  // A connected install may legitimately COMPLETE the job through the cloud
  // lane — that is the honest success shape, not a contract violation.
  if (last?.status === "completed") {
    return `job completed through the connection`
  }
  assert(
    last?.status === "failed",
    `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s — a keyless install must fail it, not strand it`,
  )
  assertActionable(last.error_message, "keyless dialogue error_message")
  return `job failed with: "${last.error_message}"`
})

await check("a keyless LLM route refuses cleanly", async () => {
  if (!ctx.keyless) {
    return skip("a keyless LLM route refuses cleanly", "install has a provider")
  }
  const { status, json, text } = await api("/v1/ai-writer/generate", {
    method: "POST",
    token: ctx.token,
    body: { systemPrompt: "you are a test", userInput: "say hi" },
  })
  assert(status !== 500, `route 500'd: ${text.slice(0, 300)}`)
  assert(status >= 400, `expected a refusal without an LLM key, got ${status}`)
  const code = json?.error?.code
  // An allowlist rather than one exact string: several routes are mid-migration
  // onto the shared provider-key error, and both shapes are honest.
  assert(
    ["provider_unavailable", "provider_key_missing", "cloud_unreachable"].includes(code),
    `unexpected error code ${JSON.stringify(code)}: ${text.slice(0, 300)}`,
  )
  return `${status} ${code}`
})

// ---------------------------------------------------------------------------
// Site Capture: a keyless, unconnected install accepts the capture, answers with
// a job id at once (the route never holds the request), then fails the job with
// a message the self-hoster can act on. The "none" runner makes no outbound
// request, so this contract needs no network.
// ---------------------------------------------------------------------------

await check("a keyless Site Capture answers with a job id, then fails honestly", async () => {
  const name = "a keyless Site Capture answers with a job id, then fails honestly"
  if (ctx.keys.apify) return skip(name, "install has its own Apify token")
  if (ctx.connected) return skip(name, "install is connected to nodaro.ai — the capture relays")
  const submitted = await api("/v1/site-capture", { method: "POST", token: ctx.token, body: { url: "https://example.com/" } })
  if (submitted.status === 404) return skip(name, "capture is not enabled on this install (SITE_CAPTURE_ENABLED)")
  assert(submitted.status !== 500, `route 500'd: ${submitted.text.slice(0, 300)}`)
  assert(submitted.status === 200, `expected 200 job-id-first, got ${submitted.status}: ${submitted.text.slice(0, 300)}`)
  assert(submitted.json?.status === "pending" && typeof submitted.json?.jobId === "string", `expected { jobId, status: "pending" }, got ${submitted.text.slice(0, 200)}`)
  const jobId = submitted.json.jobId
  const deadline = Date.now() + JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = json?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  assert(last?.status === "failed", `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s — a keyless capture must fail, not strand or complete`)
  assertActionable(last.error_message, "keyless site capture error_message")
  return `job failed with: "${last.error_message}"`
})

// ---------------------------------------------------------------------------
// Seedance draft finalize: the Video Upscale provider `seedance-2-5-hd` names a
// DRAFT this install rendered on its own KIE lane. A keyless install has none
// (a relayed draft carries no KIE task here), so the gate must refuse up front
// with a coded 4xx the editor can render — never a 500, never a job.
// ---------------------------------------------------------------------------

await check("a Seedance draft finalize with no draft here is refused before any job", async () => {
  const { status, json, text } = await api("/v1/video-upscale", {
    method: "POST",
    token: ctx.token,
    body: { provider: "seedance-2-5-hd", sourceJobId: "00000000-0000-4000-8000-000000000000" },
  })
  assert(status !== 500, `route 500'd: ${text.slice(0, 300)}`)
  assert(status === 404, `expected 404 for an unknown draft, got ${status}: ${text.slice(0, 300)}`)
  assert(json?.error?.code === "draft_not_found", `expected code draft_not_found, got ${text.slice(0, 200)}`)
  assertRenderable(json.error.message, "draft finalize refusal")
  return `${status} ${json.error.code}`
})

// ---------------------------------------------------------------------------
// Audio Sync: a CORE node that must SUCCEED keyless (podcast B3)
//
// The keyless checks above assert that paid lanes fail honestly. The podcast
// primitives are the other half of the edition's promise: local FFmpeg nodes
// that need no key at all. Audio Sync is the one that exercises the whole
// keyless media lane end to end — an upload into the install's own storage,
// the worker fetching it back through the app origin, the shared audio proxy,
// in-process correlation, a json result — so it runs here for real on two
// short synthetic recordings of one "conversation", the second started 1.5 s
// later. Nothing is spent: the node has no provider.
// ---------------------------------------------------------------------------

/** Deterministic PRNG, so the two recordings share the same "voice". */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A 16 kHz mono 16-bit WAV of a synthetic "conversation": noise gated on and
 * off at random every 20 ms (so its onsets never repeat — a clean correlation
 * peak), under a faint hiss of its own. `leadSilenceSec` starts the same
 * conversation that much later — a second recorder switched on first.
 */
function syntheticConversationWav({ seconds, leadSilenceSec = 0, gain = 1 }) {
  const rate = 16_000
  const frame = Math.round(rate * 0.02)
  const voice = mulberry32(7)
  const gate = mulberry32(11)
  const hiss = mulberry32(leadSilenceSec > 0 ? 29 : 23)
  const total = Math.round(seconds * rate)
  const lead = Math.round(leadSilenceSec * rate)
  const samples = new Int16Array(total)
  let on = false
  for (let i = 0; i < total; i++) {
    const k = i - lead
    let v = (hiss() * 2 - 1) * 0.01
    if (k >= 0) {
      if (k % frame === 0) on = gate() > 0.55
      v += (voice() * 2 - 1) * (on ? 0.5 : 0.03) * gain
    }
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
  }
  const data = Buffer.from(samples.buffer)
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write("WAVE", 8)
  header.write("fmt ", 12)
  header.writeUInt32LE(16, 16) // PCM chunk size
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28) // byte rate
  header.writeUInt16LE(2, 32) // block align
  header.writeUInt16LE(16, 34) // bits per sample
  header.write("data", 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

/** Upload one file through the app's own upload route; returns its stored URL. */
async function uploadFile(name, bytes, type) {
  const form = new FormData()
  form.append("file", new Blob([bytes], { type }), name)
  const res = await fetch(`${BASE}/v1/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.token}` },
    body: form,
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  assert(res.ok, `upload of ${name} failed (${res.status}): ${text.slice(0, 300)}`)
  const url = json?.data?.url ?? json?.url
  assert(typeof url === "string" && url.length > 0, `upload of ${name} returned no url: ${text.slice(0, 200)}`)
  return url
}

await check("Audio Sync lines up two recordings on a keyless install (a core node, no provider)", async () => {
  const { status, json } = await api("/v1/nodes")
  assert(status === 200, `GET /v1/nodes expected 200, got ${status}`)
  assert(
    (json?.data ?? []).some((n) => n?.type === "audio-sync"),
    "audio-sync is a core node but discovery does not advertise it",
  )

  const micUrl = await uploadFile("smoke-mic.wav", syntheticConversationWav({ seconds: 24 }), "audio/wav")
  const camUrl = await uploadFile(
    "smoke-cam.wav",
    syntheticConversationWav({ seconds: 24, leadSilenceSec: 1.5, gain: 0.4 }),
    "audio/wav",
  )

  const submitted = await api("/v1/audio-sync", {
    method: "POST",
    token: ctx.token,
    body: { sources: [{ id: "mic", url: micUrl }, { id: "cam", url: camUrl }] },
  })
  assert(submitted.status < 300, `submit failed (${submitted.status}): ${submitted.text.slice(0, 300)}`)
  const jobId = submitted.json?.jobId
  assert(jobId, `no jobId in response: ${JSON.stringify(submitted.json).slice(0, 200)}`)

  const started = Date.now()
  const deadline = started + JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json: s } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = s?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  assert(last?.status !== "failed", `job ${jobId} FAILED on a keyless install: "${last?.error_message}"`)
  assert(last?.status === "completed", `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s`)

  const result = last?.output_data?.json
  assert(result && typeof result === "object", `completed job has no output_data.json: ${JSON.stringify(last?.output_data).slice(0, 200)}`)
  assert(result.reference === "mic", `reference should default to the first source, got ${JSON.stringify(result.reference)}`)
  const by = Object.fromEntries((result.offsets ?? []).map((o) => [o.sourceId, o]))
  assert(by.mic?.offsetMs === 0, `the reference's own offset must be 0: ${JSON.stringify(by.mic)}`)
  // The camera started 1.5 s later: its second 0 is the mic's second 1.5, so
  // referenceMs = sourceMs + offsetMs gives −1500.
  const cam = by.cam
  assert(cam && Math.abs(cam.offsetMs - -1500) <= 20, `camera offset should be −1500 ms (±20), got ${JSON.stringify(cam)}`)
  assert(cam.confidence >= 0.5, `camera confidence should be ≥ 0.5 on identical sound, got ${JSON.stringify(cam)}`)

  const full = await api(`/v1/jobs/${jobId}`, { token: ctx.token })
  const credits = (full.json?.data ?? full.json)?.credits
  assert(!(typeof credits === "number" && credits > 0), `community job carries a credit charge (${credits})`)

  return `cam at ${cam.offsetMs} ms (confidence ${cam.confidence}) in ${Math.round((Date.now() - started) / 1000)}s, no key, no credits`
})

/**
 * Transient generation-vendor hosts that must never appear in a PERSISTED
 * result URL — workers re-host every result into the install's own storage
 * (MinIO/R2). A vendor URL surviving into `output_data` means the re-host
 * silently failed: the link renders today and 404s when the vendor expires it.
 */
const TRANSIENT_VENDOR_HOSTS = /(\bkie\.ai|replicate\.delivery|replicate\.com|fal\.media|fal\.ai)/i

await check("a keyed generation completes and its media lands in the install's own storage", async () => {
  const name = "a keyed generation completes and its media lands in the install's own storage"
  if (!KEYED) {
    return skip(name, "pass --keyed to run it — submits ONE real generation on the cheapest model (real provider spend)")
  }
  // BYO key means a LOCAL media key. A nodaro.ai connection alone is the
  // connect lane — different plumbing, asserted elsewhere.
  //
  // Two ways to bring it: KIE_API_KEY in the install's .env (the classic
  // path), or SMOKE_KIE_API_KEY on THIS process, which the probe pastes
  // through PUT /v1/setup/provider-keys/kie — the in-app path — and then
  // generates against. The second proves hot registration end to end: the
  // worker must pick the key up without a restart — on its poll, or, for a
  // Run that lands before the poll, through the router's self-heal (a route
  // that finds no provider re-reads the store once and re-routes).
  let viaApp = false
  if (!ctx.keys.kie && !ctx.keys.replicate && process.env.SMOKE_KIE_API_KEY) {
    const put = await api("/v1/setup/provider-keys/kie", { method: "PUT", token: ctx.token, body: { value: process.env.SMOKE_KIE_API_KEY } })
    assert(put.status === 200 && put.json?.set === true, `pasting the key through /setup failed: ${put.status} ${JSON.stringify(put.json).slice(0, 200)}`)
    ctx.keys.kie = true
    viaApp = true
    // Deliberately SHORT — the promise under test is "paste, then Run". The
    // pause only clears the router's self-heal rate limiter, which the
    // keyless check above may have just tripped in the worker; it is not
    // "wait for the poll" (that would hide a broken self-heal).
    await new Promise((r) => setTimeout(r, Number(process.env.SMOKE_KEY_PROPAGATION_MS ?? 5_000)))
  }
  const model = ctx.keys.kie ? "z-image" : ctx.keys.replicate ? "flux-2-klein" : null
  assert(model, "--keyed needs a local media key on the install under test (KIE_API_KEY / REPLICATE_API_TOKEN in .env, or SMOKE_KIE_API_KEY on the probe to paste it through /setup; a cloud connection alone is not the BYO-key lane)")

  const submitted = await api("/v1/generate-image", {
    method: "POST",
    token: ctx.token,
    body: { prompt: "community smoke test: a single red apple on a wooden table, soft studio light", provider: model },
  })
  assert(submitted.status < 300, `submit failed (${submitted.status}): ${submitted.text.slice(0, 300)}`)
  const jobId = submitted.json?.jobId ?? submitted.json?.id
  assert(jobId, `no jobId in response: ${JSON.stringify(submitted.json).slice(0, 200)}`)

  const started = Date.now()
  const deadline = started + KEYED_JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = json?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  assert(last?.status !== "failed", `job ${jobId} FAILED with a key configured: "${last?.error_message}"`)
  assert(
    last?.status === "completed",
    `job ${jobId} is "${last?.status}" after ${KEYED_JOB_TIMEOUT_MS / 1000}s — the quickstart promises seconds`,
  )

  const imageUrl = last?.output_data?.imageUrl
  assert(
    typeof imageUrl === "string" && imageUrl.length > 0,
    `completed job has no output_data.imageUrl: ${JSON.stringify(last?.output_data).slice(0, 200)}`,
  )
  const vendor = imageUrl.match(TRANSIENT_VENDOR_HOSTS)
  assert(!vendor, `result URL still points at the vendor (${vendor?.[0]}) — never re-hosted into the install's storage: ${imageUrl}`)

  const media = await fetch(imageUrl)
  assert(media.ok, `media URL answered ${media.status} — stored but not reachable: ${imageUrl}`)
  const contentType = media.headers.get("content-type") ?? ""
  const bytes = (await media.arrayBuffer()).byteLength
  assert(contentType.startsWith("image/"), `media content-type is "${contentType}", not an image: ${imageUrl}`)
  assert(bytes > 1024, `media is ${bytes} bytes — too small to be a real image: ${imageUrl}`)

  // Community has no credit system — a keyed run must not have charged any.
  // (The status route doesn't return `credits`; the full job route does.)
  const full = await api(`/v1/jobs/${jobId}`, { token: ctx.token })
  const credits = (full.json?.data ?? full.json)?.credits
  assert(!(typeof credits === "number" && credits > 0), `community job carries a credit charge (${credits})`)

  const own = imageUrl.startsWith(`${BASE}/`) ? " — this install's own origin" : ""
  return `${model} completed in ${Math.round((Date.now() - started) / 1000)}s, ${bytes}B ${contentType} from ${new URL(imageUrl).origin}${own}, no credits charged${viaApp ? " — key pasted through /setup, no restart" : ""}`
})

await check("a connected install lists HeyGen avatars through the connection — no HeyGen key needed", async () => {
  const name = "a connected install lists HeyGen avatars through the connection — no HeyGen key needed"
  // The vendor-direct nodes run on the connection when their own key is
  // empty (providers/nodaro/run-on-cloud.ts); the avatar PICKER must then
  // list what the cloud can render, or the node cannot even be configured.
  // Only assertable where a live connection exists — CI's keyless lane
  // points the cloud URL at an unreachable address on purpose.
  if (!ctx.connected) return skip(name, "install is not connected to nodaro.ai")
  if (ctx.keys.heygen) return skip(name, "install has its own HeyGen key — the local catalog answers")
  const res = await api("/v1/heygen/avatars")
  assert(res.status === 200, `GET /v1/heygen/avatars answered ${res.status}`)
  const avatars = Array.isArray(res.json?.avatars) ? res.json.avatars : []
  assert(avatars.length > 0, "connected + keyless, yet the avatar list is empty — the catalog relay is not serving the cloud's list")
  return `${avatars.length} avatars via the connection`
})

await check("starting the nodaro.ai connection is honest either way", async () => {
  if (!LIVE_CONNECT && !ctx.connected && !process.env.CI) {
    return skip("starting the nodaro.ai connection is honest either way", "would register a real client on the cloud — pass --live-connect (or set CI with an unreachable NODARO_CLOUD_URL)")
  }
  // The guided setup's headline CTA. Two acceptable answers: a consent URL on
  // the cloud host, or an error the user can act on. What shipped before was
  // a third thing — the cloud's refusal relayed as "not enabled on THIS
  // server", and a setup screen that hopped to /integrations with no message.
  //
  // Side effect to know about: on an install whose cloud accepts the call,
  // this creates (once, idempotently reused after) the instance's DCR
  // registration — the same thing clicking the button does. CI points
  // NODARO_CLOUD_URL at an unreachable address so it exercises the error
  // branch and never registers anything with the real cloud.
  const { status, json } = await api("/v1/nodaro-connect/start", { method: "POST", token: ctx.token })
  if (status === 200) {
    const url = json?.authorizeUrl
    assert(typeof url === "string" && /^https?:\/\//.test(url), `200 without an authorizeUrl: ${JSON.stringify(json).slice(0, 200)}`)
    assert(/\/oauth\/authorize\?/.test(url), `authorizeUrl is not a consent URL: ${url}`)
    return `consent URL on ${new URL(url).host}`
  }
  assert(status >= 400 && status < 600, `unexpected status ${status}`)
  const code = json?.error?.code
  const message = json?.error?.message
  assert(typeof code === "string" && code.length > 0, `error without a code: ${JSON.stringify(json).slice(0, 200)}`)
  assertActionable(message, "connect-start error")
  assert(!/this server/i.test(message), `error blames the local server for a cloud-side condition — "${message}"`)
  return `${status} ${code} — "${message}"`
})

await check("a fresh install seeds its tutorials", async () => {
  // The seeder runs fire-and-forget at boot (server.ts) and needs a system
  // account + project + category before rows land, so allow it a moment.
  // Zero tutorials after that means the templates never reached the image —
  // tsc emits JS only, and the seeder swallows the ENOENT, so nothing else
  // in CI notices (every install shipped "No tutorials yet" this way).
  const deadline = Date.now() + Number(process.env.SMOKE_TUTORIAL_TIMEOUT_MS ?? 30_000)
  let flows = null
  let lastStatus = null
  while (Date.now() < deadline) {
    const { status, json } = await api("/v1/tutorials")
    lastStatus = status
    if (status === 200) {
      // { categories: [{ flows: [...] }] } — the seeded workflow_templates
      // (listed_in=['tutorial']) grouped under their tutorial category.
      assert(Array.isArray(json?.categories), `unexpected /v1/tutorials shape: ${JSON.stringify(json).slice(0, 200)}`)
      flows = json.categories.flatMap((c) => (Array.isArray(c?.flows) ? c.flows : []))
      if (flows.length > 0) break
    }
    await new Promise((r) => setTimeout(r, 2_000))
  }
  assert(lastStatus === 200, `GET /v1/tutorials answered ${lastStatus}`)
  assert(
    flows && flows.length > 0,
    "no tutorial workflows after boot — the seeded templates are missing from the image (see backend/scripts/copy-build-assets.mjs)",
  )
  return `${flows.length} tutorial workflow(s) seeded`
})

await check("a template that shows a kept example run is not seeded", async () => {
  // A template published with "Include this run's results" keeps that run on
  // its published row only; the built-in doc is content-free. Seeded here, it
  // would open an empty canvas under notes promising a finished example run,
  // so those docs carry `requiresKeptResults` and the seeder skips them. Two
  // halves: no slug the repo's docs flag is listed, and no listed tutorial's
  // copy claims an example run (the phrase the guard test
  // backend/src/lib/tutorial-seed/__tests__/kept-results-templates.test.ts
  // ties to the flag — keep the two patterns together).
  const CLAIMS_EXAMPLE_RUN = /\bexample run\b/i
  const { status, json } = await api("/v1/tutorials")
  assert(status === 200, `GET /v1/tutorials answered ${status}`)
  const flows = (json?.categories ?? []).flatMap((c) => (Array.isArray(c?.flows) ? c.flows : []))

  let flagged = null
  try {
    const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../backend/src/lib/tutorial-seed/templates")
    flagged = new Set(
      readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(resolve(dir, f), "utf8")))
        .filter((d) => d.requiresKeptResults === true)
        .map((d) => d.slug),
    )
  } catch {
    // Run from outside a checkout: the copy half below still applies.
  }
  if (flagged) {
    const listed = flows.filter((f) => flagged.has(f.slug)).map((f) => f.slug)
    assert(listed.length === 0, `seeded a template whose example run cannot ship with it: ${listed.join(", ")}`)
  }
  const claiming = flows
    .filter((f) => [f.title, f.description, f.markdownDescription].some((t) => typeof t === "string" && CLAIMS_EXAMPLE_RUN.test(t)))
    .map((f) => f.slug ?? f.title)
  assert(claiming.length === 0, `a listed tutorial promises an example run it does not hold: ${claiming.join(", ")}`)
  return flagged
    ? `${flagged.size} flagged template(s) absent; no listed copy claims an example run (${flows.length} listed)`
    : `no listed copy claims an example run (${flows.length} listed; templates dir not readable here)`
})

await check("a provider key pasted on /setup is stored, shown, and clearable — never echoed", async () => {
  // In-app credentials: the paste field behind every Install-health tile.
  // Bogus value on purpose — no vendor is called; the contract is the
  // round trip: PUT -> tile reads set (source app) on BOTH the provider-keys
  // route and setup/status -> DELETE -> missing. The plaintext must never
  // appear in any response. If the install manages this key through the
  // environment (env wins) the write is refused with a message naming the
  // variable — also a pass, and asserted as such.
  const enc = (await api("/v1/setup/status")).json?.checks?.encryption
  if (enc && enc.ok !== true) {
    return skip(
      "a provider key pasted on /setup is stored, shown, and clearable — never echoed",
      `no instance encryption key on this install (${enc.hint ?? "encryption.ok=false"}) — pasted keys cannot be stored`,
    )
  }
  const bogus = `smoke-not-a-real-key-${Date.now()}`
  const put = await api("/v1/setup/provider-keys/heygen", { method: "PUT", token: ctx.token, body: { value: bogus } })
  if (put.status === 409 && put.json?.error?.code === "managed_by_env") {
    assert(/HEYGEN_API_KEY/.test(put.json.error.message), "managed_by_env must name the variable")
    return "heygen is managed by the environment here — write refused honestly (env wins)"
  }
  assert(put.status === 200, `PUT expected 200, got ${put.status}: ${JSON.stringify(put.json).slice(0, 200)}`)
  assert(put.json?.set === true && put.json?.source === "app", `PUT answered ${JSON.stringify(put.json)}`)
  assert(!put.text.includes(bogus), "PUT response echoed the key")

  const list = await api("/v1/setup/provider-keys", { token: ctx.token })
  const row = (list.json?.providers ?? []).find((p) => p.id === "heygen")
  assert(row?.set === true && row?.source === "app", `list shows ${JSON.stringify(row)}`)
  assert(!list.text.includes(bogus), "list echoed the key")
  const status = await api("/v1/setup/status")
  assert(status.json?.checks?.providers?.keys?.heygen === true, "setup/status tile did not light")
  assert(status.json?.checks?.providers?.sources?.heygen === "app", "setup/status source is not app")
  assert(!status.text.includes(bogus), "setup/status echoed the key")

  const del = await api("/v1/setup/provider-keys/heygen", { method: "DELETE", token: ctx.token })
  assert(del.status === 200 && del.json?.set === false, `DELETE answered ${del.status} ${JSON.stringify(del.json)}`)
  const after = await api("/v1/setup/status")
  assert(after.json?.checks?.providers?.keys?.heygen === false, "tile still lit after DELETE")
  return "PUT -> set (app) on provider-keys + setup/status -> DELETE -> missing; value never echoed"
})

await check("billing routes are absent on an edition with no billing", async () => {
  // /v1/billing/plans is a PUBLIC route on Cloud, so its 404 here is a clean
  // registered-vs-absent signal: nothing on sale, not a credential refusal.
  const probes = ["/v1/credits/balance", "/v1/billing/subscription", "/v1/billing/plans", "/v1/admin/users", "/v1/admin/lanes/config"]
  const answered = []
  for (const path of probes) {
    const { status } = await api(path, { token: ctx.token })
    if (status !== 404) answered.push(`${path} -> ${status}`)
  }
  assert(answered.length === 0, `ee routes registered in community: ${answered.join(", ")}`)
  return `${probes.length} ee routes correctly 404`
})

await check("billing surface is 'none' on the keyless community install (no Cost tab)", async () => {
  // Public route (deployment config, no per-user data) — answers tokenless.
  const { status, json } = await api("/v1/billing/surface")
  assert(status === 200, `expected 200, got ${status}`)
  assert(json?.data?.providerId === "none", `billing surface should be 'none' on community, got ${json?.data?.providerId}`)
  assert(json?.data?.mountCostTab === false, "community must not mount the Cost tab")
  return "surface providerId 'none', mountCostTab false, answered tokenless"
})

await check("concurrency lanes report the env sizes and are not enforced on a fresh install", async () => {
  // GET /v1/me/lanes is a core route: community has no plans, so every line is
  // sized by the LANE_*_PER_USER defaults, and limits cannot be turned on in
  // this release. No workspaces and no deployment payer here: one line, the
  // caller's own.
  const { status, json, text } = await api("/v1/me/lanes", { token: ctx.token })
  assert(status === 200, `expected 200, got ${status}: ${text.slice(0, 200)}`)
  const data = json?.data
  assert(data?.enforced === false, `expected enforced=false, got ${JSON.stringify(data?.enforced)}`)
  const lines = data?.lines ?? []
  assert(lines.length === 1, `expected exactly the personal line, got ${JSON.stringify(lines)}`)
  assert(typeof lines[0].payer === "string" && lines[0].payer.startsWith("user:"), `expected a personal line, got ${JSON.stringify(lines[0].payer)}`)
  assert(lines[0].current === true, `expected the personal line to be the current one, got current=${JSON.stringify(lines[0].current)}`)
  const want = { provider: 12, llm: 24, local: 24, run: 12 }
  const got = lines[0].sizes ?? {}
  for (const [lane, size] of Object.entries(want)) {
    assert(got[lane] === size, `lane ${lane}: expected ${size}, got ${JSON.stringify(got[lane])} (sizes ${JSON.stringify(got)})`)
  }
  assert(Object.keys(got).length === Object.keys(want).length, `unexpected lanes in ${JSON.stringify(got)}`)
  return "one personal line {provider 12, llm 24, local 24, run 12}, enforced=false"
})

await check("discovery does not advertise nodes this edition cannot run", async () => {
  const cloudOnly = readCloudOnlyNodeTypes()
  if (!cloudOnly) {
    return skip("discovery does not advertise nodes this edition cannot run", "cloud-only list not readable from disk")
  }
  const { status, json } = await api("/v1/nodes")
  assert(status === 200, `expected 200, got ${status}`)
  const types = new Set((json?.data ?? []).map((n) => n.type))
  assert(types.size > 0, "/v1/nodes returned an empty catalog")
  const advertised = [...cloudOnly].filter((t) => types.has(t))
  assert(advertised.length === 0, `cloud-only nodes advertised: ${advertised.join(", ")}`)
  // …and prices nothing: there is no credit system here, so a descriptor that
  // says "costs N credits" is a lie the SDK/CLI/MCP would build on (#646).
  const priced = (json?.data ?? []).filter((n) => n && n.creditCost !== undefined && n.creditCost !== null)
  assert(priced.length === 0, `community discovery advertises creditCost on ${priced.length} node(s): ${priced.slice(0, 5).map((n) => n.type).join(", ")}`)
  return `${types.size} nodes, none of the ${cloudOnly.size} cloud-only types, no creditCost`
})

await check("discovery offers no house model without the deployment's service", async () => {
  // A house model (a catalog entry offered under the deployment's own label,
  // `ownLabel`, docs/design/house-models.md) runs only where a private plugin
  // serves it; a community install has none, so it must list none. Such a
  // model names no maker, so "every listed model names its maker" holds
  // whichever house models the catalog carries, without a list in this file.
  const { status, json } = await api("/v1/models")
  assert(status === 200, `GET /v1/models expected 200, got ${status}`)
  const models = (json?.sections ?? []).flatMap((s) => (s?.families ?? []).flatMap((f) => f?.models ?? []))
  assert(models.length > 0, "/v1/models listed no model")
  const unmade = models.filter((m) => !m?.maker?.id).map((m) => m?.id)
  assert(unmade.length === 0, `community lists a model with no maker (a house model it cannot serve?): ${unmade.join(", ")}`)
  return `${models.length} models, each with its maker`
})

await check("discovery offers no route-only model", async () => {
  // A model served only by a route (`routeOnly`, docs/design/alternate-routes.md)
  // runs only where the deployment's route service serves it; a community
  // install loads no plugin, so it must list none. Read from the catalog's
  // source rather than a list in this file, as the cloud-only nodes are.
  const catalog = readRouteOnlyModelIds()
  if (!catalog) return skip("discovery offers no route-only model", "model catalog not readable from disk")
  const { status, json } = await api("/v1/models")
  assert(status === 200, `GET /v1/models expected 200, got ${status}`)
  const ids = new Set((json?.sections ?? []).flatMap((s) => (s?.families ?? []).flatMap((f) => (f?.models ?? []).map((m) => m?.id))))
  assert(ids.size > 0, "/v1/models listed no model")
  const listed = [...catalog.routeOnly].filter((id) => ids.has(id))
  assert(listed.length === 0, `community lists a route-only model it cannot serve: ${listed.join(", ")}`)
  return `${ids.size} models listed, none of the catalog's ${catalog.routeOnly.size} route-only model(s) (of ${catalog.entries} entries read)`
})

/**
 * The ids the model catalog marks `routeOnly: true`, read from its source:
 * every entry is a `"<id>": {` line at two spaces' indent, and its flag a line
 * of its own inside the entry. Null when the file cannot be read or reads as
 * too few entries to be the catalog (a layout change), so the check skips
 * rather than passes on nothing.
 */
function readRouteOnlyModelIds() {
  try {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../packages/shared/src/model-catalog.ts"),
      "utf8",
    )
    const starts = [...source.matchAll(/^  "([^"]+)": \{$/gm)]
    if (starts.length < 50) return null
    const routeOnly = new Set()
    for (const [i, m] of starts.entries()) {
      const body = source.slice(m.index, starts[i + 1]?.index ?? source.length)
      if (/^\s+routeOnly: true,?$/m.test(body)) routeOnly.add(m[1])
    }
    return { routeOnly, entries: starts.length }
  } catch {
    return null
  }
}

/**
 * Read the cloud-only set from the frontend module rather than hardcoding it —
 * a list copied into this file would drift the first time a node is gated, and
 * the drift would look like a passing test.
 */
function readCloudOnlyNodeTypes() {
  try {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../frontend/src/lib/cloud-only-nodes.ts"),
      "utf8",
    )
    const block = source.match(/CLOUD_ONLY_NODE_TYPES[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/)
    if (!block) return null
    const withoutComments = block[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")
    const types = new Set([...withoutComments.matchAll(/"([^"]+)"/g)].map((m) => m[1]))
    return types.size > 0 ? types : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Scene3D: Basic stays, Pro is absent — and every surface says so identically
//
// Community has no credit system and no private engine, so the host predicate
// `scene3DProAvailable()` is false here by construction. Discovery, the
// per-type descriptor, the capabilities document and the run route all read
// THAT predicate, which is exactly why they can be asserted together: a
// deployment where they disagree is one where an agent finds the node, builds a
// call from its descriptor, and learns the truth only after a paid run has been
// attempted.
//
// The failure this section exists to make impossible is the tempting one — a
// Pro request quietly served by the cheap Basic lane. That would look like a
// success to every caller while billing an operation nobody asked for, so the
// refusal is asserted as an EXACT status and an EXACT code, with no job handle
// and no quote attached.
// ---------------------------------------------------------------------------

/** The engine-gated node, and the Basic lane community keeps. */
const PRO_3D_NODE_TYPE = "pro-3d-render"
const BASIC_3D_NODE_TYPES = ["generate-3d-scene", "edit-3d-scene"]

/** Well-formed on purpose: a body the schema would reject could be refused for
 *  the wrong reason and the check would still look green. */
const PRO_3D_SOURCE = { kind: "prompt", prompt: "community smoke: a red suitcase on a wooden table" }

async function nodeTypes() {
  const { status, json } = await api("/v1/nodes")
  assert(status === 200, `GET /v1/nodes expected 200, got ${status}`)
  const types = new Set((json?.data ?? []).map((n) => n?.type))
  assert(types.size > 0, "/v1/nodes returned an empty catalog")
  return types
}

await check("discovery omits 3D Render Pro where no engine can run it", async () => {
  const types = await nodeTypes()
  assert(
    !types.has(PRO_3D_NODE_TYPE),
    `/v1/nodes advertises ${PRO_3D_NODE_TYPE} on an install with no engine that implements it — docs/nodes/composition/pro-3d-render.md promises the type is omitted entirely`,
  )
  // Not describable either. An agent that hardcodes the type (or reads a
  // workflow that already contains it) must get a flat 404 rather than a
  // descriptor complete with the input schema it would build a call from.
  const describe = await api(`/v1/nodes/${PRO_3D_NODE_TYPE}`, { token: ctx.token })
  assert(describe.status === 404, `GET /v1/nodes/${PRO_3D_NODE_TYPE} expected 404, got ${describe.status}`)
  assert(
    describe.json?.error?.code === "not_found",
    `expected error.code "not_found", got ${JSON.stringify(describe.json?.error?.code)}`,
  )
  return `${PRO_3D_NODE_TYPE} absent from the catalog and 404 on describe`
})

await check("Edit Plan is a Nodaro-exclusive: omitted from discovery, run refused 503 until connected", async () => {
  // edit-plan (podcast editing) is Nodaro-EXCLUSIVE (relayed): discovery must
  // omit it on a keyless/unconnected install (it saves everywhere but gates on
  // the nodaro.ai connection, not the edition).
  const types = await nodeTypes()
  assert(
    !types.has("edit-plan"),
    "/v1/nodes advertises edit-plan on a keyless/unconnected install — it is Nodaro-EXCLUSIVE (relayed) and must be omitted until nodaro.ai is connected",
  )
  // The relay shim route IS registered off-cloud, so a run is refused 503
  // nodaro_connection_required — an HONEST refusal, never a 404 / hang / raw
  // vendor error. requireConnection runs before body validation, so a
  // well-formed minimal body still reaches the connection refusal.
  const run = await api("/v1/edit-plan", {
    method: "POST",
    token: ctx.token,
    headers: { "idempotency-key": `community-smoke-edit-plan-${Date.now()}` },
    body: { mode: "tighten", transcript: { version: 1, words: [] }, sources: [{ url: "https://example.com/a.mp4" }] },
  })
  assert(run.status === 503, `POST /v1/edit-plan expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
  assert(
    run.json?.error?.code === "nodaro_connection_required",
    `expected error.code "nodaro_connection_required", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`,
  )
  assert(
    run.json?.jobId === undefined && run.json?.id === undefined,
    `the refusal carried a job handle — a keyless edit-plan must not enqueue: ${run.text.slice(0, 200)}`,
  )
  assertRenderable(run.json?.error?.message, "edit-plan refusal")
  return "edit-plan absent from discovery + POST refused 503 nodaro_connection_required"
})

// The podcast use-case nodes (Tighten Episode, Chapters, Trailer, Clip Pack, Speaker Layout) each build and run a
// chain whose planning step is Nodaro-EXCLUSIVE. Unconnected, discovery omits
// them and a run is refused 503 nodaro_connection_required BEFORE its wrapper
// job, its fee hold or any inner job exists — and before the recording is
// fetched, so the example.com URL below is never read.
// A node that takes several recordings (Tighten Episode, Trailer, Clip Pack, Speaker Layout) is asked twice: its
// one-recording body and its multicam body (two recordings + a Master audio).
// Speaker Map, which several recordings need, is keyless and offered on a
// community install, so the multicam body must be refused the same way: 503
// before any job — not a 403 (Speaker Map withheld) and never a job.
const MULTICAM_BODY = { mediaUrls: ["https://example.com/cam-a.mp4", "https://example.com/cam-b.mp4"], masterAudioUrl: "https://example.com/master.wav" }
for (const [type, label, multicam] of [
  ["tighten-episode", "Tighten Episode", true],
  ["episode-chapters", "Chapters", false],
  ["episode-trailer", "Trailer", true],
  ["clip-pack", "Clip Pack", true],
  ["speaker-layout", "Speaker Layout", true],
]) {
  const name = `${label} on an unconnected install: hidden from discovery, refused 503 before any job`
  await check(name, async () => {
    if (ctx.connected) {
      return skip(name, "this install is connected to nodaro.ai — the refusal applies only unconnected")
    }
    const types = await nodeTypes()
    assert(
      !types.has(type),
      `/v1/nodes advertises ${type} on an unconnected install — its planning step is Nodaro-EXCLUSIVE, so it must be omitted until nodaro.ai is connected`,
    )
    const before = await api("/v1/jobs?limit=100", { token: ctx.token })
    assert(before.status === 200, `GET /v1/jobs expected 200, got ${before.status}: ${before.text.slice(0, 200)}`)
    const seen = new Set((before.json?.data ?? []).map((j) => j?.id))
    const bodies = [["one recording", { mediaUrls: ["https://example.com/episode.mp4"] }], ...(multicam ? [["several recordings + Master audio", MULTICAM_BODY]] : [])]
    for (const [what, body] of bodies) {
      const run = await api(`/v1/${type}`, {
        method: "POST",
        token: ctx.token,
        headers: { "idempotency-key": `community-smoke-${type}-${Date.now()}` },
        body,
      })
      assert(run.status === 503, `POST /v1/${type} (${what}) expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
      assert(
        run.json?.error?.code === "nodaro_connection_required",
        `${what}: expected error.code "nodaro_connection_required", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`,
      )
      assert(
        run.json?.jobId === undefined && run.json?.id === undefined,
        `the refusal carried a job handle — a refused ${type} (${what}) must create nothing: ${run.text.slice(0, 200)}`,
      )
      assertActionable(run.json?.error?.message, `${type} refusal (${what})`)
    }
    // No row either: a job created and then refused would not carry a handle
    // but would still show up here (the newest jobs come first).
    const after = await api("/v1/jobs?limit=100", { token: ctx.token })
    assert(after.status === 200, `GET /v1/jobs expected 200, got ${after.status}: ${after.text.slice(0, 200)}`)
    const created = (after.json?.data ?? []).filter((j) => !seen.has(j?.id))
    assert(
      created.length === 0,
      `a refused ${type} created ${created.length} job(s): ${created.map((j) => `${j?.id} (${j?.input_data?.type ?? "?"})`).join(", ")}`,
    )
    return `${type} absent from discovery + POST refused 503 nodaro_connection_required${multicam ? " (one recording and several + Master audio)" : ""}; no job created`
  })
}

await check("Camera Switch is a Nodaro-exclusive: omitted from discovery, run refused 503 until connected", async () => {
  // camera-switch (podcast multicam) is Nodaro-EXCLUSIVE (relayed) like
  // edit-plan: absent from discovery on an unconnected install, and a run is
  // refused 503 nodaro_connection_required (requireConnection runs before the
  // body checks), never a 404 / hang / raw vendor error.
  const types = await nodeTypes()
  assert(
    !types.has("camera-switch"),
    "/v1/nodes advertises camera-switch on a keyless/unconnected install — it is Nodaro-EXCLUSIVE (relayed) and must be omitted until nodaro.ai is connected",
  )
  const run = await api("/v1/camera-switch", {
    method: "POST",
    token: ctx.token,
    headers: { "idempotency-key": `community-smoke-camera-switch-${Date.now()}` },
    body: {
      edl: { version: 1, clock: "master", sources: [{ id: "a", url: "https://example.com/a.mp4", kind: "video" }], segments: [{ id: "s", inMs: 0, outMs: 1000, video: "a" }] },
      transcript: { version: 1, words: [{ text: "hi", startMs: 0, endMs: 400, speaker: "speaker_0" }] },
    },
  })
  assert(run.status === 503, `POST /v1/camera-switch expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
  assert(
    run.json?.error?.code === "nodaro_connection_required",
    `expected error.code "nodaro_connection_required", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`,
  )
  assert(
    run.json?.jobId === undefined && run.json?.id === undefined,
    `the refusal carried a job handle — a keyless camera-switch must not enqueue: ${run.text.slice(0, 200)}`,
  )
  assertRenderable(run.json?.error?.message, "camera-switch refusal")
  return "camera-switch absent from discovery + POST refused 503 nodaro_connection_required"
})

await check("Speaker Frames is a Nodaro-exclusive: omitted from discovery, run refused 503 until connected", async () => {
  // speaker-frames (face tracks per camera) is Nodaro-EXCLUSIVE (relayed) like
  // camera-switch: absent from discovery on an unconnected install, and a run
  // is refused 503 nodaro_connection_required (requireConnection runs before
  // the body checks), never a 404 / hang / raw vendor error.
  const types = await nodeTypes()
  assert(
    !types.has("speaker-frames"),
    "/v1/nodes advertises speaker-frames on a keyless/unconnected install — it is Nodaro-EXCLUSIVE (relayed) and must be omitted until nodaro.ai is connected",
  )
  const run = await api("/v1/speaker-frames", {
    method: "POST",
    token: ctx.token,
    headers: { "idempotency-key": `community-smoke-speaker-frames-${Date.now()}` },
    body: {
      edl: { version: 1, clock: "master", sources: [{ id: "a", url: "https://example.com/a.mp4", kind: "video" }], segments: [{ id: "s", inMs: 0, outMs: 1000, video: "a" }] },
    },
  })
  assert(run.status === 503, `POST /v1/speaker-frames expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
  assert(
    run.json?.error?.code === "nodaro_connection_required",
    `expected error.code "nodaro_connection_required", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`,
  )
  assert(
    run.json?.jobId === undefined && run.json?.id === undefined,
    `the refusal carried a job handle — a keyless speaker-frames must not enqueue: ${run.text.slice(0, 200)}`,
  )
  assertRenderable(run.json?.error?.message, "speaker-frames refusal")
  return "speaker-frames absent from discovery + POST refused 503 nodaro_connection_required"
})

await check("Read Competitor is Cloud-only: a run is refused 503 not_available, never a 404 or a hang", async () => {
  // Competitors are served by the Cloud plugin, which a community install does
  // not load; discovery already omits the node (the cloud-only list above). The
  // route itself is core, so a direct call must say the feature is not here.
  const run = await api("/v1/competitor-read", {
    method: "POST",
    token: ctx.token,
    body: { competitorId: "00000000-0000-4000-8000-000000000001" },
  })
  assert(run.status === 503, `POST /v1/competitor-read expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
  assert(run.json?.error?.code === "not_available", `expected error.code "not_available", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`)
  return "503 not_available"
})

await check("the Basic 3D scene nodes stay available on community", async () => {
  // Basic is NOT engine-gated: it is LLM authoring plus the platform's own
  // Three.js renderer, so a keyless install still lists it and refuses it later
  // for the missing LLM key, like every other node. Dropping it alongside Pro
  // would be the over-correction.
  const types = await nodeTypes()
  const missing = BASIC_3D_NODE_TYPES.filter((t) => !types.has(t))
  assert(missing.length === 0, `community keeps the Basic 3D lane, but /v1/nodes omits: ${missing.join(", ")}`)
  const describe = await api(`/v1/nodes/${BASIC_3D_NODE_TYPES[0]}`, { token: ctx.token })
  assert(describe.status === 200, `GET /v1/nodes/${BASIC_3D_NODE_TYPES[0]} expected 200, got ${describe.status}`)
  assert(
    describe.json?.data?.type === BASIC_3D_NODE_TYPES[0],
    `descriptor is not ${BASIC_3D_NODE_TYPES[0]}: ${JSON.stringify(describe.json?.data?.type)}`,
  )
  return `${BASIC_3D_NODE_TYPES.join(" + ")} listed and describable`
})

await check("a 3D Render Pro run is refused 503 SCENE_CAPABILITY_UNAVAILABLE, never a Basic fallback", async () => {
  const run = await api("/v1/pro-3d-render", {
    method: "POST",
    token: ctx.token,
    headers: { "idempotency-key": `community-smoke-${Date.now()}` },
    body: { source: PRO_3D_SOURCE, quoteId: "community-smoke-quote" },
  })
  assert(run.status === 503, `POST /v1/pro-3d-render expected 503, got ${run.status}: ${run.text.slice(0, 300)}`)
  assert(
    run.json?.error?.code === "SCENE_CAPABILITY_UNAVAILABLE",
    `expected error.code "SCENE_CAPABILITY_UNAVAILABLE", got ${JSON.stringify(run.json?.error?.code)}: ${run.text.slice(0, 300)}`,
  )
  // The fallback tell. Basic answers a `jobId` when it accepts and
  // `provider_unavailable` when it cannot — either one HERE would mean the Pro
  // request had become a different, cheaper operation.
  assert(
    run.json?.jobId === undefined && run.json?.id === undefined,
    `the refusal carried a job handle — the Pro request was served by another lane: ${run.text.slice(0, 200)}`,
  )
  assertRenderable(run.json?.error?.message, "pro-3d-render refusal")

  // The quote endpoint is the only thing that can mint the `quoteId` a run
  // requires, so it has to refuse too: a client holding a price here would be
  // holding a ticket for an operation this install can never perform.
  const quote = await api("/v1/pro-3d-render/quote", {
    method: "POST",
    token: ctx.token,
    body: { source: PRO_3D_SOURCE },
  })
  assert(
    quote.status === 503,
    `POST /v1/pro-3d-render/quote expected 503, got ${quote.status}: ${quote.text.slice(0, 300)}`,
  )
  assert(
    quote.json?.error?.code === "SCENE_CAPABILITY_UNAVAILABLE",
    `expected error.code "SCENE_CAPABILITY_UNAVAILABLE", got ${JSON.stringify(quote.json?.error?.code)}: ${quote.text.slice(0, 300)}`,
  )
  assert(quote.json?.quoteId === undefined, `the quote refusal minted a quote: ${quote.text.slice(0, 200)}`)
  return "run and quote both 503 SCENE_CAPABILITY_UNAVAILABLE — no job, no quote"
})

await check("the 3D capabilities document reports Pro unavailable and no authoring engine", async () => {
  const { status, json } = await api("/v1/3d-scene/capabilities", { token: ctx.token })
  assert(status === 200, `GET /v1/3d-scene/capabilities expected 200, got ${status}`)
  assert(
    json?.basic?.available === true,
    `basic.available must stay true on community, got ${JSON.stringify(json?.basic?.available)}`,
  )
  // `advanced` IS the installed-authoring-engine document. `null` is the honest
  // "there is no blender-cloud engine here"; an object would mean a community
  // build had loaded a private engine.
  assert(json?.advanced === null, `expected advanced=null on community, got ${JSON.stringify(json?.advanced)}`)
  assert(json?.pro?.available === false, `expected pro.available=false, got ${JSON.stringify(json?.pro?.available)}`)
  // `pro.engines` is the control VOCABULARY a client may render, not a claim
  // that anything is installed — `available` is the gate, and the two are read
  // together. What must never appear in it is blender-local: that one needs
  // SCENE3D_LOCAL_ENABLED, which community does not set.
  const engines = Array.isArray(json?.pro?.engines) ? json.pro.engines : []
  assert(
    !engines.includes("blender-local"),
    `pro.engines offers blender-local without SCENE3D_LOCAL_ENABLED: ${JSON.stringify(engines)}`,
  )
  return "basic available, advanced null, pro.available false, no blender-local"
})

// ---------------------------------------------------------------------------
// Video Overlay: the local ffmpeg lane
//
// Rendered on the install itself — no provider key, no credits — so a keyless
// community install must run it end to end, refuse a bad timing before any
// job exists, and fail an unfetchable layer image with a message a node card
// can show. The fixtures are the repo's demo assets, uploaded through the app:
// the worker fetches the install's own storage, while a localhost URL is
// refused by design (SSRF guard), so hosting them on the probe would not work.
// ---------------------------------------------------------------------------

const OVERLAY_RENDER = "Video Overlay renders on a keyless install — no key, no credits"
const OVERLAY_REFUSAL = "Video Overlay refuses end ≤ start with a renderable 400"
const OVERLAY_UNREACHABLE = "a Video Overlay job whose image cannot be fetched fails with a renderable message"

/** Upload one of the repo's demo assets through POST /v1/upload; returns its stored URL. */
async function uploadDemoAsset(file, mime) {
  const bytes = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../frontend/public/demo-assets", file))
  const form = new FormData()
  form.append("file", new Blob([bytes], { type: mime }), file)
  const res = await fetch(`${BASE}/v1/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.token}` },
    body: form,
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  assert(res.status < 300, `uploading ${file} failed (${res.status}): ${text.slice(0, 200)}`)
  const url = json?.data?.url
  assert(typeof url === "string" && /^https?:\/\//.test(url), `uploading ${file} returned no url: ${text.slice(0, 200)}`)
  return url
}

/** Follow a job until it is completed / failed, or the wait budget runs out. */
async function waitForJob(jobId) {
  const deadline = Date.now() + JOB_TIMEOUT_MS
  let last = null
  while (Date.now() < deadline) {
    const { json } = await api(`/v1/jobs/${jobId}/status`, { token: ctx.token })
    last = json?.data
    if (last?.status === "failed" || last?.status === "completed") break
    await new Promise((r) => setTimeout(r, 2000))
  }
  return last
}

await check(OVERLAY_RENDER, async () => {
  const videoUrl = await uploadDemoAsset("scene-clip.mp4", "video/mp4")
  ctx.overlayBaseUrl = videoUrl
  const imageUrl = await uploadDemoAsset("scene-image.jpg", "image/jpeg")
  const submitted = await api("/v1/video-overlay", {
    method: "POST",
    token: ctx.token,
    body: { videoUrl, layers: [{ imageUrl, start: 0.5, end: 2.5, preset: "card" }] },
  })
  assert(submitted.status === 200, `POST /v1/video-overlay expected 200, got ${submitted.status}: ${submitted.text.slice(0, 300)}`)
  const jobId = submitted.json?.jobId
  assert(jobId, `no jobId in response: ${submitted.text.slice(0, 200)}`)
  const last = await waitForJob(jobId)
  assert(last?.status !== "failed", `job ${jobId} FAILED — the local lane needs no key: "${last?.error_message}"`)
  assert(last?.status === "completed", `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s`)
  const out = last?.output_data?.videoUrl
  assert(
    typeof out === "string" && /^https?:\/\//.test(out),
    `completed job has no output_data.videoUrl: ${JSON.stringify(last?.output_data).slice(0, 200)}`,
  )
  const media = await fetch(out)
  assert(media.ok, `result URL answered ${media.status}: ${out}`)
  const type = media.headers.get("content-type") ?? ""
  const bytes = (await media.arrayBuffer()).byteLength
  assert(type.startsWith("video/"), `result content-type is "${type}", not a video: ${out}`)
  assert(bytes > 1024, `result is ${bytes} bytes — too small to be a real video: ${out}`)
  return `completed, ${bytes}B ${type}`
})

await check(OVERLAY_REFUSAL, async () => {
  // Refused by the route before any fetch, so the URLs never need to exist.
  const res = await api("/v1/video-overlay", {
    method: "POST",
    token: ctx.token,
    body: {
      videoUrl: "https://example.com/overlay-smoke/base.mp4",
      layers: [{ imageUrl: "https://example.com/overlay-smoke/card.png", start: 3, end: 2 }],
    },
  })
  assert(res.status === 400, `POST /v1/video-overlay expected 400, got ${res.status}: ${res.text.slice(0, 300)}`)
  assert(
    res.json?.error?.code === "validation_error",
    `expected error.code "validation_error", got ${JSON.stringify(res.json?.error?.code)}`,
  )
  assert(res.json?.jobId === undefined, `the refusal carried a job handle: ${res.text.slice(0, 200)}`)
  assertRenderable(res.json?.error?.message, "video-overlay refusal")
  assert(/after start/.test(res.json.error.message), `the refusal does not name the rule: "${res.json.error.message}"`)
  return `400 — "${res.json.error.message}"`
})

// Speaker Map (a core, keyless node) takes 2–6 recordings: one is refused by
// the route's own validation — a 400 a node card can show, never a 500 and
// never a job. The URL never needs to exist (refused before any fetch).
const SPEAKER_MAP_REFUSAL = "Speaker Map refuses a single recording with a renderable 400, never a job"
await check(SPEAKER_MAP_REFUSAL, async () => {
  const res = await api("/v1/speaker-map", {
    method: "POST",
    token: ctx.token,
    body: {
      sources: [{ id: "cam", url: "https://example.com/speaker-map-smoke/cam.mp4" }],
      transcript: { version: 1, words: [{ text: "hi", startMs: 0, endMs: 400, speaker: "speaker_0" }] },
    },
  })
  assert(res.status === 400, `POST /v1/speaker-map expected 400, got ${res.status}: ${res.text.slice(0, 300)}`)
  assert(
    res.json?.error?.code === "validation_error",
    `expected error.code "validation_error", got ${JSON.stringify(res.json?.error?.code)}`,
  )
  assert(res.json?.jobId === undefined, `the refusal carried a job handle: ${res.text.slice(0, 200)}`)
  assertRenderable(res.json?.error?.message, "speaker-map refusal")
  return `400 — "${res.json.error.message}"`
})

await check(OVERLAY_UNREACHABLE, async () => {
  if (!ctx.overlayBaseUrl) {
    return skip(OVERLAY_UNREACHABLE, "no uploaded base video — the render check failed before its upload")
  }
  const submitted = await api("/v1/video-overlay", {
    method: "POST",
    token: ctx.token,
    // `.invalid` never resolves (RFC 2606): the route accepts it, the worker cannot fetch it.
    body: { videoUrl: ctx.overlayBaseUrl, layers: [{ imageUrl: "https://overlay-smoke.invalid/card.png", start: 0 }] },
  })
  assert(submitted.status === 200, `POST /v1/video-overlay expected 200, got ${submitted.status}: ${submitted.text.slice(0, 300)}`)
  const jobId = submitted.json?.jobId
  assert(jobId, `no jobId in response: ${submitted.text.slice(0, 200)}`)
  const last = await waitForJob(jobId)
  assert(
    last?.status === "failed",
    `job ${jobId} is "${last?.status}" — an unfetchable layer image must fail the job, never render without it or strand`,
  )
  assertRenderable(last.error_message, "video-overlay unfetchable-image error_message")
  assert(/could not be fetched/.test(last.error_message), `the message does not say what failed: "${last.error_message}"`)
  return `failed with: "${last.error_message}"`
})

// ---------------------------------------------------------------------------
// Video Depth: a fal / Replicate lane priced by the clip's length
//
// The route measures the clip BEFORE anything is created, so a keyless install
// owes one of two honest answers for the repo's demo clip: a 400
// `video_unreadable` with no job (the measurement cannot read the clip — on the
// stock compose the install's own storage is a localhost URL, which the probe's
// address guard refuses), or a job that fails with a message naming FAL_KEY.
// Never a 500, a hang, or a raw vendor error. There is no relay for this lane,
// so a completed job on a keyless install is a contract violation.
// ---------------------------------------------------------------------------

const DEPTH_KEYLESS = "a keyless Video Depth is refused before any job, or its job fails naming FAL_KEY"

await check(DEPTH_KEYLESS, async () => {
  if (ctx.keys.fal) return skip(DEPTH_KEYLESS, "install has its own fal.ai key")
  const videoUrl = ctx.overlayBaseUrl ?? (await uploadDemoAsset("scene-clip.mp4", "video/mp4"))
  const submitted = await api("/v1/video-depth", { method: "POST", token: ctx.token, body: { videoUrl } })
  assert(submitted.status !== 500, `route 500'd: ${submitted.text.slice(0, 300)}`)
  if (submitted.status === 400) {
    assert(
      submitted.json?.error?.code === "video_unreadable",
      `expected error.code "video_unreadable", got ${JSON.stringify(submitted.json?.error?.code)}: ${submitted.text.slice(0, 300)}`,
    )
    assert(submitted.json?.jobId === undefined, `the refusal carried a job handle: ${submitted.text.slice(0, 200)}`)
    assertRenderable(submitted.json?.error?.message, "video-depth refusal")
    return `refused before any job: 400 video_unreadable — "${submitted.json.error.message}"`
  }
  assert(submitted.status === 200, `POST /v1/video-depth expected 200 or 400, got ${submitted.status}: ${submitted.text.slice(0, 300)}`)
  const jobId = submitted.json?.jobId
  assert(jobId, `no jobId in response: ${submitted.text.slice(0, 200)}`)
  const last = await waitForJob(jobId)
  assert(
    last?.status === "failed",
    `job ${jobId} is "${last?.status}" after ${JOB_TIMEOUT_MS / 1000}s — a keyless install must fail it, not strand or complete it`,
  )
  assertActionable(last.error_message, "keyless video-depth error_message")
  assert(/FAL_KEY/.test(last.error_message), `the message does not name FAL_KEY: "${last.error_message}"`)
  // No nodaro.ai relay serves video-depth, so connecting cannot fix this run.
  assert(
    !/which covers it/.test(last.error_message),
    `the message offers the nodaro.ai connection, which cannot run Video Depth: "${last.error_message}"`,
  )
  return `job failed with: "${last.error_message}"`
})

// ---------------------------------------------------------------------------

const failed = results.filter((r) => r.status === "fail")
const skipped = results.filter((r) => r.status === "skip")
console.log(
  `\n${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped — ${BASE}`,
)
if (failed.length > 0) {
  console.log("\nFailed contracts:")
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`)
  process.exit(1)
}
