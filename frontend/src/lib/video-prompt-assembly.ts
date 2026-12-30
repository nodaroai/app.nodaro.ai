/**
 * Video-family prompt assembly — the SHARED composition building blocks used by
 * BOTH the run path (`execute-node.ts`) and the final-prompt PREVIEW
 * (`use-final-prompt-segments.ts`).
 *
 * Previously these helpers were inline in `execute-node.ts` and the preview
 * hand-rolled a provider-less composition that diverged from what the run
 * actually sends (missing @-mention resolution, motion/cinematography folding,
 * identity clause). Moving them here lets the preview compose the prompt the
 * EXACT same way the run does — `execute-node.ts` imports them back, so run
 * behaviour is unchanged.
 *
 * Dependencies are limited to `@nodaro/shared` (pure prompt helpers + model
 * registries) and `@/types/nodes` (type-only) — neither imports back from
 * `execute-node.ts`, so there is no circular-import risk.
 */

import type { WorkflowNode, WorkflowEdge, ExtraRef } from "@/types/nodes"
import { aliasRetiredCharacterMentions, characterMentionSlug, characterMentionableAssetArrays, characterOwnName, entityImageUrl, resolveEffectiveSourceType, wiredCharacterBySlug, wiredCharacterNamesOf, type WiredCharacterName } from "@nodaro/shared/entities"
import { countVideoReferencePictureWires, isGeminiOmniProvider, isSeedanceVideoEditProvider, videoToVideoProviderOf, extractCharacterLoraFields, resolveVideoProviderForMode, canonicalVideoProvider, isCatalogExtendProvider, isGrokExtendProvider } from "@nodaro/shared/models"
import { hasFeature } from "@nodaro/shared/model-catalog"
import { countRefModalityEdges, type ReferenceModality } from "@nodaro/shared/workflow"
import { EXTEND_VIDEO_DEFAULT_PROVIDER } from "@nodaro/render-rules"
import { computeNodePrompt } from "@nodaro/prompts/prompt-fields"
import { ownMotionHint, characterLockToRefLock, collectIdentityLockClause } from "@nodaro/prompts/doctrine"
import { buildSeedanceVideoEditPrompt, foldVideoPrompt, resolveVideoReferenceCore, videoPromptCeilingFor, type CharacterMeta, type VideoPromptHint } from "@nodaro/prompts/assembly"
import { readDirectionFields, readStructuredFields, readSubjectFields, subjectVideoHintModeFor } from "@nodaro/prompts/prompt-builder"
import {
  appendScene3DStillScopingLines,
  collectScene3DLayoutReferences,
  scene3DLayoutVideoCaptions,
  type Scene3DScopingInputs,
} from "@/lib/scene3d/reference-scoping"
import type { ConnectedReference } from "@nodaro/shared/types"
import { collectCinematographyHintEntries } from "@/lib/cinematography-hints"
import { stampElementInjections, collectCharacterElementInjections } from "@/components/editor/workflow-editor/node-input-resolver"
import { collectWiredPromptContribution } from "@/lib/node-refs"
import { APPEND_WIRED_CONSUMERS } from "@/lib/append-wired-consumers"
import { IMAGE_REFERENCE_FORMAT } from "@/lib/image-reference-format"
import { isNodeOf } from "@/lib/workflow-node"

/**
 * Strip the editor's reference tokens — `{image:N:label}` AND `{video:N:label}` /
 * `{audio:N:label}` — from video prompts (label kept, curly syntax removed).
 * Used on the run paths where the provider does NOT resolve reference tokens
 * (non-ref-capable i2v/t2v/v2v providers, and the FE `switchx` branch which has
 * no core pass): the curly tokens must collapse to plain text exactly as the BE
 * `switchx` case bare-labels them (count 0), closing the FE-run vs BE-orchestrator
 * parity hole where a hand-typed `{video:1:clip}` shipped raw to the provider.
 *
 * The label class matches the core's `REFERENCE_TOKEN_RE` (`[a-zA-Z0-9_ -]`,
 * spaces allowed) so `{audio:2:my song}` → `my song`. MOVED from `execute-node.ts`
 * (was the inline image-only `stripVideoImageTokens`); `execute-node.ts` imports
 * it back. Name kept (low-churn) — it now covers all three modalities.
 *
 * Also strips the id-addressed `{ref:<id>[:label]}` form (the API/Studio token
 * the core's `resolveRefIdTokens` binds): the id is opaque and may contain `:`
 * or `/`, so the token is scanned greedily over a brace-free class (linear, no
 * nested optional group) and the tail after the LAST colon is kept when it is
 * a well-formed label. This strip knows no reference ids or names, so a
 * label-less `{ref:<id>}` drops to nothing here — the one place the name can't
 * be recovered; the editor never writes `{ref:}`, so only a pasted token
 * reaches this path.
 */
