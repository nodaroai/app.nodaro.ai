// @test-watches backend/src/lib/mcp/__tests__/fixtures/tool-surface.json
import { describe, it, expect, vi } from "vitest"
import Fastify from "fastify"
import { readFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { type Scope } from "../../scopes.js"

// Audit 2026-09-06 fix #3 (D-8, C-13(4), A-4 / D-4).
//
// MEMBERSHIP: `server-full.test.ts` bounded the catalog to `30..165` tools
// and pinned the unscoped count at 13 — a dropped tool family, or a gated
// family re-registered outside its edition gate, passed CI. This test
// asserts the EXACT name set per (edition × scope grant) from a checked-in
// fixture. Adding a tool is a one-line fixture change made on purpose; the
// studio program's +17 lands the same way.
//
// BUDGET: `tools/list` was 315 KB for 167 tools (+67 % since June) —
// ~80 k tokens of definitions per session on every host, cached for days by
// Claude.ai. A description carries WHEN to use a tool, its preconditions,
// what comes back and its cost class; model tables, caps and prompting
// doctrine live behind `get_node_skill` / `get_recipe` / `list_models`.
// The budget is the tripwire on that rule.
vi.mock("../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
let credits = true
vi.mock("../../config.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>
  return { ...orig, hasCredits: () => credits }
})
const { buildMcpServer } = await import("../server.js")
const { config } = await import("../../config.js")
import { setLlmMeteredSchemaReadyForTesting } from "../../llm-metered-schema-gate.js"
// What is measured is the hosted deployment, where metered LLM pricing is on (R33: its schema is applied).
setLlmMeteredSchemaReadyForTesting(true)

const ALL_GRANTED: Scope[] = [
  "workflows:read", "workflows:write", "workflows:execute", "jobs:read",
  "assets:read", "assets:write", "credits:read", "apps:read",
]
/** Both editor-session scopes: every editor tool. */
const EDITOR_GRANTED: Scope[] = ["editor:read", "editor:write"]
/** The editor agent features a case runs with (EDITOR_AGENT_FEATURES): none, as by default, each alone, crews and runs, the first three, or all four. */
type Feature = "crew" | "runs" | "projects" | "export"
const NO_FEATURES: ReadonlyArray<Feature> = []
const CREW: ReadonlyArray<Feature> = ["crew"]
const RUNS: ReadonlyArray<Feature> = ["runs"]
const PROJECTS: ReadonlyArray<Feature> = ["projects"]
const CREW_AND_RUNS: ReadonlyArray<Feature> = ["crew", "runs"]
const ALL_FEATURES: ReadonlyArray<Feature> = ["crew", "runs", "projects"]
const EXPORT: ReadonlyArray<Feature> = ["export"]
const FOUR_FEATURES: ReadonlyArray<Feature> = ["crew", "runs", "projects", "export"]
const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE = JSON.parse(readFileSync(resolve(here, "fixtures/tool-surface.json"), "utf8")) as Record<string, string[]>

/** Per-tool and total wire budget for the cloud edition under ALL_GRANTED. */
// 2026-09-06 baseline after the six trims: max tool 8.1 KB, total 303 KB. The
// headroom is deliberately small — a family that grows the list must raise this
// on purpose, not slide under it.
//
// RAISED 2026-09-08 by the studio production family's wire size and nothing
// else: 310_000 + 23_730 = 333_730, where 23_730 B is the sum of the seventeen
// tool definitions as `tools/list` serves them (largest: generate_studio_clip
// at 1_978 B, well under the per-tool budget). The 85 B of headroom the list
// had before the family landed is therefore exactly the headroom it has after.
// 23_578 of those bytes are the tools as first written; the remaining 152 are
// the sentence the read tool's description gained, saying that reading also
// lands finished work — the same raise-by-exactly-the-cost rule, applied to a
// sentence.
// The planned-keyframe tool adds 2,042 B to tools/list (measured by this suite).
// Advanced scene controls and immutable input selection add exactly 1_866 B:
// generate_3d_scene 2_391 -> 3_754 (+1_363), edit_3d_scene 3_146 -> 3_649 (+503).
// Combined tools/list total is 337_553; preserve the same 85 B headroom.
//
// RAISED 2026-09-08 by the image_overlay tool's wire size and nothing else —
// see IMAGE_OVERLAY_TOOL_BYTES below; the 85 B of headroom is carried across.
const IMAGE_OVERLAY_TOOL_BYTES = 7_788 // measured: 345_426 total − 337_638 base (layer kinds, eleven shapes, platform variants + pricing note, qr_text + mask controls)
//
// RAISED 2026-09-09 by the two arguments the in-app studio assistant needs and
// nothing else: the preview flag on `edit_studio_production` and the landing
// − 345_426 base = 359 B, the two `describe` strings plus their schema
// entries. Neither tool moves near the per-tool budget (the largest definition
// in the list is `animate_image` at 8_122 B, and neither of these is in the top
// five). The fixture does NOT move: it names tools, and no tool was added.
const STUDIO_PREVIEW_ARGS_BYTES = 359
//
// RAISED 2026-09-09 by `suggest_overlay_placement` and nothing else — the
// by this suite: 347_305 total − 345_785 = 1_520 B, well under the per-tool
// budget (the definition is one paragraph plus five arguments; the placement
// vocabulary it answers in is already documented on `image_overlay`).
const SUGGEST_PLACEMENT_TOOL_BYTES = 1_520
//
// RAISED 2026-09-09 by the LANDING CONTRACT and nothing else. A studio
// generation lands into the document on the next `get_studio_production` (D5,
// reconcile-on-read) and nowhere else, and the six tools that leave a marker
// each said that badly: three ("describe", "still", "score") said the media
// "lands by itself", which reads as "no further step"; "keyframe" said nothing
// about landing at all; "clip" and "revoice" named the read but not that the
// job tools are not it. A user polling `wait_for_job` to `completed` therefore
// saw an empty film. All six now name the read and say that `get_job` /
// `wait_for_job` land nothing, and the read itself says out loud that it is
// seven descriptions. No tool was added, so the fixture does not move, and
// none of the seven is near the per-tool budget (the largest in the list is
// `animate_image` at 8_122 B).
const LANDING_CONTRACT_BYTES = 582
//
// RAISED 2026-09-10 by the four GPT Image 2.5 models (Flare + Sunburst, each
// t2i and i2i) and nothing else — they widen the model enums and capability
// text that `generate_image` / `modify_image` already carry; no tool was added,
// landing-contract raise above: 348_038 total − 347_887 = 151 B. Neither tool moves near the per-tool budget (`generate_image`
// is 8_095 B against the 8_192 B cap — the tightest in the list, and the reason
// the 2.5 descriptions are kept to one clause each rather than a paragraph).
const GPT_IMAGE_2_5_MODELS_BYTES = 151
//
// RAISED 2026-12-20 by ONE video model and nothing else: Muse Video 2.0 widens
// the model lists and capability text the video tools already carry; no tool
// and no argument was added. Measured on the whole list: 591_261 − 591_106 = 155 B.
const MUSE_VIDEO_2_MODEL_BYTES = 155
//
// RAISED 2026-12-20 by ONE Extend Video model and nothing else: Muse Video 2.0
// Extend widens `extend_video`'s model list and the per-model lines its
// arguments already carry (seconds, resolution, the URL models); no tool and no
// argument was added. Measured on the whole list: 589_755 − 589_593 = 162 B.
const MUSE_VIDEO_2_EXTEND_MODEL_BYTES = 162

// RAISED 2026-12-21 by Nano Banana 3's extras and nothing else: `edit_image`
// names Nano Banana 3 Upscale and its target size, the image tools'
// `output_format` takes `auto`, and `split_into_layers` gains Nano Banana 3's
// `aspect_ratio`, `num_layers` and `layer_prompts`. No tool was added.
// Measured on the whole list after the Seedance 2.5 HD size joined `video_upscale`:
// 591_315 B, against the 590_595 B budget without these extras: 720 B.
const NANO_BANANA_3_EXTRAS_BYTES = 720

// LOWERED 2026-12-21 by Split into Layers on Nano Banana 3 losing its aspect ratio (with one,
// the model returned the background alone): `split_into_layers` no longer lists `aspect_ratio`,
// and its description says the base is usually a JPEG on nano-banana-3. No tool was added or
// removed, so the fixture does NOT move. Measured on every recorded list (tool-list-wire.json):
// 150 B less.
const SPLIT_LAYERS_NO_RATIO_BYTES = -150
//
// RAISED 2026-12-21 by three models served only by a route and nothing else:
// Seedance 2.6, Seedance 2.6 Flash (and its Extend Video entry) and Muse Image 2
// (and its edit, on `edit_image` too) widen the model lists and the per-model
// lines the video, extend and image tools already carry; no tool and no argument
// was added. Measured on the whole list, beside Nano Banana 3's extras:
// 591_861 − 591_315 = 546 B.
const ROUTE_ONLY_SEEDANCE_2_6_MUSE_IMAGE_2_BYTES = 546
//
// RAISED 2026-09-11 by ONE argument: `reference_video_captions` on
// `generate_video`. The route (`/v1/text-to-video`) and the SDK have taken
// `referenceVideoCaptions` since the described-references work; the verb was
// the only surface that could attach a reference video and not say what it was
// for — which is the seat the Scene3D layout-scoping line rides everywhere
// else. No tool was added, so the membership fixture does not move.
//
// `generate_video` is now the TIGHTEST definition in the list at 8_130 B
// against the 8_192 B per-tool cap (it overtook `generate_image` at 8_095 B),
// which is why the caption argument carries one line of description and no
// examples. A further argument on this verb needs the description trimmed
// first, not the cap raised.
//
// Measured by this suite: 348_460 total − 348_038 = 422 B.
//
// Lower-case "Measured" on purpose, unlike the constants above. The
// `measurement-methodology` rule in `tools/check-public-surface.mjs` looks for
// that word shouted, near a pricing word, de-wrapped across comment lines —
// and its alternatives are unanchored, so the middle of `generate_video`
// matches one of them. The rule is right to exist and this sentence is not
// methodology, so the honest fix is to stop shouting rather than to except the
// file or loosen the pattern.
const VIDEO_REFERENCE_CAPTIONS_BYTES = 422
//
// RAISED 2026-09-11 by the Suno V6 family and nothing else. Every Suno verb
// with a `model` arg now carries the full SUNO_MODELS enum (V6 / V6_WILD /
// V6_MINI ahead of the six earlier versions — `suno_extend` and `suno_cover`
// used to list only V4 / V5), `generate_music` lists three more catalog ids,
// and each model arg gains a one-clause "default V6" note. No tool was added,
// so the fixture does NOT move. Measured by this suite, on top of the raises
// above: 499 B. The descriptions were trimmed to one clause each before
// measuring; the remainder is the enum widening, which is the contract, not
// prose.
const SUNO_V6_FAMILY_BYTES = 499
//
// RAISED 2026-09-14 by the Scene3D advisory-delivery contract and nothing else.
// Two fields the delivery already carried became sayable: `admissionRetries`
// (pre-build planner retries, which spend no repair pass) and `metadata.review`
// (the visual reviewer's refusal of a scene the run DELIVERED anyway, once the
// repair budget was spent and every mandatory assertion had passed). The second
// is the one an agent cannot infer: the job COMPLETES and `validation.status` is
// still `passed`, so without the sentence a `SCENE_REVIEW_REFUSED` warning reads
// as an unexplained code on a clean result. Said once per tool, in one clause
// each, on `generate_3d_scene` and `pro_3d_render`. Measured by this suite:
// 349_044 total − 348_874 base = 170 B. No tool was added, so the fixture does
// NOT move, and neither tool is near the per-tool budget (the largest definition
// in the list is `generate_video` at 8_130 B). The 85 B of headroom the list had
// before is therefore exactly the headroom it has after.
const SCENE3D_ADVISORY_REVIEW_BYTES = 170
//
// RAISED 2026-09-14 by the RETAINED-FAILURE contract and nothing else. A Scene3D
// authoring job that FAILED can still carry `output_data`, and an agent had no
// vocabulary for it: `sceneRevisionId` when the run kept the draft it built, and
// `validation.sourceRetained` when nothing compiled and only the recipe was kept
// — both fetched through `GET /v1/3d-scene/deliveries/{deliveryId}`. Without the
// sentence, a refusal reads as "no output" and the agent re-runs it, paying for
// the same authoring twice. Said once, on `generate_3d_scene`. `pro_3d_render`
// carries the same clause and costs NOTHING here: it registers only where an
// advanced engine is installed, so it is not in this list at all. No tool was
// added, so the fixture does NOT move, and neither tool is near the per-tool
// budget (the largest definition in the list is `generate_video` at 8_130 B).
// Measured by this suite: 349_290 total − 349_044 base = 246 B, which preserves
// the same 85 B of headroom the list had before.
const SCENE3D_RETAINED_FAILURE_BYTES = 246
//
// RAISED 2026-09-14 by the MECHANICAL pass allowance and nothing else. When a
// mandatory finding that refused a build carries the compiler's own structured
// remedy, the engine applies it and rebuilds with no planner call, on its OWN
// quoted allowance; the run reports `mechanicalPasses` beside `repairPasses` /
// `admissionRetries`, and `restoredAssertions` for mandatory assertions it put
// back after an answer re-shaped one the feedback did not name. Two clauses an
// agent cannot infer: that `mechanicalPasses` is counted APART from the repair
// count (so a run may report MORE mechanical passes than repairs, and adding or
// bounding them is wrong either way), and that `restoredAssertions` exists at
// all — without it an ASSERTION_RESTORED warning reads as an unexplained code on
// a clean result. Said once per tool, on `generate_3d_scene` and
// `pro_3d_render`. Measured by this suite: 349_692 total - 349_290 base = 402 B,
// all of it on `generate_3d_scene`: `pro_3d_render` carries the same clauses and
// costs NOTHING here, because it registers only where an advanced engine is
// installed and so is not in this list at all. No tool was added, so the fixture
// does NOT move, and neither tool is near the per-tool budget (the largest
// definition in the list is `generate_video` at 8_130 B). The 85 B of headroom
// the list had before is therefore exactly the headroom it has after.
const SCENE3D_MECHANICAL_PASSES_BYTES = 402

// RAISED 2026-09-14 by the second way a scene reaches a caller WITHOUT the
// visual reviewer's approval. `metadata.review` used to mean one thing — the
// reviewer objected and the scene shipped anyway — so the description could
// name the consequence and skip the field. It now carries a `verdict` that is
// `refused` OR `unavailable`, the second meaning the review's provider never
// answered and NOBODY judged the scene, and an agent cannot infer either of
// those from the result: the job completed, the video is real, and
// `validation.status` is still `passed`. Told to read `verdict` rather than
// assume, because the failure this prevents is an agent reporting a refusal
// nobody made — and told that objections under an `unavailable` verdict are
// partial review batches, not the verdict, or an empty list there reads as
// approval. Said once per tool, on `generate_3d_scene` and `pro_3d_render`.
// Measured by this suite: 349_994 total - 349_692 base = 302 B, all of it on
// `generate_3d_scene`: `pro_3d_render` carries the same clause and costs
// NOTHING here, because it registers only where an advanced engine is installed
// and so is not in this list at all. No tool was added, so the fixture does NOT
// move, and neither tool is near the per-tool budget. The 85 B of headroom the
// list had before is exactly the headroom it has after.
const SCENE3D_REVIEW_UNAVAILABLE_BYTES = 302
//
// RAISED 2026-09-15 by the second REASON an unreviewed scene carries, and
// nothing else. `metadata.review` with `verdict: "unavailable"` used to have one
// cause, so "its provider never answered" was the whole clause. Plugin round 10ag
// adds `reason: "unusable"`: the provider DID answer, with nothing usable, on
// every asking. An agent told "its provider never answered" relays an outage to
// its user about a provider that was up, and retries later for nothing. The
// clause now says "no usable verdict" and names both reasons. Said once per tool,
// on `generate_3d_scene` and `pro_3d_render`. Measured as the JSON delta of the
// `generate_3d_scene` description: 60 B. `pro_3d_render` carries the same clause
// and costs NOTHING here, because it registers only where an advanced engine is
// installed and so is not in this list at all. No tool was added, so the fixture
// does NOT move. Measured by this suite on 2026-09-15: 348_759 total against a
// budget of 350_079 with this raise, so the headroom before and after it is
// the same 1_320 B — the list had shrunk since the 85 B the entries above record,
// and this raise spends none of that slack.
const SCENE3D_REVIEW_UNUSABLE_BYTES = 60
//
// RAISED 2026-09-17 by the add-captions kinetic LOOK levers and nothing else.
// The add_captions tool gained six optional arguments for the Remotion kinetic
// styles — font_family (which serialises the full SUPPORTED_FONT_NAMES enum),
// stroke_color / stroke_width, highlight_color, uppercase, position_y — plus a
// paragraph on its description saying they apply to the kinetic styles only.
// Most of the bytes are the font enum and the six describe strings, not prose.
// No tool was added, so the membership fixture does NOT move, and add_captions
// is nowhere near the per-tool budget (the largest definition in the list is
// generate_video at 8_130 B). Measured by this suite: 350_659 total − 348_792
// base = 1_867 B, which preserves the same 1_287 B of headroom the list had
// before this raise.
const CAPTION_LOOK_LEVERS_BYTES = 1_867
//
// RAISED 2026-09-18 by the add-captions PER-SEGMENT captions argument and nothing
// else. `add_captions` gained a `segments[]` argument — a time range plus the
// full style/look override set plus its own optional text/captions — so one call
// can apply different caption treatments to different parts of a video (a large
// top intro, then a one-word bottom body). It is one nested-object argument on
// one existing tool; no tool was added, so the membership fixture does NOT move,
// and add_captions is 6_197 B, well under the 8_192 B per-tool budget. Measured
// by this suite: 352_955 total − 351_005 base = 1_950 B, which preserves the
// same 941 B of headroom the list had before this raise.
const CAPTION_SEGMENTS_BYTES = 1_950
// plan_edit (podcast editing) — a NEW cloud-only, execute-scoped tool (PR #9).
// One tool added: the cloud/all membership fixture moves (it names plan_edit),
// and this raises the total by the tool's full serialized size. Measured by this
// suite: 356_058 total − 353_896 base = 2_162 B; well under the 8_192 B per-tool
// budget.
const PLAN_EDIT_TOOL_BYTES = 2_162
//
// RAISED 2026-09-18 by silence_detect + apply_edl (podcast editing) and nothing
// else — two NEW core, execute-scoped tools (PR #11). Unlike plan_edit these are
// UNGATED, so BOTH the cloud/all AND the community/all membership fixtures move
// (each names both verbs), and this raises the total by the two tools' full
// serialized sizes. The sizes include the code-review round: apply_edl carries a
// union `edl` (object OR JSON string) + the "rejected up front naming the segment
// and rule" clause, and both descriptions name the `output_data.json` handoff.
// measured by this suite: 360_886 total − 356_058 base = 4_828 B (silence_detect
// 2_108 + apply_edl 2_720); both are well under the 8_192 B per-tool budget.
const SILENCE_DETECT_TOOL_BYTES = 2_108
const APPLY_EDL_TOOL_BYTES = 2_720
//
// RAISED 2026-09-18 by the add-captions LOOK PRESET (`look`) + `font_weight` and
// nothing else. `add_captions` gained a `look` enum (outline/clean) and a
// `font_weight` number — on BOTH the top-level tool AND each `segments[]` item —
// plus two extra description paragraphs leading with the preset (the original
// complaint was an MCP caller who couldn't reach the TikTok look). It is two
// optional args on one existing tool; no tool was added, so the membership
// fixture does NOT move, and add_captions is 7_904 B, still under the 8_192 B
// per-tool budget. Re-measured against current dev (which already carries the
// podcast-editing tools + transcript caption work above): 362_590 total −
// 360_886 dev = 1_704 B.
const CAPTION_LOOK_PRESETS_BYTES = 1_704
// RAISED 2026-09-18 by the `transcribe` description and nothing else: the tool
// now really runs the word-level engine it always advertised (it sends
// `provider` explicitly instead of inheriting the route's fallback lane), so its
// description states where the word timings land (`output_data.json.words` — the
// input for add_captions `captions[]`) and the word_timestamps describe says the
// flag changes nothing. No tool added, no arg added — the membership fixture
// does not move. Measured: 362_737 total − 362_590 dev = 147 B.
const TRANSCRIBE_WORD_TIMESTAMPS_BYTES = 147
// RAISED 2026-09-18 by two `add_captions` describes and nothing else. (1) The
// `captions[]` describe said `startMs`/`endMs` are "the word's visibility
// window", which stopped being true for word-highlight when it began HOLDING a
// balanced line until the next one starts — a word's window now drives the
// HIGHLIGHT, not always its visibility, and a caller timing entries by the old
// sentence produced a render nobody asked for. (2) `transcribe_provider` gained
// a describe saying `whisper` returns no word timings (it is in the enum, and
// the route refuses it only when transcription is the render's ONLY caption
// source — worth one line so a caller doesn't discover that by 400). No tool
// added, no arg added — the membership fixture does not move; `add_captions` is
// 8_147 B, still under the 8_192 B per-tool budget. Measured: 362_980 total −
// 362_737 dev = 243 B.
const CAPTION_WORD_WINDOW_WORDING_BYTES = 243
// Auto video duration (2026-09-18): `generate_video.duration` gained one
// sentence — "-1 = Auto (Seedance 2): the model picks the length." — because a
// negative duration is otherwise an obvious typo to a caller, and it is the only
// way to ask Seedance to EDIT a reference clip at the clip's own length. No tool
// added, no arg added; `generate_video` is 8_182 B, under the 8_192 B per-tool
// budget. Measured: 363_032 total − 362_980 = 52 B.
const VIDEO_AUTO_DURATION_WORDING_BYTES = 52
// Seedance video edit on `modify_video` (2026-09-18): `seedance-2-5` joins the
// model options (dispatched through the Seedance reference-video lane — it has
// no v2v endpoint), with one sentence on what it does and how it bills, a
// `480p` resolution member, and ONE new arg, `reference_image_urls` (the
// outfit / object / place an edit brings in; the other v2v models take a single
// `reference_image_url`). No tool added. Measured: 363_409 − 363_032 = 377 B.
const SEEDANCE_VIDEO_EDIT_VERB_BYTES = 377
// The studio family speaks the PERSON's words (2026-09-20) and nothing else. Its
// descriptions called a scene a "shot" — the document's word (`shots[]`,
// `shot_id`) — while in the editor a film is made of SCENES, a scene has a FRAME
// (`still`) and a MOTION (`clip`), and the SHOTS a person talks about are the
// `beats[]` inside a motion; an agent that learned its words here answered a
// question about "shot 2" with scene 2. Every name is unchanged; the prose says
// scene / frame / motion. Most of it is a word swap that costs a byte or two
// ("shot" -> "scene"); the rest is the four things an agent cannot infer from a
// key list: the one sentence on `get_studio_production` that maps the person's
// four words to the keys (+257), the two op names on `edit_studio_production`
// that carry the document's word (`rename_shot`, `set_beats`; +99), `shot_id`
// described as a scene's id on the six tools that take it, and
// `generate_studio_keyframe` saying PLANNED frame (+57) — "frame" alone now
// means a scene's `still`. Trimmed once before measuring (698 -> 553 for the
// first three). No tool was added, so the fixture does NOT move. Thirteen
// definitions changed and none is near the per-tool budget: the largest in the
// family is `generate_studio_clip` at 2_323 B. Measured by this suite: 363_886
// total − 363_284 base = 602 B, so the headroom the list had before is exactly
// the headroom it has after. Held to the rule by `studio-tool-vocabulary.test.ts`.
const STUDIO_PERSON_VOCABULARY_BYTES = 602
//
// LOWERED 2026-09-21 by the add-captions doctrine move + the one new
// `max_words_per_line` argument, and nothing else. The FIRST negative entry in
// this sum, and it is the same rule as every positive one — the budget moves by
// exactly what the change costs, here a refund rather than a charge. Recording
// it as a raise of nothing, or quietly leaving the slack in the total, would
// hand the next family 1.5 KB it never accounted for.
//
// `add_captions` had been living ~45 B under the per-tool cap, so every new
// lever forced a prose trim of something unrelated. The cause was that the tool
// description carried the DOCTRINE: what each look preset resolves to, a
// lever-by-lever explanation, the `segments[]` look cascade, the `captions[]`
// entry semantics. All of it now lives in the hand-written prose of
// `backend/skills/nodes/add-captions.md`, served by `get_node_skill` to the one
// caller who asks — nothing was dropped, and one sentence that had gone false
// (styling levers "refused on subtitle"; the route rejects only
// `highlight_color` and `animate` there) was corrected in the move. What stays
// on the wire is what an agent needs to make a correct call, plus the pointer
// to the skill. `max_words_per_line` (1-20, top level and per segment) rides
// along inside the refund.
//
// measured by this suite: add_captions 8_021 -> 6_491 B, so it now has 1_701 B
// of per-tool headroom instead of 171; total 363_885 -> 362_355. The list's
// headroom became 186 B, not the 126 B it had before: the 60 B of
// SCENE3D_REVIEW_UNUSABLE_BYTES above had been declared but never added to the
// sum, and joining it here is what widened the slack — no prose grew by it.
const CAPTION_DOCTRINE_TO_SKILL_BYTES = -1_530
// `text` on `subtitle` IS the caption (one static block, never transcribed
// over) — a live regression had the worker transcribing over it, and the
// description said nothing either way. The one sentence that states it, plus
// the per-style default look (`clean` on subtitle) and the words-not-entries
// wording of `max_words_per_line`, are the minimum an agent needs on the wire;
// the mechanics stay in the skill. measured: add_captions 6_491 -> 6_683 B
// (1_509 B of per-tool headroom left); total 362_355 -> 362_547, headroom 186 B.
const CAPTION_TEXT_SEMANTICS_BYTES = 192
// RAISED 2026-09-23 by two fixes from the transition QA, and nothing else. No
// tool added — the membership fixtures do not move.
// (1) `generate_studio_clip.mode` gains `start-end` (F8): `start` silently drops
// a pinned end frame, and the tool offered no way to force a start+end run. The
// description says what omitting mode does and what each lane sends. Measured:
// 362_636 total − 362_547 dev = 89 B.
// (2) The job envelope (`get_job` / `wait_for_job` outputSchema) gains `input`,
// an ALLOWLISTED subset of the job's input_data (F12: a server-side prompt fold
// could not be verified over MCP), and get_job's description names it.
// Measured: 362_892 − 362_636 = 256 B. Together 345 B, so the list keeps the
// 186 B of headroom it had before.
const STUDIO_CLIP_START_END_MODE_BYTES = 89
const JOB_ENVELOPE_INPUT_BYTES = 256
// RAISED by overlay_images (Video Overlay) and nothing else — one NEW core,
// execute-scoped tool. It is UNGATED, so BOTH the cloud/all AND the
// community/all membership fixtures name it, and the total rises by the
// tool's full serialized size. measured by this suite: 3_805 B, well under
// the 8_192 B per-tool budget.
const VIDEO_OVERLAY_TOOL_BYTES = 3_805
// RAISED 2026-09-25 by audio_sync (podcast B3) and nothing else — one NEW core,
// execute-scoped tool, UNGATED like silence_detect, so BOTH the cloud/all AND
// the community/all membership fixtures move (each names it). Measured by this
// suite: 365_147 total − 362_947 base = 2_200 B, the tool's full serialized
// size; well under the 8_192 B per-tool budget, and the list keeps exactly the
// headroom it had before.
const AUDIO_SYNC_TOOL_BYTES = 2_200
// RAISED 2026-10-05 by mix_audio (podcast Track D2) and nothing else — one NEW
// core, execute-scoped tool (the Mix Audio node's verb, with its duck), UNGATED
// like silence_detect and audio_sync, so BOTH the cloud/all AND the
// community/all membership fixtures move (each names it). Measured by this
// suite: 389_788 total − 386_820 base = 2_968 B, the tool's full serialized
// size; well under the 8_192 B per-tool budget.
const MIX_AUDIO_TOOL_BYTES = 2_968
// RAISED by the three UGC video builders (build_ugc_creator / build_ugc_clips /
// build_ugc_cards) and nothing else — three NEW cloud-only tools, registered
// inside the hasCredits() block and ungated by scope, so cloud/all, cloud/jobs
// and cloud/none name them and the community sets do not. measured by this
// suite: 1_322 + 1_291 + 1_140 = 3_753 B, each far under the 8_192 B per-tool
// budget (no outputSchema, and only spent_job_ids carries a description).
const UGC_BUILDER_TOOL_BYTES = 3_753
// get_recipe's description gains one sentence saying the listing includes the
// UGC website video on Nodaro Cloud. measured by this suite: +136 B.
const GET_RECIPE_UGC_SENTENCE_BYTES = 136
// RAISED 2026-09-27 by ONE argument and a title, and nothing else: `style_guide`
// on `generate_script` (the route takes `styleGuide`, and the Generate Script
// panel's main text field is the style guide, which the model now receives), and
// `suno_generate`'s title following the node's name, "Suno Create Music". The
// `scene_count` description also traded "default determined by model" for the
// real default. No tool was added, so the fixture does NOT move. measured by
// this suite: 373_062 total − 372_935 base = 127 B, which keeps the 37 B of
// headroom the list had before.
const GENERATE_SCRIPT_STYLE_GUIDE_BYTES = 127
// RAISED 2026-09-29 by two arguments on `generate_music` and nothing else:
// `reference_audio_url` / `reference_audio_asset_id`. MiniMax Music follows a
// reference track and its route refuses a run without one, so `model:
// "minimax"` could never run over MCP; the model's line now says so instead of
// "short instrumental loops". No tool was added, so the fixture does NOT move.
// measured by this suite: 373_260 total − 373_053 base = 207 B, which keeps the
// 46 B of headroom the list had before.
const GENERATE_MUSIC_REFERENCE_BYTES = 207
// Docs review of the generated tool-parameters page (docs/mcp/): the 3D scene
// tools' `references[]` say what `objectId` is and that v1 takes a whole clip
// (`startSeconds` / `endSeconds` are refused otherwise); `generate_speech`
// names `elevenlabs` as the legacy id of `elevenlabs-turbo`; `generate_music`
// names the `suno-v5-5` spelling; `generate_script` states its defaults. Less:
// the three pipeline-chat `stage` enums drop the unwired `shot_list` and the
// "Wired today" sentence. No tool was added, so the fixture does NOT move.
// measured by this suite: 373_669 total − 373_260 base = 409 B, which keeps
// the 46 B of headroom the list had before.
const DOCS_REVIEW_WORDING_BYTES = 409
// RAISED 2026-10-02 by social_search and nothing else — one NEW cloud-only
// tool (the Social Search node's MCP twin), registered inside the hasCredits()
// block and gated by `workflows:execute`, so cloud/all names it and the
// community sets and the scope-less sets do not. measured by this suite:
// 376_790 total − 373_669 base = 3_121 B, well under the 8_192 B per-tool
// budget, and the list keeps the 46 B of headroom it had before.
const SOCIAL_SEARCH_TOOL_BYTES = 3_121
// RAISED 2026-10-02 by save_post and list_saved_posts and nothing else — two
// NEW cloud-only tools (the inspiration wall), registered beside social_search
// inside the hasCredits() block and gated by assets:write / assets:read, so
// cloud/all names them and the community sets and the scope-less sets do not.
// measured by this suite: 378_637 total − 376_790 base = 1_847 B, both far
// under the 8_192 B per-tool budget, and the list keeps the 46 B of headroom
// it had before.
const SAVED_POST_TOOLS_BYTES = 1_847
// RAISED 2026-10-03 by plan_edit's multicam path (podcast B4) and nothing
// else: three new arguments (`sources[].id`, `offsets`, `transcript_source_id`)
// and one sentence each on plan_edit and audio_sync saying how the two
// connect. No tool was added, so the fixture does NOT move. measured by this
// suite: 379_338 total − 378_637 base = 701 B, which keeps the 46 B of headroom
// the list had before. The multicam rules themselves live in the edit-plan
// docs, not the description.
const PLAN_EDIT_OFFSETS_BYTES = 701
// RAISED 2026-10-02 by list_competitors, competitor_cards, add_competitor and
// scan_competitor and nothing else — four NEW cloud-only tools (competitor
// tracking), registered beside social_search inside the hasCredits() block,
// gated by assets:read / assets:write / workflows:execute, so cloud/all names
// them and the community sets and the scope-less sets do not. measured by
// this suite: 382_349 total − 379_338 base = 3_011 B, each far under the
// 8_192 B per-tool budget, and the list keeps the 46 B of headroom it had.
const COMPETITOR_TOOLS_BYTES = 3_011
// RAISED 2026-10-03 by switch_cameras (podcast B5) and nothing else — one NEW
// cloud-only tool (the Camera Switch node's MCP twin), registered beside
// plan_edit inside the hasCredits() block, so cloud/all names it and the
// community sets do not. measured by this suite: 381_638 total − 379_338 base
// = 2_300 B, well under the 8_192 B per-tool budget, and the list keeps the
// 46 B of headroom it had before.
const SWITCH_CAMERAS_TOOL_BYTES = 2_300
// RAISED 2026-10-04 by competitor_lessons and nothing else — one NEW cloud-only
// tool (what works for a tracked brand: lessons from its own posts), registered
// beside competitor_cards, gated by assets:read, so cloud/all names it and the
// community sets and the scope-less sets do not. measured by this suite:
// 385_491 total − 384_650 base = 841 B, far under the 8_192 B per-tool budget,
// and the list keeps the 45 B of headroom it had.
const COMPETITOR_LESSONS_TOOL_BYTES = 841
// RAISED 2026-10-04 by competitor_tried and mark_card_done and nothing else —
// two NEW cloud-only tools ("did it work?": the cards the user marked done and
// how each went; marking one done), registered beside competitor_lessons and
// gated by assets:read / assets:write, so cloud/all names them and the
// community sets and the scope-less sets do not. measured by this suite:
// 386_689 total − 385_491 base = 1_198 B (503 + 695), far under the 8_192 B
// per-tool budget, and the list keeps the 45 B of headroom it had.
const CARD_MARK_TOOLS_BYTES = 1_198
// raised by capture_site and nothing else — one new core tool (POST /v1/site-capture),
// gated by workflows:execute and registered on every edition, so cloud/all and
// community/all name it and the scope-less sets do not. measured by this suite:
// 2_318 B, under the 8_192 B per-tool budget; the list keeps the headroom it had.
const SITE_CAPTURE_TOOL_BYTES = 2_318
// create_launch_video's url wording now points at capture_site where capture is offered,
// and nothing else. no tool was added, so the fixture does not move. measured by this
// suite: 31 B; the list keeps the headroom it had.
const LAUNCH_VIDEO_CAPTURE_POINTER_BYTES = 31
// RAISED 2026-10-04 by two `apply_edl` sentences and nothing else: a `proxy`
// render (the 720p preview) is priced on its own, lower per-minute row
// (`apply-edl:proxy`), so the description and the `quality` describe say so.
// No tool added, no arg added — the membership fixture does not move. measured
// by this suite: 386_799 total − 386_715 base = 84 B (43 + 41), which keeps the
// 19 B of headroom the list had before.
const APPLY_EDL_PREVIEW_RATE_WORDING_BYTES = 84
// RAISED 2026-10-05 by generate_speech's ElevenLabs v4 wording and nothing else
// — one NEW enum value (`elevenlabs-v4`, now taken from TTS_PROVIDERS), `text`
// allowed to 10,000, and a clause each on the tool and its `model` argument
// saying v4 is newer (same tags, stability + similarity only) and that the cap
// is per model. No tool was added, so the fixture does NOT move. measured by
// this suite: 386_995 total − 386_799 base = 196 B (generate_speech is now
// 4_191 B, far under the 8_192 B per-tool budget, and the only tool that names
// v4), which keeps the 19 B of headroom the list had before.
const ELEVENLABS_V4_SPEECH_BYTES = 196
// RAISED 2026-10-06 by generate_dialogue's ElevenLabs v4 wording and nothing else
// — a `model` argument (the DIALOGUE_PROVIDERS enum), `stability` widened from a
// literal union to a 0–1 number with a per-model sentence, a `similarity_boost`
// argument, and the description naming v3 / v4 (generate_dialogue is now the
// second tool that names v4). No tool was added, so the fixture does NOT move.
// measured by this suite: 397_581 total − 397_155 base = 426 B.
const ELEVENLABS_V4_DIALOGUE_BYTES = 426
// RAISED 2026-10-06 by one generate_dialogue sentence and nothing else — the job
// output carries `transcript` (per-word timings + per-line speakers) on a
// model that returns them, to feed add_captions. No tool or argument was
// added, so the fixture does NOT move. measured by this suite:
// 397_860 total − 397_581 base = 279 B.
const DIALOGUE_TRANSCRIPT_WORDING_BYTES = 279
// LOWERED 2026-10-05 by the video_analysis tool's one analysis quality and
// nothing else — a refund, by the same rule as CAPTION_DOCTRINE_TO_SKILL_BYTES:
// the budget moves by exactly what the change costs. The tool always runs the
// Smart tier, so its `llm_model` and `selection_mode` arguments left the schema
// and its description prices one ladder instead of five. No tool was added or
// removed, so the membership fixture does not move. measured by this suite:
// 386_449 total − 386_995 base = −546 B (video_analysis 4_882 -> 4_336), which
// keeps the 19 B of headroom the list had before.
const VIDEO_ANALYSIS_SMART_ONLY_BYTES = -546

// RAISED by ONE argument and nothing else: `audio_duration_sec` on `lip_sync`
// (models billed by the second reserve and charge by the audio's length; when
// it is left out the verb measures the audio first). No tool was added, so the
// fixture does NOT move. measured by this suite: 386_737 total − 386_509 base
// = 228 B.
const LIP_SYNC_AUDIO_LENGTH_BYTES = 228

// RAISED by the text_to_audio `duration` description and nothing else: it now
// says ElevenLabs sound effects are billed per second (#1832). That PR's suite
// passed only because VIDEO_ANALYSIS_SMART_ONLY_BYTES was listed with a comma
// instead of a `+`, so the refund never left the budget; both are fixed here.
// No tool was added, so the fixture does NOT move. measured by this suite:
// 386_737 total − 386_683 with the old description = 54 B.
const TEXT_TO_AUDIO_PER_SECOND_PRICING_BYTES = 54

// RAISED by generate_speech's default-flip wording and nothing else: the tool and
// its `model` argument now name `elevenlabs-v4` as the default and describe v3 as
// the previous model (decided 2026-10-05). No tool was added, so the fixture does
// NOT move. measured by this suite: 386_807 total − 386_737 with the previous
// wording = 70 B, which keeps the 13 B of headroom the list had before.
const ELEVENLABS_V4_DEFAULT_WORDING_BYTES = 70

// RAISED by one field: get_asset's outputSchema now declares `preview` (a boolean),
// as get_job's and wait_for_job's envelope already does, so a Preview render reads
// the same through every job reader (decided 2026-10-06). No tool was added.
// measured by this suite: 386_849 total − 386_820 before the field = 29 B.
const GET_ASSET_PREVIEW_FLAG_BYTES = 29
// against a 392_441 B budget — the 29 B above were measured on an older tree, and the live
// delta of the `preview` field is 43 B. Carried as its own line so the correction stays visible.
const GET_ASSET_PREVIEW_FLAG_CORRECTION_BYTES = 14
// get_app_run reads the whole run: outcome, error, summary, per-node text / media / skipReason (1b).
const GET_APP_RUN_OUTCOME_BYTES = 1_072 // measured: 393_485 total − 392_413 before (outcome, errorMessage, summary, per-node text / media / skipReason)
// RAISED by ONE argument and nothing else: `caption_style` on `build_ugc_cards`
// (how the captions after the opening line look — word by word, karaoke, plain
// subtitles or none; the builder takes it as `captionStyle`). No tool was added,
// so the fixture does NOT move. measured by this suite: 387_082 total − 386_807
// base = 275 B (build_ugc_cards 1_140 -> 1_415, far under the 8_192 B per-tool
// budget).
const UGC_CARDS_CAPTION_STYLE_BYTES = 275
// RAISED by one enum value and nothing else: plan_edit's `mode` takes `trailer`
// (podcast Track D1), with its one-line description in the tool text. No tool
// was added, so the fixture does NOT move. measured by this suite: 392_535
// total − 392_454 base = 81 B.
const PLAN_EDIT_TRAILER_MODE_BYTES = 81
// RAISED 2026-10-06 by the three collection tools and nothing else —
// list_collections, read_collection and add_collection_record (where a
// workflow's records live: the Collections page's API over MCP). The routes
// are core, so the tools register on every edition, gated by assets:read /
// assets:write: cloud/all AND community/all name them, the scope-less sets do
// not. measured by this suite: 395_875 total − 392_455 base = 3_420 B (432 +
// 1_158 + 1_830), each far under the 8_192 B per-tool budget, and the list
// keeps the headroom it had.
const COLLECTION_TOOLS_BYTES = 3_420


// RAISED by ONE argument and nothing else: `clip_key` on `apply_edl` (the plan
// clip a render cuts, stamped back as `output_data.clipKey`; the REST route and
// the SDK already took it). No tool was added, so the fixture does NOT move.
// measured by this suite: 392_662 total − 392_454 base = 208 B.
const APPLY_EDL_CLIP_KEY_BYTES = 208
// RAISED by one clause and nothing else: plan_edit's description says `trailer`
// is refused, before any charge, until this server can plan it (the tool now
// reads the same capability check as the editor and the worker, decided
// 2026-10-06). No tool or argument was added, so the fixture does NOT move.
// measured by this suite: 397_307 total − 397_235 base = 72 B.
const PLAN_EDIT_TRAILER_GATE_BYTES = 72
// RAISED by two arguments and one sentence on `generate_speech` and nothing else:
// `previous_text` / `next_text` (the neighbouring clips' lines, context for
// continuous intonation across clips — models that stitch use them) and the
// sentence that says when to pass them. No tool was added, so the fixture does
// NOT move. measured by this suite: 397_877 total − 397_154 base = 723 B
// (generate_speech 4_261 -> 4_984 B, far under the 8_192 B per-tool budget),
// which keeps the 1 B of headroom the list had before.
const TTS_NEIGHBOUR_TEXT_ARGS_BYTES = 723
// RAISED 2026-10-06 by ONE enum value and its wording, and nothing else:
// `voice_changer_pro`'s per-voice `engine` now also takes `"v4"` (Re-speak on
// the newer model — any stability 0–1, similarity honoured, each line
// generated with its neighbours as context), and the `ordered_voices` /
// `analysis` descriptions say so. No tool was added, so the fixture does NOT
// move. measured by this suite: 397_365 total − 397_154 base = 211 B, which
// keeps the 1 B of headroom the list had before.
const VOICE_CHANGER_PRO_V4_ENGINE_BYTES = 211
// RAISED 2026-10-06 by ONE tool and nothing else: `render_final` (an agent's
// Render final, decided 2026-10-06: quote without `confirm`, run with it; the
// server derives the run set). Gated by workflows:execute on every edition, so
// cloud/all AND community/all name it. measured by this suite: 399_983 total −
// 397_792 base = 2_191 B, far under the 8_192 B per-tool budget.
const RENDER_FINAL_TOOL_BYTES = 2_191
// RAISED by PR #1916 (character references on Gemini Omni) and nothing else:
// `character_references` on `generate_video` (items of image_url, body_image_url,
// description, name, voice_preset; one short description line each, pointing to
// the docs page) PLUS the restored guidance. An earlier revision of #1916 trimmed
// the cost guidance, the Seedance storyboard paragraph and several parameter
// descriptions of `generate_video` to stay inside the old cap; that text is back
// exactly as on dev, so the cost is paid by the budget instead. No tool was
// added, so the fixture does NOT move. measured by this suite: `generate_video`
// 8_182 -> 8_671 B = 489 B, which is the whole movement of the total (397_365 ->
// 397_854). The per-tool cap rises by the same 489 B (8_192 -> 8_681), keeping the
// 10 B of headroom `generate_video` had on dev; no other tool is near it.
const CHARACTER_REFERENCES_BYTES = 489
// RAISED 2026-10-06 by length-based speech pricing's wording and nothing else:
// `generate_speech` and `generate_dialogue` each gain ONE sentence (where length
// pricing is on, the charge is per started 100 characters of the text sent, at
// least 8 units; `list_models` shows the per-100-characters row when it
// applies) and `get_app_inputs` names the optional `maxLength` a publisher may
// put on a text input. No tool was added, so the fixture does NOT move.
// measured by this suite: 399_845 total − 399_436 budget = 409 B.
const SPEECH_LENGTH_PRICING_WORDING_BYTES = 409

// RAISED by the two UGC job tools and one argument: `ugc_split_speech` and `ugc_finish_clips`
// (cloud-only, ungated like the builders: every cloud set names them) and `segments` on
// `build_ugc_clips`. measured by this suite: 404_519 total − 401_613 base = 2_906 B, each tool
// far under the 8_192 B per-tool budget.
const UGC_JOB_TOOLS_BYTES = 2_906
// RAISED by two arguments on `combine_videos` and nothing else: `trim_start_frames` /
// `trim_end_frames` (the join trims the route already takes, integers 0-120; one short
// description line each). No tool was added, so the fixture does NOT move. measured by this
// suite: 404_925 total - 404_519 base = 406 B, which keeps the 14 B of headroom the list had.
const COMBINE_VIDEOS_TRIM_ARGS_BYTES = 406
// RAISED by the sentence `ugc_finish_clips` gained about the room sound the Hebrew
// (segmented) lane puts under each clip (reverb by setting, -16 LUFS, room tone, dry with a
// warning on failure) and nothing else. No tool was added, so the fixture does NOT move.
// measured by this suite: the sentence is exactly 303 B in `tools/list`, and the budget rises by
// exactly that, keeping whatever headroom the list had.
// RAISED by generate_speech's ElevenLabs v4 Turbo wording and nothing else — one NEW enum
// value (`elevenlabs-v4-turbo`, taken from TTS_PROVIDERS) and one clause each on the tool and
// its `model` argument (the fast v4: same tags and levers, Turbo's price). No tool was added,
// so the fixture does NOT move. measured by this suite: 405_898 total − 405_651 budget = 247 B
// (generate_speech stays far under the 8_192 B per-tool budget), which keeps whatever headroom
// the list had.
const ELEVENLABS_V4_TURBO_BYTES = 247
const UGC_FINISH_ROOM_SOUND_BYTES = 303
// RAISED 2026-10-08 by the two arguments `build_ugc_clips` gained for the two English
// modes: `speech_lane` (reference-audio, the default, or prompt-quoted — the video model's
// own voice) and `voice_id` (the ElevenLabs mode's anchor voice, replacing the builder's pick from
// the creator), and nothing else. No tool was added, so the fixture does NOT move. measured by
// this suite: 406_138 total − 405_655 before = 483 B (the tool: 1_558 → 2_041 B), and the budget
// rises by exactly that, keeping whatever headroom the list had (none).
const UGC_CLIPS_SPEECH_LANE_VOICE_BYTES = 483
// RAISED 2026-10-08 by Nano Banana 2.1 (`nano-banana-2-1`, one id for t2i and i2i) and
// nothing else: it widens the model enums and recommended-model lists `generate_image` /
// `modify_image` already carry. No tool was added, so the fixture does NOT move. Measured by
// this suite: 406_189 total − 406_138 before = 51 B; then +10 B when 2.1 became the default
// named in the image tools' text (decided 2026-10-08): 406_199 total. `generate_image` is
// 8_116 B against the 8_192 B per-tool cap.
const NANO_BANANA_2_1_MODEL_BYTES = 61
// RAISED 2026-10-08 by Seedream 5 Flash (`seedream-5-flash` t2i + `seedream-5-flash-i2i`) and
// nothing else: it widens the model lists `generate_image` / `image_to_image` / `modify_image`
// already carry. No tool was added, so the fixture does NOT move. Measured by this suite:
// 407_692 total − 407_630 before = 62 B; `generate_image` is 8_134 B against the 8_192 B
// per-tool cap.
const SEEDREAM_5_FLASH_MODEL_BYTES = 62
// RAISED 2026-10-08 by the image-model role defaults (decided from the image model
// bake-off): the image tools now name GPT Image 2 as the generate default and
// GPT Image 2.5 Flare i2i as the edit default, and the character/location/object/
// creature tools say "defaults to gpt-image-2". No tool was added, so the fixture
// does NOT move. Measured by this suite: 406_494 total − 406_446 before = 48 B;
// `generate_image` is 8_108 B against the 8_192 B per-tool cap.
const IMAGE_MODEL_ROLE_DEFAULTS_BYTES = 48
// RAISED by the four bytes `generate_dialogue`'s Limits sentence grew when Dialogue v4's cap
// rose to 10,000 characters (decided 2026-10-07, after the 2026-10-06 live check): "on either
// model" became "on v3, 10,000 on v4" — the description must name each model's own cap, since
// the tool refuses a script by the chosen model's number. No tool was added, so the fixture
// does NOT move. measured by this suite: 405_655 total − 405_651 budget = 4 B.
const DIALOGUE_V4_CAP_WORDING_BYTES = 4
// RAISED 2026-10-08 by the eight LLM ids added to the registry (claude-sonnet-5.5,
// claude-opus-5.5, gpt-6-luna, gpt-6-sol, gpt-6.1-sol, grok-4.7, kimi-k3, deepseek-v4.1-flash):
// every tool whose `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists them all, and nothing
// else moved. No tool was added, so the fixture does NOT move. measured by this suite:
// 406_618 total − 406_138 budget = 480 B.
const LLM_REGISTRY_2026_10_IDS_BYTES = 480
// RAISED 2026-10-08 by the wording of the shared LLM arguments when Advanced
// mode reached Claude and a Claude effort began running direct (decided that
// day: a call is priced on the lane it runs on): `advanced_mode` now names
// Gemini AND Claude and the premium-direct rung, and `reasoning_effort` says a
// Claude effort runs on Anthropic's API. Every LLM tool carries both, and
// nothing else moved. No tool was added, so the fixture does NOT move.
// measured by this suite: 407_322 total − 406_618 budget = 704 B.
const LLM_LANE_PRICING_WORDING_BYTES = 704
// RAISED 2026-10-10 by one LLM id added to the registry (claude-haiku-5.5): each of the four
// tools whose `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists it (19 B apiece), and
// nothing else moved. No tool was added, so the fixture does NOT move. measured by this suite:
// 408_142 total − 408_066 budget = 76 B.
const CLAUDE_HAIKU_5_5_ID_BYTES = 76
// RAISED 2026-10-17 by one LLM id added to the registry (gemini-4-argon): every tool whose
// `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists it, and nothing else moved. No tool
// was added, so the fixture does NOT move. Re-measured by this suite after merging dev on
// 2026-10-18 (dev's newer tools list the LLM ids too): 444_982 total with the id − 444_914
// without it = 68 B.
const GEMINI_4_ARGON_ID_BYTES = 68
// RAISED 2026-10-08 by the `build_ugc_creator` description and nothing else: the image
// generations it hands back are now one per candidate (a sampled creator is drawn by every
// image candidate and the user picks one). `build_ugc_clips`' `spent_job_ids` cap moving from
// 30 to 64 changes no byte (`maxItems` keeps two digits). No tool was added, so the fixture
// does NOT move. Measured by this suite: 407_760 total − 407_740 before = 20 B (the tool:
// 1_322 → 1_342 B), and the budget rises by exactly that, keeping whatever headroom the list
// had (none).
const UGC_CREATOR_CANDIDATES_WORDING_BYTES = 20
// RAISED 2026-10-08 by the `modify_image` `aspect_ratio` description and nothing else: it now
// says that 'auto' keeps the photo's shape on every model (the verb hands "auto" to the route,
// which resolves it against the source image). No tool was added, so the fixture does NOT
// move. Measured by this suite: 407_807 total − 407_760 before = 47 B, and the budget rises by
// exactly that, keeping whatever headroom the list had (none).
const MODIFY_IMAGE_AUTO_ASPECT_WORDING_BYTES = 47
// RAISED 2026-10-08 by `read_collection`'s `usage` argument (every record, the ones not used
// yet, or the used ones — the queue reads "not used yet") and the one sentence its description
// gained; nothing else moved. No tool was added, so the fixture does NOT move. Measured by this
// suite as a delta on the same tree: 407_927 after − 407_761 before = 166 B, and the budget
// rises by exactly that.
const READ_COLLECTION_USAGE_BYTES = 166
// RAISED 2026-10-09 by the `generate_image` `aspect_ratio` description and nothing else: it now
// says that 'auto' keeps the shape of base_image_url, else of the first reference image, on
// every model (the verb hands "auto" to the route, which resolves it against that photo). No
// tool was added, so the fixture does NOT move. Measured by this suite: 408_066 total −
// 407_973 before = 93 B (the tool: 8_126 → 8_219 B, under the per-tool budget), and the budget
// rises by exactly that, keeping whatever headroom the list had (none).
const GENERATE_IMAGE_AUTO_ASPECT_WORDING_BYTES = 93
// RAISED 2026-10-12 by ONE tool and nothing else: `video_depth` (the Video Depth node's verb —
// video in, depth video out, on video-depth-anything or depth-anything-frames). Gated by
// workflows:execute on every edition, so cloud/all AND community/all name it. Re-measured on
// top of dev's Pitch & Tempo + Video Mask constants after the Output FPS lever was removed and
// the 300 s limit added to its description: 417_714 total − 415_556 base = 2_158 B, far under
// the per-tool budget; the list had no headroom before and has none after.
const VIDEO_DEPTH_TOOL_BYTES = 2_158
// RAISED 2026-10-12 by the `pitch_tempo` tool (the Pitch & Tempo node's verb: Rubber Band
// pitch shift + time-stretch, audio or video, priced per started input minute) and nothing
// else. A tool was added, so the fixture moves by that one name. Measured by this suite as a
// delta on the same tree: 410_281 after − 408_142 before = 2_139 B, well under the per-tool
// budget, and the budget rises by exactly that.
const PITCH_TEMPO_TOOL_BYTES = 2_139

// RAISED 2026-10-12 by two NEW tools, `video_mask` (SAM 3 video segmentation → a mask video)
// and `mask_composite` (a foreground video over a background through that mask), registered
// together in verbs-video-mask.ts. The fixture moves by exactly those two names (cloud/all and
// community/all). Measured by this suite: 413_276 total − 408_142 before = 5_134 B, and the
// budget rises by exactly that.
const VIDEO_MASK_TOOLS_BYTES = 5_134
// RAISED 2026-10-12 by `video_mask`'s second model (the `provider` enum and its description:
// sam-3.1 default, sam-3 at half the price) and `mask_composite`'s per-5-second price sentence.
// No tool was added, so the fixture does NOT move. Measured by this suite: 413_417 total −
// 413_276 before = 141 B, and the budget rises by exactly that.
const VIDEO_MASK_SAM31_AND_UNITS_BYTES = 141

// RAISED 2026-10-12 by Seedance 2.5 Draft mode: `draft` on generate_video,
// animate_image and modify_video, and video_upscale's seedance-2-5-hd model +
// `source_job_id`. No tool was added, so the fixture does NOT move.
// generate_video is the largest tool and had 81 B of per-tool headroom; the
// `draft` argument (one short description) takes it to 8_798 B, so the
// per-tool budget rises by the 117 B it is over.
const SEEDANCE_DRAFT_PER_TOOL_BYTES = 117
// The same change, list-wide: measured by this suite 418_694 total − 417_714
// budget = 980 B (three `draft` arguments + the video_upscale wording/arguments).
const SEEDANCE_DRAFT_TOOLS_BYTES = 980
// RAISED 2026-10-13 by ONE tool and nothing else: `split_media` (the Split into Chunks node's
// verb — a video and/or an audio file cut into parts between a minimum and a maximum length,
// on whole frames, sources up to 3 hours). Gated by workflows:execute on every edition, so
// cloud/all AND community/all name it, and the fixture moves by that one name. Measured by
// this suite on the same tree: 421_404 total − 418_694 before = 2_710 B, far under the
// per-tool budget; the list had no headroom before and has none after.
const SPLIT_MEDIA_TOOL_BYTES = 2_710
// RAISED 2026-10-13 by `mix_audio`'s `end_at` argument (where the mix ends: the longest track,
// or when the voice ends) and nothing else. No tool was added, so the fixture does NOT move.
// Measured by this suite on the same tree: 421_587 total − 421_404 before = 183 B, and the
// budget rises by exactly that.
const MIX_AUDIO_END_AT_BYTES = 183
// RAISED 2026-10-13 by two NEW tools and nothing else: `tighten_episode` (the Tighten Episode
// node's verb — a podcast or interview recording tightened in one run: transcribe, silences,
// plan, render, optional captions and music bed) and `continue_use_case` (continue such a run
// from where it failed, or render the final after a review), registered together in
// verbs-use-case.ts. Gated by workflows:execute on every edition, so the fixture moves by
// exactly those two names in cloud/all AND community/all. Measured by this suite on the same
// tree: 427_935 total − 421_587 before = 6_348 B (3_856 + 2_492), both far under the per-tool
// budget; the list had no headroom before and has none after.
const USE_CASE_TOOLS_BYTES = 6_348
// RAISED 2026-10-17 by one NEW tool and nothing else: `make_chapters` (the Chapters node's verb —
// a recording's chapter list in one run: transcribe, then Edit Plan in chapters mode, nothing
// rendered), registered in verbs-use-case.ts beside `tighten_episode` and gated the same way
// (workflows:execute, every edition), so the fixture moves by exactly that name in cloud/all AND
// community/all. Measured by this suite on the same tree: 444_361 total − 441_883 before =
// 2_478 B, far under the per-tool budget; the 6 B of headroom carry across.
const MAKE_CHAPTERS_TOOL_BYTES = 2_478
// RAISED 2026-10-17 by wording only: `make_chapters` states when its lines switch to H:MM:SS
// (once a chapter starts at 1:00:00 or later) and that the list's first row starts at 0, and
// `continue_use_case` says Render final applies only to a run made with a review, naming the
// offered nodes that have none. No tool was added, so the fixture does NOT move. Measured by
// this suite: 444_522 total − 444_361 before = 161 B; the 6 B of headroom carry across.
const CHAPTERS_WORDING_BYTES = 161
// RAISED 2026-10-18 by wording only: `continue_use_case` names the use-case nodes this deployment
// offers, and the list gains Trailer ("Tighten Episode, Chapters or Trailer"). No tool was added,
// so the fixture does NOT move. Measured by this suite: 444_923 total − 444_914 before = 9 B; the
// 6 B of headroom carry across.
const TRAILER_CONTINUE_WORDING_BYTES = 9
// RAISED 2026-10-18 by one NEW tool and nothing else: `make_trailer` (the Trailer node's verb — a
// 20–40 s trailer of a recording in each chosen social format: transcribe, Edit Plan in trailer
// mode, the render, an optional intro card, one padded format per choice), registered in
// verbs-use-case.ts beside `make_chapters` and gated the same way (workflows:execute, every
// edition), so the fixture moves by exactly that name in cloud/all AND community/all. Measured by
// this suite on the same tree: 448_226 total − 444_923 before = 3_303 B (its `formats` capped at
// the four formats, as the route caps them), far under the per-tool budget; the 6 B of headroom
// carry across.
const MAKE_TRAILER_TOOL_BYTES = 3_303
// RAISED 2026-10-18 by wording only: `continue_use_case` names the use-case nodes this deployment
// offers, and the list gains Clip Pack ("Tighten Episode, Chapters, Trailer or Clip Pack"). No tool
// was added, so the fixture does NOT move. Measured by this suite: 448_314 total − 448_303 before =
// 11 B; the 6 B of headroom carry across.
const CLIP_PACK_CONTINUE_WORDING_BYTES = 11
// RAISED 2026-10-18 by one NEW tool and nothing else: `make_clip_pack` (the Clip Pack node's verb —
// a recording cut into a pack of short clips: transcribe, Edit Plan in clips mode, one render per
// clip, framed with Speaker View or at the recording's shape, captions per clip), registered in
// verbs-use-case.ts beside `make_trailer` and gated the same way (workflows:execute, every
// edition), so the fixture moves by exactly that name in cloud/all AND community/all. Measured by
// this suite on the same tree: 453_912 total − 448_314 before = 5_598 B (its framing's switch
// enumerates every Speaker View switch, the xfade transitions included), far under the per-tool
// budget; the 6 B of headroom carry across.
const MAKE_CLIP_PACK_TOOL_BYTES = 5_598
// RAISED 2026-10-18 by wording only: `make_clip_pack`'s `framing.emphasis` description names the
// values it takes ("none", or scale, border, dim joined with "+", each once), as its refusal
// already did. No tool was added, so the fixture does NOT move. Measured by this suite: 453_975
// total − 453_912 before = 63 B; the 6 B of headroom carry across.
const CLIP_PACK_EMPHASIS_VALUES_BYTES = 63
// RAISED 2026-10-18 by wording only: `make_clip_pack` says a pack that completes without a clip
// keeps its fee and has no from-failed, and how to get the missing clip (render its EDL from
// `output_data.json` yourself, or a new run). No tool was added, so the fixture does NOT move.
// Measured by this suite: 454_349 total − 454_154 before = 195 B; the 6 B of headroom carry across.
const MAKE_CLIP_PACK_PARTIAL_RUN_BYTES = 195
// RAISED 2026-10-18 by wording only: `make_trailer` says every format is tried, that a run which
// completes without one keeps its fee and has no from-failed, and how to get the missing format
// (render `output_data.json` yourself — Apply EDL, Combine Videos with the card first, Social Media
// Format — or a new run). No tool was added, so the fixture does NOT move. Measured by this suite:
// make_trailer 3_303 → 3_543 B = 240 B; the 6 B of headroom carry across.
const MAKE_TRAILER_PARTIAL_RUN_BYTES = 240
// RAISED 2026-10-13 by the settled charge on a job: `creditsCharged` joins the
// one job envelope (get_job and wait_for_job declare it as their outputSchema),
// and get_job / list_jobs say that `credits` is the hold and the charge is the
// figure to sum. No tool was added, so the fixture does NOT move. Measured by
// this suite: 421_667 total − 421_404 before = 263 B.
const JOB_CREDITS_CHARGED_BYTES = 263
// RAISED 2026-10-13 by usage on `credit_transactions`: the tool lists each run's
// charge beside its hold (the rows GET /v1/credits/transactions lists) next to
// the purchases, with a `usage_cursor` argument for its own page. No tool was
// added, so the fixture does NOT move. Measured by this suite: 421_842 total −
// 421_667 before = 175 B.
const CREDIT_TRANSACTIONS_USAGE_BYTES = 175
// RAISED 2026-10-13 by wording only: `wait_for_job` states its per-call ceiling (each call
// answers within 45 s — longer, an MCP client cuts the call off — and a still-running job is
// waited on by calling again with the same job_id), and `get_job` no longer advertises a
// 120 s block. No tool was added, so the fixture does NOT move. Measured by this suite on
// the same tree: 421_570 total − 421_404 before = 166 B.
const WAIT_FOR_JOB_CALL_CEILING_WORDING_BYTES = 166

// RAISED 2026-10-14 by the credit hints stating the CHARGED price (what a run costs on Nodaro
// Cloud) instead of the price-table row: lip_sync's "list price" wording becomes "charged price"
// and a few figures gain a digit (wav2lip 10 → 11). No tool was added, so the fixture does NOT
// move. Measured by this suite: 421_848 total − 421_842 budget = 6 B.
const CHARGED_PRICE_HINTS_BYTES = 6

// RAISED 2026-10-15 by generate_image's preset wording and its `variables` field (presets applied
// as the editor applies them). Measured by this suite with and without the change:
// 432_721 − 432_466 = 255 B.
const PRESET_PARITY_BYTES = 255

// RAISED 2026-10-15 by the generation-session tools (list_sessions, read_session,
// create_session, update_session): the MCP face of /v1/sessions. Measured by this suite
// with and without registerSessionTools: 432_466 − 428_527 = 3_939 B.
const SESSION_TOOLS_BYTES = 3_939

// RAISED 2026-10-18 by update_session's `cover_job_id` (a session's cover image,
// migration 532). Measured by this suite with and without the change:
// 444_914 − 444_522 = 392 B.
const SESSION_COVER_BYTES = 392
// RAISED 2026-10-18 by one catalog model and nothing else: `vidu-q4` (Vidu Q4)
// joins the video model enums the tools carry. No tool and no description text
// was added, so the fixture does NOT move. Measured by this suite: origin/dev
// alone 444_914 B, the same tree with vidu-q4 444_923 B = 9 B; the list keeps
// the headroom it had.
const VIDU_Q4_MODEL_ENUM_BYTES = 9

// RAISED 2026-10-15 by the shared word search (lib/text-search.ts, the `?q=` of
// `GET /v1/characters` and its siblings and of `GET /v1/library`) and nothing
// else. The `search` argument of list_characters, list_locations, list_objects
// and list_creatures now says its words must all appear in the name or
// description, and drops `minLength` (a blank search is no search, as on the
// routes); its max length moved from 100 to 200, which costs no byte.
// browse_uploads' `search` names the word rule too; browse_gallery's `query`
// was reworded at the same length. No tool was added, so the fixture does NOT
// move. measured by this suite on the same tree (dev with the preset parity
// change): 432_798 total − 432_721 before = 77 B (12 B per list tool, 29 B on
// browse_uploads), which keeps the 18 B of headroom the list had before.
const ENTITY_SEARCH_WORDS_BYTES = 77

// RAISED 2026-10-15 by the output's pixel size on the job envelope and nothing
// else: `width` / `height` join JOB_VIEW_SCHEMA (get_job and wait_for_job
// declare it as their outputSchema) and get_asset's outputSchema, and get_job's
// description names them. Declared `number`, not `.int()`, which would add two
// safe-integer bounds per field. No tool was added, so the fixture does NOT
// move. Measured by this suite on the same tree (after the session tools):
// 432_660 total − 432_466 before = 194 B (53 B per outputSchema, 35 B of
// description); the list keeps the headroom it had.
const JOB_OUTPUT_PIXEL_SIZE_BYTES = 194

// RAISED 2026-10-15 by ONE tool and nothing else: `train_character` (a character's
// high-fidelity training — the MCP face of POST /v1/characters/:id/train). Nodaro Cloud only
// (the training routes register only there) and gated by workflows:execute, so the fixture
// moves by that one name in cloud/all alone. get_character's new `training` field is output,
// not definition: its description did not change. Measured by this suite with and without the
// tool: 433_718 − 432_466 = 1_252 B; the 18 B of headroom the list had before is carried across.
const TRAIN_CHARACTER_TOOL_BYTES = 1_252

// RAISED 2026-10-15 by favorites and ratings on jobs and nothing else: ONE new tool, `rate_job`
// (rate one of your jobs good / bad, or clear it — the MCP face of PUT /v1/jobs/:id/rating),
// gated by assets:write, so cloud/all AND community/all name it and the fixture moves by that
// one name; and `list_jobs` gains the filters GET /v1/jobs has (`status` as one or a list,
// `types`, `favorited`, `rating`) plus one sentence saying your jobs carry favorited and rating.
// Measured by this suite with and without the change, on top of the session and preset raises
// above: 433_920 − 432_721 = 1_199 B (rate_job 543, list_jobs 1_779 → 2_435); the headroom is
// unchanged.
const JOB_FAVORITES_RATINGS_BYTES = 1_199

// RAISED 2026-10-15 by the palette and moodboard tools (list_palettes, save_palette,
// list_moodboards, save_moodboard) — the MCP face of /v1/palettes and /v1/moodboards —
// and generate_image's palette_id / moodboard_id arguments. Measured by this suite with
// and without them: 435_665 − 432_798 = 2_867 B (the four tools 2_591, generate_image
// 8_474 -> 8_750 = 276, under the per-tool budget). Ids are plain strings on the wire:
// a uuid schema would carry a long pattern into every session's tools/list.
const PALETTE_MOODBOARD_TOOLS_BYTES = 2_867
// RAISED 2026-10-15 by the node-preset write tools (save_node_preset, delete_node_preset,
// favorite_node_preset), registered under assets:write now that preset writes are open to
// programmatic clients. Measured by this suite on the same tree (dev after train_character
// and the job pixel size): 437_448 total − 434_244 without them = 3_204 B (1_569 + 825 + 810), far under the
// per-tool budget; the 18 B of headroom the list had before is the headroom it has after. The preset reads gained
// output fields only, and stay outside this grant (presets:read).
const PRESET_WRITE_TOOLS_BYTES = 3_204

// RAISED 2026-10-15 by generate_image's `count` and `models` arguments (several
// images in one call: N jobs of one model, or the same request on 2-4 models),
// and nothing else. No tool was added, so the fixture does NOT move. Measured by
// this suite on the same tree with and without the change (dev's MCP tool files
// swapped in), after the palette / moodboard and preset-write raises: 441_547 total − 441_514 = 33 B.
// generate_image is 8_783 B, under the 8_798 B per-tool budget, which does not
// move: the two arguments carry one short clause each and no schema bounds (the
// tool and the route refuse a count outside 1-4 or more than 4 models by name);
// the answer adds nothing to the outputSchema (its text lists every job id by
// model); and two sentences of the description that repeated what the arguments
// already say were cut (the reference images paragraph keeps its instruction, and
// "Accepts a text prompt and optional structured fields" restated the schema).
// The rules (caps, seeds, all-or-nothing credits, presets) live in docs/mcp/tools.md.
const GENERATE_IMAGE_BATCH_BYTES = 33

// RAISED 2026-10-16 by generate_image's `subject` argument (who is in the shot, as
// picker-catalog ids — the MCP face of /v1/generate-image's `subject`), and nothing
// else. No tool was added, so the fixture does NOT move. The argument is a plain
// record (the route's own schema bounds and normalizes it, so the wire carries no
// bounds) with one short description pointing at get_picker_catalog. Measured by this
// suite on the same tree with and without the change: 441_871 total − 441_547 =
// 324 B, all of it generate_image (8_783 -> 9_107 B); the 18 B of headroom the list
// had before is carried across. generate_image had 15 B of per-tool headroom, so the
// per-tool budget rises by the 309 B it is over (8_798 -> 9_107), as for Seedance
// Draft above; the route's subject rules live in docs/api-integration.md.
const GENERATE_IMAGE_SUBJECT_BYTES = 324
const GENERATE_IMAGE_SUBJECT_PER_TOOL_BYTES = 309

// RAISED 2026-10-17 by continue-from-failed for a saved workflow's run, and nothing
// else. No tool was added, so the fixture does NOT move. run_workflow takes
// `continue_from_execution_id` + `from_failed` (one short description each, and one
// sentence in the tool's description), and get_app_run's outputSchema gains the
// optional `resumeHint` a failed saved-workflow run carries. Measured by this suite
// on the same tree with and without the change: 442_647 total − 441_871 = 776 B
// (752 B, then 24 B more when the tool's sentence said a failed node runs again in
// full); the 18 B of headroom the list had before is carried across. The rules (a
// later failed continuation supersedes the run, nothing left → 409) live in
// docs/api-integration.md.
const RUN_WORKFLOW_CONTINUE_FROM_FAILED_BYTES = 776

// RAISED 2026-10-18 by run_workflow's node list, and nothing else. No tool was
// added, so the fixture does NOT move. run_workflow takes `node_ids` (one short
// description), its description gains one sentence (with node_ids it continues a
// completed run), and continue_from_execution_id's description names node_ids as
// the other way to use it — so an agent can send the `next` a held continuation
// names as is. Measured by this suite on the same tree with and without the
// change: 446_194 total − 445_767 = 427 B; the 6 B of headroom the list had
// before is carried across. The rules live in docs/api-integration.md.
const RUN_WORKFLOW_NODE_IDS_BYTES = 427

// RAISED 2026-10-19 by run_workflow's node list, and nothing else. No tool was
// added, so the fixture does NOT move. `node_ids`'s description gains one clause
// (with from_failed, a named node of work no run of its chain ever ran runs too,
// and is charged; never a source, trigger or skipped node), and `from_failed`'s
// one more (plus any node_ids no run of its chain ever ran). Measured by this
// suite on the same tree with and without the change: 446_349 total − 446_173 =
// 176 B; the 27 B of headroom the list had before is carried across. The rules
// live in docs/api-integration.md.
const RUN_WORKFLOW_NAMED_NEVER_RUN_BYTES = 176

// RAISED 2026-10-19 by the app's Retry of a failed run, and nothing else: ONE new
// tool, `retry_app_run` (the MCP face of POST /v1/app/:slug/runs/:runId/resume,
// with `version`, and `confirm` — price confirmation as render_final: the quote
// without it, the run with it), gated by workflows:execute beside run_app, so
// cloud/all AND community/all name it and the fixture moves by that one name; and
// run_app's outputSchema gains the optional `runId` the run route already returns
// (the id retry_app_run takes). The resume hint on get_app_run / diagnose_run is a
// result, not schema, so it costs nothing here. Measured by this suite on the same
// tree with and without the change (dev's apps.ts swapped in), after the
// named-never-run raise above: 447_723 total − 446_349 = 1_374 B; the 27 B of
// headroom the list had before is carried across. The refusals and the version
// rule live in docs/api-integration.md.
const RETRY_APP_RUN_BYTES = 1_374
// RAISED 2026-10-19 by one NEW tool: `speaker_map` (the Speaker Map node's verb — which camera
// each speaker is on, from the cameras' own microphones), registered in its own module beside
// `audio_sync` and UNGATED like it (core, keyless), so BOTH the cloud/all AND the community/all
// fixtures move by exactly that name. Measured by this suite on the same tree (switch_cameras
// as before): 454_570 total − 451_199 before = 3_371 B, far under the per-tool budget; the 103 B
// of headroom carry across.
// +63 B (2026-10-19, measured on the same tree: 460_990 − 460_927): the description names the
// result's full shape (`{ version, speakerMap, confidence, notes, edl? }`) and a source's `kind`.
const SPEAKER_MAP_TOOL_BYTES = 3_371 + 63
// RAISED 2026-11-04 by one NEW tool: `shot_cuts` (the Shot Cuts node's verb — where every shot of
// a video starts and ends, measured from the file), registered beside `split_media` and ungated
// like it (core, keyless), so BOTH the cloud/all AND the community/all fixtures move by exactly
// that name. Measured by this suite on the same tree: the tool alone is 2_172 B, far under the
// per-tool budget. The list had no headroom left before it.
// +2 B (2026-11-04, measured on the same tree: 513_263 − 513_261): the frames cap rose from 200 to
// 1,000 shots ("up to 1,000 shots").
const SHOT_CUTS_TOOL_BYTES = 2_172 + 2
// RAISED 2026-11-04 by `split_media` gaining `mode: "shots"` (one part per shot, the cuts measured
// from the file) and saying so in its description; chunk_duration is now optional. No tool was
// added. Measured by this suite on the same tree with and without the change (dev's
// verbs-split-media.ts swapped in): 3_349 B − 2_710 B = 639 B.
const SPLIT_MEDIA_SHOTS_MODE_BYTES = 639
// RAISED 2026-10-19 by `switch_cameras` taking a Speaker Map result (`speaker_map_result`, folded
// by the canvas's own rule) and saying what "" means in `speaker_map`. No tool was added, so the
// fixture does NOT move. Measured by this suite: 455_060 total − 454_570 = 490 B.
const SWITCH_CAMERAS_SPEAKER_MAP_RESULT_BYTES = 490
// RAISED 2026-10-19 by `tighten_episode` taking several recordings (`media_urls`, `master_audio_url`,
// `cameras`, from the shared module verbs-use-case-recordings.ts that the other use-case verbs will
// reuse) and its description saying they need Speaker Map (refused 403 where it is withheld) and
// naming `output_data.cameras`. No tool was added, so the fixture does NOT move. Measured by this
// suite on the same tree: 462_651 total − 460_990 before = 1_661 B (tighten_episode 3_871 → 5_532,
// under the per-tool budget); the 103 B of headroom carry across.
const TIGHTEN_RECORDINGS_BYTES = 1_661
// RAISED 2026-10-20 by `media_urls`' description naming the five-camera cap without a Master audio
// (two or more cameras keep one place for the sound) — one clause, one tool. Measured by this suite:
// 462_730 total − 462_651 = 79 B (tighten_episode 5_532 → 5_611); the 103 B of headroom carry across.
const TIGHTEN_CAMERA_CAP_BYTES = 79
// RAISED 2026-10-20 by `make_trailer` taking several recordings (`media_urls`, `master_audio_url`,
// `cameras`, the same shared module verbs-use-case-recordings.ts `tighten_episode` reads — `media_url`
// becomes optional) and its description saying they need Speaker Map (refused 403 where it is withheld)
// and naming `output_data.cameras`. No tool was added, so the fixture does NOT move. Measured by this
// suite on the same tree: 464_477 total − 462_730 before = 1_747 B (make_trailer 3_543 → 5_290, under
// the per-tool budget); the 103 B of headroom carry across.
const TRAILER_RECORDINGS_BYTES = 1_747
// RAISED 2026-10-20 by `make_trailer`'s own `media_url` description saying the recording is a video
// (audio-only is refused) instead of the shared "video or audio". Measured by this suite on the same
// tree: 465_357 total − 465_341 before = 16 B (make_trailer 5_290 → 5_306); the 103 B of headroom carry across.
const TRAILER_MEDIA_URL_VIDEO_BYTES = 16
// RAISED 2026-10-20 by `tighten_episode` taking `framing_source` (auto / static / tracking, from the
// shared module verbs-use-case-framing.ts that Clip Pack and Speaker Layout will reuse) and its
// description saying what each does, what tracking is charged and when it is refused. No tool was
// added, so the fixture does NOT move. Measured by this suite on the same tree, after dev's Trailer
// raises above: 465_895 total − 465_357 before = 538 B; the 103 B of headroom carry across.
const TIGHTEN_FRAMING_SOURCE_BYTES = 538
// RAISED 2026-10-20 by `make_clip_pack` taking several recordings (`media_urls`, `master_audio_url`,
// `cameras` — the shared verbs-use-case-recordings.ts module; `media_url` becomes optional) and
// `framing_source` (the shared verbs-use-case-framing.ts module), and its description saying several
// recordings need Speaker Map (refused 403 where it is withheld), naming `output_data.cameras`, and that
// a clip not cut between cameras is skipped like one not rendered. No tool was added, so the fixture
// does NOT move. Measured by this suite on the same tree: 468_268 total − 465_895 before = 2_373 B
// (make_clip_pack to 8_229, under the per-tool budget); the 103 B of headroom carry across.
const CLIP_PACK_RECORDINGS_BYTES = 2_373
// RAISED 2026-10-20 by `speaker_layout`, Speaker Layout's own verb (verbs-use-case-speaker-layout.ts:
// one recording or several, the shape, layout, switch, emphasis, framing source and review), and by
// `continue_use_case` naming Speaker Layout among the runs it continues; nothing else. The fixture
// gains `speaker_layout` on both editions. Measured by this suite on the tree merged with dev:
// 474_485 total − 468_268 before = 6_217 B: speaker_layout 6_201 B (under the per-tool budget) and
// continue_use_case's label list + 16 B ("Trailer or Clip Pack" → "Trailer, Clip Pack or Speaker
// Layout"). The 103 B of headroom carry across.
const SPEAKER_LAYOUT_TOOL_BYTES = 6_217
// RAISED 2026-10-20 by one NEW tool, `video_remake` (the MCP face of POST /v1/cast-swap: the quote
// without `confirm`, the run with `confirm: true`, as retry_app_run), and nothing else. It is
// gated by workflows:execute and registered inside hasCredits() (the routes are the Cloud
// plugin's), so only the cloud/all fixture moves, by that one name. Measured by this suite on the
// same tree with and without it (re-measured after merging dev's tighten_episode raises above):
// 465_864 total − 462_730 = 3_134 B, far under the per-tool budget; the 103 B of headroom the list
// had before is carried across. The route's rules live in docs/api-integration.md.
const CAST_SWAP_TOOL_BYTES = 3_134
// Metered LLM pricing: the tools fronting an LLM call (analyze/generate/enhance_prompt, image_to_text,
// suggest_overlay_placement, generate_script, reduce, the four approvals and four recaptions) state
// that the call is charged per token at the model's rate, with the typical estimate on the default
// model (`estimateHint`, derived at registration) and where every model's rate is; the advanced-mode
// and reasoning-effort copy drops its tier/rung wording. Measured by this suite:
// 477_657 total − 474_485 before = 3_172 B. The 103 B of headroom carry across.
const LLM_METERED_PRICING_COPY_BYTES = 3_172

// RAISED 2026-10-20 by the UGC quote's estimate flags (metered LLM pricing Task 12): build_ugc_clips'
// description names a quote line's `estimate: true` and the quote's `totalIsEstimate: true` (show ≈N).
// No tool added. Measured by this suite: 481_314 total − 481_290 budget before = 24 B over; the
// sentence is 127 B (the rest rode the earlier headroom).
const UGC_QUOTE_ESTIMATE_FLAGS_BYTES = 127

// RAISED 2026-10-20 by list_models' price lookup (metered LLM pricing, final review): its optional
// `priceIds` argument quotes credit ids, an LLM call on any model by `<feature>:<model id>` among them,
// so an agent can price a non-default model as the REST model-cost lookup does. No tool added, so the
// fixture does NOT move. Measured by this suite on the same tree with and without the change:
// 481_715 total − 481_314 = 401 B; the 103 B of headroom the list had before is carried across.
const LIST_MODELS_PRICE_IDS_BYTES = 401
// RAISED 2026-10-20 by four NEW tools, the trend verbs (the MCP face of /v1/trends): list_trends
// and get_trend (jobs:read, read-only) and estimate_trend / run_trend (workflows:execute; run_trend
// quotes without `confirm`, as video_remake), and nothing else. All four are registered inside
// hasCredits() (the routes are Cloud-only), so the cloud/all fixture gains the four names and
// cloud/jobs the two reads. Measured by this suite on the same tree with and without them:
// 483_972 total − 478_015 = 5_957 B (list_trends 763, get_trend 587, estimate_trend 1_913,
// run_trend 2_694), each far under the per-tool budget; the 103 B of headroom the list had before
// is carried across. The routes' rules live in docs/api-integration.md §13g.
const TRENDS_TOOL_BYTES = 5_957
// RAISED 2026-10-20 by the trend verbs' wording fixes, and nothing else. No tool was added, so the
// fixture does NOT move: estimate_trend / run_trend say only an OPTIONAL slot left out takes the
// example's pictures, and run_trend's `session_id` says it is accepted but not applied yet (the
// `runs` slug refusal adds nothing to the wire). Measured by this suite on the same tree with and
// without the change: 484_060 total − 483_972 = 88 B (estimate_trend 1_913 -> 1_935, run_trend
// 2_694 -> 2_760); the 103 B of headroom the list had before is carried across.
const TRENDS_WORDING_BYTES = 88

// RAISED 2026-10-19 by Suno Separate on any audio, and nothing else. No tool was
// added, so the fixture does NOT move. suno_separate_stems takes `audio_url`
// (audio_asset_id is now optional — exactly one of the two), the one-instrument
// mode, `stem_name` and `fallback_to_demucs`, and its description says what it
// takes and what Suno refuses; separate_audio's description no longer says Suno
// needs a Suno track. `stem_name` is a plain string, not the 98-name enum the
// route validates (decided 2026-10-19: the enum alone was ~1.2 KB of every
// session's tools/list; the route's 400 lists the valid names). Measured by this
// suite on the same tree with and without the change: 447_037 total − 446_173 =
// 864 B (suno_separate_stems 1_310 -> 2_151, separate_audio 1_774 -> 1_797); the
// 27 B of headroom the list had before is carried across.
const SUNO_SEPARATE_ANY_AUDIO_BYTES = 864

// RAISED 2026-10-20 by modify_video's Seedance edit references, and nothing
// else. No tool was added, so the fixture does NOT move. modify_video takes
// `reference_video_urls` (extra clips after the source, {video:2} on) and
// `reference_audio_urls`, so it sends every reference /v1/video-to-video and the
// canvas send. Measured by this suite on the same tree with and without the
// change: 474_881 total − 474_485 = 396 B; the 103 B of headroom the list had
// before is carried across.
const MODIFY_VIDEO_SEEDANCE_REFS_BYTES = 396

// RAISED 2026-10-20 by `video_remake` taking pet and product roles (`coat`, `shape`, `finish` chips),
// `resolution`, `draft` and `prepare_references` (the deprecated `quality` kept, its description
// saying so), and its description naming the reference preparation, and nothing else. No tool was
// added, so the fixture does NOT move. Measured by this suite on the same tree with and without the
// change: 479_566 total − 478_015 = 1_551 B; the 103 B of headroom carry across.
const CAST_SWAP_V1_BYTES = 1_551

// RAISED 2026-10-21 by `mask_composite` taking `opacity` (0–1, default 1: how strongly the
// foreground covers the background inside the mask) — one arg and five words in its description,
// and nothing else. No tool was added, so the fixture does NOT move. Measured by this suite on the
// same tree with and without the change: 479_754 total − 479_566 = 188 B; the 103 B of headroom
// carry across.
const MASK_COMPOSITE_OPACITY_BYTES = 188

// RAISED 2026-10-21 by `mask_composite` taking `fill` (video / pixelate / blur) with `pixel_size_pct` and
// `blur_strength_pct` (both % of the frame width) — three args and one clause in its description, and
// nothing else. No tool was added, so the fixture does NOT move. Measured by this suite on the same tree
// with and without the change: 485_799 + 442 B (with the hold arg below on top; +4 B when its wording
// moved from "foreground" to the video the result follows); the 103 B of headroom carry across.
const MASK_COMPOSITE_FILL_BYTES = 442

// RAISED 2026-10-21 by `video_mask` taking `hold_last_mask` (keep the last mask on frames where the
// subject is lost) — one arg, nothing else; no tool added, so the fixture does NOT move. Measured by
// this suite with and without the change: 486_323 total − 486_199 = 124 B; the 103 B of headroom carry across.
const VIDEO_MASK_HOLD_BYTES = 124

// RAISED 2026-10-21 by `video_mask` taking `min_subject_height_pct` (drop regions shorter than that %
// of the frame height) — one arg, nothing else; no tool added, so the fixture does NOT move. Measured
// by this suite with and without the change: 486_518 total − 486_361 = 157 B; the 103 B of headroom carry across.
const VIDEO_MASK_MIN_SUBJECT_BYTES = 157

// RAISED 2026-10-21 by `video_mask` taking `max_subject_height_pct` (drop regions taller than that % of the
// frame height) — one arg, nothing else; no tool added, so the fixture does NOT move. Measured by this suite
// with and without the change: 486_678 total − 486_522 = 156 B; the 103 B of headroom carry across.
const VIDEO_MASK_MAX_SUBJECT_BYTES = 156

// RAISED 2026-10-21 by `video_mask` taking `zone` (left / right / top / bottom margins, 0–49 % each: keep
// regions whose centre is inside) and `per_shot` (detect the subject again after every scene cut) — two
// args, nothing else; no tool added, so the fixture does NOT move. Measured by this suite with and without
// the change: 488_293 total − 487_791 = 502 B; the 103 B of headroom carry across.
const VIDEO_MASK_ZONE_PER_SHOT_BYTES = 502

// RAISED 2026-10-25 by `video_mask` taking `redetect_every_sec` (0 = off or 1–10 s: detect the subject
// again every that many seconds) — one arg, nothing else; no tool added, so the fixture does NOT move.
// Measured by this suite with and without the change: 505_594 total − 505_367 = 227 B; the 58 B of headroom carry across.
const VIDEO_MASK_REDETECT_BYTES = 227

// RAISED 2026-10-21 by `video_remake` taking `pre_prompt` (instructions placed before the role
// instructions, mentioning roles as post_prompt does) — one arg, and its `roles` description
// saying a pre_prompt alone is enough too — and nothing else. No tool was added, so the fixture
// does NOT move. Measured by this suite on the same tree with and without the change:
// 485_946 total − 485_799 = 147 B for the arg, 486_912 − 486_898 = 14 B for the wording; the
// 103 B of headroom carry across.
const CAST_SWAP_PRE_PROMPT_BYTES = 161

// RAISED 2026-10-21 by `video_remake` roles taking the preview-only `preview_name` and `in_preview`
// (on each of the four role kinds, so four times in the schema), and nothing else. No tool was
// added, so the fixture does NOT move. Measured by this suite on the same tree with and without
// the change: 486_898 total − 485_946 = 952 B; the 103 B of headroom carry across.
const CAST_SWAP_PREVIEW_ROLE_SETTINGS_BYTES = 952

// RAISED 2026-10-21 by `video_remake` taking `face_masking` (mode off / always / auto, fill, the
// face-size and zone filters, blur strength and detection threshold), and nothing else. No tool
// was added, so the fixture does NOT move. Measured by this suite on the same tree with and
// without the change: 489_029 total − 487_791 = 1_238 B; the 103 B of headroom carry across.
const CAST_SWAP_FACE_MASKING_BYTES = 1_238

// RAISED 2026-10-21 by `estimate_trend` / `run_trend` taking `preview_job_id` (a full run follows
// its own preview's settings), and nothing else. No tool was added, so the fixture does NOT move.
// Measured by this suite on the same tree with and without the change: 489_501 total − 489_029 =
// 472 B (with the route's own job-id regex; zod's `.uuid()` pattern had cost 712 B); the 103 B of
// headroom carry across.
const TRENDS_PREVIEW_JOB_ID_BYTES = 472

// RAISED 2026-10-21 by `video_remake` taking `references` (fixed references no role replaces: 1–3 images
// of one thing and the line naming it, at most 5) and its `roles` description naming a reference as
// enough on its own, and nothing else. No tool was added, so the fixture does NOT move. Measured by
// this suite on the same tree with and without the change: video_remake 5_798 → 6_275 B = 477 B, then
// 6_275 → 6_292 B = 17 B more when the reference images took the route's 4096-character cap
// (`maxLength`; the http(s)-only rule and the trimmed line add no bytes): 494 B in all; the
// headroom the list had before carries across.
const CAST_SWAP_REFERENCES_BYTES = 494

// RAISED 2026-10-21 by two NEW tools and nothing else: `estimate_full_quality` and `full_quality`
// (the MCP face of POST /v1/cast-swap/:jobId/full-quality(/estimate): a finished Cast Swap or trend
// draft re-rendered as the same take at 1080p; the quote, then the run behind `confirm`), registered
// together in cast-swap-full-quality.ts behind hasCredits() and workflows:execute, so the fixture
// moves by exactly those two names in cloud/all alone. Measured by this suite: 490_035 total −
// 488_268 before = 1_767 B (681 + 1_086), far under the per-tool budget; the headroom the list had
// before carries across.
const CAST_SWAP_FULL_QUALITY_TOOLS_BYTES = 1_767

// RAISED 2026-10-23 by `video_remake`'s `face_masking.zone` taking `null` (no margins) and its
// description stating the default margins (left out = 10 % at the left and right), and nothing
// else. No tool was added, so the fixture does NOT move. Measured by this suite on the same tree
// with and without the change: 496_133 total − 495_994 = 139 B; the 73 B of headroom carry across.
const CAST_SWAP_DEFAULT_ZONE_BYTES = 139

// RAISED 2026-10-23 by Kling 4.0 (`kling-4`, `kling-4-keyframes`) and nothing else: the two ids
// join every catalog-derived model enum and the character-reference provider list, and
// `generate_video` gains `character_references[].extra_image_urls` (a Kling subject takes 2-4
// images) and `keep_original_sound` (a reference video's own sound), each one clause. No tool was
// added, so the fixture does NOT move. Measured by this suite: 496_450 total − 496_133 = 317 B,
// after trimming generate_video back under the per-tool budget; the 73 B of headroom carry across.
const KLING_4_MODELS_BYTES = 317

// RAISED 2026-10-23 by `list_jobs`'s `sources` filter and nothing else: the owner can list what
// their MCP clients made (`sources: ["mcp"]`), the same filter `GET /v1/jobs?source=` gained. One
// optional argument, the eight-value caller-kind enum plus a one-clause description. No tool was
// added, so the fixture does NOT move. Measured by this suite: 496_638 total − 496_450 = 188 B;
// the 73 B of headroom carry across.
const LIST_JOBS_SOURCES_BYTES = 188

// RAISED 2026-10-25 by Cast Swap's second engine and nothing else: `video_remake` takes `engine`
// ("seedance-2-5" | "kling-4") with its resolutions named in `resolution` / `draft` and the
// description, and `kling_length` (how a kling-4 run fits the clip to whole seconds); `estimate_full_quality` / `full_quality` say a kling-4 720p run's Full Quality is
// a new take; `get_trend` / `estimate_trend` / `run_trend` name the trend's engine and its
// resolutions. No tool was added, so the fixture does NOT move. Measured by this suite: 497_597
// total − 496_638 = 959 B; the 73 B of headroom carry across.
const CAST_SWAP_ENGINE_BYTES = 959

// MCP conversations as flows: the verbs whose calls become conversation nodes (FLOW_TOOLS, the
// route mappers in flows/mappers/) take an optional `user_request` (the user's own words, 115 B)
// and `flow_id` ("new" or a flow to continue, 120 B). The list is measured as a public /mcp
// client receives it, with a conversation on the session. No tool was added, so the fixture does
// NOT move. Measured: +235 B on each of the 33 flow tools; 505_353 total − 497_598 = 7_755 B.
// The largest, generate_image (9_342 B) and generate_video (9_322 B), pass the per-tool figure by
// 235 B at most.
const USER_REQUEST_ARG_PER_TOOL_BYTES = 235
const USER_REQUEST_ARG_TOTAL_BYTES = 7_755

// Trends show their original: `get_trend` names the trend's `original` (the clip it recasts, with
// its preview start), a slot's `hintImageUrl` and that `examples` may be empty; `estimate_trend` /
// `run_trend` (one shared input shape) say an optional slot left out on a trend with no example
// stays as in the original, and to leave `example` out there. No tool was added, so the fixture
// does NOT move. Measured: 505_576 total − 505_352 = 224 B; the 73 B of headroom carry across.
const TRENDS_ORIGINAL_BYTES = 224

// RAISED 2026-10-25 by Cast Swap's face mask target and nothing else: `video_remake`'s
// `face_masking` takes `target` ("face" | "head", default "head") with a one-clause description of
// each. No tool was added, so the fixture does NOT move. Measured by this suite: 505_985 total −
// 505_812 = 173 B; the 64 B of headroom carry across.
const FACE_MASK_TARGET_BYTES = 173

// LOWERED 2026-10-25 by Video Remake: `video_remake` no longer lists `face_masking` (Nodaro sets it
// per engine) or `kling_length` (an older client's is still read, unlisted, as `motion_length`), its
// engines were "motion-pro" / "motion-lite" (renamed since, below), and the video_remake / trend / Full Quality descriptions
// name Video Remake. No tool was added or removed, so the fixture does NOT move. Measured by this
// suite: 504_667 total − 505_985 = −1_318 B; the 64 B of headroom carry across.
const NODARO_MOTION_BYTES = -1_318
// Topaz video upscale moved to Replicate (decided 2026-10-25), whose lever is an absolute target:
// `video_upscale` gains `target_resolution` (720p / 1080p / 4k) and `target_fps` (15–60), and
// says it is metered; `upscale_factor` stays as the legacy lever with a one-line pointer. No tool
// was added, so the fixture does NOT move. Measured: 505_875 total − 505_576 = 299 B; the 73 B of
// headroom carry across.
const TOPAZ_VIDEO_TARGET_BYTES = 299

// The Trash and Move for generation sessions and jobs: two new tools, `list_trash` (jobs:read)
// and `restore_job` (assets:write); `read_session` takes `removed`; `update_session` takes
// `move_job_ids` + `from_session_id` and `restore_job_ids` and says a removal goes to the
// Trash; `list_jobs` takes `project_id`, `in_session` and `with_sessions`. Two tools added: the
// cloud/all, cloud/jobs and community/all membership fixtures move. Measured: 509_474 total −
// 505_812 = 3_662 B.
const SESSIONS_TRASH_BYTES = 3_662

// RAISED 2026-10-26 by the Video Remake engine rename: "motion-pro" / "motion-lite" became
// "nodaro-prism" / "nodaro-pulse" ("Nodaro Prism" / "Nodaro Pulse") in the
// video_remake, trend and Full Quality descriptions and the engine enum (the earlier ids are still
// read, unlisted). No tool was added, so the fixture does NOT move. Measured by this suite:
// 508_641 total − 508_613 = 28 B; the 79 B of headroom carry across.
const NODARO_MOTION_RENAME_BYTES = 28

// RAISED 2026-10-27 by Video Remake's style and nothing else: `video_remake` takes `style`
// ("precise" | "motion") with a one-sentence description. No tool was added, so the fixture does
// NOT move. Measured by this suite: 509_243 total − 508_981 = 262 B; the headroom carries across.
const CAST_SWAP_STYLE_BYTES = 262

// RAISED 2026-10-28 by the Full depth wording and nothing else: `estimate_trend` / `run_trend`
// say that a Full depth trend fills an empty optional slot with its default image (else the
// original's look), never an example's. No tool was added, so the fixture does NOT move.
// Measured by this suite: 509_573 total − 509_243 = 330 B (165 B on each of the two tools).
const TRENDS_FULL_DEPTH_WORDING_BYTES = 330

// A job's charge is its run's: the job envelope (`get_job` / `wait_for_job` outputSchema) gains
// `creditsHeld` (the run's hold, its steps' included) and `creditsReleased`, and the get_job and
// list_jobs descriptions say `creditsCharged` / `credits_charged` include the run's steps. No tool
// was added, so the fixture does NOT move. Measured by this suite: 508_953 total against the 508_692 budget = 261 B (no headroom left).
const RUN_CHARGE_STEPS_BYTES = 261

// RAISED 2026-10-29 by a trend that hides its original, and nothing else: `get_trend`'s
// description says its original is then its first example. No tool was added, so the fixture
// does NOT move. Measured by this suite: 509_616 total − 509_573 = 43 B (no headroom left).
const TRENDS_HIDE_ORIGINAL_BYTES = 43

// RAISED 2026-10-29 by the trend `example` numbering, and nothing else: `estimate_trend` /
// `run_trend` (one shared input shape) say `example` numbers the examples as get_trend lists them.
// No tool was added, so the fixture does NOT move. Measured by this suite: 509_682 total − 509_616
// = 66 B (33 B on each of the two tools; no headroom left).
const TRENDS_EXAMPLE_NUMBERING_BYTES = 66

// RAISED 2026-11-02 by a job waiting for a free slot, and nothing else: `get_job` lists `queued`
// among its statuses and says its guidance gives the place in line; `wait_for_job` says such a job
// answers `timeout` with its place in line. No tool was added, so the fixture does NOT move.
// Measured by this suite on top of the Style raise below: 509_914 total − 509_723 = 191 B
// (no headroom left).
const JOB_QUEUE_WORDING_BYTES = 191

// RAISED 2026-11-02 by Video Remake's Style choice, and nothing else: `video_remake`'s `style` says
// a style an admin forced for the engine overrides it. No tool was added, so the fixture does NOT
// move. Measured by this suite: 509_723 total − 509_682 = 41 B (no headroom left).
const CAST_SWAP_STYLE_FORCED_BYTES = 41

// RAISED 2026-11-03 by Video Remake's art style, and nothing else: `video_remake` takes `art_style`
// (a `style` picker catalog id of 1–100 characters, sent as `direction.style`) with a
// three-sentence description. No tool was added, so the fixture does NOT move. Measured by this
// suite: 510_229 total − 509_914 = 315 B, all of it video_remake's (7_394 → 7_709 B, under the
// per-tool budget; no headroom left).
const CAST_SWAP_ART_STYLE_BYTES = 315

// RAISED 2026-11-03 by Video Remake's style-only runs, and nothing else: `video_remake`'s `roles`
// says an art style alone is enough on a nodaro-prism Flex run where the engine takes style-only
// runs, and `art_style` says it then restyles the whole clip. No tool was added, so the fixture
// does NOT move. Measured by this suite: 510_450 total − 510_229 = 221 B, all of it video_remake's
// (under the per-tool budget; no headroom left).
const CAST_SWAP_STYLE_ONLY_BYTES = 221

// RAISED 2026-11-08 by the speech file and the voice favorites, and nothing else:
// `generate_speech` gains ONE argument, `output_format` (the audio file to deliver, one clause),
// and two tools are ADDED — `list_voice_favorites` (the user's starred voices, newest first — no
// arguments) and `favorite_voice` (star or unstar a voice with the kind, name and preview it
// shows by) — so the membership fixture moves too (both `all` sets). Measured by this suite:
// 515_416 total − 513_263 = 2_153 B, the argument and the two definitions together (each far
// under the per-tool budget; the descriptions are one paragraph and the arguments one clause).
const VOICE_FAVORITES_TOOLS_BYTES = 2_153

// RAISED 2026-11-09 by GPT Image 2.6 and the background setting, and nothing else: three model
// ids in generate_image's and the edit tools' model lists, and one short `background` argument
// on generate_image and modify_image. `generate_image` is the one tool past the per-tool budget.
// No tool was added, so the fixture does NOT move.
const GPT_IMAGE_2_6_PER_TOOL_BYTES = 208
// Measured by this suite: 515_960 total − 515_416 = 544 B, the same two changes across the tools,
// plus the Auto, Extra High and Max values and the short quality hint.
const GPT_IMAGE_2_6_TOTAL_BYTES = 544
// Gemini Omni Flash 1.2: its id in the video verbs' provider lists, and its
// reference caps in the descriptions of `generate_video` / `animate_image`.
const GEMINI_OMNI_FLASH_1_2_BYTES = 109
// RAISED by `overlay_images` taking video layers, and nothing else: a layer's `video_url` /
// `video_asset_id` and `sound: { volume }`, the tool's `layout` and `base_box` (the six box
// fields), and one sentence of its description in place of the one that said the base audio
// is always untouched. No tool was added, so the fixture does NOT move. Measured by this suite
// on the same tree with and without the change: 517_228 total − 516_069 = 1_159 B
// (overlay_images 3_805 → 4_964 B, under the per-tool budget); the list keeps the headroom it had.
const VIDEO_OVERLAY_VIDEO_LAYERS_BYTES = 1_159
// RAISED 2026-11-10 by one NEW tool, `estimate_use_case` (verbs-use-case-estimate.ts: one quote for
// every offered podcast use-case node, keyed by `node_type`, its `input` the node's run-tool
// arguments, validated and posted by that verb's own input), and nothing else. Registered beside the
// run verbs and gated the same way, so BOTH the cloud/all AND the community/all fixtures move by
// exactly that name. Measured by this suite on the same tree with and without it: 517_338 total −
// 516_324 = 1_014 B, far under the per-tool budget. Moving the five run verbs' arguments into
// shared inputs changed none of their bytes (measured before and after).
const ESTIMATE_USE_CASE_TOOL_BYTES = 1_014
// RAISED 2026-11-10 by one NEW tool, `speaker_view` (verbs-speaker-view.ts: the MCP face of
// POST /v1/speaker-view — an edit, or a whole video with its diarized transcript, rendered with the
// speakers laid out on screen; no face tracks), and nothing else. Registered beside switch_cameras
// inside hasCredits() (the route is the Cloud plugin's), so only the cloud/all fixture moves, by that
// one name. Measured by this suite on the same tree with and without it: 521_417 total − 517_338 =
// 4_079 B, under the per-tool budget.
const SPEAKER_VIEW_TOOL_BYTES = 4_079
// RAISED 2026-11-10 by `speaker_view`'s crops taking the route's limits in the schema (ids of 200
// characters at most, 500 crops at most; inside the frame is a refinement, which costs nothing on the
// wire), and nothing else. Measured by this suite on the same tree with and without it:
// 521_372 total − 521_325 = 47 B (speaker_view 4_079 → 4_126).
const SPEAKER_VIEW_REGION_LIMITS_BYTES = 47

// RAISED 2026-11-10 by `errorDetail` on the job envelope (`JOB_VIEW_SCHEMA`, the outputSchema of
// get_job and wait_for_job): the provider's own words for a failure beside `errorMessage`, with
// its one-sentence description. No tool was added, so the fixture does NOT move. Measured by this
// suite on the same dev tree: 516_452 total − 516_332 = 120 B.
const JOB_ERROR_DETAIL_BYTES = 120

// RAISED 2026-11-09 by the owned-settings guard on `update_workflow_json`, and nothing else: its
// `settings` argument gains a one-sentence description (a stored key another writer owns —
// `studio`, `mcpConversation`, `mcpHub` — comes back unchanged or the write is refused), and
// `delta.set.settings` says what the server does (merged key by key) instead of "replaces
// wholesale", which it never did. No tool was added, so the fixture does NOT move. Measured by
// this suite: 516_188 total − 515_926 = 262 B, both on update_workflow_json (far under the
// per-tool budget).
const OWNED_SETTINGS_GUARD_BYTES = 262

// RAISED 2026-11-10 by GPT Image 2.6's output formats, and nothing else: four short arguments
// (`output_format`, `gif_frames`, `gif_frame_duration_ms`, `svg_level`, one clause each, plain
// strings and numbers normalized by `_image-format-args.ts`) on generate_image, modify_image and
// image_to_image. `generate_image` is the one tool past the per-tool budget (9_546 → 9_884 B).
// No tool was added, so the fixture does NOT move. Measured by this suite on the same tree with
// and without them: 522_444 total − 521_430 = 1_014 B, the four arguments on the three tools.
const GPT_IMAGE_2_6_FORMAT_PER_TOOL_BYTES = 334
const GPT_IMAGE_2_6_FORMAT_TOTAL_BYTES = 1_014

// RAISED 2026-11-11 by Extend Video's Seedance split, and nothing else: `extend_video` offers
// `seedance-2-5-extend` and `seedance-2-0-extend` where it offered one Seedance id, its Seedance-only
// arguments name both, and `duration` states each model's window (4–30 s and 4–15 s, now listed up to
// 30). No tool was added, so the fixture does NOT move. Measured by this suite on the same tree with
// and without it: extend_video 2_722 → 2_974 B.
const EXTEND_SEEDANCE_SPLIT_BYTES = 252

// RAISED 2026-11-12 by Kling 4 joining Extend Video, and nothing else: `extend_video` offers
// `kling-4-extend` beside the Seedance providers, its URL arguments name it, `duration` states its
// 3–30 s window (default 5), `resolution` names each model's own resolutions, and the sound switch and
// reference images name the Seedance providers the route takes them on. No tool was added, so the
// fixture does NOT move. Measured by this suite on the same tree with and without it: extend_video
// 3_209 → 3_398 B (total 528_925 → 529_114).
const EXTEND_KLING_4_BYTES = 189

// RAISED 2026-11-13 by PixVerse V6 joining Extend Video, and nothing else: `extend_video` offers
// `pixverse-v6-extend` beside the other URL extends, its URL arguments name it, `duration` states its
// 1–15 s window (default 5), `resolution` names its 360p / 540p / 720p / 1080p (the enum, now ascending,
// gains 360p and 540p), and the sound switch names it beside the Seedance providers. The description says
// the URL extends stitch what happens next onto the source. No tool was added, so the fixture does NOT
// move. Measured by this suite on the same tree with and without it: extend_video 3_398 → 3_603 B
// (total 530_437 → 530_642).
const EXTEND_PIXVERSE_V6_BYTES = 205

// RAISED 2026-11-13 by Grok joining Extend Video, and nothing else: `extend_video` offers `grok-extend`,
// the description says it continues only a Grok Imagine video made here, by its task id, adding 6 or 10 s
// at that video's resolution, `task_id` names it beside VEO and Runway, and `duration` states its 6 or
// 10 s (default 6). No tool was added, so the fixture does NOT move. Measured by this suite on the same
// tree with and without it: total 530_595 → 530_864.
const EXTEND_GROK_BYTES = 269

// RAISED 2026-11-11 by image_to_image's `mask_url` naming the models that take a mask
// (`I2I_MASK_SUPPORT`, now with GPT Image 2.6 Flare's and Sunburst's edits), and that it is
// refused with a GIF or an SVG, and nothing else. No tool was added, so the fixture does NOT move.
// Measured by this suite: 522_636 total − 522_510 = 126 B, all on image_to_image.
const I2I_MASK_MODELS_BYTES = 126
// RAISED 2026-11-11 by `mask_url` on modify_image (the same argument image_to_image takes, its
// description shared), and nothing else. No tool was added, so the fixture does NOT move. Measured
// by this suite: 522_874 total − 522_636 = 238 B, all on modify_image.
const MODIFY_IMAGE_MASK_BYTES = 238
// RAISED 2026-11-11 by `reference_task_type` on generate_video (what a Seedance 2.5 run's
// references are for: auto, reference, edit or extend, and that edit takes the reference video's
// own ratio and length while extend runs adaptive at a set length), and nothing else. No tool was
// added, so the fixture does NOT move. Measured by this suite: 523_128 total − 522_874 = 254 B, all
// on generate_video (9_470 → 9_724 B, under the per-tool budget).
const SEEDANCE_REFERENCE_TASK_TYPE_ARG_BYTES = 254
// RAISED 2026-11-11 by video_upscale's `nodaro-video-upscale` model (its line in the
// description, its target_resolution values 1080p / 2k / 4k, and the two source arguments
// naming it), and nothing else. No tool was added, so the fixture does NOT move. Measured by
// this suite: 523_307 total − 522_874 = 433 B, all on video_upscale.
const NODARO_VIDEO_UPSCALE_BYTES = 433
// RAISED 2026-11-11 by Seedream 5.5 (`seedream-5-5` t2i + `seedream-5-5-i2i`), and nothing else:
// it widens the model lists generate_image / modify_image / image_to_image already carry, adds
// `1.5K` (its middle size) to generate_image's resolution note and image_to_image's resolution
// enum, and the background note says the 1K limit on a transparent background is GPT Image's
// (Seedream 5.5 renders one at every size), and image_to_image's reference note names its 9
// (with the source, 10). No tool was added, so the fixture does NOT move.
// `generate_image` is the one tool past the per-tool budget (9_916 → 9_940 B, after MiniMax H3
// Image's raise below). Measured by this suite: 523_053 total − 522_964 before = 89 B
// (generate_image 24, modify_image 21, image_to_image 44).
const SEEDREAM_5_5_PER_TOOL_BYTES = 24
const SEEDREAM_5_5_TOTAL_BYTES = 89
// RAISED 2026-11-11 by Kling 4.0 Flash (`kling-4-flash`) and nothing else: the id joins every
// catalog-derived model enum and the character-reference provider list, and generate_video's
// reference-video / reference-audio / extra-image / keep-original-sound descriptions name it (each
// voice clip is a character's voice). No tool was added, so the fixture does NOT move. Measured by
// this suite on the same tree with and without it: 522_991 total − 522_874 = 117 B, plus 21 B when
// the reference-audio clause gained "if it has 2-4 images" (the clip goes to character N only when
// that character can carry a voice): 138 B.
const KLING_4_FLASH_MODELS_BYTES = 138
// RAISED 2026-11-12 by PixVerse V6 Max (`pixverse-v6-max`) and nothing else: the id joins the
// catalog-derived model lists of generate_video and animate_image (", pixverse-v6-max", 17 B each).
// No tool was added, so the fixture does NOT move. Measured by this suite on the same tree with and
// without it: 524_890 total − 524_856 = 34 B.
const PIXVERSE_V6_MAX_MODELS_BYTES = 34

// RAISED 2026-11-11 by MiniMax H3 Image, and nothing else: `minimax-h3-image` joins
// generate_image's derived model list, and its reference-image limit names the model beside
// GPT Image 2.6 (16 images). `generate_image` is the one tool past the per-tool budget
// (9_884 → 9_916 B). No tool was added, so the fixture does NOT move.
const MINIMAX_H3_IMAGE_PER_TOOL_BYTES = 32

// RAISED 2026-11-11 by OmniHuman 2.0, and nothing else: `omnihuman-2-0` joins lip_sync's
// derived model list with its per-second price (15 s and the 4 s minimum), and the
// `audio_duration_sec` / `resolution` notes say 2.0 measures its audio itself and is always
// 720p. No tool was added, so the fixture does NOT move. All on lip_sync, which is the only
// tool that names the model: on the tree merged with dev (2026-11-12) it measures 4_950 B;
// dev's own code measures 4_839 B against this tree's packages, where the model is listed as
// `, omnihuman-2-0 (duration-tiered)` (33 B), so 4_806 B without it — 144 B. (An earlier
// measure, against an older dev, read 139.)
const OMNIHUMAN_2_0_LIP_SYNC_BYTES = 144

// RAISED 2026-11-11 by one NEW tool, `split_into_layers` (verbs-split-into-layers.ts: the Split into
// Layers node's verb — one image split into a base picture and separate layers, with the output's
// shape, the layer-pixel caveat and the default run's charged price in its description), and nothing
// else. Registered beside `generate_mask` and gated like it (no credits gate: the route is core), so
// BOTH the cloud/all AND the community/all fixtures move by exactly that name. Measured from the
// tool's own definition as tools/list serves it (cloud, all scopes): 2_864 B with `layersNotSaved` in
// its output shape, far under the per-tool budget; +47 B (2026-11-12) for `baseUrl` in each layer's
// data (", baseUrl" in the shape and "(`baseUrl`: the base it was cut from)"), 2_911 B. The price
// figure is the bare row's charged credits, so a reprice that changes its digit count moves this by
// that many bytes.
const SPLIT_INTO_LAYERS_TOOL_BYTES = 2_911

// replace_audio (Nodaro Cloud: a client of the cloud plugin's POST /v1/replace-audio): the
// tool's own definition as tools/list serves it (cloud, all scopes) — the video, one music source
// (a file or a prompt), the mode and three levers. No price figure in it.
const REPLACE_AUDIO_TOOL_BYTES = 2_724

// RAISED 2026-11-11 by Nodaro Image Upscale on edit_image (the model in its `model` enum and its
// one line in the description, and `upscale_factor`'s 8 with which model takes which factors),
// and nothing else. No tool was added, so the fixture does NOT move. Measured by this suite:
// 523_132 total − 522_874 = 258 B, all on edit_image.
const NODARO_IMAGE_UPSCALE_BYTES = 258

// RAISED 2026-11-12 by three LLM ids added to the registry (kimi-k3.1-pro, gpt-6.1-terra,
// gemini-4-carbon): every tool whose `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists them
// (50 B per list, four lists), and nothing else moved. No tool was added, so the fixture does NOT
// move. Measured by this suite: 528_230 total with the ids − 528_030 without them = 200 B.
const LLM_REGISTRY_2026_11_IDS_BYTES = 200

// RAISED 2026-11-12 by `list_models`' `priceIds` naming the price key's effort suffix
// (`:effort-<level>`, the effort a call sends where it sets the price), and nothing else. No
// tool was added, so the fixture does NOT move. Measured by this suite: 528_285 total −
// 528_230 = 55 B, all on list_models, when it named gpt-6.1-terra; +7 B the same day when the
// wording stopped naming a model (528_781 − 528_774).
const LLM_PRICE_KEY_EFFORT_WORDING_BYTES = 62

// RAISED 2026-11-12 by FLUX Fill Pro's model-catalog entry (a deployment's model allow list can
// now name it): `flux-fill` joins the catalog-derived model lists of image_to_image and
// modify_image ("flux-fill, " in each), and nothing else. No tool was added, so the fixture does
// NOT move. Measured by this suite: 528_052 total − 528_030 = 22 B.
const FLUX_FILL_CATALOG_ENTRY_BYTES = 22

// RAISED 2026-11-12 by FLUX 3 Klein (`flux-3-klein` t2i + `flux-3-klein-i2i`), and nothing else:
// the two ids join the catalog-derived model lists generate_image, modify_image and image_to_image
// already carry, and image_to_image's reference note names its 9 (with the source, 10) beside
// Seedream 5.5's. No tool was added, so the fixture does NOT move. `generate_image` is the one tool
// past the per-tool budget (9_940 → 9_954 B). Measured by this suite: 66 B (generate_image 14,
// modify_image 18, image_to_image 34).
const FLUX_3_KLEIN_PER_TOOL_BYTES = 14
const FLUX_3_KLEIN_TOTAL_BYTES = 66

// RAISED 2026-11-22 by Kling Image 4.0 (`kling-image-4` t2i + `kling-image-4-i2i`), and nothing
// else: the two ids join the catalog-derived model lists, generate_image gains `image_set_count`
// (a set of 2-10 images from one job) and names 8K in its resolution note, image_to_image's
// resolution enum gains `8K` and its reference note names Kling Image 4.0. No tool was added, so
// the fixture does NOT move. Measured by this suite: 560_540 total − 560_198 = 342 B.
const KLING_IMAGE_4_TOTAL_BYTES = 342

// RAISED 2026-11-12 by Nemotron 3.5 Transcribe on `transcribe`, and nothing else: the tool gains
// a `model` arg (the TRANSCRIBE_PROVIDERS enum, ElevenLabs STT still the default) and a
// `target_language` arg (Nemotron's 32 translation targets), and its description and describes
// say which engine returns word timings, that Nemotron translates and how it is priced.
// `add_captions` does not move: its `transcribe_provider` enum is CAPTION_TRANSCRIBE_LANES, the
// three lanes it took before. No tool added, so the fixture does not move. Measured by this suite
// (before FLUX Fill's entry): 529_585 total − 528_463 = 1_122 B, all on transcribe (1_851 → 2_973 B).
const NEMOTRON_TRANSCRIBE_BYTES = 1_122

// RAISED 2026-11-12 by the Suno v4.5 Plus, v4.5 All and v4.5 model-catalog entries (a deployment's
// model allow list can now name them): their ids join generate_music's catalog-derived `model`
// enum (43 B) and the two hand-written model lists in its description (92 B), and nothing else.
// The Lip Sync entries move no tool (lip_sync's list is the route's own). No tool was added, so
// the fixture does NOT move. Measured by this suite: 528_916 total − 528_781 = 135 B, all on
// generate_music.
const SUNO_V4_5_CATALOG_ENTRIES_BYTES = 135

// RAISED 2026-11-12 by Google's Gemini speech models on generate_speech and list_voices (decided
// 2026-11-12), and nothing else: the four ids in each TTS_PROVIDERS enum (generate_speech's
// `model`, list_voices' new `model`), generate_speech's lines on the Gemini voices, tags and
// direction, its four new arguments (`style_direction`, `pace` and `accent` with their lists,
// `audio_profile`), list_voices' sentence on `model`, and the `voice_id` describe's note that a
// Gemini model takes only its own voices. No tool was added, so the fixture does NOT move.
// Measured by this suite: 530_265 total − 528_781 = 1_484 B.
const GEMINI_TTS_BYTES = 1_484

// RAISED 2026-11-13 by two-speaker dialogue on the Gemini speech models (decided 2026-11-12), and
// nothing else: the four ids in generate_dialogue's `model` enum (DIALOGUE_PROVIDERS), its lines on
// the Gemini models, the line's `style_direction`, the `speakers` argument (each voice's style, pace
// and accent with their lists, audio profile), `filler_words` and `output_format` (decided
// 2026-11-13). No tool was added, so the fixture does NOT move. Measured by this suite: 1_512 B,
// then 223 B for `output_format` (533_861 total − 533_638) = 1_735 B.
const GEMINI_DIALOGUE_BYTES = 1_735

// RAISED 2026-11-13 by the one-off voice clone on Gemini 3.8 Flash (decided 2026-11-13), and nothing
// else: generate_speech's `replica` (its two links, the consent sentence the recording reads, the line
// on who and what), and a generate_dialogue speaker's shorter `replica`. No tool was added, so the
// fixture does NOT move. Measured by this suite: 534_959 total − 533_861 = 1_098 B, then 405 B for the
// required `consent` on both (the user's confirmation, its sentence in generate_speech's): 1_503 B.
const GEMINI_REPLICA_BYTES = 1_503

// RAISED 2026-11-13 by Nemotron 3.5 Transcribe joining Add Captions' engines, and nothing else:
// `add_captions`'s `transcribe_provider` enum (CAPTION_TRANSCRIBE_LANES) gains its id (26 B); its
// describe was tightened (−14 B) to keep add_captions inside its own headroom
// (add-captions-max-words-per-line.test.ts), the price living in its skill. No tool added, so the
// fixture does not move. 12 B, all on add_captions.
const ADD_CAPTIONS_NEMOTRON_BYTES = 12

// RAISED 2026-11-13 by video subjects on Kling 4.0 / Kling 4.0 Flash, and nothing else:
// generate_video's `character_references` items gain `video_url` (a 3-8 s clip of the
// character, sent as a video subject), and the Flash voice note in `reference_audio_urls`
// now says a clip binds to a character that is a subject (images or a clip). No tool was
// added, so the fixture does NOT move. Measured by this suite: 530_952 total − 530_864 =
// 88 B, all on generate_video (9_864 → 9_952 B, inside the per-tool budget).
const KLING_4_VIDEO_SUBJECT_BYTES = 88

// RAISED 2026-11-12 by a dub's tools after it is made, and nothing else: three tools are
// ADDED — `get_dubbing` (a dub's languages, speakers and original speech, or one language's
// segments a page at a time: 1_454 B), `get_dubbing_captions` (its captions as the text of an
// SRT or WebVTT file: 946 B) and `add_dubbing_language` (a language added to the dub, answered
// as the job that delivers it: 1_303 B) — so the membership fixture moves too (both `all` sets;
// they register in every edition). Measured by this suite: 539_375 total − 535_672 = 3_703 B,
// the three definitions together (each far under the per-tool budget).
const DUBBING_TOOLS_BYTES = 3_703
// RAISED 2026-11-15 by one NEW tool, `generate_text` (verbs-generate-text.ts: Generate Text on any
// LLM with images, videos, audio and PDFs to read, answered whole in the call's own result), and
// nothing else. It registers in every edition, so both `all` membership sets move by exactly that
// name. Measured by this suite on the same tree with and without it: 543_148 total − 539_408 =
// 3_740 B, the one definition (2_060 B of it the LLM levers every LLM tool carries), far under the
// per-tool budget; the list keeps the 28 B of headroom it had.
const GENERATE_TEXT_TOOL_BYTES = 3_740
// RAISED 2026-11-16 by `generate_text` handing a slow call on, and nothing else: one sentence of
// its description (a call still running after 40 s answers with its job id, `wait_for_job` then
// gives the answer) and `status` in its output, with `text` no longer required there. No tool was
// added, so the fixture does NOT move. Measured by this suite on the same tree with and without
// the change: 543_301 total − 543_148 = 153 B (generate_text 3_740 → 3_893 B, under the per-tool
// budget); the list keeps the 28 B of headroom it had.
const GENERATE_TEXT_HANDOFF_BYTES = 153

// RAISED 2026-11-16 by Seedance 2.5 Flash (`seedance-2-5-flash`), and nothing else: the id joins the
// catalog-derived model lists generate_video and animate_image already carry ("Recommended: …"), and
// modify_video's model and resolution notes name it beside `seedance-2-5`. No tool was added, so the
// fixture does NOT move. With the change this suite measures `generate_video` at 9_972 B, 18 B
// over the earlier 9_954 B per-tool budget (the model list; its other notes were left as they were).
const SEEDANCE_2_5_FLASH_PER_TOOL_BYTES = 18
// RAISED 2026-11-16 (decided that day): generate_video's and animate_image's reference notes name
// Seedance 2.5 Flash's 10 / 5 / 5 caps and that a call over them is refused rather than cut. With
// it this suite measures `generate_video` at 10_048 B, 76 B over the per-tool budget above.
const SEEDANCE_2_5_FLASH_REFERENCE_LIMIT_PER_TOOL_BYTES = 76
// The whole list grows by those notes in generate_video and animate_image, and by lip_sync's model
// list, which now prices each Seedance model as its 8-second clip at 720p instead of "duration-tiered"
// (decided 2026-11-16). With them this suite measures 543_783 B in all, 325 B over the 543_458 B it
// measured before them.
const SEEDANCE_2_5_FLASH_REFERENCE_LIMIT_TOTAL_BYTES = 325
// The whole list grows by the same model-list entries in generate_video, animate_image and
// modify_video, plus modify_video's two notes. With the change this suite measures 543_458 B in
// all; the earlier budget was 543_329 B with 28 B of headroom (543_301 B), so the change adds 157 B.
const SEEDANCE_2_5_FLASH_TOTAL_BYTES = 157

// RAISED 2026-11-16 by Seedance 2.5 Flash Extend (`seedance-2-5-flash-extend`), and nothing else:
// extend_video's model enum and its catalog-derived notes (the URL models, their lengths and
// resolutions, the reference-image and sound providers) name the new provider. No tool was added, so
// the fixture does NOT move. With the change this suite measures 544_044 B in all, 261 B over the
// 543_783 B it measured before it; the list keeps the 28 B of headroom it had, and extend_video is
// nowhere near the per-tool budget.
const SEEDANCE_2_5_FLASH_EXTEND_TOTAL_BYTES = 261

// RAISED 2026-11-16 by one LLM id added to the registry (gemini-4-hydrogen): every tool whose
// `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists it (20 B per list, five lists:
// generate_text, image_to_text, analyze_prompt, generate_prompt, enhance_prompt), and nothing
// else moved. No tool was added, so the membership fixture does NOT move (the recorded tool list,
// tool-list-wire.json, does). Measured by this suite on top of Seedance 2.5 Flash Extend: 544_144 B in all, 100 B over the 544_044 B it measured before it.
const GEMINI_4_HYDROGEN_ID_BYTES = 100

// RAISED 2026-11-17 by character references on Gemini Omni Flash 1.2, and nothing else:
// generate_video's `character_references` note lists the models that take them, read from
// VIDEO_REF_LIMITS_BY_PROVIDER, and now names `gemini-omni-flash-1-2` (" / gemini-omni-flash-1-2",
// 24 B). No tool was added, so the membership fixture does NOT move (the recorded tool list,
// tool-list-wire.json, does). generate_video measures 10_072 B, 24 B over the 10_048 B per-tool
// budget it sat exactly at. Measured by this suite on top of Gemini 4 Hydrogen: 544_168 B in all,
// 24 B over the 544_144 B it measured before it; the list keeps its 28 B of headroom.
const OMNI_FLASH_1_2_CHARACTERS_BYTES = 24
// RAISED 2026-11-17 by Gemini Omni Flash 1.2 Extend (`gemini-omni-flash-1-2-extend`), and nothing
// else: extend_video's model enum, its catalog-derived notes (the URL models, their lengths and
// resolutions — 4k joins the resolution enum) and one sentence of its description (the two shapes it
// takes, its price for 8 s at 720p, and that it does not continue dialogue) name the new provider. No
// tool was added, so the membership fixture does NOT move. Measured by this suite before character
// references on Gemini Omni Flash 1.2 landed: 544_628 B in all, 484 B over the 544_144 B it measured
// before it. With both, this suite measures 544_652 B in all; the list keeps its 28 B of headroom,
// and extend_video is nowhere near the per-tool budget.
const GEMINI_OMNI_FLASH_1_2_EXTEND_TOTAL_BYTES = 484

// RAISED 2026-11-17 by generate_text's description naming no vendor, and nothing else: "Video and
// audio need a Gemini model" now reads "… need a model that reads video or audio" (19 B more), since
// Gemini 4 Argon is a Gemini model that reads neither. No tool was added, so the membership fixture
// does NOT move (the recorded tool list, tool-list-wire.json, does). Measured by this suite on top of
// Omni Flash 1.2's character references: 544_187 B in all, 19 B over the 544_168 B it measured
// before it; the list keeps its 28 B of headroom.
const GENERATE_TEXT_MEDIA_WORDING_BYTES = 19

// RAISED 2026-11-17 by Suno Speech, Suno Cover by id and Suno stems to WAV (decided that day): one
// tool was added, `suno_speech` (so the membership fixture moves), `suno_cover` gained `task_id` /
// `audio_id` and its cover-by-id note, and `suno_convert_wav` gained `stem` (an enum of the four
// pips and every result field of a separation) and its note. None of the three is near the per-tool
// budget. Measured by this suite on top of Gemini Omni Flash 1.2 Extend and generate_text's media
// wording: 548_722 B in all, 4_051 B over the 544_671 B it measured before them; the list keeps its
// 28 B of headroom.
const SUNO_SPEECH_COVER_ID_STEM_WAV_BYTES = 4_051

// RAISED 2026-11-17 by competitor search terms (decided that day): `add_competitor` gained
// `search_terms` (phrases or #hashtags searched instead of the brand's name, capped by the plan)
// and says no website is needed. No tool was added, so the membership fixture does NOT move. Not
// near the per-tool budget. Measured by this suite on top of the Suno raise: 549_013 B in all,
// 291 B over the 548_722 B it measured before; the list keeps its 28 B of headroom.
const COMPETITOR_SEARCH_TERMS_BYTES = 291
// RAISED by a trend slot's original look and nothing else: `get_trend` names a slot's
// `defaultImages` (an optional slot's pictures of that role as in the original). No tool was
// added, so the fixture does NOT move. Measured by this suite on top of the competitor search
// terms: 45 B over what it measured before; the list keeps its 28 B of headroom.
// LOWERED by the empty optional slot rule: estimate_trend's and run_trend's `slots` and `example`
// descriptions say what an optional slot left out takes in fewer words, 21 B less in each (42 B in
// all). Measured by this suite: 549_022 B in all; the budget comes down by the same 42 B, so the
// list keeps the headroom it had before.
// RAISED again by a slot's `emptyFill`: `get_trend` names it (what a run takes for an optional slot
// left out: default, example or original), 55 B more. No tool was added, so the membership fixture
// does NOT move. Measured by this suite: 549_077 B in all; the list keeps the same headroom.
// LOWERED by the hidden-original fill: the `slots` wording of estimate_trend and run_trend no longer
// says a trend that hides its original fills from the example, 36 B less in each (72 B in all).
// Measured by this suite: 552_774 B in all before, 552_702 B after; the list keeps its headroom.
const TRENDS_ORIGINAL_LOOK_BYTES = 45 - 42 + 55 - 72
// RAISED 2026-11-18 by one NEW tool, `make_podcast_pack` (verbs-use-case-pack.ts: the MCP face of
// POST /v1/podcast-pack — several podcast tools on one recording for one price — and, with
// `estimate_only`, of its quote), and nothing else. Registered beside the use-case verbs and gated
// the same way, so BOTH the cloud/all AND the community/all fixtures move by exactly that name. Each
// tool's arguments are an open record checked at call time against its run verb's own shape (the
// five shapes nested would be past the per-tool budget); the recording fields are the shared ones.
// Measured by this suite on the same tree with and without it: 552_188 total − 548_722 = 3_466 B,
// far under the per-tool budget; the list keeps its 28 B of headroom. Its `pack_job_id` (start, free
// and once, a tool its pack paid for that did not start) then added 552_508 − 552_188 = 320 B: 3_786 B,
// the same 28 B of headroom.
const PODCAST_PACK_TOOL_BYTES = 3_786
// RAISED by modify_video's wording and nothing else: its description and its `model`, `audio` and
// `multi_shots` arguments say what the two Wan 2.6 video-to-video models do (a new clip featuring
// the input video's subject, not an edit of the clip) and which models edit the clip itself. No tool
// was added, so the membership fixtures do NOT move. Measured by this suite on the same tree with
// the wording before and after: 555_530 B, then 556_034 B, 504 B more; the list keeps the headroom
// it had.
const WAN_REFERENCE_TO_VIDEO_WORDING_BYTES = 504
// RAISED 2026-11-18 by Tighten Episode's pauses (decided that day): `tighten_episode` (and
// `estimate_use_case` through it) gained `tightness` (`light` / `standard` / `tight`, how far long
// pauses are shortened), its description trimmed to the three levels' numbers. No tool was added,
// so the membership fixture does NOT move (the recorded tool list, tool-list-wire.json, does). Not
// near the per-tool budget. Measured by this suite on top of modify_video's wording, on the same
// tree with and without it: 556_233 total − 556_034 = 199 B; the list keeps the 7 B of headroom it
// had.
const TIGHTEN_TIGHTNESS_BYTES = 199
// RAISED by modify_video's wording and nothing else: its description and its `model` and `resolution`
// arguments name Seedance 2.5 edit as the default, send a restyle to `video_remake` and keep the two
// Wan 2.6 models out of any edit. No tool was added, so the membership fixtures do NOT move. Measured
// by this suite on the same tree with the wording before and after (on top of the pauses above): 556_233 B, then 556_290 B, 57 B
// more; the list keeps the headroom it had.
const MODIFY_VIDEO_DEFAULT_EDIT_WORDING_BYTES = 57
// RAISED by the wording of the three ways to change a video, and nothing else. No tool was added,
// so the membership fixtures do NOT move. `modify_video` lists Video Remake's two engines first, as
// the recommended way to edit a clip (a call that names one, or names no model, answers a quote and
// runs nothing), then the models that run at once, and lists the quote's output key; `video_remake`
// leads with the words an agent searches by (edit, modify, restyle, remake, motion transfer);
// `start_recast` leads with its own (recreate, reshoot, remix); `motion_transfer` recommends Video
// Remake; each names the others in one sentence. Measured by this suite on the same tree before and
// after: 555_964 B, then 557_979 B, 2_015 B more. 333 B of it fitted the headroom the list had;
// the budget is raised by the 1_682 B that did not, so the list is left with none.
const VIDEO_LANES_WORDING_BYTES = 1_682
// RAISED by `video_remake`'s roles planned from the prompt, and nothing else: the tool gained the
// `reference_image_urls` argument (1–30 public https images) and one sentence of its description
// (pass loose reference images; the prompt may say who or what each replaces, and an image it does
// not mention is placed by best fit and marked a guess). No tool was added, so the membership
// fixtures do NOT move (the recorded tool list, tool-list-wire.json, does). Not near the per-tool
// budget (`video_remake` is 9_873 B). Measured by this suite on the same tree before and after:
// 557_979 B, then 558_715 B, 736 B more; the list had no headroom, so the budget is raised by all of
// it and the list is left with none.
const VIDEO_REMAKE_REFERENCE_IMAGES_BYTES = 736
// RAISED by `video_remake`'s 3D previz clips, and nothing else: the tool gained the arguments
// `clip_kind` ("footage" | "previz": a previz clip is rendered into the run's look, not edited),
// `previz_lighting` and `previz_sound`, and a `subject` on each of its four role kinds (said in full
// on a person role, pointed at from the other three). No tool was added, so the membership fixtures
// do NOT move (the recorded tool list, tool-list-wire.json, does). Measured by this suite on the
// same tree before and after: `video_remake` 9_873 B, then 10_850 B, 977 B more, and the list by the
// same 977 B; the list had no headroom, so its budget is raised by all of it and is left with none.
const VIDEO_REMAKE_PREVIZ_BYTES = 977
// The same change against the per-tool budget: `video_remake` was 199 B under the budget of
// 10_072 B (where `generate_video` sits), and is 10_850 B with the arguments above, 778 B over it.
// Raised by exactly that: `video_remake` is now the largest tool, at the budget with no headroom.
const VIDEO_REMAKE_PREVIZ_PER_TOOL_BYTES = 778
// RAISED by `browse_uploads`'s `search` saying it also finds a song by its title (the Library search
// reads `metadata.name` beside the filename, migration 679), and nothing else. No tool was added, so
// the membership fixtures do NOT move, and the tool is nowhere near the per-tool budget. Measured by
// this suite on the same tree before and after: 558_715 B, then 558_740 B, 25 B more; the list had
// no headroom left.
const LIBRARY_SONG_NAME_SEARCH_BYTES = 25

// RAISED by the Face chip (decided 2026-11-20): `video_remake`'s person role takes `face`, and the slots of
// `estimate_trend` / `run_trend` take `face` beside body/outfit/hair. No tool was added, so the membership fixtures do
// NOT move (the recorded tool list, tool-list-wire.json, does). Measured by this suite on the same tree before and
// after: `video_remake` 10_850 B, then 11_001 B, 151 B more; the two trend tools 51 B more each; the list 253 B more.
// Neither budget had headroom, so each is raised by exactly that.
const ROLE_FACE_BYTES = 253
const ROLE_FACE_PER_TOOL_BYTES = 151

// RAISED 2026-11-22 by three LLM ids added to the registry (gemini-4-neon, gpt-6.2-sol,
// gpt-6.2-astra): every tool whose `llm_model` argument is `z.enum(LLM_MODEL_IDS)` lists them, and
// nothing else moved. No tool was added, so the membership fixture does NOT move (the recorded tool
// list, tool-list-wire.json, does). Measured by this suite with them: 560_198 B against the budget of
// 559_970 B, so the budget is raised by the 228 B over it and is left with none.
const KIE_LLMS_NEON_GPT_6_2_ID_BYTES = 228
// Suno Add Vocals / Add Instrumental take the caller's direction (2026-11-23): both tools gain
// audio_url, style, title, negative_tags, vocal_gender and the three weights, and Add Vocals its
// prompt, with one-line descriptions (the rest lives in the node skills). Measured by this suite:
// 562_037 B against the budget of 560_198 B, so the budget is raised by the 1_839 B over it.
const SUNO_ADD_TRACK_DIRECTION_BYTES = 1_839
// update_job (2026-11-23): rename a result and/or set its cover picture, the MCP face of
// PATCH /v1/jobs/:id. Measured by this suite: 563_234 B against the budget of 562_037 B,
// so the budget is raised by the 1_197 B the new tool adds. Its review round (2026-11-23) holds
// cover_url to the route's rule (at most 2048 characters, a web address) and names the files it
// takes ("one you uploaded or generated"): 565_723 B against 565_682 B, raised by those 41 B.
const UPDATE_JOB_TOOL_BYTES = 1_197 + 41

// RAISED by favorites for everything a person keeps (migration 688): one tool is ADDED —
// `favorite_catalog_option` (star or unstar a picker option by catalog and option id) — and two grow:
// `list_favorites` takes `kinds` (every kind of favorite in one list) and `favorite_asset` takes
// `asset_id` (a library file, an upload too). The membership fixtures move by that one tool. Measured
// by this suite on the same tree before and after: 560_198 B, then 562_646 B, 2_448 B more; the list
// had no headroom, so the budget is raised by exactly that. No tool moves near the per-tool budget.
const FAVORITES_EVERYTHING_BYTES = 2_448

// RAISED by the favorites review: `list_favorites` now says, in its description, that a page with
// `kinds` can be short — even empty — while its cursor is set, and that no total is given (its
// `totalCount` used to report the page's length). Measured by this suite on the same tree before
// and after: 565_682 B, then 565_916 B, 234 B more; the list had no headroom, so the budget is
// raised by exactly that. No tool moves near the per-tool budget.
const FAVORITES_PAGE_NOTE_BYTES = 234

// RAISED by LTX 2.5 (decided 2026-11-22): its two ids join the catalog-derived model lists of
// `generate_video` and `animate_image` (and the other video tools that list them), and both tools take
// an `fps` argument (the frame rate a model with a frame-rate setting renders). No tool was added, so
// the membership fixtures do NOT move (the recorded tool list, tool-list-wire.json, does). Measured by
// this suite on the same tree: the ids alone took the list from within its budget of 559_970 B to
// 560_022 B, and the argument to 560_376 B. Neither tool is near the per-tool budget (`generate_video`
// is 10_276 B). The list had no headroom, so its budget is raised by exactly the 406 B over it.
// Re-measured after merging dev's three LLM ids (raised above on their own tree): the two raises
// together leave the list 2 B over (560_606 B against 560_604 B), so this raise is 408 B.
const LTX_2_5_BYTES = 408

// RAISED 2026-11-23 by a price before the run for two video tools: one tool is ADDED —
// `replace_video_span` (Edit Video Pro: replace a span of time inside a video; `estimate_only` prices
// it) — and `relight_video` takes `estimate_only` and declares the `estimate` it answers. The
// membership fixture moves by that one tool (cloud/all). Measured by this suite on the same tree
// before and after: 566_313 B, then 569_035 B, 2_722 B more (`replace_video_span` 2_430 B,
// `relight_video` 2_448 → 2_740 B); the list had 52 B of headroom against its budget of 566_365 B,
// so the budget is raised by the 2_670 B over it and is left with none. Neither tool is near the
// per-tool budget.
const VIDEO_RUN_ESTIMATES_BYTES = 2_670

// RAISED by Video Remake's Flash choices (decided 2026-11-22): `video_remake`'s `engine` takes "nodaro-prism-flash" and
// "nodaro-pulse-flash" where the deployment offers them, and its description says what each renders. No tool was
// added, so the membership fixtures do NOT move (the recorded tool list, tool-list-wire.json, does). Measured by this
// suite on the same tree before and after: `video_remake` 11_001 B, then 11_243 B, 242 B more; the list 243 B more (measured on top of the LLM ids above).
// Neither budget had headroom, so each is raised by exactly that.
const FLASH_CHOICES_BYTES = 243
const FLASH_CHOICES_PER_TOOL_BYTES = 242

// RAISED by Video Remake's intent check (2026-11-24): `video_remake` takes `check_intent` (on the quote, a free check of
// whether the prompt asks for something Video Remake does not do) and `intent` (on the run, what the user did about a
// mismatch), and its description names the check in one sentence. No tool was added, so the membership fixtures do NOT
// move (the recorded tool list, tool-list-wire.json, does). Measured by this suite on the same tree before and after:
// `video_remake` 11_243 B, then 11_824 B, 581 B more; the list 581 B more. Neither budget had headroom, so each is raised
// by exactly that.
const REMAKE_INTENT_CHECK_BYTES = 581
const REMAKE_INTENT_CHECK_PER_TOOL_BYTES = 581

// RAISED by Video Remake's upscale choice (2026-11-24): `video_remake` takes `upscale` ("off" | "next": the result
// delivered at the next size), and its `resolution` note says it is the engine's size. No tool was added, so the
// membership fixtures do NOT move (the recorded tool list, tool-list-wire.json, does). Measured by this suite on the
// same tree before and after: `video_remake` 11_824 B, then 12_063 B, 239 B more; the list 239 B more. Neither budget had headroom, so each
// is raised by exactly what it measures.
const REMAKE_UPSCALE_CHOICE_PER_TOOL_BYTES = 239
const REMAKE_UPSCALE_CHOICE_BYTES = 239

// RAISED by Video Remake's 1080p → 4K upscale (2026-11-24): the `upscale` note on `video_remake` names the 4K step
// ("480p→720p→1080p→4K"). No tool was added, so the membership fixtures do NOT move (tool-list-wire.json does).
// Measured by this suite on the same tree before and after: `video_remake` 12_063 B, then 12_066 B, 3 B more.
// The list: 570_397 B, then 570_400 B, 3 B more. Neither budget had headroom, so each is raised by exactly
// what it measures.
const REMAKE_UPSCALE_4K_PER_TOOL_BYTES = 3
const REMAKE_UPSCALE_4K_BYTES = 3

// RAISED by Video Upscale's second upscaler and Nodaro Video Upscale's two modes (2026-11-24): `video_upscale`'s
// `model` enum gains `topaz-rhea`, it takes `mode` ("transparent" | "sharp"), and its text says what each mode does,
// which tiers it takes and how it is priced. No tool was added, so the membership fixtures do NOT move
// (tool-list-wire.json does). Measured by this suite on the same tree before and after: the list 570_400 B, then
// 570_701 B, 301 B more (`video_upscale` stays under the per-tool budget). The list had no headroom, so it is raised
// by exactly what it measures.
const VIDEO_UPSCALE_MODES_BYTES = 301

// RAISED by LTX 2.5 Fast on Lip Sync (decided 2026-11-23): its id and price hint join the `lip_sync` tool's
// catalog-derived model list. No tool was added, so the membership fixtures do NOT move (the recorded
// tool list, tool-list-wire.json, does). Measured by this suite on the same tree: the list went from
// within its budget of 566_365 B to 566_400 B, so the budget is raised by exactly the 35 B over it.
const LTX_2_5_LIP_SYNC_BYTES = 35

// RAISED by the Lip Sync resolution list made catalog-derived (decided 2026-11-23): `lip_sync`'s
// `resolution` enum and its description now come from the node's own table (`lipSyncResolutions`,
// `lipSyncResolutionSummary`), naming every model that takes a resolution and its choices (the
// hand-written line named four and was wrong for Seedance 2 Fast), with 1440p as LTX 2.5 Fast's alone.
// Measured by this suite on the same tree: 566_400 B to 566_587 B, so the budget is raised by 187 B.
const LIP_SYNC_RESOLUTION_LIST_BYTES = 187

// RAISED by the Lip Sync menu offering what the server runs (decided 2026-11-23): the derived list now
// names Seedance 2.5's 1080p and Seedance 2's 4K, and the enum takes `4k`. Measured by this suite on
// the same tree: 566_587 B to 566_612 B, so the budget is raised by 25 B.
const LIP_SYNC_SERVER_TIERS_BYTES = 25

// RAISED on merging dev's VIDEO_RUN_ESTIMATES_BYTES: both changes were measured against the same 52 B of
// headroom the list then had (dev's raise "used" it, and LTX 2.5 Fast on Lip Sync's first raise counted
// on it), so the merged tree is exactly 52 B over the sum of the two raises. Measured by this suite on
// the merged tree: 569_577 B against 569_525 B.
const MERGED_HEADROOM_BYTES = 52

// RAISED by both audio splitters taking a video link (2026-11-24): `separate_audio`'s text and
// `suno_separate_stems`'s `audio_url` say a video's sound is split. No tool was added, so the membership
// fixtures do NOT move (tool-list-wire.json does). Measured by this suite on the same tree: the list
// 571_043 B, then 571_129 B, 86 B more (neither tool near the per-tool budget). The list had no headroom,
// so it is raised by exactly what it measures.
const SPLIT_TAKES_VIDEO_BYTES = 86
// Seedance 2.5 renders 4K (decided 2026-11-25): extend_video's resolution text
// names Seedance 2.5 Extend's 4k apart from Seedance 2.0's sizes, and
// modify_video's Seedance 2.5 range reads 480p-4k; both take 2160p / uhd as 4k
// (decided 2026-11-27). Measured on top of Kling 4.0's 4K / HDR arguments:
// 571_298 B, 53 B over.
const SEEDANCE_2_5_4K_BYTES = 53

// RAISED by Kling 4.0's HDR setting (decided 2026-11-22): `generate_video` takes `dynamic_range` ("sdr" |
// "hdr", 1080p / 4K only). No tool was added, so the membership fixtures do NOT move (tool-list-wire.json
// does). Measured by this suite on the same tree: the list 571_129 B, then 571_245 B, 116 B more
// (`generate_video` stays under the per-tool budget). The list had no headroom, so it is raised by exactly
// what it measures.
const KLING_4_HDR_ARG_BYTES = 116

// RAISED by Video Remake's part of the clip (2026-11-25): `video_remake` takes `portion_start` and `portion_sec`
// (a part of the clip, where the deployment's engine offers it), its description says so, and its `video_url`
// note gives the per-deployment lengths. No tool was added, so the membership fixtures do NOT move
// (tool-list-wire.json does). Measured by this suite on the same tree before and after: `video_remake` 12_013 B,
// then 12_469 B, 456 B more; the list 571_259 B, then 571_715 B, 456 B more. Each budget is raised by what the
// change takes past it: the per-tool budget had 53 B of headroom (403 B over), the list 39 B (417 B over).
const REMAKE_PORTION_PER_TOOL_BYTES = 403
const REMAKE_PORTION_BYTES = 417
// RAISED by Video Remake's sizes named per deployment (2026-11-27): `video_remake` and `modify_video` name the sizes
// the deployment's engine offers (lib/mcp/video-remake-sizes.ts) instead of one fixed set. On this suite's engine
// (which delivers no sizes) that is the engine's own sizes per engine choice. No tool was added, so the membership
// fixtures do NOT move (tool-list-wire.json does). `video_remake` 12_469 B, then 12_483 B, 14 B more, with no headroom
// left before it; the list's total is raised by what the change takes past it.
const REMAKE_SIZES_HERE_PER_TOOL_BYTES = 14
// The list: 571_715 B, then 571_745 B, 30 B more (`video_remake` 14 B, `modify_video` 16 B), with no headroom before it.
const REMAKE_SIZES_HERE_BYTES = 30
// RAISED by Video Remake's Quality choice (2026-11-27): `video_remake`'s `quality` argument now lists "full" and
// "economy" beside the older "draft" and says what each is. No tool was added, so the membership fixtures do NOT
// move (tool-list-wire.json does). `video_remake` 12_483 B, then 12_661 B, 178 B more, with no headroom left before
// it; the list's total is raised by the same.
const REMAKE_QUALITY_PER_TOOL_BYTES = 178
const REMAKE_QUALITY_BYTES = 178
// RAISED by MAGI-2 (decided 2026-11-26): the id joins the video tools' model lists, and the reference
// descriptions of `generate_video` and `animate_image` name its 10 / 5 / 5 caps. No tool was added, so
// the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite on the same
// tree: the list 571_245 B, then 571_340 B, 95 B more (no tool near the per-tool budget). The list had
// no headroom, so it is raised by exactly what it measures.
const MAGI_2_BYTES = 95

// RAISED by Video Remake's long clips (decided 2026-11-27): `video_remake`'s description says where a whole clip over
// 30 s runs in parts and that its job may complete with only the first ones (`outputData.partial`), and its `video_url`
// note names the longer whole clip. No tool was added, so the membership fixtures do NOT move (tool-list-wire.json
// does). Measured by this suite on the same tree before and after: `video_remake` 12_483 B, then 12_645 B, 162 B more;
// the list 571_745 B, then 571_907 B, 162 B more. Neither budget had headroom, so each is raised by what it measures.
const REMAKE_LONG_CLIPS_PER_TOOL_BYTES = 162
const REMAKE_LONG_CLIPS_BYTES = 162

// RAISED by trend runs read by the size delivered (decided 2026-11-27): `estimate_trend`'s and `run_trend`'s
// `resolution` takes "4k" and says it is the size delivered where get_trend says `deliveredResolution`, their `draft`
// says a draft is the 480p take whatever the resolutions list, and `get_trend`'s description names the field. No tool
// was added, so the membership fixtures do NOT move. Measured by this suite on the same tree before and after: the
// list 572_002 B, then 572_235 B, 233 B more (`estimate_trend` and `run_trend` 93 B each, `get_trend` 47 B), with no
// headroom before it. No tool reaches the per-tool budget.
const TREND_DELIVERED_SIZES_BYTES = 233

// RAISED by the saved voices tools (decided 2026-12-01): `list_saved_voices` and `save_designed_voice`, two NEW core
// tools gated by assets:read / assets:write and registered on every edition, so cloud/all and community/all name them
// and the scope-less sets do not; and by the wording that points the voice tools at them: `voice_design` says the id
// in its job output is a preview and names the save, and `list_voices`, `generate_speech` and `voice_changer` name
// the list of the user own voices where they said "cloned". measured by this suite on the same tree before and after:
// the list 572_307 B, then 574_217 B, 1_910 B more (list_saved_voices 545 and save_designed_voice 1_200; voice_design
// 82, list_voices 51, voice_changer 30, generate_speech 2), which keeps the headroom the list had. No tool reaches the
// per-tool budget (generate_speech is 8_026 B).
const SAVED_VOICES_TOOLS_BYTES = 1_910

// RAISED by Song Mashup's Vocals choice (decided 2026-12-05): `suno_mashup` gains `vocals` (five choices, each
// with its price), `lines_per_turn` (2, 4 or 8) and says that `lyrics` is sung only with vocals "lyrics". No tool was
// added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite and that fixture on
// the same tree before and after: the list 1_382 B more, all of it `suno_mashup`, with 312 B of headroom before it,
// which this keeps. No tool reaches the per-tool budget.
const SUNO_MASHUP_VOCALS_BYTES = 1_382
// RAISED by Nano Banana 3 (`nano-banana-3`, one id for t2i and i2i) and nothing else: it widens
// the model enums `generate_image` / `modify_image` already carry. No tool was added, so the
// membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite on the same
// tree before and after: 575_740 total − 575_705 = 35 B. No tool reaches the per-tool budget.
const NANO_BANANA_3_MODEL_BYTES = 35

// RAISED by HappyWan Extend (decided 2026-12-10): `extend_video` gains two models, happywan-extend and
// happywan-prime-extend, each named where the tool lists the models that take a URL, set the length, carry the sound
// switch and render each resolution (models sharing a length window are now listed together, as the resolutions
// were). No tool was added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite
// on the same tree before and after: the list 575_695 B, then 575_989 B, 294 B more, all of it `extend_video`, with
// 10 B of headroom before it, which this keeps. No tool reaches the per-tool budget.
const HAPPYWAN_EXTEND_BYTES = 294

// RAISED by HappyWan Edit (decided 2026-12-09): `modify_video` lists `happywan` / `happywan-prime` as edit
// models (its model list, the line naming their one 2-45s clip, their resolutions and the reference lists they
// take), and `generate_video`'s `reference_task_type` says they take `edit` for one clip. No tool was added, so
// the membership fixtures do NOT move (tool-list-wire.json does). Measured by that fixture on top of HappyWan
// Extend and Nano Banana 3: cloud/all 577_688 B, then 577_988 B, 300 B more, all of it `modify_video` and
// `generate_video`, so the headroom before it is kept. No tool reaches the per-tool budget.
const HAPPYWAN_EDIT_BYTES = 300

// RAISED by Split into Layers on Nano Banana 3 (decided 2026-12-10): `split_into_layers` gains `model`
// (seedream-5.5 or nano-banana-3) and `resolution` (1K-8K), and its description says what Nano Banana 3 changes
// (the resolution in place of max_layers and size, its own layer count, full-canvas layers, a per-image charge held
// for 10). No tool was added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this
// suite on the same tree before and after: 576_330 B, then 576_771 B, 441 B more, all of it `split_into_layers`,
// with 4 B of headroom before it, which this keeps. No tool reaches the per-tool budget.
const SPLIT_INTO_LAYERS_NB3_BYTES = 441
// RAISED by Seed Audio 1.5 on the MCP tools (decided 2026-12-10): `generate_dialogue` takes `model: "seed-audio-1-5"`
// with a scene `prompt`, reference voices or a scene image (its script becomes optional); `dubbing` and `separate_audio`
// gain a `model` and an `output_format`; and the new `video_sfx` tool runs the Video SFX node (MMAudio or Seed Audio
// 1.5), which had no tool. The membership fixtures gain `video_sfx` (tool-list-wire.json moves too). Measured by that
// fixture: cloud/all 577_988 B, then 581_575 B, 3_587 B more, of which 3_586 B are the tools themselves (the one
// more separator is the list's), so the headroom before it is kept. No tool reaches the per-tool budget.
const SEED_AUDIO_SURFACES_BYTES = 3_586
// RAISED by Mask Composite's solid fill and its heavier blur (decided 2026-12-13): `mask_composite`'s `fill`
// enum gains `solid`, its `blur_strength_pct` maximum goes from 5 to 20, and its description and `fill` line say
// what solid draws. No tool was added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured
// by this suite on the same tree before and after: 580_357 B, then 580_414 B, 57 B more, all of it
// `mask_composite`, with 4 B of headroom before it, which this keeps. No tool reaches the per-tool budget.
const MASK_COMPOSITE_SOLID_FILL_BYTES = 57
// RAISED by the video guidance for agents (2026-12-13): `generate_video` and `animate_image` say what `sound`
// does, list the models with a sound switch and those that always make sound (both derived from
// VIDEO_AUDIO_CAPABILITY) and how to get a silent clip on the latter; tell an agent to make a first try short and at
// 720p (or a draft) and to build a long hold with `extend_video`; `generate_video` says an exact composition needs a
// frame made first, `animate_image` that `kling-4-keyframes` takes in-between frames; and `reference_video_urls`
// says a reference video carries its look. No tool was added and no argument, so the membership fixtures do NOT
// move (tool-list-wire.json does). measured by this suite on the same tree before and after: 580_414 B, then
// 582_803 B, 2_389 B more (generate_video 1_302, animate_image 1_087), with 4 B of headroom before it, which this
// keeps. No tool reaches the per-tool budget.
const VIDEO_AGENT_GUIDANCE_BYTES = 2_389
// RAISED by MCP uploads becoming Media files (decided 2026-12-15): every upload tool (`prepare_*_upload`,
// `request_*_upload`, `upload_*_widget`) answers `asset_id`, the Media id the uploaded file will have (in its
// outputSchema, per widget slot too), and its description says the file becomes one of the person's Media files,
// counts toward their storage and is refused with `storage_limit_exceeded` when it is full. No tool was added, so
// the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite on the same tree before and
// after: 582_711 B, then 585_207 B, 2_496 B more, all of it the nine upload tools, with 96 B of headroom before it,
// which this keeps. No tool reaches the per-tool budget.
const MCP_UPLOADS_MEDIA_BYTES = 2_496
// RAISED by MCP uploads taking the web upload's types and sizes (decided 2026-12-18): each of the nine upload tools
// states the types and the largest file its kind takes (from the shared list in utils/file-validation.ts), the
// `unsupported_type` / `file_too_large` refusals and the free plan's 60-day removal; `prepare_image_upload`'s type
// enum gains GIF. No tool was added and no argument, so the membership fixtures do NOT move (tool-list-wire.json
// does). Measured by this suite on the same tree before and after: 585_019 B, then 586_807 B, 1_788 B more, all of it
// the nine upload tools, with 326 B of headroom before it, which this keeps. No tool reaches the per-tool budget.
const MCP_UPLOAD_LIMITS_BYTES = 1_788
// RAISED by VEO Extend on the Lite tier (2026-12-15): `extend_video` names `veo-extend` again (its model list and
// the sentence saying it continues a VEO 3.1 video on VEO 3.1 Lite by its task). No tool was added and no
// argument, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite with the
// change merged onto the video guidance for agents: 582_845 B in all, 38 B over the 582_807 B budget as it stood;
// raised by 42 B, so the list keeps its 4 B of headroom. No tool reaches the per-tool budget.
const VEO_EXTEND_LITE_BYTES = 42
// RAISED by HappyWan Prime's 4K, HDR and named 4K frames (decided 2026-12-19): `generate_video` and
// `animate_image` say in `aspect_ratio` that UHD and DCI (HappyWan Prime's 4K frames) are refused on any other
// model rather than fitted to another ratio, `generate_video`'s `dynamic_range` says happywan-prime takes hdr at 4k,
// and `extend_video` lists happywan-prime-extend with the models that extend at 4k. No tool was added and no
// argument, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite on dev's tree
// and on this change's: 589_438 B, then 589_619 B, 181 B more, with no headroom before it (dev's list sat exactly on
// its budget), so none after it either. No tool reaches the per-tool budget.
const HAPPYWAN_PRIME_4K_HDR_BYTES = 181
// RAISED by one NEW tool, `segment_objects` (verbs-segment-objects.ts, decided 2026-12-19: the Segment Objects
// node's verb — objects named and/or marked on a copy of one picture cut out as one transparent PNG each, with the
// output's shape and the one-cutout charged price in its description), and nothing else. Registered beside
// `split_into_layers` and gated like it (no credits gate: the route is core), so BOTH the cloud/all AND the
// community/all fixtures move by exactly that name. Measured from the tool's own definition as tools/list serves it
// (cloud, all scopes): 2_893 B, with 244 B of headroom before it, which this keeps. No tool reaches the per-tool
// budget. The price figure is a row's charged credits, so a reprice that changes its digit count moves this by that
// many bytes.
const SEGMENT_OBJECTS_TOOL_BYTES = 2_893
// RAISED by one argument, `reference_video_url`, on each of `generate_image`, `modify_image` and `image_to_image`
// (decided 2026-12-23: one video Nano Banana 3 reads as a reference for an image), and nothing else. No tool was
// added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite on this change's
// tree without the three arguments and with them: 594_390 B, then 595_221 B, 831 B more, with 214 B of headroom
// before it, which this keeps. No tool reaches the per-tool budget.
const NANO_BANANA_3_VIDEO_REFERENCE_BYTES = 831
// RAISED by five NEW tools for the person's social accounts and calendar of posts (social-posts.ts, decided
// 2026-12-28): list_social_accounts, list_social_posts, save_social_post, update_social_post and cancel_social_post,
// and nothing else, so BOTH the cloud/all AND the community/all fixtures move by exactly those names. 6_421 B, with
// 2 B of headroom before them, which this keeps. No tool reaches the per-tool budget.
const SOCIAL_POSTS_TOOLS_BYTES = 6_421
// RAISED by one NEW tool, `send_suggestion` (suggestions.ts, decided 2026-12-28: an agent tells the team what it
// lacked), and nothing else. Cloud only and with no scope, so every cloud fixture moves by exactly that name and no
// community one does. 1_518 B, with 2 B of headroom before it, which this keeps. No tool reaches the per-tool budget.
const SEND_SUGGESTION_TOOL_BYTES = 1_518
// RAISED by five NEW tools for Instagram auto-replies (instagram-autoreply.ts, decided 2026-12-30):
// list_instagram_autoreply_rules, instagram_autoreply_activity, test_instagram_autoreply_rule,
// save_instagram_autoreply_rule and delete_instagram_autoreply_rule, and nothing else, so BOTH the cloud/all AND the
// community/all fixtures move by exactly those names. 6_408 B, keeping the headroom before them. No tool reaches the
// per-tool budget.
const INSTAGRAM_AUTOREPLY_TOOLS_BYTES = 6_408
// RAISED by one phrase in `save_social_post`: `ai_generated` names Instagram and Facebook reels too (decided
// 2026-12-28). No tool was added, so the membership fixtures do NOT move. 27 B, keeping the 2 B of headroom before it.
const SOCIAL_AI_LABEL_BYTES = 27
// RAISED by one optional argument of `save_social_post`, `instagram_collaborators` (decided 2026-12-29): whom an
// Instagram post invites to share it. No tool was added, so the membership fixtures do NOT move. 173 B, keeping the 2 B
// of headroom before it.
const SOCIAL_COLLABORATORS_BYTES = 173
// RAISED by one optional argument of `save_social_post`, `paid_promotion` (decided 2026-12-29): the disclosure YouTube
// and X show. No tool was added, so the membership fixtures do NOT move. 143 B, keeping the 2 B of headroom before it.
const SOCIAL_PAID_PROMOTION_BYTES = 143
// RAISED by two optional arguments of `save_social_post`, `youtube_description` and `thumbnail_url` (decided 2026-12-29):
// a YouTube video's own description and its thumbnail. No tool was added, so the membership fixtures do NOT move. 233 B, keeping
// the 2 B of headroom before it.
const SOCIAL_YOUTUBE_DETAILS_BYTES = 233
// RAISED by three optional arguments of `save_social_post`, `link_url`, `first_comment` and `first_comment_delay_minutes`
// (decided 2026-12-29): a LinkedIn link card, and a comment added under a post on X or LinkedIn once it is out. No tool was
// added, so the membership fixtures do NOT move. 413 B, keeping the 2 B of headroom before it.
const SOCIAL_FIRST_COMMENT_BYTES = 413
// RAISED by one NEW tool, `recommend_social_times`, and two optional arguments of `save_social_post`, `recommended_time` and
// `audience` (social-posts.ts, decided 2026-12-29): when to post on each account by its audience's clock. Core and read only,
// so BOTH the cloud/all AND the community/all fixtures move by exactly that name. 1_936 B, keeping the 2 B of headroom before it.
const SOCIAL_RECOMMENDED_TIMES_BYTES = 1_936
// RAISED by the wording of two prices in `lip_sync`'s `model` text (2026-12-28), and nothing else: Volcengine is
// priced for every second of its audio, and InfiniTalk for every second at each size, so its price names both sizes
// and what length it is for. No tool and no argument was added, so the membership fixtures do NOT move
// (tool-list-wire.json does). Measured by this suite on a tree without the two and with them: 52 B
// more, which keeps the headroom there was. No tool reaches the per-tool budget.
const LIP_SYNC_BY_THE_SECOND_WORDING_BYTES = 52
// RAISED by two optional fields in `split_into_layers`' described output (decided 2026-12-28): a layer's `name` and
// `description` are in English where they could be translated, with the model's own words then in `nameOriginal` /
// `descriptionOriginal`. No tool was added and no argument, so the membership fixtures do NOT move
// (tool-list-wire.json does). Measured by this suite with it: 603_620 B, 221 B more than the list without the two fields
// (603_399 B), keeping the 2 B of headroom before it. No tool reaches the per-tool budget.
const SPLIT_LAYERS_ENGLISH_NAMES_BYTES = 221
// RAISED by one optional field in `split_into_layers`' described output (decided 2026-12-29): a Nano Banana 3 layer's
// `fit` (where its element belongs in the picture, and the rule to draw the layer by it). No tool was added and no
// argument, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by this suite with it:
// 604_317 B, 403 B more than the list without the field (603_914 B), keeping the 6 B of headroom before it. No tool
// reaches the per-tool budget.
const SPLIT_LAYERS_FIT_BYTES = 403

// RAISED 2026-12-27 by Ideogram 4.6 Dev (`ideogram-4-6-dev` t2i + `ideogram-4-6-dev-i2i`), and nothing else:
// the two ids join the catalog-derived model lists generate_image, modify_image and image_to_image
// already carry, and the reference notes of generate_image and image_to_image name its 5 images (4
// beside the source). No tool was added, so the membership fixtures do NOT move (tool-list-wire.json
// does). Measured by this suite: 109 B. No tool reaches the per-tool budget.
const IDEOGRAM_4_6_DEV_TOTAL_BYTES = 109

// RAISED 2026-12-27 by the 3D model result kind, and nothing else: the output shapes of the tools that
// answer a finished job say a result can be a 3D model file (its link, file name and format). No tool
// was added, so the membership fixtures do NOT move (tool-list-wire.json does). Measured by
// tool-list-wire.json on this change's tree without the 3D result and with it: 189 B; with Ideogram
// 4.6 Dev's 109 B the recorded list is 298 B over dev's, so the headroom dev had is kept. No tool
// reaches the per-tool budget.
const MODEL_3D_RESULT_BYTES = 189

// RAISED 2026-12-31 by Nodaro Chat on a Facebook Page, and nothing else: the Instagram auto-reply
// tools say where a rule answers (the new `channel` argument of save_instagram_autoreply_rule:
// instagram, or the Facebook Page linked to the account) and what Facebook posts a facebook rule
// watches. No tool was added, so the membership fixtures do NOT move. Measured by this suite on this
// change's tree without the change and with it: 551 B. No tool reaches the per-tool budget.
const AUTOREPLY_FACEBOOK_CHANNEL_BYTES = 551

export const TOOL_WIRE_BUDGET = {
  perToolBytes: 8_192 + CHARACTER_REFERENCES_BYTES + SEEDANCE_DRAFT_PER_TOOL_BYTES + GENERATE_IMAGE_SUBJECT_PER_TOOL_BYTES + USER_REQUEST_ARG_PER_TOOL_BYTES + GPT_IMAGE_2_6_PER_TOOL_BYTES + GPT_IMAGE_2_6_FORMAT_PER_TOOL_BYTES + MINIMAX_H3_IMAGE_PER_TOOL_BYTES + SEEDREAM_5_5_PER_TOOL_BYTES + FLUX_3_KLEIN_PER_TOOL_BYTES + SEEDANCE_2_5_FLASH_PER_TOOL_BYTES + SEEDANCE_2_5_FLASH_REFERENCE_LIMIT_PER_TOOL_BYTES + OMNI_FLASH_1_2_CHARACTERS_BYTES + VIDEO_REMAKE_PREVIZ_PER_TOOL_BYTES + ROLE_FACE_PER_TOOL_BYTES + FLASH_CHOICES_PER_TOOL_BYTES + REMAKE_INTENT_CHECK_PER_TOOL_BYTES + REMAKE_UPSCALE_CHOICE_PER_TOOL_BYTES + REMAKE_UPSCALE_4K_PER_TOOL_BYTES + REMAKE_PORTION_PER_TOOL_BYTES + REMAKE_SIZES_HERE_PER_TOOL_BYTES + REMAKE_QUALITY_PER_TOOL_BYTES + REMAKE_LONG_CLIPS_PER_TOOL_BYTES,
  totalBytes:
    337_638 +
    AUTOREPLY_FACEBOOK_CHANNEL_BYTES +
    SUNO_ADD_TRACK_DIRECTION_BYTES +
    UPDATE_JOB_TOOL_BYTES +
    IMAGE_OVERLAY_TOOL_BYTES +
    STUDIO_PREVIEW_ARGS_BYTES +
    SUGGEST_PLACEMENT_TOOL_BYTES +
    LANDING_CONTRACT_BYTES +
    GPT_IMAGE_2_5_MODELS_BYTES +
    MUSE_VIDEO_2_MODEL_BYTES +
    MUSE_VIDEO_2_EXTEND_MODEL_BYTES +
    ROUTE_ONLY_SEEDANCE_2_6_MUSE_IMAGE_2_BYTES +
    NANO_BANANA_3_EXTRAS_BYTES +
    SPLIT_LAYERS_NO_RATIO_BYTES +
    VIDEO_REFERENCE_CAPTIONS_BYTES +
    SUNO_V6_FAMILY_BYTES +
    SCENE3D_ADVISORY_REVIEW_BYTES +
    SCENE3D_RETAINED_FAILURE_BYTES +
    SCENE3D_MECHANICAL_PASSES_BYTES +
    SCENE3D_REVIEW_UNAVAILABLE_BYTES +
    SCENE3D_REVIEW_UNUSABLE_BYTES +
    CAPTION_LOOK_LEVERS_BYTES +
    CAPTION_SEGMENTS_BYTES +
    PLAN_EDIT_TOOL_BYTES +
    SILENCE_DETECT_TOOL_BYTES +
    APPLY_EDL_TOOL_BYTES +
    CAPTION_LOOK_PRESETS_BYTES +
    TRANSCRIBE_WORD_TIMESTAMPS_BYTES +
    CAPTION_WORD_WINDOW_WORDING_BYTES +
    VIDEO_AUTO_DURATION_WORDING_BYTES +
    SEEDANCE_VIDEO_EDIT_VERB_BYTES +
    STUDIO_PERSON_VOCABULARY_BYTES +
    CAPTION_DOCTRINE_TO_SKILL_BYTES +
    CAPTION_TEXT_SEMANTICS_BYTES +
    STUDIO_CLIP_START_END_MODE_BYTES +
    JOB_ENVELOPE_INPUT_BYTES +
    VIDEO_OVERLAY_TOOL_BYTES +
    AUDIO_SYNC_TOOL_BYTES +
    MIX_AUDIO_TOOL_BYTES +
    UGC_BUILDER_TOOL_BYTES +
    UGC_JOB_TOOLS_BYTES +
    GET_RECIPE_UGC_SENTENCE_BYTES +
    GENERATE_SCRIPT_STYLE_GUIDE_BYTES +
    GENERATE_MUSIC_REFERENCE_BYTES +
    DOCS_REVIEW_WORDING_BYTES +
    SOCIAL_SEARCH_TOOL_BYTES +
    SAVED_POST_TOOLS_BYTES +
    PLAN_EDIT_OFFSETS_BYTES +
    COMPETITOR_TOOLS_BYTES +
    SWITCH_CAMERAS_TOOL_BYTES +
    COMPETITOR_LESSONS_TOOL_BYTES +
    SITE_CAPTURE_TOOL_BYTES +
    LAUNCH_VIDEO_CAPTURE_POINTER_BYTES +
    CARD_MARK_TOOLS_BYTES +
    APPLY_EDL_PREVIEW_RATE_WORDING_BYTES +
    ELEVENLABS_V4_SPEECH_BYTES +
    ELEVENLABS_V4_DIALOGUE_BYTES +
    DIALOGUE_TRANSCRIPT_WORDING_BYTES +
    LIP_SYNC_AUDIO_LENGTH_BYTES +
    VIDEO_ANALYSIS_SMART_ONLY_BYTES +
    659 + // Video understanding and recreation guidance on both video tools.
    2305 + // Video Analysis quality and video_analysis_prompts (589438 - 587133).
    TEXT_TO_AUDIO_PER_SECOND_PRICING_BYTES +
    ELEVENLABS_V4_DEFAULT_WORDING_BYTES +
    GET_ASSET_PREVIEW_FLAG_BYTES +
    GET_ASSET_PREVIEW_FLAG_CORRECTION_BYTES +
    GET_APP_RUN_OUTCOME_BYTES +
    UGC_CARDS_CAPTION_STYLE_BYTES +
    COLLECTION_TOOLS_BYTES +
    READ_COLLECTION_USAGE_BYTES +
    PLAN_EDIT_TRAILER_MODE_BYTES +
    APPLY_EDL_CLIP_KEY_BYTES +
    PLAN_EDIT_TRAILER_GATE_BYTES +
    TTS_NEIGHBOUR_TEXT_ARGS_BYTES +
    VOICE_CHANGER_PRO_V4_ENGINE_BYTES +
    CHARACTER_REFERENCES_BYTES +
    RENDER_FINAL_TOOL_BYTES +
    SPEECH_LENGTH_PRICING_WORDING_BYTES +
    COMBINE_VIDEOS_TRIM_ARGS_BYTES +
    UGC_FINISH_ROOM_SOUND_BYTES +
    ELEVENLABS_V4_TURBO_BYTES +
    DIALOGUE_V4_CAP_WORDING_BYTES +
    LLM_REGISTRY_2026_10_IDS_BYTES +
    LLM_LANE_PRICING_WORDING_BYTES +
    UGC_CLIPS_SPEECH_LANE_VOICE_BYTES +
    NANO_BANANA_2_1_MODEL_BYTES +
    SEEDREAM_5_FLASH_MODEL_BYTES +
    IMAGE_MODEL_ROLE_DEFAULTS_BYTES +
    UGC_CREATOR_CANDIDATES_WORDING_BYTES +
    MODIFY_IMAGE_AUTO_ASPECT_WORDING_BYTES +
    GENERATE_IMAGE_AUTO_ASPECT_WORDING_BYTES +
    VIDEO_DEPTH_TOOL_BYTES +
    CLAUDE_HAIKU_5_5_ID_BYTES +
    PITCH_TEMPO_TOOL_BYTES +
    VIDEO_MASK_TOOLS_BYTES +
    VIDEO_MASK_SAM31_AND_UNITS_BYTES +
    SEEDANCE_DRAFT_TOOLS_BYTES +
    SPLIT_MEDIA_TOOL_BYTES +
    MIX_AUDIO_END_AT_BYTES +
    USE_CASE_TOOLS_BYTES +
    MAKE_CHAPTERS_TOOL_BYTES +
    CHAPTERS_WORDING_BYTES +
    TRAILER_CONTINUE_WORDING_BYTES +
    MAKE_TRAILER_TOOL_BYTES +
    CLIP_PACK_CONTINUE_WORDING_BYTES +
    MAKE_CLIP_PACK_TOOL_BYTES +
    CLIP_PACK_EMPHASIS_VALUES_BYTES +
    MAKE_CLIP_PACK_PARTIAL_RUN_BYTES +
    MAKE_TRAILER_PARTIAL_RUN_BYTES +
    JOB_CREDITS_CHARGED_BYTES +
    CREDIT_TRANSACTIONS_USAGE_BYTES +
    WAIT_FOR_JOB_CALL_CEILING_WORDING_BYTES +
    CHARGED_PRICE_HINTS_BYTES +
    SESSION_TOOLS_BYTES +
    PRESET_PARITY_BYTES +
    ENTITY_SEARCH_WORDS_BYTES +
    JOB_OUTPUT_PIXEL_SIZE_BYTES +
    TRAIN_CHARACTER_TOOL_BYTES +
    JOB_FAVORITES_RATINGS_BYTES +
    PALETTE_MOODBOARD_TOOLS_BYTES +
    PRESET_WRITE_TOOLS_BYTES +
    GENERATE_IMAGE_BATCH_BYTES +
    GENERATE_IMAGE_SUBJECT_BYTES +
    SESSION_COVER_BYTES +
    VIDU_Q4_MODEL_ENUM_BYTES +
    GEMINI_4_ARGON_ID_BYTES +
    RUN_WORKFLOW_CONTINUE_FROM_FAILED_BYTES +
    RUN_WORKFLOW_NODE_IDS_BYTES +
    RUN_WORKFLOW_NAMED_NEVER_RUN_BYTES +
    RETRY_APP_RUN_BYTES +
    SUNO_SEPARATE_ANY_AUDIO_BYTES +
    MODIFY_VIDEO_SEEDANCE_REFS_BYTES +
    CAST_SWAP_V1_BYTES +
    MASK_COMPOSITE_OPACITY_BYTES +
    MASK_COMPOSITE_FILL_BYTES +
    VIDEO_MASK_HOLD_BYTES +
    VIDEO_MASK_MIN_SUBJECT_BYTES +
    VIDEO_MASK_MAX_SUBJECT_BYTES +
    VIDEO_MASK_ZONE_PER_SHOT_BYTES +
    VIDEO_MASK_REDETECT_BYTES +
    SPEAKER_MAP_TOOL_BYTES +
    SWITCH_CAMERAS_SPEAKER_MAP_RESULT_BYTES +
    SHOT_CUTS_TOOL_BYTES +
    SPLIT_MEDIA_SHOTS_MODE_BYTES +
    TIGHTEN_RECORDINGS_BYTES +
    TIGHTEN_CAMERA_CAP_BYTES +
    TRAILER_RECORDINGS_BYTES +
    TRAILER_MEDIA_URL_VIDEO_BYTES +
    TIGHTEN_FRAMING_SOURCE_BYTES +
    CLIP_PACK_RECORDINGS_BYTES +
    SPEAKER_LAYOUT_TOOL_BYTES +
    CAST_SWAP_TOOL_BYTES +
    LLM_METERED_PRICING_COPY_BYTES +
    UGC_QUOTE_ESTIMATE_FLAGS_BYTES +
    LIST_MODELS_PRICE_IDS_BYTES +
    TRENDS_TOOL_BYTES +
    TRENDS_WORDING_BYTES +
    CAST_SWAP_PRE_PROMPT_BYTES +
    CAST_SWAP_PREVIEW_ROLE_SETTINGS_BYTES +
    CAST_SWAP_FACE_MASKING_BYTES +
    TRENDS_PREVIEW_JOB_ID_BYTES +
    CAST_SWAP_REFERENCES_BYTES +
    CAST_SWAP_FULL_QUALITY_TOOLS_BYTES +
    CAST_SWAP_DEFAULT_ZONE_BYTES +
    KLING_4_MODELS_BYTES +
    LIST_JOBS_SOURCES_BYTES +
    CAST_SWAP_ENGINE_BYTES +
    USER_REQUEST_ARG_TOTAL_BYTES +
    TRENDS_ORIGINAL_BYTES +
    FACE_MASK_TARGET_BYTES +
    NODARO_MOTION_BYTES +
    TOPAZ_VIDEO_TARGET_BYTES +
    SESSIONS_TRASH_BYTES +
    RUN_CHARGE_STEPS_BYTES +
    NODARO_MOTION_RENAME_BYTES +
    CAST_SWAP_STYLE_BYTES +
    TRENDS_FULL_DEPTH_WORDING_BYTES +
    TRENDS_HIDE_ORIGINAL_BYTES +
    TRENDS_EXAMPLE_NUMBERING_BYTES +
    JOB_QUEUE_WORDING_BYTES +
    CAST_SWAP_STYLE_FORCED_BYTES +
    CAST_SWAP_ART_STYLE_BYTES +
    CAST_SWAP_STYLE_ONLY_BYTES +
    VOICE_FAVORITES_TOOLS_BYTES +
    GPT_IMAGE_2_6_TOTAL_BYTES +
    OWNED_SETTINGS_GUARD_BYTES +
    JOB_ERROR_DETAIL_BYTES +
    GEMINI_OMNI_FLASH_1_2_BYTES +
    ESTIMATE_USE_CASE_TOOL_BYTES +
    SPEAKER_VIEW_TOOL_BYTES +
    SPEAKER_VIEW_REGION_LIMITS_BYTES +
    GPT_IMAGE_2_6_FORMAT_TOTAL_BYTES +
    EXTEND_SEEDANCE_SPLIT_BYTES +
    EXTEND_KLING_4_BYTES +
    EXTEND_PIXVERSE_V6_BYTES +
    EXTEND_GROK_BYTES +
    I2I_MASK_MODELS_BYTES +
    MODIFY_IMAGE_MASK_BYTES +
    SEEDANCE_REFERENCE_TASK_TYPE_ARG_BYTES +
    NODARO_VIDEO_UPSCALE_BYTES +
    SEEDREAM_5_5_TOTAL_BYTES +
    VIDEO_OVERLAY_VIDEO_LAYERS_BYTES +
    KLING_4_FLASH_MODELS_BYTES +
    OMNIHUMAN_2_0_LIP_SYNC_BYTES +
    PIXVERSE_V6_MAX_MODELS_BYTES +
    SPLIT_INTO_LAYERS_TOOL_BYTES +
    REPLACE_AUDIO_TOOL_BYTES +
    NODARO_IMAGE_UPSCALE_BYTES +
    LLM_REGISTRY_2026_11_IDS_BYTES +
    LLM_PRICE_KEY_EFFORT_WORDING_BYTES +
    FLUX_FILL_CATALOG_ENTRY_BYTES +
    FLUX_3_KLEIN_TOTAL_BYTES +
    IDEOGRAM_4_6_DEV_TOTAL_BYTES +
    MODEL_3D_RESULT_BYTES +
    KLING_IMAGE_4_TOTAL_BYTES +
    NEMOTRON_TRANSCRIBE_BYTES +
    ADD_CAPTIONS_NEMOTRON_BYTES +
    SUNO_V4_5_CATALOG_ENTRIES_BYTES +
    GEMINI_TTS_BYTES +
    GEMINI_DIALOGUE_BYTES +
    GEMINI_REPLICA_BYTES +
    KLING_4_VIDEO_SUBJECT_BYTES +
    DUBBING_TOOLS_BYTES +
    GENERATE_TEXT_TOOL_BYTES +
    GENERATE_TEXT_HANDOFF_BYTES +
    SEEDANCE_2_5_FLASH_TOTAL_BYTES +
    SEEDANCE_2_5_FLASH_REFERENCE_LIMIT_TOTAL_BYTES +
    SEEDANCE_2_5_FLASH_EXTEND_TOTAL_BYTES +
    GEMINI_4_HYDROGEN_ID_BYTES +
    OMNI_FLASH_1_2_CHARACTERS_BYTES +
    GEMINI_OMNI_FLASH_1_2_EXTEND_TOTAL_BYTES +
    GENERATE_TEXT_MEDIA_WORDING_BYTES +
    SUNO_SPEECH_COVER_ID_STEM_WAV_BYTES +
    COMPETITOR_SEARCH_TERMS_BYTES +
    TRENDS_ORIGINAL_LOOK_BYTES +
    PODCAST_PACK_TOOL_BYTES +
    WAN_REFERENCE_TO_VIDEO_WORDING_BYTES +
    TIGHTEN_TIGHTNESS_BYTES +
    MODIFY_VIDEO_DEFAULT_EDIT_WORDING_BYTES +
    VIDEO_LANES_WORDING_BYTES +
    VIDEO_REMAKE_REFERENCE_IMAGES_BYTES +
    VIDEO_REMAKE_PREVIZ_BYTES +
    LIBRARY_SONG_NAME_SEARCH_BYTES +
    ROLE_FACE_BYTES +
    KIE_LLMS_NEON_GPT_6_2_ID_BYTES +
    FAVORITES_EVERYTHING_BYTES +
    FAVORITES_PAGE_NOTE_BYTES +
    LTX_2_5_BYTES +
    FLASH_CHOICES_BYTES +
    VIDEO_RUN_ESTIMATES_BYTES +
    REMAKE_INTENT_CHECK_BYTES +
    REMAKE_UPSCALE_CHOICE_BYTES +
    REMAKE_UPSCALE_4K_BYTES +
    VIDEO_UPSCALE_MODES_BYTES +
    LTX_2_5_LIP_SYNC_BYTES +
    LIP_SYNC_RESOLUTION_LIST_BYTES +
    LIP_SYNC_SERVER_TIERS_BYTES +
    MERGED_HEADROOM_BYTES +
    SPLIT_TAKES_VIDEO_BYTES +
    KLING_4_HDR_ARG_BYTES +
    SEEDANCE_2_5_4K_BYTES +
    REMAKE_PORTION_BYTES +
    REMAKE_SIZES_HERE_BYTES +
    REMAKE_QUALITY_BYTES +
    MAGI_2_BYTES +
    REMAKE_LONG_CLIPS_BYTES +
    TREND_DELIVERED_SIZES_BYTES +
    SAVED_VOICES_TOOLS_BYTES +
    SUNO_MASHUP_VOCALS_BYTES +
    NANO_BANANA_3_MODEL_BYTES +
    HAPPYWAN_EXTEND_BYTES +
    HAPPYWAN_EDIT_BYTES +
    SPLIT_INTO_LAYERS_NB3_BYTES +
    SEED_AUDIO_SURFACES_BYTES +
    MASK_COMPOSITE_SOLID_FILL_BYTES +
    VIDEO_AGENT_GUIDANCE_BYTES +
    MCP_UPLOADS_MEDIA_BYTES +
    MCP_UPLOAD_LIMITS_BYTES +
    VEO_EXTEND_LITE_BYTES +
    HAPPYWAN_PRIME_4K_HDR_BYTES +
    SEGMENT_OBJECTS_TOOL_BYTES +
    SOCIAL_POSTS_TOOLS_BYTES +
    SEND_SUGGESTION_TOOL_BYTES +
    INSTAGRAM_AUTOREPLY_TOOLS_BYTES +
    SOCIAL_AI_LABEL_BYTES +
    SOCIAL_COLLABORATORS_BYTES +
    SOCIAL_PAID_PROMOTION_BYTES +
    SOCIAL_YOUTUBE_DETAILS_BYTES +
    SOCIAL_FIRST_COMMENT_BYTES +
    SOCIAL_RECOMMENDED_TIMES_BYTES +
    SPLIT_LAYERS_ENGLISH_NAMES_BYTES +
    SPLIT_LAYERS_FIT_BYTES +
    NANO_BANANA_3_VIDEO_REFERENCE_BYTES +
    LIP_SYNC_BY_THE_SECOND_WORDING_BYTES,
}

type ToolDef = { name: string; description?: string }
async function list(scopes: Scope[]): Promise<ToolDef[]> {
  // As a public client receives it: /mcp sessions carry a conversation, so the
  // mapped verbs take `user_request` (flows/user-request.ts).
  const server = await buildMcpServer({ userId: "u1", scopes, clientName: "Claude", fastify: Fastify(), conversation: { client: "claude", key: null } })
  const inner = (server as unknown as {
    server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ tools: ToolDef[] }>> }
  }).server
  const res = await inner._requestHandlers.get("tools/list")!({ method: "tools/list", params: {} }, {})
  return res.tools
}

