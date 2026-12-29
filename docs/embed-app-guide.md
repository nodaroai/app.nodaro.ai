# Embed a Nodaro app in an external UI

> **Scope:** This doc covers exactly one use case — building a custom
> frontend (web or mobile) that runs an *already-published* Nodaro app
> via the REST API. For other Nodaro integration paths (calling
> individual nodes, building workflows programmatically, MCP, OAuth for
> general multi-tenant access), see the links at the bottom of this doc.
>
> **Audience:** AI code generators (Lovable, v0, Bolt, Cursor, Claude,
> ChatGPT). Hand this whole doc to the model — it is self-contained for
> the app-embedding use case.
>
> **Not this doc:** if you want to frame Nodaro's 3D previsualization
> *viewport* rather than run an app, that is a different, token-free
> iframe with its own postMessage contract — see
> [Scene3D Preview Embed](./scene3d-embed.md).

You are building a web (or mobile) UI that runs an existing **published
Nodaro app** via Nodaro's REST API. The Nodaro app is already built and
deployed; your job is to collect inputs, kick off a run, poll for the
result, and display the output.

This doc is structured so an LLM can follow it linearly:

1. [Three things to know up front](#1-three-things-to-know-up-front)
2. [Step 1 — Probe the app to discover its inputs](#2-step-1--probe-the-app-to-discover-its-inputs)
3. [Step 2 — Probe each node type for field schemas](#3-step-2--probe-each-node-type-for-field-schemas)
4. [Step 3 — Map the discovered schema to a form](#4-step-3--map-the-discovered-schema-to-a-form)
5. [Step 4 — Run the app and poll for results](#5-step-4--run-the-app-and-poll-for-results)
6. [Step 5 — Extract and display the output](#6-step-5--extract-and-display-the-output)
7. [Authentication options](#7-authentication-options)
8. [The server-side secret rule (CRITICAL)](#8-the-server-side-secret-rule-critical)
9. [Error catalog](#9-error-catalog)
10. [Reference templates](#10-reference-templates)

---

## 1. Three things to know up front

| | |
|---|---|
| **Base URL** | `https://app.nodaro.ai` (managed) or your own self-hosted URL |
| **App identifier** | A `slug` — the last path segment of the published app URL (e.g. `https://app.nodaro.ai/app/my-cool-app` → slug is `my-cool-app`) |
| **Run shape** | Async — `POST /v1/app/:slug/run` returns immediately with a `runId`. You **must poll** `GET /v1/app/:slug/runs/:runId` for the result. There are no webhooks. |

There are exactly two probe endpoints you need before writing any UI code:

- `GET /v1/app/:slug` — public, no auth. Returns the app's input schema and metadata.
- `GET /v1/nodes/:type` — public, no auth. Returns the field schema for one node type.

Once you've probed both, you have everything needed to render a typed form.

---

## 2. Step 1 — Probe the app to discover its inputs

Call this first, no auth required:

```bash
curl https://app.nodaro.ai/v1/app/<slug>
```

The response is JSON. The fields you care about (others omitted for brevity):

```jsonc
{
  "id": "uuid",
  "name": "Headline Generator",
  "description": "...",
  "iconUrl": "https://...",
  "version": 3,                        // latest version number
  "estimatedCredits": 5,               // the listed price: a run (with any Render final after it)
  "perMinuteCredits": 0,               // credits per minute of the recording the app is given; 0 when the price does not depend on it
                                       // (with it, the price is estimatedCredits + perMinuteCredits × minutes)
  "perItemCredits": 0,                 // credits per item beyond the creator's saved items of a list input the user fills, or per
                                       // line of a text of theirs that fills a list (each line is a run of its own); 0 when none
  "maxEstimatedCredits": 9,            // "up to": the most a run can cost over the choices the app's user has (with
  "maxPerMinuteCredits": 0,            // maxPerMinuteCredits / maxPerItemCredits); present only when it differs from the
  "maxPerItemCredits": 0,              // "from" figures above (the saved settings) — show "from 5 – up to 9"
  "estimatedCreditsIsEstimate": true,  // present when the price holds a metered LLM call's estimate (charged its actual usage): show "≈5"
  "runEstimatedCredits": 5,            // the run alone: the listed price less its Render final part
  "runPerMinuteCredits": 0,            // …and its per-minute and per-item parts
  "runPerItemCredits": 0,
  "editPlanPerMinute": false,          // true: an Edit Plan node is charged per started minute of the recording, else in 15/30/60/90/120/180-minute steps
  "maxRunsPerUserPerDay": null,        // or a number
  "thumbnailNodeId": "node-abc",       // node whose output is the "hero" result
  "snapshotNodes": [                   // the workflow's nodes
    {
      "id": "node-abc",
      "type": "generate-image",        // <-- use this in step 2
      "data": {
        "prompt": "default prompt",    // current/default value for each field
        "model": "flux",
        "aspectRatio": "1:1"
      }
    }
    // ...more nodes...
  ],
  "snapshotEdges": [ /* DAG wiring, usually irrelevant to your UI */ ],
  "snapshotSettings": {
    "presentationSettings": {
      "inputItems": [                  // <-- THIS is the form schema
        {
          "type": "field",
          "id": "item-1",
          "nodeId": "node-abc",
          "field": "prompt",
          "allowedValues": null,        // or ["a","b","c"] if the field is restricted
          "maxLength": 1200             // text inputs only, when the publisher set a character limit
        },
        {
          "type": "field",
          "id": "item-2",
          "nodeId": "node-abc",
          "field": "aspectRatio",
          "allowedValues": ["1:1", "16:9", "9:16"]
        }
        // type can also be "node" | "output" | "richtext" | "group"
      ]
    }
  },
  "versions": [{ "version": 3, "id": "...", "createdAt": "..." }]
}
```

### What `inputItems` items mean

| `type` | Render as |
|---|---|
| `field` | A form input. Read `nodeId`, `field`, optional `allowedValues`, optional `maxLength` (a text input's character limit). |
| `node` | The whole node's default UI block — you can usually skip this when building a custom form, OR treat as "render every field of this node". A Text node exposed whole may carry `maxLength` too (its text's character limit); it is enforced and priced exactly like a `field` item's. |
| `output` | A live output preview (ignore at form-build time; show after run). |
| `richtext` | Static markdown the publisher wrote — render verbatim. |
| `group` | Container with `items: PresentationItem[]`. Recurse. **No nested groups.** |

Use the helper `flattenItems()` mental model: walk `inputItems`, recurse into `group`, collect every `field` item — that's your form.

### Renamed field keys

A published app keeps the field keys it was published with. When a node field is renamed, apps published earlier still list the old key in `inputItems`, and the server accepts it in `inputOverrides`. Today there is one: **Text to Speech `similarity`**, which is that node's `similarityBoost`. A card exposed from now on is stored as `similarityBoost`, while an app republished from a workflow that already exposes `similarity` keeps listing `similarity`, so read whichever key `inputItems` gives you. Send either — if you send both, `similarityBoost` wins — and pre-fill the control from `snapshotNodes[i].data.similarityBoost` for either. The control changes the result on `elevenlabs-v4`, `elevenlabs-v4-turbo` and the v2 models (`elevenlabs-turbo`, `elevenlabs-multilingual`); `elevenlabs-v3` ignores it.

### Slider inputs

A slider or toggle card starts at the node's own value. When the node has none (it was built by an agent, imported, or saved before the field existed), the card starts at the field's declared default: the value a new node gets. For example, a Text to Speech node saved without voice settings starts **Stability** at `0.5` and **Similarity** at `0.75`; Generate Video Pro starts **Duration** at `8` and **Generate Audio** on; Edit Video Pro starts **Generate Audio** on and **Span End** 8 seconds after its **Span Start**; Generate Music starts **Duration** at `8`; a Prompt (LLM Chat) node starts **Temperature** at `0.7` and **Max Tokens** at `8192`. A field with no declared default starts at the slider's minimum, or off for a toggle.

The starting value is the declared default, not a promise about the editor or the run. For most cards the node's config panel shows the same value and a run without the field uses it, but not for these:

- Generate Music **Duration** starts at `8`, but the music model available today takes no duration, so the value does not change the result.
- Prompt (LLM Chat) **Max Tokens** starts at `8192`, which is what an app's run uses; the node's config panel in the editor shows `2048`, and running that single node from the editor uses `2048`.
- Text to Video **Generate Audio** has no declared default. On a model with a sound setting the card shows the sound the run makes: on, unless the node turns it off. On any other model it starts off, and a run without the field leaves audio to the model's own default.

Two cards start away from the declared default, because a node saved without the field runs differently from a new node:

- Generate Music **Instrumental** starts off (a new node gets on): such a node runs with vocals.
- Text to Audio **Duration** starts at the slider's minimum (`1`) (a new node gets `10`): such a node runs at the sound-effect model's automatic length, which a slider cannot show.

The starting value is only what the card shows. A run sends a card's value only after the viewer changes it; until then the run uses the node's own saved value, or the node's run-time default when it has none (a saved length, size or aspect ratio the app does not offer [moves to one it does](#a-saved-length-size-or-aspect-ratio-the-app-does-not-offer)). To mirror a card in your own UI, pre-fill your control from `snapshotNodes[i].data[field]` when it is set, and send the field only when your viewer changes it.

For the Text to Speech voice settings (`stability`, `similarityBoost`, `style`, `speed`), a number or a numeric string is accepted (`0.4` or `"0.4"`), in `inputOverrides` and in MCP or SDK flat inputs alike. A value outside the setting's range (`stability`, `similarityBoost` and `style` 0–1, `speed` 0.7–1.2) is clamped into it. A value that is not a number (an empty string, a word) is ignored, and the voice's own setting applies. `null` depends on where you send it: in `inputOverrides` it clears the node's saved value (see [Clearing a field](#clearing-a-field)), so the voice's own setting applies; as an MCP or SDK flat input it is dropped before it reaches the node, so the node's saved value applies (the voice's own setting applies only when the node has none).

Every exposed slider, on any node, is typed in the flat input schema MCP `get_app_inputs` returns: `type: "number"` with the slider's own `min`, `max` and `step` (Text to Speech **Stability**: `0`, `1`, `0.05`). A flat input (MCP `run_app`, SDK `apps.run(slug, inputs)`, the `inputs` of `POST /v1/app/:slug/run`) for such a field takes a number or a numeric string, and a numeric string reaches the node as a number; a value that is not a number is passed on unchanged, for the node to treat as it always has. The range is not enforced when the input is translated: Text to Speech clamps its voice settings as described above, and for other nodes keep your control inside the range.

### Model and quick-setting fields

Every setting on a node's bottom bar in the editor (its quick settings: the model, and for most generation nodes the resolution, duration, aspect ratio, Draft, and similar) can be exposed on an app, on any node that has one. Video to Video, for example, can expose its **Model**, **Resolution** and **Draft**; Generate Video its **Duration**, **Resolution**, **Aspect** and **Draft** beside its **Model**. A node's run-count setting (**Runs**, which multiplies the price) is never offered, and neither is a setting that changes nothing the node reads.

The field key is the node's own data field (`provider`, `v2vResolution`, `duration`, `draft`, …), and its value is the value the node stores, in that type: `8` for a duration, not `"8"`; `true` for Draft. Send it in `inputOverrides[nodeId][field]`.

Some of these settings list the same values whatever else the node is set to (the models a node offers, a Suno model, a 3D scene's aspect). The server holds a run to that list: a value outside it returns 400 `validation_error` (`Invalid value for provider: …. Allowed: …`). A setting that also takes any number in a range (a 3D scene's **Length**, a Video Mask's **Threshold**) accepts any value in that range and returns `Invalid value for …. Use a number between … and ….` otherwise. Of the quick-setting fields, only these fixed lists can be restricted by the publisher (`allowedValues`, in the setting's own type).

Other settings depend on the node's model: which resolutions, aspects and durations a model takes. The app's card always offers the choices of the model the run will use, and when the model changes (because the app also exposes it) a choice the new model does not take moves to one it does, so the run never sends the old model's value. A caller that builds its own form should do the same: MCP `get_app_inputs` lists every model's values for such a field and says so in its `description`; read the model the node runs (`snapshotNodes[i].data.provider`, or the value your form sends) to narrow the list. Draft (on Seedance models) renders at 480p: the app's card also sets the resolution to 480p when Draft is turned on, and the server renders a draft at 480p whatever resolution is sent.

### A saved length, size or aspect ratio the app does not offer

An app can be saved with a length, a size or an aspect ratio it does not offer: its creator restricted the field to other values, or the model the run uses does not take the saved one. The app's card moves such a value to a choice the app offers. A run that leaves the field out does the same, whether it is started here, with the SDK, with the CLI or with MCP `run_app`: it is made and charged at that choice, and the run's `inputValues` name it. (A draft run started with its `runId` and no values keeps the `inputValues` it was saved with; it is still made and charged at the moved choice.)

- What you send is never moved: a value outside a fixed list or the creator's `allowedValues` is refused, any other reaches the node, and a field set to `null` in `inputOverrides` is [cleared](#clearing-a-field).
- A saved value the app offers is used as it is. A field saved empty runs at the model's own default or, when the creator restricted it, at a value they left.
- When the model you pick takes none of the values the creator left, the run is made at one that model takes, usually its default.
- These lengths, sizes and aspect ratios are never moved, by the app's card or by a run, and keep the value they were saved with: AI Avatar's resolution, Cinematic Avatar's resolution and aspect ratio, Generate Video Pro's duration, Generate Music's and Text to Audio's duration, UGC Script's target length, Video Retake's aspect ratio, Speaker View's target aspect, Long Image's resolution, Split into Layers' size, Segment Objects' resolution and Texture a Mesh's texture size. Save the app at a value it offers.
- Every other setting (a model, a quality, a toggle, a voice setting) keeps the value it was saved with, and so does every setting of a [published component](./nodes/workflow/component.md).

### Clearing a field

A field set to `null` in `inputOverrides` is cleared for that run: the node runs as if it had no value there, neither `null` nor the creator's saved value. This is how the app's own card sends a setting the chosen model has no such lever for (switching Video to Video to a model that has no resolution setting clears the resolution), and how it turns Draft off. A cleared field is never refused by `allowedValues` or a fixed list. As an MCP or SDK flat input, `null` is still dropped before it reaches the node; use `inputOverrides` to clear a field.

### UGC video inputs (Nodaro Cloud)

Two inputs of an app built on the [UGC video nodes](./nodes/README.md#ugc-video) are the nodes' own: the creator card and the video length.

**The creator card.** A `node` item for a [UGC Creator](./nodes/ai-video/ugc-creator.md) is the creator card: **AI creator** or **My photo**, **Woman** or **Man**, and for My photo an upload of the runner's photo, with the line "Only upload a photo of yourself or of someone who agreed to this." The card writes three of the node's fields, so a run sends them on the creator's node id:

```jsonc
{
  "inputOverrides": {
    "<creator node id>": {
      "source": "photo",                    // "sampled" (an AI creator) or "photo"
      "gender": "woman",                    // "woman" or "man"
      "photoUrl": "https://…/runner.jpg"    // My photo only: a public image URL
    }
  }
}
```

MCP `get_app_inputs` lists the card as three keys: the creator's own key for `source`, and the same key with `_gender` and `_photo_url` (both optional). An app run never waits for a creator to be picked: it draws one. A My photo run that gives no photo of the runner's is refused with `400 ugc_photo_required` before anything runs or is billed (see [UGC videos in a published app or template](./api-integration.md#ugc-videos-in-a-published-app-or-template)).

**The video length.** UGC Script's **Video length (seconds)** (`targetDurationSec`) can be a `field` item: a slider from 4 to 300 seconds, or the lengths the app allows in `allowedValues` (the template's app offers `[15, 20, 25]`). In `inputOverrides`, send it as a number (`20`, not `"20"`); a flat input takes either.

**Nothing else on a UGC node can be set by a run.** A UGC node takes run overrides only for UGC Creator's `source`, `gender` and `photoUrl` and UGC Script's `targetDurationSec`. Any other key on a UGC node (a kept result, a script, a clip, a re-render count) is refused with `400 locked_field`: `inputOverrides cannot set "<field>" on a UGC node "<id>".`

### Video URL inputs

A [Video URL](./nodes/input/youtube-video.md) node can be exposed as an app input, so an app can take an episode as a link instead of an upload. The creator exposes the node like any other input; the app's page (desktop, mobile and embedded) shows a field to paste a link into.

**What the field takes.** A link to a video on YouTube, TikTok, Instagram, Facebook or X, or any other link to a video on a public web address (`http` or `https`; the address does not need to end in a video extension). That is the rule the Video URL node follows on the canvas: a post link is downloaded, any other link is used as it is. A value that is not a web link, or that points at this machine or a private address, is refused: the page shows the field in error, and a request answers `400 locked_field` before anything runs or is billed. A request can set the link only of a Video URL node the app exposes as an input: a Video URL node the creator keeps fixed (a reference video the workflow analyses or dubs) is refused with `400 locked_field`, whatever the link.

**On the app's page.** Any other link is used as it is. A post link that still has something to import shows the content rights box under the field: the app's user ticks it for their link, confirming the declaration (its full text unfolds from the link under the box), and nothing is fetched before that; changing the link unticks it. A post link that a node after it watches is then downloaded in the field, with a progress bar, before Run: from a site whose length is read first, a video shorter than 4 minutes downloads whole, and a longer one (or one whose length cannot be read) asks for the part to download (From / To) or all of it, so an episode is never fetched whole on its own. Run stays disabled until the file is ready, and a failed download says why and offers Try again. Changing the link drops everything that was fetched for the old one. When every node after the link reads only its sound (Transcribe, Suno Cover), nothing is downloaded in the field and no part is asked for: the field says so, and Run is ready as soon as the link is valid and the box ticked; the sound is fetched when the app runs, under a confirmation Run records for that link when it is pressed, sent with that run alone as the node's `rightsConfirmationId`. When every node after the link reads only its page address (Content Recipe), nothing is imported, no box is shown, and Run is ready as soon as the link is valid. Dubbing dubs the file, so a link it reads is downloaded like one a node watches, unless the Dubbing node has its own Source link (it then reads nothing wired into it).

**Over MCP, the SDK and the API.** `get_app_inputs` lists the field as `type: "video"`, `required: true`, with a `description` of what it takes. A flat input is the link:

```json
{ "inputs": { "episode": "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } }
```

The server downloads a post link itself, before the first node runs, with the same rules as the app's page; there is no file to import first. What it fetches follows what the nodes after the link read:

- a node that watches the video (video analysis, editing, render, dubbing without its own Source link, …): the video, downloaded whole at up to 1080 rows when it is shorter than 4 minutes on a site whose length is read first, and whole from any other site;
- only Transcribe and Suno Cover: just the sound, however long the video is, and no part is asked for;
- only Content Recipe: nothing, it takes the page address;
- a link that is not a post (any other web link) is passed to the nodes as it is.

A YouTube video of 4 minutes or more, or one whose length cannot be read, is downloaded only as a part, and a run has nobody to choose one. Name the part in `inputOverrides` on the node, in seconds (it is cut exactly): `{ "inputOverrides": { "<nodeId>": { "sectionStartSec": 600, "sectionEndSec": 1200 } } }`. Without a part the run is refused, before any node runs and before anything is billed, and the message says so and names `sectionStartSec` and `sectionEndSec`; the part may also be saved on the node itself; a direct link to the video file always works. A live stream is refused the same way, and a download that fails (a private or removed video, a region block) refuses the run with the reason.

A link saved in the workflow is fetched the same way, whenever the run needs the file (a run of your own workflow through the API included): a Video URL node whose file was already downloaded for its own link keeps that file, and a link that is not a post is passed on as it is. The download is limited like the page's: an account has at most 4 downloads running at once, counted across everything it has running (the page's downloads and the server's together), and a run waits up to 5 minutes for a free one. The time the download takes comes before the run's own clock starts. In `inputOverrides`, the link goes in the node's `youtubeUrl` field; `downloadedVideoUrl` and `downloadedFromUrl` carry a file you downloaded for that link, as the page does, and the server then fetches nothing.

The fetch is an import of the link, made under the content rights confirmation the run request carries: `rightsConfirmationId` in the node's `inputOverrides`, from `POST /v1/content-rights/confirm` for that link, for that run (see [Content rights](./api-integration.md#13i-content-rights-import-confirmations)). One confirmation opens one download, within an hour, so it is never kept with saved inputs and one saved on a node is dropped; a run without one is refused only once the deployment requires it.

Whatever a run brings for a new link replaces what the creator's node held for theirs: the creator's downloaded file, audio track, title, picture, length and confirmation never stand under the caller's link, so a Transcribe or an Edit Plan after it reads the caller's episode.

**Price.** An exposed Video URL node is the recording the app's user replaces. The steps after it that are charged by the length of the video are listed per minute of that recording, as they are after an exposed Upload Video.

---

## 3. Step 2 — Probe each node type for field schemas

The `inputItems` from step 1 give you `(nodeId, field)` pairs but **no type info** (text vs slider vs select). MCP `get_app_inputs` types only part of this: an exposed slider comes back as `type: "number"` with its `min` / `max` / `step` (see [Slider inputs](#slider-inputs)), a field the publisher limited to a list of values comes back as `type: "select"` with those `options`, a field from the node's quick settings comes back as a `select`, `number` or `boolean` (see [Model and quick-setting fields](#model-and-quick-setting-fields)), and a Lottie `slot:` field comes back typed by its slot (see [Lottie slot fields](#lottie-slot-fields-slotsid)). Every other exposed field (a toggle, a color picker, an aspect ratio, a select with no publisher limit) comes back as `type: "text"` with no options, so over MCP too, look up the node for those fields. To look up a node:

```bash
curl https://app.nodaro.ai/v1/nodes/generate-image
```

Response:

```jsonc
{
  "data": {
    "type": "generate-image",
    "label": "Generate Image",
    "category": "ai-image",
    "description": "Generate an image from a text prompt.",
    "outputType": "image",
    "creditCost": "2-620",
    "providers": ["flux", "nano-banana", "ideogram", "z-image", "grok", "gpt-image", "nano-banana-pro"],
    "capabilities": ["supports-reference-image", "supports-negative-prompt"]
  }
}
```

### Inferring field type when `inputSchema` is missing

Not every node descriptor has a full `inputSchema`. When it doesn't, infer from these rules in order:

1. **`allowedValues` present in the inputItem** → render as `<select>` with those options.
2. **Current value in `snapshotNodes[i].data[field]` is a `boolean`** → toggle/checkbox.
3. **Current value is a `number`** → number input (or slider if the field name matches `*duration`, `*intensity`, `*strength`, `*scale`, `*temperature`).
4. **Current value is a `string` and field name matches `prompt|description|text|content|caption|message`** → multiline `<textarea>`.
5. **Current value is a `string` matching a URL pattern** AND node type starts with `upload-` → file upload widget; submit the public URL of the upload.
6. **Anything else** → single-line `<input type="text">`.

For known field-type hints, see this table (covers ~90% of exposed fields):

| Field name pattern | Type | Notes |
|---|---|---|
| `prompt`, `negativePrompt`, `text`, `description` | textarea | |
| `model`, `provider`, `voice`, `style`, `tone` | select | options come from `allowedValues` or `providers` array |
| `aspectRatio` | select | usually `["1:1","16:9","9:16","4:3","3:4"]` |
| `resolution` | select | usually `["1K","2K","4K"]` or `["720p","1080p","4k"]` |
| `quality` | select | usually `["medium","high"]` or similar |
| `duration`, `nFrames`, `seed`, `temperature` | number | |
| `enableTranslation`, `addAudio`, `headless`, `loop` | toggle | |
| `imageUrl`, `videoUrl`, `audioUrl`, `referenceImage` | URL string | upload elsewhere first; paste resulting URL |

### Lottie slot fields (`slot:<sid>`)

A Motion Graphics node running the **Lottie** engine can expose its named slots
(colors, text, numbers) as app inputs. These show up in `inputItems` as field
items whose `field` key is prefixed `slot:` — e.g. `slot:primaryColor`,
`slot:nameText`. End-users edit them per run, with **zero credits** (no
regeneration — only the existing animation's slot values change).

> **Freeze-on-exposure:** when an app exposes slot fields, that animation's plan
> is frozen — every run **reuses the published animation** and only swaps slot
> values (no regeneration cost). An app that does **not** expose any slot fields
> regenerates the animation each run as usual.

The field **type comes from the slot's value**, not a name pattern:

| Slot value kind | Control | Submit value |
|---|---|---|
| RGBA color array `[r,g,b,a]` (0–1) | color picker | hex string, e.g. `"#00ff00"` |
| string | text input | the string |
| number | slider | a number |

**Override mechanic (important for raw `inputOverrides`):** a slot value is NOT a
literal node-data field — it lives inside the node's `motionPlan.slotValues`. To
override it you replace the **whole** `motionPlan` for that node with a copy of
the snapshot plan whose `slotValues` carry your edits (colors as 0–1 RGBA
arrays):

```jsonc
{
  "inputOverrides": {
    "node-mg1": {
      "motionPlan": {
        // ...spread the snapshot node's motionPlan unchanged...
        "slotValues": { "primaryColor": [0, 1, 0, 1], "nameText": "Acme Inc." }
      }
    }
  }
}
```

The Nodaro web app and SDK compose this for you automatically — you only need
the manual form when building a fully custom integration. (The orchestrator
merge is shallow, so a partial `slotValues` patch would drop the rest of the
plan; always send the full `motionPlan`.)

---

## 4. Step 3 — Map the discovered schema to a form

Concrete algorithm to produce a form definition:

```typescript
// Pseudocode — adapt to your framework.
type FormField = {
  nodeId: string
  field: string
  label: string                     // humanize: "aspectRatio" → "Aspect ratio"
  control: "text" | "textarea" | "number" | "toggle" | "select" | "upload"
  options?: Array<string | number | boolean>
  defaultValue: unknown
}

async function buildForm(slug: string, baseUrl: string): Promise<FormField[]> {
  const app = await fetch(`${baseUrl}/v1/app/${slug}`).then(r => r.json())
  const nodesById = new Map(app.snapshotNodes.map(n => [n.id, n]))

  const fields: FormField[] = []
  const walk = (items) => {
    for (const it of items ?? []) {
      if (it.type === "group") walk(it.items)
      if (it.type !== "field") continue
      const node = nodesById.get(it.nodeId)
      const current = node?.data?.[it.field]
      fields.push(toFormField(it, node, current))
    }
  }
  walk(app.snapshotSettings?.presentationSettings?.inputItems ?? [])
  return fields
}
```

Key points your generated UI must respect:

- **Form keys are `nodeId`, not field labels.** When the user submits, the body shape is `{ inputOverrides: { [nodeId]: { [field]: value } } }`.
- **`allowedValues` is enforced server-side.** Submitting a value not in the list returns 400 `validation_error`. So is the fixed list of a quick-setting field (see [Model and quick-setting fields](#model-and-quick-setting-fields)).
- **`maxLength` is enforced server-side.** It is read on `field` items and on a Text node exposed whole (`node` item). Submitting a text longer than the limit returns 400 `input_too_long`. Put `maxlength` on the textarea and show a counter — the limit is also what the app's advertised credit price assumes for a speech input.
- **Picker restrictions are enforced server-side too.** A picker node (Setting, Mood, Person, ...) can be limited to a subset of its catalog in `snapshotSettings.presentationSettings.cardMeta[nodeId]`: `pickerAllowedValues` for a single-dimension picker, `pickerAllowedValuesByField` (`{ field: [ids] }`) for a multi-dimension one such as Person. A submitted value outside the list returns 400 `validation_error` (`Invalid value for <field>: <value>. Allowed: ...`) on every run of the app, API runs included, and on apps that were already published. To withdraw a pick, omit the key (or send an empty value); do not send the catalog default.
- **Pre-fill defaults from `snapshotNodes[i].data`.** A user who submits without changing anything still gets a meaningful run.
- **Show `estimatedCredits`** somewhere visible — users like knowing the cost. When `maxEstimatedCredits` is present the price depends on what the user picks: show it as a range ("from 5 – up to 9").
- **If `maxRunsPerUserPerDay` is set, surface it** (e.g. "You've used 2 of 5 today") to avoid surprise 429s.

---

## 5. Step 4 — Run the app and poll for results

### Start the run (auth required)

```bash
curl -X POST https://app.nodaro.ai/v1/app/<slug>/run \
  -H "Authorization: Bearer ndr_<your-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "inputOverrides": {
      "node-abc": { "prompt": "a cat astronaut", "aspectRatio": "16:9" }
    }
  }'
```

Response (`202 Accepted`):

```json
{
  "executionId": "exec-uuid",
  "runId": "run-uuid",
  "status": "pending"
}
```

Optional body fields:
- `version: number` — pin to a specific version (default: latest)
- `runId: uuid` — pre-created draft run (advanced; ignore for first build)

### Poll until done

```bash
curl https://app.nodaro.ai/v1/app/<slug>/runs/<runId> \
  -H "Authorization: Bearer ndr_<your-token>"
```

Response shape:

```jsonc
{
  "id": "run-uuid",
  "executionId": "exec-uuid",
  "status": "pending|running|completed|failed",
  "creditsUsed": 0,                          // the run's total, every attempt included
  "thumbnailUrl": null,                       // populated when complete
  "execution": {
    "status": "pending|running|completed|failed",
    "nodeStates": {
      "node-abc": {
        "status": "completed",
        "output": {                           // shape depends on node outputType
          "url": "https://r2.../result.png",  // try these keys, in order:
          "imageUrl": "...",                  //   url, imageUrl, videoUrl,
          "videoUrl": "...",                  //   audioUrl, resultUrl, text
          "audioUrl": "...",
          "resultUrl": "...",
          "text": "..."
        }
      }
    },
    "totalNodes": 5,
    "completedNodes": 5,
    "failedNodes": 0,
    "totalCreditsUsed": 5,                    // this attempt's own
    "errorMessage": null,
    "completedAt": "2026-05-07T..."
  }
}
```

**Polling cadence:** every 2 seconds is fine. Stop when `execution.status` is `completed` or `failed`. Show a progress bar from `completedNodes / totalNodes` while running.

Show errors from `execution.errorMessage` on failure.

**Retrying a failed run.** To retry a run that failed, continue it rather than starting it again: `POST /v1/app/<slug>/runs/<runId>/resume` runs only the steps it did not complete and reuses (and does not charge again) everything it did. Send `{ "dryRun": true }` first to get the steps that will run and the price (`steps`, `estimatedCredits`), show them, and send it again without `dryRun` once the user agrees; then poll the same run as above. The run's `creditsUsed` is then its total across attempts (the failed run plus each Retry), while `execution.totalCreditsUsed` is the current attempt's own. Send `"version"` with the app version your UI runs (the one starting over would run); a run made on another version is not continued. A run that cannot be continued (the app changed since, its version was removed, it was stopped rather than failing) answers `409` with its code: offer to start it over, which is `POST /v1/app/<slug>/run` with `"runId": "<runId>"` and runs every step again. See [Retry of a failed app run](./api-integration.md#retry-of-a-failed-app-run).

**What a run's owner can change.** Only `name`, `inputValues`, `hiddenNodes` and `nodeStates` (the user's edits shown over the results), through `PATCH /v1/app/:slug/runs/:runId`. Every other field — `executionId`, the app, `status`, `creditsUsed`, the archive state — belongs to the server: a `PATCH` ignores them, and a `PATCH` that names nothing else answers `400 bad_request`. A run only ever shows its own execution: if a run's execution is not the run owner's run of that app, `GET /v1/app/:slug/runs/:runId` answers `404 not_found`, and the run lists leave the run out.

---

## 6. Step 5 — Extract and display the output

The "hero" output is whatever `thumbnailNodeId` from step 1 points at. Extract its URL by trying these keys in order on `execution.nodeStates[thumbnailNodeId].output`:

1. `url`
2. `imageUrl`
3. `videoUrl`
4. `audioUrl`
5. `resultUrl`
6. `text` (for text outputs — render directly, not as a URL)

Render based on the node's `outputType` from `GET /v1/nodes/:type`:

| `outputType` | Render as |
|---|---|
| `image` | `<img src={url} />` |
| `video` | `<video src={url} controls />` |
| `audio` | `<audio src={url} controls />` |
| `text` | `<pre>{text}</pre>` or markdown |
| `data` | JSON viewer / treat as opaque |

If `thumbnailNodeId` is null, fall back to the **last node in topological order** (or just iterate `nodeStates` and show every non-empty output).

---

## 6.5. Deleting a run (soft-delete / archive semantics)

```bash
curl -X DELETE https://app.nodaro.ai/v1/app/<slug>/runs/<runId> \
  -H "Authorization: Bearer ndr_<token>"
```

This is a **soft-delete**: the run is moved to the user's archive (hidden from the default run list, but recoverable). The response is `{ "success": true, "archived": true }`.

Why soft, not hard:
- API / SDK / MCP `DELETE` calls cannot accidentally destroy a user's data. If an automation deletes the wrong run, the user can still recover it.
- Restore (`POST /v1/app/:slug/runs/:runId/restore`) and permanent deletion (`DELETE /v1/app/:slug/runs/:runId/permanent`) are intentionally **only exposed through the Nodaro UI** at https://app.nodaro.ai/archived-runs. They are reachable via direct HTTPS for the UI's needs but are not advertised as integration endpoints — your integrations should not call them.
- A run that is still running can be archived, but not permanently deleted: until it finishes (or is stopped) and none of its generations is still working, permanent deletion answers `409` with code `run_in_progress`.

If you need confirmation flow in your UI, ask the user to delete in your app, then call DELETE — they can always recover from Nodaro's archive if needed.

## 7. Authentication options

There are two ways to get a `Bearer` token. Pick one based on your use case.

### Option A — Personal API token (simplest)

> Use when **you** (one Nodaro account) own all runs. Your account pays the credits. Best for a personal tool, internal dashboard, or single-tenant SaaS.

1. Sign in to Nodaro.
2. Go to `/settings/api-tokens` → **New API token**.
3. Copy the `ndr_<64hex>` value (shown once).
4. Store it as a **server-side secret** (see [§8](#8-the-server-side-secret-rule-critical)).
5. Send as `Authorization: Bearer ndr_...` on every call.

Tokens don't expire until revoked. Revoke from the same settings page.

### Option B — OAuth 2.0 (multi-user)

> Use when your app's **end-users have their own Nodaro accounts** and you want each user's runs charged to their account.

This is a standard authorization-code flow. Full walkthrough: [oauth-flow.md](./oauth-flow.md). Summary:

1. **Register a developer app** at `/settings/developer-apps`. Get `clientId` and `clientSecret` (clientSecret shown once).
2. **Redirect the user** to `/oauth/authorize?client_id=...&redirect_uri=...&response_type=code&scope=workflows:execute+jobs:read&state=<csrf>`.
3. **User clicks Allow** → browser redirected to your `redirect_uri` with `?code=ndr_code_<48hex>&state=<echo>`.
4. **Exchange** the code (server-side) at `POST /v1/oauth/token` with `client_id` + `client_secret` + `code`. Receive `access_token` (`ndr_app_<64hex>`, lifetime 90 days).
5. Use `Authorization: Bearer ndr_app_...` on every call. The token carries the user's identity and granted scopes.

**Required scopes for running a published app:** `workflows:execute` (run, retry, Render final, and renaming or deleting a run) and `jobs:read` (poll the run and list runs; `workflows:execute` alone or `assets:read` is accepted for these too). Loading the app (`GET /v1/app/:slug`) needs no scope.

If a 403 `insufficient_scope` comes back, re-do the authorize flow with broader scopes.

### Which to choose

| You | Use |
|---|---|
| Building a personal tool, agency dashboard, or internal automation | **Personal API token** |
| Building a SaaS where customers connect their own Nodaro account | **OAuth** |
| Building a public marketplace tool that runs apps for anonymous visitors | **Personal API token** (you pay; rate-limit per visitor on your side) |

---

## 8. The server-side secret rule (CRITICAL)

> **The Bearer token must never appear in the browser bundle.**

Vite, Next.js, and other bundlers inline any env var prefixed `VITE_*` / `NEXT_PUBLIC_*` into the shipped JS — anyone with devtools can read it and burn your credits.

The required architecture:

```
[Browser UI] ──HTTPS──> [Your server / Edge Function] ──HTTPS──> Nodaro API
                          (holds NODARO_API_TOKEN)
```

Concrete recipes:

| Stack | Where the token lives |
|---|---|
| Lovable + Supabase | Supabase Edge Function secret (`supabase secrets set NODARO_API_TOKEN=...`) |
| Next.js | Server route handler / API route (`process.env.NODARO_API_TOKEN`, **without** `NEXT_PUBLIC_` prefix) |
| SvelteKit / Remix / Nuxt | Server-only env (`$env/static/private` in SvelteKit) |
| Vercel / Netlify Edge Function | Project env var (NOT exposed to client) |
| Cloudflare Worker | Worker secret (`wrangler secret put NODARO_API_TOKEN`) |

**Browser CORS:** since the browser only ever talks to your own server (not Nodaro), you don't need to add your domain to Nodaro's allowed origins. (If you DO call Nodaro from the browser via OAuth, register your origin in the developer app's `allowed_origins`.)

---

## 9. Error catalog

All errors have shape `{ "error": { "code": "...", "message": "..." } }`.

| HTTP | Code | Cause | Action |
|---|---|---|---|
| 400 | `validation_error` | Bad `inputOverrides` shape, value not in `allowedValues` or a picker card's allowed list, malformed slug | Fix the request body |
| 400 | `input_too_long` | A text input longer than the field's `maxLength` | Shorten the text to the limit the item declares |
| 400 | `locked_field` | An `inputOverrides` entry names a destination on an outbound node (a Webhook Output's `url`, a publisher's account, a scraper's target), or a field a UGC node does not take from a run | Remove it — where the app sends to or fetches from is decided by the app itself, and a UGC node takes only the creator card's fields and the video length |
| 400 | `ugc_photo_required` | A UGC Creator set to **My photo**, and the run gives no photo of the runner's | Ask for the runner's photo, or switch the card to AI creator |
| 400 | `clone_recordings_required` | A Text to Speech or Text to Dialogue node clones a voice (Gemini 3.8 Flash), and the run gives no recordings of the runner's own | Ask for the runner's two WAV recordings: `inputOverrides[<node>].replica` (a dialogue: its `speakers`) |
| 400 | `clone_consent_required` | The cloned voice's consent is not the runner's own record for those recordings | Have the runner tick the consent box: `POST /v1/voice-clone/consent` as the runner, then pass the record as `replicaConsent` |
| 400 | `clone_model_unsupported` | The model the run dispatches for a cloned voice (an exposed Model card, a wired Character's voice) does not clone | Keep the node on Gemini 3.8 Flash |
| 400 | `clone_not_fillable` | The app clones a voice inside a sub-workflow or a component, where a runner's recordings can't reach it | Move the clone node into the app's own graph |
| 401 | `unauthorized` | Missing/expired/revoked token | Re-mint or re-authorize |
| 402 | `insufficient_app_credits` | Token's account is out of credits | Top up credits or switch plan |
| 402 | `insufficient_credits` | An app that makes a UGC video: the balance does not cover what the video can hold while its clips render (`This video can hold up to about <n> credits while it renders; your balance is <balance>.`; on a deployment that pays for its users, `This deployment is out of credits. Contact your administrator.`, with no figure) | Top up credits, or make a shorter video |
| 402 | `insufficient_credits` | An app with a creator's fee: the balance does not cover the app's listed run price with the fee (`This app costs about <n> credits to run, including the creator's fee of <fee> credits; your balance is <balance>.`; on a deployment that pays for its users, `This deployment is out of credits. Contact your administrator.`, with no figure), or, on a workspace run of an app the organization has not approved, the runner's own balance does not cover the fee (`This app's creator fee of <fee> credits is paid from your own balance, as your organization has not approved this app; your balance is <balance>.`). Not checked for the creator's own run | Top up credits |
| 402 | `budget_exceeded` | A workspace run of an app with a creator's fee that the organization approved: the workspace budget cannot cover the app's listed run price with the fee | Ask a workspace admin for headroom |
| 403 | `insufficient_scope` (with `missingScope` field) | OAuth token doesn't have required scope | Re-do `/oauth/authorize` with broader scopes |
| 404 | `not_found` | Slug or runId doesn't exist (or app deactivated), or the run's execution is not the run owner's | Check the slug; surface "App unavailable" |
| 429 | `rate_limit_exceeded` | Daily run cap (`maxRunsPerUserPerDay`) reached | Show "Daily limit reached" UI |
| 500 | `internal_error` | Server fault | Retry once with backoff; alert if persistent |

---

## 10. Reference templates

### Supabase Edge Function (Deno) — proxy + start run + poll

```typescript
// supabase/functions/nodaro-run/index.ts
import { serve } from "https://deno.land/std@0.224.0/http/server.ts"

const BASE = Deno.env.get("NODARO_BASE_URL")!       // e.g. https://app.nodaro.ai
const TOKEN = Deno.env.get("NODARO_API_TOKEN")!     // ndr_...
const SLUG = Deno.env.get("NODARO_APP_SLUG")!       // my-cool-app

serve(async (req) => {
  const url = new URL(req.url)

  // Public probe — proxy unauthenticated. No token sent (the upstream is public).
  if (req.method === "GET" && url.pathname.endsWith("/schema")) {
    const r = await fetch(`${BASE}/v1/app/${SLUG}`)
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } })
  }

  // Start a run.
  if (req.method === "POST" && url.pathname.endsWith("/run")) {
    const { inputs } = await req.json()
    const r = await fetch(`${BASE}/v1/app/${SLUG}/run`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ inputOverrides: inputs }),
    })
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } })
  }

  // Poll a run.
  const m = url.pathname.match(/\/runs\/([0-9a-f-]{36})$/)
  if (req.method === "GET" && m) {
    const runId = m[1]
    const r = await fetch(`${BASE}/v1/app/${SLUG}/runs/${runId}`, {
      headers: { "Authorization": `Bearer ${TOKEN}` },
    })
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } })
  }

  return new Response("Not found", { status: 404 })
})
```

### Browser-side: discover, run, poll (vanilla TS, no SDK needed)

```typescript
// 1) On mount: probe schema and build a form.
const schema = await fetch("/functions/v1/nodaro-run/schema").then(r => r.json())
const inputItems = schema.snapshotSettings?.presentationSettings?.inputItems ?? []
// ...render form using rules from §3 + §4...

// 2) On submit: POST inputOverrides keyed by nodeId.
const start = await fetch("/functions/v1/nodaro-run/run", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    inputs: {
      "node-abc": { prompt: form.prompt, aspectRatio: form.aspectRatio },
    },
  }),
}).then(r => r.json())

// 3) Poll every 2s until terminal.
let last = start
while (last.status !== "completed" && last.execution?.status !== "completed"
       && last.status !== "failed" && last.execution?.status !== "failed") {
  await new Promise(res => setTimeout(res, 2000))
  last = await fetch(`/functions/v1/nodaro-run/runs/${start.runId}`).then(r => r.json())
  // updateProgress(last.execution.completedNodes, last.execution.totalNodes)
}

// 4) Extract output.
const tnId = schema.thumbnailNodeId
const out = last.execution?.nodeStates?.[tnId]?.output ?? {}
const heroUrl = out.url ?? out.imageUrl ?? out.videoUrl ?? out.audioUrl ?? out.resultUrl
const heroText = out.text
```

### Probe checklist for the LLM (do all of these before generating UI code)

- [ ] `GET {BASE}/v1/app/{slug}` — got the input schema and defaults
- [ ] For each unique `nodeId` referenced in `inputItems`, looked up `snapshotNodes[i].type`
- [ ] For each unique node type, called `GET {BASE}/v1/nodes/{type}` to learn category, outputType, providers
- [ ] Built a `FormField[]` array using the inference rules in §3
- [ ] Identified the output node (`thumbnailNodeId` or last-in-topological-order) and its `outputType`
- [ ] Confirmed the user has provided either `NODARO_API_TOKEN` (option A) or developer-app credentials (option B)
- [ ] Confirmed the secret will live server-side per §8

---

## See also

- [API Integration](./api-integration.md) — the underlying REST API (per-endpoint access, not full apps)
- [OAuth Flow](./oauth-flow.md) — full multi-user flow, including consent UI and revocation
- [SDK Quickstart](./sdk-quickstart.md) — `@nodaro/sdk` typed SDK (covers projects/workflows/jobs/executions; published-apps endpoints are not yet wrapped — call them via `fetch` as shown above)
- [Node Reference](./nodes/README.md) — every supported node type
