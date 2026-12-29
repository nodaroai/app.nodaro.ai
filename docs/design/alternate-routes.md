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
recovery does. A service that names the supplier per route id
(`providerNameOf(routeId)`) is asked with the route id the run went through
first; an answer that is not a plain slug records `providerName`. The name comes from the plugin at run time and never lives in
this repo; a plugin that names none records `alternate`. The analytics lane
reads `provider_kind`. An Extend Video the route made records it too (decided
2026-12-10), and so does a Seedance draft's finalize the route made; one on
the default provider keeps its own provider id. The MCP run read
(`get_app_run`) names a step's model from its request, never from
`jobs.provider`.

What the owner reads of a routed run names only files on the platform's own
storage, and links its own request carried (decided 2026-12-10). The owner
reads `output_data` through every API read (REST, the SDK, MCP, webhooks), all
of it but its top-level `__` keys; browser roles read no column of it (they
are granted only a job's id, owner and status). Three places hold the rule:

- **A run with a job row of its own.** The completion funnel
  (`finalizeJobWithMedia`, `lib/routed-output-links.ts`) leaves any other link
  out of a run the route made, whichever field a lane wrote it in: an object
  key is removed, an array element becomes `null` (so a parallel array still
  lines up). What the finalize stored itself is never left out, and a result
  the rule would leave out fails the job instead of completing it with no
  media: in the worker on that attempt, failed and refunded and never retried
  (a retry would pay the route again); in a recovery, which only repeats the
  delivery, at the end of its attempts, refunded. An Extend Video the route made names its raw extension
  (`rawExtensionUrl`) only when it keeps its own copy (a MOV the route
  returned at a `.mov` path).
- **A plugin's segments.** Generate Video Pro, Edit Video Pro and UGC clips
  run segments on the route inside the plugin's own job, with no row of their
  own, and keep the route's link and task id in their checkpoint. Every
  toolkit write of a job's output (the checkpoint, the completion, a failure
  with output, a new job row) holds, for a job that used the route, each link
  that is not the platform's own and each route task id: taken out of where
  the plugin put it and kept under the server-only key `__routeHeld`
  (`lib/private-plugins/routed-plugin-output.ts`). The checkpoint read
  (`readJobCheckpoint`, which every resume uses) gives them back, because a
  plugin's resume needs them (a stored task id is how a restarted run finds
  its started task; a UGC render's link is its only copy until it is
  stored). The toolkit's other job reads answer without them, since a plugin
  builds what it shows the owner from those. A write holds only what it is
  given, so a value the plugin cleared (a failed task's id, a replaced
  segment) stays cleared; a plugin writes a whole output from its checkpoint
  read. A completion whose result would be
  held fails for good, like the funnel's. The toolkit decides the job used the
  route (it handed the job a routed result or a route task id, or what is
  written or stored holds one), never the plugin. The hold is forward-only:
  a build older than it reads a checkpoint without the held values, so a
  rollback past it waits until the routed Generate Video Pro, Edit Video Pro
  and UGC runs in flight have finished (a resume on the older build would not
  find the task it started).
