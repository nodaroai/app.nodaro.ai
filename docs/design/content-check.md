# Content Check — Design Note

## Summary

A deployment may need to look at what it sends to some suppliers, and at what
comes back, beyond what those suppliers check themselves. The **content
check** makes that a registration: a deployment installs one checker, and the
platform asks it at two hooks, the **request** (just before a supplier is sent
a generation) and the **result** (just before that job completes).

The suppliers it may be asked about are the alternate route, fal, Replicate
and the default provider (`kie`). The default provider is checked at the
request hook only: its results are never checked ("The default provider",
below).

What a checker looks for is its own. Nothing in this repository names it; a
public description would explain how to get around it. With **no** checker
installed every hook returns at its first line, nothing is checked or
recorded, and the platform behaves as it did before. Until a hook is first
saved in a mode that sends answered texts, nothing asks the check's record
either: a job read, a run's copy of a failure and a send read only a mark the
cached settings carry ("Which jobs went with answered texts", below).

## Modes

Each hook is set on its own, per environment, on Admin → Content Check, and
both start `off`. A checker answers `pass`, `fail` or `skipped`, may mark an
answer severe, and with a `pass` may give replacement texts. The platform alone
decides what an answer does, from one table (`lib/content-check.ts`):

| Mode | A `fail` | A `pass` with replacement texts | Severe | `skipped` |
|---|---|---|---|---|
| `off` | not asked | not asked | not asked | not asked |
| `record` | recorded as `would_block`; the run goes on | recorded as `would_rewrite`; the request's own texts are sent | blocked | recorded; the run goes on |
| `enforce` | blocked | the replacement texts are sent, recorded as `rewritten` | blocked | recorded; the run goes on |

In `enforce` a failing request is refused before it is sent and not charged,
or sent with its text adjusted; a failing result is withheld, and on a
deployment with credits its charge is kept ("A blocked result's charge",
below). A checker that only says it would replace a text, giving none, has nothing to
apply: the request's own texts are sent, recorded as `would_rewrite`. A check
that cannot answer does what the checker declared, in either mode.

A replacement text is a final text like the one it replaces, and goes through
the same last steps (`lib/content-check-fit.ts`):

- where the platform cuts a request's own text to its model's limit (an
  image prompt's, a video prompt's or a negative prompt's, read off the
  model), the replacement is cut the same way, so it never sends more than
  the text it stands for could; elsewhere only the bound below applies;
- it is asked of the deployment's content guard (`lib/content-guard.ts`), as
  every final text is: a refusal there ends the request as the guard's own
  block, the check recorded as `blocked` (the request never went with those
  texts) and no text kept;
- in `enforce`, a replacement longer than the platform reads
  (`CONTENT_CHECK_REPLACEMENT_MAX_UNITS`) makes the answer one in a shape the
  platform does not read, so it is handled as a check that cannot answer. In
  `record`, which never sends a replacement, such an answer is read as any
  other (recorded as `would_rewrite`).
- in `enforce`, a replacement that is blank (empty or whitespace only), or
  that the cut above brings back to the very text it replaces or to blank,
  makes the answer unreadable the same way (decided 2026-12-10): the check
  asked for a change the send cannot carry, so it is never read as "no
  replacement". In `record` a blank replacement is no rewrite.

## Where it is asked

A job row does not always hold what a supplier is sent: a route assembles the
final prompt, a workflow step's row is a placeholder, a plugin builds its own
request mid-run. So the request hook sits at the send itself, in the one place
each supplier's requests leave the platform:

| Supplier | Send point | What it sees |
|---|---|---|
| The alternate route | each send of a request to the route (a video job's, an image job's, a plugin's segment's), checked once before anything about it is written: before the job is claimed for the route, or a segment's start is recorded (`lib/content-check-routes.ts`) | the prompt, the frames, references and keyframes, the reference videos |
| A supplier reached through its own client | the client's send function, the only place that supplier is called from (`lib/content-check-send.ts` is the check it runs first) | the fields the caller declares |
| The default provider (`kie`) | each of its clients' creates, before the request goes and once for all its resends (`checkKieSend`, "The default provider" below) | the fields each send declares |

Every caller of such a client's send function declares, as a required
argument, either the fields that carry its texts, pictures and videos, or
`exempt` with a reason. On fal and Replicate the exempt sends are those that
make no picture or video from the request (speech to text, splitting or making
sound, depth maps, masks, training a model). The default provider follows the
same rule (decided 2026-12-10): a send that makes sound only is not checked;
one that makes or edits a picture or a video is, with its texts and the
pictures and videos it is given. A mask is never sent to the check, and
neither is sound. A request resumed after a restart was checked
when it was first sent.

The checker may answer with replacement texts; in `enforce` the send then
carries them in the same fields, in a copy of the request: the job keeps the
text its owner wrote. In `record` mode the platform only records that it would
have.

On the alternate route the answer is kept for the whole send: a second start
after a refusal, and a start after a wait for room, send the first answer and
are not checked again. A run picked up again by another process is checked
again.

A request the route was offered may still go to the default provider: the
route refused its start, its task failed or expired, its claim could not be
written, or the recovery resends a run whose worker died around the start.
Every such send carries the texts the check answered, never the job's own.
The route's request reads each text from its field of the prepared request
as it is, so each answer goes back into the field it was read from
(`lib/alternate-route-request.ts` `defaultBodyAnswered`). The default request
saved with the claim (in the job's input, under a server-only key that no
read of a job carries) is the prepared request with the answered texts, saved
with the texts the check was asked:

- the worker's fallback, and the recovery's resend, send it;
- the same job picked up again after its fallback prepares its request again,
  its media included, and sends it with the answered texts, when its texts
  are the ones the check was asked;
- a later send of the job after a fallback that carried answered texts (a
  request rewritten after the default provider refused the first) is a
  request of its own: it is checked as one, and sent as its check answers it,
  never with the earlier send's texts;
- a later send after a fallback whose check passed the job's texts (or ran
  no check) goes as its runner prepared it, and is not checked again.

Four cases fail instead, refunded:

