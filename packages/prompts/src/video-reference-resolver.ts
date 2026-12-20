/**
 * Shared video-reference resolver CORE — the ONE pure implementation of the
 * video-prompt `@-mention` + canonical-fallback + extras assembly that BOTH the
 * frontend (`frontend/src/lib/video-prompt-assembly.ts`) and backend
 * (`backend/src/services/workflow-engine/payload-builder.ts`) resolvers delegate
 * to.
 *
 * Historically the FE and BE each hand-rolled a byte-for-byte copy of this logic
 * (they had to stay in lock-step or single-node FE runs and orchestrator runs
 * would diverge). This module is the lift-and-shift of the FRONTEND resolver's
 * post-expansion body into one place so there is a single source of truth.
 *
 * Purity contract: NO FE/BE-only dependencies. The caller is responsible for the
 * layer-specific work BEFORE calling in:
 *   - expanding wired Character upstreams into `ConnectedReference[]`
 *     (`wiredCharRefs`), and
 *   - looking up an extra-ref's character metadata by slug
 *     (`lookupCharacterBySlug` — FE: `nodes.find(...)`, BE: `buildCtx`).
 *
 * Behavior-preserving when first extracted (the FE resolver's post-expansion
 * body was lifted verbatim). The ONE intended output change since is the
 * reference-binding surface string: the per-image subject phrasing, the bullet
 * ordinals, and the frame directive now emit `@image_N` / `@video_N` /
 * `@audio_N` (the legacy form was `Image N`) — all routed through the single
 * `REF_BINDING` swap-point below. The structural strings ("Use these
 * characters:", the bullet layout, "… is the same subject as …") are otherwise
 * unchanged.
 */

import {
  DEFAULT_USAGE_MODE,
  usageModeDirective,
  type UsageMode,
  findCharacterMentionTokens,
  type CharacterMentionTokenInfo,
  roleToPhrase,
  REFERENCE_ROLE_PRESETS,
  resolveDefaultRole
} from "@nodaro/shared/entities"
import { resolveCharacterMentions, applyReferenceOrderToVideo } from "./prompt-builder.js"
import { buildIdentityLockLine, withForcedIdentityLock } from "./identity-lock.js"
import type { ConnectedReference, DescribedReference } from "@nodaro/shared/types"
import {
  appendReferenceLines,
  referenceDescriptionLine,
  renderDescribedReferenceLines,
  renderReferenceCaptionLines,
} from "./described-references.js"
import { REF_BINDING } from "./ref-binding.js"
import { resolveRefIdTokens } from "./ref-id-tokens.js"
import { insertBeforeStyleSection } from "./prompt-style-section.js"
import { tidyReferenceTokenGaps, unboundReferenceTokenText } from "./unbound-reference-tokens.js"
import { resolveSeatlessAssets } from "./seatless-assets.js"

// The binding surface string and the id-addressed token resolver live in their
// own modules (see them for the contracts); re-exported here so every existing
// importer of this module — and the package index's `export *` — keeps working.
export { REF_BINDING, identityRefsSentence, imageBindingFor, mediaOrdinalsFor, SEEDANCE_VIDEO_EDIT_PREFIX, buildSeedanceVideoEditPrompt, type ImageBinding, type ImageReferenceSyntax, type MediaOrdinals } from "./ref-binding.js"
export { resolveRefIdTokens, type RefIdTokenContext } from "./ref-id-tokens.js"


/**
 * Positional reference counts the editor tokens are resolved against — how many
 * image / video / audio references are wired into the node, in worker-payload
 * order. `{image:N:…}` is 1-based against `image`, `{video:N:…}` against `video`,
 * etc. A token whose N exceeds its count (or whose kind has count 0) is dropped.
 */
export interface ReferenceCounts {
  image: number
  video: number
  audio: number
}

/** Matches an editor reference token: `{image:1}`, `{video:2:clip}`, `{audio:3:my song}`.
 *  Group 1 = kind, group 2 = 1-based slot N, group 3 = optional label
 *  (alphanumerics, underscore, space, hyphen). Case-insensitive on the kind. */
const REFERENCE_TOKEN_RE = /\{(image|video|audio):(\d+)(?::([a-zA-Z0-9_ -]+))?\}/gi

/**
 * Rewrite the editor's `{image:N:label}` / `{video:N:label}` / `{audio:N:label}`
 * reference tokens into `@image_N` / `@video_N` / `@audio_N` subject bindings.
 *
 * The token's `N` is POSITIONAL (1-based) against the matching `counts` entry —
 * the worker-payload order of wired references of that kind. Per match:
 *   - `N < 1` or `N > counts[kind]` (out of range / no such reference) → drop to
 *     the bare `label` (or empty if label-less). This is the legacy
 *     `stripVideoImageTokens` strip behavior: drop the token, keep the label text.
 *     The rendering is `unboundReferenceTokenText` — shared with the image prompt
 *     builder, which applies the same rule to its own unwired `{image:N}` tokens.
 *   - in range, label present → `REF_BINDING[kind](label, N)`
 *     (e.g. `the person from @image_2`).
 *   - in range, no label → the bare `@${kind}_${N}` (the ref-only default): the
 *     binding lands with no descriptive wrapper.
 *
 * Runs of 2+ HORIZONTAL whitespace (left behind by a dropped label-less token)
 * collapse to one space, the result is trimmed (`tidyReferenceTokenGaps`, also
 * shared with the image builder), and an empty result becomes `undefined` —
 * matching the `stripVideoImageTokens` contract so this can replace it cleanly.
 * The collapse class is `[^\S\r\n]` (NOT `\s`) on purpose: the core applies this
 * to the FULLY-ASSEMBLED prompt, which carries `\n\n` block separators between
 * the "Use these characters:" directive block and the body — a `\s{2,}` collapse
 * would silently merge those paragraphs. Horizontal-only collapse preserves
 * newline structure while still tidying the dropped-token gap.
 * The `kind` is lowercased before indexing `counts`/`REF_BINDING`, so a
 * case-variant token (`{Image:1}`) resolves to the same binding rather than
 * mis-classifying as out-of-range.
 */
export function resolveReferenceTokens(
  prompt: string | undefined,
  counts: ReferenceCounts,
): string | undefined {
  if (!prompt) return prompt
  return tidyReferenceTokenGaps(
    prompt.replace(REFERENCE_TOKEN_RE, (_match, rawKind: string, nStr: string, label?: string) => {
      const kind = rawKind.toLowerCase() as keyof ReferenceCounts
      const n = parseInt(nStr, 10)
      if (n < 1 || n > counts[kind]) return unboundReferenceTokenText(label)
      if (label) return REF_BINDING[kind](label, n)
      return `@${kind}_${n}`
    }),
  ) || undefined
}


