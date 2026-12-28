/**
 * The characters wired into a node as references: each one's portrait and named
 * variants, by the name its mentions use, with what is wired into the character
 * itself; and the references a node's user added by hand (`extraRefs`).
 */
import {
  aliasRetiredCharacterMentions,
  characterMentionableAssetArrays,
  characterMentionSlug,
  entityImageUrl,
  resolveEffectiveSourceType,
  wiredCharacterKey,
  wiredCharacterNamesOf,
  type ExtraRefCharacterContext,
  type ExtraRefInput,
} from "@nodaro/shared/entities"
import { extractCharacterLoraFields } from "@nodaro/shared/models"
import type { ConnectedReference } from "@nodaro/shared/types"
import { characterLockToRefLock } from "@nodaro/prompts/doctrine"
import { getParameterPromptHint } from "@nodaro/prompts/picker-catalogs"
import type { SourceImageGraph } from "./source-image.js"

/** Expand wired upstream Character nodes into canonical + per-variant refs. */
export function expandWiredCharacterRefs(
  consumerNodeId: string,
  buildCtx: SourceImageGraph | undefined,
): ConnectedReference[] {
  if (!buildCtx?.nodes || !buildCtx.edges) return []
  const out: ConnectedReference[] = []
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  const incoming = buildCtx.edges.filter((e) => e.target === consumerNodeId)
  // The ONE naming the editor's Run and panels read too: a node keeps its own
  // name, and each unnamed node is its own "Character N".
  const names = wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges)
  for (const e of incoming) {
    const upstream = nodeById.get(e.source)
    // The entity `image` handle is a PLAIN image, not an identity ref
    // (resolveEffectiveSourceType maps it to "upload-image"). The portrait still
    // routes as a plain reference via resolvedInputs.referenceImageUrls.
    if (!upstream || resolveEffectiveSourceType(upstream.type, e.sourceHandle) !== "character") continue
    const charData = upstream.data
    const named = names.get(upstream.id)
    if (!named?.slug) continue // a typed name with no letter or digit — nothing to @-mention or canonical-fold in the core
    const charName = named.name
    const characterSlug = named.slug

    const description = charData.description as string | undefined
    const canonicalDescription =
      (charData.canonicalDescription as string | null | undefined) ?? null
    // Propagate the character node's default usage mode into every entry —
    // `resolveCharacterMentions` reads this as the fallback when a per-mention
    // slug omits its own `:mode` override. The cast is defensive — the JSON
    // saved by the canvas already constrains this field to a `UsageMode`
    // literal, but `SimpleNode.data` is a structural `Record<string, unknown>`
    // so we narrow at the boundary. Invalid values trip the resolver into
    // returning the global `DEFAULT_USAGE_MODE`, so the failure mode is safe.
    const defaultUsageMode = charData.defaultUsageMode as
      | ConnectedReference["defaultUsageMode"]
      | undefined
    // Node-default role + mapped identity-lock (Character Node Role+Lock) —
    // read by the hybrid resolvers; inert in legacy. Same boundary-narrowing
    // rationale as `defaultUsageMode` above.
    const defaultRole = charData.defaultRole as string | undefined
    const identityLock = characterLockToRefLock(
      charData.identityLock as "off" | "soft" | "strict" | undefined,
    )
    // LoRA training fields — character-level (same across all variants).
    // Shared helper keeps backend + frontend `expand*Refs` in lockstep.
    const loraFields = extractCharacterLoraFields(
      charData as { loraReplicateVersion?: string | null; loraTriggerWord?: string | null; loraTrainingStatus?: string | null },
    )
    // The portrait IS the node's output (`entityImageUrl`, the editor's rule
    // too): the one image the character sends, never a second beside it.
    const canonicalUrl = entityImageUrl(charData)
    if (canonicalUrl) {
      out.push({
        id: `char_${upstream.id}`,
        defaultName: charName,
        source: "wired-character",
        description,
        url: canonicalUrl,
        characterSlug,
        variantSlug: undefined,
        characterCanonicalDescription: canonicalDescription,
        variantDescription: null,
        variantDisplayName: "canonical",
        defaultUsageMode,
        defaultRole,
        identityLock,
        ...loraFields,
      })
    }

    // All {name,url}[] variant buckets (incl. wardrobe + detail close-ups) —
    // single source of truth shared with the frontend expansion sites.
    const assetArrays = characterMentionableAssetArrays(charData as unknown as Record<string, unknown>)
    for (const [arrayName, items] of Object.entries(assetArrays)) {
      for (const item of items) {
        if (!item?.url) continue
        const variantSlug = characterMentionSlug(item.name ?? "")
        if (!variantSlug) continue
        out.push({
          id: `char_${upstream.id}_${arrayName}_${variantSlug}`,
          defaultName: `${charName} / ${item.name}`,
          source: "wired-character",
          description,
          url: item.url,
          characterSlug,
          variantSlug,
          characterCanonicalDescription: canonicalDescription,
          variantDescription: null,
          variantDisplayName: item.name,
          defaultUsageMode,
          defaultRole,
          identityLock,
          ...loraFields,
        })
      }
    }
  }
  // Stamp each wired character's Assets/Prompt picker elements onto its ref so
  // the shared builder weaves them into the character's identity bullet
  // downstream — covers every caller (generate-image / image-to-image /
  // modify-image / video via resolveVideoPromptMentions).
  return stampElementInjections(out, consumerNodeId, buildCtx)
}