- **A failure's text.** The failure funnel (`markJobFailed`,
  `lib/job-failure.ts`) replaces every link in `error_message` and
  `error_detail` that is not the platform's own (a file of its storage, or a
  page on its own web origins) with `[link]`, for every job, routed or not. A
  link the job's own request carried (outside its `__` keys, as for the
  output) stays readable without its query, so the owner can tell which of
  their inputs failed (decided 2026-12-11); the funnel reads the job's
  `input_data` for it only when the text names a link that is not ours. The
  three direct writes for a training's cancellation or failed dispatch have
  no request at hand and withhold every such link. The download helpers name
  a link without its query (a signed link's signature) in the errors they
  throw.

`__tests__/routed-output-funnel.test.ts` and
`__tests__/failure-text-links.test.ts` hold these by reading the source: the
routed lanes, the recoveries the reconcile cron runs for a route and the
files they import complete no job beside the funnel; every toolkit write of
a job's output holds; every direct failure-text write is listed. They cannot
see a raw database write a plugin makes itself (`tk.http.supabase`), an
output built in one file and written by a file outside that set, or SQL;
rows written before this rule keep what they named. `error_detail` is cut by
its own writer (`lib/provider-error-detail.ts`) to each link's host, with no
path, query or signature, before the failure funnel sees it, so a detail
that quoted another service's link still names that host.

## Money

For legacy routing, the person's charge is unchanged: it is settled from the delivered clip exactly
as on the default route. The recorded provider cost is the route's own figure
(`ProviderResult.routedVia` marks such a result, so no handler re-derives the
default upstream's rates), and `jobs.provider` records a generic value. The
result carries no default-upstream task id, so no chain (extend, upscale)
mistakes it for one.

## Routing per model

A deployment can also put whole models on the route: an admin chooses, per
routable model (the shared list below) and optionally per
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
A stopped run whose video already started is finished and charged (the stop
rule, `lib/stop-rule.ts`) for every model on the same list
(`stopFinishesStartedRun`, always true, decided 2026-12-09): its send is
marked before its task exists, and a resumed run adopts the started job (the
node or fan-out item it belongs to waits for it instead of starting a second
one, `lib/reconcile/cancel-inflight-jobs.ts`); a send whose worker died before
its task id came back is failed and refunded, and its step runs again unless
the run was stopped. An Extend Video provider is followed the same way when
its recipe's generation model (`TAIL_RECIPES[id].genModel`,
`lib/extend-recipe.ts`) is on the list and generates through the default
send (no `transport` of its own), whose mark the extend job then carries:
`followsStartedRunToEnd` reads that from the recipe table, not a list of ids
(decided 2026-12-09). Every Seedance 2.x extend, HappyWan's, HappyWan
Prime's and Kling 4.0's are followed. The Gemini Omni Flash 1.2 extend generates on a provider lane of its
own, where nothing marks the send, so it is not: a Stop there still cancels
and refunds it.

An entry may also name the reference task types its route takes
(`routeTakesReferenceTaskTypes`; an entry that names none takes every type). A
request that declares a type its entry does not name runs on the default
provider at the model's own price, whatever the model's routing says, and is
never refused for the route: its admission, its quote, the estimates and the
choices the route hides all read the same entry, and the default send's check
does not ask the route about it. They read the type the run declares, as the
run resolves it on its media, never the one a node asks for: an Edit with no
clip to edit declares nothing, so that run is the route's like any generation,
and the workflow estimates ask admission's own gate of the input the run will
write. HappyWan and HappyWan Prime name `reference` and Extend Video's
`extend`, never `edit`, so an edit on either runs on the default provider
while their generations and extensions route (decided 2026-12-10). Muse
Video 2.0 names `reference` alone, so its Extend Video run, which declares
`extend`, stays on the default provider (decided 2026-12-20).

An entry may say that reference pictures make a request a task type of their
own (`referencePicturesDeclare`), read by the same gates through one function
(`routeRequestTaskType`). Kling 4.5 Preview's entry says a run with pictures is
a `reference` run and names no type its route takes, so a run that sends
reference pictures (a start or end frame beside them included) is the default
provider's at the model's own price, while its text and frame runs route. The
route's answer cannot hide those pictures either (decided 2026-12-27).

A deployment can switch the route on for such an edit, per environment. An
entry names the types its route takes only where a switch says so apart
(`routeSwitchableTaskTypes`; HappyWan's and HappyWan Prime's `edit`), and
Admin → Video route, "Switches per environment", lists for each the
environments whose route takes it (the `video_route_task_types` setting; an
environment is known by its own name, and one that names none is listed
nowhere). Where an environment is listed, such a request is the route's like
any type its entry names; everywhere else, including every environment while
nothing is saved, it runs on the default provider as above. Every reader
above asks the same rule with the environment's switch, and so does the
editor's own quote, told the switches that are on by `models.routeTaskTypes`
of `GET /v1/surface/availability`; the routed send asks it once more just
before it goes out, and a run switched off since its admission goes to the
default provider (one priced on the route fails, its credits returned).

An entry's `extend` price head is what puts its model's Extend Video runs on
the route at all (`routeTakesExtend`, decided 2026-12-24). A routable model
whose entry lists none (Seedance 2.0, Kling 4.0, Muse Video 2.0, Gemini Omni
Flash 1.2) has its extensions on the default provider whatever its saved
routing says, a per-service Extend choice included: no routed id prices them,
so admission, the listings (`GET /v1/credits/model-cost(s)`, `/v1/models`,
MCP `list_models`) and the estimates price them at the default price and
never refuse them for the route, and the default send's check does not ask
the route about an Extend Video job's send of the model, so an exclusive
routing of the model no longer stops it. The model's generations route as
before. A guard test holds every tail recipe on a routable model to one of
the two states: its own `extend` head on that model, or none.

A followed extend also stores its provider task (decided 2026-12-10), where
the deployment setting `EXTEND_VIDEO_STORES_TASK` is on (off by default: the
release that reads a stored task ships first, and the writers are turned on
after it, staging before production). Before its send it keeps on the job
what the rest of its run needs (the source, the seconds it cut and adds, the
resolution, the environment that sent it and when;
`lib/extend-sent-task.ts`), and the task id is written as soon as the
provider answers, through the generate lane's own writer. That task is the
raw extension, never the deliverable, so no generic delivery may take the
row: a re-pick hands it to the extend's handler, which polls, stitches and
delivers it without sending again, and the KIE reconcile leaves another
environment's job (production's, when the job names none), or one a queue
entry still holds, alone until the job's declared budget has passed since
its newest stamp, then fails and refunds it (read afresh on every look, never
while a finalizer holds a fresh claim on it, and pinned to the stamps it was
judged on); it fails and refunds a task the provider failed, and otherwise
queues the job once more for its handler, the entry carrying the job's own
input, the prompt text its first pickup judged for privacy (which the stored
input lacks: the effective prompt, its negative included), and its id stamped
on the row (`lib/reconcile/extend-video.ts`; a second look, or an add the
queue keeps refusing, counts toward the exhaustion). Every reader is active whatever the
setting says. A resumed run adopts a stored task under the extend's declared
job budget (`providers/video/extend-video-budget.ts`). A send whose answer
was never saved (its worker died first, the record could not be kept, or the
setting is off) is still a dead send: failed, refunded, and run again unless
stopped.

Models sent by a bespoke runner (Wan 3.0, HappyWan, Kling 4.0, Gemini Omni Flash 1.2,
Grok Imagine Video 1.5) hand the route their runner's own prepared body in the
route request's words (`providers/kie/routed-bodies.ts`): a key with a plain
equivalent there is renamed, and every other key is carried over, so the
request table finds a setting it cannot carry and the run is not offered.
Admission builds the same body from the request it is asked about
(`ee/billing/video-route-request.ts`), and a setting the route's request has
no field for at all (a wired character, HDR, a kept reference-video sound) is
the host's own refusal (`unsupported-setting`). In-between frames pinned at a
time travel in the request's `keyframes` field.

MiniMax H3 runs through the shared Image to Video / Text to Video runner, whose
body for it is already in the route request's words: one pure builder
(`providers/kie/minimax-h3-request.ts`) serves the runner and admission alike,
so each of its three shapes (text, first and last frame, references) is asked
about exactly as it is sent, and a setting its body cannot carry (a wired
character, a seed) is the host's own refusal too.

- **One decision, at admission.** `decideVideoRoute`
  (`lib/video-route-decision.ts`) reads the policy first, so a model left on
  the default route never consults the plugin. Then it asks this process's
  route whether it speaks this version (its service has `prices`), knows the
  model (`capable`), and takes the request (`accepts`, called with `service`
  and `kind` set). The answer is stored on the job (`input_data.__videoRoute`,
  server-only), and the run obeys it. A change in Admin affects only new jobs.
