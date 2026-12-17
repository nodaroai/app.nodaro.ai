import type { CharacterMotionMetadata } from "./character-motion/types.js"
/**
 * Public, discoverable registry of the parameter-picker catalogs.
 *
 * This is the pure-data mirror of the frontend picker registry
 * (`frontend/src/lib/parameter-picker-registry.tsx`). It contains NO React —
 * just the catalog metadata + flattened options — so it can be consumed by
 * the backend, the public SDK, docs tooling, and the editor alike from one
 * source of truth.
 *
 * Two kinds of entry (mirroring the frontend):
 *  - "single": one value field whose value is a string id chosen from a
 *    catalog. `options` carries the full flattened catalog (id/label/
 *    description/category/promptHint), so a consumer can render a picker or
 *    resolve an id → prompt fragment without importing the heavy frontend
 *    registry.
 *  - "multi": several value fields (e.g. Framing.shotSize + .angle + …).
 *    Structured / multi-dimensional. There is no single catalog to flatten,
 *    so instead of top-level `options` each multi entry carries a
 *    `dimensions` array — one self-describing entry per field
 *    ({ field, label, options }) in `fields` order — so a consumer can render
 *    a per-field picker or resolve any field's id → prompt fragment without
 *    importing the heavy frontend registry.
 *
 * A drift-guard test (`frontend/src/lib/__tests__/picker-catalogs-sync.test.ts`)
 * asserts parity between this registry and the frontend one so the two cannot
 * silently diverge.
 *
 * NOTE on `promptHint` for the four Object-entity catalogs (animal / vehicle /
 * weapon / furniture): those catalog entries do NOT carry a `promptHint`
 * field — at runtime `getParameterPromptHint` synthesizes the fragment from
 * `label` + `description` ("featuring a golden retriever, …"). We reproduce the
 * exact same phrasing here so each option's `promptHint` is non-empty AND
 * matches what actually gets injected downstream.
 */

import { SETTINGS, SETTING_CATEGORY_LABELS } from "./setting.js"
import { ATMOSPHERES } from "./atmosphere.js"
import { STYLES } from "./style.js"
import { COLOR_LOOKS, COLOR_LOOK_CATEGORY_LABELS, COLOR_LOOK_CATEGORY_ORDER } from "./color-look.js"
import { MOODS, MOOD_CATEGORY_LABELS, MOOD_CATEGORY_ORDER } from "./mood.js"
import { PHOTOGRAPHERS, PHOTOGRAPHER_CATEGORY_LABELS, PHOTOGRAPHER_CATEGORY_ORDER } from "./photographer.js"
import { AESTHETICS, AESTHETIC_CATEGORY_LABELS, AESTHETIC_CATEGORY_ORDER } from "./aesthetic.js"
import { ERAS, ERA_CATEGORY_LABELS, ERA_CATEGORY_ORDER } from "./era.js"
import { PHOTO_GENRES, PHOTO_GENRE_CATEGORY_LABELS, PHOTO_GENRE_CATEGORY_ORDER } from "./photo-genre.js"
import { BACKDROPS, BACKDROP_CATEGORY_LABELS, BACKDROP_CATEGORY_ORDER } from "./backdrop.js"
import { RENDER_QUALITIES } from "./render-quality.js"
import { COMPOSITION_EFFECTS } from "./composition-effects.js"
import { ACTION_FX, ACTION_FX_CATEGORY_LABELS, ACTION_FX_CATEGORY_ORDER } from "./action-fx.js"
import { LOOP_SUBJECTS, LOOP_SUBJECT_CATEGORY_LABELS, LOOP_SUBJECT_CATEGORY_ORDER } from "./loop-subject.js"
import { POST_PROCESS_EFFECTS } from "./post-process-effects.js"
import { CAMERA_MOTIONS, CAMERA_MOTION_CATEGORY_LABELS, CAMERA_MOTION_CATEGORY_ORDER } from "./camera-motions.js"
import { LENSES } from "./lens.js"
import { CAMERA_FORMATS } from "./camera-format.js"
import {
  TRANSITIONS,
  TRANSITION_CATEGORY_LABELS,
  TRANSITION_CATEGORY_ORDER,
  TRANSITION_POSITIONS,
  TRANSITION_DURATIONS,
  TRANSITION_INTENSITIES,
} from "./transitions.js"
import {
  CHARACTER_FX,
  CHARACTER_FX_CATEGORY_LABELS,
  CHARACTER_FX_CATEGORY_ORDER,
  CHARACTER_FX_POSITIONS,
  CHARACTER_FX_DURATIONS,
  CHARACTER_FX_INTENSITIES,
} from "./character-fx.js"
import {
  CHARACTER_MOTIONS,
  CHARACTER_MOTION_CATEGORY_LABELS,
  CHARACTER_MOTION_CATEGORY_ORDER,
  CHARACTER_MOTION_POSITIONS,
  CHARACTER_MOTION_PACES,
} from "./character-motion.js"
import { POSES, POSE_CATEGORY_LABELS, POSE_CATEGORY_ORDER } from "./pose.js"
import { MATERIALS, MATERIAL_CATEGORY_LABELS, MATERIAL_CATEGORY_ORDER } from "./materials.js"
import {
  ANIMALS,
  ANIMAL_SUBCATEGORY_LABELS,
  ANIMAL_SUBCATEGORY_ORDER,
  getAnimalPromptHint,
  VEHICLES,
  VEHICLE_SUBCATEGORY_LABELS,
  VEHICLE_SUBCATEGORY_ORDER,
  WEAPONS,
  WEAPON_SUBCATEGORY_LABELS,
  WEAPON_SUBCATEGORY_ORDER,
  FURNITURE,
  FURNITURE_SUBCATEGORY_LABELS,
  FURNITURE_SUBCATEGORY_ORDER
} from "@nodaro/shared/catalogs"
import type { ProjectedCatalog, ProjectedCatalogOption, ProjectedCatalogDimension, ProjectedCatalogSection } from "@nodaro/shared/types"
import { pickerOptionImage, pickerOptionImageUrl, pickerSectionImageUrl, type PickerImageOptions, type PickerOptionImage } from "./picker-art/images.js"
import { HELD_PROPS, HELD_PROP_CATEGORY_LABELS, HELD_PROP_CATEGORY_ORDER } from "./held-prop.js"
import { FRAMINGS, FRAMING_FIELD_BY_CATEGORY, FRAMING_CATEGORY_LABELS } from "./framing.js"
import { LIGHTINGS, LIGHTING_FIELD_BY_CATEGORY, LIGHTING_CATEGORY_ORDER, LIGHTING_CATEGORY_LABELS } from "./lighting.js"
import { TEMPORALS, TEMPORAL_FIELD_BY_CATEGORY, TEMPORAL_CATEGORY_LABELS } from "./temporal.js"
import { EXPOSURE_SETTINGS, EXPOSURE_FIELD_BY_CATEGORY, EXPOSURE_CATEGORY_LABELS } from "./exposure-settings.js"
import { PEOPLE, PERSON_FIELD_BY_DIMENSION, PERSON_DIMENSION_ORDER, PERSON_DIMENSION_LABELS } from "./person.js"
import { STYLINGS, STYLING_FIELD_BY_DIMENSION, STYLING_DIMENSION_ORDER, STYLING_DIMENSION_LABELS } from "./styling.js"
import { catalogTopics } from "./catalog-sections.js"
import { MUSIC_GENRES, MUSIC_ERAS } from "./music-genre.js"
import { MUSIC_ENERGIES, MUSIC_EMOTIONS, MUSIC_VIBES } from "./music-mood.js"
import { INSTRUMENTS, PRODUCTION_STYLES, VOCAL_PRESENCE, SINGING_STYLES } from "./instrumentation.js"
import { VOICE_AGES, VOICE_GENDERS, VOICE_LANGUAGES, VOICE_ACCENTS, VOICE_TIMBRES } from "./voice-character.js"
import { VOICE_PACES, VOICE_EMOTIONS, VOICE_ARCHETYPES } from "./voice-delivery.js"
import { composePickerCatalogs, getRegisteredCatalogPacks, catalogPacksVersion } from "./catalog-packs.js"
import { setComposedCatalogResolver } from "./catalog-overlay.js"
import { deriveTerm, resolveTerm } from "./term.js"

