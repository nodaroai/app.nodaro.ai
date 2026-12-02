# Alternate routes

An **alternate route** lets a deployment run a fully prepared video generation
through another upstream it operates, instead of the platform's default one.
The person sees the same node and options. Legacy routing preserves the default
price; explicit per-model routing uses the selected route's quote and verified
bill, as described below. The deployment supplies the route through a private
plugin, and the public platform never names it.

The core module is `backend/src/lib/alternate-route.ts`; its recovery is
`backend/src/lib/reconcile/alternate-route.ts`.

## The two halves

| The platform (this repository) | The deployment's plugin |
|---|---|
| Prepares the default request (prompt policies, reference sizing and re-encodes, the request's shape) | Decides which runs it takes (`accepts`, pure and synchronous) |
| Builds a neutral request from it, through a key table that fails closed | Submits the run and returns an opaque task reference (`start`) |
| Claims the job before `start`, saves the reference, reads the task to its end | Reads the task's status (`poll`) |
| Falls back to the default request, recovers a job whose worker died | Holds the upstream's client, key, request shape and rates |
| Settles the charge exactly as for the default route | Reports what the upstream billed (`providerCostUsd`) |

The plugin member is `PluginServices.alternateRoutes` (additive-optional). With
no service registered the seam returns at once: no database read, no log line,
and the default request is sent byte for byte as before.

## Opt-in, never ambient

The seam runs only when the caller states the job it generates for
(`reconcileOpts.routeJob`, set by the image-to-video and text-to-video
handlers). It is never read from the job context in scope: a plugin's toolkit
call runs inside its PARENT job's context, and a claim written there would land
on the parent's row. `routeJob` is removed before the default upstream is
called.

## The neutral request

The neutral request is built from the default route's prepared body through an
explicit table: every key is mapped or deliberately dropped. A key the table
does not list, or a value a mapper cannot carry (an "on" lever the route cannot
honour), makes the run "not offered", so a lever added to the body later can
never silently go missing on the route. The job's parent and its type are read
only when a service exists, because the plugin's rule may depend on them.

## One task per job

- **Claim.** Before `start`, one compare-and-set on `provider_task_id IS NULL`
  writes `provider_kind = "alternate-route"`, a claim marker, and the route's
  record on `input_data.__alternateRoute`, including the default request exactly
  as it was prepared. The kind deliberately does not start with `kie-`, which
  reads as "ran on the default upstream".
- **Reference.** The task reference replaces the claim (`alt:<ref>`) with a
  second compare-and-set on the claim. From then on a queue re-pick finds a
  task id, and the worker's stall guard sends it to the recovery, which never
  starts a task.
- A job that already holds this route's reference is read, never started
  again. A job that holds only the claim may have a `start` in flight, so it is
  left to the recovery. A job that holds another kind's task is not the route's.

`__alternateRoute` is a server-only key: it is dropped from every job read.

## Fallback

These fallback rules apply to legacy routing, before an admin has saved a
routing policy. An explicit alternate-route selection never silently switches
to the default upstream.

| What happened | What the platform does |
|---|---|
| `start` refused before a task existed (`created: "none"`) | falls back |
| `start` got no answer (`created: "unknown"`), or resolved with no reference | falls back, and raises an alert naming the job (a paid task may exist) |
| The task failed or expired (not charged) | falls back |
| The task is still running past the worker's budget, or its status cannot be read here (after a few reads ~40 s apart) | **never** falls back: the run is left to the recovery |
| The task reads done with no result file | **never** falls back (done means charged): one alert per job, the run is left as it is, and the age bound below fails and refunds it |

A fallback is ONE compare-and-set on the exact value the run holds: it clears
the claim, puts the row back on the pickup kind with a fresh stamp, and records
the decision. Only when it lands does the default request go out. A job that
recorded a fallback never tries the route again.

## Recovery

The reconcile cron and the worker's stall re-pick dispatch the kind to
`reconcileAlternateRouteJob`:

- **done**: the shared recovered-generation delivery (`finalizeRecoveredMedia`,
  also used by the default upstream's recovery) delivers the file and settles
  the charge from it;
- **failed / expired**: the saved default request is sent to the default
  upstream once, and the row moves to that upstream's kind, where its own
  recovery takes over. The resend's claim replaces the held task id with a
  fresh, never-repeated token (`alt:resending:<uuid>`) in the same
  compare-and-set, so a worker's fallback, a reference save or a second
  resend — every write keyed on the old value — misses from then on, and no
  other writer can restore the value it compares on. The new default task is
  read at once: to its end inside a re-pick, or on the cron's next tick (the
  row is stamped past its kind's threshold). A resend that dies after its claim
  is never sent again: the job is failed and refunded with the default
  upstream's own refusal classification;
- **running**: attempts are bumped, toward the usual exhaustion refund —
  except a ROUTED image-to-video or text-to-video run (`lib/routed-wait.ts`).
  The route has no cancel, so a task given up on may still finish and be
  billed: such a run is never given up on while its task runs. It stays in
  flight with its hold, no attempt counted (a status read that fails counts
  none either), for up to `ROUTED_WAIT_MS` (24 h) from its task's start
  (`provider_call_started_at`, stamped with the reference), and is failed and
  refunded only when the route says failed or expired, or the window ends
  (`alternate_route_timed_out`). A task done inside the window is delivered
  by the recovery below and settled like every routed run. The clocks that
  wait on such a run from a workflow grow with it: the node's poll raises both
  its ceilings to `ROUTED_WAIT_BUDGET_MS` (the window plus an hour) and the
  run's cap by the same excess the first tick it reads the row as waiting,
  and `executionBudgetExcessMs` adds that excess for each such run, so the
  stale-execution sweeps, component and use-case waits see it too. Lanes that
  post-process the clip keep the exhaustion path: their raw clip cannot be
  delivered once the worker is gone;
- **claimed with no reference** (the worker died around `start`): after a
  grace, the same resend, with an alert. A worker whose reference save then
  misses treats its task as an orphan (alert) and stops;
- **done with no result file**: never resent; left as it is with one alert;
- **no service in this process** (any row of the kind, a bare claim included),
  **or a status this process cannot read**: the row is left alone — never
  resent, attempts not bumped — so the process that can read it
  recovers it. Several environments may share one database and only some may
  carry the plugin. A row left alone for two hours past its stamp is failed and
  refunded, so none lives forever.

What the job's owner can read of a recovered run names nothing about where it
ran. A failure's `error_detail` (a provider's words, which a deployment may
show the owner) is one of a few fixed neutral sentences
(`NEUTRAL_FAILURE_DETAIL`), never the route, its task reference or its own
words; failure words that came from the route still pick the content-refusal
sentence and hint, but go only to the server log.

A run the route made records the supplier its plugin names as `jobs.provider`
(`providerName` on the service, a short lowercase slug), the way other runs
record `kie`, `fal` or `replicate`, whether the worker delivers it or the
recovery does. The name comes from the plugin at run time and never lives in
this repo; a plugin that names none records `alternate`. The analytics lane
reads `provider_kind`.

## Money

For legacy routing, the person's charge is unchanged: it is settled from the delivered clip exactly
as on the default route. The recorded provider cost is the route's own figure
(`ProviderResult.routedVia` marks such a result, so no handler re-derives the
default upstream's rates), and `jobs.provider` records a generic value. The
result carries no default-upstream task id, so no chain (extend, upscale)
mistakes it for one.

## Routing per model

A deployment can also put whole models on the route: an admin chooses, per
routable model (the Seedance 2.x family and MAGI-2) and optionally per
service, the default route or the alternate one (`video_route_policy`, Admin →
Video route; `lib/video-route-policy.ts`). Before the first policy is saved, existing
legacy routing and pricing remain unchanged. After a policy is saved, a default
selection suppresses legacy routing for that model or service.

The routable models, and the price ids their routed runs are priced on, are
one shared list (`@nodaro/render-rules` `video-routes.ts`) that every site
reads: the policy parser, admission, settlement, the orchestrator's and the
credit guard's "ask admission?" checks, the listing parser, the stop rule and
the admin page. Each routable model has a send site in its default runner
that hands the prepared request to the route; the send-site guard drives
every listed model through its runner. Where the route takes a model's inputs
differently from the default upstream, the routed send is built on its own
(`AlternateRouteRun.routedBody`, asked only for a send on the route) and
admission builds the request with the same call, so the quote and the send
agree. MAGI-2 is such a model: its route takes no frame, so a wired first or
last frame joins the reference images (named in the prompt as the opening or
closing frame, as beside references), and a seed it still carries is ignored
rather than refused (`routeIgnoresSeed`). Its default request is unchanged.
Only the admin's setting routes it (`routedOnlyByPolicy`): the legacy consult,
which offers a run to the route before any routing setting is saved, never
offers it.
Whether a routed run is billed on its reference videos' seconds is stated per
model on the same list (`routedRunBillsReferenceVideoSeconds`): the Seedance
2.x family's are; MAGI-2's are not, so a MAGI-2 run is priced, held and
corrected on its output seconds alone, and an estimate reads none of its clips.

- **One decision, at admission.** `decideVideoRoute`
  (`lib/video-route-decision.ts`) reads the policy first, so a model left on
  the default route never consults the plugin. Then it asks this process's
  route whether it speaks this version (its service has `prices`), knows the
  model (`capable`), and takes the request (`accepts`, called with `service`
  and `kind` set). The answer is stored on the job (`input_data.__videoRoute`,
  server-only), and the run obeys it. A change in Admin affects only new jobs.
- **Unavailable selections refuse the run.** If the selected alternate route
  is unavailable or refuses the request, the run does not use the default
  upstream. Unreadable routing settings also refuse new submissions for
  routable video models.
- **A refusal says why, and names nothing.** Every surface that admits or
  prices a routed request (the run's credit guard, `POST /v1/quote`, the
  workflow estimate, the reference-video and Pro estimates, the standalone
  orchestrator's admission through its loopback) answers one code,
  `route_cannot_take_request`, with a `reason` in the platform's own words
  and a sentence the person can read (`lib/video-route-refusal.ts`), never
  `price_not_configured`. The decision's reason and the route's `explain` code
  pick the reason: `draft_edit` (a draft that is an edit or an extension),
  `reference_unreadable` (a reference clip this process could not measure, or
  the route's code for missing reference lengths), `size_or_length` (a
  resolution or length the route does not offer), else `other` (an id its
  listing does not price included: an id is no request) — all 422. A route that is not loaded here, predates
  per-model routing, does not know the model, or took the request and gave
  no quote is `unavailable` (503). The route's code goes only to the server
  log and Admin's coverage (`__videoRouteOutcome`), never into an answer or a
  job's error. A workflow estimate asks the route admission's own decision and
  quote, on the request the node's run sends (built by the run's own builder,
  `lib/video-run-levers.ts`, its media as stand-ins, a clip not produced yet at
  the lengths that bound its cost). It refuses with admission's reason what the
  node's settings decide (the model cannot run, a length, size or draft the route
  does not take, a setting the host refuses) and prices a decline over the run's
  media at the route's quote: the estimate cannot see every picture a run sends.
- **A failed routed run is final and refunded.** It is never resent and never
  sent to the default upstream. The person reads a fixed sentence that names
  nothing about where it ran. When the route refused the run for its content
  (its poll fails with `code: "content_refused"`), the job fails with the
  platform's own content-refusal sentence, class and `error_hint`: the same as
  a refusal on the default upstream, classified from the route's words
  (`lib/routed-content-refusal.ts`). It is not counted toward the route's
  failure alert. The route's words go only to the server log and to the
  ledger's task row (`detail.refusal`), never to the job's answers.
- **A model at capacity is tried again, then fails with "try again later".**
  When the route's task fails because its model is at capacity (its poll
  fails with `code: "busy"`), the route did not bill it, so the same send is
  started again on the route (still never on the default upstream) after
  20 s, then after 40 s more: at most three tries (`lib/routed-busy.ts`). Each
  try withdraws the busy task's ledger start first, so the next try records
  its own, and the job's route record counts the tries (`busyResends`) so a
  re-pick never adds more. A cancel during the wait ends the job; a drain
  hands it back holding no task. If the model is still busy on the last try,
  the job fails, refunded, with its own sentence telling the person to try
  again in a few minutes. That failure is counted toward the route's failure
  alert, and the last task's ledger row records `detail.busy`. A worker that
  dies while reading a busy task leaves it to the recovery, which fails it
  like any other failed task.