- a later request of a job whose texts the check answered, which the check
  cannot read (one the route does not take);
- a run priced at the platform's own price that would step aside to the
  default provider after its check answered other texts;
- a job whose route record saved an answered request but never fell back
  (its run lost its task before a fallback was written): neither the saved
  request nor the job's own texts are sent;
- a job whose request the check answered with other texts, about to go to the
  default provider with no check of this send: in a process with no route
  service, or a platform-priced send that steps aside before its check. The
  job's own route record decides first; a job without one that says so asks
  the check's record of the route's own checks, whichever process wrote it
  (`lib/content-check-replaced.ts`). A check of another supplier's send is not
  the route's, and refuses nothing here.

An image job decided for the route at the platform's price that goes to the
default provider after its check is sent the answered prompt in the same way.

The result hook sits in the completion funnel (`markJobCompletedDetailed`,
`workers/shared.ts`), ahead of the job-policy result gate. It runs only for a
job whose request was checked: one indexed read of the request's record in
this environment names the supplier, model and job type. It looks at each
picture the job stored (every one of a set) or its video, never a thumbnail.

## The default provider

Decided 2026-12-10. The default provider (`kie`) is the fourth supplier, at
the request hook only.

- **A request mode of its own, off until an admin sets it.** Its mode
  (`suppliers.kie`: `off`, `record` or `enforce`) is stored beside the
  suppliers' switches and is the one its requests run in: the request hook's
  mode never applies to it, and the result hook never checks it. It is `off`
  on every deployment: a settings row saved before it existed reads it as off,
  and a save from an admin page that predates it keeps the stored mode. A save
  that sets it to `enforce` writes the replacements mark too, as a hook in
  `enforce` does. In `record` it never sends a text its own check answered.
  Apply migration 943 first: the check's record names its supplier, and a
  database without the migration cannot record a check of `kie` (the send
  goes on, logged). Until the database takes it, the admin save refuses any
  mode but `off` ("apply the pending database update first"): it asks the
  database once (the admin list of checks, which the same migration changes
  with the record's constraint), keeps a yes for good and asks a no again
  after 30 seconds. The migration adds the constraint `NOT VALID`: Postgres
  enforces it on every row written or updated, and nothing scans the table
  under the migration's lock.
- **Only a checker that lists it.** A checker declares the suppliers it
  judges (`suppliers` in the contract); one that lists none, or an empty
  list, judges the three it always has (`alternate-route`, `fal`,
  `replicate`), never `kie`. The platform never asks a checker about a
  supplier it does not list: such a send is inert, with no read of its own.
  The admin view serves the list (`checker.suppliers`) and every supplier it
  leaves out (`notJudged`): the page marks each, lets its switch be turned
  off only, and offers only Off for the provider's mode, saying why. The save
  refuses a change of the provider's mode to `record` or `enforce` while the
  installed checker does not judge it (a stored mode left as it is never
  blocks another save). Off can always be chosen and saved, whatever the
  checker, the probe or the database.
- **Every send declares.** Each create of the provider's clients takes, as a
  required argument, the fields its request carries (`KieSendCheck`; the lane
  declarations are `providers/kie/content-check-fields.ts`) or `exempt` with a
  reason. Its texts (a prompt, a negative prompt, a shot's prompt, a subject's
  description) and its input pictures and videos are read, `list[].field`
  reading the field of each object of a list; a sound and a mask never are.
  A subject's, an element's or a character's name is read too, but never
  replaced (`fixedTexts`): the prompt mentions it and the provider holds it to
  a pattern, so in `enforce` an answer that would replace one refuses the
  request before anything is sent, and in `record` nothing changes. An
  answered text is cut to the limit its send declares (`maxChars`: a
  subject's or an element's description), then to its model's prompt limit
  as the request's own prompt is; a shot's prompt, whose own limit is
  declared nowhere in the repository, is held to its model's prompt limit. A
  replacement that is blank, or that this fitting brings back to its text or
  to blank, makes the answer unreadable (what `onFailure` declares), never
  "no replacement". The exempt sends: every send that makes sound
  only (sound only: not checked, decided 2026-12-10), speech to text,
  converting or finalizing a finished task of the job, a larger copy of a
  finished video, and the content check's own task. A lip-sync or a talking
  video is checked for its pictures and its prompt; the sound it is given is
  not. Plain LLM chat calls are not checked: they are not sends of these
  clients.
- **No cost when off.** With no checker installed, or a send declared exempt,
  the send skips the check with no `await` of its own
  (`kieSendInert(…) ? input : await checkKieSend(…)`), and the request on the
  wire is the request as given. With a checker and the provider's mode off, a
  send skips it the same way while the process holds settings it
  read or confirmed within the settings version's own window (about a second,
  `currentContentCheckSettings`); past that window it awaits the cached
  settings once, as every check does, which renews them. When it is on, the
  check reads the job's row for its owner and type, as every supplier's does.
- **In `enforce`**, a prompt the check answers goes out with the answered
  texts, in their own fields, in a copy of the request: the job keeps its
  owner's text, and the texts are kept for admins as every rewrite's are. A
  failing picture or video refuses the request before anything is sent or
  charged: the final, refunded block every supplier's is. In `record` it is
  recorded only.
- **Never its results.** The result hook reads only the request checks of the
  other three suppliers (`CONTENT_CHECK_RESULT_SUPPLIERS`): a result of the
  default provider is never checked, blocked, kept or refunded by the check,
  whatever the result hook's mode. Admin → Content Check says so beside the
  Result check.

### One check per request

The default provider's sends repeat a request in several ways; none of them
asks the check twice, and none goes with other texts than the first answer:

- a resend after a task the provider timed out: the client checks once,
  before the first send, and every resend sends that request;
- the same request sent again in the job (an edit resend, a second model, the
  job run again in the same process): the process keeps each request a check
  answered (`lib/content-check-prepared.ts`, memory only, by job), and a send
  whose every text was asked or answered there, and whose every picture and
  video that check saw by its address, goes with that answer, unasked;