export interface PickerOption {
  /** Character Motion only: authored prerequisites, state and search metadata. */
  readonly motion?: CharacterMotionMetadata

  readonly id: string
  readonly label: string
  readonly description?: string
  /** The group id (matches `categoryOrder` / `categoryLabels`). */
  readonly category?: string
  readonly promptHint: string
  /** W1-a: see Person.adultOnly. Carried verbatim through packs. */
  readonly adultOnly?: true
  /**
   * The short professional term this id injects in COMPACT hint mode ("whip
   * pan left" where `promptHint` is the full mechanism sentence). Always
   * present and already RESOLVED via `resolveTerm` — an authored `term` when
   * the catalog entry carries one, the derived label otherwise, and `""` for
   * a no-op ("auto"/"none") entry that injects nothing. Consumers render
   * `label` and inject `term`; they never derive it themselves.
   */
  readonly term: string
  /**
   * Style only: the wording a VIDEO prompt injects in place of `promptHint`
   * (see `Style.videoPromptHint`). Present only on an entry that authors one;
   * absent means video uses `promptHint`. A pack option may carry its own. On
   * this in-memory catalog only: the wire projection (`projectPickerCatalog`)
   * does not carry it.
   */
  readonly videoPromptHint?: string
  /**
   * Style only: the outputs the style is offered for. Present only on a style
   * offered for one of them (`["video"]`: a look that only works in motion);
   * absent means both. Carried to the wire (`projectPickerCatalog`). An image style list leaves out an option without
   * "image".
   */
  readonly media?: ReadonlyArray<"image" | "video">
  /** Style only: `false` on a style restyle lists leave out (`Style.restyle`); absent means offered. Carried to the wire. */
  readonly restyle?: false
  /**
   * Transitions only: present (`true`) on a row whose mechanism is a CUT, so
   * it takes no duration and no intensity — see `Transition.instant` /
   * `isInstantTransition`. A consumer that only reads this catalog (Studio
   * builds the transition levers from `getPickerCatalog("transition")`) hides
   * those levers for such a row. Carried from the base catalog; a row a
   * catalog pack ADDS has it only when the pack's own option says so, and
   * absent means "has a duration" — the safe reading, since the composer then
   * behaves as before. On this in-memory catalog only: the wire projection
   * (`projectPickerCatalog`) does not carry it.
   */
  readonly instant?: true
  /**
   * Transitions only: present (`true`) on a CUT that a `blendsCut` duration
   * turns into a BLENDED CUT — see `Transition.blendable` /
   * `isBlendableTransition`. Always beside `instant`. A consumer offers such a
   * row's Duration as a Blend lever (hard cut, or one of the `blendsCut`
   * steps of the catalog's `duration` dimension). Carried like `instant`, and
   * like it on this in-memory catalog only.
   */
  readonly blendable?: true
  /**
   * Transition `duration` dimension only: present (`true`) on the step that
   * blends a `blendable` cut (`short`) — see `TransitionTimingOption.blendsCut`
   * / `blendedCutClause`. On this in-memory catalog only.
   */
  readonly blendsCut?: true
  /**
   * PER-OPTION PARAMETERS — extra node-data fields that apply only while THIS
   * option is picked, each with its own rows (Transitions: a wipe's
   * `wipeDirection`; see `Transition.options`). Same shape as the catalog's
   * `dimensions`, but scoped to the row that declares them: a consumer shows
   * the control while the row is picked and stores the chosen row id under
   * `field` beside the pick. The `auto` row leads each list and means "send
   * nothing"; a row's `promptHint` is the phrase it writes into the option's
   * description, not a clause of its own. Absent on every other option.
   */
  readonly params?: readonly PickerDimension[]
  /** Only present if the source catalog entry already carries a data icon/emoji/thumbnail field. */
  readonly icon?: string
}

/**
 * A self-describing dimension of a multi-dim picker: one value field plus the
 * full option list valid for that field. `dimensions[i].field` mirrors the
 * frontend picker's `fields[i]` exactly (same order), so a consumer can render
 * a per-field picker or resolve an id → prompt fragment for any dimension
 * without importing the heavy frontend registry.
 */
export interface PickerDimension {
  /** The node-data field this dimension writes to (e.g. "shotSize"). */
  readonly field: string
  /** Human-readable label for the dimension (e.g. "Shot Size"). */
  readonly label: string
  /** Flattened options valid for this field. */
  readonly options: readonly PickerOption[]
}

export interface PickerCatalog {
  readonly nodeType: string
  readonly label: string
  /** The i18n catalog id (mirrors the frontend entry's `catalogId`). */
  readonly catalogId: string
  readonly kind: "single" | "multi"
  /** single only — the node-data field the chosen id is written to. */
  readonly valueField?: string
  /** single only — the catalog id selected by default. */
  readonly defaultValue?: string
  readonly categoryOrder?: readonly string[]
  readonly categoryLabels?: Readonly<Record<string, string>>
  /** single-dim: flattened catalog options. */
  readonly options?: readonly PickerOption[]
  /** multi-dim: the dimension keys (no single catalog to flatten). */
  readonly fields?: readonly string[]
  /** Per-field option lists. Multi-dim catalogs always carry these, one per
   *  `fields` entry in order; a single-dim catalog carries them when it has
   *  secondary parameter fields beside its main picker (transition
   *  position/duration/intensity). */
  readonly dimensions?: readonly PickerDimension[]
}