- **Unavailable selections refuse the run.** If the selected alternate route
  is unavailable or refuses the request, the run does not use the default
  upstream, unless the route says it does not take the model exclusively and
  it declined the request for its own settings (see "Choices a route cannot
  serve" below): then the default provider runs it at the default price. Unreadable routing settings also refuse new submissions for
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
  resolution or length the route does not offer), `choice_not_offered` (a
  choice the model is not offered right now, named in the answer; see
  "Choices a route cannot serve" below), else `other` (an id its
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
- **At the platform's own price.** For a model the policy keeps on the default
  route, the route service may still take a run without changing its price
  (`platformRoute`, `ee/billing/video-route-platform.ts`). It is asked once,
  right after the job is held as an ordinary run, on both reservation lanes
  (the route's credit guard and the orchestrator, which asks the API through
  `/v1/video-route/internal/admit-platform`), with the request, the base the
  hold was built on and the price id it was held under. Its
  `platformRouteWanted(model)`, when present, is asked first: a model it never
  takes costs no read. It answers one of three ways. A route id: the run goes
  to the route, held and charged exactly as the default run (the decision is
  signed with `priceMode: "platform"`). A route id with `waitMinutes`: the
  same, and while the route has no room (a start it refused before a task
  existed, or a task it ended `busy`) the send is started again until that
  wait has passed since the first such answer (at most 30 minutes, kept on the
  job's route record so a re-pick never waits longer); then the job fails,
  refunded, with the "try again later" sentence. `{ refuse: true }`: the job
  fails at once with the `route_cannot_take_request` sentence (`unavailable`),
  its hold is released, and the caller is answered with that refusal (503 on
  the route; the node's own error in a workflow). Null leaves the run on the
  default provider. A decision is written only on a job no worker has taken
  and that holds no task, merged into its inputs as they are then; the API's
  door decides within a deadline shorter than the orchestrator's wait, and
  past it decides nothing. The orchestrator stops asking that door for five
  minutes when it says it serves no platform route, or does not answer.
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
  them. A rise is saved under the key its run was quoted and read with (decided
  2026-12-11): a job's under the key on its routing decision, a plugin
  segment's under the key its own quote read, kept on its start in the ledger.
  It is never re-derived from a price id, which need not say whether the run
  carried a reference video (Wan 3.0, HappyWan and MiniMax H3 ids do not) nor
  spell its resolution as the request did. A segment whose start kept no key
  is charged and alerted, and raises nothing. Guarded by
  `ee/billing/__tests__/video-route-factor-raise-key.test.ts`. A listing
  prices a listed id, which for those models covers runs with and without a
  reference video, so it reads the id's factor (without a reference video).
- **Admin alerts** appear in Admin → Video route. Price changes, pending
  settlement, low balances and reconciliation differences never send
  customer notifications. A plugin files its own alert, shown in the same
  list, through `tk.operatorAlerts.record({ key, kind, message })`
  (`ee/billing/video-route-alerts.ts`): deduplicated by its key as the host's
  are and shown under a `plugin:` prefix. The plugins' alerts are kept in a
  settings row of their own (`video_route_alerts:plugin:<env>`, at most 50),
  so a plugin's write never contends with a host alert's and never pushes one
  out; the same alert again writes nothing. It is for conditions an admin
  acts on, not for a per-job hot path, and its message carries no sensitive
  details and no control character but a newline or a tab.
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
  not the day the bill reached the ledger. A routed image job writes no
  ledger row: what the route took for it is the figure its done read reported
  (`input_data.__imageRouteRun.billedUsd`, kept the moment the route reported
  it done), else the job's `provider_cost`; it counts on the day of that done
  read (`__imageRouteRun.at`), else the day the job ended, in the environment
  its signed decision names (`unknown` when it names none)
  (`routedImageJobsBetween`, which reads this kind's jobs by when they ended,
  in any status and never past the moment the pass began, and also the ones a
  person cancelled after the route reported them done, which a cancel leaves
  with no end time; both through the partial index of migration 903, each job
  kept once by its id). One the route
  billed that did not complete after (failed, cancelled, blocked by the result
  gate, rejected on review) still counts, as a known loss; one the route ended
  with no result, or that never reached a task, was not billed. One with no
  figure counts at its decision's quote as still to be billed, or as unpriced
  with none. How the images are summed is one rule (`routedImageFigures`), and
  what "recorded" is, per environment, another (`recordedUsdByEnv`: the
  ledger's verified bills and the routed images' billed figures); both checks
  below use both. Each environment keeps its own day for
  context: its own bills and routed images beside what every environment
  recorded, and the account's spend set against that sum, never against one
  environment's alone (staging and production both record every send they
  make, on one shared account). The route's account is shared with every
  environment on the database and with alternate-route jobs that write no
  ledger, so the one comparison that can find unrecorded spend is made once
  per account (`ee/billing/video-route-account.ts`): the account's spend for
  each UTC day against everything every environment recorded, sends still to
  be billed at their estimate and routed images at their quote, and those
  jobs' recorded cost by the day they completed. A route may report an image's cost as its listed price rather
  than an amount it was billed, so this pass is also where a change in what
  the route takes for an image shows. Past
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

## The platform's own price (video)

A route service may also take a video run at the PLATFORM's price, through two
additive-optional members (`backend/src/lib/private-plugins/types.ts`):

- `platformRoute(ask)` is asked once per job, right after its credits are held
  exactly as a default-provider run's (both reservation lanes: the route guard
  and the workflow orchestrator, which asks the API through
  `/v1/video-route/internal/admit-platform`), for a routable model the saved
  routing policy keeps on the default route. The ask carries the request as
  admission knows it and the base that hold is built on. A `{ routeId }` is
  stored on the job as a signed decision with `priceMode: "platform"`
  (`ee/billing/video-route-platform.ts`); the run obeys it like any routed
  decision; the hold and the charge stay the default ones; the route's bill is
  recorded as a cost only (its ledger rows, `jobs.provider_cost`).
- `platformSettled(report)` hears, after the commit, what the person was
  charged and what the route billed for the send they received.

Every settlement reads a platform-priced job as an ordinary one
(`stampSettlesOnRoute`, `lib/video-route-decision.ts`): the routed settlement
steps aside, a refund follows the default rules. Its settle row (queued with
every routed job) is closed only once the hold is settled: a hold still
reserved when the sweep reaches it is committed at the held price (delivered)
or refunded (undelivered). A stamp written before the price mode existed keeps
its exact signature. With neither member present nothing is read.

A draft is never asked about: its finalize is priced by where the draft ran.
A platform-priced send the route cannot take as decided (its inputs changed
since, or the prepared request has a setting the route cannot carry) goes to
the default provider at the same price, provided nothing of that send was
claimed on the route yet; after a claim it fails and is refunded, never sent
twice. The ask also carries `chargedCredits`, the credits the run is held for.

### Sent once more on the default provider

A platform-priced run that the route accepted and then ended with no result
can be sent once more on the default provider, where a deployment has switched
that on for its environment (the `video_route_retry` setting, Admin → Video
route, "Switches per environment"). While nothing is saved every environment is
off, and every such run ends as before: failed, its credits returned. The ends
it covers are the route's own: a start refused twice, a start that got no
answer or no task reference, a task that failed or expired, and a model still
at capacity after its tries. A refusal of the run's content, a run charged at
the route's own price and a run of an environment the switch does not list are
never sent again, and neither is a run that carries the person's request to
stop. Today only a run that stops between its segments records that request: a
Stop on any other run whose task is on the route lets the task finish, so a
failure of that task is still sent again. The retry sends the default
request saved with the route's claim, under the same job and the same hold,
and is charged as a default-provider run; the default send's own check (its
routing and its cost) decides it like any other default send, and is asked the
same question by the worker and by the recovery.

