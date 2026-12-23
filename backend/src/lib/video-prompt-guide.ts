import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { imageMentionSlug } from "@nodaro/shared/entities"
import { z } from "zod"

type Slot = VideoAnalysisResult["slots"][number]
type Scene = VideoAnalysisResult["scenes"][number]
export type ReferenceCategory = "character" | "location" | "object"

const DEFAULT_LOOK = "default"
const PLACEHOLDER = /(?<![\w@])@((character|location|object)_([1-9]\d*)(?:_look_[1-9]\d*)?)(?!\w)/g
const NAME_LENGTH = 48
// The shape a mention needs in Create Video (`@nodaro/shared` mention grammar).
const USABLE_NAME = /^[a-z][a-z0-9-]*$/

/** One state of one entity in the selected shots. The first state seen is its base. */
interface KeyEntry {
  placeholder: string
  category: ReferenceCategory
  slotId: string
  look: string
  base?: string
  shots: number[]
}

/** Where a finished passage plays on the output timeline. */
export interface GuideSegment { startMs: number; endMs: number; text: string }

export interface PromptReference {
  /** Written `@token` in the prompts. */
  token: string
  name: string
  category: ReferenceCategory
  /** The token this is another look of. Make its picture from that one. */
  base?: string
  description: string
  /** Zero-based indexes into `clips`. */
  clips: number[]
  /** Output timeline, in milliseconds. */
  spans: [number, number][]
  /** The analysed entity (and non-default look) this stands for. */
  source?: { slotId: string; variationId?: string }
}

export const slotCategory = (slot: Pick<Slot, "source">): ReferenceCategory =>
  slot.source === "wired-location" ? "location" : slot.source === "wired-object" ? "object" : "character"

function lookOf(slot: Slot, scene: Scene | undefined) {
  const bound = scene?.slotVariations?.[slot.slotId]
  return bound && slot.variations?.some(v => v.variationId === bound) ? bound : DEFAULT_LOOK
}

/**
 * The people, places and things the prompts refer to by name, one entry per
 * look. Code owns which entities and looks exist and what links them. The
 * writer uses fixed placeholders and supplies each name and description, since
 * the user's edits can change both. The names replace the placeholders last,
 * so a clash or an unusable name never needs another model pass.
 */
