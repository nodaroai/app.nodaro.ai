import { interruptGoingLua } from "./run-scripts.js"
import { interruptGoingExportsLua } from "./export-scripts.js"

/**
 * The session store's atomic steps, as Lua run in Redis. Each one checks and
 * writes in a single step, so two tabs claiming one link, or an end racing a
 * pairing, cannot both win. Every value read from a hash that may be missing
 * is defaulted with `or ''` before it is returned: a Lua false in a reply
 * table would cut the table short.
 *
 * These scripts assume ONE Redis instance (no cluster): several touch more
 * than one key, and `CREATE_SCRIPT` reads session keys it builds from the
 * members of a set, which a cluster would refuse (a script may touch only the
 * keys it is given, all in one slot).
 *
 * A script that writes a session hash first checks the hash is there and in
 * the state it expects: an HSET on a missing key would create a session with
 * no expiry.
 */

/**
 * What the person chose for the version a session was opened on, as the
 * pairing says it (`said`: absent when the tab said nothing), with why a
 * restore was refused (`reason`, '' for none) and the version the page asked
 * the person about (`asked`): written only when `asked` is the session's own
 * version and none is written yet. Run inside the pairing's own step, once it
 * has succeeded; no other step writes it, so it is final once the tab has
 * paired.
 */
const VERSION_OUTCOME_LUA = (sessionKey: string, said: string, reason: string, asked: string) => `if ${said} and ${said} ~= '' and ${asked} and (redis.call('HGET', ${sessionKey}, 'version') or '') == ${asked} and (redis.call('HGET', ${sessionKey}, 'versionOutcome') or '') == '' then
  redis.call('HSET', ${sessionKey}, 'versionOutcome', ${said})
  if ${reason} and ${reason} ~= '' then redis.call('HSET', ${sessionKey}, 'versionReason', ${reason}) end
end`

/**
 * Opens a session, if the account holds fewer than the most it may. Counts the
 * account's sessions that are still open at `now` (the lapse rules of
 * `sessions.ts` `lapseOf`), drops the others from the account's set (reading a
 * lapsed one still ends it), and only then writes the new session — so two
 * opens at once cannot both take the last place.
 * KEYS: the account's set, the new session key, the link's pair key.
 * ARGV: the most open sessions, the session key prefix, now (ms), the grace
 * window (ms), the new session id, the session key's lifetime (s), the link's
 * lifetime (s), then the new session's hash fields and values.
 * Answers 1 when opened, 0 when the account is full.
 */
export const CREATE_SCRIPT = `
local now = tonumber(ARGV[3])
local open = 0
for _, sid in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  local h = redis.call('HMGET', ARGV[2] .. sid, 'state', 'linkExpiresAt', 'expiresAt', 'lastSeenAt', 'pairedAt')
  local live = false
  local expires = tonumber(h[3] or '') or 0
  if h[1] == 'waiting' then
    live = now < (tonumber(h[2] or '') or 0) and now < expires
  elseif h[1] == 'paired' then
    local seen = tonumber(h[4] or '') or tonumber(h[5] or '') or 0
    live = now < expires and now - seen < tonumber(ARGV[4])
  end
  if live then open = open + 1 else redis.call('SREM', KEYS[1], sid) end
end
if open >= tonumber(ARGV[1]) then return 0 end
local fields = {}
for i = 8, #ARGV do fields[#fields + 1] = ARGV[i] end
redis.call('HSET', KEYS[2], unpack(fields))
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[6]))
redis.call('SET', KEYS[3], ARGV[5], 'EX', tonumber(ARGV[7]))
redis.call('SADD', KEYS[1], ARGV[5])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[6]))
return 1
`

/**
 * Pairs a tab with a waiting session, once, and reads the session's crew in
 * the same step (a pairing never answers without it).
 * KEYS: pair key, session key, crew key. ARGV: session id, the tab's user id,
 * its project id ('' for none), editorReady '1'/'0', the panel secret's hash,
 * now (ms), the rejoin token's hash, the command kinds the tab runs (a comma
 * list, '' when it named none), whether it draws the crew '1'/'0', and, only
 * when the tab said one, what the person chose for the version the session was
 * opened on, why a restore was refused ('' for no reason) and the version the
 * page asked about (`session-version.ts`: stored in the same step, and only
 * when that is the session's own version).
 * Answers {'paired', clientName, agentName, grant, expiresAt, crew ('' for
 * none)}, or {'gone'} (link used, expired or ended), {'wrong_account'} or
 * {'project_mismatch'} — the last two keep the link, so the right tab can
 * still use it.
 */