- **A "service"** is the parent job's type for a plugin's child job, else the
  job's own type.
- **Settings are per environment.** Staging and production keep separate
  routing policies, price corrections, alerts and reconciliation records,
  even when they share a database.
- **Price.** Admission reserves the selected route's credit quote. Final
  settlement charges the route's verified bill, which can exceed the
  reservation: the amount the route reports for the task, or, when it
  reports the seconds it billed instead, those seconds at the agreed rate.
  The route says which it is (`costBasis`), and the ledger keeps it. A task
  with neither leaves the settlement pending for operator attention; a
  planned figure or an estimate never substitutes for either. A bill more than the
  policy's multiple of its quote (`billAnomalyMultiple`, default
  `ROUTE_BILL_ANOMALY_MULTIPLE_DEFAULT`) is held for an admin to confirm or
  reject; the result is delivered meanwhile. A part of a charge the payer
  could not cover is recorded and alerted; it blocks nothing and is repaid
  from nothing unless the policy's `enforceUnpaidCharges` is on (default
  off). A missing quote refuses the
  request (`route_cannot_take_request`, `unavailable`). Model listings use the model-level
  route; a node estimate or request quote also accounts for its service and
  inputs. Subscription and availability checks still apply.
- **One switch.** A build lists a routed price, or lets an admin put a model
  on the route, only when it also admits, runs and settles a routed job.