/** Minimal shape every single-dim catalog entry satisfies. */
interface BaseCatalogEntry {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly promptHint: string
  /** Optional authored compact term (see `term.ts` for the convention). */
  readonly term?: string
  /** Style: see `Style.videoPromptHint`. Propagated verbatim into the flattened option. */
  readonly videoPromptHint?: string
  /** Style: see `Style.media`. Propagated verbatim into the flattened option. */
  readonly media?: ReadonlyArray<"image" | "video">
  /** Style: see `Style.restyle`. Propagated verbatim into the flattened option. */
  readonly restyle?: false
  /** W1-a: see Person.adultOnly. Propagated verbatim into the flattened option. */
  readonly adultOnly?: true
  /** Transitions: see `Transition.instant`. Propagated into the flattened option as `instant: true`. */
  readonly instant?: boolean
  /** Transitions: see `Transition.blendable`. Propagated into the flattened option as `blendable: true`. */
  readonly blendable?: boolean
  /** Transition durations: see `TransitionTimingOption.blendsCut`. Propagated as `blendsCut: true`. */
  readonly blendsCut?: boolean
  /** Transitions: see `Transition.options`. Propagated as the option's `params`. */
  readonly options?: ReadonlyArray<{
    readonly field: string
    readonly label: string
    readonly choices: ReadonlyArray<{
      readonly id: string
      readonly label: string
      readonly description: string
      readonly phrase: string
      readonly term: string
    }>
  }>
}

/**
 * Flatten a single-dim catalog array into `PickerOption`s.
 *
 * `categoryField` mirrors the field the frontend's `mapCat(ARR, "<field>")`
 * used — `"category"`, `"subcategory"`, or omitted (no grouping). None of the
 * catalogs carry an entry-level icon/emoji/thumbnail field, so `icon` is never
 * emitted (icons are derived from the id via render helpers, which are React
 * and intentionally excluded).
 */
function toOptions<T extends BaseCatalogEntry>(
  arr: ReadonlyArray<T>,
  categoryField?: keyof T,
): ReadonlyArray<PickerOption> {
  return arr.map((e) => {
    const opt: { -readonly [K in keyof PickerOption]?: PickerOption[K] } = {
      id: e.id,
      label: e.label,
      promptHint: e.promptHint,
      // Resolved here — never at the consumer — so an authored `term` on the
      // catalog entry flows through automatically and a no-op entry resolves
      // to "".
      term: resolveTerm(e),
    }
    if (e.description) opt.description = e.description
    if (e.videoPromptHint) opt.videoPromptHint = e.videoPromptHint
    if (e.media) opt.media = e.media
    if (e.restyle === false) opt.restyle = false
    if (categoryField) opt.category = e[categoryField] as unknown as string
    if (e.adultOnly) opt.adultOnly = true
    if (e.instant) opt.instant = true
    if (e.blendable) opt.blendable = true
    if (e.blendsCut) opt.blendsCut = true
    if (e.options?.length) {
      opt.params = e.options.map((o) => ({
        field: o.field,
        label: o.label,
        options: o.choices.map((c) => ({
          id: c.id,
          label: c.label,
          description: c.description,
          promptHint: c.phrase,
          term: c.term,
        })),
      }))
    }
    return opt as PickerOption
  })
}

/**
 * The four Object-entity catalogs (animal / vehicle / weapon / furniture) lack
 * a `promptHint` field; their fragment is synthesized at runtime from
 * label + description. Reproduce the exact phrasing from
 * `getParameterPromptHint` so the registry stays faithful + every option's
 * `promptHint` is non-empty.
 *
 * ANIMALS is the exception, and the direction of travel for the other three:
 * its phrasing now has ONE owner, `@nodaro/shared`'s `getAnimalPromptHint`,
 * which this funnel and `getParameterPromptHint` both call instead of
 * re-authoring the sentence. `phrase` therefore takes the ENTRY (not
 * label+description), so a catalog whose phrasing has moved to a getter can be
 * pointed at it.
 */
interface ObjectCatalogEntry {
  readonly id: string
  readonly label: string
  readonly subcategory: string
  readonly description: string
  /** Optional authored compact term (see `term.ts` for the convention). */
  readonly term?: string
}
function objectOptions(
  arr: ReadonlyArray<ObjectCatalogEntry>,
  phrase: (entry: ObjectCatalogEntry) => string,
): ReadonlyArray<PickerOption> {
  return arr.map((e) => ({
    id: e.id,
    label: e.label,
    description: e.description,
    category: e.subcategory,
    promptHint: phrase(e),
    // Object entities have no `promptHint` field of their own (it is
    // synthesized above), so the term cannot come from `resolveTerm`'s
    // empty-hint rule: an authored `term` wins, and otherwise the label IS the
    // professional term for a concrete object ("golden retriever", "katana").
    // The fallback goes through `deriveTerm` — NOT a bare `toLowerCase()` — so
    // a parenthetical label ("Rifle (bolt-action)") is stripped the same way
    // every other catalog strips it. That also keeps the guard test honest:
    // it treats `term !== deriveTerm(label)` as proof a human authored the
    // term, so a fallback that diverges from `deriveTerm` would make a mangled
    // value look authored and ship it.
    term: e.term ?? deriveTerm(e.label),
  }))
}

// ---------------------------------------------------------------------------
// Multi-dim `dimensions` builders
//
// Each builder is driven by the picker's `fields` array (the canonical order
// mirrored from `MULTI_PICKERS` in the frontend registry), so a dimension is
// emitted for exactly those fields, in that order. Catalog dimensions that
// have no corresponding picker field (e.g. lighting's lighting-ratio /
// color-temperature, person's regional-aesthetic, styling's outfit/top/…) are
// intentionally omitted — they aren't exposed by the multi-dim picker UI.
// ---------------------------------------------------------------------------

/** "shotSize" → "Shot Size", "vocalPresence" → "Vocal Presence". */
function humanize(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase())
}

/**
 * Pattern A — category-discriminated. ONE catalog whose entries each carry a
 * `category`; a `fieldByCategory` map translates category → consumer field.
 * For each picker `field`, options = catalog entries whose mapped field equals
 * it; the dimension label comes from `categoryLabels[category]`.
 */