/**
 * A user-attached "extra reference image" row. Layer-agnostic shape of the
 * frontend `ExtraRef` / backend extras: only the fields this core reads.
 */
export interface VideoExtraRef {
  /**
   * The caller's own id for this reference (`connectedReferences[].id` on the
   * route, `extraRefs[].id` on the canvas) — what a `{ref:<id>}` token in the
   * prompt names. Slot-map only: the reorder's tile id stays `wired:<url>`.
   * Absent → the extra cannot be addressed by id (it still numbers normally).
   */
  id?: string
  url: string
  description?: string
  characterSlug?: string
  variantSlug?: string
  usageMode?: UsageMode
  /**
   * Wired scene-composition fragment (held-prop / styling / text) for this
   * extra — the `ConnectedReference.elementInjection` analogue. Surfaced ONLY
   * in hybrid mode on a FIRST-SIGHT character extra, as its own trailing scene
   * directive (mirrors the canonical/mention hybrid paths). Absent → unchanged.
   */
  elementInjection?: string | null
  /**
   * Optional, opt-in per-extra identity-lock (the `ConnectedReference.identityLock`
   * analogue). Emitted ONLY in hybrid mode on a first-sight character extra, via
   * `buildIdentityLockLine`. Default OFF (absent / `enabled === false`) → no lock.
   * When absent, the first-sight branch falls back to the node's mapped lock
   * from `CharacterMeta.identityLock`.
   */
  identityLock?: { enabled: boolean; text?: string }
  /**
   * The `ConnectedReference.defaultRole` analogue for ROUTE-supplied extras
   * (generate-video / text-to-video / MCP verbs), whose adapter can only feed
   * the COALESCED `defaultUsageMode` as `usageMode` — which would otherwise
   * trip the meta-suppression gate and permanently ignore the node default.
   * Preferred over `CharacterMeta.defaultRole` at the first-sight role site.
   * The expander (`expandExtraRefsToConnectedReferences`) already suppresses
   * the source field when a true per-ref override existed, so passing it
   * through verbatim preserves the override-wins precedence. Canvas /
   * orchestrator extras leave this unset (they resolve via `CharacterMeta`).
   */
  defaultRole?: string
  /**
   * The `ConnectedReference.descriptionOverride` analogue — the PER-USE identity
   * description for this extra. Fills the row's own description slot (the
   * pair-back tail, the name-mode bullet, the first-sight descriptor), winning
   * over `description`, which keeps its label semantics. Absent → unchanged.
   */
  descriptionOverride?: string
}

/**
 * Character metadata resolved by the caller for an extra-ref's `characterSlug`.
 * Mirrors the per-layer upstream lookup: FE reads `CharacterNodeData`
 * (`characterName` / `defaultUsageMode` / `canonicalDescription`); BE reads its
 * `buildExtraRefCharacterContextLookup` context (`displayName` →
 * `characterName`, etc.).
 */
export interface CharacterMeta {
  characterName?: string
  defaultUsageMode?: UsageMode
  canonicalDescription?: string
  /** Character node's hybrid `defaultRole` — takes precedence over
   *  `defaultUsageMode` at the video extras first-sight role site (via
   *  `resolveDefaultRole`). Absent when the node never set a role. */
  defaultRole?: string
  /** Character node's `identityLock`, already mapped to the per-reference lock
   *  shape (`characterLockToRefLock`). Read at the video extras first-sight lock
   *  site; a per-extra `identityLock` still wins over it. */
  identityLock?: { enabled: boolean; text?: string }
}

export interface ResolveVideoReferenceCoreArgs {
  prompt: string | undefined
  /** Already expanded by the caller's layer-specific expander. */
  wiredCharRefs: ConnectedReference[]
  extraRefs?: readonly VideoExtraRef[]
  /** Look up an extra-ref's character metadata by slug (FE: nodes.find; BE: buildCtx). */
  lookupCharacterBySlug?: (slug: string) => CharacterMeta | undefined
  referenceOrder?: readonly string[]
  suppressedCanonicalCharacterIds?: readonly string[]
  /**
   * Positional counts the editor numbers `{image:N}` / `{video:N}` / `{audio:N}`
   * body tokens against — the TOTAL reference-handle count of each kind wired
   * into the node (base reference images + mention additions), in worker-payload
   * order. Supplied by the callers in Tasks 3.2/4.1; when omitted, `image` falls
   * back to the core's own merged-URL count and `video`/`audio` to 0 (the core
   * only attaches image URLs).
   */
  imageRefCount?: number
  videoRefCount?: number
  audioRefCount?: number
  /**
   * Plain image-reference URLs that LEAD the unified `@image_N` numbering
   * (D5: image-refs-first). They occupy `@image_1 … @image_offset`; every
   * character/asset directive this core emits is numbered AFTER them, and they
   * are prepended to the returned `additionalUrls` so the worker payload order
   * matches the ordinals. When provided, they OWN the image token count (so
   * `imageRefCount` is ignored for the image modality); omitted → legacy
   * behaviour (`imageRefCount ?? mergedLen`, asset URLs numbered from 1).
   * Already deduped/reordered by the caller (e.g. `connectedRefImageOrder`).
   */
  leadingRefUrls?: readonly string[]
  /**
   * Number of leading image-refs the CALLER owns + merges itself (so the core
   * offsets asset directive ordinals + the `{image:N}` count by this much WITHOUT
   * prepending any URLs to `additionalUrls`). Used by i2v, whose frame-promotion
   * consumes the asset URLs directly and can't have leading refs spliced in.
   * Ignored when `leadingRefUrls` is set. D5 unified-asset-references.
   */
  ordinalOffset?: number
  /**
   * Render character / canonical-fallback / extra-ref directives in the hybrid
   * role-phrase form (`the {role} from @image_N`) instead of the legacy
   * `Use these characters:` block; default false = today's behavior, unchanged.
   * Wired in Phase B Tasks 2-3.
   */
  hybridRoles?: boolean
  /**
   * Display names for EVERY reference the caller knows by id — including the
   * ones it did NOT hand to this walk (the route caps `connectedReferences` to
   * the provider's image budget before calling in). A `{ref:<id>}` token that
   * cannot bind degrades to `label ?? refNamesById[id] ?? ""`, so a capped-out
   * or skipped reference keeps its name in the prose instead of vanishing.
   * The wired character refs' `defaultName`s are known without this.
   */
  refNamesById?: ReadonlyMap<string, string>
  /**
   * References the caller can NAME and DESCRIBE but has no media for — an
   * un-bound cast role, an analysis slot. They attach no URL and claim no
   * `@image_N` seat: they are rendered as prose by `renderDescribedReferenceLines`
   * and joined the way this lane joins its trailing directives. The
   * described-ONLY request (no wired characters, no extras) is the normal case,
   * so the early return below carries the join too.
   */
  describedReferences?: readonly DescribedReference[]
  /**
   * Captions for the node's video / audio rail references, INDEX-ALIGNED with
   * the caller's `referenceVideoUrls` / `referenceAudioUrls`. Rendered as
   * `@video_N: <caption>.` / `@audio_N: <caption>.` and bounded by
   * `videoRefCount` / `audioRefCount`, so a caption for a url the provider cap
   * dropped never binds a slot the payload does not ship.
   */
  videoCaptions?: readonly string[]
  audioCaptions?: readonly string[]
  /**
   * No asset takes an image seat: set for a model whose image references are
   * its FRAMES (the `keyframes` feature), where only what is wired into Image
   * References is sent. Wired characters and extras attach no URL and are
   * numbered nowhere; a character gives its name and description in both
   * formats, and its mentions and `{ref:<id>}` read as its name. See
   * `seatless-assets.ts`.
   */
  assetsTakeNoSeat?: boolean
}

