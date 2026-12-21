/**
 * The atomic steps of agent-started exports (`export-store.ts`), as Lua run in
 * Redis: one export at a time per session, the account's hourly count, the
 * person's allowance and the record's lifecycle each check and write in one
 * step, so two starts at once, a start racing the person's Allow, or a start
 * racing the session's end can never both win.
 *
 * A session's exports live in ONE hash beside the session (`keys.exports`),
 * kept as long as the session's own record: every write sets its expiry to
 * the session's time left plus the hour an ended session is kept
 * (`ENDED_KEEP_S`). The script that ends the session (`scripts.ts`
 * `END_SCRIPT`) ends every export still going (`interrupted`, reason
 * `session_ended`), deletes the allowance and the export holding the tab, and
 * keeps the records, read-only, for that hour. Its fields:
 *
 *   allowed                      '1' once the person allowed exports for the
 *                                session (only the panel's Allow route sets it)
 *   declined                     '1' once the person said Not now to an export:
 *                                the session's later exports are refused
 *                                (`exports_declined`). An export that expired, or
 *                                one declined because the person started their own
 *                                run (reason `person_busy`), never sets it
 *   unanswered                   how many of the session's exports waited for the
 *                                person and ended without their answer (the agent
 *                                cancelled it, or it expired); at
 *                                `EXPORTS_UNANSWERED_MAX` the session's later
 *                                exports are refused (`exports_unanswered`)
 *   active                       the export that holds the tab (waiting for the
 *                                person, starting or going), absent when none
 *   newest                       the session's newest export
 *   xorder                       the exports kept, oldest first (a comma list)
 *   x:<exportId>:meta            what the server fixed when it was made, JSON
 *   x:<exportId>:state|seq|created|updated|reason|by|progress
 *   x:<exportId>:result          what the server verified of a finished export, JSON
 *
 * Every script first checks the session is there, open and inside its
 * lifetime, and refuses ('missing', 'ended') otherwise: nothing is written for
 * a session that ended. An export that waited for the person longer than
 * `EXPORT_WAIT_S` ends `expired` (reason `not_answered`) in the first script
 * that touches it, before anything else is read of it. One Redis instance (no cluster), as `scripts.ts`.
 * Every value read from a hash that may be missing is defaulted with `or ''`
 * before it is returned: a Lua false in a reply table would cut it short.
 */
import { ENDED_KEEP_S, EXPORT_WAIT_S, EXPORTS_UNANSWERED_MAX } from "./keys.js"

/** The states an export's record ends in: it never changes after one. */
export const EXPORT_END_STATES = ["done", "failed", "cancelled", "declined", "expired", "interrupted"] as const

/** A decline the person did not choose against the app (their own run took the panel): it does not stop later exports. */
export const NOT_A_REFUSAL_REASON = "person_busy"

/** The end states as a Lua table literal (`{done = true, …}`). */
const ENDS_LUA = `{${EXPORT_END_STATES.map((state) => `${state} = true`).join(", ")}}`

/**
 * Lua that ends every export of the exports hash `exportsKey` still going
 * `interrupted`, with the reason and the time given (Lua expressions), and lets
 * go of the tab and of the person's allowance. Leaves `going`, the ids it
 * ended, in a local. Used by the session's end and by exports turned off.
 */
export function interruptGoingExportsLua(exportsKey: string, reason: string, now: string): string {
  return `
local EXPORT_ENDS = ${ENDS_LUA}
local going = {}
for eid in string.gmatch(redis.call('HGET', ${exportsKey}, 'xorder') or '', '[^,]+') do
  local st = redis.call('HGET', ${exportsKey}, 'x:' .. eid .. ':state') or ''
  if st ~= '' and not EXPORT_ENDS[st] then
    redis.call('HSET', ${exportsKey}, 'x:' .. eid .. ':state', 'interrupted', 'x:' .. eid .. ':reason', ${reason}, 'x:' .. eid .. ':updated', ${now})
    going[#going + 1] = eid
  end
end
redis.call('HDEL', ${exportsKey}, 'active', 'allowed')
`
}

