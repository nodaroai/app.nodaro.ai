/**
 * `composeVideoPromptText` — the video twin of `assemble-image-input.ts`'s
 * `composePromptText`: fold cinematic-direction picker IDS into the prompt BODY,
 * server-side, at the model call.
 *
 * WHY THIS EXISTS: `/v1/generate-video` had no structured direction channel, so
 * every client baked the hint TEXT itself. A copied scene then carried stale
 * catalog wording forever, a re-generate double-baked it, and each client
 * re-implemented the fold with its own separator and its own order. The wire
 * now carries ids; the platform renders the clauses.
 *
 * WHERE IT RUNS (load-bearing): on the prompt BODY, BEFORE
 * `resolveVideoReferenceCore`. That resolver FRAMES the body — legacy prepends
 * its `Use these characters:` block, hybrid prepends the lock lines and extends
 * the body's END with the canonical role phrases and extras (spliced in ahead of
 * the `[style]` section, which stays last). Folding afterwards would push the
 * scene/look description PAST the identity directives, a worse version of the
 * bug this channel exists to fix. The image side is structurally identical
 * (`assembleImageInput` = `composePromptText` → `buildImagePrompt`).
 *
 * That ordering is also why cap-aware shedding here takes a `frame` callback
 * rather than a provider id: the shed must run at the FOLD site (before the
 * resolver) but be decided on the RESOLVED length (after it), so the binding
 * text the resolver adds is inside the budget and can never be the thing that
 * gets dropped. See {@link VideoPromptCapOptions}. Both catalog channels —
 * SUBJECT and direction — fold into the one sheddable list that budget walks.
 *
 * THE SHAPE IT EMITS: the body (prose, subject fold, MOTION clauses, structured
 * fragment) and then a trailing `[style]` section carrying every LOOK clause —
 * `prompt-style-section.ts` owns those bytes. Camera motion is shot prose, not
 * style, so the whole motion family stays in the body; the boundary is the
 * registry's `family` column, deliberately the same column the verbosity policy
 * below splits on.
 *
 * THE VERBOSITY POLICY LIVES HERE, NOT IN THE CLIENT: look dimensions render
 * their full clause (`VIDEO_HINT_MODE_DEFAULT`, resolved per row's `family` by
 * the registry); every motion dimension renders `term (hint)` through its
 * catalog's own video adapter, whatever the mode (a bare term did not steer the
 * model in side-by-side video tests). The SUBJECT fold has its own policy, by LANE: compact with a
 * start frame (`SUBJECT_VIDEO_HINT_MODE_DEFAULT` — a fully specified person at
 * full verbosity is ~30 paragraph clauses and the frame already carries the
 * subject's identity), full without one — callers that know the lane pass
 * `subjectHintMode: subjectVideoHintModeFor(...)`.
 * It is a threaded PARAMETER with a pure default — never deployment state:
 * `__tests__/content-free-contract.test.ts` hard-fails any environment read
 * under `packages/prompts/src`, and this module has nothing to read anyway.
 *
 * EXACT NO-OP CONTRACT: with no subject, no direction and no structured fields
 * the caller's
 * `userPrompt` comes back VERBATIM AND UNTRIMMED — `undefined` included, since
 * a video prompt is optional on the route. That is what keeps every existing
 * caller byte-identical (the "backward-compatible: no connectedReferences →
 * prompt + flat refs pass through unchanged" oracle in
 * `backend/src/routes/__tests__/generate-video.test.ts`, restated locally in
 * `__tests__/assemble-video-input.test.ts`).
 *
 * WHAT IS DELIBERATELY NOT HERE: the dimension table, the fold order, the
 * dedupe and the surface filter all live in `direction-registry.ts` (and
 * `subject-registry.ts` for the subject channel) — ONE renderer per channel
 * serves both surfaces, so the image and video folds cannot drift.
 * Clients render their "will inject into prompt" preview by importing
 * `renderSubjectHints` + `partitionStyleClauses` + `composeSectionedPrompt`
 * directly (or `renderStyleSection` for the section alone).
 */
