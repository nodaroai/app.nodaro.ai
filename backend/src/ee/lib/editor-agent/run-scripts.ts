/**
 * The atomic steps of agent-started Edit with AI runs (`run-store.ts`), as Lua
 * run in Redis: every step that moves credits against the person's spending
 * limit checks and writes in one step, so two starts at once, a start racing
 * the person's Allow, or a start racing the session's end can never both win
 * nor spend past the limit.
 *
 * A session's runs live in ONE hash beside the session (`keys.runs`), kept as
 * long as the session's own record: every write sets its expiry to the
 * session's time left plus the hour an ended session is kept
 * (`ENDED_KEEP_S`). The script that ends the session (`scripts.ts`
 * `END_SCRIPT`) ends every run still going (`interrupted`, keeping its debit),
 * deletes everything that could still be spent (the quotes, the limit, the run
 * holding the tab) and keeps the runs' records, read-only, for that hour. Its
 * fields:
 *
 *   limit, spent                 the limit the person allowed (absent: none yet)
 *                                and what was debited against it
 *   q:<quoteId>                  a quote, JSON (its expiresAt, planHash, total)
 *   qorder                       the quotes kept, oldest first (a comma list)
 *   r:<runId>:meta               what the server fixed when the run was made, JSON
 *   r:<runId>:state|total|reserved|seq|updated|created|reason
 *   r:<runId>:qid|qextra         the question the run asks now, and what a yes adds
 *   r:<runId>:answered           "<questionId>|<person|agent>": who answered it first
 *   r:<runId>:adebit             "<questionId>|<credits>": what the agent's yes to that
 *                                question debited (the one amount an answer that did not
 *                                count is credited back; cleared when it is)
 *   pruned                       what was debited for runs no longer kept (their records
 *                                dropped beyond `RUNS_KEPT`): it stays debited
 *   r:<runId>:panel              the panel's newest report of the run, JSON
 *   r:<runId>:jobs               '1' once any report of the run named a job it started
 *   r:<runId>:settled|charged    once an ended run's charge was settled: what it holds
 *                                since (`reserved`), and the charge read for it
 *   active                       the run that holds the tab (awaiting_person,
 *                                starting or going), absent when none
 *   newest                       the session's newest run
 *   rorder                       the runs kept, oldest first (a comma list)
 *   personRun, personRunAt       whether the person's own run is on, as the tab said
 *
 * Every script first checks the session is there and open and inside its
 * lifetime, and refuses ('missing', 'ended') otherwise: nothing is written for
 * a session that ended, so its runs' records, kept the hour after, are only
 * ever read. One Redis instance (no cluster), as `scripts.ts`.
 *
 * Every value read from a hash that may be missing is defaulted with `or ''`
 * before it is returned: a Lua false in a reply table would cut it short.
 *
 * What the scripts hold, whatever order they run in:
 *   - spent = pruned + the sum of every kept run's `reserved`; no figure is ever
 *     below 0;
 *   - a debit is made only when it fits what is left of the limit (or costs
 *     nothing), so `spent` rises at most to the limit. Only the person lowering
 *     the limit can leave `spent` above it, and nothing is debited then until
 *     it is raised again;
 *   - a credit-back never takes an amount from its caller: it is what the store
 *     itself recorded for that run (its `reserved`, or its answer's `adebit`),
 *     at most what the run still holds, and is cleared in the same step, so it
 *     is made once;
 *   - a run's `reserved` never rises above what it was debited; once an ended
 *     run is settled (`RUN_SETTLE_SCRIPT`) it is what its jobs were really
 *     charged (or what it held, when they were charged that much or more), and
 *     never changes again.
 */

import { exportHoldingLua } from "./export-scripts.js"
import { ENDED_KEEP_S } from "./keys.js"

/** The states a run's record ends in: it never changes after one but to refresh the same one. */
export const RUN_END_STATES = ["done", "stopped", "failed", "declined", "interrupted"] as const

/** The end states as a Lua table literal (`{done = true, …}`). */
const ENDS_LUA = `{${RUN_END_STATES.map((state) => `${state} = true`).join(", ")}}`

/**
 * Lua that ends every run of the runs hash `runsKey` still going (not in an end
 * state) `interrupted`, with the reason and the time given (Lua expressions),
 * and lets go of the tab. What was debited for each stays debited: jobs it
 * started may still be charged. Leaves `going`, the ids it ended, in a local.
 * Shared by the session's end (`scripts.ts`) and runs turned off.
 */