export function referenceGuide(slots: Slot[], scenes: (Scene | undefined)[], selected: readonly ReferenceCategory[]) {
  const bySlot = new Map(slots.map(s => [s.slotId, s]))
  const counts: Record<ReferenceCategory, number> = { character: 0, location: 0, object: 0 }
  const states = new Map<string, KeyEntry[]>()
  for (const [i, scene] of scenes.entries()) {
    for (const id of new Set(scene?.slotRefs ?? [])) {
      const slot = bySlot.get(id)
      if (!slot || !selected.includes(slotCategory(slot))) continue
      const category = slotCategory(slot)
      const look = lookOf(slot, scene)
      const known = states.get(id) ?? []
      let entry = known.find(e => e.look === look)
      if (!entry) {
        const base = known[0]?.placeholder
        const placeholder = base ? `${base}_look_${known.length + 1}` : `${category}_${++counts[category]}`
        entry = { placeholder, category, slotId: id, look, base, shots: [] }
        states.set(id, [...known, entry])
      }
      entry.shots.push(i + 1)
    }
  }
  const entries = [...states.values()].flat()
  const known = new Map(entries.map(e => [e.placeholder, e]))

  function placeholderAt(slotId: string, shot: number) {
    return states.get(slotId)?.find(e => e.shots.includes(shot))?.placeholder
  }

  /** What the writer is told about each entry. Data only: labels are free text. */
  const key = entries.map(({ placeholder, category, slotId, look, base, shots }) => {
    const slot = bySlot.get(slotId)!
    const variation = slot.variations?.find(v => v.variationId === look)
    const items = slots.filter(s => s.owner?.slotId === slotId && shots.some(n => scenes[n - 1]?.slotRefs?.includes(s.slotId)))
    return {
      token: "@" + placeholder, category, shots, label: slot.label, look: variation?.label,
      description: variation?.description ?? slot.description, sameAs: base && "@" + base,
      items: items.length ? items.map(s => ({ relation: s.owner!.relation, label: s.label, description: s.description,
        token: states.has(s.slotId) ? "@" + states.get(s.slotId)![0]!.placeholder : undefined })) : undefined,
    }
  })

  const shape = { references: z.array(z.object({
    token: z.string().trim().min(1), name: z.string().trim().min(1), description: z.string().trim().min(1),
  })) }

  /** Name every placeholder used, or say what the writer has to repair. */
  function finish<C extends { prompt: string }>(clips: C[], written: { token: string; name: string; description: string }[], segments: GuideSegment[]):
    { problem: string } | { clips: C[]; references: PromptReference[] } {
    const used = new Set(clips.flatMap(c => Array.from(c.prompt.matchAll(PLACEHOLDER), m => m[1]!)))
    for (const token of used) {
      const [category, number, look] = token.split("_") as [ReferenceCategory, string, string?]
      // An entity the analysis never listed can take the next number.
      if (!known.has(token) && (look || !selected.includes(category) || Number(number) <= counts[category])) {
        return { problem: `@${token} is not in referenceKey. Use its exact tokens, only for the selected categories.` }
      }
    }
    // A look is made from its base, so the base is listed even if an edit removed it.
    const needed = [...entries.map(e => e.placeholder), ...[...used].filter(t => !known.has(t))]
      .filter(t => used.has(t) || entries.some(e => e.base === t && used.has(e.placeholder)))
    const rows = new Map<string, (typeof written)[number]>()
    for (const row of written) {
      const token = row.token.replace(/^@/, "")
      if (rows.has(token)) return { problem: `List @${token} once in references.` }
      rows.set(token, row)
    }
    const missing = needed.filter(t => !rows.has(t))
    if (missing.length) return { problem: `Add to references: ${missing.map(t => "@" + t).join(", ")}.` }
    const loose = needed.filter(t => rows.get(t)!.description.match(PLACEHOLDER))
    if (loose.length) return { problem: `Describe ${loose.map(t => "@" + t).join(", ")} in words, without tokens.` }

    const names = new Map<string, string>()
    const taken = new Set<string>()
    for (const token of needed) {
      const slug = imageMentionSlug(rows.get(token)!.name).slice(0, NAME_LENGTH).replace(/-+$/, "")
      const wanted = USABLE_NAME.test(slug) ? slug : token.replace(/_/g, "-")
      let name = wanted
      // Letters, never digits: a number after a name can read as a picture's position.
      for (let i = 1; taken.has(name); i++) name = wanted + "-" + String.fromCharCode(97 + (i % 26)).repeat(Math.floor(i / 26) + 1)
      taken.add(name)
      names.set(token, name)
    }
    const references = needed.map((token): PromptReference => {
      const entry = known.get(token)
      const uses = (text: string) => Array.from(text.matchAll(PLACEHOLDER)).some(m => m[1] === token)
      const spans: [number, number][] = []
      for (const { startMs, endMs, text } of segments) {
        if (!uses(text)) continue
        const last = spans.at(-1)
        if (last && last[1] === startMs) last[1] = endMs
        else spans.push([startMs, endMs])
      }
      return {
        token: names.get(token)!, name: rows.get(token)!.name,
        category: entry?.category ?? token.split("_")[0] as ReferenceCategory,
        ...(entry?.base ? { base: names.get(entry.base)! } : {}),
        description: rows.get(token)!.description,
        clips: clips.flatMap((c, i) => uses(c.prompt) ? [i] : []), spans,
        ...(entry ? { source: { slotId: entry.slotId, ...(entry.look === DEFAULT_LOOK ? {} : { variationId: entry.look }) } } : {}),
      }
    })
    return { references, clips: clips.map(c => ({ ...c,
      prompt: c.prompt.replace(PLACEHOLDER, (whole, token: string) => names.has(token) ? "@" + names.get(token) : whole) })) }
  }

  return { key, shape, finish, placeholderAt }
}

export type ReferenceGuide = ReturnType<typeof referenceGuide>
type Written = { token: string; name: string; description: string }[]

/** The last step of a writer's schema: name the references, or ask for a repair. */
export function withGuide<C extends { endMs: number; prompt: string }>(guide: ReferenceGuide | undefined, clips: C[],
  written: unknown, segments: GuideSegment[], fail: (message: string) => never): { clips: C[]; references?: PromptReference[] } {
  if (!guide) return { clips }
  const result = guide.finish(clips, (written ?? []) as Written, segments)
  return "problem" in result ? fail(result.problem) : result
}

/** The plain `{ clips }` writer (no recorded beats to assemble) with a guide beside it. */
export function guidedClips(guide: ReferenceGuide, target: { endMs: number; maxSeconds: number },
  fits: (value: unknown, target: { endMs: number; maxSeconds: number }) => boolean) {
  return z.object({ ...guide.shape, clips: z.array(z.object({ endMs: z.number().int(), prompt: z.string().trim().min(1) })).min(1) })
    .transform(({ clips, references }, ctx) => {
      const fail = (message: string) => {
        ctx.addIssue({ code: "custom", message })
        return z.NEVER
      }
      if (!fits({ clips }, target)) {
        return fail(`Return nonempty prompts in order, each at most ${target.maxSeconds}s, ending exactly at ${target.endMs}ms. Use one clip if it fits.`)
      }
      return withGuide(guide, clips, references, clips.map((c, i) => ({
        startMs: clips[i - 1]?.endMs ?? 0, endMs: c.endMs, text: c.prompt,
      })), fail)
    })
}