/**
 * Map of `characterSlug → resolved element-injection fragment` for every
 * Character node wired into `consumerNodeId`. Picker-only (held-prop / styling /
 * camera, via `getParameterPromptHint`) — byte-matching the frontend held-prop case.
 * (Text producers wired to a character are a known FE-only single-node behavior;
 * backend text parity in workflow runs is a follow-up — `getParameterPromptHint`
 * returns "" for them.)
 *
 * REPLACES the old flat `collectCinematographyHints` character fold, which
 * appended the fragment to the prompt BODY (the global tail). Routing it through
 * the per-character ref lets the shared builder place it INSIDE the bullet.
 * Deduped per character node; merges when two nodes share a typed name (the
 * same character), never two unnamed nodes (each is its own "Character N").
 */
export function collectCharacterElementInjections(
  consumerNodeId: string,
  ctx: SourceImageGraph | undefined,
): Map<string, string> {
  const nodes = ctx?.nodes ?? []
  const edges = ctx?.edges ?? []
  const bySlug = new Map<string, string>()
  const seen = new Set<string>()
  const names = wiredCharacterNamesOf(consumerNodeId, nodes, edges)
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    const charNode = nodes.find((n) => n.id === edge.source)
    if (!charNode || charNode.type !== "character" || seen.has(charNode.id)) continue
    seen.add(charNode.id)
    const frags: string[] = []
    const elemEdges = edges
      .filter((ce) => ce.target === charNode.id && (ce.targetHandle === "assets" || ce.targetHandle === "in"))
      .sort((a, b) => a.source.localeCompare(b.source))
    for (const ce of elemEdges) {
      const elemNode = nodes.find((nd) => nd.id === ce.source)
      if (!elemNode) continue
      const hint = getParameterPromptHint(elemNode)
      if (hint && hint.trim()) frags.push(hint.trim())
    }
    if (frags.length === 0) continue
    // Filed under the character's wired slug, so it stamps onto that
    // character's bullet; never merged into another unnamed node's.
    const slug = wiredCharacterKey(names, charNode.id, charNode.data)
    const joined = frags.join(", ")
    const prev = bySlug.get(slug)
    bySlug.set(slug, prev ? `${prev}, ${joined}` : joined)
  }
  return bySlug
}

/**
 * Stamp `elementInjection` onto every character `ConnectedReference` whose slug
 * has wired elements (see {@link collectCharacterElementInjections}). Non-
 * character refs and characters with no wired elements pass through unchanged.
 * Mirror of the frontend `stampElementInjections` in node-input-resolver.ts.
 */
