# Free credits

When signup credits are available, eligible Nodaro Cloud accounts can receive
a one-time grant of **300 credits**<!-- credits: n/a -->. Check the current
offer on the pricing page. The following grant rules apply while it is active.

Admins can pause the offer in **Admin → Settings → Free credits for new accounts**.
Pausing hides the guest offer and stops automatic grants, welcome claims and
first-purchase bonuses. It leaves existing balances and purchases intact.
Eligible accounts, including those created during the pause, can claim once
the offer resumes. If you made a qualifying first purchase while the offer
was paused, your next balance check after it resumes can release a withheld
grant. You do not need to buy again. The email opt-in setting is saved separately.

### Monthly limit

**Monthly signup credit limit** sets the total across all accounts. A blank
field means unlimited. The counter includes automatic, welcome and first-purchase
credits already issued this month, even before you set the limit. Taking
credits back does not restore room. Existing balances are unaffected.

If the next full grant would exceed the budget, the offer pauses. With a limit
of 1,000 credits<!-- credits: n/a -->, three full grants of 300 credits<!-- credits: n/a -->
leave 100 credits<!-- credits: n/a --> unused. No partial grants are made.
The counter resets at midnight on the first of each month in Israel. A manual
pause stays in effect until you turn the switch back on.

## When the welcome offer is on

While a deployment has the welcome offer switched on, the grant waits for
your yes: say yes to product updates and tips by email — in the welcome
pop-up, or in the banner on the home screen — and the free credits land in
your account at once. You can unsubscribe anytime.

The pop-up opens by itself on the home screen. Closing it without answering
(the ×, Escape, or a click outside it) keeps the offer open, and the pop-up
opens by itself again on a later visit: at most once a day, three times in
all, and never twice in one visit. **Maybe later** is an answer: the pop-up
does not open by itself again. Either way the banner stays until you say yes.
The count belongs to your account, not to the device or the app you open.

When a run needs more credits than the account has, the **Insufficient
Credits** dialog offers the free credits again, above the figures, with
**Upgrade Plan** and **Buy Credits** below as always:

- The free credits cover the run: the dialog closes. Press **Run** again —
  nothing starts on its own.
- The run still needs more: the dialog stays and shows the new balance. The
  free credits bring your plan's credits up to the grant's amount; they are
  not added on top of plan credits you already have.
- If your balance could not be read right after the yes, the dialog shows
  the grant's amount (or what you had, if that was more) until the balance
  arrives, then shows it — and closes if it covers the run.
- The grant was withheld: in place of the offer, the dialog shows the notice
  the banner at the top of the app shows — that the free credits are added
  with a first purchase (next section), or, when your balance says the
  browser could not be checked, to turn off the ad blocker or privacy shield
  and reload. If the balance could not be read just then, it shows the
  first-purchase notice.

The "Yes" in the dialog is never the first thing it focuses: pressing Enter
right after it opens closes it instead of saying yes.

The dialog opens before the whole workflow's **Run** starts. For most nodes it
also opens when the node's own run (its ▶, or **Run This Node** in its
settings) is refused for a credits shortfall and the refusal names the
figures. That includes the podcast nodes (Tighten Episode, Chapters, Trailer,
Clip Pack and Speaker Layout): their own run and their **Continue** are
refused when the balance cannot cover the run's estimate, and the dialog shows
that estimate, with a note under it: the figure is the run's estimate, and the
run is charged what it uses. Their **Render final** runs as part of the
workflow's run. When that run also makes a UGC video, the editor checks the
balance itself and can open the dialog before anything is sent. Otherwise a
refusal shows on the node, as before. When a credits refusal names no figures,
the node shows the same error notice as before.

## When the grant waits for a first purchase

Occasionally the grant is not applied automatically. When that happens the
account works normally, and a banner at the top of the app says that the free
credits are added with your **first purchase**:

- Buy any credit pack, with any card. The free credits are added on top as
  soon as the payment settles — there is no separate activation step and no
  card-on-file form.