export function stripVideoImageTokens(text: string | undefined): string | undefined {
  if (!text) return text
  return text
    .replace(/\{(?:image|video|audio):\d+(?::([a-zA-Z0-9_ -]+))?\}/gi, (_, label?: string) => label ?? "")
    .replace(/\{ref:([^{}]*)\}/gi, (_, content: string) => {
      const at = content.lastIndexOf(":")
      const tail = at === -1 ? "" : content.slice(at + 1)
      return /^[a-zA-Z0-9_ -]+$/.test(tail) ? tail : ""
    })
    .replace(/\s{2,}/g, " ")
    .trim() || undefined
}

/**
 * Expand a wired upstream Character node into a canonical entry + one entry
 * per asset variant (expressions / poses / motions / angles / bodyAngles /
 * lighting). Mirrors the backend `expandWiredCharacterRefs` in
 * `wired-character-refs.ts` so single-node frontend runs produce the same
 * `@kira:N:variant` mention resolution as orchestrator-driven runs.
 *
 * Returns `[entryId, ConnectedReference]` pairs so callers can drop them
 * straight into a Map keyed by ID (preserving Map dedup + insertion-order).
 * Returns an empty array when the character has no usable slug — the caller
 * is expected to fall back to a generic `wired-image` entry.
 *
 * `named` is what the consuming node calls this character — for a wired one,
 * its entry in `wiredCharacterNamesOf` (the rule the workflow run reads too),
 * so an unnamed node is "Character N" and two unnamed nodes stay two.
 *
 * MOVED verbatim from `execute-node.ts` (was the inline `expandCharacterNodeIntoRefs`
 * at ~line 479). Still consumed by `execute-node.ts`'s image branches
 * (`buildConnectedRefsForI2I`) via re-import, AND by `expandWiredCharacterRefsForVideo`
 * below.
 *
 * @param characterNode - The upstream Character node (must have type === "character").
 * @param named - The character's name and @-mention slug for this consumer.
 * @param portraitUrl - The canonical image to use instead of the node's own
 *   (a library character's). By default the portrait is the node's output,
 *   `entityImageUrl` — the workflow run's rule too — so the character and its
 *   output are one image.
 */
export function expandCharacterNodeIntoRefs(
  characterNode: WorkflowNode,
  named: Pick<WiredCharacterName, "name" | "slug">,
  portraitUrl?: string,
): Array<[string, Omit<ConnectedReference, "id">]> {
  // Every caller hands a Character node; anything else expands to nothing.
  if (!isNodeOf(characterNode, "character")) return []
  const charData = characterNode.data
  const charName = named.name
  const characterSlug = named.slug
  if (!characterSlug) return []

  const out: Array<[string, Omit<ConnectedReference, "id">]> = []
  // Propagated to every entry derived from this character so downstream
  // `resolveCharacterMentions` can use it as the fallback when a slug doesn't
  // carry an explicit `:mode` override. `undefined` ↔ "identical" (the global
  // default) is handled by the resolver, not here, to keep the JSON small.
  const defaultUsageMode = charData.defaultUsageMode
  // Node-default role + mapped identity-lock (Character Node Role+Lock) —
  // read by the hybrid video resolvers (canonical/mention); inert in legacy.
  const defaultRole = charData.defaultRole
  const identityLock = characterLockToRefLock(charData.identityLock)
  // LoRA training fields — character-level (same across all variants). Shared
  // helper keeps this in lockstep with backend `expandWiredCharacterRefs`.
  const loraFields = extractCharacterLoraFields(charData)
  const canonicalUrl = portraitUrl ?? entityImageUrl(charData)
  if (canonicalUrl) {
    out.push([
      characterNode.id,
      {
        defaultName: charName,
        source: "wired-character",
        description: charData.description,
        url: canonicalUrl,
        characterSlug,
        variantSlug: undefined,
        characterCanonicalDescription: charData.canonicalDescription ?? null,
        variantDescription: null,
        variantDisplayName: "canonical",
        defaultUsageMode,
        defaultRole,
        identityLock,
        ...loraFields,
      },
    ])
  }
  const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>)
  for (const [arrayName, items] of Object.entries(assetArrays)) {
    for (const item of items) {
      if (!item.url) continue
      const variantSlug = characterMentionSlug(item.name)
      if (!variantSlug) continue
      out.push([
        `${characterNode.id}_${arrayName}_${variantSlug}`,
        {
          defaultName: `${charName} / ${item.name}`,
          source: "wired-character",
          description: charData.description,
          url: item.url,
          characterSlug,
          variantSlug,
          characterCanonicalDescription: charData.canonicalDescription ?? null,
          variantDescription: null,
          variantDisplayName: item.name,
          defaultUsageMode,
          defaultRole,
          identityLock,
          ...loraFields,
        },
      ])
    }
  }
  return out
}