export function interruptGoingLua(runsKey: string, reason: string, now: string): string {
  return `
local GOING_ENDS = ${ENDS_LUA}
local going = {}
for rid in string.gmatch(redis.call('HGET', ${runsKey}, 'rorder') or '', '[^,]+') do
  local st = redis.call('HGET', ${runsKey}, 'r:' .. rid .. ':state') or ''
  if st ~= '' and not GOING_ENDS[st] then
    redis.call('HSET', ${runsKey}, 'r:' .. rid .. ':state', 'interrupted', 'r:' .. rid .. ':reason', ${reason}, 'r:' .. rid .. ':updated', ${now})
    going[#going + 1] = rid
  end
end
redis.call('HDEL', ${runsKey}, 'active')
`
}

/**
 * The prologue of every run script: the session open, `left`, the ms it has
 * left, and `keep`, how long the runs hash is kept from now (`left` and the
 * hour an ended session is kept). KEYS[1] session, ARGV[NOW] now.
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
local function f(rid, name) return 'r:' .. rid .. ':' .. name end
local function num(v) return tonumber(v or '') or 0 end
local function without(list, id)
  local out = {}
  for item in string.gmatch(list or '', '[^,]+') do if item ~= id then out[#out + 1] = item end end
  return table.concat(out, ',')
end
`

/**
 * Keeps a quote for its start, dropping the oldest beyond the most kept.
 * KEYS: session, runs. ARGV: quote id, quote JSON, now (ms), the most quotes kept.
 * Answers {'set'}, {'missing'} or {'ended'}.
 */