/**
 * Lua for the run start (`run-scripts.ts`): the export of the exports hash
 * `exportsKey` that holds the tab, still going (one waiting for the person
 * past `EXPORT_WAIT_S` no longer does), or '' — in a local, `exportHolding`.
 */
export function exportHoldingLua(exportsKey: string, now: string): string {
  return `
local exportHolding = ''
do
  local EXPORT_ENDS = ${ENDS_LUA}
  local x = redis.call('HGET', ${exportsKey}, 'active') or ''
  if x ~= '' then
    local xs = redis.call('HGET', ${exportsKey}, 'x:' .. x .. ':state') or ''
    local due = xs == 'awaiting_person' and (tonumber(redis.call('HGET', ${exportsKey}, 'x:' .. x .. ':created') or '') or 0) + ${EXPORT_WAIT_S * 1000} <= ${now}
    if xs ~= '' and not EXPORT_ENDS[xs] and not due then exportHolding = x end
  end
end
`
}

/**
 * The prologue of every export script: the session open, and `keep`, how long
 * the exports hash is kept from now. KEYS[1] session, ARGV[NOW] now.
 */
const SESSION_OPEN = (nowArg: string) => `
local s = redis.call('HMGET', KEYS[1], 'state', 'expiresAt')
if not s[1] then return {'missing'} end
if s[1] ~= 'waiting' and s[1] ~= 'paired' then return {'ended'} end
local now = tonumber(${nowArg})
local left = (tonumber(s[2] or '') or 0) - now
if left <= 0 then return {'ended'} end
local keep = left + ${ENDED_KEEP_S * 1000}
local ENDS = ${ENDS_LUA}
local function f(eid, name) return 'x:' .. eid .. ':' .. name end
local function num(v) return tonumber(v or '') or 0 end
local function expireDue(eid)
  if eid == '' then return end
  local st = redis.call('HGET', KEYS[2], f(eid, 'state')) or ''
  if st == 'awaiting_person' and num(redis.call('HGET', KEYS[2], f(eid, 'created'))) + ${EXPORT_WAIT_S * 1000} <= now then
    redis.call('HSET', KEYS[2], f(eid, 'state'), 'expired', f(eid, 'reason'), 'not_answered', f(eid, 'updated'), tostring(now))
    redis.call('HINCRBY', KEYS[2], 'unanswered', 1)
    if redis.call('HGET', KEYS[2], 'active') == eid then redis.call('HDEL', KEYS[2], 'active') end
  end
end
`

/**
 * Starts an export, in one step: the person has not declined an export in
 * this session, no export of the session holds the tab, no Edit with AI run
 * an agent started holds it, and the account has an export
 * left this hour (counted only when the start goes on); then the export is
 * made, `starting` when the person already allowed exports for the session,
 * else `awaiting_person`. The oldest ended records beyond the most kept go.
 * KEYS: session, exports, runs, the account's hour count.
 * ARGV: export id, now (ms), meta JSON, the most an hour, the count's seconds, the most records kept.
 * Answers {'starting'|'awaiting_person'}, {'exports_declined'}, {'exports_unanswered'}, {'export_busy', id}, {'run_busy', id}, {'exports_rate_limited'},
 * {'missing'} or {'ended'}.
 */
export const EXPORT_START_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
local eid = ARGV[1]
if redis.call('HGET', KEYS[2], 'declined') == '1' then return {'exports_declined'} end
local active = redis.call('HGET', KEYS[2], 'active') or ''
expireDue(active)
if num(redis.call('HGET', KEYS[2], 'unanswered')) >= ${EXPORTS_UNANSWERED_MAX} then return {'exports_unanswered'} end
active = redis.call('HGET', KEYS[2], 'active') or ''
if active ~= '' then
  local st = redis.call('HGET', KEYS[2], f(active, 'state')) or ''
  if st ~= '' and not ENDS[st] then return {'export_busy', active} end