import {
  bareDirectionKeys,
  compactableDirectionKeys,
  DIRECTION_DROP_ORDER,
  DIRECTION_FIELDS,
  directionDropGroupFor,
  directionDropImportance,
  renderDirectionHintClauses,
  VIDEO_HINT_MODE_DEFAULT,
  type DirectionDropGroup,
  type DirectionFields,
  type DirectionHintMode,
} from "./direction-registry.js"
import {
  renderSubjectHints,
  SUBJECT_VIDEO_HINT_MODE_DEFAULT,
  type SubjectFields,
  type SubjectHintMode,
} from "./subject-registry.js"
import {
  composeSectionedPrompt,
  styleSlotFor,
  type SlottedPromptClause,
} from "./prompt-style-section.js"
import { appendPromptHints } from "./hint-join.js"
import {
  DROP_SEARCH_BUDGET,
  dropFewestInOrder,
  dropInOrder,
  MAX_BEST_FIT_CANDIDATES,
  shortenBestFit,
  shortenGreedily,
} from "./video-prompt-search.js"

export { MAX_BEST_FIT_CANDIDATES }
import {
  renderStructuredFields,
  type StructuredPromptFields,
} from "./prompt-builder-structured-fields.js"

/**
 * Cap-aware shedding, opt-in. Absent → the composer is exactly what it always
 * was (every existing caller stays byte-identical, and the no-op path below is
 * never even reached differently).
 *
 * WHY A NUMBER AND A CALLBACK, NOT A PROVIDER ID — the two halves of the video
 * surface's problem, which the image half did not have:
 *
 *  - `cap` is the caller's EFFECTIVE ceiling, not `getMaxVideoPromptChars` read
 *    here. The routes compute it with `effectiveVideoPromptCeiling`, which
 *    mirrors `applyVideoNegativePrompt`'s reservation of the `"\nAvoid: …"`
 *    suffix for a provider with no native negative param. Re-deriving the cap
 *    inside this package would put a second copy of that reservation one
 *    refactor away from drifting from the clamp it is supposed to predict.
 *
 *  - `frame` is the REFERENCE RESOLVER, and it is what makes the shed correct
 *    end-to-end. The fold runs BEFORE `resolveVideoReferenceCore` (see the
 *    module header — folding afterwards strands the scene description past the
 *    identity directives). The resolver then ADDS binding text: legacy's
 *    "Use these characters:" block, hybrid's lock lines and the canonical role
 *    phrases that end its body. None of it is sheddable and all of it is inside
 *    what the clamp measures, so a budget blind to it under-sheds and hands the
 *    remainder to the order-blind cut. Measuring THROUGH the caller's framing
 *    gives both properties at once:
 *    the shed decision sees the final length, while the only thing it can drop
 *    is a hint clause it rendered itself.
 *
 * Re-framing a SUBSET of the hints is sound because a hint can never change how
 * the resolver reads the rest of the body: no registered catalog hint, term or
 * label contains a `{image:N}` / `{ref:` / `@slug:N` shape
 * (`__tests__/direction-hint-token-safety.test.ts` pins that for every catalog),
 * so dropping one cannot renumber or unbind a reference.
 */
export interface VideoPromptCapOptions {
  /**
   * The maximum length the FRAMED prompt may reach. Sheds only while the framed
   * body exceeds it; `undefined` (the default) disables shedding entirely.
   */
  readonly cap?: number
  /**
   * The downstream framing the cap is measured through — the caller's reference
   * assembly. Identity when omitted (a caller with a cap but no references).
   * Must be PURE: it is called once per shed iteration, and the caller re-runs
   * its own real assembly on the returned body afterwards.
   */
  readonly frame?: (body: string | undefined) => string | undefined
}

