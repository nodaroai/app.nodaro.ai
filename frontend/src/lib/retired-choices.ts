import {
  retiredVeoExtendTierNotice,
  retiredVeoExtendTierOf,
  retiredVideoProviderNotice,
  type RetiredChoiceField,
  type RetiredModelNotice,
} from "@nodaro/shared/models"

/**
 * WHAT A NODE WAS SAVED ON, WHERE THAT CHOICE IS RETIRED (decided 2026-12-14).
 *
 * A node saved on a retired video model (`RETIRED_VIDEO_PROVIDERS`) loads on the
 * model it runs as. The node keeps the retired value it was saved with, by the
 * field that held it, in its own data: `__retiredChoices`, e.g.
 * `{ provider: "veo3.1" }`. The note under its model (`RetiredModelNote`) reads
 * it, so the note lasts through a save and a reload, on another device, in a
 * collaborator's copy and through a remote change, until one of exactly two
 * things clears it: a person's pick in that field on that node (any pick, the
 * model it already runs included: {@link withPickedChoice}), or the note's own
 * close button ({@link forgetRetiredChoice}).
 *
 * A VEO Extend node saved on a retired tier (`model: "fast"` or `"quality"`,
 * `RETIRED_VEO_EXTEND_TIERS`; decided 2026-12-15) loads on Lite and remembers the
 * tier the same way, `{ model: "fast" }`. VEO Extend has no tier to pick, so its
 * note goes by its close button alone; a pick of another model hides it (the
 * node no longer runs VEO Extend's tier) and leaves the memory.
 *
 * The writes that forget take any field name (a quick-config control names its
 * own): a field the node remembers nothing in writes nothing.
 *
 * Display memory only. Nothing that runs or is charged reads it: every payload,
 * price, estimate and quote is built from named fields. A node preset never
 * captures it (`PRESET_EXCLUDED_KEYS`), publishing a UGC set drops it (no
 * settings list names it), the public view link drops it (a `__` key), and a
 * copy of the node keeps it (it was made from a node saved on that model).
 *
 * Written by the load ({@link rememberRetiredChoices}) on the graph as stored,
 * before any migration replaces the value; stored by the first ordinary save,
 * as the replaced value is. A stored value that is not this shape (an import, an
 * agent's write) says nothing and is left as it is.
 */
export const RETIRED_CHOICES_KEY = "__retiredChoices"

/** The retired value a node was saved with, by the field that held it. */
export type RetiredChoices = Readonly<Partial<Record<RetiredChoiceField, string>>>

type Data = Readonly<Record<string, unknown>>

const isPlainObject = (value: unknown): value is Data =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The node's stored memory when it is an object, else undefined (absent, or a value of another shape). */
function heldChoices(data: unknown): Data | undefined {
  if (!isPlainObject(data)) return undefined
  const held = data[RETIRED_CHOICES_KEY]
  return isPlainObject(held) ? held : undefined
}

/** The retired value a node was saved with in `field`; undefined when it holds none, or holds something that is not a value. */
export function retiredChoiceOf(data: unknown, field: RetiredChoiceField): string | undefined {
  const held = heldChoices(data)
  if (!held || !Object.hasOwn(held, field)) return undefined
  const value = held[field]
  return typeof value === "string" ? value : undefined
}

/**
 * Each field's retired values and what they run as. A field joins with its own
 * resolver over the shared notice (`retiredChoiceNotice`), never a sentence of
 * its own.
 */
const NOTICE_OF: Readonly<Record<RetiredChoiceField, (retired: string) => RetiredModelNotice | undefined>> = {
  provider: retiredVideoProviderNotice,
  model: retiredVeoExtendTierNotice,
}

/** An Extend Video node on VEO Extend: the one node whose `model` is a tier (VEO Extend's). */
export function isVeoExtendNode(type: unknown, data: unknown): data is Data {
  return type === "extend-video" && isPlainObject(data) && data.provider === "veo-extend"
}

/**
 * The retired values a stored node names, by field: a retired video model id in
 * `provider`, and on a VEO Extend node a retired tier in `model` (as stored, any
 * letter case).
 */