function categoryDiscriminatedDims<C extends string, T extends BaseCatalogEntry & { category: C }>(
  fields: ReadonlyArray<string>,
  arr: ReadonlyArray<T>,
  fieldByCategory: Readonly<Record<C, string>>,
  categoryLabels: Readonly<Record<C, string>>,
): ReadonlyArray<PickerDimension> {
  // Resolve, per field, the category whose mapped field equals it.
  const categoryByField = new Map<string, C>()
  for (const cat of Object.keys(fieldByCategory) as C[]) {
    categoryByField.set(fieldByCategory[cat], cat)
  }
  return fields.map((field) => {
    const category = categoryByField.get(field)
    if (!category) {
      throw new Error(`picker-catalogs: no category maps to field "${field}"`)
    }
    const options = toOptions(arr.filter((e) => e.category === category))
    return { field, label: categoryLabels[category], options }
  })
}

/**
 * Pattern A' — dimension-discriminated. ONE catalog whose entries each carry a
 * `dimension` (kebab-case); a `fieldByDimension` map translates dimension →
 * consumer field (camelCase). For each picker `field`, options = catalog
 * entries whose mapped field equals it; the dimension label comes from
 * `dimensionLabels[dimension]`.
 */
function dimensionDiscriminatedDims<D extends string, T extends BaseCatalogEntry & { dimension: D }>(
  fields: ReadonlyArray<string>,
  arr: ReadonlyArray<T>,
  fieldByDimension: Readonly<Record<D, string>>,
  dimensionLabels: Readonly<Record<D, string>>,
): ReadonlyArray<PickerDimension> {
  const dimensionByField = new Map<string, D>()
  for (const dim of Object.keys(fieldByDimension) as D[]) {
    dimensionByField.set(fieldByDimension[dim], dim)
  }
  return fields.map((field) => {
    const dimension = dimensionByField.get(field)
    if (!dimension) {
      throw new Error(`picker-catalogs: no dimension maps to field "${field}"`)
    }
    const options = toOptions(arr.filter((e) => e.dimension === dimension))
    return { field, label: dimensionLabels[dimension], options }
  })
}

/**
 * Pattern B — one independent catalog array per field, in `fields` order.
 * The dimension label is humanized from the field name.
 */
function perFieldDims(
  fieldArrays: ReadonlyArray<readonly [field: string, arr: ReadonlyArray<BaseCatalogEntry>]>,
): ReadonlyArray<PickerDimension> {
  return fieldArrays.map(([field, arr]) => ({
    field,
    label: humanize(field),
    options: toOptions(arr),
  }))
}

/**
 * Pattern C — hierarchical music-genre. Three fields:
 *  - genre    → MUSIC_GENRES (top-level)
 *  - subgenre → every MUSIC_GENRES[].subgenres flattened
 *  - era      → MUSIC_ERAS
 *
 * Genre / subgenre / era entries each carry their own `promptHint` (the exact
 * fragment `buildMusicGenreHints` injects for the genre and era cases). We
 * pass those through directly rather than re-deriving via
 * `getParameterPromptHint`, because that helper resolves a subgenre only in
 * the context of its parent genre — a lone `{ subgenre }` yields an empty
 * string. Pass-through keeps every option's hint non-empty and faithful.
 */
function musicGenreDims(fields: ReadonlyArray<string>): ReadonlyArray<PickerDimension> {
  const optionsByField: Record<string, ReadonlyArray<PickerOption>> = {
    genre: MUSIC_GENRES.map((g) => ({ id: g.id, label: g.label, description: g.description, category: g.category, promptHint: g.promptHint, term: resolveTerm(g) })),
    subgenre: MUSIC_GENRES.flatMap((g) =>
      g.subgenres.map((s) => ({ id: s.id, label: s.label, promptHint: s.promptHint, term: resolveTerm(s) })),
    ),
    era: MUSIC_ERAS.map((e) => ({ id: e.id, label: e.label, description: e.description, promptHint: e.promptHint, term: resolveTerm(e) })),
  }
  return fields.map((field) => {
    const options = optionsByField[field]
    if (!options) throw new Error(`picker-catalogs: music-genre has no options for field "${field}"`)
    return { field, label: humanize(field), options }
  })
}