/**
 * Fold a video run's subject and cinematic-direction ids (and optional
 * structured fields) into its prompt body.
 *
 * IN THE BODY: the SUBJECT hints first (who is in the shot — the noun phrase the
 * cinematography modifies), then the MOTION direction hints in the registry's
 * canonical table order (camera motion leads), then the structured fragment —
 * the same ordering `composePromptText` uses for stills. The LOOK hints leave
 * the body for the `[style]` section that follows it.
 *
 * `subject` rides `opts` rather than a fourth positional parameter on purpose:
 * every existing caller passes `(prompt, direction)` or
 * `(prompt, direction, structured)` positionally, and a new positional would
 * have made the two levers' order a memorization test.
 *
 * TRUNCATION ORDERING (opt-in via `opts.cap`): the provider clamp
 * (`applyVideoNegativePrompt`) slices the prompt TAIL, which is ORDER-BLIND —
 * on a low-cap provider (kling = 1000) a broad direction renders more than the
 * whole ceiling and the cut severs reference bindings and the end of the user's
 * prose while decorative clauses survive. With a cap the composer decides
 * instead: it knows which clauses are hints because it just rendered them, and
 * drops whole clauses until the framed prompt fits — every look clause first,
 * then scene, framing and motion together, the fewest picks, the camera move
 * last (each registry row's `dropGroup`), then puts back whatever fits again.
 * Everything else — the user's prose, the structured fragment (user CONTENT,
 * never a garnish) and every byte the resolver's framing adds — outranks a
 * hint. Before it drops any, it shortens: looks, then scene and framing, to
 * their compact forms, motion to its bare terms, then the subject to its short
 * form (the steps are in {@link foldVideoPrompt}).
 *
 * SUBJECT CLAUSES ARE DROP CANDIDATES TOO, and they go LAST, after every
 * direction clause: who is in the shot is the noun phrase the cinematography
 * modifies. Both folds are catalog decoration of the same class — ids the
 * platform rendered into wording — so exempting one would just move the
 * overflow into the order-blind clamp, which is the bug this machinery exists
 * to prevent. Neither channel is ever dropped before the prose, the references
 * or the structured fragment.
 *
 * WHAT THE BUDGET DELIBERATELY EXCLUDES: the route's later opt-in identity
 * injection (an async DB read that appends a canonical description) and any
 * registered `applyPromptPolicies` transform both run AFTER the reference
 * assembly and are not modelled here. Pricing them in would mean folding an
 * await into this pure composer; instead the provider clamp stays their last
 * resort, exactly as today. Same for a body that still overflows with ZERO
 * hints left — long prose, or many bound references on their own.
 *
 * UNDER-CAP PARITY: the first pass folds every hint, so a prompt that fits is
 * byte-identical to a capless call, and a caller with no
 * `subject`/`direction`/`structured` takes the same exact no-op path it always
 * did.
 *
 * @param userPrompt The user's prompt. Optional: an image-to-video run may
 *   legitimately have none, and it is returned as-is when nothing folds.
 * @param direction Flat catalog ids. Unknown keys, off-surface keys (an
 *   image-only dimension sent to a video run) and unknown ids all contribute
 *   nothing — never a throw.
 * @param structured Path-1 structured fields. Not a `/v1/generate-video` wire
 *   field today; the canvas orchestrator passes it directly.
 * @param opts.hintMode Override the direction verbosity policy (a whole-fold
 *   `PickerHintMode`, or a `{ look, motion }` split).
 * @param opts.subject Flat subject ids (Person / Styling / props), same
 *   inertness contract as `direction`.
 * @param opts.subjectHintMode Override the subject verbosity policy.
 * @param opts.cap / `opts.frame` See {@link VideoPromptCapOptions}.
 */
export function composeVideoPromptText(
  userPrompt: string | undefined,
  direction: DirectionFields | undefined,
  structured?: StructuredPromptFields,
  opts?: {
    readonly hintMode?: DirectionHintMode
    readonly subject?: SubjectFields
    readonly subjectHintMode?: SubjectHintMode
  } & VideoPromptCapOptions,
): string | undefined {
  return foldVideoPrompt({
    prompt: userPrompt,
    ...(direction !== undefined ? { direction } : {}),
    ...(structured !== undefined ? { structured } : {}),
    ...opts,
  })
}

/**
 * One hint the canvas folds into the prompt BODY ahead of the catalog clauses —
 * a wired picker's fragment, the node's own Motion setting, a character's
 * element — built for a wired picker by `wiredPickerHint`
 * (`wired-video-hint.ts`). An empty text contributes nothing.
 */