- a request the alternate route's check answered, sent to the default
  provider after the route (a fallback, a step aside, a claim that did not
  land): its texts are the route check's answer, and it is not checked again.
  In the same process the route's check is a kept request like any other (so
  a fallback carrying a picture the route's check never saw is checked as its
  own request); a default send that carries the answered texts the route
  saved (`SendDefault`, a re-pick, the recovery's resend) declares the lane's
  pictures and videos and no text (`routeAnsweredSend`): its texts are never
  asked again; in the process whose route check saw the same media nothing is
  asked, and anywhere else (another process, a picture the route's request
  never carried) the media alone is checked as the default provider's;
- the recovery's resends: a resend of a task the provider recorded sends what
  that task was sent with, and is not checked again; a resend of the route's
  saved default request has its texts never asked again when the route's
  check passed it in `enforce` before its claim (`SavedDefaultRequest.checkedIn`,
  the mode it ran in) or answered it (its media are declared as above), and is
  checked whole as the default provider's own otherwise: a route check in
  `record` covers no send in `enforce` (a refusal fails the job there,
  refunded, with the block's sentence).

A request sent again in another process before its task exists (a queue
retry after a create that failed) is checked again as its own request.

What is kept carries the mode its check ran in, and a send reuses it only in a
mode it covers: `enforce` covers `enforce` and `record`, `record` covers
`record` only. The default provider's send is judged by its own mode, which can
differ from the route's (the request hook's): a route check in `record` never
stands for a send in `enforce` (that send is checked as its own), and a send in
`record` never sends a text its own check answered (it goes with its own
texts). Nothing is kept while
the default provider's mode is off (nothing reads it then). The memory is
bounded by jobs (2,000), requests a job (8), about 16 MiB of texts and
addresses in all, and two hours; every write drops what has expired.

An object the default provider makes from a checked request and the platform
caches across jobs (a Gemini Omni character, made from a portrait and a
description) is cached under the provider's mode as well while it is on: one
made with the check off, or in `record`, is never reused by a request in
`enforce` (it is made again, and checked), nor the other way round.

## The suppliers' names

This repository names no supplier beyond a neutral label (`Alternate route`,
`fal`, `Replicate`, `KIE`). The installed plugin may give the names its admins
know, beside its checker (`PluginServices.contentCheckSupplierLabels`: a map
from supplier id to a name of 1 to 60 characters of plain text, with no
control, line-separator or bidirectional embedding, override or isolate
character; anything else is dropped with a log). The settings view serves them (`supplierLabels`), and
the settings, the checks table, its filter and a job's checks show them,
falling back to the neutral labels.

## What a block is

A request is blocked by a `fail` in `enforce`, by a severe answer in either
mode, and by a check that cannot answer when the checker declares that it
stops the run. Each takes the same path.

A blocked request stops the send before anything leaves the platform. The job
fails as a job-policy block does: a final failure with a `policy-block` hint
and the check's own sentence, its credits returned. It never moves to another
supplier: on the alternate route a block ends the run where it is, and neither
the default request nor another route is tried.

A blocked result fails the job through the job-policy gate's own block: its
output is withheld and the files the job stored are deleted (held for review
first, when the deployment holds them: below). Its credits are returned,
unless the block keeps its charge (below). Every other answer lets the
completion go on.

### A blocked result's charge

A result the check blocks in `enforce`, on a deployment with credits, with the
check's own answer, keeps its charge (decided 2026-12-09). A severe answer is
included. The job still fails, its output is withheld and its files are
deleted. It is charged exactly what its completion would have been charged,
and never more. Its owner reads: "This result was blocked by our content
rules. Credits for this run are not returned." The job's hint
(`kind: "policy-block"`) carries `creditsKept: true`, so the editor, the API,
the SDK and MCP all say the same.

The charge is kept only where the platform can settle it exactly as the
completion would have (`lib/content-check-charge.ts` `planKeptCharge`), and
only on the job's own reservation (`jobs.usage_log_id`), reserved at the
moment of the block:

- a managed hold whose lane recorded its ready charge: charged that charge;
- a job completing through the finalize funnel, with the settlement inputs of
  its own commit: settled by that same commit, its routed settle and its
  measured or metered charge included.

That one hold, kept with the mark (`keptHoldId`), decides everything after:
the settle, the sweep, an admin's refund and the admin list read what came of
it, never the job's other logs (a separately settled metered call, a side
hold). A job whose link is missing or names another log keeps nothing.

Everything else is refunded, as before, with the plain sentence:

- a block in `record`;
- a block from a check that could not answer;
- a block on a deployment without credits;
- a direct completion with no completion figures;
- a step a plugin settles later;
- a job whose check could not be recorded;
- a job a deliberate platform refund already covers;
- a job whose own reservation is not linked, or is not the reserved hold;
- a job whose hold was already committed before its completion (a metered
  step settled early): nothing is left to keep, and its settled charge is
  reversed as on every refunded block.

A use-case run's fee is refunded as on any failed run, and no creator earnings
are paid on a kept block. There is no action that releases a block judged
wrong: an admin grants credits instead.

The order is fixed:

1. The job is failed first, in one compare-and-set that also writes the mark
   (`jobs.billing_charged_block` and the completion's settlement inputs,
   server-only, migration 940), the kept sentence and its hint. A charge is
   never committed ahead of a failure that might then miss (a cancel that won
   the row). A write that met an error but landed (its answer lost) is
   recognised by the row's own hint, never taken for a lost race.
2. The files the job stored are deleted (held for review first, when the
   deployment holds them), before the settle: a settle can be slow, and a
   crash in it must not leave a blocked result at its addresses.
3. The charge is settled (`keepBlockedCharge`), through the finalize step-5
   settle itself (`lib/finalized-settle.ts`, handed in by the completion
   funnel), with the completion's own settlement inputs and no other cost.
   Every settle is a compare-and-set on the hold's `reserved` status, so a
   second settle charges nothing again.
4. The outcome is recorded on the check's row (`content_checks.charge_kept`).

When the mark cannot be written (a database that does not have migration 940
yet, or any other error), the block is written again without it, with the
plain sentence and the refund. A blocked result is never delivered for it.