/** Result of the HYBRID mention pass — inline role phrases + surfaced opt-in
 *  locks + wired element injections (no "Use these characters:" block). */
interface HybridMentionResult {
  /** Body with each `@`-mention replaced INLINE by its role phrase
   *  (e.g. "the face from @image_1"). */
  prompt: string
  /** Matched character URLs in mention order, DEDUPED. The deduped order +
   *  `offset` define each URL's `@image_N` slot, so the per-mention binding and
   *  the core's `position` walk agree with the final merged URL list. */
  additionalUrls: string[]
  /** Slugs that had at least one resolved mention. */
  mentionedCharacterSlugs: Set<string>
  /** Per-reference opt-in identity-lock lines (non-null, one per unique URL).
   *  The caller prepends them as ONE block. Empty by default (opt-in). */
  lockLines: string[]
  /** Non-empty `elementInjection` fragments (one per unique URL). The caller
   *  appends them as trailing scene directives. */
  elementDirectives: string[]
}

/**
 * HYBRID-mode character mention convergence for the VIDEO core (Unified
 * Reference Roles, Phase B — Task 2). The video analogue of
 * `resolveCharacterMentionsHybrid` in `prompt-builder.ts`: where the legacy
 * `resolveCharacterMentions` prepends the `"Use these characters:"` bullet block
 * and replaces tokens with bare display names, this renders each `@`-mention as
 * the inline role phrase `roleToPhrase(role, REF_BINDING.ordinal(slot))`
 * (e.g. "the face from @image_1") and surfaces the optional identity-lock + the
 * wired `elementInjection` SEPARATELY for the caller to assemble. No block.
 *
 * Slot/binding: a character URL's 1-based position in the DEDUPED mention-URL
 * list, OFFSET by `offset` (the count of leading plain image-refs that precede
 * the assets in the unified `@image_N` numbering — D5). Deduping keeps the
 * binding aligned with both the core's `position` walk and the final merged URL
 * list (a character mentioned N times attaches ONE URL → ONE slot).
 *
 * Role: the mention's `usageMode` (3rd-segment) — or `variantSlug` when no mode
 * parsed — is the role when it's a curated `REFERENCE_ROLE_PRESETS["wired-character"]`
 * entry (`person`/`face`/`clothes`/`hair`/`pose`/`expression`/`style`); otherwise
 * the source default (`"person"`). Matching is variant-first, canonical-fallback,
 * so a role-word 3rd segment that parsed as a variant slug still attaches the
 * canonical reference instead of being dropped.
 */