export interface VideoPromptHint {
  readonly text: string
  /**
   * The shorter texts it falls back to over the limit, longest first, before
   * anything is dropped: a full picker's compact form (a motion picker's
   * `term (hint)`), then a motion picker's bare term. Each should be shorter
   * than the one before it. Absent = no shorter form.
   */
  readonly shorter?: readonly string[]
  /**
   * The registry drop group of a wired picker's catalog: over the limit the
   * hint is dropped in that group's turn, like the same pick stored on the
   * node. Absent = never dropped (the user's own text, the Motion setting, a
   * character's element).
   */
  readonly group?: DirectionDropGroup
  /**
   * What stays of a dropped hint: the user's own words in it — the picker's
   * pre/post text, and what is wired into a composer's start and end state
   * that is not a grouped picker's catalog fragment. Absent = nothing.
   */
  readonly remains?: string
}

/** What {@link foldVideoPrompt} folds. */
export interface FoldVideoPromptInput extends VideoPromptCapOptions {
  /** The user's prompt. Returned verbatim (`undefined` included) when nothing folds. */
  readonly prompt: string | undefined
  /**
   * Hints joined onto the prompt with `appendPromptHints`, in order — the
   * node's own Motion setting, then its wired pickers' fragments. Over the limit
   * a hint takes its `shorter` forms, and one with a `group` can be dropped (its
   * `remains` stays).
   */
  readonly hints?: readonly VideoPromptHint[]
  /** A wired character's identity-lock clause, joined with one space after the hints. */
  readonly identityClause?: string
  readonly direction?: DirectionFields
  readonly structured?: StructuredPromptFields
  readonly hintMode?: DirectionHintMode
  readonly subject?: SubjectFields
  readonly subjectHintMode?: SubjectHintMode
}

/** Which clauses read in their shorter form. */
interface FoldState {
  /** Index into `hints` → how many steps down its `shorter` forms it reads (absent = its text). */
  readonly hintLevels: ReadonlyMap<number, number>
  /** Motion rows rendered in their `bare` form. */
  readonly bareRows: ReadonlySet<string>
  /** Look, scene and framing rows rendered in their `compact` form. */
  readonly compactRows: ReadonlySet<string>
  /** The subject folds in its short (compact) form. */
  readonly shortSubject: boolean
}

const FULL_STATE: FoldState = { hintLevels: new Map(), bareRows: new Set(), compactRows: new Set(), shortSubject: false }

/**
 * The stages step 1 takes shorter forms in, first to last, following the drop
 * order (decided 2026-12-13): every look clause's shorter form, stored or
 * wired; then every scene and framing clause's; then motion's first step down,
 * weighed together — a stored Camera Motion, Action FX, Temporal or Loop
 * Subject clause's bare term, a wired motion picker's next form (a `full`
 * one's compact `term (hint)`, a `compact` one's bare term), a wired
 * Transition's compact form; then motion's next step down (a `full` motion
 * picker's bare term). Stage `motion + k` takes step `k`.
 */
const SHORTEN_STAGE = { look: 0, sceneAndFraming: 1, motion: 2 } as const

/** The stage a clause of `group` takes its `step`-th shorter form in. A hint with no group is a motion picker from a caller that predates the groups. */
function shortenStage(group: DirectionDropGroup | undefined, step: number): number {
  if (group === "look") return SHORTEN_STAGE.look
  if (group === "scene" || group === "framing") return SHORTEN_STAGE.sceneAndFraming
  return SHORTEN_STAGE.motion + step
}

/**
 * The rank a prompt over its model's limit gives things up in, lowest first
 * (decided 2026-12-13): every look clause, then scene, framing and motion
 * together (the fewest of them, ordered by {@link DIRECTION_DROP_ORDER}), then
 * the subject. A direction clause takes its registry row's `dropGroup`, a
 * wired picker its catalog's (`VideoPromptHint.group`).
 */
const DROP_RANK: Readonly<Record<DirectionDropGroup | "subject", number>> = {
  look: 0,
  scene: 1,
  framing: 1,
  effect: 1,
  camera: 1,
  subject: 2,
}

/** The rank whose picks go fewest first, in the fixed order. */
const FEWEST_FIRST_RANK = 1

type FoldGroup = DirectionDropGroup | "subject"

/** How important a group is when it is put back or restored: the subject, then the drop order read backwards. */
function keepImportance(group: FoldGroup): number {
  return group === "subject" ? DIRECTION_DROP_ORDER.length : directionDropImportance(group)
}