/**
 * Expand every wired upstream Character node into canonical + per-variant
 * `ConnectedReference` entries. Frontend mirror of the backend
 * `expandWiredCharacterRefs` in `wired-character-refs.ts`, dropping the asset-id
 * keys (callers only need the list, not the map).
 *
 * Used by the video branches' `@-mention` resolution. The image branches use
 * `expandCharacterNodeIntoRefs` per-upstream because they merge with other
 * sources (chainRefs / character definitions) into a single keyed Map; the
 * video branches consume a flat list and don't need that level of detail.
 *
 * MOVED verbatim from `execute-node.ts` (was the inline
 * `expandWiredCharacterRefsForVideo` at ~line 873).
 */
export function expandWiredCharacterRefsForVideo(
  consumerNodeId: string,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): ConnectedReference[] {
  const out: ConnectedReference[] = []
  const incomingEdges = edges.filter((e) => e.target === consumerNodeId)
  // The ONE naming the workflow run reads too: each unnamed node is its own "Character N".
  const names = wiredCharacterNamesOf(consumerNodeId, nodes, edges)
  for (const e of incomingEdges) {
    const upstream = nodes.find((n) => n.id === e.source)
    // The entity `image` handle is a PLAIN image, not an identity ref — skip it
    // (resolveEffectiveSourceType maps `image` → "upload-image"). The portrait
    // still rides along as a plain reference via the resolved image inputs.
    if (!upstream || resolveEffectiveSourceType(upstream.type, e.sourceHandle) !== "character") continue
    const named = names.get(upstream.id)
    if (!named) continue
    const expansion = expandCharacterNodeIntoRefs(upstream, named)
    for (const [id, meta] of expansion) {
      out.push({ id, ...meta })
    }
  }
  // Stamp wired-element injection so it rides each character's identity bullet
  // in the video "Use these characters:" block (parity with the image side).
  return stampElementInjections(out, consumerNodeId, nodes, edges)
}

/**
 * Expand wired Assets-handle ENTITIES (location/object/creature-animal) into
 * auto-attach `{ url, description }` extras for the unified `{image:N}` numbering
 * (D5 — unified-asset-references). FE mirror of the backend
 * `expandWiredEntityExtraRefs` — RAW canonical image (`sourceImageUrl`), no
 * smart-variant, so the preview ≡ the run. Characters keep their own mention path
 * (`expandWiredCharacterRefsForVideo`). An entity wired via its plain `image`
 * handle is `resolveEffectiveSourceType`-mapped to "upload-image" and so flows
 * through the normal image-ref path instead (not here).
 */
function expandWiredEntityExtrasForVideo(
  consumerNodeId: string,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): Array<{ url: string; description: string }> {
  const out: Array<{ url: string; description: string }> = []
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const))
  for (const e of edges) {
    if (e.target !== consumerNodeId) continue
    const upstream = nodeById.get(e.source)
    if (!upstream) continue
    const t = resolveEffectiveSourceType(upstream.type, e.sourceHandle)
    if (t !== "location" && t !== "object" && t !== "creature") continue
    const d = upstream.data as Record<string, unknown>
    const url =
      (d.sourceImageUrl as string | undefined) ||
      (d.generatedImageUrl as string | undefined) ||
      (d.url as string | undefined) ||
      (d.referenceImageUrl as string | undefined) ||
      ""
    if (!url) continue
    const name =
      (d.locationName as string | undefined) ||
      (d.objectName as string | undefined) ||
      (d.creatureName as string | undefined) ||
      (d.label as string | undefined) ||
      (t === "location" ? "Location" : t === "creature" ? "Creature" : "Object")
    out.push({ url, description: (d.description as string | undefined)?.trim() || name })
  }
  return out
}

/**
 * Resolve `@kira:N` / `@kira:N:smile` mentions in a video-node prompt against
 * wired Character upstreams AND apply the per-character canonical fallback
 * for unmentioned wired characters.
 *
 * Frontend mirror of the backend `resolveVideoPromptMentions` in
 * `video-reference-pictures.ts`. Without this, single-node frontend runs (clicking
 * "Run" on a single video node) skipped @-mention resolution while running
 * the full workflow worked correctly — producing inconsistent behavior.
 *
 * Per-character behavior contract (parity with image-side + backend):
 *   - wired-character with at least one `@-mention` → contribute ONLY the
 *     mentioned variant URLs (no canonical auto-attach), prepend the
 *     mention-derived directive block.
 *   - wired-character with NO `@-mention` → contribute the canonical URL
 *     + a strong identity directive. Mirrors the pre-mention behavior.
 *
 * Returns the mutated prompt + the asset URLs to slot into the worker
 * payload. The caller decides where (i2v has both `imageUrl` and
 * `referenceImageUrls`; v2v has only a single `referenceImageUrl`; t2v has
 * `referenceImageUrls` only).
 *
 * MOVED verbatim from `execute-node.ts` (was the inline
 * `resolveVideoPromptMentions` at ~line 913). `execute-node.ts` imports it back.
 */
