/**
 * The holds of an agent-started Edit with AI run's jobs, bound to the run's
 * quoted parts as this server priced them (`run-pricing.ts`): what makes a job
 * one of the run's for the charge cap (`ee/billing/agent-run-cap.ts`).
 *
 * A job's hold is claimed for the run BEFORE it is reserved, in one Lua step:
 *  - the session is paired and inside its lifetime, and the run is one of its
 *    runs, the same account's, going (started and not ended);
 *  - the hold is more than nothing (a hold of nothing is never claimed: this
 *    server cannot show that no route of a run holds nothing and settles above
 *    it);
 *  - its route can be one of the parts the run's quote lists
 *    (`runPartsOfRoute`), the part's entry admits the hold's charge id (a model
 *    call's part names the one model it was priced for), and the part still has
 *    room for the hold: the holds claimed under a part never add up to more
 *    than the server's price of it (a quote lists a part once), so a part
 *    is used no more than its plan has it, in credits (the quote prices what a
 *    part costs, not how many jobs make it: b-roll is one picture per moment);
 *  - the holds claimed for the run never add up to more than what is debited
 *    for it against the person's limit (`reserved`: the quoted total, plus what
 *    an agent's yes to its question added, which only the `extra` part may
 *    take, on a route whose hold is its price).
 * A side hold a job of the run reserves beside its own hold (a model call it
 * makes from a worker) is claimed the same way, under its job's part
 * (`mode: beside`), with the same room checks; it does NOT need the run or the
 * session still going: a job admitted under the run may finish its work after
 * the run was interrupted or the session ended, within what the run was
 * quoted (decided 2026-12-13). Once the run's charge was settled
 * (`run-settle.ts`) nothing more is claimed for it. Two claims at once cannot
 * both take the last of a part or of the run: each checks and counts in the
 * same step. A claim is kept per job (or side hold), so a reservation made
 * again for the same job is answered `replayed` (first, whatever happened to
 * the run since) and counted once; the usage log that holds it is attached
 * once reserved, so a claim whose hold was refunded can be found and given
 * back (`release`), and one whose hold was committed below it kept at its
 * charge (`shrink`). Only the request that made a claim gives it back on its
 * error path, and never one named on a hold that stands.
 *
 * The script reads the run store's own fields (`run-scripts.ts`): a run's
 * `r:<runId>:state`, `r:<runId>:meta` (its quote's priced parts and total, and
 * who started it), `r:<runId>:reserved` (what is debited for it now) and
 * `r:<runId>:settled`.
 *
 * The claims live in one hash beside the session's runs (`<runs key>:claims`),
 * kept as long as the session's runs are (a run read after its session ended
 * still reads its charge from them). Its fields, per run:
 *   <runId>:t                     the holds claimed for the run
 *   <runId>:p:<part>              the holds claimed under a part
 *   <runId>:c:<claimKey>          "<part>|<credits>|<usageLogId or ''>|<job or ''>":
 *                                 one claim (the job: what a side hold or a
 *                                 step is beside)
 *   <runId>:v                     the claims' version: moved by every claim,
 *                                 attach, release and shrink, so a give-back
 *                                 read before one of them changes nothing;
 *                                 mirrored in the runs hash (`r:<runId>:cv`) in
 *                                 the same step, so a lost claims hash is never
 *                                 read as a run that claimed nothing
 */
import { createHash } from "node:crypto"
import { EditorAgentStoreError } from "./errors.js"
import { RUN_ID_PATTERN, SESSION_ID_PATTERN, editorAgentNamespace, keysFor } from "./keys.js"
import { EXTRA_PART, runPartsOfRoute } from "./run-parts.js"
import type { RunState } from "./run-store.js"
import type { EditorAgentRedis } from "./sessions.js"
import { editorAgentRedis } from "./store-client.js"

/** The claim key of a side hold of `jobId` under its key: one claim per side hold, found again from the hold itself. */
export function sideClaimKey(jobId: string, holdKey: string): string {
  return `s-${createHash("sha256").update(`${jobId}:${holdKey}`).digest("hex").slice(0, 48)}`
}

/** The states of a run that is going: its jobs are the run's. Waiting for the person, or ended, it starts none. */
export const LIVE_RUN_STATES: ReadonlySet<RunState> = new Set<RunState>(["starting", "reading", "listening", "working", "awaiting_answer"])