/** A rendered catalog clause: the line it reads on, its group and rank, and an id that survives a change of form. */
interface RankedClause extends SlottedPromptClause {
  /** `<row key>#<n>` (`subject#<n>` for the subject): the row's n-th clause in this fold. */
  readonly id: string
  readonly group: FoldGroup
  readonly rank: number
}

/** Something step 3 can drop: a hint (by index) or a catalog clause (by id). */
interface DropUnit {
  readonly hint?: number
  readonly clause?: string
  readonly group: FoldGroup
  readonly rank: number
}

/**
 * The whole video prompt fold, as every video path runs it: the prompt, then the
 * `hints` (`appendPromptHints`), then the identity-lock clause, then
 * `composeVideoPromptText`'s subject + direction + structured fold. The routes
 * call `composeVideoPromptText` (no hints: their client already folded its
 * graph); the canvas run and the editor call this, so both engines send the
 * same text by construction.
 *
 * UNDER THE LIMIT (or with no `cap`): every clause in its full form, byte for
 * byte what the steps above produce one after another.
 *
 * OVER THE LIMIT, measured through `frame` — every length is the real framed
 * length, since separators and the `[style]` header make savings not add up:
 *
 *  1. SHORTER FORMS, stage by stage ({@link SHORTEN_STAGE}): every look
 *     clause's shorter form, stored (its `compact` rendering) or wired (a full
 *     picker's compact form); then every scene and framing clause's (`close-up`
 *     for `close-up shot, …`); then motion's first step down, then its next.
 *     Within a stage the best fit wins: of every combination of shorter forms
 *     that makes the prompt fit, the one that keeps the most text; a tie goes
 *     to fewer swaps, then to the clauses later in the prompt. When none fits,
 *     the stage takes them all and the next goes on. Above
 *     {@link MAX_BEST_FIT_CANDIDATES} candidates in a stage, one at a time
 *     instead ({@link shortenGreedily}).
 *  2. THE SUBJECT FALLS BACK TO ITS SHORT FORM (a lane that folds it in full).
 *  3. DROPS, by rank (decided 2026-12-13): every look clause first — stored or
 *     wired, one at a time from the end of the text, so the `[style]` scene
 *     line, then its film line, then the wired look pickers. Then scene,
 *     framing and motion together: the FEWEST of their picks that make the
 *     prompt fit, and of sets as large the one that spares the more important
 *     picks by {@link DIRECTION_DROP_ORDER} — scene, then framing, then
 *     effects, the camera move last; within a group the later clause goes
 *     first. Never by character count. The search is exact while it stays
 *     within {@link DROP_SEARCH_BUDGET} measurements; past that the picks go in
 *     that order until the prompt fits ({@link dropInOrder}). The subject last
 *     of all, from the end. A wired picker dropped keeps the user's own words
 *     in it (`VideoPromptHint.remains`).
 *  4. PUT BACK: every dropped clause that fits again, in the reverse of the
 *     drop order; then every shortened clause's fuller form that fits again,
 *     the most important first (the subject, the camera move, effects,
 *     framing, scene, looks), each from the start of the text, the fullest
 *     form first.
 *
 * Never dropped: the prose, the node's own Motion setting, a character's
 * element, the identity clause, the structured fragment and the frame's own
 * text. After steps 1 and 2 every motion clause and the subject read exactly
 * what they read before motion read `term (hint)` on video, and every look,
 * scene and framing clause no more, so a prompt that fit then still fits
 * without dropping anything.
 */