export function resolveVideoPromptMentions(
  prompt: string | undefined,
  consumerNodeId: string,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  extraRefs?: readonly ExtraRef[],
  opts?: {
    /** User-defined reorder (see compute-injected-refs). */
    referenceOrder?: readonly string[]
    /** Character slugs whose canonical-fallback is hidden. */
    suppressedCanonicalCharacterIds?: readonly string[]
    /**
     * Positional reference counts the core resolves `{image:N}` / `{video:N}` /
     * `{audio:N}` body tokens against (worker-payload order). Pure pass-through
     * to `resolveVideoReferenceCore` (Task 2.4 args). When omitted, the core
     * falls back to its own merged-URL count for `image` and 0 for video/audio.
     */
    imageRefCount?: number
    videoRefCount?: number
    audioRefCount?: number
    /**
     * Number of leading image-refs the caller merges itself (EDGE count) — the
     * core offsets asset ordinals + the `{image:N}` count by this much without
     * prepending URLs (D5 image-refs-first). Mirrors the backend orchestrator.
     */
    ordinalOffset?: number
    /**
     * Attach wired Assets-handle entities (location/object/creature) as auto-attach
     * extras in the unified numbering. Set by ref-capable video callers. Mirrors
     * the backend `expandWiredEntityExtraRefs`.
     */
    includeWiredEntities?: boolean
    /**
     * Captions for the video rail, INDEX-ALIGNED with `referenceVideoUrls` and
     * rendered by the core as `@video_N: <caption>.` — the seat an API caller
     * fills through `referenceVideoCaptions`. The canvas fills it for a Scene3D
     * clay render (`scene3DLayoutVideoCaptions`); pure pass-through otherwise.
     * Mirrors the orchestrator's own option of the same name.
     */
    videoCaptions?: readonly string[]
    /**
     * No asset takes an image seat — a model whose image references are its
     * frames (`keyframes`): characters give their name and description, never
     * an `@image_N`. Pure pass-through to the shared core.
     */
    assetsTakeNoSeat?: boolean
  },
): { prompt: string | undefined; additionalUrls: string[] } {
  // A mention saved before unnamed characters were numbered reads as the one
  // unnamed character wired here (the workflow run's rule too).
  const wiredNames = wiredCharacterNamesOf(consumerNodeId, nodes, edges)
  prompt = aliasRetiredCharacterMentions(prompt, wiredNames)
  // ── FE-only expansion: wire upstream Character nodes → ConnectedReference[].
  // Canonical-suppression filtering lives in the shared core (single source of
  // truth) — pass the raw expansion + the suppressed set straight through. ──
  const wiredCharRefs = expandWiredCharacterRefsForVideo(consumerNodeId, nodes, edges)
  // Wired Assets-handle entities (location/object/creature) → auto-attach extras
  // (D5). FE mirror of the backend `expandWiredEntityExtraRefs` — RAW canonical
  // image, no smart-variant, so preview ≡ run.
  const wiredEntityExtras = opts?.includeWiredEntities
    ? expandWiredEntityExtrasForVideo(consumerNodeId, nodes, edges)
    : []
  // FE-only lookup for an extra-ref's character metadata: the wired Character
  // node with this slug (named as the workflow run names it), else — as
  // before — any named Character node on the canvas whose name slugifies to
  // it; then its usage-mode + canonical description (the BE supplies the same
  // shape from its build ctx).
  const lookupCharacterBySlug = (slug: string): CharacterMeta | undefined => {
    const wired = wiredCharacterBySlug(wiredNames, slug)
    const upstream = wired
      ? nodes.find((n) => n.id === wired.key)
      : nodes.find((n) => n.type === "character" && characterMentionSlug(characterOwnName(n.data)) === slug)
    // Both finds give a Character node (a wired name is a character's).
    if (!isNodeOf(upstream, "character") || !slug) return undefined
    const cd = upstream.data
    return {
      characterName: wired?.named.name ?? characterOwnName(cd),
      defaultUsageMode: cd.defaultUsageMode,
      canonicalDescription: cd.canonicalDescription as string | undefined,
      defaultRole: cd.defaultRole,
      identityLock: characterLockToRefLock(cd.identityLock),
    }
  }
  // First-sight character extras: surface the wired character's scene-composition
  // (held-prop / styling / text) as the extra's `elementInjection`, mirroring how
  // the mention/canonical paths derive `ConnectedReference.elementInjection` (via
  // `stampElementInjections`). Same map + "Inject Elements" off-switch as those
  // paths (BE mirror in `video-reference-pictures.ts`). The per-EXTRA `identityLock` is
  // still not populated (`ExtraRef` carries no lock field) — the NODE's mapped
  // lock reaches the extras via `lookupCharacterBySlug().identityLock` and the
  // core's `ex.identityLock ?? meta.identityLock` fallback (Character Node
  // Role+Lock).
  const extraConsumer = nodes.find((n) => n.id === consumerNodeId)
  const extraElementInjections =
    (extraConsumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false
      ? new Map<string, string>()
      : collectCharacterElementInjections(consumerNodeId, nodes, edges)
  // All mention / numbering / canonical-fallback / extras assembly lives in the
  // shared core — the single source of truth shared with the backend resolver.
  return resolveVideoReferenceCore({
    prompt,
    wiredCharRefs,
    extraRefs: [
      ...(extraRefs?.map((ex) => ({
        // `{ref:<id>}` slot-map key — the same row id the orchestrator passes.
        id: ex.id,
        url: ex.url,
        description: ex.description,
        characterSlug: ex.characterSlug,
        variantSlug: ex.variantSlug,
        usageMode: ex.usageMode,
        elementInjection: ex.characterSlug ? extraElementInjections.get(ex.characterSlug) : undefined,
      })) ?? []),
      // Wired Assets-handle entities auto-attach AFTER the caller's extras.
      ...wiredEntityExtras,
    ],
    lookupCharacterBySlug,
    referenceOrder: opts?.referenceOrder,
    suppressedCanonicalCharacterIds: opts?.suppressedCanonicalCharacterIds,
    ordinalOffset: opts?.ordinalOffset,
    imageRefCount: opts?.imageRefCount,
    videoRefCount: opts?.videoRefCount,
    audioRefCount: opts?.audioRefCount,
    videoCaptions: opts?.videoCaptions,
    assetsTakeNoSeat: opts?.assetsTakeNoSeat,
    // FE gate: same module-level `IMAGE_REFERENCE_FORMAT` constant the image side
    // uses (test→legacy, dev→hybrid, prod→VITE_IMAGE_REFERENCE_FORMAT). This is
    // the FE's single `resolveVideoReferenceCore` call site, so both the run
    // (execute-node.ts → resolveVideoPromptMentions) and the preview
    // (assembleVideoPrompt → resolveVideoPromptMentions) inherit it. Default
    // false = legacy block (dark in prod); flips in lockstep with image.
    hybridRoles: IMAGE_REFERENCE_FORMAT === "hybrid",
  })
}

export interface AssembleVideoPromptArgs {
  /** The video consumer node (its `data` + `id` + `type` drive composition). */
  readonly node: WorkflowNode
  readonly nodes: ReadonlyArray<WorkflowNode>
  readonly edges: ReadonlyArray<WorkflowEdge>
  /**
   * Label→output map for resolving `{Node Label}` variable refs in the typed
   * prompt fields. The PREVIEW passes `{ refMap }` only into `computeNodePrompt`
   * (there is no `wired`/`override` in a preview, unlike the run).
   */
  readonly refMap: ReadonlyMap<string, string>
  /**
   * The reference lists the RUN will ship, in payload order — from
   * `resolveNodeInputs`. Only the Scene3D layout-scoping pass reads them, to
   * seat a clay reference on the `@video_N` / `@image_N` it will actually
   * occupy. Omitted (a caller that has not resolved inputs) → no scoping line
   * in the preview, which is the old behaviour rather than a guessed seat.
   */
  readonly inputs?: Scene3DScopingInputs
  /**
   * The negative prompt the run sends. Only the model's limit reads it: a
   * model that folds the negative into the prompt keeps less room for the
   * prompt itself (`effectiveVideoPromptCeiling`).
   */
  readonly negativePrompt?: string
  /**
   * Whether the run sends its frames together with reference images: a model
   * that makes such a run apart (Kling 3 Omni) has another limit for it.
   */
  readonly framesWithReferences?: boolean
}

/**
 * Resolve the unified `generate-video` node to the concrete i2v/t2v mode the RUN
 * dispatches it as (execute-node.ts ~1814), using the editor graph instead of
 * resolved run inputs: a wired START or END frame image → image-to-video, else
 * text-to-video. Reference-handle images (`imageReferences` / `videoReferences` /
 * `audioReferences`) are NOT frames — they feed the `{image:N}` body tokens — so
 * they never flip the mode, matching the run where they resolve to
 * `referenceImageUrls`/etc., not `startFrameUrl`. The Gemini Omni FAMILY's V2V mode
 * (gemini-omni-video + gemini-omni-flash) is the one provider-scoped exception
 * that routes a wired reference VIDEO to i2v, mirroring the run's gemini-scoped
 * override.
 *
 * `generate-video`'s only image-input handles are `startFrame`/`endFrame` (the
 * node defines no generic image target — references live on their own handles),
 * so an edge to either handle is the faithful editor-side equivalent of the run's
 * `inputs.startFrameUrl || inputs.endFrameUrl || inputs.imageUrl`. The
 * preview↔run parity test pins this against the real `executeNode` dispatch.
 */
function resolveGenerateVideoMode(
  node: WorkflowNode,
  edges: ReadonlyArray<WorkflowEdge>,
): "image-to-video" | "text-to-video" {
  const incoming = edges.filter((e) => e.target === node.id)
  const hasFrame = incoming.some(
    (e) => e.targetHandle === "startFrame" || e.targetHandle === "endFrame",
  )
  const provider = (node.data as { provider?: string }).provider
  const hasGeminiVideoRef =
    isGeminiOmniProvider(provider) &&
    incoming.some((e) => e.targetHandle === "videoReferences")
  return hasFrame || hasGeminiVideoRef ? "image-to-video" : "text-to-video"
}

/**
 * Reproduce the RUN's video-prompt TEXT composition EXACTLY for a single video
 * node, so the final-prompt PREVIEW matches what the run sends. Dispatches per
 * the node's EFFECTIVE type — the unified `generate-video` is resolved to its
 * concrete i2v/t2v mode first (see {@link resolveGenerateVideoMode}), exactly as
 * the run re-types it before dispatch; without this its `{image:N}` tokens would
 * ride through raw in the preview while the run shows the `@image_N` binding.
 * Returns ONLY the composed prompt string (negative-prompt routing is layered on
 * top by the caller via `applyVideoNegativePrompt`).
 *
 * Mirrors `execute-node.ts`'s per-type handlers (line ranges current as of this
 * commit — kept here for drift auditability):
 *   - `stripVideoImageTokens` inline at execute-node.ts:2150-2152
 *   - image-to-video handler ~2196-2435 (motion + cinematography merged into ONE
 *     list, then identity clause, then `resolveVideoPromptMentions`)
 *   - video-to-video handler ~2438-2505 (cinematography, identity, mentions)
 *   - text-to-video handler ~2508-2662 (cinematography, identity, mentions)
 *   - speech-to-video handler ~4274-4351 (cinematography, identity; NO mentions)
 *   - cinematic-avatar handler ~4459-4524 (cinematography, identity; NO mentions)
 *   - extend-video handler ~4607-4727 (cinematography, identity; NO mentions)
 *   - video-retake handler ~4730-4774 (cinematography, identity; NO mentions)
 *   - motion-transfer handler ~4527-4567 (NO folding — bare resolved prompt)
 *   - video-sfx handler ~4867-4884 (NO folding — bare resolved prompt)
 *
 * The exact joins (the hint list folded by `appendPromptHints`, the run's own
 * joiner: ", " between hints and ". " before them, a single space after a piece
 * that already ends a sentence; " " before the identity clause) and the i2v
 * motion-merge order (motion hint FIRST, then cinematography hints) are
 * load-bearing — they must match the run byte-for-byte.
 *
 * NOTE on the preview vs run delta: the run resolves the typed prompt with
 * `{ wired, override, refMap }`; the preview has no wired/override input, so it
 * passes `{ refMap }` only. For nodes whose prompt is purely user-typed (the
 * normal preview case) this is identical to the run.
 */
export function assembleVideoPrompt(nodeType: string, args: AssembleVideoPromptArgs): string {
  const { node, nodes, edges, refMap } = args
  const id = node.id
  const data = node.data as Record<string, unknown>

  // ── Effective dispatch type ──
  // The unified `generate-video` node has no handlers of its own here — the RUN
  // re-types it to image-to-video / text-to-video before composing (execute-node.ts
  // ~1814). Resolve the same effective mode so every per-mode branch below (token
  // strip/resolve, motion-vs-cinematography hint fold, @-mention) fires identically.
  // Every other type passes through unchanged. `node.type` (the REAL type) still
  // drives `appendWired` (APPEND_WIRED_CONSUMERS): those nodes append their wired prompt-handle.
  const effectiveType =
    nodeType === "generate-video" ? resolveGenerateVideoMode(node, edges) : nodeType

  // ── Base prompt: typed candidate fields resolved via refMap. generate-video
  // APPENDS the wired prompt-handle contribution (parity with execute-node's
  // appendWired); standalone t2v/i2v keep wired as a fallback (no append). The
  // candidate-field lists for generate-video and i2v/t2v are identical
  // (["prompt","motionPrompt"]), so computing on `effectiveType` reads the same
  // typed text the run does. ──
  const appendWired = APPEND_WIRED_CONSUMERS.has(node.type ?? "")
  const wired = appendWired
    ? collectWiredPromptContribution(node.id, nodes, edges, "prompt") || undefined
    : undefined
  let prompt: string | undefined = computeNodePrompt(effectiveType, data, { refMap, wired, appendWired })

  // ── motion-transfer / video-sfx: NO folding — bare resolved prompt ──
  if (effectiveType === "motion-transfer" || effectiveType === "video-sfx") {
    return prompt ?? ""
  }

  // ── {image:N} reference tokens (i2v / t2v / v2v) ──
  // DATA-DRIVEN off the catalog (no hardcoded provider list): a provider whose
  // model declares the `reference-image` capability RESOLVES the tokens into
  // `@image_N` bindings downstream (via resolveVideoPromptMentions → core →
  // resolveReferenceTokens), so leave them in the prompt. A provider with no
  // reference support keeps the legacy strip-to-bare-label (plain text to the
  // video API).
  // generate-video stores the unified picker's BASE model id; the RUN remaps it to
  // the chosen mode's concrete id (resolveVideoProviderForMode) before the i2v/t2v
  // handler's reference-image feature check, so split-id models (Grok/Wan) gate
  // refs by the right id. Mirror that remap here. Standalone i2v/t2v already store
  // a mode-specific id, so they pass through untouched (no behaviour change).
  // A Video to Video node that stores no model runs the default (Seedance 2.5 edit).
  const rawProvider = nodeType === "video-to-video" ? videoToVideoProviderOf(data.provider) : data.provider as string | undefined
  const provider =
    nodeType === "generate-video" && rawProvider
      ? resolveVideoProviderForMode(rawProvider, effectiveType as "image-to-video" | "text-to-video")
      : rawProvider
  const providerSupportsRefs = !!provider && hasFeature(provider, "reference-image")
  // A keyframes model seats no asset: its references are its frames.
  const keyframesModel = !!provider && hasFeature(provider, "keyframes")
  if (
    effectiveType === "image-to-video" ||
    effectiveType === "text-to-video" ||
    effectiveType === "video-to-video"
  ) {
    if (!providerSupportsRefs) prompt = stripVideoImageTokens(prompt)
  }

  // ── Hint folding ──
  // The node's own Motion setting first, then the cinematography hints, folded
  // into the body by `appendPromptHints`, as every video branch of
  // execute-node.ts does (a style's video wording ends a sentence, so the hint
  // after it follows a space, not ", "). The Motion setting follows the REAL
  // node type (`nodeType`): legacy image-to-video and Generate Video in either
  // mode carry it; t2v / v2v / s2v / cinematic-avatar / extend-video /
  // video-retake add cinematography hints only. Each hint carries its shorter
  // form, for the limit below.
  const hints: VideoPromptHint[] = []
  const ownMotion = ownMotionHint(nodeType, data)
  if (ownMotion) hints.push({ text: ownMotion })
  for (const h of collectCinematographyHintEntries(id, nodes, edges, { excludeCharacterElements: true, surface: "video" })) hints.push(h)

  // ── Identity-lock clause (joined with a single space) ──
  // Currently a no-op (`collectIdentityLockClause` returns "" — deprecated),
  // but mirror the run exactly so the preview stays faithful if it's revived.
  const identityClause = collectIdentityLockClause(id, nodes, edges)

  // ── Stored subject / cinematic direction / structured ids (P4b, P6) ──
  // The node's OWN subject + look ids, folded under the video verbosity policy.
  // Scoped to the i2v / t2v effective types — exactly the run branches that
  // fold them (`execute-node.ts`'s image-to-video and text-to-video handlers,
  // which is where the unified generate-video node is re-typed to). v2v / s2v /
  // cinematic-avatar / extend-video / video-retake fold nothing on the run
  // path, so folding here would make the preview overstate what they send.
  const foldsIds = effectiveType === "image-to-video" || effectiveType === "text-to-video"
  const direction = foldsIds ? readDirectionFields(data.direction) : undefined
  const structured = foldsIds ? readStructuredFields(data.structured) : undefined
  const subject = foldsIds ? readSubjectFields(data.subject) : undefined

  // ── What the run adds after the fold: @-mention resolution (i2v / t2v / v2v ONLY) ──
  const finish = mentionStep(effectiveType, provider, providerSupportsRefs, keyframesModel, args)

  // ── The model's limit, as the run reads it (i2v / t2v / v2v / extend-video) ──
  // Over it the fold shortens motion to its bare term before it drops a
  // clause, measured on the prompt the mention step hands the route.
  const seedanceEdit = effectiveType === "video-to-video" && isSeedanceVideoEditProvider(provider)
  const capProvider =
    effectiveType === "extend-video"
      ? extendVideoPromptProvider(rawProvider)
      : effectiveType === "image-to-video" || effectiveType === "text-to-video" || effectiveType === "video-to-video"
        ? provider
        : undefined
  const cap = videoPromptCeilingFor(capProvider, seedanceEdit ? undefined : args.negativePrompt, { referenceImages: countVideoReferencePictureWires(capProvider, edges, node.id, nodes), framesWithReferences: args.framesWithReferences })

  const folded = foldVideoPrompt({
    prompt,
    hints,
    ...(identityClause ? { identityClause } : {}),
    ...(direction !== undefined ? { direction } : {}),
    ...(structured !== undefined ? { structured } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(foldsIds
      ? {
          // Subject lane, as the run decides it: the i2v branch carries a start
          // frame (compact name), the t2v branch none (full description).
          subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: effectiveType === "image-to-video" }),
        }
      : {}),
    ...(cap !== undefined ? { cap, frame: finish } : {}),
  })
  return finish(folded) ?? ""
}

