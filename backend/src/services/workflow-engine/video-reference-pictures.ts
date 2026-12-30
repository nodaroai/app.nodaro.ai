/**
 * Which pictures the run of a video node sends beside those on its wires: what
 * its prompt mentions, its wired characters, places, objects and creatures, the
 * references its user added by hand, and the order its user put the wired ones
 * in. How they join them is `withAddedPictures` (@nodaro/render-rules).
 *
 * The run builds its payload with these (payload-builder.ts), and the estimate
 * of a model priced per picture counts with them
 * (ee/billing/minimax-h3-wired-pictures.ts): a picture the run sends is one the
 * estimate counts.
 */
import { resolveEffectiveSourceType, type ExtraRefInput } from "@nodaro/shared/entities"
import { hasFeature } from "@nodaro/shared/model-catalog"
import { referenceModalityForHandle } from "@nodaro/shared/workflow"
import { resolveVideoReferenceCore, type CharacterMeta } from "@nodaro/prompts/assembly"
import { backendHybridRoles } from "../../lib/reference-format.js"
import { picturesInHandOrder as inHandOrder, type WiredPicture } from "@nodaro/render-rules"

import { applyOrder, getNodeImageUrl, type SourceImageGraph } from "./source-image.js"
import type { SimpleEdge, SimpleNode } from "./types.js"
import { aliasRetiredMentionsOf, buildExtraRefCharacterContextLookup, collectCharacterElementInjections, expandWiredCharacterRefs } from "./wired-character-refs.js"

/**
 * Expand wired Assets-handle ENTITIES (location / object / creature-animal) into
 * auto-attach canonical reference rows — the video parity of the image side. Each
 * attaches a single canonical image (`sourceImageUrl`) + a generic reference
 * bullet so the entity participates in the unified `{image:N}` numbering (D5 —
 * unified-asset-references spec). Walks ALL incoming edges whose EFFECTIVE source
 * type is location/object/creature (the Assets handle). Characters keep their own
 * mention/canonical machinery (`expandWiredCharacterRefs`). Phase 1 deliberately
 * uses the RAW canonical image (no location smart-variant pick) so the FE preview
 * (`expandWiredEntityExtrasForVideo`) and the BE run produce byte-identical refs.
 * Shape kept minimal (`{ url, description }`) — these are auto-attach extras, not
 * mentionable refs.
 */