export function foldVideoPrompt(input: FoldVideoPromptInput): string | undefined {
  const hints = input.hints ?? []
  const mode = input.hintMode ?? VIDEO_HINT_MODE_DEFAULT
  const subjectMode = input.subjectHintMode ?? SUBJECT_VIDEO_HINT_MODE_DEFAULT
  // User CONTENT, not a garnish: never sheddable, always last IN THE BODY (the
  // `[style]` section reads after it).
  const structuredFragment = input.structured ? renderStructuredFields(input.structured) : ""

  const hintText = (state: FoldState, i: number): string => {
    const level = state.hintLevels.get(i) ?? 0
    return level === 0 ? hints[i].text : (hints[i].shorter?.[level - 1] ?? hints[i].text)
  }

  const leadOf = (state: FoldState, dropped: ReadonlySet<number>): string | undefined => {
    let p = input.prompt
    const texts = hints
      .map((h, i) => (dropped.has(i) ? (h.remains ?? "") : hintText(state, i)))
      .filter((t) => t.length > 0)
    if (texts.length > 0) p = appendPromptHints(p, texts)
    if (input.identityClause) p = p ? `${p} ${input.identityClause}` : input.identityClause
    return p
  }

  // The catalog clauses, subject FIRST then direction — FOLD order, which is the
  // only order they are ever rendered in: a drop removes clauses from this list
  // and never reorders it, so whatever stays reads where it read before. Each
  // clause carries the slot it reads in (`composeSectionedPrompt` renders each
  // slot in list order), its group and rank, and an id that names the same
  // clause in any form (a row's n-th clause). One render per fold state.
  const rendered = new WeakMap<FoldState, RankedClause[]>()
  const clausesOf = (state: FoldState): RankedClause[] => {
    const cached = rendered.get(state)
    if (cached !== undefined) return cached
    const count = new Map<string, number>()
    const idOf = (key: string): string => {
      const n = count.get(key) ?? 0
      count.set(key, n + 1)
      return `${key}#${n}`
    }
    const out: RankedClause[] = [
      ...renderSubjectHints(input.subject, {
        surface: "video",
        mode: state.shortSubject ? "compact" : subjectMode,
      })
        .filter((text) => text.length > 0)
        .map((text) => ({ text, slot: "body" as const, group: "subject" as const, rank: DROP_RANK.subject, id: idOf("subject") })),
      ...renderDirectionHintClauses(input.direction, {
        surface: "video",
        mode,
        ...(state.bareRows.size > 0 ? { bareRows: state.bareRows } : {}),
        ...(state.compactRows.size > 0 ? { compactRows: state.compactRows } : {}),
      })
        .filter((clause) => clause.text.length > 0)
        .map((clause) => {
          const group = directionDropGroupFor(clause.key, input.direction) ?? "look"
          return { text: clause.text, slot: styleSlotFor(clause), group, rank: DROP_RANK[group], id: idOf(clause.key) }
        }),
    ]
    rendered.set(state, out)
    return out
  }

  // Nothing folded — no hint, no body clause AND no section — returns the
  // caller's value straight back, `undefined` included. A FULL drop lands there
  // too (when no hint text is left), which is what keeps the no-op contract
  // intact: the route's `composed !== prompt` guard then correctly leaves
  // `input_data.userPrompt` unpinned.
  const composeWith = (state: FoldState, dropped: ReadonlySet<DropUnit>): string | undefined => {
    const hintsOut = new Set<number>()
    const clausesOut = new Set<string>()
    for (const unit of dropped) {
      if (unit.hint !== undefined) hintsOut.add(unit.hint)
      if (unit.clause !== undefined) clausesOut.add(unit.clause)
    }
    const clauses = clausesOf(state)
    return composeSectionedPrompt(
      leadOf(state, hintsOut),
      clausesOut.size > 0 ? clauses.filter((c) => !clausesOut.has(c.id)) : clauses,
      structuredFragment,
    )
  }
  const NONE: ReadonlySet<DropUnit> = new Set()

  const cap = input.cap
  if (cap === undefined) return composeWith(FULL_STATE, NONE)

  const frame = input.frame ?? ((body: string | undefined) => body)
  const measureWith = (state: FoldState, dropped: ReadonlySet<DropUnit>): number =>
    frame(composeWith(state, dropped))?.length ?? 0
  const measure = (state: FoldState): number => measureWith(state, NONE)

  // Every clause in its full form first (the under-limit byte-parity pass).
  let state = FULL_STATE
  let framedLength = measure(state)
  if (framedLength <= cap) return composeWith(state, NONE)

  // Step 1 — shorter forms, stage by stage. The candidates in the order the
  // prompt reads them (the hints, then the direction rows: the body, the
  // `[style]` film line, its scene line), so "later" means later in the prompt.
  // In a stage a hint steps down to the last of its forms that stage takes.
  // Each also names how to give its fuller forms back (step 4).
  interface Shortening {
    readonly stage: number
    readonly group: FoldGroup
    readonly apply: (s: FoldState) => FoldState
  }
  const swaps: Shortening[] = []
  hints.forEach((h, i) => {
    const stages = (h.shorter ?? []).map((_, k) => shortenStage(h.group, k))
    for (const stage of new Set(stages)) {
      const level = stages.lastIndexOf(stage) + 1
      swaps.push({
        stage,
        group: h.group ?? "effect",
        apply: (s) => ({ ...s, hintLevels: new Map([...s.hintLevels, [i, level]]) }),
      })
    }
  })
  for (const key of [...compactableDirectionKeys(input.direction, "video")].sort(byReadingPosition)) {
    const group = directionDropGroupFor(key, input.direction) ?? "look"
    swaps.push({ stage: shortenStage(group, 0), group, apply: (s) => ({ ...s, compactRows: new Set([...s.compactRows, key]) }) })
  }
  for (const key of [...bareDirectionKeys(input.direction, "video")].sort(byReadingPosition)) {
    const group = directionDropGroupFor(key, input.direction) ?? "effect"
    swaps.push({ stage: shortenStage(group, 0), group, apply: (s) => ({ ...s, bareRows: new Set([...s.bareRows, key]) }) })
  }
  for (const stage of [...new Set(swaps.map((s) => s.stage))].sort((a, b) => a - b)) {
    if (framedLength <= cap) break
    // A shorter form that saves nothing on its own (its text is already its
    // shortest) is no candidate.
    const saving = swaps
      .filter((s) => s.stage === stage && measure(s.apply(state)) < framedLength)
      .map((s) => s.apply)
    const shortened =
      saving.length > MAX_BEST_FIT_CANDIDATES
        ? shortenGreedily(state, framedLength, saving, cap, measure)
        : shortenBestFit(state, saving, cap, measure)
    if (shortened === undefined) continue
    state = shortened.state
    framedLength = shortened.framedLength
  }

  // Step 2 — the subject to its short form.
  if (framedLength > cap && input.subject !== undefined && subjectMode !== "compact") {
    state = { ...state, shortSubject: true }
    framedLength = measure(state)
  }

  let dropped: ReadonlySet<DropUnit> = NONE
  if (framedLength > cap) {
    // Step 3 — the units in the order the prompt reads them (the hints lead the
    // body; then the body's clauses, the film line, the scene line), rank by rank.
    const clauses = clausesOf(state)
    const units: DropUnit[] = [
      ...hints.flatMap((h, i) =>
        h.group !== undefined && hintText(state, i) !== (h.remains ?? "")
          ? [{ hint: i, group: h.group, rank: DROP_RANK[h.group] }]
          : [],
      ),
      ...inRenderedOrder(clauses).map((i) => ({ clause: clauses[i].id, group: clauses[i].group, rank: clauses[i].rank })),
    ]
    const droppedInOrder: DropUnit[] = []
    const dropAll = (more: readonly DropUnit[]) => {
      dropped = new Set([...dropped, ...more])
      droppedInOrder.push(...more)
      framedLength = measureWith(state, dropped)
    }
    for (const rank of [...new Set(units.map((u) => u.rank))].sort((a, b) => a - b)) {
      if (framedLength <= cap) break
      const inRank = units.filter((u) => u.rank === rank)
      if (rank === FEWEST_FIRST_RANK) {
        // The order they would go in: least important group first, and within
        // a group the clause later in the text first.
        const order = inRank
          .map((unit, position) => ({ unit, position }))
          .sort((a, b) => keepImportance(a.unit.group) - keepImportance(b.unit.group) || b.position - a.position)
          .map(({ unit }) => unit)
        const base = dropped
        const lengthWithout = (more: readonly DropUnit[]) => measureWith(state, new Set([...base, ...more]))
        const fit = dropFewestInOrder(order.length, cap, (mask) => lengthWithout(order.filter((_, i) => (mask >>> i) & 1)))
        if (fit === "over-budget") dropAll(dropInOrder(order, cap, lengthWithout))
        // Nothing fits even with the whole rank gone: all of it goes.
        else dropAll(fit === undefined ? order : order.filter((_, i) => (fit >>> i) & 1))
        continue
      }
      // From the end of the text, one at a time.
      for (const unit of [...inRank].reverse()) {
        if (framedLength <= cap) break
        dropAll([unit])
      }
    }
    // Nothing droppable is left and it still overflows: the provider clamp stands.
    if (framedLength > cap) return composeWith(state, dropped)

    // Step 4 — put back what fits again, in the reverse of the drop order.
    for (const unit of [...droppedInOrder].reverse()) {
      const without = new Set([...dropped].filter((u) => u !== unit))
      const length = measureWith(state, without)
      if (length > cap) continue
      dropped = without
      framedLength = length
    }
  }

  // Step 4, then: every shortened clause's fuller form that fits again, the
  // most important first, each from the start of the text, the fullest form
  // first.
  const restorations: Array<{ readonly group: FoldGroup; readonly position: number; readonly forms: ReadonlyArray<(s: FoldState) => FoldState> }> = []
  if (state.shortSubject && subjectMode !== "compact") {
    restorations.push({ group: "subject", position: -1, forms: [(s) => ({ ...s, shortSubject: false })] })
  }
  for (const [i, level] of state.hintLevels) {
    if (level === 0) continue
    const forms = Array.from({ length: level }, (_, target) => (s: FoldState) => ({
      ...s,
      hintLevels: new Map([...s.hintLevels, [i, target]]),
    }))
    restorations.push({ group: hints[i].group ?? "effect", position: i, forms })
  }
  const rowPosition = (key: string) => hints.length + (ROW_READING_POSITION.get(key) ?? 0)
  for (const key of state.compactRows) {
    restorations.push({
      group: directionDropGroupFor(key, input.direction) ?? "look",
      position: rowPosition(key),
      forms: [(s) => ({ ...s, compactRows: new Set([...s.compactRows].filter((k) => k !== key)) })],
    })
  }
  for (const key of state.bareRows) {
    restorations.push({
      group: directionDropGroupFor(key, input.direction) ?? "effect",
      position: rowPosition(key),
      forms: [(s) => ({ ...s, bareRows: new Set([...s.bareRows].filter((k) => k !== key)) })],
    })
  }
  restorations.sort((a, b) => keepImportance(b.group) - keepImportance(a.group) || a.position - b.position)
  for (const { forms } of restorations) {
    for (const form of forms) {
      const fuller = form(state)
      const length = measureWith(fuller, dropped)
      if (length > cap) continue
      state = fuller
      framedLength = length
      break
    }
  }
  return composeWith(state, dropped)
}