function retiredValuesNamed(type: unknown, data: Data): Partial<Record<RetiredChoiceField, string>> {
  const named: Partial<Record<RetiredChoiceField, string>> = {}
  const provider = data.provider
  // Read by the notice, not by "the id changes on load": an id kept only as another spelling of a live model
  // (`kling-4-5-preview-i2i`) is rewritten too, and is not retired.
  if (retiredVideoProviderNotice(provider)) named.provider = provider as string
  if (isVeoExtendNode(type, data) && retiredVeoExtendTierOf(data.model) !== undefined) named.model = data.model as string
  return named
}

/**
 * The notice for the retired choice a node holds in `field`, while the node
 * still holds what that choice runs as (`current`): a node whose value moved by
 * any other write says nothing. Undefined for a node with no memory there, or
 * one whose memory names nothing retired.
 */
export function noticeOfRetiredChoice(data: unknown, field: RetiredChoiceField, current: unknown): RetiredModelNotice | undefined {
  const retired = retiredChoiceOf(data, field)
  const notice = retired === undefined ? undefined : NOTICE_OF[field](retired)
  return notice && notice.to === current ? notice : undefined
}

/**
 * The load's memory, on the graph AS STORED: each node whose `provider` is a
 * retired video model id remembers it (`__retiredChoices.provider`), and each
 * VEO Extend node whose `model` is a retired tier remembers that
 * (`__retiredChoices.model`), before any migration gives the node what it runs
 * as (Generate Video's own load migration already does,
 * `migrateGenerateVideoNodes`; `migrateRetiredVideoProviders` does the rest and
 * `migrateRetiredVeoExtendTiers` the tier; they spread the node's data, so the
 * memory rides through them). A
 * node on a live model and tier keeps whatever it remembers, untouched; another
 * field's memory is kept; a stored memory of another shape is replaced, never
 * spread. Unchanged nodes pass through by reference.
 */
export function rememberRetiredChoices<T extends { readonly type?: string; readonly data?: unknown }>(nodes: ReadonlyArray<T>): T[] {
  return nodes.map((node) => {
    const data = node.data
    if (!isPlainObject(data)) return node
    const fresh = Object.entries(retiredValuesNamed(node.type, data))
      .filter(([field, value]) => retiredChoiceOf(data, field as RetiredChoiceField) !== value)
    if (fresh.length === 0) return node
    const choices = { ...heldChoices(data), ...Object.fromEntries(fresh) }
    return { ...node, data: { ...data, [RETIRED_CHOICES_KEY]: choices } }
  })
}

/**
 * The write that forgets the node's retired choice in `field` (the note's close
 * button, and every pick): the memory without that field, or gone when it held
 * nothing else. Undefined when there is nothing to forget, so a caller writes
 * nothing.
 */
export function forgetRetiredChoice(data: unknown, field: string): Record<string, unknown> | undefined {
  const held = heldChoices(data)
  if (!held || !Object.hasOwn(held, field)) return undefined
  const rest = Object.fromEntries(Object.entries(held).filter(([key]) => key !== field))
  return { [RETIRED_CHOICES_KEY]: Object.keys(rest).length > 0 ? rest : undefined }
}

/**
 * A person's pick in `field` on a node: the pick's own write, with that field's
 * retired choice forgotten in the same write (one undo step). Every model pick
 * of a node the note is shown on goes through here (the census in
 * `retired-choice-pick-sites.test.ts`); a write that is not a person's pick (a
 * fail-safe snap, a preset) does not, and the note's own guard hides it then.
 */
export function withPickedChoice<P extends Record<string, unknown>>(data: unknown, field: string, patch: P): P {
  const forget = forgetRetiredChoice(data, field)
  return forget ? { ...patch, ...forget } : patch
}

/**
 * A Radix Select's `onRepick` for `field` (components/ui/select.tsx): the
 * person picked the value the field already holds, which Radix reports to no
 * `onValueChange`. That pick forgets the retired choice; with none held it
 * writes nothing (no undo step, nothing to save).
 */
export function repickForgets(data: unknown, field: string, write: (patch: Record<string, unknown>) => void): () => void {
  return () => {
    const forget = forgetRetiredChoice(data, field)
    if (forget) write(forget)
  }
}