const SINGLE_CATALOGS: readonly PickerCatalog[] = [
  // -------- "Look" family --------
  {
    nodeType: "setting",
    label: "Setting",
    catalogId: "setting",
    kind: "single",
    valueField: "setting",
    defaultValue: "forest",
    // Frontend hardcodes this order (there is no SETTING_CATEGORY_ORDER export).
    categoryOrder: ["indoor", "urban", "nature", "fantastical"],
    categoryLabels: SETTING_CATEGORY_LABELS,
    options: toOptions(SETTINGS, "category"),
  },
  {
    nodeType: "atmosphere",
    label: "Atmosphere",
    catalogId: "atmosphere",
    kind: "single",
    valueField: "atmosphere",
    defaultValue: "clear",
    options: toOptions(ATMOSPHERES),
  },
  {
    nodeType: "style",
    label: "Style",
    catalogId: "style",
    kind: "single",
    valueField: "style",
    defaultValue: "cinematic",
    options: toOptions(STYLES),
  },
  {
    nodeType: "color-look",
    label: "Color / Look",
    catalogId: "color-look",
    kind: "single",
    valueField: "colorLook",
    defaultValue: "warm",
    categoryOrder: COLOR_LOOK_CATEGORY_ORDER,
    categoryLabels: COLOR_LOOK_CATEGORY_LABELS,
    options: toOptions(COLOR_LOOKS, "category"),
  },
  {
    nodeType: "mood",
    label: "Mood",
    catalogId: "mood",
    kind: "single",
    valueField: "mood",
    defaultValue: "calm",
    categoryOrder: MOOD_CATEGORY_ORDER,
    categoryLabels: MOOD_CATEGORY_LABELS,
    options: toOptions(MOODS, "category"),
  },
  {
    nodeType: "photographer",
    label: "Photographer / Artist",
    catalogId: "photographer",
    kind: "single",
    valueField: "photographer",
    defaultValue: "tim-walker",
    categoryOrder: PHOTOGRAPHER_CATEGORY_ORDER,
    categoryLabels: PHOTOGRAPHER_CATEGORY_LABELS,
    options: toOptions(PHOTOGRAPHERS, "category"),
  },
  {
    nodeType: "aesthetic",
    label: "Aesthetic / Microtrend",
    catalogId: "aesthetic",
    kind: "single",
    valueField: "aesthetic",
    defaultValue: "y2k",
    categoryOrder: AESTHETIC_CATEGORY_ORDER,
    categoryLabels: AESTHETIC_CATEGORY_LABELS,
    options: toOptions(AESTHETICS, "category"),
  },
  {
    nodeType: "era",
    label: "Era / Period",
    catalogId: "era",
    kind: "single",
    valueField: "era",
    defaultValue: "1990s-mall",
    categoryOrder: ERA_CATEGORY_ORDER,
    categoryLabels: ERA_CATEGORY_LABELS,
    options: toOptions(ERAS, "category"),
  },
  {
    nodeType: "photo-genre",
    label: "Photo Genre",
    catalogId: "photo-genre",
    kind: "single",
    valueField: "photoGenre",
    defaultValue: "fashion-editorial",
    categoryOrder: PHOTO_GENRE_CATEGORY_ORDER,
    categoryLabels: PHOTO_GENRE_CATEGORY_LABELS,
    options: toOptions(PHOTO_GENRES, "category"),
  },
  {
    nodeType: "backdrop",
    label: "Backdrop",
    catalogId: "backdrop",
    kind: "single",
    valueField: "backdrop",
    defaultValue: "white-seamless",
    categoryOrder: BACKDROP_CATEGORY_ORDER,
    categoryLabels: BACKDROP_CATEGORY_LABELS,
    options: toOptions(BACKDROPS, "category"),
  },
  {
    nodeType: "render-quality",
    label: "Render Quality",
    catalogId: "render-quality",
    kind: "single",
    valueField: "renderQuality",
    defaultValue: "raytracing",
    options: toOptions(RENDER_QUALITIES),
  },
  {
    nodeType: "composition-effects",
    label: "Composition Effect",
    catalogId: "composition-effects",
    kind: "single",
    valueField: "compositionEffect",
    // No default effect — composition effects are dramatic subject transforms,
    // so an unset node injects nothing until the user picks one (matches the
    // "unset folds nothing" behaviour every consumer already honours).
    defaultValue: "none",
    options: toOptions(COMPOSITION_EFFECTS),
  },
  {
    nodeType: "action-fx",
    label: "Action FX",
    catalogId: "action-fx",
    kind: "single",
    valueField: "actionFx",
    defaultValue: "earthquake-tremor",
    categoryOrder: ACTION_FX_CATEGORY_ORDER,
    categoryLabels: ACTION_FX_CATEGORY_LABELS,
    options: toOptions(ACTION_FX, "category"),
  },
  {
    nodeType: "loop-subject",
    label: "Loop Subject",
    catalogId: "loop-subject",
    kind: "single",
    valueField: "loopSubject",
    defaultValue: "tunnel",
    categoryOrder: LOOP_SUBJECT_CATEGORY_ORDER,
    categoryLabels: LOOP_SUBJECT_CATEGORY_LABELS,
    options: toOptions(LOOP_SUBJECTS, "category"),
  },
  {
    nodeType: "post-process-effects",
    label: "Post-Process Effect",
    catalogId: "post-process-effects",
    kind: "single",
    valueField: "postProcess",
    defaultValue: "vignette-soft",
    options: toOptions(POST_PROCESS_EFFECTS),
  },

  // -------- "Camera" family --------
  {
    nodeType: "camera-motion",
    label: "Camera Motion",
    catalogId: "camera-motions",
    kind: "single",
    valueField: "cameraMotion",
    defaultValue: "static",
    categoryOrder: CAMERA_MOTION_CATEGORY_ORDER,
    categoryLabels: CAMERA_MOTION_CATEGORY_LABELS,
    options: toOptions(CAMERA_MOTIONS, "category"),
  },
  {
    nodeType: "lens",
    label: "Lens",
    catalogId: "lens",
    kind: "single",
    valueField: "lens",
    defaultValue: "normal-50mm",
    options: toOptions(LENSES),
  },
  {
    nodeType: "camera-format",
    label: "Camera / Film",
    catalogId: "camera-format",
    kind: "single",
    valueField: "cameraFormat",
    defaultValue: "35mm-film",
    options: toOptions(CAMERA_FORMATS),
  },
  {
    nodeType: "transition",
    label: "Transition",
    catalogId: "transitions",
    kind: "single",
    valueField: "transition",
    defaultValue: "auto",
    categoryOrder: TRANSITION_CATEGORY_ORDER,
    categoryLabels: TRANSITION_CATEGORY_LABELS,
    options: toOptions(TRANSITIONS, "category"),
    // The node's three timing parameters, alongside the transition itself.
    // `dimensions` on a single-dim catalog carries exactly what it says on a
    // multi-dim one — extra value fields with their own option lists — so a
    // consumer that only sends ids can offer Position/Duration/Intensity
    // without composing the clauses itself. The rich picker UI still renders
    // only `options`; these fields are secondary controls beside it.
    dimensions: perFieldDims([
      ["position", TRANSITION_POSITIONS],
      ["duration", TRANSITION_DURATIONS],
      ["intensity", TRANSITION_INTENSITIES],
    ]),
  },
  {
    nodeType: "character-fx",
    label: "Character FX",
    catalogId: "character-fx",
    kind: "single",
    valueField: "characterFx",
    defaultValue: "auto",
    categoryOrder: CHARACTER_FX_CATEGORY_ORDER,
    categoryLabels: CHARACTER_FX_CATEGORY_LABELS,
    options: toOptions(CHARACTER_FX, "category"),
    // The node's three timing parameters, alongside the effect itself — the
    // same shape `transition` carries above, but the character-fx scales, not
    // the transition ones: the wording is deliberately different (an effect
    // manifests and persists; a transition occurs and spans), so an id-only
    // consumer must read these rows, never reuse the transition rows.
    dimensions: perFieldDims([
      ["position", CHARACTER_FX_POSITIONS],
      ["duration", CHARACTER_FX_DURATIONS],
      ["intensity", CHARACTER_FX_INTENSITIES],
    ]),
  },
  {
    nodeType: "character-motion",
    label: "Character Motion",
    catalogId: "character-motion",
    kind: "single",
    valueField: "characterMotion",
    defaultValue: "auto",
    categoryOrder: CHARACTER_MOTION_CATEGORY_ORDER,
    categoryLabels: CHARACTER_MOTION_CATEGORY_LABELS,
    options: toOptions(CHARACTER_MOTIONS, "category").map((option, index) => {
      const { id: _id, label: _label, category: _category, description: _description, promptHint: _hint, term: _term, adultOnly: _adult, twoPerson: _duo, ...motion } = CHARACTER_MOTIONS[index]!
      return { ...option, motion }
    }),
    // Position + Pace, this node's own wording (a movement begins / plays out;
    // an effect manifests; a transition occurs) — never the sibling rows.
    dimensions: perFieldDims([
      ["position", CHARACTER_MOTION_POSITIONS],
      ["pace", CHARACTER_MOTION_PACES],
    ]),
  },

  // -------- "Subject / Object" family --------
  {
    nodeType: "pose",
    label: "Pose",
    catalogId: "pose",
    kind: "single",
    valueField: "pose",
    defaultValue: "standing-upright",
    categoryOrder: POSE_CATEGORY_ORDER,
    categoryLabels: POSE_CATEGORY_LABELS,
    options: toOptions(POSES, "category"),
  },
  {
    nodeType: "material",
    label: "Material",
    catalogId: "materials",
    kind: "single",
    valueField: "material",
    defaultValue: "silk",
    categoryOrder: MATERIAL_CATEGORY_ORDER,
    categoryLabels: MATERIAL_CATEGORY_LABELS,
    options: toOptions(MATERIALS, "category"),
  },
  {
    nodeType: "animal",
    label: "Animal",
    catalogId: "animals",
    kind: "single",
    valueField: "animal",
    defaultValue: "dog-golden-retriever",
    categoryOrder: ANIMAL_SUBCATEGORY_ORDER,
    categoryLabels: ANIMAL_SUBCATEGORY_LABELS,
    options: objectOptions(ANIMALS, (e) => getAnimalPromptHint(e.id)),
  },
  {
    nodeType: "vehicle",
    label: "Vehicle",
    catalogId: "vehicles",
    kind: "single",
    valueField: "vehicle",
    defaultValue: "sedan",
    categoryOrder: VEHICLE_SUBCATEGORY_ORDER,
    categoryLabels: VEHICLE_SUBCATEGORY_LABELS,
    options: objectOptions(VEHICLES, (e) => `featuring a ${e.label.toLowerCase()}, ${e.description}`),
  },
  {
    nodeType: "weapon",
    label: "Weapon",
    catalogId: "weapons",
    kind: "single",
    valueField: "weapon",
    defaultValue: "katana",
    categoryOrder: WEAPON_SUBCATEGORY_ORDER,
    categoryLabels: WEAPON_SUBCATEGORY_LABELS,
    options: objectOptions(WEAPONS, (e) => `with a ${e.label.toLowerCase()}, ${e.description}`),
  },
  {
    nodeType: "furniture",
    label: "Furniture",
    catalogId: "furniture",
    kind: "single",
    valueField: "furniture",
    defaultValue: "sofa",
    categoryOrder: FURNITURE_SUBCATEGORY_ORDER,
    categoryLabels: FURNITURE_SUBCATEGORY_LABELS,
    options: objectOptions(FURNITURE, (e) => `including a ${e.label.toLowerCase()}, ${e.description}`),
  },
  {
    nodeType: "held-prop",
    label: "Held Prop",
    catalogId: "held-prop",
    kind: "single",
    valueField: "heldProp",
    defaultValue: "smartphone",
    categoryOrder: HELD_PROP_CATEGORY_ORDER,
    categoryLabels: HELD_PROP_CATEGORY_LABELS,
    options: toOptions(HELD_PROPS, "category"),
  },
]