describe("tool surface — exact membership per edition × scope grant", () => {
  it.each([
    ["cloud", "all", true, ALL_GRANTED, NO_FEATURES],
    ["cloud", "jobs", true, ["jobs:read"] as Scope[], NO_FEATURES],
    ["cloud", "none", true, [] as Scope[], NO_FEATURES],
    ["community", "all", false, ALL_GRANTED, NO_FEATURES],
    ["community", "none", false, [] as Scope[], NO_FEATURES],
    // Editor sessions: only an OAuth connection granted the editor scopes sees
    // them (ALL_GRANTED above holds neither, so cloud/all does not move), the
    // editing ones only with editor:write as well, and never off Cloud.
    ["cloud", "editor", true, EDITOR_GRANTED, NO_FEATURES],
    ["cloud", "editor-read", true, ["editor:read"] as Scope[], NO_FEATURES],
    ["community", "editor", false, EDITOR_GRANTED, NO_FEATURES],
    // A deployment that turned crews on (EDITOR_AGENT_FEATURES=crew) adds the
    // crew and show tools for editor:read, on Cloud only; nothing else moves.
    ["cloud", "editor-crew", true, EDITOR_GRANTED, CREW],
    ["cloud", "editor-read-crew", true, ["editor:read"] as Scope[], CREW],
    ["community", "editor-crew", false, EDITOR_GRANTED, CREW],
    // Every grant without the editor scopes lists exactly what it does with crews off.
    ["cloud", "all", true, ALL_GRANTED, CREW],
    ["cloud", "none", true, [] as Scope[], CREW],
    // A deployment that turned runs on (EDITOR_AGENT_FEATURES=runs) adds the
    // four run tools for editor:read + editor:write, and editor_get_run alone
    // for editor:read, on Cloud only; nothing else moves.
    ["cloud", "editor-runs", true, EDITOR_GRANTED, RUNS],
    ["cloud", "editor-read-runs", true, ["editor:read"] as Scope[], RUNS],
    ["community", "editor", false, EDITOR_GRANTED, RUNS],
    ["cloud", "editor-crew-runs", true, EDITOR_GRANTED, CREW_AND_RUNS],
    ["cloud", "all", true, ALL_GRANTED, CREW_AND_RUNS],
    ["cloud", "none", true, [] as Scope[], CREW_AND_RUNS],
    // A deployment that turned project reads on (EDITOR_AGENT_FEATURES=projects)
    // adds list_editor_projects and get_editor_project for editor:read, on
    // Cloud only; nothing else moves.
    ["cloud", "editor-projects", true, EDITOR_GRANTED, PROJECTS],
    ["cloud", "editor-read-projects", true, ["editor:read"] as Scope[], PROJECTS],
    ["community", "editor", false, EDITOR_GRANTED, PROJECTS],
    ["cloud", "editor-crew-runs-projects", true, EDITOR_GRANTED, ALL_FEATURES],
    ["cloud", "all", true, ALL_GRANTED, ALL_FEATURES],
    ["cloud", "none", true, [] as Scope[], ALL_FEATURES],
    // A deployment that turned exports on (EDITOR_AGENT_FEATURES=export) adds
    // editor_export and editor_cancel_export for editor:read + editor:write,
    // and editor_get_export alone for editor:read, on Cloud only; nothing else moves.
    ["cloud", "editor-export", true, EDITOR_GRANTED, EXPORT],
    ["cloud", "editor-read-export", true, ["editor:read"] as Scope[], EXPORT],
    ["community", "editor", false, EDITOR_GRANTED, EXPORT],
    ["cloud", "editor-crew-runs-projects-export", true, EDITOR_GRANTED, FOUR_FEATURES],
    ["cloud", "all", true, ALL_GRANTED, FOUR_FEATURES],
    ["cloud", "none", true, [] as Scope[], FOUR_FEATURES],
  ])("%s edition, %s scopes: the fixture names, nothing more, nothing less (features %j)", async (edition, grant, hasCredits, scopes, features) => {
    credits = hasCredits
    config.EDITOR_AGENT_FEATURES = [...features]
    try {
      const names = (await list(scopes)).map((t) => t.name).sort()
      expect(names).toEqual(FIXTURE[`${edition}/${grant}`])
    } finally {
      config.EDITOR_AGENT_FEATURES = [...NO_FEATURES]
    }
  })
})

