import type { z } from "zod"
import { SceneNodeDataSchema, ShotSpecSchema } from "@nodaro/shared/pipeline"

/**
 * Shortens the descriptions of a scene plan that run past their schema's
 * length, so a plan that is right in every other way is not thrown away for a
 * sentence too many. The limits are read from the published schema, by rule:
 * every text field of a scene or a shot that has a maximum.
 *
 * `dialogue_line` is never shortened: it is spoken word for word, and a cut
 * would take words out of the film. A line over its limit still fails the plan.
 */
const SPOKEN_KEYS: ReadonlySet<string> = new Set(["dialogue_line"])

type Def = { innerType?: z.ZodType }

/** The longest text `schema` takes, under its default / nullable / optional wrappers; null when it has no such limit. */
function maxLengthOf(schema: z.ZodType): number | null {
  let cur = schema
  for (let inner = (cur as unknown as { def: Def }).def.innerType; inner; inner = (cur as unknown as { def: Def }).def.innerType) cur = inner
  const { type, maxLength } = cur as unknown as { type?: string; maxLength?: number | null }
  return type === "string" && typeof maxLength === "number" && Number.isFinite(maxLength) ? maxLength : null
}

function capsOf(shape: Record<string, z.ZodType>): ReadonlyArray<readonly [string, number]> {
  return Object.entries(shape).flatMap(([key, field]) => {
    const max = SPOKEN_KEYS.has(key) ? null : maxLengthOf(field)
    return max === null ? [] : [[key, max] as const]
  })
}

const SHOT_CAPS = capsOf(ShotSpecSchema.shape)
const SCENE_CAPS = capsOf(SceneNodeDataSchema.shape)

/**
 * `text` in at most `max` characters: whole sentences when they fill at least
 * half of it, else whole words. No ellipsis: the text is an instruction to an
 * image or video model, which would read the mark as part of it.
 */
export function fitText(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max)
  const sentence = Math.max(...[...head.matchAll(/[.!?](?=\s)/g)].map((m) => m.index + 1), 0)
  if (sentence >= max / 2) return head.slice(0, sentence)
  // A word that ends exactly at the limit is whole.
  const space = /\s/.test(text[max]!) ? max : head.search(/\s\S*$/)
  const words = space > 0 ? head.slice(0, space) : head.replace(/[\uD800-\uDBFF]$/, "")
  return words.replace(/[\s,;:–—-]+$/, "")
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v)

function fitFields(obj: Obj, caps: ReadonlyArray<readonly [string, number]>): Obj {
  const cut = caps.flatMap(([key, max]) => {
    const value = obj[key]
    return typeof value === "string" && value.length > max ? [[key, fitText(value, max)] as const] : []
  })
  return cut.length ? { ...obj, ...Object.fromEntries(cut) } : obj
}

/** The model's raw plan with every over-long description shortened. Anything else, and a value that is no plan, is returned as it came. */
export function fitPlanTexts(raw: unknown): unknown {
  if (!isObj(raw)) return raw
  const scene = fitFields(raw, SCENE_CAPS)
  return Array.isArray(scene.shots)
    ? { ...scene, shots: scene.shots.map((shot) => (isObj(shot) ? fitFields(shot, SHOT_CAPS) : shot)) }
    : scene
}
