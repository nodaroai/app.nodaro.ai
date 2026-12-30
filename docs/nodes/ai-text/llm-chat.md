# Generate Text - Any LLM
> LLM text generation from a prompt, with optional image/video/audio reference inputs, real-time streaming, and a built-in fan-out item list.

## Overview

The Generate Text - Any LLM node (`llm-chat`; labeled "Prompt" from September 2026 until October 2026, and "Generate Text" before that) generates text from a prompt using a selectable LLM, with optional system instructions. It supports real-time token streaming and can reference upstream node outputs in its prompt via field mappings, making it a flexible text-generation and transformation step in any workflow.

It can also accept **reference inputs** on the multi-modal **References** handle (its own fuchsia pip) — an image, video, audio clip, **or text** — for multimodal prompting (e.g. "describe this image", "summarize this clip"). Image/video/audio references are routed to the model as reference media (video and audio require a model that reads them — see [Multimodal inputs](#multimodal-inputs)); a **text** reference is merged into the prompt as added context. A List's column of pictures, clips or sounds wired to **Prompt** is looked at the same way: each run looks at the file of its own row.

This node is the result of merging the former **AI Agent** (image-prompt fan-out) and **LLM Chat** nodes into one. Existing AI Agent / LLM Chat nodes are auto-migrated to Prompt on workflow load. The legacy `/v1/ai-writer/*` routes remain available for back-compat; the node itself now runs on `/v1/llm-chat/*`.

## Two outputs

Prompt exposes **two** outputs:

| Output | Contents | Use it to |
|--------|----------|-----------|
| `text` | The full generated output as a single string, with any `===NEXT===` delimiters left **intact** | Feed a single block of text into Combine Text, a Preview node, a Save to Storage node, or a downstream Generate Text pass |
| `items` | The output split on `===NEXT===` into a fan-out list (each segment becomes one item, trimmed) | Feed into a Loop, a Generate Image node, or any list-aware consumer to fan out N× — one downstream run per item |

When the prompt (or a template) produces a single block with no `===NEXT===` markers, `items` is a one-element list containing the whole output.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Preset | `string` | `"custom"` | Built-in preset or one of your saved presets (see [Presets](#presets)). Sets the instructions and output format |
| Instructions (System Prompt) | `string` | `""` | Optional system instructions that guide the model's behavior and output format. Labeled **Instructions (System Prompt)** in the config panel and **Instructions** on the node handle |
| User Input | `string` | `""` | The main prompt. Can include references to upstream nodes via field mappings |
| Model | `string` | `gemini-3.6-flash` | LLM model picked via the model selector — drives both capability and credit cost (see [Credit pricing](#credit-pricing)) |
| Temperature | `number` | `0.7` | Creativity control (0 = deterministic, 1 = more creative). Ignored by models that reject the parameter (Claude Opus 4.7, GPT-5.4 and GPT-5.5 (answered by GPT-6.1 Sol), the GPT-5.6 and GPT-6 families, Grok 4.6 and 4.7, Claude Sonnet 5 and 5.5, Claude Opus 4.8, 5 and 5.5, Claude Fable 5, Kimi K3 and K3.1 Pro, DeepSeek V4.1 Flash, and Gemini 4 Neon, whose provider documents temperature as having no effect) |
| Max Tokens | `number` | `8192` | Maximum output length in tokens. A model's reasoning counts toward it, so the cap has a floor: at `xhigh`/`max` effort — and at **every** effort, including `Auto`, for the models that reason by default — it is raised to 32768 (Claude Haiku 5.5, Claude Opus 5, Claude Sonnet 5.5, Claude Opus 5.5, Claude Fable 5, Grok 4.6 and 4.7, the GPT-6 family except GPT-6.1 Terra, GPT-5.4 and GPT-5.5 (answered by GPT-6.1 Sol), Kimi K3 and K3.1 Pro, DeepSeek V4.1 Flash, Gemini 4 Argon, Gemini 4 Carbon, Gemini 4 Neon and Gemini 4 Hydrogen), 16384 (Gemini 3.8 Flash, Gemini 3.1 Pro) or 8192 (Gemini 3 Flash, Gemini 3.6 Flash). If the model still reaches the cap before it finishes, the run **fails** with a *cut off* error and is charged for the text the model wrote before it was cut off (the provider billed it) — a partial answer is never saved or passed to the next node. DeepSeek V4.1 Flash does not accept an output cap at all, so Max Tokens does not limit its answer |
| # of runs | `number` | `1` | How many generations to produce per Run click (1–4 in the node's quick toolbar). Each run is charged separately — the Run button shows the multiplied estimate |
| Effort | `string` | `Auto` | Reasoning effort for models that support it — hidden entirely for models with no reasoning levels. See [Reasoning effort](#reasoning-effort) |
| Files (PDF) | `string[]` | — | `referenceFileUrls`: up to 5 PDF documents (100 pages in all) the model reads with the prompt — upload one in the **References** section or paste a public link. Shown only for a model that reads files (today **GPT-6.1 Terra**, **GPT-6.2 Sol**, **GPT-6.2 Astra**, **GPT-6.3 Astra**, **Gemini 4 Hydrogen** and **Gemini 4 Neon**). See [Files (PDF)](#files-pdf) |
| Advanced mode | `boolean` | `false` | Gemini and Claude models (not Gemini 4 Neon, which runs on the aggregator only). Runs the model on the provider's own API so **Temperature**, **Max Tokens** (above the model's reasoning floor — see Max Tokens) and the full reasoning-depth range actually apply — those controls appear once it is on. The call is charged at that lane's per-token rate (see [Credit pricing](#credit-pricing)); the node's cost badge updates immediately. Disabled with an inline reason on other models |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the **User Input** (never the Instructions / system prompt) at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

### Model selector

The model is chosen from the shared LLM model selector — a searchable picker grouped by provider (Anthropic / DeepSeek / Google / Moonshot AI / OpenAI / xAI), with each group ordered economy → premium (the tier is a quality and budget hint). The selected model's per-token rate determines what a run is charged — see [Credit pricing](#credit-pricing). Every model accepts an image reference; the table below shows which **Gemini** models additionally accept video and audio references.

| Model | Tier | Multimodal (references) |
|-------|------|--------------------------|
| Gemini 3 Flash | Economy | image + video + audio |
| Gemini 3.6 Flash | Economy | image + video + audio |
| Gemini 3.8 Flash | Economy | image + video + audio |
| Claude Haiku 4.5 | Economy | image only |
| Claude Haiku 5.5 | Economy | image only |
| GPT-5.6 Luna | Economy | image only |
| DeepSeek V4.1 Flash | Economy | image only |
| Claude Sonnet 4.6 | Standard | image only |
| GPT-5.2 | Standard | image only |
| GPT-5.6 Terra | Standard | image only |
| GPT-6.1 Terra | Standard | image only |
| Grok 4.6 | Standard | image only |
| Grok 4.7 | Standard | image only |
| Claude Sonnet 5 | Standard | image only |
| Claude Sonnet 5.5 | Standard | image only |
| Gemini 3.1 Pro | Premium | image + video + audio |
| Gemini 4 Argon | Premium | image only |
| Gemini 4 Carbon | Premium | image + video + audio |
| Gemini 4 Neon | Premium | image + video + audio |
| Gemini 4 Hydrogen | Premium | image + video + audio |
| Claude Opus 4.7 | Premium | image only |
| GPT-5.6 Sol | Premium | image only |
| GPT-6.3 Astra | Premium | image only |
| GPT-6.2 Astra | Premium | image only |
| GPT-6 Astra | Premium | image only |
| GPT-6 Sol | Premium | image only |
| GPT-6.2 Sol | Premium | image only |
| GPT-6.1 Sol | Premium | image only |
| Claude Opus 4.8 | Premium | image only |
| Claude Opus 5 | Premium | image only |
| Claude Opus 5.5 | Premium | image only |
| Claude Fable 5 | Premium | image only |
| Kimi K3 | Premium | image only |
| Kimi K3.1 Pro | Premium | image only |

**Gemini 3.7 Flash is retired.** The selector no longer offers it, but a node or API call that already names `gemini-3.7-flash` keeps running at the same price. On the standard route it is usually answered by Gemini 3.8 Flash; with **Advanced mode** on, Gemini 3.7 Flash itself answers. Its Max Tokens floor stays at 8192. Pick Gemini 3.8 Flash for new work.

**GPT-5.4 and GPT-5.5 are retired** (2026-12-14): their provider no longer serves them. The selector no longer offers them, and a node or API call that already names `gpt-5.4` or `gpt-5.5` is answered by GPT-6.1 Sol and runs exactly as GPT-6.1 Sol does: its price, its Effort levels (`low`…`max`, no `none`), its Max Tokens floor (32768) and no Temperature. A saved Effort GPT-6.1 Sol does not have, `none` (GPT-5.5 offered it), runs at Auto, where the model still reasons; GPT-5.4 gains `xhigh` and `max`. Pick GPT-6.1 Sol or GPT-6.2 Sol for new work.

**GPT-6 Luna is retired** (2026-12-14): its provider no longer serves it, and no other model answers in its place. A node, app run or API/MCP call that names `gpt-6-luna` is refused before any credit is held, with *GPT-6 Luna was retired by its provider. Pick another model.* (`403`, code `model_not_available`). A saved node keeps the model, shown as *GPT-6 Luna (no longer runs)*, until you pick another one, for example GPT-5.6 Luna.

The default model is Gemini 3.6 Flash (economy tier). Most models expose reasoning levels and show an **Effort** selector next to the model picker (the exceptions: Gemini 3 Flash, Claude Haiku 4.5, GPT-5.2, and Gemini 3.1 Pro have no effort lever — though the two Gemini models gain one under **Advanced mode**, which reaches the provider's fuller range) — see [Reasoning effort](#reasoning-effort).

Gemini 4 Argon currently accepts **image references only** — video/audio references for it are not yet enabled (use Gemini 3.8 Flash, Gemini 3.6 Flash, Gemini 3.1 Pro, Gemini 4 Carbon, Gemini 4 Neon or Gemini 4 Hydrogen for those). Gemini 4 Neon and Gemini 4 Hydrogen read video and audio here, on LLM Chat and the `generate_text` MCP tool only — neither is a Video Analysis model.

**Gemini 4 Neon** sits between Gemini 4 Hydrogen and Gemini 4 Carbon, for complex work that runs often (coding, analysis, research). It runs on the aggregator only: it has no Advanced mode and no fallback to Google's own API. **GPT-6.3 Astra** is the flagship GPT, and **GPT-6.2 Sol** the newest Sol; GPT-6.2 Astra, GPT-6 Astra and GPT-6.1 Sol stay selectable. The provider marks Gemini 4 Neon as built for chat requests, not for agent use.

## Canvas controls

Hovering the node on the canvas reveals a quick toolbar beneath it, mirroring the Generate Image node:

- **AI Model** — pick the LLM (same options as the config panel's model selector).
- **Effort** — reasoning effort for models that support it; hidden when the selected model has no reasoning levels. See [Reasoning effort](#reasoning-effort).
- **Preset** — choose a built-in preset or one of your saved presets.
- **# of runs** — generate 1–4 results per click; the Run button's credit cost updates to reflect the multiplier.
- **Run** — execute the node.

The result card has a top action strip: a **view toggle**, **Copy**, **Download**, and **Log** on the left; a **Show outputs** toggle and a **delete** (✕) on the right. The **view toggle** switches the output between raw text and a rendered view — a **colored JSON object view** when the output parses as JSON (the icon becomes `{ }`), otherwise **rendered Markdown** (eye icon). Pressing **Show outputs** (shown only when there is more than one result) reveals a **results browser** that floats above the node: numbered tiles with prev/next paging, arrow-key navigation when the node is selected, an active-result ring, and a hover delete affordance. The card shows the currently selected result and, just under the action strip, the **model** and **preset** that produced it. The **Log** button opens the full execution log grouped by run (each run is labeled with its model and preset). The output text scrolls inside the card with the same scrollbar as the Text Prompt node.

Drag the **magnifier handle** at the bottom-left corner to zoom the node up to 2× for easier reading; the bottom-right corner resizes it (hold Alt to swap corners).

## Inputs & Outputs

- **Inputs**:
  - `prompt` — text/picker producers, injected into the User Input.
  - `references` — multi-modal (own fuchsia pip): image, video, audio, **or text**. Media becomes a reference attachment; text is merged into the prompt as added context.
  - `system-prompt` — text producers, used as the system instructions.
- **Outputs**:
  - `text` — the full generated string (delimiters intact)
  - `items` — the `===NEXT===`-split fan-out list

### Multimodal inputs

- **Image reference** — supported by every model. Useful for "describe this image", "write a caption", or generating prompts from a connected image.
- **Video / audio reference** — supported **only by the video-capable Gemini models** (Gemini 3 Flash, Gemini 3.6 Flash, Gemini 3.8 Flash, Gemini 3.1 Pro, Gemini 4 Carbon, Gemini 4 Neon or Gemini 4 Hydrogen — Gemini 4 Argon is image-only for now). If a video or audio reference is connected, select one of those models or the reference is ignored. A video is read with its sound.
- **Video / audio limits on the default lane.** When a run stays on the default lane (see the next item), the provider fetches each reference itself. Measured on Gemini 4 Hydrogen, a linked file must be at most 74 MB, and its link must end in a file extension that names its type (`.mp4`, `.mp3`, …) — a link without one is refused as an unsupported format. A refused file fails the run. These limits are the provider's and are not checked before the run starts. On Google's own API the platform fetches the file (up to 512 MB). No longest clip is set by Nodaro; very long clips were not measured on Gemini 4 Hydrogen.
- **Gemini 4 Neon takes at most 10 attachments in one run** — images, videos, audio clips and files together, its provider's documented limit. A run with more is refused with `400 too_many_attachments` before anything is downloaded or held. Every other model keeps the per-kind limits above (5 images, 3 videos, 3 audio clips, 5 files).
- **Where a video or audio reference runs.** A Gemini run that carries a video or an audio reference runs on Google's own API, where the file is fetched by the platform and a file that cannot be read fails the run. It is charged for its tokens at that lane's rate ([LLM model rates](../../pricing/llm-models.md)), as an Advanced-mode run is; Advanced mode's other levers stay off unless you turn it on. Where a deployment has no Gemini key of its own, or a scheduled run is kept to the cheap lanes, the run stays on the default lane, and an answer the model gave without reading the file is discarded: the run fails with `502 media_not_ingested` and is refunded, instead of returning a description of media it never saw. Run it again, or turn Advanced mode on. **Gemini 4 Neon** has no route to Google's own API, so its video and audio runs always stay on the default lane under that rule. Measured on it: a 52 s, 4.4 MB clip by link and a short mp3 by link were read.
- **Video frame rate** (API and MCP) — a model reads one frame of a video per second unless told otherwise. `referenceVideoFps` (above 0, up to 24) on `POST /v1/llm-chat/generate` and `/v1/llm-chat/generate-stream` (`LlmChatParams` in the SDK; `video_fps` on the MCP tool `generate_text`) samples more frames of each video, for motion that lasts under a second. It needs **Advanced mode** (`advancedMode: true`) on a Gemini model (so not on Gemini 4 Neon), because only the provider's own API carries a sampling rate: without it the call answers `400 video_fps_needs_advanced_mode` instead of quietly running at one frame per second, and with no video `400 video_fps_without_video`. More frames are more input tokens, charged at the model's rate like the rest of the prompt, and the hold before the run grows with the rate. A video's sound is read the same at any rate; to have a model judge sound alone, send the recording as an audio reference.
- **Files (PDF)** — read only by a model that reads files: today **GPT-6.1 Terra**, **GPT-6.2 Sol**, **GPT-6.2 Astra**, **GPT-6.3 Astra**, **Gemini 4 Hydrogen** and **Gemini 4 Neon**. See below.

### Files (PDF)

On **GPT-6.1 Terra**, **GPT-6.2 Sol**, **GPT-6.2 Astra**, **GPT-6.3 Astra**, **Gemini 4 Hydrogen** and **Gemini 4 Neon** the node can send documents with the prompt — "summarise this report", "extract the totals from these invoices". In the **References** section, **Upload PDF** stores the file in your uploads, or **+ Add a link** takes a public `https` link to a PDF.

- **PDF only**, up to **5 files**, up to **6 MB** and **100 pages in all** for one run. Text, Word and other document types are not read.
- Every file is downloaded and its pages counted by a PDF reader when the run starts, before any credits are held. When many documents are being read at once, the run may answer `503` ("try again in a moment"), also before anything is held. A file that cannot be downloaded, is not a PDF, is past a limit, or whose pages cannot be read (an encrypted or damaged PDF) fails the run with a `400` naming the file, and nothing is charged. So does any file sent to a model that does not read files.
- Switching the node to a model that does not read files removes its files. A node that still carries files on such a model (written in workflow JSON, for example) fails with a `400` saying the model does not read files; its files are never silently left out.
- **Pricing.** Files add to the price by their pages. A document is read as input: the run is charged its tokens at the model's input rate, like the rest of the prompt. The node's price badge does **not** include files — it shows a typical run without them. Before the run, the hold sets aside room for each page at up to 3,500 input tokens, plus 1,000 per file: for a 10-page PDF on GPT-6.1 Terra that is about 7 credits<!-- credits-llm-rate: gpt-6.1-terra:kie@36000/0 --> more held. The charge is what the model reports it read (for a text PDF usually far less; a scanned page can come close to the hold), and the rest of the hold is released. When the provider does not state what the run cost and the model reports reading less than the files hold, each page is charged as at least 600 input tokens, plus 100 per file (GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.3 Astra).
- **Gemini 4 Hydrogen: where a run with files runs.** A run whose attachments are files (with or without images) runs on the default lane, like a text run, and is charged at that lane's rate ([LLM model rates](../../pricing/llm-models.md)). Google's own API serves it when the default lane fails, and under Advanced mode, at that lane's rate. A run that also carries a video or an audio reference follows the rule for those (above). GPT-6.1 Terra's runs are unchanged.
- **Gemini 4 Hydrogen: an answer given without the file is discarded.** On the default lane an answer whose reported input is below 450 tokens for each page sent was given without reading the files and is discarded. Where Google's own API can serve the run (a deployment with a Gemini key, and a run not kept to the cheap lanes), a run that is not streamed is answered there instead, from the same files. Otherwise, and on a stream (where text has already been sent), the run fails with `502 media_not_ingested` (on a stream, an `error` event with that code) and is refunded. Run it again. A page that was read is counted by the provider as at least 520 input tokens before any of its text (pages with text measured 1,280 to 2,670), so a read file, scanned or near-blank pages included, stays above this.
- **Gemini 4 Hydrogen: file size on the default lane.** There the run's files are sent with the request while they total up to about 0.9 MB, and the rest are read by the provider from a link on the platform's storage: your uploaded PDF, or a copy of a file you linked that is kept only for the run and deleted when it ends. On a self-hosted install whose storage the provider cannot reach, or is not served over `https`, files past about 0.9 MB in all are refused with a `400`, before anything is held; an install with no aggregator key sends the files to Google's own API and has no such limit. Measured on both lanes: files of 1 to 15 pages, up to 2.2 MB. Larger files and longer documents, up to the limits above, were not measured.
- **Gemini 4 Neon** reads files on the default lane the way Gemini 4 Hydrogen does there: the same discard rule for an answer given without the file (except that a run is never answered on Google's own API instead, so it fails with `502 media_not_ingested` and is refunded), the same 0.9 MB inline size with the rest read by link, and the same 520 input tokens a page counted at least. On an install with no aggregator key it does not run. Measured on it: a 2-page PDF.
- **Gemini 4 Hydrogen: what a page counts as.** When the default lane reports reading less than the files hold, each page is counted as at least 520 input tokens (GPT-6.1 Terra: 600 a page plus 100 per file, as above). A run on Google's own API is counted as that API reports.
- Over the API: `referenceFileUrls` on `POST /v1/llm-chat/generate` and `/v1/llm-chat/generate-stream` (`LlmChatParams` in the SDK).

## Presets

Presets set the instructions (system prompt) and output format. There are two kinds:

**Built-in presets:**

| Preset | Purpose | Requires reference image |
|----------|---------|--------------------------|
| Custom | Free-form — use your own Instructions and User Input | No |
| Photo Shoot Planner | Generate N image prompts for a photo-shoot series | Yes |
| Product Catalog Writer | Generate N product-shot image prompts | Yes |
| Storyboard Writer | Generate N storyboard-shot image prompts | Yes |

The Photo Shoot Planner / Product Catalog Writer / Storyboard Writer presets are **image-prompt fan-out** templates: they emit multiple prompts separated by `===NEXT===` (ready for the `items` output). When one of these templates is selected, the config panel shows an amber warning if no reference image is connected, and **running the node is blocked** ("No reference image connected") until you wire one in. The Custom template has no reference-image requirement.

Built-in fan-out templates use an `{outputCount}` placeholder that is replaced at runtime with the requested number of items.

**User-defined presets:**

Use **"Save as preset"** to store your current Instructions + settings as a reusable preset. When one of your saved presets is selected, two extra controls appear next to the dropdown:

- **Update** — overwrite the selected preset in place with your current Instructions + settings (keeps the same name).
- **Delete** (🗑) — remove the selected preset (asks for confirmation, then falls back to the Custom preset).

User presets are also managed in **Settings** and appear in the Preset dropdown alongside the built-in presets.

## Fan-out

Prompt is built for fan-out — turning one generation into N downstream operations:

- **`items` output (composable)** — split on `===NEXT===` and feed into a Loop or a Generate Image node to run N× automatically as part of a workflow.
- **"Create N Image Nodes"** — a canvas action that spawns one Generate Image node per generated item, laid out in a grid and pre-wired with edges, each pre-filled with its prompt.
- **"Generate All"** — runs all the spawned Generate Image nodes (with a concurrency limit).

The composable `items` output is the recommended path for automated workflows; the canvas actions are for interactive editing on the canvas.

## Credit pricing

A run is charged for the tokens it actually used — its prompt (instructions, user input and references) and its answer — at the selected model's rate, on the lane that served it. Every model's rate, in credits per million input and output tokens, is in [LLM model rates](../../pricing/llm-models.md).

**Before the run** the Run button shows `≈N`, an estimate of a typical call on the selected model, for example:

| Model | Typical run |
|-------|-------------|
| Gemini 3.6 Flash (default) | ≈3 credits<!-- credits: llm-chat:gemini-3.6-flash --> |
| Claude Sonnet 5.5 | ≈4 credits<!-- credits: llm-chat:claude-sonnet-5.5 --> |
| Claude Opus 5.5 | ≈6 credits<!-- credits: llm-chat:claude-opus-5.5 --> |
| Claude Fable 5 | ≈14 credits<!-- credits: llm-chat:claude-fable-5 --> |

`POST /v1/credits/model-costs` answers the same estimate for `llm-chat:<model>` (`llm-chat:<model>:direct` when the call runs on the provider's own API, and `llm-chat:<model>:effort-<level>` on a model whose price depends on the Effort — `llmPriceKey` in `@nodaro/shared/llm-models` builds the key), and lists it under `estimates`.

**The hold.** When the run starts, a hold is reserved: the call's first attempt at the model's output cap (Max Tokens, or the model's floor). A balance below the hold is refused before anything runs (`402`, "Needs up to N credits"). The hold is not the charge: after the call, the run is charged what it used — usually far less, and sometimes more (a retry on the provider's own API, a long answer). Anything above the hold is taken from your balance, and whatever the balance cannot cover is written off, never billed later.

- Claude Fable 5, 2,000 tokens in and 2,000 out on the aggregator → 27 credits<!-- credits-llm-rate: claude-fable-5:kie@2000/2000 -->.
- Claude Fable 5 with a 2,667-token prompt holds 368 credits<!-- credits-llm-rate: claude-fable-5:kie@2667/32768 --> (its 32,768-token cap). If the aggregator fails and the provider's own API answers using the whole cap, the run is charged 917 credits<!-- credits-llm-rate: claude-fable-5:direct@2667/32768 -->; with only 100 credits<!-- credits: n/a --> left after the hold, it is charged 468<!-- credits: n/a --> and the rest is written off.

**Where the call runs.** By default every model runs through our aggregator; if the aggregator fails, the call is retried on the provider's own API and charged at that lane's rate. It runs on the provider's own API from the start when:

- **Advanced mode** is on (Gemini and Claude models), or
- you pick any **Effort** on a **Claude** model: Claude's reasoning effort only takes effect on Anthropic's own API, so choosing one sends the call there. Leave Effort on **Auto** to keep a Claude model on the aggregator.

**GPT-6.1 Terra** is priced the same at every **Effort**: a typical run is ≈6 credits<!-- credits: llm-chat:gpt-6.1-terra -->, at Auto or with any Effort.

**Gemini 4 Argon** runs on Google's own API on every call — it has no aggregator route and no fallback — so it is always charged at that lane's rate, at every effort, with or without Advanced mode. On a self-hosted install it needs `GEMINI_API_KEY`; without it the run fails with a *provider unavailable* error rather than going elsewhere.

**Failures and stopping.** A failed call the provider still billed — a refusal, an answer cut off at the cap, an answer that could not be used — is charged for that usage, and the error says how much. A failure the provider did not bill is refunded. If you **stop** a streaming run, it is charged for its prompt and the text produced before you stopped it: a run on Claude Sonnet 5.5 with a 4,000-character prompt (about 1,000 tokens), stopped after 3,200 characters of answer (about 800 tokens), is charged 3 credits<!-- credits-llm-rate: claude-sonnet-5.5:kie@1000/800 -->. A run stopped before the request reached the provider is refunded.

**A run that stopped responding.** If the server running a request stops before the run is done, the run can no longer finish. After a while it is closed by itself, marked as interrupted, and its credits are returned, unless what it used was already recorded: then it is charged for that. The same happens when you cancel it once it has shown no sign of life for 40 minutes: the run's details then say that its credits were returned. Whether interrupted runs are refunded is a setting of the deployment's administrator (Admin → Settings → Interrupted text runs); where it is off, such a run is charged its hold.

## Reasoning effort

Reasoning-capable models expose an **Effort** selector (Auto/low/…/max — the levels vary
per model). **Auto** applies the vendor default. Effort has no price of its own: a higher
effort usually spends more output tokens reasoning, and those tokens are charged at the
model's rate. On a **Claude** model any effort other than Auto runs the call on Anthropic's
own API, at that lane's rate (see [Credit pricing](#credit-pricing)).

- GPT-6.1 Sol has no `none` level (its ladder is low…max): a `none` request runs at the vendor default. So do GPT-5.4 and GPT-5.5, which GPT-6.1 Sol answers
- Kimi K3 exposes `low`/`medium`/`high` only — requests above `high` clamp down to it, and a `none` request runs at `low`
- Kimi K3.1 Pro exposes `low`/`high`/`max` — a `none` request runs at `low`, `medium` clamps down to `low`, `xhigh` to `high`. At **Auto** it reasons at its provider's default, `max`
- On both Kimi models a `none` request runs at their lowest level, `low`, rather than at Auto: Auto sends no effort, and the model then reasons at its provider's default
- GPT-6.1 Terra exposes `low`…`max` with no `none` level: a `none` request runs at Auto
- Gemini 3.6 Flash and Gemini 3.8 Flash expose `low`/`high` only (requests above `high` clamp down to it)
- Gemini 4 Argon and Gemini 4 Carbon expose `low`/`medium`/`high` (no `none`: their provider has no minimal level for them, so a `none` request runs at Auto)
- Gemini 4 Neon exposes `low`/`medium`/`high`/`xhigh`. A `none` request runs at Auto, and `max` clamps down to `xhigh`. At **Auto** it still reasons
- GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.3 Astra expose `low`…`max` with no `none` level: a `none` request runs at Auto. At **Auto** they still reason (their provider's default is `medium`)
- Gemini 4 Hydrogen exposes `low`/`medium`/`high`/`xhigh` — four thinking levels, on both lanes. A `none` request runs at Auto (its provider has no minimal level for it), and `max` clamps down to `xhigh`. At **Auto** it still reasons
- Grok 4.6 and GPT-6 Astra expose low/medium/high/xhigh

## Best Practices

- Use the Instructions (System Prompt) to define output format, tone, and constraints — good instructions dramatically improve consistency.
- Reference upstream nodes in the User Input via field mappings for dynamic, context-aware prompts.
- Keep Temperature at 0.7 for a balance of creativity and coherence. Lower it for factual or structured output; raise it for brainstorming.
- For long-form content, raise Max Tokens. The default (8192) handles most cases, but an answer that reaches the cap fails the run (charged for what the model wrote) rather than being saved cut off. At `xhigh`/`max` effort the cap is automatically floored — and so it is at **every** effort, including `Auto`, on the models that reason by default, whose reasoning tokens share the output budget on every call: 32768 for Claude Haiku 5.5, Claude Opus 5, Claude Sonnet 5.5, Claude Opus 5.5, Claude Fable 5, Grok 4.6 and 4.7, the GPT-6 family except GPT-6.1 Terra, GPT-5.4 and GPT-5.5 (answered by GPT-6.1 Sol), Kimi K3 and K3.1 Pro, DeepSeek V4.1 Flash, Gemini 4 Argon, Gemini 4 Carbon, Gemini 4 Neon and Gemini 4 Hydrogen; 16384 for Gemini 3.8 Flash and Gemini 3.1 Pro; 8192 for Gemini 3 Flash and Gemini 3.6 Flash. A small Max Tokens on those models is raised to the floor, so it cannot starve the answer.
- If a run fails with *The answer was cut off*, ask for a shorter answer in the instructions, lower **Effort**, or raise Max Tokens.
- If a run fails with *Content policy violation*, the provider's safety or recitation filter withheld the answer (on a Gemini model running on Google's own API this includes a reply stopped for reciting existing text). Nothing is saved, the run is charged only for what the provider billed for the refused request (nothing when it billed nothing), and it is not retried on another model — rephrase the request, or ask for an original answer rather than reproduced text.
- For image-prompt fan-out (Photo Shoot Planner / Product Catalog Writer / Storyboard Writer), connect a reference image upstream — running these templates is blocked without one. The Custom template does not require one.
- Pick the cheapest model that meets your quality bar — an economy model (Gemini 3.6 Flash, ≈3 cr<!-- credits: llm-chat:gemini-3.6-flash -->) is plenty for rewriting and captioning; reserve a premium one (Claude Opus 5.5, ≈6 cr<!-- credits: llm-chat:claude-opus-5.5 -->) for complex reasoning. A long prompt or a long answer costs more on any model.
- To process a video or audio reference, select a video-capable Gemini model (see the model table — Gemini 4 Argon is image-only for now).

## Common Use Cases

- Rewriting or transforming upstream text (more concise, different tone)
- Generating social-media captions from a video description
- Creating image prompts from a high-level concept (especially with the fan-out templates)
- Brainstorming variations from a seed concept, then fanning out via the `items` output
- Describing or summarizing a connected image, video, or audio clip (multimodal)
- Building structured data (JSON, lists, tables) from natural-language input

## Tips

- Streaming is active by default — tokens appear in real time as the model generates them, with a blinking cursor and a stop button during generation.
- The `===NEXT===` delimiter is the fan-out boundary: the `text` output keeps it; the `items` output splits on it.
- Field mappings inject upstream node outputs into the prompt. For example, connect a Text Prompt node and reference its output in the User Input.
- The node uses the SSE streaming endpoint `/v1/llm-chat/generate-stream`, which bypasses the Vite proxy for real-time delivery. Both the config panel and the DAG executor use the same streaming path. (The legacy `/v1/ai-writer/generate-stream` endpoint remains for back-compat.)
