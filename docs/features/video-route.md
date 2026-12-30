# Video route (Admin, Cloud)

**Admin → Video route** chooses which provider runs each routable video
model — the Seedance 2.x models (Seedance 2, 2 Fast, 2 Mini, 2.5 and 2.5
Flash), MAGI-2, Muse Video 2.0, Wan 3.0 and Wan 3.0 Prime, HappyWan and HappyWan Prime, MiniMax H3, Kling 4.0, Kling 4.0 Flash, Kling 4.5 Preview,
PixVerse V7, Gemini Omni Flash 1.2 and Grok Imagine Video 1.5: the platform's default provider, or an **alternate route**
the deployment operates. The choice is
made per model, and can be overridden per service: a platform lane (Generate
Video, Text to Video, Extend, Lip Sync, voiced video, character / location /
object / creature motion) or a plugin feature that runs the model for its own
steps (Video Remake, Generate Video Pro, Edit Video Pro, UGC, …).

Nothing changes until an admin chooses the alternate route for a model. With
nothing saved every model runs, and is priced, exactly as before.

From the first save on, the saved choices alone decide the route, for every
model and service. The page shows what the alternate route already runs
before that first save and pre-selects it, so saving keeps it there; when
the route cannot report it, the page says so, and anything it ran moves to
the default provider unless the alternate route is chosen for it.

## What the choice changes

- **New jobs only.** A job keeps the route it was admitted on, whatever is
  saved afterwards. **Revert all to default** puts every model back on the
  default provider for new jobs.
- **Each environment on its own.** Staging and production keep separate
  settings, even though they share a database.
- **No fallback.** A job admitted on the alternate route runs there or fails.
  A start that the route refuses before anything is created is tried once
  more; after that, or after any other failure, the job fails and its
  credits are returned in full. It never switches to the default provider
  mid-run.
- **A slow run is waited for, up to 24 hours.** The alternate route cannot
  cancel a run it has started, so a Generate Video run (image-to-video or
  text-to-video) on it is never given up on while the route still reports it
  as in progress. The job stays *processing*, with its credits held, for up
  to 24 hours from the start of the route's task. A clip that arrives in that
  time is delivered to the job (and to its node, when a workflow runs it) and
  charged like any run on the route. The job fails, and its credits are
  returned in full, only when the route reports the run failed or expired, or
  when 24 hours pass. A workflow waiting on such a node waits with it: the
  node's own time limits and the run's grow by the same 24 hours. Other video
  services on the route (extend, lip sync, voiced video, entity motion,
  upscale) finish their clip after the route delivers it, so they keep the
  usual limits.
- **A request the route does not take is refused.** When the selected route
  is unavailable or does not take a request, the request is refused before
  anything is held. It is not sent to the default provider. The page lists,
  per model and service, how many requests the route took and why the
  others were refused.
- **Follow-ups stay on their route.** A Seedance 2.5 draft is finalized on
  the provider that made it, at 1080p or 4K. A draft the alternate route
  made is finalized on the route, at 4K too where the route finishes its
  drafts at 4K. A 4K finish renders far longer than other runs (a 4 s
  draft's took about eight and a half minutes; a 30 s draft's is estimated
  from that one measurement at about an hour, not yet measured), so its run
  is read for up to 100 minutes
  from the start of its render, whichever attempt of the job is reading,
  and its workflow node's time limits grow to match. Where the route does
  not finish its drafts at 4K, a 4K finish is refused before anything is
  held (a choice not offered), never sent at 1080p or to the default
  provider, and where this deployment's Seedance 2.5 drafts are made on
  such a route the editor leaves the 4K finish out
  (`models.seedanceDraftFinish4k` of `GET /v1/surface/availability`),
  except for a draft the default provider made, which is finished on that
  provider at 4K.
  Where the route finishes at 4K only drafts up to some length (for
  example 10 seconds), a 4K finish of a longer draft is refused the same
  way, before anything is held, with a sentence that names that length
  ("A 4K finish is offered for drafts up to 10 seconds. Pick 1080p."). A
  draft is counted in the seconds its finish is billed for. The length is
  read from the route itself, at each length a finish can be sent with, so
  the editor, the finish's quote and estimate, and the run agree (an
  estimate of a whole workflow does not name the length yet; the finish's
  node is refused with it when it runs): the editor leaves
  4K out for a wired draft longer than that and says why under the menu,
  and a node already set to 4K keeps it, greyed with the length it is
  offered for (`models.seedanceDraftFinish4kMaxSec` of
  `GET /v1/surface/availability`; decided 2026-12-23). The limit applies
  only to a draft the route made, or one not made yet: one the default
  provider made is finished by that provider at any length.