export const PAIR_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return {'gone'} end
local s = redis.call('HMGET', KEYS[2], 'state', 'userId', 'projectId', 'clientName', 'agentName', 'grant', 'expiresAt')
if s[1] ~= 'waiting' then return {'gone'} end
if s[2] ~= ARGV[2] then return {'wrong_account'} end
local asked = s[3] or ''
if asked ~= '' and asked ~= ARGV[3] then return {'project_mismatch'} end
local held = asked
if asked == '' then held = ARGV[3] end
-- Read before anything is written: a read that fails leaves the link unused.
local crew = redis.call('GET', KEYS[3]) or ''
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[2], 'state', 'paired', 'pairedAt', ARGV[6], 'lastSeenAt', ARGV[6], 'panelSecretHash', ARGV[5], 'rejoinHash', ARGV[7], 'heldProjectId', held, 'editorReady', ARGV[4], 'panelKinds', ARGV[8], 'drawsCrew', ARGV[9])
${VERSION_OUTCOME_LUA("KEYS[2]", "ARGV[10]", "ARGV[11]", "ARGV[12]")}
return {'paired', s[4] or '', s[5] or '', s[6] or '', s[7] or '', crew}
`

/**
 * Ends a session, once; its crew goes with it. Of its runs (`run-scripts.ts`),
 * nothing that could still be spent outlives it: every run still going ends
 * `interrupted` (reason `session_ended`, keeping what was debited for it), and
 * the quotes, the spending limit, the run holding the tab and the person's run
 * flag are deleted. The runs' records are kept, read-only, as long as the
 * ended session itself (no run script writes to an ended session).
 * Of its exports (`export-scripts.ts`), every export still going ends
 * `interrupted` (`session_ended`), and the person's allowance and the export
 * holding the tab are deleted; the records are kept read-only the same hour.
 * KEYS: session key, live key, adds key, crew key, runs key, exports key (an older process passes none).
 * ARGV: reason, by, now (ms), seconds to keep it.
 * Answers {'ended', userId, pairHash}, {'already', reason, by} or {'missing'}.
 */
export const END_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'state', 'endedReason', 'endedBy', 'userId', 'pairHash')
if not s[1] then return {'missing'} end
if s[1] == 'ended' then return {'already', s[2] or '', s[3] or ''} end
redis.call('HSET', KEYS[1], 'state', 'ended', 'endedReason', ARGV[1], 'endedBy', ARGV[2], 'endedAt', ARGV[3], 'streamId', '')
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[4]))
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[4]))
redis.call('DEL', KEYS[2], KEYS[4])
if redis.call('EXISTS', KEYS[5]) == 1 then
${interruptGoingLua("KEYS[5]", "'session_ended'", "ARGV[3]")}
  local spendable = {'limit', 'qorder', 'personRun', 'personRunAt'}
  for _, field in ipairs(redis.call('HKEYS', KEYS[5])) do
    if string.sub(field, 1, 2) == 'q:' then spendable[#spendable + 1] = field end
  end
  redis.call('HDEL', KEYS[5], unpack(spendable))
  redis.call('EXPIRE', KEYS[5], tonumber(ARGV[4]))
end
if KEYS[6] and redis.call('EXISTS', KEYS[6]) == 1 then
${interruptGoingExportsLua("KEYS[6]", "'session_ended'", "ARGV[3]")}
  redis.call('EXPIRE', KEYS[6], tonumber(ARGV[4]))
end
return {'ended', s[4] or '', s[5] or ''}
`

/**
 * A stream left: forget it only where it is still the one named, so an older
 * stream closing never takes a newer one's place.
 * KEYS: live key, session key. ARGV: the stream id. Answers 1 when the live key was its.
 */