// Canonical per-picker `fields` order (mirrors `MULTI_PICKERS` in
// `frontend/src/lib/parameter-picker-registry.tsx`). Declared once and reused
// for both `fields` and the `dimensions` builder so the two can never drift.
const FRAMING_FIELDS = ["shotSize", "angle", "coverage", "composition", "vantage"] as const
// LIGHTING / PERSON / STYLING fields are DERIVED from the canonical
// dimension/category order + field map — the SAME source the picker components
// and the describe-to-picker analyzer already use. Deriving (not hand-listing)
// means the app-input `fields`, the `dimensions` builder, and the mirrored
// frontend registry can't drift from the actual node-data shape: a new
// dimension in the catalog flows through automatically. (As hand-lists these
// HAD drifted — styling omitted outfit/top/bottom/outerwear/legwear/footwear/
// hairState/wardrobeState; lighting omitted lightingRatio/colorTemperature;
// person omitted regionalAesthetic — so app-input cards silently dropped them.)
const LIGHTING_FIELDS: ReadonlyArray<string> = LIGHTING_CATEGORY_ORDER.map((c) => LIGHTING_FIELD_BY_CATEGORY[c])
const PERSON_FIELDS: ReadonlyArray<string> = PERSON_DIMENSION_ORDER.map((d) => PERSON_FIELD_BY_DIMENSION[d])
const STYLING_FIELDS: ReadonlyArray<string> = STYLING_DIMENSION_ORDER.map((d) => STYLING_FIELD_BY_DIMENSION[d])
const TEMPORAL_FIELDS = ["temporalSpeed", "temporalFreeze", "temporalDirection", "temporalShutter"] as const
const EXPOSURE_FIELDS = ["aperture", "shutterSpeed", "isoValue"] as const
const MUSIC_GENRE_FIELDS = ["genre", "subgenre", "era"] as const
const MUSIC_MOOD_FIELDS = ["energy", "emotion", "vibe"] as const
const INSTRUMENTATION_FIELDS = ["instruments", "production", "vocalPresence", "singingStyle"] as const
const VOICE_CHARACTER_FIELDS = ["age", "gender", "language", "accent", "timbre"] as const
const VOICE_DELIVERY_FIELDS = ["pace", "emotion", "archetype"] as const