end
local run = redis.call('HGET', KEYS[3], 'active') or ''
if run ~= '' then return {'run_busy', run} end
local used = redis.call('INCR', KEYS[4])
if used == 1 then redis.call('EXPIRE', KEYS[4], tonumber(ARGV[5])) end
if used > tonumber(ARGV[4]) then
  redis.call('DECR', KEYS[4])
  return {'exports_rate_limited'}
end
local state = 'awaiting_person'
if redis.call('HGET', KEYS[2], 'allowed') == '1' then state = 'starting' end
redis.call('HSET', KEYS[2], f(eid, 'meta'), ARGV[3], f(eid, 'state'), state, f(eid, 'seq'), '0', f(eid, 'created'), ARGV[2], f(eid, 'updated'), ARGV[2], 'active', eid, 'newest', eid)
local ids = {}
for item in string.gmatch(redis.call('HGET', KEYS[2], 'xorder') or '', '[^,]+') do ids[#ids + 1] = item end
ids[#ids + 1] = eid
local kept = {}
local over = #ids - tonumber(ARGV[6])
for _, id in ipairs(ids) do
  local st = redis.call('HGET', KEYS[2], f(id, 'state')) or ''
  if over > 0 and id ~= eid and ENDS[st] then
    redis.call('HDEL', KEYS[2], f(id, 'meta'), f(id, 'state'), f(id, 'seq'), f(id, 'created'), f(id, 'updated'), f(id, 'reason'), f(id, 'by'), f(id, 'progress'), f(id, 'result'))
    over = over - 1
  else
    kept[#kept + 1] = id
  end
end
redis.call('HSET', KEYS[2], 'xorder', table.concat(kept, ','))
redis.call('PEXPIRE', KEYS[2], keep)
return {state}
`

/**
 * The person allowed exports for the session, from the panel's Allow on the
 * export waiting for them: the allowance is kept and that export is starting,
 * in one step. KEYS: session, exports. ARGV: export id, now.
 * Answers {'starting'}, {'not_waiting', state}, {'export_not_found'}, {'missing'} or {'ended'}.
 */
export const EXPORT_ALLOW_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
local eid = ARGV[1]
expireDue(eid)
local st = redis.call('HGET', KEYS[2], f(eid, 'state')) or ''
if st == '' then return {'export_not_found'} end
if st ~= 'awaiting_person' then return {'not_waiting', st} end
redis.call('HSET', KEYS[2], 'allowed', '1', f(eid, 'state'), 'starting', f(eid, 'updated'), ARGV[2])
redis.call('PEXPIRE', KEYS[2], keep)
return {'starting'}
`

/**
 * The panel's report of an export, kept only when newer than the last (`seq`)
 * and only along its lifecycle: an export that ended never changes, and one
 * waiting for the person is never reported as going (only declined, cancelled
 * or failed). An end lets go of the tab. A report no newer than the last kept
 * is answered with the newest kept seq, so the panel can send it again above
 * it: no report, an end least of all, is ever dropped without the panel knowing.
 * A person's decline (any reason but `person_busy`) refuses the session's
 * later exports; an agent's cancel of an export still waiting for the person
 * counts as an unanswered ask, as an expiry does. A finished export's Media file is claimed for it in the same
 * step: a file already claimed by another export is refused.
 * KEYS: session, exports, and with a result's file, its claim key.
 * ARGV: export id, seq, state, now, progress, reason, by, result JSON ('' for none), the claim's lifetime (ms).
 * Answers {'kept'}, {'stale', newest seq}, {'not_allowed'}, {'asset_claimed'}, {'export_ended', state},
 * {'export_not_found'}, {'missing'} or {'ended'}.
 */
export const EXPORT_REPORT_SCRIPT = `${SESSION_OPEN("ARGV[4]")}
local eid = ARGV[1]
expireDue(eid)
local st = redis.call('HGET', KEYS[2], f(eid, 'state')) or ''
if st == '' then return {'export_not_found'} end
if ENDS[st] then return {'export_ended', st} end
local next = ARGV[3]
if st == 'awaiting_person' and next ~= 'declined' and next ~= 'cancelled' and next ~= 'failed' then return {'not_allowed'} end
local keptRaw = redis.call('HGET', KEYS[2], f(eid, 'seq')) or '0'
if tonumber(ARGV[2]) <= num(keptRaw) then return {'stale', keptRaw} end
if KEYS[3] then
  local claimed = redis.call('GET', KEYS[3])
  if claimed and claimed ~= eid then return {'asset_claimed'} end
  redis.call('SET', KEYS[3], eid, 'PX', tonumber(ARGV[9]))
end
if next == 'declined' and ARGV[6] ~= '${"person_busy"}' then redis.call('HSET', KEYS[2], 'declined', '1') end
if next == 'cancelled' and ARGV[7] == 'agent' and st == 'awaiting_person' then redis.call('HINCRBY', KEYS[2], 'unanswered', 1) end
redis.call('HSET', KEYS[2], f(eid, 'state'), next, f(eid, 'seq'), ARGV[2], f(eid, 'updated'), ARGV[4], f(eid, 'progress'), ARGV[5], f(eid, 'reason'), ARGV[6], f(eid, 'by'), ARGV[7])
if ARGV[8] ~= '' then redis.call('HSET', KEYS[2], f(eid, 'result'), ARGV[8]) end
if ENDS[next] and redis.call('HGET', KEYS[2], 'active') == eid then redis.call('HDEL', KEYS[2], 'active') end
redis.call('PEXPIRE', KEYS[2], keep)
return {'kept'}
`

/**
 * The server ends an export itself: `failed` (its start never reached the tab,
 * or the tab refused it) or `interrupted` (the tab no longer holds it). An
 * export already ended keeps its end. With a refund ('1'), the account's
 * hourly count gets the start back (a start that never reached a tab).
 * KEYS: session, exports, the account's hour count. ARGV: export id, state, reason, now, refund.
 * Answers {'done'}, {'kept', state}, {'export_not_found'}, {'missing'} or {'ended'} (the session).
 */
export const EXPORT_END_SCRIPT = `${SESSION_OPEN("ARGV[4]")}
local eid = ARGV[1]
expireDue(eid)
local st = redis.call('HGET', KEYS[2], f(eid, 'state')) or ''
if st == '' then return {'export_not_found'} end
if ENDS[st] then return {'kept', st} end
redis.call('HSET', KEYS[2], f(eid, 'state'), ARGV[2], f(eid, 'reason'), ARGV[3], f(eid, 'updated'), ARGV[4])
if redis.call('HGET', KEYS[2], 'active') == eid then redis.call('HDEL', KEYS[2], 'active') end
if ARGV[5] == '1' and num(redis.call('GET', KEYS[3])) > 0 then redis.call('DECR', KEYS[3]) end
redis.call('PEXPIRE', KEYS[2], keep)
return {'done'}
`

/**
 * An export waiting for the person past its time ends `expired` (read paths
 * call it before they read). KEYS: session, exports. ARGV: now.
 * Answers {'ok'}, {'missing'} or {'ended'}.
 */
export const EXPORT_EXPIRE_SCRIPT = `${SESSION_OPEN("ARGV[1]")}
expireDue(redis.call('HGET', KEYS[2], 'active') or '')
return {'ok'}
`

/**
 * Exports are turned off: every export of the session still going ends
 * `interrupted` (reason `export_off`), and the person's allowance goes, so it
 * never outlives the switch. KEYS: session, exports. ARGV: now.
 * Answers {'interrupted', ids joined by ','}, {'none'}, {'missing'} or {'ended'}.
 */
export const EXPORT_SWITCH_OFF_SCRIPT = `${SESSION_OPEN("ARGV[1]")}
if redis.call('EXISTS', KEYS[2]) == 0 then return {'none'} end
${interruptGoingExportsLua("KEYS[2]", "'export_off'", "ARGV[1]")}
redis.call('PEXPIRE', KEYS[2], keep)
return {'interrupted', table.concat(going, ',')}
`