/**
 * One claim's value, read and written the same way by every script:
 * "<part>|<credits>|<usageLogId or ''>|<the job a side hold or step is beside, or ''>".
 */
const CLAIM_VALUE_LUA = `
local function parse(v)
  local fields = {}
  for field in string.gmatch(v .. '|', '([^|]*)|') do fields[#fields + 1] = field end
  return fields[1] or '', tonumber(fields[2] or '') or 0, fields[3] or '', fields[4] or ''
end
local function pack(part, credits, log, job) return part .. '|' .. credits .. '|' .. log .. '|' .. job end
-- Every change to a run's claims moves their version in the claims hash AND its mirror in the runs hash (in the same
-- step): a claims hash lost while the run's record stands (an eviction) never reads as "no claims" to a give-back.
local function moved(claimsKey, runsKey, rid)
  redis.call('HINCRBY', claimsKey, rid .. ':v', 1)
  -- Never makes a runs hash that is gone (it would live without an expiry).
  if redis.call('EXISTS', runsKey) == 1 then redis.call('HINCRBY', runsKey, 'r:' .. rid .. ':cv', 1) end
end
`

/**
 * KEYS: session, runs, claims. ARGV: now (ms), run id, user id, the hold's
 * credits, the claim key, the hold's charge id, the mode (`route` | `beside`),
 * then the part codes the job can be (`route`) or the claim key of the job the
 * hold is beside (`beside`). Answers {'claimed', part, credits},
 * {'replayed', part, credits}, or a refusal: {'session_closed'}, {'not_live'},
 * {'zero_hold'}, {'not_in_plan'}, {'part_spent'}, {'total_spent'}.
 */
export const RUN_CLAIM_SCRIPT = `${CLAIM_VALUE_LUA}
local rid = ARGV[2]
local function num(v) return tonumber(v or '') or 0 end
-- A claim made already for this job (a reservation made again) is answered as it is, FIRST: whatever has
-- happened to the run or the session since, the hold it counts stands, and is never refused or counted twice.
local claimField = rid .. ':c:' .. ARGV[5]
local prior = redis.call('HGET', KEYS[3], claimField)
if prior then
  local part, credits = parse(prior)
  return {'replayed', part, tostring(credits)}
end
local beside = ARGV[7] == 'beside'
local s = redis.call('HMGET', KEYS[1], 'state', 'expiresAt')
local left = (tonumber(s[2] or '') or 0) - tonumber(ARGV[1])
-- A job's own hold needs the session open and the run going. A side hold of a job admitted under the run does not:
-- the job's work may finish within the run's quoted room after the run or the session ended (its budget still holds).
if not beside and (s[1] ~= 'paired' or left <= 0) then return {'session_closed'} end
local LIVE = {${[...LIVE_RUN_STATES].map((state) => `${state} = true`).join(", ")}}
local state = redis.call('HGET', KEYS[2], 'r:' .. rid .. ':state')
local raw = redis.call('HGET', KEYS[2], 'r:' .. rid .. ':meta')
if not state or not raw then return {'not_live'} end
if not beside and not LIVE[state] then return {'not_live'} end
-- A run whose charge was settled (what it did not use given back to the limit) takes no more holds.
if redis.call('HGET', KEYS[2], 'r:' .. rid .. ':settled') then return {'not_live'} end
local ok, meta = pcall(cjson.decode, raw)
if not ok or type(meta) ~= 'table' or type(meta.by) ~= 'table' or meta.by.userId ~= ARGV[3] or type(meta.quote) ~= 'table' then return {'not_live'} end
local credits = tonumber(ARGV[4])
if not credits or credits <= 0 then return {'zero_hold'} end
local candidates = {}
if beside then
  local job = redis.call('HGET', KEYS[3], rid .. ':c:' .. ARGV[8])
  if not job then return {'not_in_plan'} end
  local part = parse(job)
  candidates[1] = part
else
  for i = 8, #ARGV do candidates[#candidates + 1] = ARGV[i] end
end
local quoted = {}
if type(meta.quote.parts) == 'table' then
  for _, p in ipairs(meta.quote.parts) do
    if type(p) == 'table' and type(p.part) == 'string' and p.part ~= '${EXTRA_PART}' and type(p.price) == 'table' then
      local admits = true
      if type(p.chargeIds) == 'table' then
        admits = false
        for _, id in ipairs(p.chargeIds) do if id == ARGV[6] then admits = true end end
      end
      if admits then quoted[p.part] = (quoted[p.part] or 0) + math.max(0, tonumber(p.credits) or 0) end
    end
  end
end
local reserved = num(redis.call('HGET', KEYS[2], 'r:' .. rid .. ':reserved'))
local extra = math.max(0, reserved - math.max(0, tonumber(meta.quote.total) or 0))
if extra > 0 then quoted['${EXTRA_PART}'] = extra end
local inPlan = false
local chosen = nil
for _, code in ipairs(candidates) do
  local budget = quoted[code]
  if budget ~= nil then
    inPlan = true
    if num(redis.call('HGET', KEYS[3], rid .. ':p:' .. code)) + credits <= budget then
      chosen = code
      break
    end
  end
end
if not inPlan then return {'not_in_plan'} end
if not chosen then return {'part_spent'} end
if num(redis.call('HGET', KEYS[3], rid .. ':t')) + credits > reserved then return {'total_spent'} end
redis.call('HINCRBY', KEYS[3], rid .. ':p:' .. chosen, credits)
redis.call('HINCRBY', KEYS[3], rid .. ':t', credits)
-- A side hold or a step names the job it is beside: its hold can be found through that job if its request dies
-- before the hold is named on the claim.
redis.call('HSET', KEYS[3], claimField, pack(chosen, credits, '', beside and ARGV[8] or ''))
moved(KEYS[3], KEYS[2], rid)
-- Kept as long as the session's record (an ended session's runs are read for the hour it is kept).
local ttl = redis.call('PTTL', KEYS[2])
local keepFor = math.max(math.floor(left), tonumber(ttl) or 0)
if keepFor > 0 then redis.call('PEXPIRE', KEYS[3], keepFor) end
return {'claimed', chosen, tostring(credits)}
`