const MULTI_CATALOGS: readonly PickerCatalog[] = [
  {
    nodeType: "framing",
    label: "Framing",
    catalogId: "framing",
    kind: "multi",
    fields: FRAMING_FIELDS,
    dimensions: categoryDiscriminatedDims(FRAMING_FIELDS, FRAMINGS, FRAMING_FIELD_BY_CATEGORY, FRAMING_CATEGORY_LABELS),
  },
  {
    nodeType: "lighting",
    label: "Lighting",
    catalogId: "lighting",
    kind: "multi",
    fields: LIGHTING_FIELDS,
    dimensions: categoryDiscriminatedDims(LIGHTING_FIELDS, LIGHTINGS, LIGHTING_FIELD_BY_CATEGORY, LIGHTING_CATEGORY_LABELS),
  },
  {
    nodeType: "person",
    label: "Person",
    catalogId: "person",
    kind: "multi",
    fields: PERSON_FIELDS,
    dimensions: dimensionDiscriminatedDims(PERSON_FIELDS, PEOPLE, PERSON_FIELD_BY_DIMENSION, PERSON_DIMENSION_LABELS),
  },
  {
    nodeType: "styling",
    label: "Styling",
    catalogId: "styling",
    kind: "multi",
    fields: STYLING_FIELDS,
    dimensions: dimensionDiscriminatedDims(STYLING_FIELDS, STYLINGS, STYLING_FIELD_BY_DIMENSION, STYLING_DIMENSION_LABELS),
  },
  {
    nodeType: "temporal",
    label: "Temporal",
    catalogId: "temporal",
    kind: "multi",
    fields: TEMPORAL_FIELDS,
    dimensions: categoryDiscriminatedDims(TEMPORAL_FIELDS, TEMPORALS, TEMPORAL_FIELD_BY_CATEGORY, TEMPORAL_CATEGORY_LABELS),
  },
  {
    nodeType: "exposure-settings",
    label: "Exposure Settings",
    catalogId: "exposure-settings",
    kind: "multi",
    fields: EXPOSURE_FIELDS,
    dimensions: categoryDiscriminatedDims(EXPOSURE_FIELDS, EXPOSURE_SETTINGS, EXPOSURE_FIELD_BY_CATEGORY, EXPOSURE_CATEGORY_LABELS),
  },
  // -------- "Sound" family --------
  {
    nodeType: "music-genre",
    label: "Music Genre",
    catalogId: "music-genre",
    kind: "multi",
    fields: MUSIC_GENRE_FIELDS,
    dimensions: musicGenreDims(MUSIC_GENRE_FIELDS),
  },
  {
    nodeType: "music-mood",
    label: "Music Mood",
    catalogId: "music-mood",
    kind: "multi",
    fields: MUSIC_MOOD_FIELDS,
    dimensions: perFieldDims([
      ["energy", MUSIC_ENERGIES],
      ["emotion", MUSIC_EMOTIONS],
      ["vibe", MUSIC_VIBES],
    ]),
  },
  {
    nodeType: "instrumentation",
    label: "Instrumentation",
    catalogId: "instrumentation",
    kind: "multi",
    fields: INSTRUMENTATION_FIELDS,
    dimensions: perFieldDims([
      ["instruments", INSTRUMENTS],
      ["production", PRODUCTION_STYLES],
      ["vocalPresence", VOCAL_PRESENCE],
      ["singingStyle", SINGING_STYLES],
    ]),
  },
  {
    nodeType: "voice-character",
    label: "Voice Character",
    catalogId: "voice-character",
    kind: "multi",
    fields: VOICE_CHARACTER_FIELDS,
    dimensions: perFieldDims([
      ["age", VOICE_AGES],
      ["gender", VOICE_GENDERS],
      ["language", VOICE_LANGUAGES],
      ["accent", VOICE_ACCENTS],
      ["timbre", VOICE_TIMBRES],
    ]),
  },
  {
    nodeType: "voice-delivery",
    label: "Voice Delivery",
    catalogId: "voice-delivery",
    kind: "multi",
    fields: VOICE_DELIVERY_FIELDS,
    dimensions: perFieldDims([
      ["pace", VOICE_PACES],
      ["emotion", VOICE_EMOTIONS],
      ["archetype", VOICE_ARCHETYPES],
    ]),
  },
]

/**
 * The frozen upstream base — the pure-data catalogs as authored, never mutated
 * in place. Deployment curation is additive-by-registration (catalog packs);
 * `getRegisteredPickerCatalogs()` is the pack-composed view every enumerating
 * consumer reads.
 */
export const PICKER_CATALOGS: readonly PickerCatalog[] = Object.freeze([
  ...SINGLE_CATALOGS,
  ...MULTI_CATALOGS,
])

let _registeredMemo: { v: number; catalogs: readonly PickerCatalog[] } | null = null
/**
 * The pack-composed picker catalogs — the single funnel every enumerating
 * consumer (funnel getters, /v1/catalogs, MCP, completeness tests) reads.
 * Memoized on the pack registry version so late registration is reflected.
 *
 * DEFERRED PLUG-IN POINT (do not build in Phase 0): a future `CatalogPolicy`
 * filter (deny-by-tag / override, per read kind) applies HERE, after pack
 * composition, e.g. `applyCatalogPolicy(composed, runtimePolicy())`.
 */
export function getRegisteredPickerCatalogs(): readonly PickerCatalog[] {
  const v = catalogPacksVersion()
  if (_registeredMemo && _registeredMemo.v === v) return _registeredMemo.catalogs
  const catalogs = composePickerCatalogs(PICKER_CATALOGS, getRegisteredCatalogPacks())
  _registeredMemo = { v, catalogs }
  return catalogs
}

/** Resolve a catalog by `nodeType` first, then by `catalogId`. */
export function getPickerCatalog(nodeTypeOrCatalogId: string): PickerCatalog | undefined {
  const all = getRegisteredPickerCatalogs()
  return (
    all.find((c) => c.nodeType === nodeTypeOrCatalogId) ??
    all.find((c) => c.catalogId === nodeTypeOrCatalogId)
  )
}

// Install the composed view into the per-catalog getters (catalog-overlay.ts).
// Done here, at the one module that already imports every catalog, so the
// catalog modules themselves never import upward.
setComposedCatalogResolver(getPickerCatalog)

export function listPickerCatalogs(): readonly PickerCatalog[] {
  return getRegisteredPickerCatalogs()
}

// ─── Summary + projection (for MCP / REST exposure) ──────────────────────────

export interface PickerCatalogSummary {
  readonly nodeType: string
  readonly label: string
  readonly catalogId: string
  readonly kind: "single" | "multi"
  /** single only. */
  readonly valueField?: string
  /** multi only. */
  readonly fields?: readonly string[]
  /** single: options.length; multi: sum of every dimension's options. */
  readonly optionCount: number
  /** How many of those options carry an `imageUrl` (0 without picture options). */
  readonly imageCount: number
}

/** Every (field, option) pair a catalog's detail call returns, whichever kind. */
function everyOption(c: PickerCatalog): ReadonlyArray<{ readonly field: string | undefined; readonly option: PickerOption }> {
  return [
    ...(c.options ?? []).map((option) => ({ field: c.valueField, option })),
    ...(c.dimensions ?? []).flatMap((d) => d.options.map((option) => ({ field: d.field, option }))),
  ]
}

/**
 * Lightweight directory of every picker catalog — no option payloads. With
 * `images`, `imageCount` says how many options the detail call pictures.
 */
export function summarizePickerCatalogs(opts: { readonly images?: PickerImageOptions } = {}): readonly PickerCatalogSummary[] {
  return getRegisteredPickerCatalogs().map((c) => {
    const all = everyOption(c)
    const images = opts.images
    return {
      nodeType: c.nodeType,
      label: c.label,
      catalogId: c.catalogId,
      kind: c.kind,
      valueField: c.valueField,
      fields: c.fields,
      // Every option the detail call will return, whichever kind — a single-dim
      // catalog with secondary dimensions carries both.
      optionCount: all.length,
      imageCount: images
        ? all.filter(({ field, option }) => pickerOptionImageUrl(c, field, option.id, images) !== undefined).length
        : 0,
    }
  })
}