Each send takes exactly one decision, in one compare-and-set on the row as it
was read (`retryRoutedRunOnDefault` and `claimRouteDelivery`,
`lib/alternate-route.ts`): the retry, or the route's delivery of a result.
Whichever lands first holds, for the worker and the recovery alike, so a job
is never retried twice, nor both retried and delivered. A route result read
after the retry is a late one: dropped, never delivered or charged to the
person, and recorded on the route's ledger as the platform's own cost
(`recordDroppedRouteResult`, `lib/video-route-ledger.ts`). A send claimed for
delivery that never finished, its task then read ended, is failed and refunded
as before, only while the row still holds that task; a delivery whose decision
cannot be written is left for a later look up to the age bound, then failed and
refunded. The recovery sends only the two plain generation lanes again
(image-to-video and text-to-video, which it can deliver); a lane that finishes
its clip in its own handler is sent again by its worker only.

A plugin's own admin screen may read and change the saved per-model routing
choices through `tk.adminVideoRoute` (`ee/billing/video-route-admin-model.ts`),
with the rules of Admin → Video route: a platform admin only, audited as them;
routable models only; routing added only over a schema proven whole; an
environment's first save keeping what the route takes today.

## Watched default runs

A platform answer (`platformRoute`, or `platformRouteImage` for an image) may
also keep the run on the default provider and ask to hear how it ends:
`{ default: true, watch: { key } }` (`PluginPlatformRouteWatchAnswer`, declared
by the host as `tk.capabilities.platformRunReports`). The run is exactly the
run a null answer leaves: the same hold, send, charge, failure and refund.
Nothing is routed, retried elsewhere or repriced because of it. An older host
reads the answer as null.

What the host does with it (`backend/src/lib/platform-run-watch.ts`):

- **A record on the job.** Admission keeps `input_data.__platformRunWatch`
  (which answer watched it, the model, the service's opaque `key`, the
  environment that admitted the job, the payer's opaque tag, the hold's base),
  signed for that job like a route decision and written under the same
  compare-and-set (a job that started or was decided meanwhile gets none, and
  the write itself never lands over a decision). A `__` key, so no job read ever
  returns it; a copy onto another job does not verify. A key that is empty or
  longer than 200 characters reads as a null answer.
- **A failure report.** `platformRunFailed(report)` is called when a watched
  job's run on the default provider fails for a reason of the provider's own,
  with `{ jobId, kind, model, key, env, payer?, stage, at }` and nothing of
  the error or the request. `stage` is `start` (refused before a task
  existed), `run` (the task ended failed) or `timeout` (the task was still
  running when the host gave up on it). `payer` is an opaque tag of who paid
  (an HMAC of the payer's id under the host's secret, cut to 22 characters):
  the same payer always has the same tag, the id cannot be read back from it,
  and a service can use it to cap how many failures one payer counts for,
  since a failure the provider gave no reason for may still be the request's.
- **Who delivered.** The settled reports carry `deliveredBy`. A watched run
  the default provider delivered is reported with `deliveredBy: "default"`
  and `watchKey`; a video job a route was chosen for at the platform's price
  that the route never delivered says `"default"` too.

**Which failures are the provider's.** One function classifies a failure
(`backend/src/lib/run-failure-class.ts`): content, request, payer (credits, a
policy, a wait of ours for a slot), stopped, after delivery, provider, still
in the provider (a task that may still be running), or unknown. The provider
client sets the class where it builds the error, from the provider's status
and words. Only `provider` is reported; an unclassified error never is.

**Where it is reported.** After the failure write that flipped the row and
after its refund, from the three places that fail a default-provider run: the
worker's final failure, the recovery of a saved task the provider ended
failed, and the give-up of a saved task that never finished. Only the write
that flipped the row reports, so a job is reported once; only the environment
that admitted it reports it (staging and production share one database and
the recovery scans every row). The report waits at most a few seconds for
all of its work, its own reads of the job included, and sends nothing after
that; an
error of the service is logged and dropped: it never delays, changes or
prevents the failure, its message or its refund. A guard
(`lib/__tests__/platform-run-report-sites.test.ts`) holds every file that
fails jobs to calling the report point or naming why it never fails a
default-provider run.

With no route service that listens, nothing is read or written.

## Choices a route cannot serve

A person sees only the choices that the provider which will actually run a
model can deliver. A route service says, per routable video model, which
values NO path of the model's routing can serve; those values are hidden.

- **The source.** One additive-optional, synchronous member,
  `routeChoices(model)` (`backend/src/lib/private-plugins/types.ts`), answered
  from the service's own snapshot of its settings: `{ exclusive, cannotServe }`,
  where `cannotServe` names values per setting in the platform's words
  (`@nodaro/render-rules` `route-choices.ts`): `mode` (catalog modes), `input`
  (`first-frame`, `last-frame`, `reference-image`, `reference-video`,
  `reference-audio`, `keyframes`), `resolution`, `duration` (whole seconds, or
  Auto), `aspectRatio`, `sound` and `referenceTaskType`. The host says it reads
  it with `tk.capabilities.routeChoices`. Null, a throw, an answer without a
  boolean `exclusive`, or an absent member says nothing of that model: nothing
  is hidden and every answer stays as it was.