/**
 * Names the usage log that holds a claim, once reserved. KEYS: claims, runs.
 * ARGV: run id, claim key, usage log id. Answers {'attached'} or {'none'}.
 */
export const RUN_ATTACH_SCRIPT = `${CLAIM_VALUE_LUA}
local field = ARGV[1] .. ':c:' .. ARGV[2]
local prior = redis.call('HGET', KEYS[1], field)
if not prior then return {'none'} end
local part, credits, _, job = parse(prior)
redis.call('HSET', KEYS[1], field, pack(part, credits, ARGV[3], job))
moved(KEYS[1], KEYS[2], ARGV[1])
return {'attached'}
`

/**
 * Gives one claim back: what it counted, read from the claim itself, once.
 * Only a claim no usage log is named on yet (its hold never stood), or one
 * whose named usage log is the one given (a hold its caller confirmed refunded,
 * or the hold this very request made and is releasing): a claim whose hold
 * stands is never freed by another request's error. KEYS: claims, runs. ARGV:
 * run id, claim key, the usage log the caller releases (or ''). Answers
 * {'released'}, {'held'} (named on another usage log: kept) or {'none'}.
 */
export const RUN_RELEASE_SCRIPT = `${CLAIM_VALUE_LUA}
local field = ARGV[1] .. ':c:' .. ARGV[2]
local prior = redis.call('HGET', KEYS[1], field)
if not prior then return {'none'} end
local part, credits, log = parse(prior)
if log ~= '' and log ~= ARGV[3] then return {'held'} end
redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':p:' .. part, -credits)
redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':t', -credits)
redis.call('HDEL', KEYS[1], field)
moved(KEYS[1], KEYS[2], ARGV[1])
return {'released'}
`

/**
 * Brings a claim down to what its hold was charged, once its usage log is
 * committed below the hold: the rest of its room goes back to its part and the
 * run. Never below the charge, never for another usage log than the claim's
 * (an unnamed claim is named with it), and once (a second call finds nothing to
 * take). KEYS: claims, runs. ARGV: run id, claim key, usage log id, the charge.
 * Answers {'shrunk', back}, {'kept'} or {'none'}.
 */