export type PickerCatalogDetail = "compact" | "full"

export interface ProjectPickerCatalogOptions {
  /** Default "compact" (id/label/category/icon). "full" adds description + promptHint. */
  readonly detail?: PickerCatalogDetail
  /** single-dim: keep only options in this category. */
  readonly category?: string
  /** multi-dim: keep only this dimension field. */
  readonly field?: string
  /**
   * Attach each option's absolute `imageUrl` (and the Person / Styling topic
   * pictures). Left out, no option carries one — the caller (the API) knows
   * which host this installation is reached at, the package does not.
   */
  readonly images?: PickerImageOptions
}

// The projection shape now lives in `@nodaro/shared` (Apache) as the tag-free
// `/v1/catalogs` wire contract — the ONLY catalog type that crosses that
// boundary. These prompts-side names are kept as aliases so existing importers
// (backend route, MCP, SDK mirror) are unaffected.
export type ProjectedPickerOption = ProjectedCatalogOption
export type ProjectedPickerDimension = ProjectedCatalogDimension
export type ProjectedPickerCatalog = ProjectedCatalog

function projectOption(o: PickerOption, detail: PickerCatalogDetail, image?: PickerOptionImage): ProjectedPickerOption {
  // `term` rides at BOTH detail levels: a thin client renders `label` and
  // injects `term`, so compact must carry it — it is what makes compact hint
  // mode possible without a second round-trip for the full payload.
  const projected = projectOptionFields(o, detail, image)
  // Per-option params (a wipe's direction) ride at both detail levels too: an
  // id-only client needs the rows to offer the control at all.
  return o.params
    ? {
        ...projected,
        params: o.params.map((d) => ({
          field: d.field,
          label: d.label,
          options: d.options.map((p) => projectOption(p, detail)),
        })),
      }
    : projected
}

function projectOptionFields(o: PickerOption, detail: PickerCatalogDetail, image?: PickerOptionImage): ProjectedPickerOption {
  // `imageUrl` / `imageSrcSet` / `imageLargeUrl` / `imageClipUrl` (display
  // data) ride at both detail levels too, present only when the option has a
  // picture (a srcset only for a CDN render, a large picture and a clip only
  // for a deployment's own).
  const extras = {
    ...(o.motion ? { motion: o.motion } : {}),
    // A style's media rides at both detail levels: a thin client filters its image style list by it.
    ...(o.media ? { media: [...o.media] } : {}),
    // A style restyle lists leave out says so at both detail levels too.
    ...(o.restyle === false ? { restyle: false as const } : {}),
    ...(image ? { imageUrl: image.url } : {}),
    ...(image?.srcSet ? { imageSrcSet: image.srcSet } : {}),
    ...(image?.largeUrl ? { imageLargeUrl: image.largeUrl } : {}),
    ...(image?.clipUrl ? { imageClipUrl: image.clipUrl } : {}),
  }
  return detail === "full"
    ? {
        id: o.id,
        label: o.label,
        description: o.description,
        category: o.category,
        promptHint: o.promptHint,
        term: o.term,
        icon: o.icon,
        ...extras,
      }
    : { id: o.id, label: o.label, category: o.category, term: o.term, icon: o.icon, ...extras }
}

/**
 * The topics a catalog's settings are grouped under in the editor (Person,
 * Styling), as node-data fields; only the fields the catalog has are listed.
 */
function catalogSections(c: PickerCatalog, images: PickerImageOptions | undefined): ProjectedCatalogSection[] | undefined {
  const source = catalogTopics(c.catalogId)
  if (!source) return undefined
  const present = new Set((c.dimensions ?? []).map((d) => d.field))
  return source
    .map((s) => {
      const imageUrl = images ? pickerSectionImageUrl(s.label, images) : undefined
      return { label: s.label, fields: s.fields.filter((f) => present.has(f)), ...(imageUrl ? { imageUrl } : {}) }
    })
    .filter((s) => s.fields.length > 0)
}

/** Project a catalog to the wire shape: compact by default, optional category/field filter. */
export function projectPickerCatalog(
  c: PickerCatalog,
  opts: ProjectPickerCatalogOptions = {},
): ProjectedPickerCatalog {
  const detail: PickerCatalogDetail = opts.detail ?? "compact"
  const base = {
    nodeType: c.nodeType,
    label: c.label,
    catalogId: c.catalogId,
    kind: c.kind,
    valueField: c.valueField,
    defaultValue: c.defaultValue,
    categoryOrder: c.categoryOrder,
    categoryLabels: c.categoryLabels,
    detail,
  }
  const images = opts.images
  const imageOf = (field: string | undefined, o: PickerOption) =>
    images ? pickerOptionImage(c, field, o.id, images) : undefined
  const projectDims = (dims: readonly PickerDimension[]) =>
    dims.map((d) => ({
      field: d.field,
      label: d.label,
      options: d.options.map((o) => projectOption(o, detail, imageOf(d.field, o))),
    }))

  if (c.kind === "single") {
    let options = c.options ?? []
    if (opts.category) options = options.filter((o) => o.category === opts.category)
    const projected = { ...base, options: options.map((o) => projectOption(o, detail, imageOf(c.valueField, o))) }
    // A single-dim catalog may still carry secondary parameter dimensions
    // (transition's position/duration/intensity). They are additive — a
    // consumer reading only `options` is unaffected — but dropping them here
    // would hide the one thing an id-only client needs to offer those controls.
    if (!c.dimensions) return projected
    let dims = c.dimensions
    if (opts.field) dims = dims.filter((d) => d.field === opts.field)
    return { ...projected, dimensions: projectDims(dims) }
  }
  let dims = c.dimensions ?? []
  if (opts.field) dims = dims.filter((d) => d.field === opts.field)
  const sections = catalogSections(c, images)
  return { ...base, fields: c.fields, dimensions: projectDims(dims), ...(sections ? { sections } : {}) }
}

/**
 * Project every REGISTERED (pack-composed) catalog to the tag-free
 * `/v1/catalogs` wire shape. This is what the `GET /v1/catalogs` route and its
 * SDK resource serve, so a deployment's vendored packs are reflected verbatim.
 */
export function projectAllCatalogs(opts: { detail?: PickerCatalogDetail; images?: PickerImageOptions } = {}): ProjectedCatalog[] {
  return getRegisteredPickerCatalogs().map((c) => projectPickerCatalog(c, { detail: opts.detail, images: opts.images }))
}
