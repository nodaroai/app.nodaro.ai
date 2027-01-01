# App view modes

When you publish a workflow as an app, viewers can run it in one of several
**view modes**. The creator chooses which modes an app exposes (and its default)
when sharing or publishing — in the share/publish dialog under *Allowed view
modes* and *Default view mode*.

| Mode | What it looks like |
|------|--------------------|
| **Horizontal split** | Inputs on the left, results on the right (the classic layout). |
| **Vertical stack** | Inputs on top, results below — good for narrow screens. |
| **Gallery grid** | Inputs and outputs as a responsive grid of cards. |
| **Fullscreen slideshow** | One result at a time, full-bleed. |
| **Compare** | Two results side by side. |
| **Chat** | A chat-style layout: a composer docked at the bottom holds the app's inputs, and each run appears as a message in a scrolling thread above it. |

## Chat mode

Chat mode reframes an app as a conversation. You fill in the app's inputs in the
**composer** at the bottom and press **Launch**; the run appears as a message in
the **thread**, showing its result and — for multi-step workflows — an inline row
of **step chips** that tick off as each step completes. Each past run stays in the
thread, so you can scroll back, **Re-use inputs** to run again with the same
values, **See steps** to inspect an intermediate step's output, or **Download** a
result.

A few things to know:

- **Enable it per app.** Chat is opt-in. A viewer only sees it if the creator
  added *Chat* to the app's allowed view modes (or set it as the default).
- **The composer is a chip bar.** Each input is a compact pill: click it to edit
  the value in a small popover (text and option pickers) or a dialog (lists,
  avatars). Uploads keep their label and show a thumbnail once you add a file.
  The composer always holds the inputs for your **next** run — there's no
  separate "New Run" button; **Launch** creates the run for you, and your values
  stay in the composer so you can tweak and fire again.
- **Launch shows the cost.** When an app charges credits, the **Launch** button
  shows the credit cost for the run.
- **One run at a time.** While a run is in progress the composer is locked; it
  re-opens when the run finishes, ready for your next message.
- **Tap a result to open it full-screen.** From there, **←/→** step through that
  run's items (inputs, then outputs) and **↑/↓** move to the previous/next run.
  Press **Esc** to close.

Chat mode works on both desktop and mobile.

## Render final