export const RUN_SHRINK_SCRIPT = `${CLAIM_VALUE_LUA}
local field = ARGV[1] .. ':c:' .. ARGV[2]
local prior = redis.call('HGET', KEYS[1], field)
if not prior then return {'none'} end
local part, credits, log, job = parse(prior)
if log ~= '' and log ~= ARGV[3] then return {'kept'} end
local charged = tonumber(ARGV[4])
if not charged or charged < 0 or charged >= credits then return {'kept'} end
local back = credits - charged
redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':p:' .. part, -back)
redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':t', -back)
redis.call('HSET', KEYS[1], field, pack(part, charged, ARGV[3], job))
moved(KEYS[1], KEYS[2], ARGV[1])
return {'shrunk', tostring(back)}
`

export type ClaimRefusal = "session_closed" | "not_live" | "zero_hold" | "not_in_plan" | "part_spent" | "total_spent" | "not_a_run_route"
export type ClaimResult = { claimed: true; part: string; credits: number; replayed: boolean } | { claimed: false; refused: ClaimRefusal }

export interface ClaimRequest {
  /** The account the run must be. */
  userId: string
  /** The hold, whole credits. */
  credits: number
  /** One claim per job (its id), or per side hold. */
  claimKey: string
  /** The charge id the hold is reserved under. */
  creditId: string
  /** A job's own hold: the route it was started on (`runPartsOfRoute`). */
  route?: string
  /** A side hold: the claim key of the job it is beside (its part is the job's). */
  besideKey?: string
}

/** A run's claims as read at once, and their version. */
export interface ClaimSnapshot {
  version: number
  claims: Array<{
    claimKey: string
    part: string
    credits: number
    /** The usage log that holds the claim; null while none is named. */
    usageLogId: string | null
    /** The job a side hold or a step is beside (a job's own claim: null). */
    besideJob: string | null
  }>
}

export interface RunClaims {
  claim(sessionId: string, runId: string, request: ClaimRequest): Promise<ClaimResult>
  /** Names the usage log that holds a claim; false when the claim is gone. */
  attach(sessionId: string, runId: string, claimKey: string, usageLogId: string): Promise<boolean>
  /**
   * Gives a claim back: one with no usage log named yet, or one named on
   * `usageLogId` (the hold the caller confirmed refunded, or the one it made
   * and is releasing). A claim named on another usage log is kept.
   */
  release(sessionId: string, runId: string, claimKey: string, usageLogId?: string): Promise<void>
  /** The run's claims whose usage log is named: to find those whose hold was refunded. */
  heldLogs(sessionId: string, runId: string): Promise<Array<{ claimKey: string; usageLogId: string }>>
  /** Brings a claim down to its hold's charge (`RUN_SHRINK_SCRIPT`): the room it gave back, 0 when none. */
  shrink(sessionId: string, runId: string, claimKey: string, usageLogId: string, charged: number): Promise<number>
  /** Every claim of the run, with the usage log named on it (null: none yet), and the claims' version (it moves on every change). */
  snapshot(sessionId: string, runId: string): Promise<ClaimSnapshot>
  /** The claims hash of a session (tests). */
  keyOf(sessionId: string): string
}