function stampElementInjections(
  refs: ConnectedReference[],
  consumerNodeId: string,
  ctx: SourceImageGraph | undefined,
): ConnectedReference[] {
  // "Inject Elements" off switch — mirror of the FE gate in node-input-resolver.ts.
  // Default ON: only an explicit `injectElements === false` on the CONSUMER node
  // skips character-element stamping for this consumer.
  const consumer = (ctx?.nodes ?? []).find((n) => n.id === consumerNodeId)
  if ((consumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false) return refs
  const bySlug = collectCharacterElementInjections(consumerNodeId, ctx)
  if (bySlug.size === 0) return refs
  return refs.map((r) => {
    const inj = r.characterSlug ? bySlug.get(r.characterSlug) : undefined
    return inj ? { ...r, elementInjection: inj } : r
  })
}

/**
 * Build a `slug → ExtraRefCharacterContext` lookup for character-sourced
 * extras. Mirrors the frontend `buildExtraRefCharacterContextLookup` in
 * `execute-node.ts`. Used by the extras directive emission below + by
 * `expandExtraRefsToConnectedReferences` so character-sourced extras inherit
 * `defaultUsageMode` and `canonicalDescription` from the upstream node.
 */
export function buildExtraRefCharacterContextLookup(
  consumerNodeId: string,
  buildCtx: SourceImageGraph | undefined,
): (slug: string) => ExtraRefCharacterContext | undefined {
  if (!buildCtx?.nodes || !buildCtx.edges) return () => undefined
  const bySlug = new Map<string, ExtraRefCharacterContext>()
  const nodeById = new Map(buildCtx.nodes.map((n) => [n.id, n] as const))
  // The wired characters, named as everywhere else (wiredCharacterNamesOf).
  for (const [id, named] of wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges)) {
    const upstream = nodeById.get(id)
    if (!upstream) continue
    const charData = upstream.data
    const charName = named.name
    const slug = named.slug
    if (!slug) continue
    if (!bySlug.has(slug)) {
      bySlug.set(slug, {
        defaultUsageMode: charData.defaultUsageMode as ExtraRefCharacterContext["defaultUsageMode"],
        canonicalDescription: (charData.canonicalDescription as string | null | undefined) ?? null,
        displayName: charName,
        defaultRole: charData.defaultRole as string | undefined,
        identityLock: characterLockToRefLock(
          charData.identityLock as "off" | "soft" | "strict" | undefined,
        ),
      })
    }
  }
  return (slug) => bySlug.get(slug)
}

/** Read the `extraRefs` field from a SimpleNode's `data`, returning a typed
 *  array (cast at the boundary — the JSON schema isn't enforced server-side
 *  but the frontend type's interface is structural). */
export function readExtraRefs(data: Record<string, unknown>): readonly ExtraRefInput[] | undefined {
  const raw = data.extraRefs
  if (!Array.isArray(raw)) return undefined
  return raw as readonly ExtraRefInput[]
}

/**
 * Read an unknown field from `data` as `readonly string[]`, returning
 * undefined when the field is missing or not a (non-empty) string array.
 *
 * Used for `referenceOrder` + `suppressedCanonicalCharacterIds` — both
 * additive fields the consumer node may or may not have set. The shared
 * `buildImagePrompt` already treats `[]` and `undefined` identically (no-op
 * contract), so returning undefined for either case is safe.
 */
export function readStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: string[] = []
  for (const v of value) {
    if (typeof v === "string" && v.length > 0) out.push(v)
  }
  return out.length > 0 ? out : undefined
}

/** {@link aliasRetiredCharacterMentions} over the Character nodes wired into `consumerNodeId`. */
export function aliasRetiredMentionsOf<T extends string | undefined>(
  prompt: T,
  consumerNodeId: string,
  buildCtx: SourceImageGraph | undefined,
): T {
  if (!buildCtx?.nodes || !buildCtx.edges) return prompt
  return aliasRetiredCharacterMentions(prompt, wiredCharacterNamesOf(consumerNodeId, buildCtx.nodes, buildCtx.edges))
}