/** Where each slot reads in the assembled prompt: the body, then the `[style]` film line, then its scene line. */
const RENDERED_SLOT_RANK: Readonly<Record<SlottedPromptClause["slot"], number>> = { body: 0, film: 1, scene: 2 }

/**
 * The clause indexes in the order the assembled prompt reads them. Stable: within
 * a slot the fold order (subject before direction, then the registry table) is
 * kept, which is the order `composeSectionedPrompt` renders that slot in.
 */
function inRenderedOrder(clauses: readonly SlottedPromptClause[]): number[] {
  return clauses
    .map((clause, index) => ({ clause, index }))
    .sort((a, b) => RENDERED_SLOT_RANK[a.clause.slot] - RENDERED_SLOT_RANK[b.clause.slot] || a.index - b.index)
    .map(({ index }) => index)
}

/**
 * Where a direction row's clauses read in the assembled prompt: its slot (the
 * body, the film line, the scene line), then the table order within it — the
 * order {@link inRenderedOrder} gives its clauses. Step 1's "later clause" and
 * step 4's "from the start of the text" read it, so shortening, dropping and
 * putting back agree on what comes first.
 */
const ROW_READING_POSITION: ReadonlyMap<string, number> = new Map(
  DIRECTION_FIELDS.map((spec, index) => [spec.key, RENDERED_SLOT_RANK[styleSlotFor(spec)] * DIRECTION_FIELDS.length + index]),
)

function byReadingPosition(a: string, b: string): number {
  return (ROW_READING_POSITION.get(a) ?? 0) - (ROW_READING_POSITION.get(b) ?? 0)
}