- **When values are hidden.** Whenever the service answers for a model, every
  value its `cannotServe` names is hidden, whatever `exclusive` says. The
  service names only values no path can serve: a path that ends on the
  default provider serves every value the default provider offers, so a model
  whose fallback is the default provider is answered with none, and a model
  whose route sends one size to the default provider never names that size.
- **`exclusive` and the fallback in route-priced mode.** `exclusive` has one
  job. Where the saved policy puts a model on the route and the answer says
  `exclusive: false`, a request the route declines for its own settings (its
  `accepts` answers null, or the request has a setting the host never sends a
  route) runs on the default provider at the default price: admission stores
  no decision and holds it as an unrouted request, `POST /v1/quote` and the
  estimates price it at the default price (a plugin parent's quote of its
  reference-video child too, `routedRefVideoHoldQuote`), and a listed price id
  the route does not price lists the default price. A Generate Video Pro or
  Edit Video Pro run whose planned segment the route declines is priced as the
  default run the same way (`routedRunPricing` gives no routed pricing); a
  continuation of a run already on the route never falls back. With
  `exclusive: true`, or no answer, a declined request is refused, as before. A
  route that is gone, predates per-model routing, does not know the model or
  gives no quote still refuses, with its alert, as before; so does a reference
  clip the host could not read.