describe("tool surface — wire budget (cloud, all scopes)", () => {
  // A budget entry listed with a comma instead of a `+` becomes a shorthand
  // property and silently leaves the sum (VIDEO_ANALYSIS_SMART_ONLY_BYTES did).
  it("is exactly a per-tool and a total figure, so every budget entry is summed", () => {
    expect(Object.keys(TOOL_WIRE_BUDGET).sort()).toEqual(["perToolBytes", "totalBytes"])
  })

  it("keeps every tool definition and the whole list under budget", async () => {
    credits = true
    const tools = await list(ALL_GRANTED)
    const sizes = tools.map((t) => ({ name: t.name, bytes: JSON.stringify(t).length })).sort((a, b) => b.bytes - a.bytes)
    const over = sizes.filter((s) => s.bytes > TOOL_WIRE_BUDGET.perToolBytes)
    expect(over, `over the ${TOOL_WIRE_BUDGET.perToolBytes} B per-tool budget`).toEqual([])
    const total = sizes.reduce((sum, s) => sum + s.bytes, 0)
    expect(total, `top: ${JSON.stringify(sizes.slice(0, 5))}`).toBeLessThanOrEqual(TOOL_WIRE_BUDGET.totalBytes)
  })
})

// The editor-session tools are listed only for a connection granted the
// editor scopes, so they are not in the cloud/all list the budget above
// measures. They get a budget of their own, one per state of the crew, run, project and export switches (none, each alone, crews and runs, the first three, all four):
// each tool under the per-tool cap, and the family under its size as measured
// by this suite, with the same 85 B of headroom the list above keeps, so a
// family that grows raises this on purpose.
// - Crews off (EDITOR_AGENT_FEATURES without `crew`, the default): the eight
//   tools, 11_715 B (2026-12-10), the largest editor_apply_edits at 2_630 B.
// - Crews on: the ten tools, 19_517 B (2026-12-10), the largest editor_show at
//   5_637 B: editor_set_crew (2_126 B) and editor_show join the family and
//   get_editor_session names its crew. editor_show carries the editor's nine
//   gestures; its ids, places, shares and durations are checked when it is
//   called rather than listed as schema patterns and bounds, which kept it
//   from 7_065 B.
// - Runs on (EDITOR_AGENT_FEATURES lists `runs`): the twelve tools, 18_276 B
//   (2026-12-12), the largest editor_run_ai_edit at 3_241 B: it, editor_get_run
//   (1_250 B), editor_answer_run (1_058 B) and editor_stop_run (864 B) join the
//   family, and get_editor_session names the run (148 B). The run, quote and
//   video ids are checked when called rather than listed as schema patterns.
// - Crews and runs on: the fourteen tools, 26_078 B (2026-12-12).
// - Project reads on (EDITOR_AGENT_FEATURES lists `projects`): the ten tools,
//   15_817 B (2026-12-14): list_editor_projects (1_331 B) and
//   get_editor_project (1_562 B; its project id is checked when called, not
//   listed as a pattern) join the family, open_editor_session takes version
//   and says the link only asks (543 B), and get_editor_session names the
//   version and says what each of its five outcomes means (666 B).
// - All three on: the sixteen tools, 30_180 B (2026-12-14), the largest still
//   editor_show.
// - Every state grew by 79 B on 2026-12-14: editor_apply_edits (2_709 B) says
//   no field of an operation may hold an address or a file path, and that
//   files are placed by id (11_794, 19_596, 18_355, 26_157, 15_936, 30_299 B).
// - Every state grew by 61 B more the same day: editor_apply_edits (2_770 B) says
//   on-video text may name a domain and that a refusal lists every problem.
// - Every state grew by 100 B more the same day: editor_get_timeline (1_291 B)
//   says text holding an address reads null, counted in removed_addresses, and
//   that ids and numbers are kept (11_955, 19_757, 18_516, 26_318, 16_097, 30_460 B).
// - Every state grew by 84 B on 2026-12-15: open_editor_session's description
//   names the recipe that teaches the whole path (get_recipe), listed wherever
//   the tool is (12_039, 19_841, 18_600, 26_402, 16_181, 30_544 B).
// - Exports on (EDITOR_AGENT_FEATURES lists `export`): the eleven tools,
//   16_221 B (2026-12-18): editor_export (2_096 B), editor_get_export (1_193 B)
//   and editor_cancel_export (909 B; the export id is checked when called, not
//   listed as a pattern) join the family, and get_editor_session names the
//   export (68 B).
// - All four on: the nineteen tools, 34_726 B (2026-12-18), the largest still
//   editor_show.
// - Both grew by 194 B the same day: editor_export says an export waits ten
//   minutes for the person and that after a Not now the session asks no more,
//   and editor_get_export names the expired end (16_415, 34_920 B).
// - Both grew by 244 B on 2026-12-20: editor_export, editor_get_export and
//   editor_cancel_export say two asks the person leaves unanswered end asking in
//   the session (16_659, 35_164 B).
const EDITOR_RECIPE_POINTER_BYTES = 84
// - Every state grew by 59 B more on 2026-12-20: editor_add_media takes only files the
//   person made or uploaded and says a file saved from someone else's work is not
//   found (12_102, 19_904, 18_663, 26_465, 16_244, 30_607 B, measured with the
//   4 B the family had already grown on dev since the recipe pointer above;
//   exports on 16_806 B, all four on 35_311 B).
const EDITOR_ADD_MEDIA_OWN_FILES_BYTES = 59
// - Every state grew by 1_381 B on 2026-12-30: editor_playback (1_329 B: play, pause and seek
//   the player in the person's tab) joins the family for editor:read, and editor_add_media
//   says a local file is added once an upload tool has taken it (52 B).
const EDITOR_PLAYBACK_BYTES = 1_381
const EDITOR_SESSION_TOOLS_BYTES = 11_955 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_CREW_BYTES = 19_757 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_RUNS_BYTES = 18_516 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_CREW_AND_RUNS_BYTES = 26_318 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_PROJECTS_BYTES = 16_097 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_ALL_FEATURES_BYTES = 30_460 + EDITOR_RECIPE_POINTER_BYTES + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
// - With the recipe pointer, measured after both landed (2026-12-20): exports on
//   16_747 B, all four on 35_252 B.
const EDITOR_SESSION_TOOLS_WITH_EXPORT_BYTES = 16_747 + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85
const EDITOR_SESSION_TOOLS_WITH_FOUR_FEATURES_BYTES = 35_252 + EDITOR_ADD_MEDIA_OWN_FILES_BYTES + EDITOR_PLAYBACK_BYTES + 85