## MAGI-2 on the alternate route

The alternate route takes MAGI-2 the way its own supplier does, and the
request is decided, priced and sent the same way:

- **No frame.** A wired first frame (and a last frame) is sent as a
  reference image, named in the prompt as the opening (and closing) frame,
  the same way frames go beside references. It guides the clip; it is not
  its exact first frame.
- **1080p** always, and whole seconds from 4 to 30.
- **No seed.** MAGI-2 is offered without one; a seed a request still carries
  is ignored, never a reason to refuse it.
- **Priced per second of output video.** Reference images, videos and audio
  do not change the price of a MAGI-2 run on the route: the Run button and
  `/v1/quote` show the run's price for its length, which is what the run holds
  (see [MAGI-2 pricing](../nodes/ai-video/generate-video.md#magi-2)).

## HappyWan Prime at 4K

The alternate route renders HappyWan Prime at 480p, 720p and 1080p. A
HappyWan Prime run at 4K (HDR, UHD and DCI included, and a 4K HappyWan Prime
Extend) is never offered to the route: it runs on the default provider,
whatever is saved for the model, and is priced, held and charged there. The
Run button, run estimates and `/v1/quote` show the default provider's price
for it. Unlike a request the route declines, it is not refused (decided
2026-12-19). HappyWan's edit, where its switch is off here, is handled the
same way.

## Kling 4.5 Preview with reference images

The alternate route takes Kling 4.5 Preview's text and frame runs, and its
draft and silent runs. It takes no reference images for this model. A Kling
4.5 Preview run that sends reference images, with or without a start or end
frame beside them, is never offered to the route: it runs on the default
provider, whatever is saved for the model, and is priced, held and charged
there. The Run button, run estimates and `/v1/quote` show the default
provider's price for it, and it is not refused (decided 2026-12-27). A draft
or a silent run exists only on the route, so neither is offered beside
reference images.

## The price of an extend, asked before it runs

Where a model's price follows the alternate route, an Extend Video run is held
at the route's price of that run, which depends on the seconds added and on
the exact length of the source's last seconds. `GET /v1/credits/model-cost`
and `POST /v1/credits/model-costs` answer it two ways (decided 2026-12-25; see
[the API guide](../api-integration.md#model-catalog)):

- `<provider>:<resolution>:sent-<S>s:added-<A>s` names those seconds and is
  answered with the figure that run is held at. A run with its sound turned
  off adds `:silent` at the end, and is answered as that run is decided: the
  route's price where the route takes it, the default price where the route
  serves the model only with sound and the run goes to the default provider,
  and refused where the run would be refused;
- `<row>:<N>u` names only the run's units and is answered with the route's row
  × the units: at or above the hold, except that rounding can leave it under
  the hold by less than one step of the route's price rounding.

Both, and the row's own identifier, are decided under the Extend Video
service's own routing, as the run is, and the route's row carries the price
correction of the model's extend runs. With the model routed and no route
available to take the run, the run is refused and holds nothing: the row and
both identifiers are refused too, never answered at the default price.

The Run button's quote and a workflow estimate already price the run itself.

## Extend Video runs that stay on the default provider

The alternate route takes an **Extend Video** run only for a model whose
extensions it prices: today Seedance 2.5, Seedance 2.5 Flash, HappyWan and
HappyWan Prime (Seedance 2.6 Flash is served only through the alternate
route). Every other model's extension runs on its default provider, whatever
is saved for the model, Extend choice included (decided 2026-12-24):
**Seedance 2.0** (`seedance-2-0-extend`), **Kling 4.0** (`kling-4-extend`),
**Muse Video 2.0** (`muse-video-2-extend`, decided 2026-12-20) and
**Gemini Omni Flash 1.2** (`gemini-omni-flash-1-2-extend`). Such a run is
priced, held and charged at its default price, and is never refused or
stopped for the route: with the model routed only to the alternate route, it
is still sent to the default provider. Where that provider cannot serve it,
the run fails there and its credits are returned in full; to refuse such runs
before any credits are held, an admin switches that extend model off for the
deployment. The Run button, run estimates, `/v1/quote`,
`GET /v1/credits/model-cost`, `POST /v1/credits/model-costs`, `GET /v1/models`
and MCP `list_models` show that price (see the
[Seedance 2.0](../nodes/ai-video/extend-video.md#seedance-20-extend-credits) and
[Kling 4](../nodes/ai-video/extend-video.md#kling-4-extend-credits) extend
credits). Choosing
the alternate route for such a model's Extend service changes nothing; the
model's own generations follow the saved choice as before.

## Muse Video 2.0 on the alternate route

The alternate route takes Muse Video 2.0 the way its own supplier does, and
the request is decided, priced and sent the same way:

- **A start frame is a reference image** on both routes: it joins the
  reference images after your own and is named in the prompt as the opening
  frame. It guides the clip; it is not its exact first frame. There is no
  end frame.
- **720p** always, with sound, and whole seconds from 4 to 30. A run at
  **Auto** length (the model picks the length) is not taken by the route, so
  it is never priced there: where such a request runs on the default
  provider, the Run button, run estimates and `/v1/quote` show the default
  provider's Auto price (held at 30 s, with or without reference videos; see
  [Muse Video 2.0 pricing](../nodes/ai-video/generate-video.md#muse-video-20-pricing));
  where it is refused, they give the same refusal the run gets.
- **No seed.** Muse Video 2.0 is offered without one; a seed a request still
  carries is ignored, never a reason to refuse it.
- **Priced per second of output video.** Reference images, videos and audio
  do not change the price of a Muse Video 2.0 run on the route (measured
  2026-12-21), as on the default provider (see
  [Muse Video 2.0 pricing](../nodes/ai-video/generate-video.md#muse-video-20-pricing)):
  a clip not produced yet never makes its price a range.

## Models served only by the alternate route

**Seedance 2.6**, **Seedance 2.6 Flash** (with its Extend Video choice) and
**Muse Image 2** have no default provider: only the alternate route runs them.

- **Offered only where the route serves them.** On a deployment whose
  alternate route serves such a model, it is listed like any other. Anywhere
  else (Community, Business, or a Cloud deployment without the route) the
  editor's menus and the model list (`GET /v1/models`, MCP `list_models`)
  leave it out; a tool's list of accepted model names may still name it, and
  a saved node, an app input, a tool call or an API call that names it is
  refused before any credits are held. No routing setting has to be saved
  for it.
- **Charged the listed price.** A run is held and charged the price these
  docs list for it (see
  [Seedance 2.6 pricing](../nodes/ai-video/generate-video.md#seedance-26-and-seedance-26-flash)
  and [Muse Image 2](../nodes/ai-image/generate-image.md)), whatever the
  route bills for it. Where an admin saves an explicit route choice for the
  model on this page, it is priced like any other model on the route (below).
- **No fallback.** A request the route does not take is refused before
  anything is held, with a reason. A run that fails on the route after its
  hold fails with its credits returned; it is never sent anywhere else.
- **What they are run on.** Text to video, a start frame, first and last
  frames and references (both Seedance 2.6 models); an edit of one clip in
  Video to Video and an extend in Extend Video (Seedance 2.6 Flash only); a
  picture from text or references, and an edit of a picture in Modify Image
  (Muse Image 2). Every other step (a lip sync, Generate Video Pro, Edit
  Video Pro, a character's or location's picture, an inpaint mask) is
  refused before anything is held, and so is an **Auto** length on any
  Seedance 2.6 run but Flash's edit.

## What a run on the alternate route costs

- **The price is the live one.** The editor, run estimates, `/v1/quote`, the
  API and MCP show the price of the route chosen right now. The prices
  written in these docs for Seedance 2, Seedance 2 Fast and Seedance 2 Mini
  are the ones Nodaro Cloud charges. For every other model they are the
  default provider's, and a run on the alternate route can cost less or more
  than they say.
- **A generation at Auto length is never priced on the route.** On every
  model, a run that lets the model pick its length is not taken by the
  route (an edit, whose length is its clip's, is). Where such a run goes to
  the default provider, the Run button, run estimates, a published app's
  price and `/v1/quote` show the default provider's Auto price, its
  reference videos counted as the default provider counts them; where it is
  refused, they give the same refusal the run gets.
- **Held from the route's quote, charged what the route billed.** A run holds
  the route's quote for that request (its length, resolution and measured
  reference clips), plus the same add-ons as on the default route (the
  seamless-loop trim, a character voice track). When it finishes it is
  charged the route's verified bill for it, with no upper limit: less than
  the hold is returned, more than the hold is collected from the balance. A
  run that fails, including one whose clip arrived but could not be finished,
  is charged nothing.
- **What counts as the verified bill.** The amount the route reports for the
  run. When the route reports the seconds it billed instead of an amount,
  the bill is those seconds at the route's agreed rate. A run the route
  reports neither for stays delivered, with its settlement pending. An
  estimate is never charged, and a bill of zero is not a bill.
- **A run the route has not billed yet.** The platform reads the route again
  for the bill, with a growing wait between reads, for 48 hours. After that
  the run appears under **Held settlements** with one alert, and an admin
  either settles it at the quote it was held at or releases it. The page
  shows what each action would charge before it is chosen. Settling at the
  quote prices only the parts the route never billed; billed parts keep
  their real bill, and when the total is far above the quote the run is
  held for its own confirmation instead of charged. A release records the
  loss, and the page shows that figure before it is chosen. The route is
  still read for a late bill for seven days, for every part of the run that
  may still be billed: one that arrives is recorded with its difference and
  alerted, and nothing more is ever charged for it. A send that started and
  could never be read to an end is not charged, even when a bill for it
  arrives later; it is recorded and listed in the daily check as a possible
  loss, and its bill, when it comes, as a known loss.
- **What a loss is.** On every path (a run that failed or was cancelled, a
  release, a run that delivered nothing, a clip that was replaced, a late
  bill) the loss recorded is what the route billed for the parts that were
  not charged, or the quote of a delivered part it has not billed yet. It is
  the route's cost only, with nothing the platform adds on top. It is
  corrected when the real bill arrives, down as well as up.
- **Only the clip delivered is charged.** When a step of the platform's own
  fails after the route delivered a clip (a voice track that could not be
  laid on) and a second clip is made, the run is charged for the clip the
  person received. The other clip's bill is recorded as the platform's loss.
- **A bill far above its quote waits for an admin.** This test always runs on
  the total about to be charged, whatever was decided before. When a run's bill is
  more than a set multiple of its quote (5 unless an admin saved another
  number on the page), the run is delivered but not charged. It appears
  under **Held settlements**, with one alert. **Confirm charge** charges it
  in full; **Reject** releases the hold and records the bill as a loss. A
  confirmation is for the total the page showed: the route is read once
  more when the button is pressed, and if the total is no longer that one
  (a bill arrived meanwhile) nothing is decided and the page shows the new
  total to look at again. A
  run with several tasks is compared as a whole: the sum of what they billed
  against the sum of their quotes.
- **A charge the payer could not cover.** When the balance cannot cover the
  part of a bill above the hold, the unpaid part is recorded and an alert is
  raised. By default nothing else happens: the payer's later runs and
  funding are not affected. **Enforce unpaid charges** (off by default)
  makes it binding: that payer's new paid runs are refused with
  `402 routed_balance_due` until it is paid, and later top-ups and budget
  grants repay it first. It applies to the environment it is saved in only:
  a charge left unpaid on staging never blocks, or collects from, a run or a
  top-up in production. A top-up or grant is never refused or delayed by a
  repayment: one that cannot be applied at that moment is applied shortly
  after, takes no more than the balance (or a workspace budget's free room)
  then holds, and after ten failed tries is reported in the daily alert
  and left for an admin; the charge stays owed. A deployment whose customers pay through an
  [external wallet](../external-wallet.md) must have a wallet that supports
  the routed contract before turning it on.
- **Listed prices are the safe figure for a reference no longer than the
  output.** A model list or a "from" price for a reference-video run is the
  price of a reference as long as the output; a run with a shorter reference
  settles lower. A reference longer than the output costs more than the
  listed figure: the run's own estimate and its hold are quoted on the
  measured reference.
- **Prices follow what runs cost.** When runs keep billing more than they
  were quoted, the price of that model, resolution, reference video or not,
  and kind rises on its own, one small step at a time, up to a ceiling. A
  rise applies to the runs it was learned from: where the route bills a
  run's reference video, a run with one raises the price of runs with one,
  never of runs without. An admin can set or reset each one under **Price
  correction factors**.

## Stopping a run

For every routable model (on either provider), a run whose
video has already started is not cancelled by **Stop**, by stopping an app
run, or by a node that timed out. The provider is already making it, so it finishes, lands
in **My Library**, and is charged like any finished run. The node shows that
it stopped and that the video finishes in the library; nodes after it do not
get it. A run stopped before its video started is cancelled and its credits
are returned, as before.

The same holds for an **Extend Video** run whose new seconds are made by one
of those models through its usual send: today Seedance 2.5, Seedance 2.5
Flash, Seedance 2.6 Flash, Seedance 2.0, HappyWan, HappyWan Prime and Kling 4.0. The Gemini Omni
Flash 1.2 extend is made on a separate provider service that this rule does
not cover: **Stop** still cancels it and returns its credits.

If the workflow is picked up again after a restart while such a video is
being made, the run waits for that video instead of asking for it again, so
it is charged once.

Where the deployment setting `EXTEND_VIDEO_STORES_TASK` is on (it is off by
default; see [the deployment guide](../deployment.md)), an **Extend Video**
run of those models saves the provider's answer to its request on its job as
soon as it arrives. If the worker making it stops after that, the job is
picked up again, by its queue or later by the background check: it waits for
the new seconds, joins them onto the source and delivers the extended video,
charged once, without asking for them again. That holds for a run on the
default provider. A run on the alternate route is finished the same way when
its queue picks it up again; one the background check finds with no worker
left is failed and its credits are returned. A job that is still not finished
when its own time limit has passed is failed and its credits are returned.

A video whose request went out but whose answer from the provider was never
saved, because the worker sending it stopped, is failed and its credits are
returned; its step runs again unless the run was stopped.

## Alerts and checks

The page shows both providers' balances and can raise an alert when either
is below a number an admin sets. Leave a number empty for no alert. Nothing is
switched automatically.

A daily check (**Daily spend check**) lists the verified bills this
environment recorded on routed jobs for each day, each counted on the day the
route billed it (even when the bill reached the platform days later: the last
nine days are checked again each time), with known losses in a column of their
own, and what the route billed for this environment's image jobs that ran on
the alternate route (**Routed images**). An image has no bill of its own on
the platform: its figure is the one the route reported when it read the task
done (else the cost the job recorded), and it counts on the day the route
reported it done. An image the route billed that did not complete afterwards
(it failed, was cancelled, was blocked by a check or was rejected on review)
still counts, and is shown as lost; one still waiting on a review counts once
it ends. An image with no figure is shown at its quote, as not billed yet, or
as having no figure at all. Beside them it
shows what every environment recorded for the same day, its bills and its
routed images, with each environment's figure under the total, and what the
route's account reports it spent that day. Every environment records the work
it sends, and they all spend from the one account, so the account's spend is
set against what every environment recorded, never against this
environment's alone: **Account beyond all environments** is what the account
spent beyond all of it (a minus sign when what was recorded comes to more);
the known other spend set on the page is not taken off there. That figure is shown for context only; the
account check below is the one that alerts. A day checked
before every environment's bills were kept shows "-" in those two columns. The
daily check alerts, for the day just ended, on this environment's bills that
were never reported and on its sends that were never read to an end.

The route's account can be shared by more than one environment, and by
alternate-route runs made while no routing choice is saved, so the account
itself is checked once a day for all of them together: what it spent each day
against every environment's bills, what the route billed for every
environment's image jobs that ran on it that day (counted the same way as in
the daily check, images that did not complete included), the parts still to be
billed at the route's estimate (images with no figure at their quote among
them), and the recorded cost of those other runs. The page lists each day
checked under **Account check (all environments)**: its **Recorded (all
environments)** column is the bills and the routed images together, with each
environment's figure, the routed images' share and any routed images lost
below. An image whose decision names no environment is counted under
`unknown`.

- **What it alerts.** The account spent more than all of that (paid work
  nothing recorded may exist), or what was recorded comes to more than the
  account spent (the recorded bills may be wrong), past the drift percentage
  set on this page and never for less than a small allowance. A day is alerted
  only when the next day's check still finds the difference, so a bill that
  arrives late, or the next day's figure, can explain it first; it is alerted
  again only when the difference grows.
- **Runs that straddle midnight.** A difference on one day that the next (or
  previous) day's opposite difference offsets, within one run's worth, is
  counted as a run billed on one side of midnight and recorded on the other,
  and is not alerted. The page shows it as **Straddle**.
- **Known other spend.** When something else this platform never records also
  spends from the same account, set **Known other spend on the route's account
  (USD per day)** to what you know it spends. It is taken off the account's
  spend before the check alerts. It is 0 by default: the check never guesses
  at other spending.
- **When the account cannot be read.** The check runs every hour. A day whose
  spend could not be read stays **Pending** and is read again on the next
  checks while the route still reports it (the day just ended and the one
  before). A day still unread after that is **Not measured**, alerted once, and
  not compared. A check that fails is alerted and runs again the next hour.
- **Late bills.** The last nine days are checked again each time, so a bill
  that arrives late corrects its own day.
- **Who runs it.** One environment with a routing choice saved runs it for the
  whole account; its alerts appear on that environment's page.

These checks only alert; they change no charge.

A choice that adds a route (puts a model, or one of its services, on the
alternate route where it was not before), or that turns on **Enforce unpaid
charges**, is saved only when the database confirms that its routed-video
schema is complete. It is refused while that cannot be confirmed (for example,
before the schema check is installed). Removing a route, changing only a
threshold, and **Revert** are always allowed.