A crash between the flip and the settle is finished by the reconcile cron's
pass (`sweepChargedBlocks`), which reads this install's `enforce` blocks whose
record is still open and due: never-tried first, then the longest overdue, at
most `KEPT_CHARGE_SWEEP_LIMIT` a tick. A record whose job is gone is recorded
as not kept. A routed run's open hold is left to its routed settlement, which
reads the mark too; the sweep still keeps its record's tries and reports it
past the hour like any other open kept charge (`routed_pending`). Nothing
refunds a kept charge on a guess: the managed settle refuses to settle a
marked failed job at anything but its ready charge, 0 included. A record is
never closed while the job still holds something: a kept hold missing from
the job's logs, with another of them still reserved, stays open (and is
reported past the hour).

On a database without migration 940 yet (staging shares production's
database and runs ahead of its migrations), the sweep has nothing to do and
the admin list is empty; neither logs an error per tick.

The migration closes the history: every `enforce` result block recorded
before the mark existed, whose record is still open and whose job carries no
mark, is recorded as not kept (`content_check_close_unmarked_blocks`, a
service-role function the migration runs once; it never closes the record of
a job that carries the mark, refunded or not).

What happens to a settle that never lands lives in one place
(`lib/content-check-charge.ts`: `keptChargeStillOpen`, with
`keptChargeRetryDelayMs`, `KEPT_CHARGE_REPORT_AFTER_MS` and
`KEPT_CHARGE_REPORT_EVERY_MS`), decided 2026-12-10: keep retrying, and give
admins an action.

- The sweep never gives up. Each time a charge is still open, its record
  (`content_checks`) notes when it is next tried (`charge_retry_at`), how many
  times it was tried (`charge_attempts`, a compare-and-set on the count it
  read, so two sweeps at once add one) and why it stayed open
  (`charge_retry_reason`: `settle_not_landed`, `routed_pending`, `read_failed`
  or `refund_not_landed`). The wait grows with the charge's age: 5 minutes in
  its first hour, 30 minutes in its first day, 6 hours after that. A charge
  that keeps failing therefore never crowds out a newer one.
- One still open an hour after its block is reported
  (`content-check-charge-not-kept`, severity error), and while it stays open
  the report is brought back as new at most once a day, so an alert nobody
  saw comes back. It is left reserved, never refunded. The report is resolved
  when the charge closes.
- Admin → Content Check lists these as **Stuck charges** (deployments with
  credits only): the job, how long ago it was blocked, the hold, the tries,
  the last reason and the next try; the hold is the kept hold's own size.
  Never a prompt, a text or media. Any admin sees the list. Its two actions
  per row move money, so they take the platform operator's gate, as saving
  the settings does (on a deployment-payer instance, only a configured
  operator). Only an open charge past its grace may be acted on: a closed one,
  or one blocked less than five minutes ago, answers 409 with why. Each action
  is written to `admin_actions` before it is taken; an audit row that cannot
  be written refuses the action with 503. A second row after it names what
  actually happened (`<action>_outcome`; audit rows are never edited):
  - **Settle now** runs the same settle the block and the sweep run
    (`keepBlockedCharge`). It is idempotent: the hold's own compare-and-set
    decides once, whoever gets there first. On a run an earlier decision
    refunded, it charges nothing and says so (`refunded-by-earlier-decision`).
  - **Refund** (`refundKeptCharge`) first sets the deliberate-refund precedence
    on the job (`billing_force_refund`, a compare-and-set on its failed row),
    so no settle that starts after the refund can charge it. Then it gives the
    kept hold back through the job's refund path (`refund_credits` releases a
    routed hold directly; its routed settlement then closes it as
    undelivered). Once that hold reads refunded, the job's settled metered
    calls and side holds are reversed (each once, by the database), its
    record says `charge_kept = false`, and the plain sentence goes back on the
    job. It files no report, and neither does a sweep that settles in the same
    moment. When a settle landed first, nothing is given back and the
    precedence it set is taken back (`already_settled`): the admin grants
    credits instead. A refund whose hold is not given back yet keeps its
    precedence and answers `refund_pending`; the sweep finishes it (the hold,
    then the metered calls), refunded and never charged.
- A settle that read the mark before the refund asked and lands after it
  (one already under way) leaves the run charged although a refund was asked.
  That is never silent: whoever sees the committed hold beside the precedence
  (the settle itself, or the sweep, including after a precedence that could
  not be taken back) records the charge as kept and reports it
  (`content-check-charge-kept-despite-refund`, severity error): the charge
  stands, and an admin grants the credits if the refund should stand.

The rare cases:

- a deliberate platform refund (`billing_force_refund`) always wins over the
  mark, in every reader. A run's release after a kept charge reverses that
  charge, as it reverses every charge of the run;
- a provider reconcile that fails and refunds the same job in the moment
  between the flip and the settle wins: the user keeps the refund, the job's
  sentence stops saying its credits are kept, and it is reported
  (`content-check-charge-refunded`);
- a managed hold whose ready charge was 0 charged nothing: it is recorded as
  not kept and its sentence corrected, with no report.

A failure of the hook's own (a record it cannot read) lets the run go on,
logged. The checker declares whether a check that cannot answer stops the run:
one that throws, answers in a shape the platform does not read, or gives no
answer within the wait the checker asks for (kept within the platform's own
range). Either way the record names what went wrong. A job's own end
(cancelled, stopped) is never the check's failure.

### A blocked result's held files

A result the check blocks can keep its files for 7 days (a constant,
`CONTENT_CHECK_HOLD_DAYS`) so an admin can review the block, instead of losing
them at once (decided 2026-12-09). It is off by default on every deployment
(`CONTENT_CHECK_HOLD_FILES`, docs/deployment.md), set on EVERY service of an
install (the API, which runs the reconcile cron and the admin route, and every
worker). With it off, a block holds nothing and copies nothing; two things run
whatever it says (decided 2026-12-10): every blocked result's public addresses
are dropped from the edge cache where a purge is configured, and the reconcile
cron's clean-up of held files (two reads of an empty partial index a tick when
nothing is held).