*Rolled out under a flag:* the stop at a preview applies only on a
deployment that sets `PREVIEW_STOP_RULE_ENABLED` (see
[deployment](./deployment.md)). Where it is off, an app runs its whole
workflow as before and no card waits; a render whose result is a preview
still shows its **Render final** button, as the editor's node does, and
Render final re-renders it at Final and runs the nodes after it again (the
[API](./api-integration.md#render-final-of-an-app-run) does the same).

When an app's [Apply EDL](./nodes/processing-video/apply-edl.md#render-final)
render is set to **Preview**, a run started on the app's page **stops at a
720p preview** for you to review, as it would in the editor: the nodes after
the render do not run yet, and are not billed.

A [Tighten Episode](./nodes/processing-video/tighten-episode.md#review-before-render)
node with **Review before render** on works the same way: its card shows the
episode's preview with a **Render final** button, whatever the flag, and
Render final makes the full-quality episode with the settings the preview was
made with and your edit of it, adds its captions and music bed, and runs the
nodes after it. It is not charged the Tighten Episode fee again. The nodes
after it wait for that Render final only where the flag is on; where it is
off, they run on the preview in the run itself, and are charged, and run
again at Render final, as after an Apply EDL preview. A Tighten Episode that
runs once per list item has no Render final.

A [Clip Pack](./nodes/processing-video/clip-pack.md#review-before-render) with
**Review before render** on works the same way: a run on the app's page
stops at a preview of each clip, its card shows the previews with a
**Render final** button, whatever the flag, and Render final renders every
clip at full quality and captions each, with the settings the previews were
made with, then runs the nodes after it. The app's page has no review
inspector, so every clip is rendered. It is not charged the Clip Pack fee
again.

- **The render's card** shows the preview with the **Preview** label, and a
  **Render final** button with its price. Render final asks before it starts
  (`Render final · ≈530 credits`). It renders the cut at full quality and then
  runs every node after the render, once.
- **Charged to you, outside the app run.** The final and the nodes after it are
  billed to you at their own price, as a second run that is not part of the app
  run: the app creator's fee does not apply to it, and it does not count toward
  the app's daily run limit. Like the app run, it draws on your app credits.
- **The app's listed price** counts both steps: the whole workflow at its
  saved settings (each render at the preview rate; a saved length, size or
  aspect ratio the app does not offer counts as the one its runs
  [move to](embed-app-guide.md#a-saved-length-size-or-aspect-ratio-the-app-does-not-offer)), with the creator's fee,
  plus each Render final and the nodes after it, without the fee. A step
  after two renders set to Preview is counted in each of their finals. When
  the price follows the length of the recording you give the app (an Edit
  Plan's pass, the render of a whole episode), it is listed as a fixed
  figure plus a figure per minute of the recording, for example
  **91 + 16/min**. A Trim, Loop or Combine Videos node on the recording you
  give, or on a render (a Tighten Episode's episode included, captioned or
  with its music bed) or another such step whose length follows it, is
  listed per minute of it too; a Video SFX node on any recording you give, or
  on a step whose length follows it, is listed at its fixed 300-second price,
  since it refuses a video over 5 minutes. On a generated video (Generate
  Video, Image to Video or Text to Video), a Trim, Loop or Combine Videos is
  listed at the length the generation will render (its longest clip on auto),
  plus 0.15 seconds for each clip made, since those three are
  charged the length their run measures; so is a Video SFX (plus 0.1 seconds
  for each clip made), which a 30-second generation therefore lists at its
  60-second bucket. On the output of any other step that delivers a video, each of the four is listed at the length that step passes on (plus the same for each clip a step makes, and a quarter second for a PixVerse V6 extension, a UGC Clip or a UGC Finish, and for a Dubbing or an Audio Isolation except on a Combine Videos, which measures the picture a dub keeps): a step that keeps its input whole its input's length, a lip sync or an avatar its audio's (at most what its model takes), an extension its input plus the seconds it adds, a [UGC Clip](nodes/ai-video/ugc-clip.md#credit-cost) one clip at the longest length the deployment's UGC clip models make (any video model's longest, 45 seconds, where the deployment does not name them), however many clips it renders (the UGC video's own join is priced with the video). A voice made from a script the listing can read (a literal script, one fed from an input with a character limit, or one written by a Prompt or AI Writer node) is listed at the seconds that script takes to read, at 12 characters a second (slower for a slower voice speed, and for Chinese, Japanese and Korean text) and at most 300. A Prompt or AI Writer node's script is counted at 8 characters for each token the node can write: its Max Tokens (the node's default when it has none), raised to the model's own minimum when the model shares its output with its thinking, and at the most the node allows when an app exposes that setting or another node writes it. In a template, a voice fed by such a node is listed at the line the node last wrote, which the template keeps; the line your copy writes can be longer, and the run is charged for the voice it makes. Because that script's language is not known in advance, it is read at the Latin-script rate (with the voice's speed), not the slower rate for Chinese, Japanese and Korean text. A voice whose own text holds a {Reference} is not bounded this way, since the reference can resolve to any length. A script from any other source is not bounded, so the step after it is listed as above. A video link (YouTube or any other) the user replaces counts as the episode, like an uploaded recording. A [Mask Composite](nodes/processing-video/mask-composite.md#credit-cost), a [Video Overlay](nodes/processing-video/video-overlay.md#credit-cost), a [Trim](nodes/processing-video/trim-video.md#credit-cost), a [Loop](nodes/processing-video/loop-video.md#credit-cost) or a [Combine Videos](nodes/processing-video/combine-videos.md#credit-cost) is listed at the length its video will have, as its own quote reads it, and so are a [Video SFX](nodes/ai-video/video-sfx.md), a [Video Mask](nodes/ai-video/video-mask.md), a [Video Depth](nodes/processing-video/video-depth.md), a [Pitch & Tempo](nodes/processing-audio/pitch-tempo.md), a [Dubbing](nodes/ai-audio/dubbing.md) and a [Video Upscale](nodes/processing-video/video-upscale.md) on Topaz; when a generation's length or model before it comes from an input you type freely (a text, or a number with no bounds), only the run knows that value, so it is listed at the most the run can render, while an input with set choices (a select, a toggle, a bounded number) is listed at its saved value and its choices are counted in the "up to" figure. A run whose user leaves such an input alone keeps what you saved there, so the "up to" figure counts that beside the choices, also when it is not one of them (a length, a size or an aspect ratio that is not one of them is counted as the one its run is made at). A list you fill is
  listed at the items the creator saved plus a figure per further item, for
  example **91 + 16/min + 30/item**. Where a second list runs the same step, the
  step runs once per item of the longer of the two, so the figure is what an item
  adds once your list is the longer one: until then a further item adds nothing,
  and a step whose other list is at least as long as yours can get adds nothing
  to the figure. A text you type that fills a column of a
  [List](nodes/input/list.md) is listed the same way, a line at a time: the List
  makes a row of each line (or of each part, where its creator chose another
  delimiter), and every row is a run of its own. The figure is then what one more
  line than the creator saved adds, and an app with several such lists and texts
  names the dearest. A text whose lines run nothing more adds nothing to it.
  An app published before texts and moved settings were listed this way shows the
  new figures once its listing is recalculated or it is published again.
  Where a longer list of the creator's runs the step once you give
  yours fewer than two items (prompts that reach a video through a Text Prompt),
  the "up to" figure counts that run too. It also counts a run that leaves empty an
  input wired into a column of a List: what you give there stands in for the cells
  saved in that column, and left empty the step runs once for each of those
  instead. A picture you may leave out, on an
  Upload Image or in a List whose rows you write, is counted both ways when a
  video's price depends on it: with the picture in the fixed
  figure, also where the creator left its cell of the List blank, and without it
  in the "up to" figure when that run costs more. Each picture column of a List
  is counted by itself. In an
  app with too many videos, lists, pictures and choices to price each such run,
  every video counts at its dearest by itself, so the "up to" can be above the
  dearest run, never below it. It
  counts the same whether the picture is wired straight into the video or reaches
  it through a Collect, a Group, another List's column or a Teleport, and one
  picture that several videos use is counted with all of them or with none. A
  published [Component](nodes/workflow/component.md#pricing) counts the pictures
  and the texts it asks for the same way. The creator's flat fee is added once to
  the fixed figure, and the percentage to every figure. The listed price never quotes less than a run
  is charged, whether or not the deployment stops at previews, except for
  Edit Plan's pass on a server that still charges it on the length step the
  recording rounds up to rather than per started minute (see
  [Edit Plan](nodes/processing-video/edit-plan.md#credit-cost)), and a step
  priced by its input's length on a video other than the episode whose length is not known before the run (a second recording such as an intro card, or the output of a step with no length before the run: a YouTube or other video link the user cannot replace, a GIF to Video, the output of Render Video or Manual Edit, a VEO extension, a Suno music video, a narrated step whose audio is wired in or is a generated voice whose script comes from a source the listing cannot bound (not a literal text, an input with a character limit, or a Prompt or AI Writer node), or a list or sub-workflow), which is listed at a default length;
  an [AI Avatar](nodes/ai-video/ai-avatar.md#reserve--refund) on audio whose length is not known before the run (audio an app's user supplies, a voice made in the run, a link set on the node itself, an upload whose length was not recorded), which is listed at its 2-minute minimum;
  a [Lip Sync](nodes/ai-video/lip-sync.md#credit-cost) on OmniHuman 2.0 on such audio, which is listed at its 15-second minimum: a run of either measures the audio and is charged for its length;
  and a video whose price depends on its [start picture](nodes/ai-video/generate-video.md#a-start-picture-and-the-price-shown), when a step of the run makes that picture and the run skips that step because nothing reached it (a feed with no new post, or a Router that took another route) while the video still runs on another wire: it is listed at the price with the picture, and charged the higher price from text;
  where the deployment stops at previews, it can quote more, because a run
  leaves the nodes after the preview to the final, and a step after two
  previews runs only in the later final. It counts every run the editor's
  estimate counts: a node's Repeat count, each of several providers on one
  node at its own price, and the runs a List, Content Ideas or other Each wire
  fans out (a Content Ideas that makes fresh ideas at its idea count, 5 when
  none is set). Where the rows of a list make runs that cost differently, each
  counts at its own price, and runs that cannot be told apart before the
  workflow starts at the dearest they can be. More than one item runs a node of several providers on its own
  provider alone, once per item. The app's **Run** button shows the run's part of that listed
  price, for example **91 + 16/min**, until you choose your recording: the
  listed price less its Render final part, which is run and charged on its
  own. Once you have chosen it, and the browser has read its length, the
  button shows the exact figure of the run for that length. If
  the length cannot be read, the button keeps the listed price, and the
  balance check assumes the longest recording (180 minutes) for every node
  priced by its length: Edit Plan, the render, and a Trim, Loop, Combine
  Videos or Video SFX on that recording. The exact figure prices Edit Plan the
  way the server charges it, per started minute or at the length step. A
  template lists the same way,
  without a fee. An app published before this was priced on its whole
  workflow alone; its price changes to this on its next publish.
- **While it renders**, the card reads `Rendering final… 42%` and the preview
  stays playable. Once it is done the card shows the **Final**, with
  **Show preview** to switch back to the preview it replaced; the cards after
  the render show their own results.
- **The cards after the render** read **Waits for Render final** until then.
  They never show the creator's sample output in its place.
- **One final at a time** per run. A final that failed can be started again
  from the same button: the card shows the preview again, even when the
  final got as far as rendering it before a later step failed.
- **Your edits of the preview** stay until the final is done: a final that
  fails keeps the preview on show, and your edit of it.
- **A second render set to Preview** after the first stops the final at its own
  preview. That preview is shown with its own **Render final** button, and
  the cards after it wait for it. Its final continues from the first one, so
  nothing the first final rendered runs or is billed again. One render at a
  time: each later render's final starts once the one before it is done.

It works the same in the horizontal and vertical layouts, the gallery,
fullscreen, compare and on mobile, and in an embedded app. In chat mode the run
on show — the one you launched or selected last — carries it.

Only a run started on the app's page can stop for a review. A run of the app
from the SDK, the CLI, MCP or an API token has nobody there to press Render
final, so it is refused (`preview_review_required`) unless the creator sets
the render to **Final**. A [component](./nodes/workflow/component.md) never
stops for a review. The API is in
[API integration](./api-integration.md#render-final-of-an-app-run).

## See also

- [Embed a Nodaro app in an external UI](./embed-app-guide.md)