export const RUN_QUOTE_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
redis.call('HSET', KEYS[2], 'q:' .. ARGV[1], ARGV[2])
local order = without(redis.call('HGET', KEYS[2], 'qorder'), ARGV[1])
local ids = {}
for item in string.gmatch(order, '[^,]+') do ids[#ids + 1] = item end
ids[#ids + 1] = ARGV[1]
while #ids > tonumber(ARGV[4]) do
  redis.call('HDEL', KEYS[2], 'q:' .. table.remove(ids, 1))
end
redis.call('HSET', KEYS[2], 'qorder', table.concat(ids, ','))
redis.call('PEXPIRE', KEYS[2], keep)
return {'set'}
`

/**
 * Starts a run from its quote, in one step: the quote is there, unexpired and
 * made for this plan and video (its hash); no run holds the tab, nor an export
 * an agent started (`export-scripts.ts`; a process older than exports passes
 * no exports key); then the
 * quote is used up, and the run is made. Its total is debited against the
 * person's limit when what is left covers it (or it costs nothing): the run is
 * `starting`. Otherwise nothing is debited and the run waits for the person
 * (`awaiting_person`). A limit that cannot be read as a number is no limit:
 * nothing is debited, and the person is asked.
 * KEYS: session, runs, exports (optional). ARGV: quote id, plan hash, now (ms), run id, the run's
 * meta JSON, the most runs kept.
 * Answers {'starting' | 'awaiting_person', left after (a number as text), limit set '1'/'0',
 * the limit (0 for none), spent after}, {'quote_expired'}, {'quote_mismatch'},
 * {'run_busy', run id}, {'export_busy', export id}, {'missing'} or {'ended'}: the start's own figures, so
 * nothing is read between the start and the command that tells the tab.
 */
export const RUN_START_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
local raw = redis.call('HGET', KEYS[2], 'q:' .. ARGV[1])
if not raw then return {'quote_expired'} end
local ok, q = pcall(cjson.decode, raw)
if not ok or type(q) ~= 'table' or (tonumber(q.expiresAt) or 0) <= now then
  redis.call('HDEL', KEYS[2], 'q:' .. ARGV[1])
  redis.call('HSET', KEYS[2], 'qorder', without(redis.call('HGET', KEYS[2], 'qorder'), ARGV[1]))
  return {'quote_expired'}
end
if q.planHash ~= ARGV[2] then return {'quote_mismatch'} end
local active = redis.call('HGET', KEYS[2], 'active') or ''
if active ~= '' then
  local st = redis.call('HGET', KEYS[2], f(active, 'state')) or ''
  if st ~= '' and not ENDS[st] then return {'run_busy', active} end
end
if KEYS[3] then
${exportHoldingLua("KEYS[3]", "now")}
  if exportHolding ~= '' then return {'export_busy', exportHolding} end
end
local total = tonumber(q.total)
if not total or total < 0 then return {'quote_expired'} end
redis.call('HDEL', KEYS[2], 'q:' .. ARGV[1])
redis.call('HSET', KEYS[2], 'qorder', without(redis.call('HGET', KEYS[2], 'qorder'), ARGV[1]))
local limitRaw = redis.call('HGET', KEYS[2], 'limit')
local limit = tonumber(limitRaw or '')
local spent = num(redis.call('HGET', KEYS[2], 'spent'))
local leftCredits = (limit or 0) - spent
local state = 'awaiting_person'
local reserved = 0
if total == 0 or total <= leftCredits then
  state = 'starting'
  reserved = total
  spent = spent + total
  redis.call('HSET', KEYS[2], 'spent', spent)
end
local rid = ARGV[4]
redis.call('HSET', KEYS[2], f(rid, 'meta'), ARGV[5], f(rid, 'state'), state, f(rid, 'total'), total, f(rid, 'reserved'), reserved,
  f(rid, 'seq'), 0, f(rid, 'updated'), ARGV[3], f(rid, 'created'), ARGV[3], 'active', rid, 'newest', rid)
local runs = {}
for item in string.gmatch(redis.call('HGET', KEYS[2], 'rorder') or '', '[^,]+') do runs[#runs + 1] = item end
runs[#runs + 1] = rid
-- The oldest runs that have ended go first; one still going is never dropped.
local i = 1
while #runs > tonumber(ARGV[6]) and i <= #runs do
  local old = runs[i]
  local st = redis.call('HGET', KEYS[2], f(old, 'state')) or ''
  if old ~= rid and (st == '' or ENDS[st]) then
    -- What it debited stays debited: kept as pruned, so spent stays the sum of what is held.
    local held = num(redis.call('HGET', KEYS[2], f(old, 'reserved')))
    if held > 0 then redis.call('HSET', KEYS[2], 'pruned', num(redis.call('HGET', KEYS[2], 'pruned')) + held) end
    redis.call('HDEL', KEYS[2], f(old, 'meta'), f(old, 'state'), f(old, 'total'), f(old, 'reserved'), f(old, 'seq'), f(old, 'updated'),
      f(old, 'created'), f(old, 'reason'), f(old, 'qid'), f(old, 'qextra'), f(old, 'answered'), f(old, 'adebit'), f(old, 'panel'), f(old, 'jobs'),
      f(old, 'settled'), f(old, 'charged'), f(old, 'cv'))
    table.remove(runs, i)
  else
    i = i + 1
  end
end
redis.call('HSET', KEYS[2], 'rorder', table.concat(runs, ','))
redis.call('PEXPIRE', KEYS[2], keep)
local after = (limit or 0) - spent
return {state, tostring(after), limit and '1' or '0', tostring(limit or 0), tostring(spent)}
`

/**
 * A run the tab refused to start, or never received: it ends `failed` with
 * why, and what was debited for it is credited back (nothing ran) unless a
 * hold was claimed for it (kept until its holds settle). With a
 * quote given, the quote is kept again for another start (only when the start
 * never reached the tab), as the newest, the oldest going beyond the most kept
 * as when a quote is made. Only a run still `starting` or `awaiting_person`
 * is touched.
 * KEYS: session, runs. ARGV: run id, reason, now (ms), quote id ('' for none), quote JSON, the most quotes kept.
 * Answers {'aborted'}, {'kept', state} (it had moved on), {'missing'} or {'ended'}.
 */
export const RUN_ABORT_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st ~= 'starting' and st ~= 'awaiting_person' then return {'kept', st} end
-- Credited back only when no claim was ever made for the run (the server's own record, \`cv\`): one that held anything
-- keeps its debit until its holds settle (RUN_SETTLE_SCRIPT gives back what it did not use).
local claimed = redis.call('HGET', KEYS[2], f(rid, 'cv'))
local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
if reserved > 0 and not claimed then
  redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - reserved))
end
if not claimed then
  redis.call('HDEL', KEYS[2], f(rid, 'adebit'))
  reserved = 0
end
redis.call('HSET', KEYS[2], f(rid, 'state'), 'failed', f(rid, 'reason'), ARGV[2], f(rid, 'reserved'), reserved, f(rid, 'updated'), ARGV[3])
if (redis.call('HGET', KEYS[2], 'active') or '') == rid then redis.call('HDEL', KEYS[2], 'active') end
if ARGV[4] ~= '' and redis.call('HEXISTS', KEYS[2], 'q:' .. ARGV[4]) == 0 then
  redis.call('HSET', KEYS[2], 'q:' .. ARGV[4], ARGV[5])
  local ids = {}
  for item in string.gmatch(without(redis.call('HGET', KEYS[2], 'qorder'), ARGV[4]), '[^,]+') do ids[#ids + 1] = item end
  ids[#ids + 1] = ARGV[4]
  while #ids > tonumber(ARGV[6]) do
    redis.call('HDEL', KEYS[2], 'q:' .. table.remove(ids, 1))
  end
  redis.call('HSET', KEYS[2], 'qorder', table.concat(ids, ','))
end
redis.call('PEXPIRE', KEYS[2], keep)
return {'aborted'}
`

/**
 * The person allows a spending limit for the session in the panel. With a
 * waiting run named, in one step: the limit is set, the run's total is
 * debited against it and the run is `starting` — or, when the limit would not
 * cover the run, nothing at all is changed ('limit_below_run'). The limit may
 * be set below what was already debited: nothing more is then left.
 * KEYS: session, runs. ARGV: the limit (credits), run id ('' for none), now (ms).
 * Answers {'set', left}, {'starting', left}, {'limit_below_run', total},
 * {'not_awaiting', state ('' for no such run)}, {'missing'} or {'ended'}.
 */
export const RUN_ALLOW_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
local limit = tonumber(ARGV[1])
local spent = num(redis.call('HGET', KEYS[2], 'spent'))
local rid = ARGV[2]
if rid ~= '' then
  local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
  if st ~= 'awaiting_person' then return {'not_awaiting', st} end
  local total = num(redis.call('HGET', KEYS[2], f(rid, 'total')))
  if total > 0 and total > limit - spent then return {'limit_below_run', tostring(total)} end
  spent = spent + total
  redis.call('HSET', KEYS[2], 'limit', limit, 'spent', spent, f(rid, 'state'), 'starting', f(rid, 'reserved'), total, f(rid, 'updated'), ARGV[3])
  redis.call('PEXPIRE', KEYS[2], keep)
  return {'starting', tostring(limit - spent)}
end
redis.call('HSET', KEYS[2], 'limit', limit)
redis.call('PEXPIRE', KEYS[2], keep)
return {'set', tostring(limit - spent)}
`

/**
 * The person lowers the session's spending limit in the panel, or clears it;
 * never raises it (raising is the Allow dialog's, `RUN_ALLOW_SCRIPT`). In one
 * step: a figure above the limit, or any figure while none is set, changes
 * nothing ('not_lower'); otherwise the limit is the figure (it may be below
 * what was already debited: nothing more is then left) or, cleared, there is
 * none (every next run that costs anything waits for the person). What was
 * debited is never touched.
 * KEYS: session, runs. ARGV: the new limit ('' to clear), now (ms).
 * Answers {'lowered' | 'cleared' | 'not_lower', the limit after ('' for none), spent}, {'missing'} or {'ended'}.
 */
export const RUN_LOWER_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
local limit = tonumber(redis.call('HGET', KEYS[2], 'limit') or '')
local spent = num(redis.call('HGET', KEYS[2], 'spent'))
if ARGV[1] == '' then
  if limit then
    redis.call('HDEL', KEYS[2], 'limit')
    redis.call('PEXPIRE', KEYS[2], keep)
  end
  return {'cleared', '', tostring(spent)}
end
local lower = tonumber(ARGV[1])
if not limit or not lower or lower > limit then return {'not_lower', limit and tostring(limit) or '', tostring(spent)} end
redis.call('HSET', KEYS[2], 'limit', lower)
redis.call('PEXPIRE', KEYS[2], keep)
return {'lowered', tostring(lower), tostring(spent)}
`

/**
 * The panel's report of a run, kept only when newer (a higher seq) and only
 * along the run's lifecycle: a run waiting for the person can only be
 * declined or interrupted (it never runs before the person allowed it), and
 * a run that ended keeps its end (a later report of the same end refreshes
 * it). A run declined while still `starting` (debited, not yet reported going)
 * for which no hold was ever claimed (the server's own record, not the
 * report's job list) is credited back what was debited for it: nothing paid
 * ran. A decline from any other state, or of a run that claimed a hold, keeps
 * its debit until its holds settle (`RUN_SETTLE_SCRIPT` gives back what it did
 * not use): one waiting for the person holds nothing, and one reported going
 * may have paid work under way. An end lets go of the tab.
 * KEYS: session, runs. ARGV: run id, seq, state, the report JSON, now (ms),
 * the question's id ('' for none), what a yes to it adds (credits), the
 * question answered ('' for none), by whom, how many jobs the run started.
 * Answers {'kept'}, {'stale'}, {'run_ended', state}, {'not_started'},
 * {'run_not_found'}, {'missing'} or {'ended'}.
 */
export const RUN_REPORT_SCRIPT = `${SESSION_OPEN("ARGV[5]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st == '' then return {'run_not_found'} end
local seq = tonumber(ARGV[2])
if seq <= num(redis.call('HGET', KEYS[2], f(rid, 'seq'))) then return {'stale'} end
local to = ARGV[3]
if ENDS[st] and to ~= st then return {'run_ended', st} end
if st == 'awaiting_person' and to ~= 'declined' and to ~= 'interrupted' then return {'not_started'} end
-- Credited back only when the server knows nothing was held for the run: no claim was ever made for it (cv, written
-- with the first claim), whatever the panel's report names. A run that claimed anything keeps its debit, and what it
-- did not use goes back once its holds settle (RUN_SETTLE_SCRIPT).
if to == 'declined' and st == 'starting' and not redis.call('HGET', KEYS[2], f(rid, 'cv')) then
  -- Everything the run holds, its answer's debit included, once: it holds nothing after.
  local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
  if reserved > 0 then
    redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - reserved), f(rid, 'reserved'), 0)
  end
  redis.call('HDEL', KEYS[2], f(rid, 'adebit'))
end
if ENDS[to] and (redis.call('HGET', KEYS[2], 'active') or '') == rid then redis.call('HDEL', KEYS[2], 'active') end
if ARGV[6] ~= '' then
  redis.call('HSET', KEYS[2], f(rid, 'qid'), ARGV[6], f(rid, 'qextra'), ARGV[7])
end
if ARGV[8] ~= '' then
  local answered = redis.call('HGET', KEYS[2], f(rid, 'answered')) or ''
  if string.sub(answered, 1, #ARGV[8] + 1) ~= ARGV[8] .. '|' then
    redis.call('HSET', KEYS[2], f(rid, 'answered'), ARGV[8] .. '|' .. ARGV[9])
  end
end
redis.call('HSET', KEYS[2], f(rid, 'state'), to, f(rid, 'seq'), seq, f(rid, 'panel'), ARGV[4], f(rid, 'updated'), ARGV[5])
redis.call('PEXPIRE', KEYS[2], keep)
return {'kept'}
`

/**
 * An agent answers its run's question, first or not at all: the run must be
 * asking (`awaiting_answer`, with a question), and nobody answered that
 * question yet. A yes that adds credits is debited against the person's limit
 * in the same step, or refused when what is left does not cover it
 * ('needs_person': only the person can say yes then).
 * KEYS: session, runs. ARGV: run id, '1' for yes / '0' for no, now (ms).
 * Answers {'answered', question id, credits debited}, {'no_question'},
 * {'already_answered', by}, {'needs_person'}, {'run_not_found'}, {'missing'} or {'ended'}.
 */
export const RUN_ANSWER_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st == '' then return {'run_not_found'} end
local qid = redis.call('HGET', KEYS[2], f(rid, 'qid')) or ''
if st ~= 'awaiting_answer' or qid == '' then return {'no_question'} end
local answered = redis.call('HGET', KEYS[2], f(rid, 'answered')) or ''
if string.sub(answered, 1, #qid + 1) == qid .. '|' then return {'already_answered', string.sub(answered, #qid + 2)} end
local extra = 0
if ARGV[2] == '1' then
  extra = num(redis.call('HGET', KEYS[2], f(rid, 'qextra')))
  if extra > 0 then
    local limit = tonumber(redis.call('HGET', KEYS[2], 'limit') or '')
    local spent = num(redis.call('HGET', KEYS[2], 'spent'))
    if not limit or extra > limit - spent then return {'needs_person'} end
    redis.call('HSET', KEYS[2], 'spent', spent + extra, f(rid, 'reserved'), num(redis.call('HGET', KEYS[2], f(rid, 'reserved'))) + extra,
      f(rid, 'adebit'), qid .. '|' .. extra)
  end
end
redis.call('HSET', KEYS[2], f(rid, 'answered'), qid .. '|agent', f(rid, 'updated'), ARGV[3])
redis.call('PEXPIRE', KEYS[2], keep)
return {'answered', qid, tostring(extra)}
`

/**
 * The tab says the agent's answer did not count (the person answered first,
 * or the question was gone): it is no longer the agent's, and what its yes
 * debited is credited back — the amount the answer itself recorded
 * (`adebit`), never one the caller gives, at most what the run still holds,
 * and cleared in the same step, so it is credited back once (a second
 * un-answer, or a decline that already credited the run back, finds nothing).
 * Only an answer still the agent's is changed.
 * KEYS: session, runs. ARGV: run id, question id, who answered ('' when nobody), now (ms).
 * Answers {'undone', credits credited back}, {'kept'}, {'missing'} or {'ended'}.
 */
export const RUN_UNANSWER_SCRIPT = `${SESSION_OPEN("ARGV[4]")}
local rid = ARGV[1]
if (redis.call('HGET', KEYS[2], f(rid, 'answered')) or '') ~= ARGV[2] .. '|agent' then return {'kept'} end
-- A run whose charge was settled holds exactly what it was charged: nothing more is credited back.
if redis.call('HGET', KEYS[2], f(rid, 'settled')) then return {'kept'} end
local back = 0
local debit = redis.call('HGET', KEYS[2], f(rid, 'adebit')) or ''
if string.sub(debit, 1, #ARGV[2] + 1) == ARGV[2] .. '|' then
  local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
  back = math.min(num(string.sub(debit, #ARGV[2] + 2)), reserved)
  if back > 0 then
    redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - back), f(rid, 'reserved'), reserved - back)
  end
end
redis.call('HDEL', KEYS[2], f(rid, 'adebit'))
if ARGV[3] ~= '' then
  redis.call('HSET', KEYS[2], f(rid, 'answered'), ARGV[2] .. '|' .. ARGV[3])
else
  redis.call('HDEL', KEYS[2], f(rid, 'answered'))
end
redis.call('PEXPIRE', KEYS[2], keep)
return {'undone', tostring(back)}
`

/**
 * A run the tab no longer holds (its page was reloaded, or it never got the
 * start) ends `interrupted`, and lets go of the tab. What was debited for it
 * stays debited: jobs it started may still be charged.
 * KEYS: session, runs. ARGV: run id, now (ms).
 * Answers {'interrupted'}, {'kept', state}, {'run_not_found'}, {'missing'} or {'ended'}.
 */
export const RUN_INTERRUPT_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st == '' then return {'run_not_found'} end
if ENDS[st] then return {'kept', st} end
redis.call('HSET', KEYS[2], f(rid, 'state'), 'interrupted', f(rid, 'updated'), ARGV[2])
if (redis.call('HGET', KEYS[2], 'active') or '') == rid then redis.call('HDEL', KEYS[2], 'active') end
redis.call('PEXPIRE', KEYS[2], keep)
return {'interrupted'}
`

/**
 * Whether the person's own run is on in the tab, as the tab says it.
 * KEYS: session, runs. ARGV: '1' / '0', now (ms).
 * Answers {'set'}, {'missing'} or {'ended'}.
 */
export const PERSON_RUN_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
redis.call('HSET', KEYS[2], 'personRun', ARGV[1], 'personRunAt', ARGV[2])
redis.call('PEXPIRE', KEYS[2], keep)
return {'set'}
`

/**
 * The agent stops a run that waits for the person: it ends `stopped` at once,
 * on the server (the panel has not started it, so there is nothing to stop
 * there but the question it shows), and lets go of the tab. What the store
 * recorded for it (its `reserved`: nothing, for a run that waits) is credited
 * back. Only a run still `awaiting_person` is touched: one the person allowed
 * meanwhile is `starting`, debited, and is stopped in the tab.
 * KEYS: session, runs. ARGV: run id, now (ms).
 * Answers {'stopped'}, {'kept', state}, {'run_not_found'}, {'missing'} or {'ended'}.
 */
export const RUN_STOP_WAITING_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st == '' then return {'run_not_found'} end
if st ~= 'awaiting_person' then return {'kept', st} end
local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
if reserved > 0 then
  redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - reserved))
end
redis.call('HDEL', KEYS[2], f(rid, 'adebit'))
redis.call('HSET', KEYS[2], f(rid, 'state'), 'stopped', f(rid, 'reserved'), 0, f(rid, 'updated'), ARGV[2])
if (redis.call('HGET', KEYS[2], 'active') or '') == rid then redis.call('HDEL', KEYS[2], 'active') end
redis.call('PEXPIRE', KEYS[2], keep)
return {'stopped'}
`

/**
 * Runs are turned off on this deployment (`EDITOR_AGENT_FEATURES` without
 * `runs`) while the session has runs of an agent's: every one still going ends
 * `interrupted` with the reason `runs_off`, keeping what was debited for it,
 * and the tab is let go. Nothing is written for a session that never had a run.
 * The person's own run is never in this hash, so it is never touched.
 * KEYS: session, runs. ARGV: now (ms).
 * Answers {'none'} (the session never had a run), {'idle'} (none going),
 * {'interrupted', the run ids (a comma list)}, {'missing'} or {'ended'}.
 */
export const RUN_SWITCH_OFF_SCRIPT = `${SESSION_OPEN("ARGV[1]")}
if not redis.call('HGET', KEYS[2], 'newest') then return {'none'} end
${interruptGoingLua("KEYS[2]", "'runs_off'", "ARGV[1]")}
if #going == 0 then return {'idle'} end
redis.call('PEXPIRE', KEYS[2], keep)
return {'interrupted', table.concat(going, ',')}
`

/**
 * Settles an ended run's debit at what its jobs were really charged (decided
 * 2026-12-13): `reserved` becomes the charge and `spent` falls by the
 * difference, so the rest of the run's debit goes back to the limit. Only a run
 * that ended, once, and only while the claims of its jobs are as the caller read
 * them (their version): a claim made or changed since means its charge may
 * have moved, and nothing is given back now. A charge at or above what the run
 * holds changes nothing (`reserved` never rises): it is recorded. An ended
 * session gives nothing back (its limit is gone).
 * KEYS: session, runs, claims. ARGV: run id, the charge, the claims' version as read, now (ms).
 * Answers {'given_back', back}, {'kept', reserved, charged} (charge at or above the debit),
 * {'settled', charge} (settled before), {'moved'}, {'not_ended'}, {'run_not_found'}, {'missing'} or {'ended'}.
 */
export const RUN_SETTLE_SCRIPT = `${SESSION_OPEN("ARGV[4]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st == '' then return {'run_not_found'} end
if not ENDS[st] then return {'not_ended'} end
local prior = redis.call('HGET', KEYS[2], f(rid, 'settled'))
if prior then return {'settled', prior} end
-- Claims were made for the run (their version's mirror is in the runs hash) but the claims hash no longer matches
-- it (lost, or made again from nothing): what the run holds cannot be read, so nothing is given back.
local mirror = redis.call('HGET', KEYS[2], f(rid, 'cv'))
local version = redis.call('HGET', KEYS[3], rid .. ':v')
if mirror and version ~= mirror then return {'claims_lost'} end
if (version or '0') ~= ARGV[3] then return {'moved'} end
local charged = tonumber(ARGV[2])
if not charged or charged < 0 or charged ~= math.floor(charged) then return {'moved'} end
local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
if charged >= reserved then
  redis.call('HSET', KEYS[2], f(rid, 'settled'), reserved, f(rid, 'charged'), charged)
  redis.call('PEXPIRE', KEYS[2], keep)
  return {'kept', tostring(reserved), tostring(charged)}
end
local back = reserved - charged
redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - back), f(rid, 'reserved'), charged,
  f(rid, 'settled'), charged, f(rid, 'charged'), charged)
redis.call('PEXPIRE', KEYS[2], keep)
return {'given_back', tostring(back)}
`