function resolveVideoCharacterMentionsHybrid(
  prompt: string,
  tokens: readonly CharacterMentionTokenInfo[],
  refs: readonly ConnectedReference[],
  offset: number,
): HybridMentionResult {
  const bySlug = new Map<string, ConnectedReference>()
  const byVariant = new Map<string, ConnectedReference>()
  for (const r of refs) {
    if (!r.characterSlug) continue
    if (!r.variantSlug) bySlug.set(r.characterSlug, r)
    else byVariant.set(`${r.characterSlug}:${r.variantSlug}`, r)
  }

  const presets = REFERENCE_ROLE_PRESETS["wired-character"]

  const mentionedCharacterSlugs = new Set<string>()
  const refByUrl = new Map<string, ConnectedReference>()
  // Per-mention `~lock` / `~nolock` (Task 4 + F4): the tri-state lock OVERRIDE
  // per attached URL — `true` (force on) / `false` (force off, suppressing a
  // ref-level enabled lock) / absent (inherit). Fed to `withForcedIdentityLock`
  // before `buildIdentityLockLine`. Mirrors the image-side hybrid resolvers.
  const lockOverrideByUrl = new Map<string, boolean>()
  const matched: Array<{ token: string; offset: number; url: string; role: string }> = []
  for (const t of tokens) {
    // Variant-first, canonical-fallback. `variantMatch` (a REAL matched variant
    // URL) doubles as the "this segment selected a variant, not a role" signal.
    const variantMatch = t.variantSlug
      ? byVariant.get(`${t.characterSlug}:${t.variantSlug}`)
      : undefined
    const match = variantMatch ?? bySlug.get(t.characterSlug)
    if (!match || !match.url) continue
    mentionedCharacterSlugs.add(t.characterSlug)
    refByUrl.set(match.url, match)
    if (t.lock !== undefined) lockOverrideByUrl.set(match.url, t.lock)
    // Variant + Role Separation: an explicit 4th-segment ROLE
    // (`@kira:1:walking:clothes`) wins outright and coexists with the variant —
    // used VERBATIM, in lock-step with the image-side resolver.
    const explicitRole = (t.role ?? "").trim()
    const segment = (t.usageMode ?? t.variantSlug ?? "").trim()
    // Custom roles survive VERBATIM — the SAME relaxation as the image-side
    // `resolveCharacterMentionsHybrid` (Unified Reference Roles, Phase D), kept
    // in lock-step so FE single-node + orchestrator video runs never diverge. A
    // preset OR a free-form value in the variant/role slot that didn't resolve to
    // a real variant URL → role; a real variant slug or a directive-only usage
    // mode → the NODE default (`defaultRole` verbatim → `defaultUsageMode`-derived
    // → "person", via `resolveDefaultRole` — Character Node Role+Lock), mirroring
    // the image-side mention fallback. Precedence: seg4 role → seg3 token role →
    // node default chain.
    const role = explicitRole
      ? explicitRole
      : segment && (presets.includes(segment) || (t.usageMode == null && !variantMatch))
        ? segment
        : resolveDefaultRole(match.defaultRole, match.defaultUsageMode, "wired-character")
    matched.push({ token: t.token, offset: t.offset, url: match.url, role })
  }

  // Deduped URL list + slot map together. Slot = offset + 1-based dedup index →
  // `@image_N` (REF_BINDING.ordinal), so the binding lands AFTER the leading refs
  // and aligns with the core's `position` walk over `additionalUrls`.
  const additionalUrls: string[] = []
  const slotByUrl = new Map<string, number>()
  for (const m of matched) {
    if (!slotByUrl.has(m.url)) {
      slotByUrl.set(m.url, offset + slotByUrl.size + 1)
      additionalUrls.push(m.url)
    }
  }
  const bindingFor = (url: string): string => {
    const slot = slotByUrl.get(url)
    return slot !== undefined ? REF_BINDING.ordinal(slot) : REF_BINDING.ordinal(offset + 1)
  }

  // Replace mention tokens right-to-left so earlier offsets stay valid.
  let resolvedPrompt = prompt
  for (const m of [...matched].sort((a, b) => b.offset - a.offset)) {
    const phrase = roleToPhrase(m.role, bindingFor(m.url))
    resolvedPrompt =
      resolvedPrompt.slice(0, m.offset) + phrase + resolvedPrompt.slice(m.offset + m.token.length)
  }

  // One opt-in lock + one element directive per UNIQUE attached URL.
  const lockLines: string[] = []
  const elementDirectives: string[] = []
  const seenUrls = new Set<string>()
  for (const m of matched) {
    if (seenUrls.has(m.url)) continue
    seenUrls.add(m.url)
    const ref = refByUrl.get(m.url)
    if (!ref) continue
    const binding = bindingFor(m.url)
    const lock = buildIdentityLockLine(withForcedIdentityLock(ref, lockOverrideByUrl.get(m.url)), binding)
    if (lock) lockLines.push(lock)
    // A per-use `descriptionOverride` has no slot in a hybrid role phrase, so it
    // rides the trailing-directive channel as its own binding-subject line —
    // exactly as on the image lane (`pushOverrideDirective`).
    const overrideLine = referenceDescriptionLine(binding, ref.descriptionOverride)
    if (overrideLine) elementDirectives.push(overrideLine)
    const inject = ref.elementInjection?.trim()
    if (inject) elementDirectives.push(inject)
  }

  return { prompt: resolvedPrompt, additionalUrls, mentionedCharacterSlugs, lockLines, elementDirectives }
}

/**
 * Resolve `@kira:N` / `@kira:N:smile` mentions in a video-node prompt against
 * the caller-supplied wired Character references AND apply the per-character
 * canonical fallback for unmentioned wired characters, plus manual/extra refs.
 *
 * Per-character behavior contract (parity with image-side + backend):
 *   - wired-character with at least one `@-mention` → contribute ONLY the
 *     mentioned variant URLs (no canonical auto-attach), prepend the
 *     mention-derived directive block.
 *   - wired-character with NO `@-mention` → contribute the canonical URL
 *     + a strong identity directive (mode-aware via `defaultUsageMode`).
 *
 * Returns the mutated prompt + the asset URLs to slot into the worker payload.
 * The caller decides where (i2v has both `imageUrl` and `referenceImageUrls`;
 * v2v has only a single `referenceImageUrl`; t2v has `referenceImageUrls` only).
 */