export const DETACH_SCRIPT = `
local removed = 0
if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('DEL', KEYS[1])
  removed = 1
end
if redis.call('HGET', KEYS[2], 'streamId') == ARGV[1] then
  redis.call('HSET', KEYS[2], 'streamId', '')
end
return removed
`

/**
 * A stream attaches: it is named the session's stream and live, and counts
 * one up on the session's attach counter — in one step, so of two streams
 * attaching at once the one with the higher count is the one named live, and
 * only the older closes. A session that is not paired is left alone.
 * KEYS: session key, live key. ARGV: the stream id, now (ms), the live mark's lifetime (s).
 * Answers the stream's count (1 or more), or 0 when the session is not paired.
 */
export const ATTACH_SCRIPT = `
if redis.call('HGET', KEYS[1], 'state') ~= 'paired' then return 0 end
local seq = redis.call('HINCRBY', KEYS[1], 'attachSeq', 1)
redis.call('HSET', KEYS[1], 'streamId', ARGV[1], 'lastSeenAt', ARGV[2])
redis.call('SET', KEYS[2], ARGV[1], 'EX', tonumber(ARGV[3]))
return seq
`

/**
 * The tab's heartbeat, in one step: the session is still there and paired, its
 * project is the one held (or a first one is adopted), it was seen now, what
 * the tab runs and whether it draws the crew are as it says now, and the
 * stream the heartbeat names is live again — only if it is still the session's
 * stream, so a heartbeat of a stream that left never names it live, nor takes a
 * newer stream's place.
 * KEYS: session key, live key. ARGV: the tab's project id ('' for none), the
 * stream it names ('' for none), now (ms), the live mark's lifetime (s), the
 * grace window (ms), the command kinds the tab runs (a comma list, '' when it
 * named none), whether it draws the crew '1'/'0'.
 * Answers {'connected'} or {'tab_away'} (no stream live), {'missing'} (no such
 * paired session: nothing written), {'ended', reason, by}, {'lapsed', reason}
 * (past its grace window or its lifetime: the caller ends it) or
 * {'project_changed'} (another project is open: the caller ends it).
 */
export const HEARTBEAT_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'state', 'heldProjectId', 'streamId', 'lastSeenAt', 'pairedAt', 'expiresAt', 'endedReason', 'endedBy')
if s[1] == 'ended' then return {'ended', s[7] or '', s[8] or ''} end
if s[1] ~= 'paired' then return {'missing'} end
local now = tonumber(ARGV[3])
if now >= (tonumber(s[6] or '') or 0) then return {'lapsed', 'session_expired'} end
local seen = tonumber(s[4] or '') or tonumber(s[5] or '') or 0
if now - seen >= tonumber(ARGV[5]) then return {'lapsed', 'tab_closed'} end
local held = s[2] or ''
if held ~= '' and held ~= ARGV[1] then return {'project_changed'} end
if held == '' and ARGV[1] ~= '' then
  redis.call('HSET', KEYS[1], 'lastSeenAt', ARGV[3], 'heldProjectId', ARGV[1], 'panelKinds', ARGV[6], 'drawsCrew', ARGV[7])
else
  redis.call('HSET', KEYS[1], 'lastSeenAt', ARGV[3], 'panelKinds', ARGV[6], 'drawsCrew', ARGV[7])
end
if ARGV[2] ~= '' and (s[3] or '') == ARGV[2] then
  redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[4]))
  return {'connected'}
end
if redis.call('EXISTS', KEYS[2]) == 1 then return {'connected'} end
return {'tab_away'}
`

/**
 * Takes `count` frame images from an account's budget for the clock hour, or
 * none when they do not all fit.
 * KEYS: the account's budget key for the hour. ARGV: count, the hour's budget, the key's lifetime (s).
 * Answers 1 when taken, 0 when refused.
 */
export const FRAME_BUDGET_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
local count = tonumber(ARGV[1])
if used + count > tonumber(ARGV[2]) then return 0 end
redis.call('INCRBY', KEYS[1], count)
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
return 1
`

/**
 * Gives back frame images that were reserved and not stored (`frame-budget.ts`):
 * never below nothing, and only to the hour they were taken from.
 * KEYS: the account's frame count for that hour. ARGV: how many. Returns how many were given back.
 */