- A subscription brings its own monthly credits instead; the one-time grant
  does not stack on a plan.

## When you subscribe, and when a subscription ends

Free credits you have not spent when you subscribe move into your top-up
credits, valid for 90 days from the day they move, like any top-up. When the
subscription ends, the plan's remaining credits end with it: the account is
back on the free tier with no subscription credits, and it keeps every top-up
credit it holds. Ending a plan does not add free credits; a one-time grant
the account never claimed can still be claimed afterwards.

If you believe your grant should have applied and you would rather not buy
anything, contact support from the same account and we will look into it.

## What the grant covers

The grant is the free tier's spending balance: it works with every model the
free tier can run, and there is no daily cap. Image and video outputs are
watermarked while the account is on the free tier, with no subscription and
no credits bought. A subscription lifts the watermark while it lasts, and
buying a credit pack lifts it for good on runs made through the API, SDK, CLI
and MCP (see [pay-as-you-go accounts](../api-integration.md#8b-pay-as-you-go-accounts)),
unless the credits bought are all refunded. Details of what each tier
includes are on the [pricing page](https://app.nodaro.ai/pricing).

## Your first Remake on us

Until an account buys anything (a free trial that ended unpaid does not
count), its first Video Remake run is on us when its credits cannot cover
it: a 4-second preview at 720p on Nodaro Prism, Nodaro Pulse or
Nodaro Wave, with any roles, pictures, style or extra steps, estimated at
under 800 credits<!-- credits: n/a --> (the "about" figure shown for the run). The run
shows its real price, with "Your first Remake: we cover what your credits
don't (this once)" beside it. It runs, it is charged as any run, and the
offer covers what your credits could not, so your balance ends at 0.

- The offer is your first Video Remake run: once it finishes, the offer is
  used, also when your credits paid for all of it.
- On Nodaro Prism and Nodaro Wave the offer covers the Economy run (the default
  Quality), not a Full one at 720p.
- The offer's credits are held for that run alone: they are not added to
  your balance, and only that run's steps draw on them, after your own credits.
- While the offer covers part of that run, another run you start is refused
  until it finishes, so it cannot leave the Remake short. A running first
  Remake can't be moved to the Trash (nor its workflow or project deleted)
  until it has finished.
- If that first run fails, everything your own credits paid for it comes back
  to your balance once its last step has settled, so a failed first run costs
  you nothing. This holds for up to 3 failed first runs (the deployment may
  set another number); after that, a failed run keeps what its finished steps
  cost, as any run. It holds only for a run estimated at under
  800 credits<!-- credits: n/a -->, the offer's price limit: a larger first
  run that fails keeps what its finished steps cost.
- A run that fails or is cancelled before the offer paid for anything does not
  use it, and your next run can. A run you cancel keeps what its finished
  steps cost, as any run.
- An account that has not claimed its signup credits yet gets the offer once
  it does; until then no run is covered.
- While the offer is yours, the Video Remake page and the trend run page offer
  only those previews; full-length runs and the higher resolutions are shown,
  and unlock with credits.
- A credit pack or a subscription, at any time, ends the offer.

The API side (the fields an app reads, and the refusal for a run the offer
does not cover) is in
[API integration § First Remake on us](../api-integration.md#first-remake-on-us).

## Video on free credits

Until an account buys anything, its video runs within these limits:

- **Not available:** every Kling model (generation, motion transfer, lip-sync)
  except Kling 4.0 Flash and Kling 4.5 Preview, Seedance 2.5 (including its HD finalize step)
  except Seedance 2.5 Flash, and Seedance 2.6 except Seedance 2.6 Flash,
  video upscaling (VEO 1080p / 4K, Topaz), and extending a video.
- **Kling 4.5 Preview** (`kling-4-5-preview`) allows 3 or 4 seconds at 480p from text, frames or reference images under the default limits. HD finalization requires paid access.
- **Kling 4.0 Flash** (`kling-4-flash`) is open to free
  credits, within the limits below: 3 or 4 second clips at 720p, its only
  resolution.
- **Seedance 2.5 Flash** (`seedance-2-5-flash`) is open to free credits within
  the limits below: a 4 second clip at 480p, its lowest resolution. Seedance
  2.5 itself, its HD finalize step and its extend stay unavailable, and so does
  Seedance 2.5 Flash's extend (`seedance-2-5-flash-extend`): extending a video
  is not available on any model (Gemini Omni Flash 1.2's extend,
  `gemini-omni-flash-1-2-extend`, included).
- **Seedance 2.6 Flash** (`seedance-2-6-flash`), where it is offered (see
  [Seedance 2.6 and Seedance 2.6 Flash](../nodes/ai-video/generate-video.md#seedance-26-and-seedance-26-flash)),
  is open the same way: generating a 4 second clip at 720p, its lowest
  resolution. Seedance 2.6 itself stays unavailable, and so do Seedance 2.6
  Flash's extend (`seedance-2-6-flash-extend`) and its edit of a clip in Video
  to Video (an edit runs at its clip's own length, and free credits take no
  automatic length).
- **Every other video model:** clips of **up to 4 seconds**, at the model's
  **lowest resolution** (for example 480p on Seedance 2 Fast, 720p on VEO 3.1
  Lite, 1080p on MAGI-2, its only resolution). A model whose shortest clip is longer than 4 seconds is not
  available, and an "Auto" length is not accepted. Name the resolution: a
  request that leaves it out is refused, because the model would render its
  own default. A run is judged on the length it delivers: VEO 3.1 Lite renders
  a run with reference images at 8 seconds whatever length is set, so with
  reference images it needs paid credits (its length options are locked while
  they are wired); without them a 4 second clip runs as before. An edit of a
  clip on a Gemini Omni model renders the stretch of the clip that it edits,
  so that stretch must be at most 4 seconds, whatever length is set: trim a
  longer clip, or use paid credits. A clip that cannot be measured counts as a
  long one, unless its trim names an end.
  Motion clips (character, location, object, creature) need paid
  credits at these limits: each model they offer is closed to free credits,
  makes clips longer than 4 seconds or, with no resolution setting to lower,
  renders above its lowest resolution (Seedance 2 Mini). A shot of a
  Story→Video pipeline has no resolution setting either, so a model whose own
  default is above its lowest resolution is not available for it.
- **Video Remake is not limited.** A Video Remake run (either engine, a
  preview or the whole clip), a draft's Full Quality and a trend run work on
  free credits like on any account: the limits above are not applied to the
  steps of a Video Remake run. The run still needs enough
  credits to cover its quote. Calling a video model yourself (Generate
  Video, Video Upscale, the API's `/v1/generate-video` and
  `/v1/video-upscale`) stays within the limits.
  The video a Video Remake run delivers is watermarked like any other free
  tier result. The pictures and clips the run makes for itself along the
  way are never results and carry no watermark; a tool you run yourself is
  watermarked as usual.

A run outside these limits is refused before anything is charged, with a
message naming the limit (HTTP 402, error code `free_video_limit`). A real
payment lifts them for good, on every surface: any credit pack, or any paid
subscription invoice — also after the subscription ends. A card on file or a
trial is not a payment.
The default Generate Video settings (Seedance 2 Fast, 4 seconds) run as they
are.

An app can lock these options before a run instead of meeting the refusal. The
rule the server refuses with is published in the SDK's companion package,
`@nodaro/shared/free-video-limits`, and the server states the limits it
applies: `GET /v1/user/credits` carries `freeVideoLimits` (`{ enabled,
maxSeconds }`) only while they apply to the signed-in account, and the free
plan of `GET /v1/billing/plans` carries them for a page shown before sign-in.
See [SDK reference § Locking video options on free credits](../sdk-reference.md#locking-video-options-on-free-credits).
