# Content Recipes (`get_recipe`)

A **content recipe** is a curated, terminal-verb-anchored playbook that walks an LLM
client through a full multi-tool flow to produce a specific outcome — for example, the
`video-explainer` recipe drives an LLM through style-locking an image, writing narration,
rendering silent clips, voicing them, and finishing in
[`assemble_narrated_video`](./tools.md#video-generation-tools) to produce one narrated
video.

`get_recipe` is **pure content delivery**: it returns markdown instructions for the LLM to
follow. It never calls another tool, makes no API calls, and has no side effects — same
posture as `start_workflow_editor` / `get_node_skill` / `start_video_director`. The
*actions* a recipe instructs the LLM to take (e.g. `generate_video`, `generate_speech`,
`assemble_narrated_video`) are each gated by their own tool's scope, same as if the LLM
called them directly.

## Using `get_recipe`

**Scope:** none — always visible (all editions, free, no credits).

| Field | Type | Notes |
|-------|------|-------|
| `recipe` | string | Recipe name, e.g. `"video-explainer"`. Omit to list all. |
| `file` | string | Relative path inside the recipe folder, e.g. `"references/prompts.md"`. Requires `recipe`. |

Three call shapes:

1. **No argument** — lists the catalog: the `name`, `description`, and trigger phrases of
   every recipe served to this session (a recipe that teaches tools the session does not
   list is left out; see [Authoring](#authoring-a-new-recipe)). Use this to discover what's
   available.
2. **`recipe` only** — loads that recipe's full body (the complete instruction set the LLM
   should follow).
3. **`recipe` + `file`** — loads a bundled reference file inside that recipe's folder (for
   recipes that ship supplementary material, like prompt templates, alongside the main
   instructions).

Unknown recipe names or files return an error listing the valid recipe names, rather than
a generic 404.

## Current catalog

| Recipe | What it produces | Triggers |
|--------|-------------------|----------|
| `camera-coverage` | Ten cuttable camera angles of ONE scene from a single reference frame — an LLM plans real film coverage from a bundled brief, an editable shot list gates the spend, one image node fans out into all shots | "camera coverage", "shot list", "different angles of the same scene", "storyboard from one frame", and similar |
| `image-editing-levers` | Parallel edits of one high-res base image — surgical text instructions, picker-driven looks through `modify-image`'s cinematography input, background swaps with lighting match, an optional critic gate and collage contact sheet | "edit this image", "change the jacket color", "make it anime", "remove the background", "variations of one image", and similar |
| `infinite-zoom` | One unbroken push-in across N generated clips — each clip ends deep inside a planted detail, the next opens on that same surface at macro scale, joined frame-exact with `extract-frame` and Smart Cut; plus a deterministic still-zoom variant that spends no generation credits | "infinite zoom", "endless zoom", "continuous zoom video", "zoom into the detail", "recursive zoom", and similar |
| `instagram-carousel` | A complete Instagram carousel from one idea — slides in a machine-parseable format split by delimiter, one image per slide (text baked into the image, 9:16), plus intro text and caption | "instagram carousel", "carousel post", "slides for instagram", "turn this into a carousel", and similar |
| `multi-reference-control` | ONE image composed from up to five reference images, each contributing something different (person, garment, place, a painted detail) with attribute-level takes and explicit exclusions | "combine multiple references", "take the jacket from", "mix elements from several images", and similar |
| `one-character-any-scene` | The same person composited into any scene, outfit or background using `{image:N:label}` reference tokens on `generate-image` — no masks, no LoRA training | "same character different scene", "face swap without masks", "keep the background change the person", and similar |
| `person-node-basics` | A designed character from Person-node attributes (age, ethnicity blend, build, eyes, hair, facial geometry) instead of prose — stackable with Backdrop / Framing / Mood for full scene control | "create a person", "design a character look", "specific face", "ethnicity blend", and similar |
| `podcast-editing` | Transcript-driven editing of a recorded conversation — tighten a whole episode (silence / filler / false starts removed), fan it out into a pack of short clips, or cut a multicam recording to whoever is speaking (`audio_sync` → `plan_edit` with `offsets` → `switch_cameras`). Every path renders a Preview with `apply_edl` (`quality: "proxy"`), reviews it with the user, then renders the final; it also covers the workflow path's preview stop rule (`PREVIEW_STOP_RULE_ENABLED`) | "edit my podcast", "tighten my podcast", "clean up this recording", "make clips from my recording", "clip pack", "podcast editing", "multicam podcast", "switch to whoever is speaking", and similar |
| `product-photoshoot` | A full ad campaign fanned out from ONE product image — nine ad archetypes sharing a single reference, with two intake paths: your own product photo wired directly as the reference, or a look-reference described and rewritten into your own product first | "product photoshoot", "ads for my product", "make something similar to this product", and similar |
| `scene-chain-reel` | A full cinematic vertical reel from N scenes — stills first with a scene-to-scene reference chain for continuity, one shared motion prompt animating every frame, staged combine, one music bed, trim and format | "cinematic reel", "instagram reel", "multi-scene video", "short cinematic film", and similar |
| `song-from-reference` | A song similar to an existing one, forked by OWNERSHIP: someone else's track is analyzed (`video-analysis` hears the source), DISTILLED by an `llm-chat` into a name-scrubbed Suno prompt (bundled system prompt), and composed as an original song; a Suno cover is built only from audio the user owns | "similar song", "cover this song", "make a song from this link", and similar |
| `suno-music-basics` | Songs and instrumentals styled by picker-node stacks (genre, mood, instrumentation, voice) on `suno-generate`'s audio-style input — a short prompt only as a nudge | "make a song", "generate music", "instrumental track", "music for my video", and similar |
| `video-understanding` | [Understand a source or recreate it](#video-understanding-and-recreation). Requires `video_analysis`, `get_job` and `list_models`. The writing steps appear only where `video_analysis_prompts` is listed. | "turn this video into a prompt", "what camera moves are used", "write a new prompt in the same style" |
| `video-editor-agent` | **Nodaro Cloud only, for a connection granted the [editor scopes](./tools.md#editor-session-tools).** Editing a video together with a person in their own editor tab: get the files in (by their Media id), open a session they connect to, declare a crew, read and show before editing, edit in small batches by id, look first after an unclear outcome, run the editor's Edit with AI only with the person's own allowance, carry on from a project or one of its versions, check, then report. It states no prices: the person sees a run's total in its quote and allows it in the editor. It is listed only where `open_editor_session`, `get_editor_session` and `editor_get_timeline` are, and each part (crew, runs, projects, uploads, edits) only where its tools are: it follows the deployment's editor switches and the connection's scopes | "edit my video in the editor", "edit these files into a video", "cut my footage", "work in my video editor", and similar |
| `video-explainer` | A narrated, non-photoreal animated explainer video: one style-locked visual key, N narration blocks each rendered as a silent clip, one consistent voice, finished via `assemble_narrated_video` | "explainer video", "animated explainer", "narrated explainer", "how-it-works video", "concept video", and similar |

**`video-explainer`'s first question is method, not settings.** Before asking about
duration, narration language, mascot, or aspect ratio, the recipe's Phase 0 asks the user
to choose between this animated-footage path (~495cr per 10-second block ≈ 2970cr/min of
video, illustrated scenes) and the motion-graphics alternative (`start_video_director` /
`create_explainer` — typography + shapes, a fixed ~187cr total via `create_explainer` (~220cr when the speech model returns no word timings) or
~121cr driving the pipeline manually). If the user picks motion graphics, the recipe stops
and hands off to `start_video_director` instead of continuing. If the user already stated
a style, the question is skipped.

See [Video Director](./video-director.md) and [Shot Sequence](./shot-sequence.md) for a
related but distinct family — those tools *execute* a narrated-video pipeline server-side
in one call; `video-explainer` is a *recipe* the LLM follows itself, tool call by tool
call, giving it control over every intermediate asset (style key, individual clips, voice
takes) along the way.

## Video understanding and recreation

Call `get_recipe({"recipe":"video-understanding"})` when available. Start with
what the person wants to do with the footage.

| Request | How to respond |
|---|---|
| “How does the camera move at the reveal?” | Answer from the analysis with source times. |
| “Compare the lighting in these videos.” | Reuse each analysis and compare the same features. |
| “Write a new prompt for a bike ad in this style.” | Write an original prompt using the visual and sound cues. Skip the paid writer. |
| “Turn this video into prompts.” | Use the guided recreation flow and [dedicated writer](tools.md#video_analysis_prompts). |
| “Recreate this, but write the prompt yourself.” | Follow the explicit instruction and skip the writer. |

When the goal is unclear, ask which outcome the person wants. Reuse a completed
analysis for follow-ups. For a fresh analysis ask about Smart or Lite. Combine
that with any unanswered recreation questions in one message, as shown below.

> Should I use the whole video or selected time ranges? Keep the length or
> shorten or extend it to a specific duration? Use full descriptions or
> character, location or object references? Split clips automatically or
> cap each at a maximum length? Anything to preserve or change?

Quote new analysis against the entire source and writing against the selected
source length. Confirm the charges before starting. For questions and original
ideas, skip the recreation questions and writer charge. These are agent
instructions. Clients can still call either tool independently.

## Authoring a new recipe

Recipes live on disk under `backend/skills/recipes/<name>/`, loaded at runtime (the
catalog is read once at server startup) — no database, no deploy-time registration beyond
adding the folder.

Cloud installs may list additional recipes provided by private plugins; they load the same way.

**Folder layout:**

```
backend/skills/recipes/<name>/
  RECIPE.md              # required — frontmatter + instruction body
  references/            # optional — any files loadable via the `file` param
    prompts.md
    ...
```

**`RECIPE.md` format** — a `---`-fenced YAML frontmatter block followed by the markdown
instruction body:

```markdown
---
name: video-explainer
description: Narrated non-photoreal animated explainer video on Nodaro — style-key lock, per-block clips, one voice, audio-led assembly
triggers: ["explainer video", "explain X in a video", "animated explainer", "narrated explainer"]
version: 1
---

# Video Explainer

You are producing ONE narrated, non-photoreal animated explainer video. ...
```

Trigger phrases must not contain commas — the frontmatter parser splits the `triggers`
array on `,`, so a comma inside a single phrase silently breaks it into two trigger
entries.

The **folder name** is what callers pass as `recipe` (e.g. `recipe: "video-explainer"`
loads `backend/skills/recipes/video-explainer/RECIPE.md`) — it must be kebab-case
(lowercase letters, digits, hyphens only), enforced both when the catalog walks the
directory and when a caller's `recipe` argument is resolved to a path. This alone blocks
path-traversal attempts before any disk read.

**Frontmatter fields:**

| Field | Required | Notes |
|-------|----------|-------|
| `name` | Yes | Should match the folder name — it's what the catalog listing shows, and the folder name is what actually resolves a `get_recipe(recipe: ...)` call. The two are not cross-validated at runtime, so a mismatch here means the catalog advertises a name that doesn't load. |
| `description` | Yes | One line, shown in the no-argument catalog listing. |
| `triggers` | Yes | A `["...", "..."]` array of phrases a user might say that should surface this recipe. Shown in the catalog listing so an LLM can match user intent to a recipe before calling `get_recipe(recipe: ...)`. |
| `version` | No | Integer. Bump when you materially change the instructions, so an LLM following a stale cached copy of the body can self-check via a version reference inside the recipe text. |
| `needs` | No | Tool names, separated by spaces: the recipe is served only to a session that lists every one of them (see below). |

A recipe missing any of `name` / `description` / `triggers`, or missing the frontmatter
fence entirely, fails to parse and is **skipped from the catalog** (it does not crash the
whole catalog load — one malformed recipe folder never takes down discovery for the
others). `get_recipe(recipe: "<name>")` for a folder that exists but fails to parse
returns the same "No recipe '`<name>`'" error as a name that doesn't exist at all, with
the list of valid recipe names.

**The instruction body** (everything after the closing `---`) is returned verbatim as the
tool's response text when a client calls `get_recipe(recipe: "<name>")` — write it as a
direct, imperative brief to the LLM that will execute it: hard rules first, then the
phased flow, citing exact tool names and parameter shapes it should call. See
`backend/skills/recipes/video-explainer/RECIPE.md` for the reference example (hard rules →
phased pipeline → a parameter table for the finishing tool call).

**Reference files** (optional `references/` subfolder) are for supplementary material you
don't want inlined into the main body on every load — e.g. a longer prompt-template guide.
Load them explicitly with `file`, e.g.
`get_recipe(recipe: "video-explainer", file: "references/prompts.md")`. Paths are resolved
relative to the recipe's own folder and validated to never escape it (no `../` traversal
outside the recipe directory) — a recipe can only serve files bundled inside its own
folder.

**A recipe that teaches tools only some sessions list.** A connection lists only the tools
its edition, its scopes, the deployment's switches and the deployment's offer give it. A
recipe that teaches such tools names them, and is then served by what the session lists —
never by a second list of scopes or switches:

- `needs: tool_a tool_b` in the frontmatter (tool names, separated by spaces): the recipe is
  listed, and loadable by name (its body and every file), only for a session that lists
  every one of them. For any other session it is exactly as unknown as a name no recipe
  has.
- In the body or a reference file, a block between a line `<!-- needs: tool_a tool_b -->`
  and a line `<!-- end needs -->` is served only where every tool it names is listed.
  Blocks nest, and the two marker lines are never served. Put each marker on a line of its
  own: a marker anywhere else, or one left open, makes the text unservable, and the recipe
  tests fail it.
- A reference file wrapped whole in a block is not there at all for a session that lacks its
  tools (`get_recipe` answers "No file").
- Every tool a block's text names must be one of the tools it (or a block around it, or the
  recipe's `needs`) names, so no session is taught a tool it cannot call. A recipe with no
  marker is served byte for byte as it is written.

**Testing a new recipe:** call `get_recipe()` with no argument and confirm your entry
appears in the catalog listing; then `get_recipe(recipe: "<name>")` and confirm the body
matches what you authored; then, for any reference file, `get_recipe(recipe: "<name>",
file: "<path>")`.

## Related

- [MCP Tools Reference](./tools.md#get_recipe) — the tool's scope, input schema, and
  response shape
- [Video Director](./video-director.md) — one-shot server-executed narrated-video tools
  (`create_explainer`, `create_launch_video`) — a different way to reach a similar outcome
- [Shot Sequence](./shot-sequence.md) — the underlying voiceover-paced motion-graphics
  pipeline