function expandWiredEntityExtraRefs(
  consumerNodeId: string,
  buildCtx: SourceImageGraph | undefined,
): Array<{ url: string; description: string }> {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: Array<{ url: string; description: string }> = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  for (const e of incoming) {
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
 * for unmentioned wired characters. Also emits directives + appends URLs for
 * user-attached extra references (the `extraRefs` field on node data).
 *
 * Mirrors `buildImagePrompt`'s Phase 0 mention pass + canonical fallback +
 * extras pass, but lives outside the image-specific assembly pipeline (which
 * appends style hints, routes negative prompts, filters refs by model
 * support, etc.) so it can be applied to video routes that have their own
 * payload shape.
 *
 * Per-character behavior contract (parity with image-side):
 *   - wired-character with at least one `@-mention` → contribute ONLY the
 *     mentioned variant URLs (no canonical auto-attach), prepend the
 *     mention-derived directive block.
 *   - wired-character with NO `@-mention` → contribute the canonical URL
 *     + a strong identity directive. Mirrors the pre-mention behavior.
 *
 * Returns the mutated prompt + the asset URLs to slot into the worker
 * payload. The caller decides where (i2v has both `imageUrl` and
 * `referenceImageUrls`; v2v has only `referenceImageUrl`; t2v has
 * `referenceImageUrls` only).
 */
export function resolveVideoPromptMentions(
  prompt: string | undefined,
  consumerNodeId: string,
  buildCtx: SourceImageGraph | undefined,
  extraRefs?: readonly ExtraRefInput[],
  opts?: {
    /** Stable-ID reorder — see `compute-injected-refs.ts`. */
    referenceOrder?: readonly string[]
    /** Character slugs whose canonical-fallback the user has hidden. */
    suppressedCanonicalCharacterIds?: readonly string[]
    /**
     * Positional reference-handle counts the core numbers `{image:N}` /
     * `{video:N}` / `{audio:N}` body tokens against (worker-payload order). Pure
     * pass-through to the shared core — supplied by the video call sites gated on
     * provider ref-capability (Task 4.1) so the orchestrator resolves in-range
     * tokens to `@image_N` and drops out-of-range/non-ref ones to the bare label.
     * When omitted the core falls back (image → its own merged-URL count,
     * video/audio → 0).
     */
    imageRefCount?: number
    videoRefCount?: number
    audioRefCount?: number
    /**
     * Plain image-refs (Image-Refs handle) that LEAD the unified `@image_N`
     * numbering (D5 image-refs-first). The core numbers assets after them and
     * returns them prepended to `additionalUrls`; the caller uses that directly
     * (no post-hoc merge). When supplied, the image token count is the full
     * merged length (so `imageRefCount` is ignored for the image modality).
     */
    leadingRefUrls?: readonly string[]
    /**
     * Number of leading image-refs the caller owns + merges itself (EDGE count,
     * for FE↔BE parity). The core offsets asset directive ordinals + the
     * `{image:N}` count by this much WITHOUT prepending URLs (the orchestrator/
     * canvas path; the route uses `leadingRefUrls` instead). Ignored when
     * `leadingRefUrls` is set.
     */
    ordinalOffset?: number
    /**
     * Attach wired Assets-handle entities (location canonical + object/creature)
     * as auto-attach extras in the unified numbering. Set by ref-capable video
     * callers; non-ref providers leave it false (no entity refs, legacy behaviour).
     */
    includeWiredEntities?: boolean
    /**
     * Captions for the video rail, INDEX-ALIGNED with `referenceVideoUrls` and
     * rendered by the core as `@video_N: <caption>.` — the seat an API caller
     * fills through `referenceVideoCaptions`. The DAG fills it for a Scene3D
     * clay render (`scene3DLayoutVideoCaptions`); pure pass-through otherwise.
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
  // unnamed character wired here (the editor's rule too).
  prompt = aliasRetiredMentionsOf(prompt, consumerNodeId, buildCtx)
  // ── BE-only expansion: wire upstream Character nodes → ConnectedReference[].
  // Canonical-suppression filtering lives in the shared core (single source of
  // truth) — pass the raw expansion + the suppressed set straight through. ──
  const wiredCharRefs = expandWiredCharacterRefs(consumerNodeId, buildCtx)
  // Wired Assets-handle entities (location canonical + object/creature) join the
  // unified {image:N} numbering as auto-attach extras (D5 — unified-asset-references).
  // Characters keep their mention/canonical path above; locations attach only their
  // CANONICAL image in Phase 1 (variants/refPhotos stay mention/image-side). Gated on
  // `includeWiredEntities` so the caller only attaches them for ref-capable providers
  // (non-ref providers keep their legacy no-entity behaviour).
  const wiredEntityExtras = opts?.includeWiredEntities
    ? expandWiredEntityExtraRefs(consumerNodeId, buildCtx)
    : []
  // BE-only lookup for an extra-ref's character metadata: the build-context edge
  // walk (`buildExtraRefCharacterContextLookup`) maps a character slug to its
  // `{ displayName, defaultUsageMode, canonicalDescription }`; adapt that to the
  // core's `CharacterMeta` shape (the FE supplies the same shape from
  // `nodes.find(...)`).
  const ctxLookup = buildExtraRefCharacterContextLookup(consumerNodeId, buildCtx)
  const lookupCharacterBySlug = (slug: string): CharacterMeta | undefined => {
    const ctx = ctxLookup(slug)
    if (!ctx) return undefined
    return {
      characterName: ctx.displayName,
      defaultUsageMode: ctx.defaultUsageMode,
      canonicalDescription: ctx.canonicalDescription ?? undefined,
      defaultRole: ctx.defaultRole,
      identityLock: ctx.identityLock,
    }
  }
  // First-sight character extras: surface the wired character's scene-composition
  // (held-prop / styling / text) as the extra's `elementInjection`, mirroring how
  // the mention/canonical paths derive `ConnectedReference.elementInjection` (via
  // `stampElementInjections`). Same map + "Inject Elements" off-switch as those
  // paths, so a first-sight extra whose slug has wired elements surfaces them in
  // the video hybrid output instead of silently dropping. The per-EXTRA
  // `identityLock` is still not populated (`ExtraRefInput` carries no lock
  // field) — the NODE's mapped lock reaches the extras via the
  // `lookupCharacterBySlug().identityLock` meta and the core's
  // `ex.identityLock ?? meta.identityLock` fallback (Character Node Role+Lock).
  const extraConsumer = (buildCtx?.nodes ?? []).find((n) => n.id === consumerNodeId)
  const extraElementInjections =
    (extraConsumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false
      ? new Map<string, string>()
      : collectCharacterElementInjections(consumerNodeId, buildCtx)
  // All mention / numbering / canonical-fallback / extras assembly lives in the
  // shared core — the single source of truth shared with the frontend resolver.
  return resolveVideoReferenceCore({
    prompt,
    wiredCharRefs,
    extraRefs: [
      ...(extraRefs?.map((ex) => ({
        // `{ref:<id>}` slot-map key — the same row id the canvas passes.
        id: ex.id,
        // BE `ExtraRefInput.url` is optional; the core skips falsy urls exactly as
        // the old BE body's `if (!ex.url) continue` did, so `?? ""` is a
        // behavior-preserving coercion into the core's required `url: string`.
        url: ex.url ?? "",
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
    leadingRefUrls: opts?.leadingRefUrls,
    ordinalOffset: opts?.ordinalOffset,
    imageRefCount: opts?.imageRefCount,
    videoRefCount: opts?.videoRefCount,
    audioRefCount: opts?.audioRefCount,
    videoCaptions: opts?.videoCaptions,
    assetsTakeNoSeat: opts?.assetsTakeNoSeat,
    // BE gate: same env determination as the image side (see reference-format.ts).
    // default false = legacy block (dark in prod); flips in lockstep with image.
    hybridRoles: backendHybridRoles(),
  })
}

/** Source-node types accepted as reference images by image-to-video and
 * text-to-video. Mirrors the frontend `connectedRefImages` filter in
 * `video-configs.tsx` so the orchestrator's reorder picks up exactly the
 * upstreams the user reordered in the config panel. */
const VIDEO_REF_IMAGE_SOURCE_TYPES = new Set([
  "generate-image",
  "upload-image",
  "character",
  "object",
  "creature",
  "location",
  "edit-image",
  "image-to-image",
  "scene",
  // extract-frame outputs a still image — must be reorderable alongside
  // other image producers when wired into generate-video.imageReferences
  // (mirrors the frontend IMAGE_PRODUCER_TYPES which already includes it).
  "extract-frame",
])

/** Re-derive `referenceImageUrls` from the workflow graph in user-defined
 * order. Walks the consumer node's incoming edges (filtered by `edgeFilter`
 * to a specific `targetHandle` or accepted source types), then sorts the
 * resulting source nodes by `order` (IDs not in `order` go to the end), and
 * finally pulls each source's image URL via `getNodeImageUrl`. Used by
 * image-to-video / text-to-video so the positional Image-N letters in the
 * assembled prompt respect the user's drag-to-reorder list in
 * `connectedRefImageOrder`.
 *
 * Returns `undefined` when the order array is empty (caller should keep the
 * original `resolvedInputs.referenceImageUrls` in that case to avoid extra
 * work). */
function applyOrderToReferenceUrls(
  consumerNodeId: string,
  order: readonly string[] | undefined,
  buildCtx: SourceImageGraph | undefined,
  edgeFilter: (edge: SimpleEdge, sourceNode: SimpleNode) => boolean,
): string[] | undefined {
  if (!order?.length) return undefined
  if (!buildCtx) return undefined
  const allNodes = buildCtx.nodes ?? []
  const allEdges = buildCtx.edges ?? []
  const states = buildCtx.nodeStates ?? {}
  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
  const matchedSources: SimpleNode[] = []
  const seenSrcIds = new Set<string>()
  for (const e of allEdges) {
    if (e.target !== consumerNodeId) continue
    const src = nodeById.get(e.source)
    if (!src) continue
    if (!edgeFilter(e, src)) continue
    if (seenSrcIds.has(src.id)) continue
    seenSrcIds.add(src.id)
    matchedSources.push(src)
  }
  if (matchedSources.length === 0) return undefined
  const ordered = applyOrder(matchedSources, order)
  const orderedUrls = ordered
    .map((n) => getNodeImageUrl(n, states))
    .filter((u): u is string => !!u)
  return orderedUrls.length > 0 ? orderedUrls : undefined
}

/**
 * The wired reference pictures of a video node in the order its user put them in.
 * `wired` is what the wires brought this run (`ResolvedInputs.wiredPictures`): all
 * pictures of a node move together. Without it, for a figure given before a run, one
 * for each node they come from (the picture that node shows). Undefined with no
 * order set, and when no picture is wired there: the run then sends what the wires
 * bring.
 *
 * Generate Video and Image to Video sort their Image References, never a frame.
 * Text to Video has no frame, so it sorts a picture on any of its inputs — but
 * on a `keyframes` model, whose Image References are its in-between frames.
 */
export function picturesInHandOrder(node: SimpleNode, provider: string, graph: SourceImageGraph | undefined, wired?: readonly WiredPicture[]): string[] | undefined {
  const { id, type, data } = node
  const onReferences = (edge: { readonly targetHandle?: string | null }) => referenceModalityForHandle(edge.targetHandle) === "image"
  const order = (type === "generate-video" ? data.referenceImageOrder : data.connectedRefImageOrder) as string[] | undefined
  if (wired && order?.length) {
    const sorted = type === "text-to-video" && !hasFeature(provider, "keyframes")
      ? wired
      : wired.filter((picture) => onReferences(picture) || (type === "generate-video" && picture.targetHandle === "reference-images"))
    return sorted.length > 0 ? [...new Set(inHandOrder(sorted, order))] : undefined
  }
  if (type === "generate-video") {
    return applyOrderToReferenceUrls(id, order, graph, (e) => onReferences(e) || e.targetHandle === "reference-images")
  }
  const anyInput = type === "text-to-video" && !hasFeature(provider, "keyframes")
  return applyOrderToReferenceUrls(id, order, graph, anyInput ? (_e, source) => VIDEO_REF_IMAGE_SOURCE_TYPES.has(source.type) : onReferences)
}