const REFUSALS: ReadonlySet<string> = new Set(["session_closed", "not_live", "zero_hold", "not_in_plan", "part_spent", "total_spent"])
const KEY = /^[A-Za-z0-9:_-]{1,128}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function createRunClaims(opts: { redis: () => Promise<EditorAgentRedis>; namespace: string; now?: () => number }): RunClaims {
  const keys = keysFor(opts.namespace)
  const now = opts.now ?? Date.now
  const keyOf = (sessionId: string) => `${keys.runs(sessionId)}:claims`
  const io = async <T>(work: (r: EditorAgentRedis) => Promise<T>): Promise<T> => {
    try {
      return await work(await opts.redis())
    } catch (err) {
      throw err instanceof EditorAgentStoreError ? err : new EditorAgentStoreError(err)
    }
  }
  const evalScript = (script: string, keyList: string[], argv: Array<string | number>): Promise<string[]> =>
    io(async (r) => {
      const reply = await r.eval(script, keyList.length, ...keyList, ...argv.map(String))
      return (Array.isArray(reply) ? reply : [reply]).map((v) => (typeof v === "string" ? v : String(v ?? "")))
    })
  const valid = (sessionId: string, runId: string, claimKey: string) => SESSION_ID_PATTERN.test(sessionId) && RUN_ID_PATTERN.test(runId) && KEY.test(claimKey)
  return {
    keyOf,
    async claim(sessionId, runId, request) {
      const parts = request.besideKey === undefined ? runPartsOfRoute(request.route ?? "") : []
      if (request.besideKey === undefined && parts.length === 0) return { claimed: false, refused: "not_a_run_route" }
      if (!valid(sessionId, runId, request.claimKey) || (request.besideKey !== undefined && !KEY.test(request.besideKey))) return { claimed: false, refused: "not_live" }
      if (!Number.isSafeInteger(request.credits) || request.credits < 0) return { claimed: false, refused: "zero_hold" }
      const mode = request.besideKey === undefined ? ["route", ...parts] : ["beside", request.besideKey]
      const [outcome, part, credits] = await evalScript(
        RUN_CLAIM_SCRIPT,
        [keys.session(sessionId), keys.runs(sessionId), keyOf(sessionId)],
        [now(), runId, request.userId, request.credits, request.claimKey, request.creditId, ...mode],
      )
      if (outcome === "claimed" || outcome === "replayed") return { claimed: true, part: part ?? "", credits: Number(credits ?? 0), replayed: outcome === "replayed" }
      return { claimed: false, refused: REFUSALS.has(outcome ?? "") ? (outcome as ClaimRefusal) : "not_live" }
    },
    async attach(sessionId, runId, claimKey, usageLogId) {
      if (!valid(sessionId, runId, claimKey) || !UUID.test(usageLogId)) return false
      const [outcome] = await evalScript(RUN_ATTACH_SCRIPT, [keyOf(sessionId), keys.runs(sessionId)], [runId, claimKey, usageLogId])
      return outcome === "attached"
    },
    async release(sessionId, runId, claimKey, usageLogId) {
      if (!valid(sessionId, runId, claimKey)) return
      await evalScript(RUN_RELEASE_SCRIPT, [keyOf(sessionId), keys.runs(sessionId)], [runId, claimKey, usageLogId && UUID.test(usageLogId) ? usageLogId : ""])
    },
    async shrink(sessionId, runId, claimKey, usageLogId, charged) {
      if (!valid(sessionId, runId, claimKey) || !UUID.test(usageLogId) || !Number.isSafeInteger(charged) || charged < 0) return 0
      const [outcome, back] = await evalScript(RUN_SHRINK_SCRIPT, [keyOf(sessionId), keys.runs(sessionId)], [runId, claimKey, usageLogId, charged])
      return outcome === "shrunk" ? Number(back ?? 0) : 0
    },
    async snapshot(sessionId, runId) {
      if (!SESSION_ID_PATTERN.test(sessionId) || !RUN_ID_PATTERN.test(runId)) return { version: 0, claims: [] }
      const all = await io((r) => r.hgetall(keyOf(sessionId)))
      const prefix = `${runId}:c:`
      const claims: ClaimSnapshot["claims"] = []
      for (const [field, value] of Object.entries(all ?? {})) {
        if (!field.startsWith(prefix)) continue
        const [part = "", credits = "0", usageLogId = "", besideJob = ""] = String(value).split("|")
        claims.push({
          claimKey: field.slice(prefix.length),
          part,
          credits: Number(credits) || 0,
          usageLogId: UUID.test(usageLogId) ? usageLogId : null,
          besideJob: UUID.test(besideJob) ? besideJob : null,
        })
      }
      return { version: Number(all?.[`${runId}:v`] ?? 0) || 0, claims }
    },
    async heldLogs(sessionId, runId) {
      if (!SESSION_ID_PATTERN.test(sessionId) || !RUN_ID_PATTERN.test(runId)) return []
      const all = await io((r) => r.hgetall(keyOf(sessionId)))
      const prefix = `${runId}:c:`
      const out: Array<{ claimKey: string; usageLogId: string }> = []
      for (const [field, value] of Object.entries(all ?? {})) {
        if (!field.startsWith(prefix)) continue
        const usageLogId = String(value).split("|")[2] ?? ""
        if (UUID.test(usageLogId)) out.push({ claimKey: field.slice(prefix.length), usageLogId })
      }
      return out
    },
  }
}

let defaultClaims: RunClaims | null = null

/** This deployment's run claims, on the editor agent sessions' command connection. */
export function editorAgentRunClaims(): RunClaims {
  defaultClaims ??= createRunClaims({ redis: editorAgentRedis, namespace: editorAgentNamespace() })
  return defaultClaims
}