describe("tool surface — wire budget (cloud, editor-session tools)", () => {
  it.each([
    ["crews off", NO_FEATURES, "cloud/editor", EDITOR_SESSION_TOOLS_BYTES],
    ["crews on", CREW, "cloud/editor-crew", EDITOR_SESSION_TOOLS_WITH_CREW_BYTES],
    ["runs on", RUNS, "cloud/editor-runs", EDITOR_SESSION_TOOLS_WITH_RUNS_BYTES],
    ["crews and runs on", CREW_AND_RUNS, "cloud/editor-crew-runs", EDITOR_SESSION_TOOLS_WITH_CREW_AND_RUNS_BYTES],
    ["project reads on", PROJECTS, "cloud/editor-projects", EDITOR_SESSION_TOOLS_WITH_PROJECTS_BYTES],
    ["all three on", ALL_FEATURES, "cloud/editor-crew-runs-projects", EDITOR_SESSION_TOOLS_WITH_ALL_FEATURES_BYTES],
    ["exports on", EXPORT, "cloud/editor-export", EDITOR_SESSION_TOOLS_WITH_EXPORT_BYTES],
    ["all four on", FOUR_FEATURES, "cloud/editor-crew-runs-projects-export", EDITOR_SESSION_TOOLS_WITH_FOUR_FEATURES_BYTES],
  ] as const)("%s: keeps every editor-session tool and the family under budget", async (_, features, fixture, budget) => {
    credits = true
    config.EDITOR_AGENT_FEATURES = [...features]
    try {
      const all = await list(EDITOR_GRANTED)
      const unscoped = new Set(FIXTURE["cloud/none"])
      const sizes = all.filter((t) => !unscoped.has(t.name)).map((t) => ({ name: t.name, bytes: JSON.stringify(t).length }))
      expect(sizes.map((s) => s.name).sort()).toEqual(FIXTURE[fixture]!.filter((n) => !unscoped.has(n)))
      expect(sizes.filter((s) => s.bytes > TOOL_WIRE_BUDGET.perToolBytes), `over the ${TOOL_WIRE_BUDGET.perToolBytes} B per-tool budget`).toEqual([])
      const total = sizes.reduce((sum, s) => sum + s.bytes, 0)
      expect(total, JSON.stringify(sizes)).toBeLessThanOrEqual(budget)
    } finally {
      config.EDITOR_AGENT_FEATURES = [...NO_FEATURES]
    }
  })
})
