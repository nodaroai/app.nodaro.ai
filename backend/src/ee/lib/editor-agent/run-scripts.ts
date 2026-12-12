/**
 * The atomic steps of agent-started Edit with AI runs (`run-store.ts`), as Lua
 * run in Redis: every step that moves credits against the person's spending
 * limit checks and writes in one step, so two starts at once, a start racing
 * the person's Allow, or a start racing the session's end can never both win
 * nor spend past the limit.
 *
 * A session's runs live in ONE hash beside the session (`keys.runs`), kept no
 * longer than the session (every write sets its expiry to the session's time
 * left) and deleted by the script that ends the session. Its fields:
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
 *   active                       the run that holds the tab (awaiting_person,
 *                                starting or going), absent when none
 *   newest                       the session's newest run
 *   rorder                       the runs kept, oldest first (a comma list)
 *   personRun, personRunAt       whether the person's own run is on, as the tab said
 *
 * Every script first checks the session is there and open and inside its
 * lifetime, and refuses ('missing', 'ended') otherwise: nothing is written for
 * a session that ended, even one an older process ended without deleting this
 * hash. One Redis instance (no cluster), as `scripts.ts`.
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
 *     is made once.
 */

/** The states a run's record ends in: it never changes after one but to refresh the same one. */
export const RUN_END_STATES = ["done", "stopped", "failed", "declined", "interrupted"] as const

/** The prologue of every run script: the session open, and `left`, the ms it has left. KEYS[1] session, ARGV[NOW] now. */
const SESSION_OPEN = (nowArg: string) => `
local s = redis.call('HMGET', KEYS[1], 'state', 'expiresAt')
if not s[1] then return {'missing'} end
if s[1] ~= 'waiting' and s[1] ~= 'paired' then return {'ended'} end
local now = tonumber(${nowArg})
local left = (tonumber(s[2] or '') or 0) - now
if left <= 0 then return {'ended'} end
local ENDS = {done = true, stopped = true, failed = true, declined = true, interrupted = true}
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
redis.call('PEXPIRE', KEYS[2], left)
return {'set'}
`

/**
 * Starts a run from its quote, in one step: the quote is there, unexpired and
 * made for this plan and video (its hash); no run holds the tab; then the
 * quote is used up, and the run is made. Its total is debited against the
 * person's limit when what is left covers it (or it costs nothing): the run is
 * `starting`. Otherwise nothing is debited and the run waits for the person
 * (`awaiting_person`). A limit that cannot be read as a number is no limit:
 * nothing is debited, and the person is asked.
 * KEYS: session, runs. ARGV: quote id, plan hash, now (ms), run id, the run's
 * meta JSON, the most runs kept.
 * Answers {'starting' | 'awaiting_person', left after (a number as text), limit set '1'/'0'},
 * {'quote_expired'}, {'quote_mismatch'}, {'run_busy', run id}, {'missing'} or {'ended'}.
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
      f(old, 'created'), f(old, 'reason'), f(old, 'qid'), f(old, 'qextra'), f(old, 'answered'), f(old, 'adebit'), f(old, 'panel'), f(old, 'jobs'))
    table.remove(runs, i)
  else
    i = i + 1
  end
end
redis.call('HSET', KEYS[2], 'rorder', table.concat(runs, ','))
redis.call('PEXPIRE', KEYS[2], left)
local after = (limit or 0) - spent
return {state, tostring(after), limit and '1' or '0'}
`

/**
 * A run the tab refused to start, or never received: it ends `failed` with
 * why, and what was debited for it is credited back (nothing ran). With a
 * quote given, the quote is kept again for another start (only when the start
 * never reached the tab). Only a run still `starting` or `awaiting_person`
 * is touched.
 * KEYS: session, runs. ARGV: run id, reason, now (ms), quote id ('' for none), quote JSON.
 * Answers {'aborted'}, {'kept', state} (it had moved on), {'missing'} or {'ended'}.
 */
export const RUN_ABORT_SCRIPT = `${SESSION_OPEN("ARGV[3]")}
local rid = ARGV[1]
local st = redis.call('HGET', KEYS[2], f(rid, 'state')) or ''
if st ~= 'starting' and st ~= 'awaiting_person' then return {'kept', st} end
local reserved = num(redis.call('HGET', KEYS[2], f(rid, 'reserved')))
if reserved > 0 then
  redis.call('HSET', KEYS[2], 'spent', math.max(0, num(redis.call('HGET', KEYS[2], 'spent')) - reserved))
end
redis.call('HDEL', KEYS[2], f(rid, 'adebit'))
redis.call('HSET', KEYS[2], f(rid, 'state'), 'failed', f(rid, 'reason'), ARGV[2], f(rid, 'reserved'), 0, f(rid, 'updated'), ARGV[3])
if (redis.call('HGET', KEYS[2], 'active') or '') == rid then redis.call('HDEL', KEYS[2], 'active') end
if ARGV[4] ~= '' and redis.call('HEXISTS', KEYS[2], 'q:' .. ARGV[4]) == 0 then
  redis.call('HSET', KEYS[2], 'q:' .. ARGV[4], ARGV[5], 'qorder', without(redis.call('HGET', KEYS[2], 'qorder'), ARGV[4]) .. ',' .. ARGV[4])
end
redis.call('PEXPIRE', KEYS[2], left)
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
  redis.call('PEXPIRE', KEYS[2], left)
  return {'starting', tostring(limit - spent)}
end
redis.call('HSET', KEYS[2], 'limit', limit)
redis.call('PEXPIRE', KEYS[2], left)
return {'set', tostring(limit - spent)}
`

/**
 * The panel's report of a run, kept only when newer (a higher seq) and only
 * along the run's lifecycle: a run waiting for the person can only be
 * declined or interrupted (it never runs before the person allowed it), and
 * a run that ended keeps its end (a later report of the same end refreshes
 * it). A run declined with no job started (in this report or any earlier
 * one) is credited back what was debited for it: nothing paid ran. An end lets go of the tab.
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
-- Once any report named a job, the run started paid work: a later report naming none never credits it back.
if tonumber(ARGV[10]) > 0 then redis.call('HSET', KEYS[2], f(rid, 'jobs'), '1') end
if to == 'declined' and tonumber(ARGV[10]) == 0 and not redis.call('HGET', KEYS[2], f(rid, 'jobs')) then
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
redis.call('PEXPIRE', KEYS[2], left)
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
redis.call('PEXPIRE', KEYS[2], left)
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
redis.call('PEXPIRE', KEYS[2], left)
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
redis.call('PEXPIRE', KEYS[2], left)
return {'interrupted'}
`

/**
 * Whether the person's own run is on in the tab, as the tab says it.
 * KEYS: session, runs. ARGV: '1' / '0', now (ms).
 * Answers {'set'}, {'missing'} or {'ended'}.
 */
export const PERSON_RUN_SCRIPT = `${SESSION_OPEN("ARGV[2]")}
redis.call('HSET', KEYS[2], 'personRun', ARGV[1], 'personRunAt', ARGV[2])
redis.call('PEXPIRE', KEYS[2], left)
return {'set'}
`
