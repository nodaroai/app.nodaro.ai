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
 * (`mode: beside`). Two claims at once cannot both take the last of a part or
 * of the run: each checks and counts in the same step. A claim is kept per
 * job (or side hold), so a reservation made again for the same job is
 * answered `replayed` (first, whatever happened to the run since) and counted
 * once; the usage log that holds it is attached once reserved, so a claim whose
 * hold was refunded can be found and given back (`release`). Only the request
 * that made a claim gives it back on its error path, and never one named on a
 * hold that stands.
 *
 * The script reads the run store's own fields (`run-scripts.ts`): a run's
 * `r:<runId>:state`, `r:<runId>:meta` (its quote's priced parts and total, and
 * who started it) and `r:<runId>:reserved` (what is debited for it now).
 *
 * The claims live in one hash beside the session's runs (`<runs key>:claims`),
 * kept no longer than the session. Its fields, per run:
 *   <runId>:t                     the holds claimed for the run
 *   <runId>:p:<part>              the holds claimed under a part
 *   <runId>:c:<claimKey>          "<part>|<credits>|<usageLogId or ''>": one claim
 */
import { EditorAgentStoreError } from "./errors.js"
import { RUN_ID_PATTERN, SESSION_ID_PATTERN, editorAgentNamespace, keysFor } from "./keys.js"
import { EXTRA_PART, runPartsOfRoute } from "./run-parts.js"
import type { RunState } from "./run-store.js"
import type { EditorAgentRedis } from "./sessions.js"
import { editorAgentRedis } from "./store-client.js"

/** The states of a run that is going: its jobs are the run's. Waiting for the person, or ended, it starts none. */
export const LIVE_RUN_STATES: ReadonlySet<RunState> = new Set<RunState>(["starting", "reading", "listening", "working", "awaiting_answer"])

/**
 * KEYS: session, runs, claims. ARGV: now (ms), run id, user id, the hold's
 * credits, the claim key, the hold's charge id, the mode (`route` | `beside`),
 * then the part codes the job can be (`route`) or the claim key of the job the
 * hold is beside (`beside`). Answers {'claimed', part, credits},
 * {'replayed', part, credits}, or a refusal: {'session_closed'}, {'not_live'},
 * {'zero_hold'}, {'not_in_plan'}, {'part_spent'}, {'total_spent'}.
 */
export const RUN_CLAIM_SCRIPT = `
local rid = ARGV[2]
local function num(v) return tonumber(v or '') or 0 end
local function split(v)
  local a, b = string.find(v, '|', 1, true)
  if not a then return v, 0 end
  local rest = string.sub(v, b + 1)
  local c = string.find(rest, '|', 1, true)
  return string.sub(v, 1, a - 1), tonumber(c and string.sub(rest, 1, c - 1) or rest) or 0
end
-- A claim made already for this job (a reservation made again) is answered as it is, FIRST: whatever has
-- happened to the run or the session since, the hold it counts stands, and is never refused or counted twice.
local claimField = rid .. ':c:' .. ARGV[5]
local prior = redis.call('HGET', KEYS[3], claimField)
if prior then
  local part, credits = split(prior)
  return {'replayed', part, tostring(credits)}
end
local s = redis.call('HMGET', KEYS[1], 'state', 'expiresAt')
if s[1] ~= 'paired' then return {'session_closed'} end
local left = (tonumber(s[2] or '') or 0) - tonumber(ARGV[1])
if left <= 0 then return {'session_closed'} end
local LIVE = {${[...LIVE_RUN_STATES].map((state) => `${state} = true`).join(", ")}}
local state = redis.call('HGET', KEYS[2], 'r:' .. rid .. ':state')
local raw = redis.call('HGET', KEYS[2], 'r:' .. rid .. ':meta')
if not state or not LIVE[state] or not raw then return {'not_live'} end
local ok, meta = pcall(cjson.decode, raw)
if not ok or type(meta) ~= 'table' or type(meta.by) ~= 'table' or meta.by.userId ~= ARGV[3] or type(meta.quote) ~= 'table' then return {'not_live'} end
local credits = tonumber(ARGV[4])
if not credits or credits <= 0 then return {'zero_hold'} end
local candidates = {}
if ARGV[7] == 'beside' then
  local job = redis.call('HGET', KEYS[3], rid .. ':c:' .. ARGV[8])
  if not job then return {'not_in_plan'} end
  local part = split(job)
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
redis.call('HSET', KEYS[3], claimField, chosen .. '|' .. credits .. '|')
redis.call('PEXPIRE', KEYS[3], math.floor(left))
return {'claimed', chosen, tostring(credits)}
`

/**
 * Names the usage log that holds a claim, once reserved. KEYS: claims.
 * ARGV: run id, claim key, usage log id. Answers {'attached'} or {'none'}.
 */
export const RUN_ATTACH_SCRIPT = `
local field = ARGV[1] .. ':c:' .. ARGV[2]
local prior = redis.call('HGET', KEYS[1], field)
if not prior then return {'none'} end
local a = string.find(prior, '|', 1, true)
if not a then return {'none'} end
local rest = string.sub(prior, a + 1)
local c = string.find(rest, '|', 1, true)
local head = c and string.sub(prior, 1, a + c - 1) or prior
redis.call('HSET', KEYS[1], field, head .. '|' .. ARGV[3])
return {'attached'}
`

/**
 * Gives one claim back: what it counted, read from the claim itself, once.
 * Only a claim no usage log is named on yet (its hold never stood), or one
 * whose named usage log is the one given (a hold its caller confirmed refunded,
 * or the hold this very request made and is releasing): a claim whose hold
 * stands is never freed by another request's error. KEYS: claims. ARGV: run
 * id, claim key, the usage log the caller releases (or ''). Answers
 * {'released'}, {'held'} (named on another usage log: kept) or {'none'}.
 */
export const RUN_RELEASE_SCRIPT = `
local field = ARGV[1] .. ':c:' .. ARGV[2]
local prior = redis.call('HGET', KEYS[1], field)
if not prior then return {'none'} end
local a = string.find(prior, '|', 1, true)
if a then
  local part = string.sub(prior, 1, a - 1)
  local rest = string.sub(prior, a + 1)
  local c = string.find(rest, '|', 1, true)
  local credits = tonumber(c and string.sub(rest, 1, c - 1) or rest) or 0
  local log = c and string.sub(rest, c + 1) or ''
  if log ~= '' and log ~= ARGV[3] then return {'held'} end
  redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':p:' .. part, -credits)
  redis.call('HINCRBY', KEYS[1], ARGV[1] .. ':t', -credits)
end
redis.call('HDEL', KEYS[1], field)
return {'released'}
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
      const [outcome] = await evalScript(RUN_ATTACH_SCRIPT, [keyOf(sessionId)], [runId, claimKey, usageLogId])
      return outcome === "attached"
    },
    async release(sessionId, runId, claimKey, usageLogId) {
      if (!valid(sessionId, runId, claimKey)) return
      await evalScript(RUN_RELEASE_SCRIPT, [keyOf(sessionId)], [runId, claimKey, usageLogId && UUID.test(usageLogId) ? usageLogId : ""])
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