**Must be true before it is turned on** (the operator checklist is in
docs/deployment.md). The held files sit in the media bucket itself, under
`held/content-check/<job>/<128-bit random>/<name>`, and the bucket is public
on the cloud deployment. So, first:

1. the media hosts refuse the path `/held/*` at the edge, on the decoded path
   and on the image and media transform paths too, beside the rule that refuses
   `/evidence/*`, on every host serving `R2_PUBLIC_URL` and
   `R2_PUBLIC_FALLBACK_DOMAIN`;
2. the bucket has no other public address (an R2 bucket's own **r2.dev**
   address is off, or covered by the same rule);
3. from outside, a canary object under `held/` is refused on each public host,
   in each spelling listed in the checklist.

The edge rule stays in place as long as anything exists under `held/`. A
self-hosted bucket on a custom endpoint (`R2_ENDPOINT`) is given a policy that
denies `held/*` when the API boots (`ensureStorageBucket`); a failed write is
only logged, so the operator checks the policy is in place. Nothing in the code
can check any of this.

**What is held.** Only a block the checker did not mark severe (a severe
block's files are deleted at once, as before), with a record of the check, on
a deployment that deletes (`STORAGE_DELETES=skip` holds nothing). The files
held are exactly the ones the block deletes: the job's own output files, and
what its video store kept beside them (a kept original, a raw clip). Another
job's file the output names is neither held nor deleted. A held copy does not
count against its owner's storage, and its owner can reach none of it: the
job, its error and every read of it are what they were without a hold.

**The order** (`lib/content-check-hold.ts`). The gate decides the hold once,
before the job is failed, and fails it with `keepStoredObjects`: the failure
deletes nothing of the job's stored files and hands back the row it failed
(the stored keys it read). Then:

1. Right after the failure, before the refunds, the settle or anything slow,
   the check's record takes the planned held keys, the source keys,
   `held_until`, `held_state = 'pending'` and the record's claim
   (`held_attempt_at`; migration 945). A record that cannot take it (a
   database without the migration included) holds nothing: the files are
   deleted as without a hold, and nothing is copied. From here on, a process
   that dies leaves a `pending` record the sweep finishes.
2. Each file is copied to its held key, all within two minutes: private
   whatever the deployment's public object ACL is, and stored with
   `Cache-Control: private, no-store`. A source already gone, a file larger
   than one copy call takes, a copy that fails or one not reached in time is
   recorded as not held.
3. The block's own deleters run, the same ones as without a hold: the store's
   own record claimed and given back, a set's pictures, the output files
   deleted and their storage given back. Every file is deleted, held or not.
   A stored key found since the plan is planned before any copy; one the plan
   cannot take (its record write failed) is never copied, is deleted with the
   rest, and is recorded as not held.
4. The record is marked `held`, each file's outcome recorded: only when the
   job's store record was read and its claims ran. A store record that cannot
   be read is never taken as "nothing stored": the record stays `pending`, and
   the sweep plans any stored key it then finds before copying it.
5. LAST, after the money (the kept charge's settle, or the refund and its
   record), the public addresses are dropped from the edge cache, within 15
   seconds in all; it never delays or fails the block.

On a kept charge, steps 2 to 4 come before the settle, as the plain delete
does; on a refunded block, after the refund.

**One runner at a time.** A runner works on a record only under its claim,
renewed by a compare-and-set before each copy and before the deleters, and the
final mark lands only under it. A runner that lost the record stops where it
is: two runners never both delete or both give the same bytes back. Another
runner takes a record only once its claim is older than 10 minutes: a block
applied again to a record a live runner holds claims, deletes and gives back
nothing.

**Every blocked result is purged at the edge**, held or not: a severe block,
the switch off, and every fallback above go through the same purge
(`purgeBlockedResultAddresses`), last, after their deletes and the money,
bounded to 15 seconds for the whole job. With the switch on, a purge not
configured or failed is an alert and a report (`content-check-held-not-purged`).
With it off, not configured is silent and a failure is one warning in the log,
no alert and no report. If the files module cannot be loaded at all, the block
deletes the files as it did before the hold existed, the money moves as
always, and the failure is logged once per process.

**Clean-up**, in the reconcile cron, on every tick, whatever the switch says
and whether or not a checker is registered in that process, only where
storage deletes are on. This install's records only, at most 50 of each a
tick, each on its own (claimed first, so a failing one waits ten minutes
instead of blocking the others):

- a `pending` record unclaimed for 10 minutes and not yet expired is finished:
  copied only while the switch is on and the record is not severe (the sweep
  reads the severity again), then steps 3 to 5;
- ANY record past `held_until`, `pending` or `held`, has its held copies
  deleted and is marked `purged` once storage confirms every key gone; a
  `pending` one has its public files deleted and purged at the edge first.
  The expiry is the one condition, so no held copy outlives its 7 days;
- only with the switch on, once a day: held files older than 8 days that no
  `pending` or `held` record of their job names are deleted. The match is by
  the job id in the key, then by the exact key, against records of any install
  (staging and production share the bucket and the database). It relies on
  the hold (7 days) being shorter than this age (8 days), and on the record
  being written before any copy.

A database without migration 945, or without the table, has nothing held:
every read answers nothing to do, with no error per tick. The sweeps' index is migration 946, built in a
transaction of its own.

**Viewing.** Admin → Content Check and the admin job page offer **Held files** only on a blocked
result with at least one file held (the checks list carries each blocked
result's hold state and held count, never a key: a hold finished with the
switch off, or whose every copy failed, offers nothing). A picture up to 20 MB is shown inline; a video can be previewed in the dialog or downloaded. For a single output video with a recorded frame time, playback opens paused at that sample. **Jump to flagged frame** returns to it. A sound, other file or larger picture can be downloaded. Any admin may view them, like the page's other reads. The
manifest names counts, kinds, sizes, the state and the expiry, never a key or
an address. Each file is streamed through the API, only while its record holds
it, and only after its `admin_actions` row (`content_check_held_view`) is
written; every request that streams writes one, a ranged one too, and one that
cannot be written serves nothing (503). A file is served private, never
cached, `nosniff`, with a sandboxing content security policy, inline only as a
picture, video or audio type, and as a download otherwise.
**Release video.** A platform operator can restore a held, non-severe, settled
single MP4 generation with its optional PNG thumbnail. One click marks the
block wrong, restores the job and adds the video to the owner's private
media picker without sharing it. If the owner removes the video from the
picker, repeating the release will not add it back. Release keeps the
original charge and does not restart a workflow. The original decision
and release audit remain. The private review copies still expire on schedule.
The button is absent for expired or incomplete holds, deleted or restricted jobs,
and until the database supports release.

**Unreachable in code.** `held/` is a kept prefix: the media bucket's delete
helpers skip it, and only the hold's own delete removes a held key
(`lib/held-objects.ts`). No writer writes a held key and only the private hold writer and the operator release copy use one, and no public address is built for one (`r2Url`). The byte
readers answer one as not present; only the admin's stream reads its bytes.
The metadata readers (a HEAD for size and type) still answer for a held key:
they give no bytes. A held path in any spelling is never a job's own file
(`isOwnedObjectKey`). The job input gate, the download and image proxies and
the cover checks refuse an address naming the held or evidence prefix in any
spelling that decodes or normalises to it (`lib/reserved-storage-paths.ts`:
`%68eld/`, `held%2F`, `//held/`, `./held/`, `..` segments, any case). No log
line or error names a held key's random part, whatever its spelling. What the
code cannot do is stop the bucket's own public hosts from serving the path:
that is the edge rule above.

### Which jobs went with answered texts

A supplier's error may quote the request it was sent, and a supplier's own
failure text can reach a job's failure sentence as well as its words. So the
failure text of a failed job whose request went with texts the check answered
(the provider's words, `error_detail`, and the failure sentence,
`error_message`) is read by admins alone: anyone else reads no words and a
neutral sentence. The columns keep them as they came, and nothing is added to
the failure write. A read is what decides, at one read point
(`lib/provider-words-readers.ts` `jobsFailureTextFor`):

- every read of a job that serves its failure text to someone who is not an
  admin passes it: the jobs API, the MCP job tools, their wait and task
  status, a single job's diagnosis, a webhook's body, a standalone job read
  as a run (by id, its stream, both run lists), a session's feed, the Trash,
  and a plugin's reads of its jobs. Each asks the check's record once for the
  rows that carry failure text (a page of a list included), and withholds it
  for such a job; an admin's read asks nothing;
- a copy of a job's failure that others read is made as a reader who is not
  an admin reads it, decided when it is written: the workflow run's failed
  node (`services/workflow-engine/node-executor.ts`, its poll and the stop
  rule's gap alike), the recovery's copy onto a run's states, an
  assistant-started job's outcome on its conversation's stored graph, a
  pipeline stage's failure, and a video analysis's failure that becomes its
  parent's. So a run's states, its live events, its diagnosis
  and an app run's view carry neither the words nor the sentence, for admins
  too (the job keeps them);
- a webhook's body is built through that same read when the event is first
  sent, and a resend or the delivery log serves the body as it was built.

`lib/__tests__/provider-words-totality.test.ts` holds this as an invariant:
every read of jobs whose columns name the failure sentence is counted and
classified, and passes the read point unless it is an admin route or one of
the reasoned exceptions that never hand the stored sentence to anyone (a
read-back of the platform's own sentence, a trend run's, whose public reads
get the platform's own, a job whose request never goes through a checked
send, a wrapper's failure written from its inner run's copy, a lookup no one
reads).

All the job's failure text is withheld, the platform's own included, since
the columns do not say who wrote it.

The check's record is asked only once the database may hold such a request.
The save that first puts a hook of any environment sharing the database in a
mode that sends answered texts (`enforce`) writes a mark first
(`content_check_replacements_applied`, a server-only settings row the generic
settings route refuses), and nothing clears it. A settings row of any
environment that puts a hook in such a mode counts as the mark too, however
it was written. The mark is per database, not per environment: the first
such save in ANY environment sharing the database turns the record's read on
for every environment on that database, for good. Every process reads it
with the settings it keeps cached. While it is not set, a job read, a run's
copy and a send read nothing more, whatever checker a process has: every job
reads and copies as it did before. Once it is set, they ask the record in
every process, with a checker or without one (the workflow orchestrator
loads none).

When the settings cannot be read, a process keeps what it last read: a mark
read set stays set (nothing clears it), and one read unset stays trusted for
at most the settings cache's TTL (a minute) from its last successful read.
Past that, and in a process that has never read the settings, the mark is
unknown. Then a read asks the record and, if the record cannot be read
either, withholds the failure text from that read; a copy this platform keeps
for others (a run's state, a conversation's graph, a pipeline's stage, a
parent job's failure) keeps the job's own text, since a copy is kept for good
and an outage must not rewrite it on a database where nothing was ever
answered. A read that hands rows to a caller (an API, a tool, a plugin) is a
read, never such a copy. With the mark known set, a copy is not made while
the record cannot be read.

The read has a short time limit and names at most 50 jobs at a time (a longer
page is read in parts, together), so it never holds a job read up. Its
answers:

- a database without the record's table holds no record: the failure text is
  shown;
- any other error, or no answer in time, is unknown: the failure text is
  withheld from that one read and the answer is never kept, so the next read
  asks again (admins are not affected). The run's copy is not made;
- a send about to go without a check of its own, asking the same, goes on
  as it would when the answer is unknown.

A record that cannot be read is logged at most once a minute.

### Where a run goes on unchecked

The check is built to stop the run only where it means to. These are the
places where `enforce` lets a run go on without an answer applied, by design:

- a process with no checker (one that loads no plugins), and a settings row
  that cannot be read, which reads as every hook off;
- a send whose caller declares `exempt`, a field the caller does not declare,
  and a request with nothing to check (no text, picture or video);
- a request resumed after a restart, which was checked when it was first sent;
- a send to the default provider that repeats a request this process already
  prepared through a check (the same texts and media), or that carries the
  texts the alternate route's check answered;
- a send that makes sound only, including the cover picture and the music
  video a song lane returns: not checked by this check (decided 2026-12-10);
- a check that cannot answer, where the checker declares that it does not
  stop the run;
- the check's own record, the job's owner and type, or the texts to keep,
  when they cannot be read or written: the send goes on, logged;
- the result hook, which looks only at a job whose request check it finds:
  a request record that was not written, or cannot be read, leaves the result
  unchecked, and so does a failure of the result hook itself;
- a request record that was not written when a later step asks whether the
  job's texts were answered: the job's failure text is shown, and a send with
  no check of its own goes with the job's texts. So does a send whose
  question gets no answer (an error, or none in time);
- a later send of a job after a fallback whose check passed its texts;
- a process on a build that does not know the stored mode (below).

### Switching a hook to a new mode

Switch a hook to `enforce` only once every process runs a build that knows
it: the API servers (which also run workflow runs), the workflow
orchestrator, the workers, and the admin page. On an older build:

- a process reads a mode it does not know as `off`, and skips the check;
- an admin page that saves any field writes back the mode it read;
- a worker that picks up a job after its fallback sends the job's own texts,
  not the answered ones;
- a workflow run copies a supplier's words onto its failed node for a job
  whose texts were answered.

A build from `enforce` on reads a mode it does not know as `record`. It checks
and records, and sends no text the check answered. Like every mode, `record`
still stops a run on a severe answer, and on a check that cannot answer when
the checker declares that such a check stops the run.

## Records

Every check is one row of `content_checks` (server-only), with the
environment, the job, the hook, the supplier, the model and the decision. An
`enforce` block of a result also records whether its charge was kept
(`charge_kept`): `true` once the kept charge is settled, `false` when it was
refunded, empty while the settle is still open. A blocked result whose files
are held records them there too (`held_state`, `held_keys`, `held_sources`,
`held_until`, `held_purged_at`, and the claim `held_attempt_at`; migration 945,
its sweep index 946): only its keys and their source keys, never an address. What
the checker adds to the record is kept only as short words (a slug) and
figures, a few named ones at most; anything else is dropped before the row is
written, so no text or address can be stored there.

A checker may say which of the items it was asked about decided its answer, as
the item's position among them (`worst_item`, counted from 0: a request's
texts, then its pictures, then its videos; a result's files in their order).
The platform records beside it what that item was (`worst_item_kind`: `text`,
`image` or `video`) and the request field it came from (`worst_item_role`: a
key such as `prompt`, never the value; migration 950), read from the items it
asked the check about. Admin → Content Check and the admin job page show it as
**Deciding item** ("Picture, item 3", with the field under it), so an admin
reading a blocked request knows where to look in the job's own input. A record
written before migration 950 shows the item's place alone. A checker that reads
a request's texts together points at the first of them, so a deciding text
means "one of the request's texts", and the pages say so. The item itself is
never kept. The two columns are read beside the report functions, by check id,
and written tolerantly: a database that does not have them yet gets the record
without them.

A 3D model result is not something a checker opens, and it is never handed
one in a picture's place. The result hook names such a result, does not answer
for it, says so in the log for a job whose request it checked, and lets the
completion go on to the job-policy result gate, which states
`mediaKind: "model3d"` so the rule a deployment registered there decides on it.

The texts a request was prepared with in place of its own are kept in two
places, both server-only. When a request check ends `rewritten`, they are
written to `content_check_sent_texts` (migration 933;
`lib/content-check-sent-texts.ts`), one row per check, each text with the
request field it goes in and whether the check changed it, at most 8 texts of
at most 20,000 characters each. Admins see them as "Text prepared to send" on
the admin job page: every send of the request carries them, a fallback to
another provider included, and a request that was never sent (the job failed
first) leaves them as they were prepared. No other read names the table. They
are kept apart from `jobs`, whose every column is one read away from the job's
owner, and are deleted with the job or with the check's row. Writing them
never stops the send: a write that fails is logged, and the page says the text
was not kept. A request offered to the alternate route also keeps them in the
default request saved with its claim, the one a fallback sends, under a
server-only key of the job's input: no read of a job, an owner's or an
admin's, carries it.

## Known limits

- a send of the default provider repeated in another process before its task
  exists is checked again, and may be answered differently: the first answer
  went with no task;
- a later send of a job with the texts the check was asked and other media
  goes with the answered texts and its own media, and is not checked again;
- a job's route record or check record saved by an earlier build, which does
  not say whether the job's texts were answered, is read as not answered;
- run states, and webhook bodies recorded for a later resend, written before
  a job's failure text was withheld keep what was copied into them; a
  webhook body built while the record could not be read keeps the neutral
  sentence, since a resend sends the body as it was built;
- a process sees the mark with the settings it keeps cached: about a second
  after the save, or up to a minute while the settings' version cannot be
  read. A read in that window reads as before;
- a stored copy (a run's state, a conversation's graph, a pipeline's stage)
  is decided when it is written: an admin reads the neutral sentence there
  too, and a copy made while the record could not be read (with the mark
  known set) keeps it;
- a process that trusts a mark it read unset during a settings outage reads
  and copies as before for up to a minute after its last successful read,
  even if another environment set the mark meanwhile.

## Loading

The checker comes with the private plugin build and is registered in every
process that loads plugins: the API server and the workers that load them.
Processes that load none (the render worker, the workflow orchestrator) have
no checker, and every hook there does nothing. The workflow orchestrator still
reads the check's record before it copies a failed job's failure text onto a
run, once the database may hold an answered request.

## Totality

- `providers/__tests__/content-check-send-sites.test.ts` fails the build on a
  supplier send outside its client (an SDK create, run, stream or raw
  request, a load of either SDK, or the supplier's API address outside the
  listed readers), or a client send that is not checked first.
- `__tests__/video-route-send-sites.test.ts` and
  `__tests__/image-route-send-sites.test.ts` fail an alternate-route start
  that sends anything but the check's answer, and a claim or a recorded start
  ahead of the check. A claim takes the check's answer as a required argument,
  which only the check can make.
  No other file starts a run on the route service.
- `lib/__tests__/content-check-imports.test.ts` keeps the modules a send point
  and the completion funnel import light: the run and the gate load only when
  a checker is installed, and the host tools only when a checker calls one,
  through the loader the plugin loader registers beside it (the run never
  imports them: they reach the default provider's client, whose sends ask the
  run). It also holds the texts prepared to
  send to their store and the admin job route (no other file names their
  table), and reads a job as its owner and as an admin: neither read carries
  an answered text.
- the same file holds the default provider's clients: every post that starts
  a task is checked first (in its function, or in each entry of a private
  sender), an inert send skips the check with no `await`, and nothing outside
  its clients names its address but the listed readers (its LLM lanes among
  them); it fails closed on a `providerFetch` whose supplier, method or init
  it cannot read, and on a bare `fetch` in those clients.
  `providers/kie/__tests__/content-check-field-coverage.test.ts` builds every
  lane's real request for every model, with an address in every input, and
  fails on an address its send's declaration does not read under its kind,
  and on any other string that is neither a declared text nor listed as never
  read, with why. `providers/__tests__/content-check-exempt-census.test.ts`
  lists every `exempt` declaration with its reason and every file that sends
  under a named one: a new one fails until it is listed.
- `providers/__tests__/content-check-kie-sends.test.ts` runs the default
  provider's creates through the real check: nothing changes with no checker,
  an exempt send or its mode off; the provider's own mode, never the request
  hook's; `enforce` and `record`; a refused picture; one check across a
  resend, a second model and the route's own check; a send carrying the
  route's answer, whose media alone is checked where the route's check did
  not see them.
  `lib/__tests__/content-check-result.test.ts` holds the result hook to never
  reading a `kie` request check.
- `providers/__tests__/content-check-enforce-sends.test.ts` runs `enforce`
  through each checked supplier's send: the replaced text on the wire, the
  caller's input unchanged, and a `fail` refused before anything is sent.
- `providers/__tests__/content-check-default-send.test.ts` runs every routable
  video model's runner, and every image model a route may be offered, through
  the route's own claim and take and the real check: the route is sent the
  answered texts, so is every send to the default provider after the check
  (the fallback, the same job picked up again, a later send checked as its
  own, the recovery's resend), and the job keeps its owner's text. It runs
  both ways a job meets the route: the plugin's own offer, and the admin's
  decision stored on the job with the routing setting saved, where a send
  whose check answered other texts goes to the route or ends, refunded. A
  model added to the routable list fails there until it is listed with what
  its default request is.
- `__tests__/image-route-send-sites.test.ts` drives each hooked image send
  with a default request the hook answers, and holds the request on the wire
  to that answer.
- `routes/__tests__/run-and-job-provider-words.test.ts`,
  `services/workflow-engine/__tests__/node-executor-error-hint.test.ts` and
  `lib/__tests__/content-check-replaced.test.ts` hold a failed job whose texts
  the check answered: its owner reads neither the supplier's words nor its
  sentence, an admin reads both, the run's copy carries neither, and with the
  database's mark unset nothing asks the record;
  `lib/webhooks/__tests__/provider-words-run-jobs.test.ts` holds a webhook's
  first body to the same, and its resend and delivery log to that body; and
  each other surface's own test holds it the same way (a standalone job read
  as a run, the session feed, the Trash, the MCP wait and task status, a
  plugin's reads, and the copies onto a run, a conversation's graph and a
  pipeline's stage).
- `lib/__tests__/provider-words-totality.test.ts` fails a new read of jobs
  that names the failure sentence until it is counted and passes the read
  point, or is classified with its reason.
- `lib/__tests__/charged-block-census.test.ts` holds the kept-charge mark:
  - only `lib/charged-block.ts` names its columns;
  - only the gate's block writes it, in the compare-and-set that fails the
    job;
  - the completion funnel strips it from a caller's columns;
  - every reader is listed with its reason;
  - migration 940 keeps it server-only, and every settle it amends asks for
    the mark and not a deliberate refund.

  `lib/__tests__/content-check-charge.test.ts` and the gate's own tests hold
  the rest:
  - which blocks keep their charge;
  - one settle, never a refund;
  - a database without the mark still blocks, with the refund;
  - a missed flip moves no money;
  - the sweep.

  `supabase/tests/content-check-charge-kept.behavior.sql` proves the settles
  on the real schema.
- `workers/__tests__/job-policy-result-totality.test.ts` holds the held files:
  only the content check's result block passes `keepStoredObjects`, deciding
  it once from the switch, the severity, the record and the delete setting,
  and passing it on every write of the block; a policy's own block never
  holds; only `lib/content-check-hold.ts` names the hold's columns; and the
  gate writes a hold's record after the failure and before the refunds and
  the settle. `lib/__tests__/reserved-storage-paths.test.ts` holds the
  spellings the gates refuse and the redaction of every one.
  `lib/__tests__/storage-delete-census.test.ts` and
  `media-delete-totality.test.ts` list the hold's own delete,
  `object-acl-coverage.test.ts` its private copy, and
  `job-output-files-census.test.ts` its key. `lib/__tests__/content-check-hold.test.ts`,
  `held-objects.test.ts`, the storage, address-gate and cover tests, the
  gate's own tests and `ee/routes/__tests__/admin-content-check-held.test.ts`
  hold the rest; `supabase/tests/content-check-held-files.behavior.sql`
  proves the record on the real schema.

## Video Remake depth references

On Wave and Wave Prime, a direct full-depth edit checks the selected source clip before
making the depth map. A recorded pass covers only the internally generated depth video
bound to that edit on the default route. The prompt and reference images still go through
the ordinary request check. A stored Trend mask, a replacement clip or a missing check
record keeps the ordinary video check. This requires a worker with source checking
support. Earlier workers continue checking the outgoing video.

If the source check times out, Video Remake retries the same clip once before
paid preparation. If the retry cannot confirm a recorded pass, the run stops.
A timeout asks you to try again later. A content refusal stops the run immediately.