export function resolveVideoReferenceCore(
  args: ResolveVideoReferenceCoreArgs,
): { prompt: string | undefined; additionalUrls: string[] } {
  // Counts the editor numbers `{image:N}` / `{video:N}` / `{audio:N}` body tokens
  // against. `image` falls back to the core's own merged-URL count (passed by the
  // caller as `imageFallback`); `video`/`audio` to 0 since the core attaches only
  // image URLs. Applied at every return so token resolution is uniform.
  // Leading plain image-refs (D5 image-refs-first): they occupy `@image_1 …
  // @image_offset`, lead the merged URL list, and OWN the image token count.
  // Deduped + trimmed defensively (the caller already orders them).
  const leadingRefUrls: string[] = []
  {
    const seenLead = new Set<string>()
    for (const u of args.leadingRefUrls ?? []) {
      const t = u?.trim()
      if (t && !seenLead.has(t)) { seenLead.add(t); leadingRefUrls.push(t) }
    }
  }
  const hasLeading = args.leadingRefUrls != null
  // `offset` = how many image-refs precede the assets in the unified numbering.
  // Two ways to specify it: `leadingRefUrls` (the core OWNS the URLs — prepends
  // them to `merged`, offset = their count) OR `ordinalOffset` (the CALLER owns
  // the leading URLs and merges them itself — e.g. i2v's frame-promotion path —
  // so the core only offsets the numbering + count, no prepend). They're mutually
  // exclusive; `leadingRefUrls` wins if both are (mistakenly) passed.
  const offset = hasLeading ? leadingRefUrls.length : (args.ordinalOffset ?? 0)
  const hasUnified = hasLeading || args.ordinalOffset != null
  // image token count: the FULL unified count = offset (leading) + asset count,
  // where asset count = mergedLen − the core-owned leading URLs. (leadingRefUrls
  // mode: offset == leadingRefUrls.length → count == mergedLen; ordinalOffset
  // mode: leadingRefUrls is empty → count == offset + mergedLen.) Without a
  // unified offset, keep the legacy `imageRefCount ??` fallback. video/audio
  // always from args (this core attaches only image URLs).
  const tokenCounts = (mergedLen: number): ReferenceCounts => ({
    image: hasUnified ? (offset + mergedLen - leadingRefUrls.length) : (args.imageRefCount ?? mergedLen),
    video: args.videoRefCount ?? 0,
    audio: args.audioRefCount ?? 0,
  })
  // Described references (name + description, no media) and the video/audio rail
  // captions — rendered ONCE, ahead of every exit, because both the early return
  // below and the main assembly have to carry them. They attach no URL and claim
  // no `@image_N` seat, so they take no part in the numbering walk. Empty for
  // every caller that sends neither → every existing output is untouched.
  // On a frames model (`assetsTakeNoSeat`) the wired characters join them as
  // identity lines: no asset is seated, so the whole walk below is skipped.
  const seatless = args.assetsTakeNoSeat === true
    ? resolveSeatlessAssets({
      prompt: args.prompt,
      wiredCharRefs: args.wiredCharRefs,
      suppressedCanonicalSlugs: new Set(args.suppressedCanonicalCharacterIds ?? []),
      extraRefs: args.extraRefs,
      lookupCharacterBySlug: args.lookupCharacterBySlug,
    })
    : undefined
  const describedAndCaptionLines = [
    ...renderDescribedReferenceLines(
      seatless ? [...seatless.identities, ...(args.describedReferences ?? [])] : args.describedReferences,
    ),
    ...renderReferenceCaptionLines(args.videoCaptions, args.audioCaptions, {
      video: args.videoRefCount ?? 0,
      audio: args.audioRefCount ?? 0,
    }),
  ]
  let wiredCharRefs = [...args.wiredCharRefs]
  const suppressedSlugs = new Set(args.suppressedCanonicalCharacterIds ?? [])
  if (suppressedSlugs.size > 0) {
    wiredCharRefs = wiredCharRefs.filter((r) => {
      if (r.source !== "wired-character") return true
      if (!r.characterSlug) return true
      if (r.variantSlug) return true
      return !suppressedSlugs.has(r.characterSlug)
    })
  }
  // Extras are valid even WITHOUT any wired character upstream (e.g. the user
  // uploaded loose reference photos and typed per-row descriptions). The
  // early-return below is gated on (no chars AND no extras) so we don't skip
  // extras-only setups.
  const hasExtras = (args.extraRefs?.length ?? 0) > 0
  // `{ref:<id>}` degrade names — every id this call knows: the wired refs'
  // display names, the extras' ids (name-less, so they match by identity rather
  // than falling to the catch-all), then the caller's own map on top (it knows
  // the refs it capped out before calling in).
  const nameByRefId = new Map<string, string>()
  for (const r of args.wiredCharRefs) {
    if (r.id && !nameByRefId.has(r.id)) nameByRefId.set(r.id, r.defaultName || r.characterSlug || "")
  }
  for (const ex of args.extraRefs ?? []) {
    if (ex.id && !nameByRefId.has(ex.id)) nameByRefId.set(ex.id, "")
  }
  // Seated nowhere, a character extra's `{ref:<id>}` reads as its character.
  for (const [id, name] of seatless?.extraNamesById ?? []) nameByRefId.set(id, name)
  for (const [id, name] of args.refNamesById ?? []) {
    if (id) nameByRefId.set(id, name)
  }
  // id → seat, recorded by the walk below as `position` advances — never
  // recovered from URLs afterwards (the walk counts a duplicate-URL extra that
  // `merged` dedups, so URL → index is ambiguous; id → position is not).
  const slotByRefId = new Map<string, number>()
  if (seatless || (wiredCharRefs.length === 0 && !hasExtras)) {
    // No wired chars / extras — or none that may take a seat (`seatless`, whose
    // characters already ride `describedAndCaptionLines` and whose mentions are
    // already names) — but the node can still carry plain base reference
    // images (leadingRefUrls), so `{image:N}` body tokens MUST still resolve. The
    // count is the leading-ref count (or the legacy `imageRefCount` when no
    // leading refs were passed); the leading URLs are returned for the payload.
    // Nothing was seated, so every `{ref:}` degrades (label → name → "").
    const counts = tokenCounts(leadingRefUrls.length)
    // tokenCounts(leadingRefUrls.length) → image count == offset (no assets here):
    // leadingRefUrls mode counts the leading refs; ordinalOffset mode counts the
    // caller-owned leading refs the offset stands in for.
    const resolved = resolveReferenceTokens(
      resolveRefIdTokens(seatless ? seatless.prompt : args.prompt, { slotById: slotByRefId, nameById: nameByRefId, imageCount: counts.image }),
      counts,
    )
    return {
      // Described references and rail captions are the ONE thing this branch can
      // still contribute: they need no seat, so a request that carries only them
      // (a story landing before any entity exists) reaches the model here.
      prompt: describedAndCaptionLines.length > 0
        ? appendReferenceLines(resolved ?? "", describedAndCaptionLines, args.hybridRoles === true ? "hybrid" : "legacy")
        : resolved,
      additionalUrls: [...leadingRefUrls],
    }
  }
  const knownCharSlugs = Array.from(
    new Set(
      wiredCharRefs
        .map((r) => r.characterSlug)
        .filter((s): s is string => typeof s === "string" && s.length > 0),
    ),
  )
  // Empty user prompt is allowed — canonical fallback / mention resolution
  // can fill the prompt entirely. Treat undefined/empty as `""` so the
  // resolver flows through to mention + canonical-fallback assembly below.
  const promptForResolution = args.prompt ?? ""
  const mentionTokens = knownCharSlugs.length > 0
    ? findCharacterMentionTokens(promptForResolution, knownCharSlugs)
    : []
  // Hybrid (Phase B) emits inline role phrases (`the {role} from @image_N`) +
  // surfaced opt-in locks / element injections; legacy emits the shared "Use
  // these characters:" block. Gated on `args.hybridRoles` (default false →
  // byte-identical legacy output).
  const hybrid = args.hybridRoles === true
  // Resolve any mentions (may be empty); always check fallback after.
  let resolved: { prompt: string; additionalUrls: string[]; mentionedCharacterSlugs: Set<string> }
  // Hybrid mention-pass byproducts (empty in legacy mode): the lock lines the
  // caller prepends once + the element injections it appends as trailing lines.
  let mentionLockLines: string[] = []
  let mentionElementDirectives: string[] = []
  if (hybrid) {
    const h = resolveVideoCharacterMentionsHybrid(promptForResolution, mentionTokens, wiredCharRefs, offset)
    resolved = { prompt: h.prompt, additionalUrls: h.additionalUrls, mentionedCharacterSlugs: h.mentionedCharacterSlugs }
    mentionLockLines = h.lockLines
    mentionElementDirectives = h.elementDirectives
  } else {
    resolved = mentionTokens.length > 0
      ? resolveCharacterMentions(promptForResolution, mentionTokens, wiredCharRefs)
      : { prompt: promptForResolution, additionalUrls: [] as string[], mentionedCharacterSlugs: new Set<string>() }
  }

  // Canonical fallback for any wired character NOT @-mentioned. Single
  // canonical URL + strong directive per unmentioned character — mirrors
  // `buildCanonicalFallback` from the shared prompt-builder and the backend
  // `resolveVideoPromptMentions`. The directive's wording is mode-aware:
  // resolves through the character node's `defaultUsageMode` → global
  // `DEFAULT_USAGE_MODE` so a character configured for "face" emits a
  // face-only directive instead of the identity-lock language.
  const fallbackUrls: string[] = []
  const fallbackDirectiveLines: string[] = []
  // Hybrid canonical-fallback byproducts (empty in legacy mode): the role
  // phrases appended to the body, the opt-in lock lines, and the wired element
  // injections — mirrors `renderCanonicalFallbackHybrid` in prompt-builder.ts.
  const canonicalPhrases: string[] = []
  const canonicalLockLines: string[] = []
  const canonicalElementDirectives: string[] = []
  const seenSlugs = new Set<string>()
  // Character-slug → first emitted position, used by extras to pair back via
  // "Image B is the same subject as Image A, …". Built from mention URLs +
  // canonical fallback URLs as they're emitted.
  const positionsByChar = new Map<string, number>()
  // `position` walks the FINAL merged URL list (leading plain refs first, then
  // mention URLs, canonical fallback, then extras). Seeded past the leading refs
  // (D5) so directive ordinals number AFTER them and align with the worker's
  // `referenceImageUrls` order.
  let position = offset
  for (let i = 0; i < resolved.additionalUrls.length; i++) {
    position += 1
    const url = resolved.additionalUrls[i]
    // Look up which ref this URL came from to learn its characterSlug.
    const ref = wiredCharRefs.find((r) => r.url === url)
    const slug = ref?.characterSlug
    if (slug && !positionsByChar.has(slug)) positionsByChar.set(slug, position)
    // `{ref:<id>}`: every wired ref sharing this URL sits in this seat (the
    // merge dedups by URL). First sight wins — the legacy mention pass does
    // not dedup, so a re-mentioned URL advances `position` but keeps its seat.
    for (const r of wiredCharRefs) {
      if (r.url === url && r.id && !slotByRefId.has(r.id)) slotByRefId.set(r.id, position)
    }
  }
  for (const r of wiredCharRefs) {
    if (r.source !== "wired-character") continue
    if (!r.characterSlug) continue
    if (resolved.mentionedCharacterSlugs.has(r.characterSlug)) continue
    if (seenSlugs.has(r.characterSlug)) continue
    if (r.variantSlug) continue
    if (!r.url) continue
    seenSlugs.add(r.characterSlug)
    fallbackUrls.push(r.url)
    position += 1
    if (!positionsByChar.has(r.characterSlug)) positionsByChar.set(r.characterSlug, position)
    if (r.id && !slotByRefId.has(r.id)) slotByRefId.set(r.id, position)
    // Hybrid: emit the inline role phrase (`the person from @image_N`) + opt-in
    // lock + wired element injection instead of a "Use these characters:"
    // bullet. The selection above (canonical entry only, deduped, skip mentioned)
    // is shared with the legacy branch so both paths attach the SAME URLs.
    if (hybrid) {
      const binding = REF_BINDING.ordinal(position)
      // Node-default role chain (Character Node Role+Lock): `defaultRole`
      // (hybrid dropdown pick, verbatim) → `defaultUsageMode`-derived → source
      // default — mirroring the image `renderCanonicalFallbackHybrid`.
      canonicalPhrases.push(roleToPhrase(resolveDefaultRole(r.defaultRole, r.defaultUsageMode, r.source), binding))
      const lock = buildIdentityLockLine(r, binding)
      if (lock) canonicalLockLines.push(lock)
      const overrideLine = referenceDescriptionLine(binding, r.descriptionOverride)
      if (overrideLine) canonicalElementDirectives.push(overrideLine)
      const inject = r.elementInjection?.trim()
      if (inject) canonicalElementDirectives.push(inject)
      continue
    }
    const displayName = r.defaultName || r.characterSlug
    const effectiveMode = r.defaultUsageMode ?? DEFAULT_USAGE_MODE
    // Minimal-intervention modes:
    //   - "none": URL attached, NO bullet emitted.
    //   - "name": one bullet with the name, no trailing directive.
    if (effectiveMode === "none") {
      continue
    }
    if (effectiveMode === "name") {
      fallbackDirectiveLines.push(`- ${REF_BINDING.ordinal(position)} (${displayName})`)
      continue
    }
    const directive = usageModeDirective(effectiveMode)
    const includeCanonicalDesc = effectiveMode === "identical" || effectiveMode === "face-pose"
    // Wired elements ride the bullet alongside the (mode-gated) canonical desc —
    // mirrors the shared image-side `composeIdentityDescPart`. The subject here
    // is the bare display name (video numbering is applied separately above).
    const descBodyParts: string[] = []
    // The per-use override IS the caller describing this subject for this run,
    // so it fills the identity slot ahead of the stored canonical description —
    // and rides every mode that emits a bullet at all ("none" returned above).
    const canonicalOverride = r.descriptionOverride?.trim()
    if (canonicalOverride) {
      descBodyParts.push(canonicalOverride)
    } else if (includeCanonicalDesc && r.characterCanonicalDescription?.trim()) {
      descBodyParts.push(r.characterCanonicalDescription.trim())
    }
    if (r.elementInjection?.trim()) descBodyParts.push(r.elementInjection.trim())
    const descPart = descBodyParts.length > 0
      ? `${displayName} — ${descBodyParts.join(". ")}`
      : displayName
    fallbackDirectiveLines.push(`- ${descPart}.${directive ? ` ${directive}` : ""}`)
  }

  // Extras: emit one directive per row. Numbering continues from `position`
  // so the worker's `referenceImageUrls` order lines up with `@image_N` in
  // the assembled prompt. Pair-back ("same subject as @image_M, …") fires
  // when the same `characterSlug` was already attached as a mention or
  // canonical fallback.
  //
  // Two render shapes, gated on `hybrid`:
  //   - legacy (`!hybrid`) → `- @image_N (reference): …` / `- @image_N is the
  //     same subject as @image_M.` bullets in `extraDirectiveLines` (byte-
  //     identical to today; consolidated into the "Use these characters:" block).
  //   - hybrid → trailing role-phrase / pair-back / manual directives in
  //     `extraHybridLines` (+ opt-in lock lines + first-sight element
  //     injections), mirroring Task 2's canonical branch. NO block, no bullets.
  const extraUrls: string[] = []
  const extraDirectiveLines: string[] = []
  // Hybrid extras byproducts (empty in legacy mode): trailing directives, the
  // opt-in identity-lock lines (prepended once with the mention/canonical locks),
  // and first-sight wired element injections (appended as trailing scene lines).
  const extraHybridLines: string[] = []
  const extraHybridLockLines: string[] = []
  const extraHybridElementDirectives: string[] = []
  if (hasExtras) {
    for (const ex of args.extraRefs!) {
      if (!ex.url) continue
      position += 1
      if (ex.id && !slotByRefId.has(ex.id)) slotByRefId.set(ex.id, position)
      // Per-use override fills this row's description slot; `description` keeps
      // its own label semantics (mirrors the image extras).
      const desc = (ex.descriptionOverride ?? "").trim() || (ex.description ?? "").trim()
      if (ex.characterSlug) {
        // First sight of this character via an extra. Resolution chain
        // matches the image side: per-ref override → upstream character
        // default → global identical. The caller supplies the upstream
        // character's metadata via `lookupCharacterBySlug`.
        const meta = args.lookupCharacterBySlug?.(ex.characterSlug)
        const charDefaultMode = meta?.defaultUsageMode
        const effectiveMode = ex.usageMode ?? charDefaultMode ?? DEFAULT_USAGE_MODE
        const earlierPos = positionsByChar.get(ex.characterSlug)
        if (hybrid) {
          // Hybrid character extra — mirrors Task 2's mention/canonical role
          // shape. Mode-agnostic (the role comes from the usageMode/variant
          // mapping, not from a none/name/else split): the hybrid path never
          // emits a "Use these characters:" bullet, so the legacy minimal-
          // intervention suppression doesn't apply.
          const binding = REF_BINDING.ordinal(position)
          if (earlierPos !== undefined) {
            // Pair-back: `@image_N is the same subject as @image_M[, <desc>].`
            const tail = desc ? `, ${desc}` : ""
            extraHybridLines.push(
              `${binding} is the same subject as ${REF_BINDING.ordinal(earlierPos)}${tail}.`,
            )
          } else {
            // First-sight: mapped role phrase + opt-in identity-lock + wired
            // element injection (the latter two surfaced as their own lines,
            // mirroring `renderCanonicalFallbackHybrid` / the mention hybrid).
            // Role chain (Character Node Role+Lock): the node's `defaultRole`
            // (`meta.defaultRole`, verbatim — applied only when the extra
            // carries NO per-ref `usageMode` override, which would win) → the
            // COALESCED effective mode (per-ref override → node default →
            // "identical"), preset-mapped → source default — via the shared
            // `resolveDefaultRole` helper. The image `renderExtraRefsHybrid`
            // feeds the same helper the expander-stamped `defaultRole` +
            // coalesced `defaultUsageMode`, so image and video stay fully
            // converged (same helper, same precedence); pinned by
            // `character-convergence-image.test.ts`.
            const role = resolveDefaultRole(
              // Per-extra `defaultRole` (route-supplied CR extras) wins; else
              // the node default via meta — suppressed when the extra carries a
              // true per-ref usageMode override (the override wins).
              ex.defaultRole ?? (ex.usageMode ? undefined : meta?.defaultRole),
              effectiveMode,
              "wired-character",
            )
            const phrase = roleToPhrase(role, binding)
            extraHybridLines.push(desc ? `${phrase}, ${desc}.` : `${phrase}.`)
            // Lock: per-extra `identityLock` wins; else the node's mapped lock
            // (`meta.identityLock`, from `characterLockToRefLock`).
            const lock = buildIdentityLockLine(
              {
                id: ex.url,
                defaultName: meta?.characterName || ex.characterSlug,
                source: "wired-character",
                url: ex.url,
                characterSlug: ex.characterSlug,
                variantSlug: ex.variantSlug,
                identityLock: ex.identityLock ?? meta?.identityLock,
              },
              binding,
            )
            if (lock) extraHybridLockLines.push(lock)
            const inject = ex.elementInjection?.trim()
            if (inject) extraHybridElementDirectives.push(inject)
            positionsByChar.set(ex.characterSlug, position)
          }
        } else if (earlierPos !== undefined) {
          // Pair-back. Suppressed for "none" so the extras-side respects the
          // same minimal-intervention contract as primary mentions.
          if (effectiveMode !== "none") {
            const tail = desc ? `, ${desc}` : ""
            extraDirectiveLines.push(
              `- ${REF_BINDING.ordinal(position)} is the same subject as ${REF_BINDING.ordinal(earlierPos)}${tail}.`,
            )
          }
        } else if (effectiveMode === "none") {
          // URL attached, no bullet. Record the slot for any later same-
          // character extras that pair-back via "same subject as Image N".
          positionsByChar.set(ex.characterSlug, position)
        } else if (effectiveMode === "name") {
          const displayName = meta?.characterName || ex.characterSlug
          const subject = `${REF_BINDING.ordinal(position)} (${displayName})`
          const descPart = desc ? `${subject} — ${desc}` : subject
          extraDirectiveLines.push(`- ${descPart}.`)
          positionsByChar.set(ex.characterSlug, position)
        } else {
          const directive = usageModeDirective(effectiveMode)
          const displayName = meta?.characterName || ex.characterSlug
          const subject = `${REF_BINDING.ordinal(position)} (${displayName})`
          const includeCanonicalDesc = effectiveMode === "identical" || effectiveMode === "face-pose"
          const canonicalDesc = meta?.canonicalDescription
          let descPart = subject
          if (desc) descPart = `${subject} — ${desc}`
          else if (includeCanonicalDesc && canonicalDesc?.trim()) descPart = `${subject} — ${canonicalDesc.trim()}`
          extraDirectiveLines.push(`- ${descPart}.${directive ? ` ${directive}` : ""}`)
          positionsByChar.set(ex.characterSlug, position)
        }
      } else if (hybrid) {
        // Hybrid manual extra: surface the description tied to its `@image_N`
        // ("<desc> (@image_N).") as a trailing directive; a description-less
        // extra still emits a bare positional marker so the model knows what
        // `@image_N` is. No bullet, no block.
        const binding = REF_BINDING.ordinal(position)
        extraHybridLines.push(desc ? `${desc} (${binding}).` : `${binding} (reference).`)
      } else {
        // Manual extra. Description goes in the bullet; absent description
        // still emits a positional marker so the model knows what Image N is.
        if (desc) {
          extraDirectiveLines.push(`- ${REF_BINDING.ordinal(position)} (reference): ${desc}.`)
        } else {
          extraDirectiveLines.push(`- ${REF_BINDING.ordinal(position)} (reference).`)
        }
      }
      extraUrls.push(ex.url)
    }
  }

  let finalPrompt = resolved.prompt
  if (hybrid) {
    // Hybrid assembly (mirrors `buildImagePrompt`'s hybrid branch): prepend ONE
    // identity-lock block (mention + canonical + extra first-sight, opt-in →
    // usually empty) and append the body's trailing scene directives (mention
    // element injections, canonical role phrases, canonical element injections,
    // then the extras' hybrid directives + their first-sight element
    // injections). Every extra line carries an `@image_N` binding, so the
    // numbering stays consistent with the core's `position` walk. The
    // `"Use these characters:"` block is NEVER assembled here.
    // Set-dedup — mirrors the image assembler: identical lock lines (same ref
    // locked via mention + canonical/extra) are emitted once. {ref}-bound
    // texts keep distinct references distinct.
    const lockLines = [...new Set([...mentionLockLines, ...canonicalLockLines, ...extraHybridLockLines])]
    const trailingLines = [
      ...mentionElementDirectives,
      ...canonicalPhrases,
      ...canonicalElementDirectives,
      ...extraHybridLines,
      ...extraHybridElementDirectives,
    ]
    const lockBlock = lockLines.length > 0 ? `${lockLines.join("\n")}\n\n` : ""
    // The trailing lines are scene content, so they extend the BODY: a `[style]`
    // section has no terminator, and appended flat they would read as look
    // clauses under its header instead of as the bindings they are.
    finalPrompt = `${lockBlock}${insertBeforeStyleSection(finalPrompt, trailingLines)}`
  } else {
    const allFallbackLines = [...fallbackDirectiveLines, ...extraDirectiveLines]
    if (allFallbackLines.length > 0) {
      // Mirror shared `buildImagePrompt`'s consolidation: append fallback
      // bullets into an existing "Use these characters:" block when present,
      // otherwise create a new one.
      if (finalPrompt && finalPrompt.startsWith("Use these characters:\n")) {
        const splitIdx = finalPrompt.indexOf("\n\n")
        if (splitIdx !== -1) {
          const header = finalPrompt.slice(0, splitIdx)
          const rest = finalPrompt.slice(splitIdx)
          finalPrompt = `${header}\n${allFallbackLines.join("\n")}${rest}`
        } else {
          finalPrompt = `${finalPrompt}\n${allFallbackLines.join("\n")}`
        }
      } else {
        const block = `Use these characters:\n${allFallbackLines.join("\n")}`
        finalPrompt = finalPrompt ? `${block}\n\n${finalPrompt}` : block
      }
    }
  }

  // Dedup combined URLs while preserving order (LEADING plain refs first, then
  // mentions, fallback, then extras — D5). The `@image_N` labels in the prompt
  // assume this exact order BEFORE any user-defined `referenceOrder` reorder below.
  const merged: string[] = []
  const seen = new Set<string>()
  for (const u of leadingRefUrls) {
    if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
  }
  for (const u of resolved.additionalUrls) {
    if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
  }
  for (const u of fallbackUrls) {
    if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
  }
  for (const u of extraUrls) {
    if (u && !seen.has(u)) { seen.add(u); merged.push(u) }
  }

  // Described references + rail captions — joined the way this format joins its
  // own trailing directives (hybrid: ahead of the `[style]` section; legacy:
  // bullets consolidated into the "Use these characters:" block the branch above
  // may just have created). Ahead of the reorder, like every other assembled
  // line; they carry no `@image_N` binding for the renumber to move.
  finalPrompt = appendReferenceLines(
    finalPrompt,
    describedAndCaptionLines,
    hybrid ? "hybrid" : "legacy",
  )

  // `{ref:<id>}` tokens resolve HERE — after the walk has seated every reference
  // (the slot map is complete) and BEFORE the user reorder below, so the
  // reorder's `@image_N` renumber pass carries the freshly emitted binding to
  // the ref's final seat. That is the point of an id token: "this reference,
  // wherever it lands". `{image:N}` is deliberately the opposite — resolved
  // LAST, after the reorder, so the author's literal N is kept (see the note at
  // the reorder return). Range-gated by the same image count `{image:N}` uses,
  // so a seat the payload never ships (capped out, duplicate URL) degrades to
  // the name instead of binding a phantom `@image_N`. A prompt with no `{ref:`
  // is untouched — byte-identical to before this token existed.
  finalPrompt =
    resolveRefIdTokens(finalPrompt, {
      slotById: slotByRefId,
      nameById: nameByRefId,
      imageCount: tokenCounts(merged.length).image,
    }) ?? finalPrompt

  // Apply user-defined reorder + renumber `Image N` tokens — parity with the
  // backend `resolveVideoPromptMentions` and the shared image builder.
  const referenceOrder = args.referenceOrder
  // Reorder ONLY the asset tail (merged minus the core-owned leading plain refs).
  // Leading refs are already in the caller's chosen order and stay fixed; the
  // renumber offsets asset ordinals by `offset` (D5). Slice by the core-owned
  // leading count (0 in ordinalOffset mode, where the caller owns the leading URLs).
  const assetUrls = merged.slice(leadingRefUrls.length)
  if (referenceOrder && referenceOrder.length > 0 && assetUrls.length > 1) {
    const refsForOrdering: ConnectedReference[] = [...wiredCharRefs]
    if (hasExtras) {
      for (const ex of args.extraRefs!) {
        if (!ex.url) continue
        refsForOrdering.push({
          id: ex.url,
          defaultName: ex.characterSlug || "Extra",
          source: ex.characterSlug ? "wired-character" : "manual",
          url: ex.url,
          characterSlug: ex.characterSlug,
          variantSlug: ex.variantSlug,
          isExtraRef: true,
        })
      }
    }
    const reordered = applyReferenceOrderToVideo(assetUrls, finalPrompt, refsForOrdering, referenceOrder, undefined, offset)
    // Resolve body tokens LAST — AFTER the reorder's `@image_N` renumber pass, so
    // it can't miscorrect a freshly-resolved binding (the curly `{image:N}` tokens
    // are invisible to the reorder's `(@image_|Image )` regex, so they ride through
    // untouched and keep their author-typed N — documented v1 behavior). The
    // id-addressed `{ref:<id>}` tokens are the deliberate opposite: resolved
    // BEFORE the reorder (above), so their binding follows the reference.
    return {
      prompt: resolveReferenceTokens(reordered.prompt, tokenCounts(merged.length)),
      additionalUrls: [...leadingRefUrls, ...reordered.urls],
    }
  }

  // Same as the reorder branch but no user reorder ran — resolve the body tokens
  // on the assembled prompt as the final step.
  return {
    prompt: resolveReferenceTokens(finalPrompt, tokenCounts(merged.length)),
    additionalUrls: merged,
  }
}