export const FRAME_RELEASE_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
local back = math.min(used, tonumber(ARGV[1]))
if back > 0 then redis.call('DECRBY', KEYS[1], back) end
return back
`

/**
 * A reloaded tab rejoins its paired session: checks the rejoin token and
 * rotates it, with the panel secret, in one step — so of two tabs holding one
 * token (a duplicated tab), exactly one rejoins. The old stream is no longer
 * named live, and no command goes to it. The session's crew is read in the
 * same step (a rejoin never answers without it).
 * KEYS: session key, live key, crew key. ARGV: the rejoin token's hash, the
 * tab's user id, its project id ('' for none), editorReady '1'/'0', the new
 * panel secret's hash, the new rejoin token's hash, now (ms), the grace window
 * (ms), the command kinds the tab runs (a comma list, '' when it named none),
 * whether it draws the crew '1'/'0'. A rejoin never writes what the person
 * chose for the session's version: only the pairing does.
 * Answers {'rejoined', clientName, agentName, grant, expiresAt, crew ('' for
 * none)}, or {'missing'} (no such session, or another account's: the two are
 * answered alike, so a session id's existence is never told to another
 * account), {'refused'} (no such token), {'ended', reason, by}, {'lapsed',
 * reason} (past its grace window or its lifetime: the caller ends it),
 * {'project_changed'} (another project is open: the caller ends it) or
 * {'project_mismatch'} (no project open yet: nothing changes).
 */
export const REJOIN_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'state', 'userId', 'rejoinHash', 'heldProjectId', 'clientName', 'agentName', 'grant', 'expiresAt', 'lastSeenAt', 'pairedAt', 'endedReason', 'endedBy')
if not s[1] then return {'missing'} end
if s[2] ~= ARGV[2] then return {'missing'} end
local stored = s[3] or ''
if stored == '' or stored ~= ARGV[1] then return {'refused'} end
if s[1] == 'ended' then return {'ended', s[11] or '', s[12] or ''} end
if s[1] ~= 'paired' then return {'refused'} end
local now = tonumber(ARGV[7])
if now >= (tonumber(s[8] or '') or 0) then return {'lapsed', 'session_expired'} end
local seen = tonumber(s[9] or '') or tonumber(s[10] or '') or 0
if now - seen >= tonumber(ARGV[8]) then return {'lapsed', 'tab_closed'} end
local held = s[4] or ''
if held ~= '' and ARGV[3] == '' then return {'project_mismatch'} end
if held ~= '' and ARGV[3] ~= held then return {'project_changed'} end
if held == '' then held = ARGV[3] end
-- Read before anything is written: a read that fails leaves the old token working.
local crew = redis.call('GET', KEYS[3]) or ''
redis.call('HSET', KEYS[1], 'panelSecretHash', ARGV[5], 'rejoinHash', ARGV[6], 'lastSeenAt', ARGV[7], 'editorReady', ARGV[4], 'heldProjectId', held, 'streamId', '', 'panelKinds', ARGV[9], 'drawsCrew', ARGV[10])
redis.call('DEL', KEYS[2])
return {'rejoined', s[5] or '', s[6] or '', s[7] or '', s[8] or '', crew}
`

/**
 * Declares a session's crew, replacing the one stored ('' clears it): only
 * while the session is open, and kept no longer than the session, so a write
 * racing the session's end never leaves a crew behind.
 * KEYS: session key, crew key. ARGV: the crew as stored ('' to clear it), now (ms).
 * Answers 'set', 'ended' (ended, or past its lifetime) or 'missing'.
 */
export const CREW_SET_SCRIPT = `
local s = redis.call('HMGET', KEYS[1], 'state', 'expiresAt')
if not s[1] then return 'missing' end
if s[1] ~= 'waiting' and s[1] ~= 'paired' then return 'ended' end
local left = (tonumber(s[2] or '') or 0) - tonumber(ARGV[2])
if left <= 0 then return 'ended' end
if ARGV[1] == '' then
  redis.call('DEL', KEYS[2])
else
  redis.call('SET', KEYS[2], ARGV[1], 'PX', left)
end
return 'set'
`