- **What a run is judged on.** ONE function decides it for the host and the
  editor (`routeChoiceJudgedSettings`): a generation run (Generate Video, Image
  to Video, Text to Video; the image-to-video and text-to-video lanes) on its
  inputs, mode, size, length, shape, sound and reference mode; one that
  declares an edit or an extend on its mode and that reference mode; a voiced
  run, a Video to Video edit, an Extend Video and a Lip Sync on their mode
  alone (the platform sets their size and length: a Seedance edit at Auto
  length is offered and runs); Generate Video Pro on its first clip's mode and
  the clip lengths its plan states (`segmentDurations`; never its whole
  length); a finalize on its 1080p. A draft also asks the size its 1080p
  finalize renders at, on every lane: where 1080p (or the draft's own 480p) is
  hidden, the draft itself is refused up front, naming the size, its Draft
  lever is not offered on any surface, and a finalize of a route draft is
  refused the same way at its own admission and quote.
- **One reading of a request.** What a request asks is read once
  (`routeChoiceAskOf`), with every setting it leaves unset filled as the route
  is asked it (`routeRequestSettings`: a draft's size, a one-size model's size,
  a 4K spelling as `4k`, then the request's value, then the model's own default
  request, `requestDefaults` in `video-routes.ts`, held to the default
  provider's request by `route-request-defaults.test.ts`). Admission builds its
  request with it, and every check before the run reads each node through it:
  the node's run as its builder sends it (`videoNodeRunOf`), with what is wired
  into it (`routeChoiceWiringOfNode`: frames wired, picked or by URL, and the
  reference images, clips and audio), so an unset sound that the model asks
  for, a wired start frame and the mode it makes are judged before the run.
- **One host function.** `routeChoicesNow()` (`backend/src/lib/route-choices.ts`)
  decides the hidden choices and which models fall back, and every surface
  reads it: the editor's and the published apps' answer
  (`GET /v1/surface/availability`, `models.hiddenChoices`), `GET /v1/models`
  and MCP `list_models` (the model's lists, features, defaults and pricing rows
  without them), MCP `get_app_inputs` (each input's options, only for a field
  its node is judged on: a value is listed while at least one model the app
  offers its node can serve it; the model input's own options are listed as
  they are), every estimate (through the price table), `POST /v1/quote`, the
  run's admission on both reservation lanes, the orchestrator before a run's
  first node, and every lane that starts an app run.
  `backend/src/lib/__tests__/route-choices-surfaces.test.ts` fails a surface
  that stops asking, and any other reader of the member.
- **One source per environment.** A process that loaded the plugins asks its
  service, and publishes what it read beside the route's listing
  (`video_route_listing`, per environment) whenever it changes; a process that
  loads no plugin (the standalone orchestrator) reads that copy, and has its
  node admitted by the API, which reads the service itself.
- **Refused, never changed.** A saved workflow, an app or an API call that
  still asks for a hidden value is refused before anything is held:
  `route_cannot_take_request` with reason `choice_not_offered` (422), a
  sentence that names the choice and says to pick another, and the choice
  itself (`choice: { setting, value }`). It is never moved to another value.
  A run's graph is checked before its first node, on every node it executes,
  every graph it nests and every component it runs (each read as above; the
  components are read only when something is hidden), so a run never starts,
  runs and charges its upstream nodes and only then meets the refusal. Only a
  value a field mapping writes at run time is left to the node's own
  admission, which refuses it before its hold.
- **Published apps follow the live state.** A hidden choice is never frozen
  with an app's version. A publish (an app's, a template's, a component's)
  prices a node that makes a hidden choice with the route set aside: at the
  default provider's price, or at the route's listed price for its id when the
  route lists one and it is higher (`listedHiddenChoices`, credits.ts). So a
  publish is never refused for a hidden value, the listed range and its "up
  to" count it, and it lists no less than the run is charged either way the
  value comes back (the default provider when the model's fallback becomes the
  default provider, the route at its listed price). A hidden choice is never
  stored among the choices a version left out, and a stored one reads as none.
  While the value is hidden, the app's screens and its input lists do not
  offer it and a run that makes it is refused; once it is offered again, the
  app offers it again without a republish. Choices left out at publish for any
  other refusal stay as they were.
- **The editor.** A hidden value is not offered in a generation node's
  dropdown, quick strip, sound switch, reference-mode menu or a published app's
  field, and the Draft lever is not offered where a draft's sizes are hidden.
  Every control names its node type, so a lane judged by its mode alone never
  hides or greys a value of its settings. A node that already holds a hidden
  value keeps it, shows it as unavailable, and its run is refused as above; no
  fail-safe moves it on a model that did not change. When the person switches
  the model, the model snap (`generateVideoProviderSnap`) moves a saved value
  the new model is not offered to the nearest one offered, and it never writes
  a hidden value when it picks one. The panel also says when a kind of input
  wired into the node, the mode they make, or an unset setting the run asks is
  hidden, before Run is pressed.
- **How current a page is.** The server reads the hidden choices live on every
  request. `GET /v1/surface/availability` is not cached; the editor and a
  published app read it again when the page regains focus (at most every 30
  seconds), every 5 minutes while the page is shown, and at once after a
  request is refused with `choice_not_offered`. `GET /v1/models` is public and cached
  for 5 minutes (`max-age=300`): a list read in that window can still show a value
  hidden since, or leave out one offered again; the request is judged on the
  choices of the moment.
- **Inert by default.** Community and Business read nothing. With no route
  service, or one without the member, nothing is read or hidden, and every
  answer is the one it always was.
- **Images.** Only routable video models are asked today. The member takes any
  catalog model id, and the shared rule reads resolution, aspect ratio and the
  inputs of any request, so the image route can join by asking its models in
  `routeChoicesNow` and checking at its own admission.

## Images

A route service may also run image jobs (`generate-image`, `image-to-image`,
`edit-image`), one image per request, through additive-optional members of the
same service: `acceptsImage`, `explainImage`, `quoteImage`, `startImage`,
`pollImage`, `platformRouteImage` and `platformSettledImage`
(`backend/src/lib/private-plugins/types.ts`; the host says it reads them with
`tk.capabilities.alternateImageRoute`). With `startImage` and `pollImage` absent
nothing is decided or written for any image job; in a credits edition the send
still reads its job once, so a decision already on it is honoured or refused,
never ignored. Community and Business read nothing, and every default path is
byte for byte what it was. The route service decides; the platform prices,
stores the decision and honours it.

| The platform (this repository) | The route service |
|---|---|
| Builds the neutral `PluginAlternateImageRequest` from the job (admission) and from the default provider's prepared send; a job with a setting the shape cannot carry is never offered | Decides which requests it takes, and at which price mode |
| Stores the decision on the job, signed (`input_data.__imageRoute`, `lib/image-route-decision.ts`) | Quotes one image in USD (`quoteImage`) |
| Holds and charges the job; records the route's reported cost as `jobs.provider_cost` | Submits the image and reads its task (`startImage`, `pollImage`) |
| Claims the job, saves the reference, reads the task, recovers a dead worker's task | Hears what was charged and what it billed (`platformSettledImage`) |

**Two price modes**, decided once per job:

- **"route"** (`ee/billing/image-route-admission.ts` `admitRoutedImage`):
  asked at admission, before credits are held, and only where the deployment
  turned it on (`IMAGE_ROUTE_QUOTE_PRICING`, off by default; see
  [deployment](../deployment.md)): a worker whose build predates the send hook
  would run such a job on the default provider at the route's price, so it is
  turned on once every worker runs a build with the hook. An `acceptsImage`
  yes with a usable `quoteImage` makes the quote, turned into base credits by
  the platform's one USD rule (`usdToCredits`) and priced as any base is at
  the job's price id, the job's hold override. The job is
  charged as held: an image is priced per image, so nothing is metered. The run
  goes to the route only; a run the route ends without a result fails and is
  refunded, never sent to the default provider.
- **"platform"** (`admitPlatformImageRoute`): asked right after credits were
  held as a default-provider run's, never for a job already priced on the
  route, with the request, the base that hold is built on and the price id it
  was held under. Its `platformRouteImageWanted(model)`, when present, is asked
  first, for each model the job may be sent as (the priced one and its
  image-to-image sibling): a model it never takes costs no read; once the job
  is read it is asked again for the model the send will name. It answers the
  same way as the video member (`PluginPlatformRouteAnswer`). A route id: the
  run goes to the route; the hold and the charge stay the default ones and the
  route's bill is a cost only. A route id with `waitMinutes`: the same, and
  while the route has no room (a start it refused before a task existed, or a
  task it ended `busy`, never billed) the job is freed and the send started
  again until that wait has passed since the first such answer (at most 30
  minutes, as for video, signed on the decision as `waitSec` and kept on the
  job's run record so a re-pick never waits longer); then the job fails,
  refunded, with the "try again later" sentence. `{ refuse: true }`: nothing is
  sent; the job fails at once with the `route_cannot_take_request` sentence
  (`unavailable`), its hold is released, and the caller is answered with that
  refusal (503 on the route; the node's own error in a workflow). A refusal
  may say why, `{ refuse: true, reason }`, with one of the video refusal
  reasons that fit an image (`PluginImageRouteRefusalReason`:
  `choice_not_offered`, `size_or_length`, `unavailable`, `other`): the job
  then fails with that reason's sentence and the caller is answered with its
  status, so `choice_not_offered` is a 422 that says the setting is not
  offered, as for video, and nothing is charged. Any other reason (one about a
  reference video or a draft) is `other`, so no sentence speaks of a video;
  none is `unavailable`. Null leaves
  the run on the default provider. With no wait, a send that turns out not to
  be the request decided, or a start the route refuses before anything exists,
  takes the default provider at the same price, and a task the route ended
  `busy` fails the job, refunded. A host that predates these answers reads a
  route id alone, and anything else as null.

**Never offered, in either mode:** a request whose default charge is settled
at the commit from the default provider's own task — GPT Image 2.6 Flare and
Sunburst at quality Auto, held at the Max row and settled on the task's usage —
since a routed result carries no such figure and would be charged its whole
hold; and a set held for the images it asks and settled on those it stores.
Both builders refuse them (`imageChargeSettledFromTask`,
`lib/image-route-request.ts`): admission never asks or stamps such a job, and a
send of one under a decision is "not the request decided".

**A decision this process cannot honour** never runs on the default provider at
a price it was not held at: a decision that does not verify fails the job,
refunded, whatever price mode it names; with no image route service in the
sending process a route-priced decision fails, refunded, and a platform-priced
one takes the default provider at the same price. A job already holding the
route's task that this process cannot read is the recovery's.

Both reservation lanes ask: the route guard (`ee/lib/credit-guard-impl.ts`) and
the workflow orchestrator (`node-executor.ts`), which loads no plugins and asks
the API through `/v1/image-route/internal/admit` and `/admit-platform`
(internal secret only). Each door says whether it is served itself; when it is
not, answers with an error (a 404 while a deploy swaps the API, a 403) or
cannot be reached, the orchestrator stops asking that door for a few minutes.
The platform door also says when its route never takes the job's priced model
(`wanted: false`), and the orchestrator then does not ask it about that model
for the same few minutes; a refusal it answers (503,
`route_cannot_take_request`) is re-raised as the node's error and pauses
nothing. The API gives each admission a deadline that ends before the
orchestrator stops waiting, and past it decides nothing (no route, no refusal);
a decision is stored by a compare-and-set that lands only while the job is
pending with no task (for the route's price, before any hold), adding the
decision to the job's inputs as they are then, and a refusal fails the job
only from a status no worker has taken. Nothing is read for a price id that
names no image model the send hook sends. A step a pack covers is never asked.

**The send.** The KIE image provider calls `takeImageRoute` (`lib/image-route.ts`)
with its prepared request right before each image send (`generateImage`,
`editImage`, the Kling Image 4 builder), only when the handler states the job
(`reconcileOpts.imageRouteJob`, taken off before any upstream call). The same
one-task-per-job rules as video hold: a claim (`provider_kind =
"alternate-image-route"`, `alt-image:claimed`) before `startImage`, the
reference (`alt-image:<ref>`) saved over it, a job already holding the route's
task read and never started again, a start with no answer never resent (the job
fails and is refunded, with an alert). A run that waits for room is freed (back
to no task) before each new start, never while a task it may be billed for is
held, and a cancel or a drain during the wait ends or hands back a job that
holds no task. Only models whose default send goes
through the hook are offered (`providers/kie/image-route-scope.ts`); the
two-task chain and the task-chained edits are listed there with their reason.
`__tests__/image-route-send-sites.test.ts` fails a new KIE image send, a new
file that sends a KIE task, or a new handler call of `generateImage` /
`editImage` that skips the hook without being listed.

**Recovery** (`lib/reconcile/image-route.ts`, kind `alternate-image-route`): one
status read through the plugin, never a re-start; a done task goes through
`finalizeJobWithMedia` exactly as the worker delivers it (watermark, stored
format, result gate); an ended task fails and is refunded; a claim whose
reference was never saved is failed and refunded after a short grace; a task
still running is bumped toward exhaustion. A process without the plugins leaves
the row alone.

**After the commit** (`workers/shared.ts` `commitJobCredits`):
`reportImageRouteSettled` tells the route service what was charged and what it
billed, for a job the route delivered, in either price mode. Nothing is read
when no route service listens.

## Models served only by a route

Some models have no default provider at all: the platform has no request of its
own for them, and only a deployment's route can run them. The catalog marks
such a model `routeOnly: true` (video and image; decided 2026-12-21), and
everything below follows from that one flag, read through one place
(`isRouteOnlyModel`, `@nodaro/render-rules` `route-only.ts`). No other list of
these ids exists. `backend/src/__tests__/route-only-catalog.test.ts` holds the
flag both ways: a model marked `routeOnly` has no default provider's config and
is declared by no default provider, and a text-or-image-to-video or
text-or-image-to-image model that no default provider declares is marked
`routeOnly` (or is a house model). A video model marked `routeOnly` has a row of
its own in the platform's `ROUTE_ONLY_VIDEO_ROUTES` (`@nodaro/render-rules`
`route-only-video-routes.ts`, keyed by id, as the listed routable models' rows
are): the request an unset setting is asked at, and whether a run is billed on
its reference videos' seconds, since there is no default request to mirror. The
row's length must be the model's own `defaultDuration`, so an unset length is
asked at the length it is priced at. The catalog check fails a video model
without a row, a row for any other id, and a mode the route send does not carry
(a lip sync, an upscale) until its send is built. The sends carry text and image
to video, a video edit (`v2v`, the clip as reference video 1 with the edit
declared) and image to image; an Extend Video entry (an entry whose only mode is
`extend`, such as `seedance-2-6-flash-extend`) is named by exactly one row's
`extendId`, whose model generates its new seconds, and is priced on its own rows
as that model's `extend` price head (`routedPriceHeadOf`). It also fails
a model that offers a setting its route request has no field for (a seed
without `noSeed`, a frame rate, HDR, web search, a set of several images)
(`routeOnlyLeverCatalogIssues`, backend `lib/route-only-levers.ts`).

**Where it is offered.** The model is a model here only where the
deployment's route service is loaded and says it serves it
(`servesRouteOnly(id)`, with the members a run needs: the send, the status
read and the platform-priced admission; `lib/route-only-served.ts`). No routing
setting has to be saved: the model has no other provider, so the route is its
only one, on every environment where the service serves it. The house rule's
judgment (`isModelDenied`, `lib/surface-deny.ts`) withholds it everywhere else,
exactly as it withholds an unserved house model: hidden from every listing,
menu and model list, and a saved workflow node that names it keeps the model
but is refused before anything is held. Community and Business load no plugin,
so nothing is served there. The orchestrator learns the served ids from its
API with the house models' (`/v1/house-models/internal/served`). The editor
withholds the model before the availability answer arrives, as it does a house
model. An admin can still switch the model off (Admin → Models), which hides it
like any other model. It never counts as a model restriction
(`modelRestrictionConfigured` stays off).

**What it is run on.** Its runs are held only on the steps its route send
carries (`ROUTE_ONLY_JOB_TYPES`, `routeOnlyRunsOnJobType`): text and image to
video (and a voiced video, for a model that takes its dialogue track as
reference audio), a video edit for a model that lists `edit` in its
`referenceTaskTypes` (run on the text-to-video lane with the clip as its
reference video, as every Seedance edit is), Extend Video for an extend entry
(and for nothing else), a picture, a picture from pictures and a picture edit
(`POST /v1/edit-image` naming the model's edit id, `muse-image-2-i2i`, at the
same price as on Modify Image; its ratio its send names as the request's own
ratio, an unset one the listed ratio nearest the source, as on Modify Image).
A saved Edit Image node naming such a model loads as Modify Image on both
engines (`retiredEditImageNodeType`, `@nodaro/render-rules`), so a workflow
runs it as a picture from pictures. A length the model
does not pick is refused (`reason: "size_or_length"`): Auto on any run but an
edit, whose length is its clip's. Every other step is refused before anything
is held (`422 route_cannot_take_request`, `reason: "step_not_offered"`): a lip
sync, an edit lane of its own, a Generate Video Pro or Edit Video Pro run, a character's,
object's, creature's or location's picture, a hold no route admission sees (a
metered hold, a step a pack covers), and a plugin's own picture render, which
fails at once (`backend/src/lib/route-only-gate.ts`, asked by the run routes'
credit guard, a workflow node's reservation, a pipeline stage's job and the
internal reserve endpoint; the last two are holds no route admission sees, so
they refuse such a model outright). The same gate is asked before anything
runs, so a refusal comes as early as for a hidden choice: `POST /v1/quote`
asks it of the run's own price id and job type, and the graph check
(`backend/src/lib/route-choice-refusal.ts`, `nodeRouteOnlyRefusal`) asks it of
each node as its hold will (the job its run is held under, its levers, its
picture settings snapped as its payload snaps them, its mask), for every
estimate (a listing's too: such a node never runs anywhere, so a publish
whose saved settings make it is refused and a choice that makes it is left
out), the orchestrator's pre-run check of every run (the graphs it nests and
the components it runs included) and every app-run lane. The editor's menus
offer such a model only on the nodes whose runs it carries
(`routeOnlyOfferedOnNode`), and Generate Video Pro's model list leaves it out.

**Its settings.** One table per kind (`backend/src/lib/route-only-levers.ts`)
says what each setting a run may carry is, read by admission and by the send
alike. A setting the model does not offer (another model's, left on a node
switched from it: a Kling mode, a CFG scale, a fixed camera) is dropped, as a
default request drops it, and the run goes ahead. A negative prompt is folded
into the prompt as the default request folds it, on both sides. A setting the
model offers that its route request has no field for is refused before the hold
(`reason: "setting_not_offered"`, its answer naming the setting in `setting`);
a key no rule knows fails the run at the send instead of being sent unjudged.
A model whose route takes no reference audio alone (`audioNeedsVisual` on its
reference limits: Seedance 2.6 and 2.6 Flash) has a run that would send audio
with nothing to see refused the same way before the hold: reference audio with
no frame, reference image or clip, or a voiced run with none of them, whose
dialogue track would be its only reference. The workflow estimate reads the
node's wiring for it.

**Its price.** A run is held exactly as any model's default run, at the
model's own platform price; then the platform-priced admission above asks the
route (`platformRoute`, `platformRouteImage`), and a route id stores the signed
decision with `priceMode: "platform"`. The person is charged the platform's
listed price, and the route's bill is recorded as a cost only. A deployment
that saves an explicit route policy for the model (Admin → Video route) runs it
at the route's own price instead, as for any routed model; a request that
route-priced admission declines is refused before its hold (such a model never
falls back), and a run the saved policy leaves to the platform-priced admission
that the route does not take is refused after its hold, with the hold returned,
since there is no default run to fall back to.

**Its send.** The provider router hands every call that names such a model to
the route-only provider (`providers/route-only`), by the flag, and never walks
a provider chain for it. An Extend Video run sends its new seconds as a call of
the entry's model (the extend recipe's `genModel`) with the tail as its
reference video and the extend declared, at the clip's own frame (`adaptive`).
A reference task type the model does not list is never sent. The video request is built straight from the call, with
its settings judged by the table above, unset settings filled from the model's
row with the length its price names, the voiced reading admission made (only
the voiced-video lane's first send carries the dialogue track) and frames and
references seated as admission asked the route about them (`video-request.ts`).
The request then goes through the routed send exactly as a decided run's does
(`takeAlternateRoute`, `takeImageRoute`). A later send of the same job (a voiced
run's plain clip, a retry with a reworded prompt after a copyright refusal)
asks the route again; a decline fails the run with its hold returned. A
plugin's own video render (`tk.providers.textToVideo` / `imageToVideo`) is
dispatched the same way.

**No exit to a default provider.** Every point where a run of a routable model
can reach its default provider is listed once, in `ROUTE_ONLY_EXITS`
(`backend/src/lib/route-only-models.ts`), with how it is closed. Before the
hold the model is refused (not offered here). After the hold, every way the run
would otherwise stay on or return to a default provider fails it as a final
failure with its credits returned:

| Exit | Closed by |
|---|---|
| The platform-priced admission, video and image: no answer, a watch on a default run, a request it is never asked about | refused: the job fails and its hold is returned |
| The orchestrator's pause after an admission it could not ask, video and image | never paused for such a model |
| A route that answers non-exclusive | never falls back |
| The provider chain | dispatched by the flag, never walked |
| A plugin's render sent straight to the default video provider, or a plugin's picture render | the video render is dispatched by the flag; the picture render fails at once |
| A setting no rule knows (one the model offers that the request cannot carry is refused before the hold) | the run fails before the route is asked |
| A send the route did not take (no decision, no route service, a decision that steps aside, the legacy consult) | the run fails; nothing falls back |
| The default request saved with the route's claim | never saved |
| A routed run sent once more on the default provider | never retried there |
| The recovery's resend, and the default-run gate | the gate is closed for such a model on every edition, asked of no service |
| The image route's scope | the model is in it with no default provider's config |

`backend/src/lib/__tests__/route-only-exits.test.ts` drives a test-only model
through every listed exit against the real modules and fails when one reaches
a default provider's send; a new exit does not compile without its driver.
`route-only-refunds.test.ts` follows one exit per kind to the credits: the
admission's own refusal and a failed send each release the reserved hold once,
and nothing is charged.

**What a route service owes for such a model.** A `true` from
`servesRouteOnly(id)` obliges the service to answer the platform-priced
admission for it with a route id whatever its saved routing says
(`platformRoute` / `platformRouteImage`; a refusal ends the run, refunded),
to want it at the platform's price (`platformRouteWanted` /
`platformRouteImageWanted`), to take it exclusively, to start the request
the platform built for it, and to take the same request again on a later send
of the same job.

**Concurrency.** Every job of such a model counts against one neutral name,
`route-only-models` (`lib/concurrency-lanes/provider-of.ts`), whatever the
job. Like any provider name, it has no ceiling until an admin sets one (Admin →
Live usage → Settings).