/**
 * The provider an Extend Video run's prompt is clamped for: a catalog or Grok
 * extend runs as the model its id names now (`canonicalVideoProvider`), the
 * KIE extends as stored, the node's default (EXTEND_VIDEO_DEFAULT_PROVIDER)
 * when none. The run (execute-node.ts) and the preview read the limit through here.
 */
export function extendVideoPromptProvider(provider: string | undefined): string {
  const runsAs = canonicalVideoProvider(provider || EXTEND_VIDEO_DEFAULT_PROVIDER)
  return isCatalogExtendProvider(runsAs) || isGrokExtendProvider(runsAs) ? runsAs : provider || EXTEND_VIDEO_DEFAULT_PROVIDER
}

/**
 * The step the run takes after the fold — @-mention resolution for i2v / t2v /
 * v2v (the Seedance edit lane wraps the prompt in its edit instruction first),
 * then the Scene3D still-scoping lines — as a pure function of the folded body,
 * so the fold can measure the prompt it produces. Every other type sends the
 * fold as is.
 */
function mentionStep(
  effectiveType: string,
  provider: string | undefined,
  providerSupportsRefs: boolean,
  keyframesModel: boolean,
  args: AssembleVideoPromptArgs,
): (body: string | undefined) => string | undefined {
  const { node, nodes, edges } = args
  const id = node.id
  const data = node.data as Record<string, unknown>
  if (
    effectiveType === "image-to-video" ||
    effectiveType === "text-to-video" ||
    effectiveType === "video-to-video"
  ) {
    // Positional reference counts the core resolves `{image:N}` / `{video:N}` /
    // `{audio:N}` body tokens against. Count by reference MODALITY via the shared
    // `referenceModalityForHandle` (single source of truth) so BOTH the legacy
    // `references`/`reference-videos`/`reference-audio` ids AND the canonical
    // `imageReferences`/`videoReferences`/`audioReferences` ids real generate-video
    // nodes wire are counted — matching the backend (payload-builder.ts
    // `countRefModalityEdges`) and the run path (execute-node.ts) so editor-preview
    // numbering matches the worker-payload order. Only meaningful for ref-capable
    // providers — for the rest the tokens were already stripped above, so pass
    // `undefined` (the core then falls back to its own merged-URL count).
    const countRefModality = (modality: ReferenceModality): number =>
      countRefModalityEdges(edges, id, modality)
    // ── Seedance EDIT lane (video-to-video only) ──
    // Seedance has no v2v endpoint: the node dispatches a text-to-video job in
    // edit shape with the SOURCE CLIP as reference video 1. The run
    // (execute-node.ts) and the orchestrator (payload-builder.ts) both wrap the
    // composed prompt in the edit instruction and then resolve mentions with
    // `videoRefCount: 1`, so the preview must do exactly the same — otherwise
    // the Final view shows a prompt the provider never receives. The early
    // return skips the Scene3D rail, which this lane does not carry.
    if (effectiveType === "video-to-video" && isSeedanceVideoEditProvider(provider)) {
      return (body) => resolveVideoPromptMentions(
        buildSeedanceVideoEditPrompt(body), id, nodes, edges,
        data.extraRefs as readonly ExtraRef[] | undefined,
        {
          referenceOrder: data.referenceOrder as readonly string[] | undefined,
          suppressedCanonicalCharacterIds: data.suppressedCanonicalCharacterIds as readonly string[] | undefined,
          imageRefCount: countRefModality("image"),
          videoRefCount: 1,
          audioRefCount: countRefModality("audio"),
        },
      ).prompt
    }
    // Scene3D layout references (a clay render on a reference rail): a scoping
    // caption per clip seat and a scoping line per still seat, from the same
    // doctrine the orchestrator applies (payload-builder.ts). Empty without
    // resolved inputs, so a caller that cannot seat a reference shows no line
    // rather than one on a guessed seat.
    const scene3D = args.inputs
      ? collectScene3DLayoutReferences(node, args.inputs, nodes, edges)
      : []
    return (body) => {
      const resolved = resolveVideoPromptMentions(
        body,
        id,
        nodes,
        edges,
        data.extraRefs as readonly ExtraRef[] | undefined,
        {
          referenceOrder: data.referenceOrder as readonly string[] | undefined,
          videoCaptions: scene3DLayoutVideoCaptions(scene3D, body),
          suppressedCanonicalCharacterIds: data.suppressedCanonicalCharacterIds as readonly string[] | undefined,
          // D5: assets number AFTER the leading image-refs (ordinalOffset = EDGE
          // count, FE↔BE parity) + wired entities attach — mirrors the orchestrator
          // (payload-builder.ts). Non-ref providers keep tokens stripped (handled
          // above) and attach no entities.
          ...(providerSupportsRefs
            // A keyframes model's wired assets add no image (a character keeps
            // its identity text) — the run's rule (payload-builder.ts).
            ? { ordinalOffset: countRefModality("image"), includeWiredEntities: !keyframesModel, assetsTakeNoSeat: keyframesModel }
            : {}),
          videoRefCount: providerSupportsRefs ? countRefModality("video") : undefined,
          audioRefCount: providerSupportsRefs ? countRefModality("audio") : undefined,
        },
      )
      // t2v's run falls back to the pre-resolution prompt when the resolver
      // returns undefined (`?? prompt`); i2v/v2v adopt the resolver output
      // directly. Use `?? body` uniformly — for i2v/v2v the resolver only
      // returns undefined when the input was already undefined, so the behaviour
      // is identical.
      return appendScene3DStillScopingLines(resolved.prompt ?? body, scene3D)
    }
  }
  return (body) => body
}