- **Correction factors** (`video_route_price_factors`) are kept per model,
  resolution, reference video and kind. They only ever rise automatically,
  one capped step at a time, with an alert, and an admin can set or reset
  them.
- **Admin alerts** appear in Admin → Video route. Price changes, pending
  settlement, low balances and reconciliation differences never send
  customer notifications.
- **Losses and late bills.** A recorded loss is the route's bill (the quote
  of a delivered send not billed yet) for the sends that are not charged, in
  base credits: the route's cost alone, with nothing the platform adds
  (`ee/billing/video-route-loss.ts`).
  A late bill is found by comparing the ledger's verified bills with the
  figure last recorded on the settlement (`detail.knownUsd`), so a bill
  fetched by any read is found; a send given up on stays given up when its
  bill arrives and is never charged. A watch's starting figures are written
  in the same write that starts it; one whose figures could not be read then
  has them recorded by its first read, which is not a late bill. What was
  charged is read from the reservation (refunded, or its metered receipt's
  charge), never from the settlement row's credits.
- **Reconciliation** counts each bill on the day the route billed it
  (`routeBillingAtOf`: the route's own completion time, `completedAt`, when
  its done read reports one, else the time the task was first read done),
  not the day the bill reached the ledger. Each environment keeps its own
  day for context. The route's account is shared with every environment on
  the database and with alternate-route jobs that write no ledger, so the
  one comparison that can find unrecorded spend is made once per account
  (`ee/billing/video-route-account.ts`): the account's spend for each UTC
  day against every environment's bills, sends still to be billed at their
  estimate, and those jobs' recorded cost by the day they completed. Past
  the policy's `spendDriftAlertPercent` (never less than the midnight
  allowance), spend above everything recorded (less the policy's known other
  spend on the account, `accountOtherSpendUsdPerDay`, default 0) is alerted
  as possible paid tasks nothing recorded, and recorded bills above the spend
  as bills that may be wrong, each only when a later pass day still sees it.
  A difference the neighbouring day offsets within one run's worth is a
  midnight straddle (`offsetMidnightStraddles`), not an alert. The last nine
  days are recomputed each pass, so a late bill corrects its own day; each
  environment's own days are recomputed the same way. The route is asked for
  a day's spend only for the day just ended and the one before: a day it
  could not be read for stays pending and is asked again, and one still
  unread after that is unmeasured, alerted once and never compared. The pass
  runs hourly and claims its day in a settings row no environment owns: the
  first environment with a routing policy saved takes it, the other skips; a
  day is marked done only once its spend was read, a pass that fails is
  alerted and gives its claim back, and a claim not finished in two hours may
  be taken over. Its alerts appear in the Admin of the environment that ran
  it. The jobs it reads are found through a partial index (migration 738).
- **Routed records carry no default request.** A routed run never falls
  back, so a host that does not know routed runs never sends one to the
  default upstream: that half is closed. It can still FINALIZE a routed task
  that ends done: its recovery delivers the raw clip and commits the hold as
  an ordinary job, outside the routed settlement and its ledger. So no
  routing policy is saved on an environment while another environment
  sharing its database runs a host that does not know routed runs.
- **Drafts.** A draft the route made holds the route's own reference. It is
  never finalized on the default upstream.
