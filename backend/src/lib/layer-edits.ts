/**
 * Saved edits of a split (migration 999130, decided 2026-12-30): a picture
 * composed by hand from the layers of a layer-split job, kept under a name in
 * the owner's account. An edit says which layers are drawn, bottom to top,
 * each one's box and turn (and, optionally, the part of its file that box
 * holds), whether the background is shown and which split's background it is.
 *
 * An edit is kept under one split job, its home. Its layers may come from the
 * owner's other splits too (a second split of the same picture finds other
 * elements): every layer names its split and its place in that split's layer
 * list (`key`, 1-based: the place of its entry in the job's
 * `output_data.layerData`, which never changes once the job has completed,
 * where a layer's file address can be re-signed and its stacking number can
 * repeat). The order of `layers` is the stacking order, the first lowest.
 *
 * Which job type is a split is the caller's to say (`jobType`): the node that
 * owns the split registers the routes with its own type, so nothing here names
 * a node.
 *
 * Every write is judged as the edit it will store: each split a write names
 * is a completed split of the owner's, each key a layer that split has, and
 * the whole edit keeps its limits (layers, splits, each layer once). A job in
 * the Trash reads as a job that does not exist, here as everywhere: a split in
 * the Trash has no edits to read or write, and cannot be named. A split named
 * by a stored edit can still go to the Trash or be deleted for good later; the
 * edit then reads that layer (or its background) back marked `missing`, and is
 * otherwise unchanged (out of the Trash again, the layer is back).
 *
 * The cap on a split's edits is the database's (the insert trigger of the
 * migration, under a lock per split), so two saves at once cannot both pass a
 * count read here. A change is written only onto the edit as it was read
 * (`updated_at` unchanged since): of two changes at once one lands and the
 * other is told so (`conflict`), never silently lost. A caller can also say
 * which edit its change was made from (`ifUpdatedAt`, the `updatedAt` it last
 * read, decided 2026-12-31): a change made from an edit that has changed since
 * (in another tab, on another device) is a `conflict` too, and the answer
 * carries the edit as it is now. Whether two splits are of the same source picture is not judged:
 * the same picture can be sent under two addresses, so the address says
 * nothing reliable.
 */
import { LAYER_MERGE_MAX_LAYERS, layerMergePartValid } from "@nodaro/render-rules"
import { supabase } from "./supabase.js"
import { isMissingTableError } from "./postgrest-errors.js"
import { CHILD_JOB_COLUMN, TRASHED_JOB_COLUMN } from "./public-job-data.js"

/** The longest name an edit may have, after trimming. */
export const LAYER_EDIT_NAME_MAX_CHARS = 80
/** The most edits one split keeps. */
export const LAYER_EDITS_PER_SPLIT = 50
/** The most splits one edit may draw from: the distinct splits of its background and of its layers (its home counts only when one of them is from it). */
export const LAYER_EDIT_MAX_SPLITS = 10
/** The most layers one edit lists: the most one merge draws. */
export const LAYER_EDIT_MAX_LAYERS = LAYER_MERGE_MAX_LAYERS

export interface LayerEditBox {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/** One layer of an edit, as it is stored. */
export interface LayerEditLayer {
  /** The split job the layer is from. */
  readonly split: string
  /** The layer's place in that split's layer list (1-based). */
  readonly key: number
  readonly visible: boolean
  /** Where it is drawn, 0 to 1000 of the picture; absent = where the split put it. */
  readonly box?: LayerEditBox
  /**
   * The part of the layer's own file that is drawn into `box`, 0 to 1000 of
   * that file (decided 2026-12-31): the box is then the box of what is seen,
   * not of the whole file. Only with `box`; absent = what the layer draws by itself.
   */
  readonly part?: LayerEditBox
  /** Degrees about the centre of its box, positive clockwise; absent = not turned. */
  readonly rotation?: number
}

/** What an edit says, as it is stored in the row's `edit` column. */
export interface LayerEditContent {
  readonly background: { readonly split: string }
  readonly backgroundHidden: boolean
  readonly layers: readonly LayerEditLayer[]
}

/** An edit as the API answers it. `missing` marks a split that is no longer there (or a layer it does not have). */
export interface LayerEditView {
  readonly id: string
  readonly jobId: string
  readonly name: string
  readonly background: { readonly split: string; readonly missing?: true }
  readonly backgroundHidden: boolean
  readonly layers: ReadonlyArray<LayerEditLayer & { readonly missing?: true }>
  readonly createdAt: string
  readonly updatedAt: string
}

export type LayerEditOutcome<T> =
  | ({ readonly kind: "ok" } & T)
  /** No such split of the caller's (or no such edit of it): the same answer, never a hint which. */
  | { readonly kind: "not_found" }
  /** The table is not in this database yet (staging before the migration reaches main). */
  | { readonly kind: "not_available" }
  | { readonly kind: "invalid"; readonly message: string; readonly path: string }
  /** The split already keeps as many edits as it may. */
  | { readonly kind: "limit" }
  /** Another change to the same edit landed first; nothing was written. `current` is the edit as it is now. */
  | { readonly kind: "conflict"; readonly current?: LayerEditView }

interface Row {
  readonly id: string
  readonly job_id: string
  readonly name: string
  readonly edit: unknown
  readonly created_at: string
  readonly updated_at: string
}

const ROW_COLUMNS = "id, job_id, name, edit, created_at, updated_at"

/**
 * What a name may not hold: a control character (a line break, a tab), half of
 * a surrogate pair standing alone (text no database stores), a line
 * or paragraph separator (U+2028, U+2029), or a character that turns the
 * direction of the text around it (the bidi embeddings, overrides and
 * isolates), which can make a name read as another one. The plain direction
 * marks a right-to-left keyboard types by itself are let through.
 */
const NOT_PLAIN_TEXT = /[\p{Cc}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u
/** Characters that draw nothing: format characters (zero-width ones included), every kind of space, combining marks standing alone and the blank fillers. */
const INVISIBLE = /[\p{Cf}\p{Z}\p{M}\u115F\u1160\u3164\uFFA0\u2800]/gu

/**
 * A name as it is stored (trimmed), or why it is refused. Its length is
 * counted in characters (code points), as the table's own check counts it
 * (`char_length`), never in UTF-16 units.
 */
export function normalizeLayerEditName(raw: string): { readonly name: string } | { readonly problem: string } {
  const name = raw.trim()
  if (NOT_PLAIN_TEXT.test(name)) return { problem: "name must be one line of plain text (no line breaks, control characters or text-direction overrides)" }
  if (name.replace(INVISIBLE, "") === "") return { problem: "name must not be empty" }
  if ([...name].length > LAYER_EDIT_NAME_MAX_CHARS) return { problem: `name must be at most ${LAYER_EDIT_NAME_MAX_CHARS} characters` }
  return { name }
}

/**
 * How many layers each of `ids` has, for those that are completed splits of
 * `ownerId` (a job that is not one — another type, another owner, not
 * completed, a step of another job, in the Trash, or gone — is absent from
 * the map).
 */
async function splitLayerCounts(ownerId: string, ids: readonly string[], jobType: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return counts
  const { data, error } = await supabase
    .from("jobs")
    .select("id, layerData:output_data->layerData")
    .in("id", wanted)
    .eq("user_id", ownerId)
    .eq("status", "completed")
    .eq("input_data->>type", jobType)
    .is(CHILD_JOB_COLUMN, null)
    .is(TRASHED_JOB_COLUMN, null)
  if (error) throw error
  for (const row of (data ?? []) as Array<{ id: string; layerData?: unknown }>) {
    counts.set(row.id, Array.isArray(row.layerData) ? row.layerData.length : 0)
  }
  return counts
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

/** A stored `edit` column read back: whatever a row holds, as an edit's content (a row written by this module always reads back as written). */
function contentOf(stored: unknown, homeId: string): LayerEditContent {
  const edit = isRecord(stored) ? stored : {}
  const background = isRecord(edit.background) && typeof edit.background.split === "string" ? edit.background.split : homeId
  const layers: LayerEditLayer[] = []
  for (const item of Array.isArray(edit.layers) ? edit.layers : []) {
    if (!isRecord(item) || typeof item.split !== "string" || typeof item.key !== "number" || !Number.isInteger(item.key)) continue
    const box = isRecord(item.box) && finite(item.box.x1) && finite(item.box.y1) && finite(item.box.x2) && finite(item.box.y2)
      ? { x1: item.box.x1, y1: item.box.y1, x2: item.box.x2, y2: item.box.y2 }
      : undefined
    // A part is kept only with the box it is drawn into, as it was written.
    const part = box && layerMergePartValid(item.part) ? { x1: item.part.x1, y1: item.part.y1, x2: item.part.x2, y2: item.part.y2 } : undefined
    layers.push({
      split: item.split,
      key: item.key,
      visible: item.visible !== false,
      ...(box ? { box } : {}),
      ...(part ? { part } : {}),
      ...(finite(item.rotation) && item.rotation !== 0 ? { rotation: item.rotation } : {}),
    })
  }
  return { background: { split: background }, backgroundHidden: edit.backgroundHidden === true, layers }
}

/** The splits an edit's content names. */
const splitsOf = (content: Pick<LayerEditContent, "background" | "layers">): string[] => [content.background.split, ...content.layers.map((l) => l.split)]

function viewOf(row: Row, counts: ReadonlyMap<string, number>): LayerEditView {
  const content = contentOf(row.edit, row.job_id)
  const gone = (split: string, key?: number): boolean => {
    const count = counts.get(split)
    return count === undefined || (key !== undefined && (key < 1 || key > count))
  }
  return {
    id: row.id,
    jobId: row.job_id,
    name: row.name,
    background: { split: content.background.split, ...(gone(content.background.split) ? { missing: true as const } : {}) },
    backgroundHidden: content.backgroundHidden,
    layers: content.layers.map((l) => ({ ...l, ...(gone(l.split, l.key) ? { missing: true as const } : {}) })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** The rows as the API answers them, each layer checked against the splits that are still there. */
async function viewsOf(ownerId: string, rows: readonly Row[], jobType: string, known: ReadonlyMap<string, number>): Promise<LayerEditView[]> {
  const named = new Set(rows.flatMap((row) => splitsOf(contentOf(row.edit, row.job_id))))
  const unknown = [...named].filter((id) => !known.has(id))
  const counts = new Map([...known, ...(await splitLayerCounts(ownerId, unknown, jobType))])
  return rows.map((row) => viewOf(row, counts))
}

/**
 * A write, judged as the edit it will store (`whole`: what is sent, over what
 * is already stored). The whole edit keeps its limits: its layers, the splits
 * it draws from (its background's included), each layer once. Every split the
 * write itself names (`sent`) is a completed split of the owner's, and every
 * key it names a layer that split has. What is already stored (`stored`, on a
 * change) is not asked again: the fields a change leaves out, and also a layer
 * (its split and key) or a background a change sends that the edit already
 * holds. So an edit that holds a layer of a split since deleted, or in the
 * Trash, can still have its other layers moved without dropping that one; only
 * what a change adds must be there.
 */
async function judge(
  ownerId: string,
  jobType: string,
  known: ReadonlyMap<string, number>,
  sent: { readonly background?: { readonly split: string }; readonly layers?: readonly LayerEditLayer[] },
  whole: Pick<LayerEditContent, "background" | "layers">,
  stored?: Pick<LayerEditContent, "background" | "layers">,
): Promise<{ readonly message: string; readonly path: string } | null> {
  if (whole.layers.length > LAYER_EDIT_MAX_LAYERS) return { message: `An edit lists at most ${LAYER_EDIT_MAX_LAYERS} layers.`, path: "layers" }
  if (new Set(splitsOf(whole)).size > LAYER_EDIT_MAX_SPLITS) {
    return { message: `An edit draws from at most ${LAYER_EDIT_MAX_SPLITS} splits, its background's included.`, path: sent.layers ? "layers" : "background.split" }
  }
  const seen = new Set<string>()
  for (const [i, layer] of whole.layers.entries()) {
    const id = `${layer.split}:${layer.key}`
    if (seen.has(id)) return { message: `layers[${i}] names a layer the edit already lists: each layer is listed once.`, path: `layers.${i}` }
    seen.add(id)
  }
  const held = new Set((stored?.layers ?? []).map((l) => `${l.split}:${l.key}`))
  const newBackground = sent.background && sent.background.split !== stored?.background.split ? sent.background : undefined
  const added = (sent.layers ?? []).map((layer, i) => ({ layer, i })).filter(({ layer }) => !held.has(`${layer.split}:${layer.key}`))
  const named = new Set([...(newBackground ? [newBackground.split] : []), ...added.map(({ layer }) => layer.split)])
  const counts = new Map([...known, ...(await splitLayerCounts(ownerId, [...named].filter((id) => !known.has(id)), jobType))])
  if (newBackground && !counts.has(newBackground.split)) {
    return { message: "background.split is not a completed split of yours.", path: "background.split" }
  }
  for (const { layer, i } of added) {
    const count = counts.get(layer.split)
    if (count === undefined) return { message: `layers[${i}].split is not a completed split of yours.`, path: `layers.${i}.split` }
    if (layer.key > count) {
      return { message: `layers[${i}].key is ${layer.key}, but that split has ${count === 1 ? "1 layer" : `${count} layers`}.`, path: `layers.${i}.key` }
    }
  }
  return null
}

/** The database's own refusal of one edit too many (the insert trigger of the migration). */
const isCapError = (error: { code?: string | null; message?: string | null } | null | undefined): boolean =>
  error?.code === "23514" && (error.message ?? "").includes("layer_edits_per_split_cap")

/** A layer as it is stored: no turn of 0, nothing but its own fields. */
const storedLayer = (l: LayerEditLayer): LayerEditLayer => ({
  split: l.split,
  key: l.key,
  visible: l.visible,
  ...(l.box ? { box: { x1: l.box.x1, y1: l.box.y1, x2: l.box.x2, y2: l.box.y2 } } : {}),
  ...(l.box && l.part ? { part: { x1: l.part.x1, y1: l.part.y1, x2: l.part.x2, y2: l.part.y2 } } : {}),
  ...(l.rotation !== undefined && l.rotation !== 0 ? { rotation: l.rotation } : {}),
})

/** The edits of one split of the owner's, oldest first. */
export async function listLayerEdits(ownerId: string, jobId: string, jobType: string): Promise<LayerEditOutcome<{ readonly edits: LayerEditView[] }>> {
  const home = await splitLayerCounts(ownerId, [jobId], jobType)
  if (!home.has(jobId)) return { kind: "not_found" }
  const { data, error } = await supabase
    .from("layer_edits")
    .select(ROW_COLUMNS)
    .eq("job_id", jobId)
    .eq("user_id", ownerId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    // Every edit a split can keep, with room to spare: the list never hides one.
    .limit(LAYER_EDITS_PER_SPLIT * 2)
  if (isMissingTableError(error)) return { kind: "not_available" }
  if (error) throw error
  return { kind: "ok", edits: await viewsOf(ownerId, (data ?? []) as Row[], jobType, home) }
}

export interface LayerEditCreate {
  readonly name: string
  /** Absent = the home split's own background. */
  readonly background?: { readonly split: string }
  readonly backgroundHidden?: boolean
  readonly layers: readonly LayerEditLayer[]
}

/** Keep a new edit under a split of the owner's. */
export async function createLayerEdit(ownerId: string, jobId: string, jobType: string, input: LayerEditCreate): Promise<LayerEditOutcome<{ readonly edit: LayerEditView }>> {
  const home = await splitLayerCounts(ownerId, [jobId], jobType)
  if (!home.has(jobId)) return { kind: "not_found" }
  const name = normalizeLayerEditName(input.name)
  if ("problem" in name) return { kind: "invalid", message: name.problem, path: "name" }
  const background = input.background ?? { split: jobId }
  const problem = await judge(ownerId, jobType, home, { background, layers: input.layers }, { background, layers: input.layers })
  if (problem) return { kind: "invalid", ...problem }

  // The early answer; the database holds the cap itself (two saves at once cannot both pass this read).
  const { count, error: countError } = await supabase
    .from("layer_edits")
    .select("id", { count: "exact", head: true })
    .eq("job_id", jobId)
    .eq("user_id", ownerId)
  if (isMissingTableError(countError)) return { kind: "not_available" }
  if (countError) throw countError
  if ((count ?? 0) >= LAYER_EDITS_PER_SPLIT) return { kind: "limit" }

  const content: LayerEditContent = { background: { split: background.split }, backgroundHidden: input.backgroundHidden === true, layers: input.layers.map(storedLayer) }
  const { data, error } = await supabase
    .from("layer_edits")
    .insert({ user_id: ownerId, job_id: jobId, name: name.name, edit: content })
    .select(ROW_COLUMNS)
    .single()
  if (isMissingTableError(error)) return { kind: "not_available" }
  if (isCapError(error)) return { kind: "limit" }
  // The split was deleted between the check above and the write (the foreign key, or the owner guard).
  if (error?.code === "23503" || error?.code === "42501") return { kind: "not_found" }
  if (error) throw error
  return { kind: "ok", edit: (await viewsOf(ownerId, [data as Row], jobType, home))[0]! }
}

/**
 * A time as a count of microseconds, the precision the database keeps, or
 * null when the text is not one: a date, a time to the second, at most six
 * fraction digits and a zone (`Z` or an offset), of a day and an hour that
 * exist (no 30 February, no 24:00). The same instant reads the same however
 * it is spelled (`Z` or an offset, fewer fraction digits for trailing zeros),
 * and two times a microsecond apart never read the same, as they would
 * through a millisecond clock.
 */
export function layerEditInstant(text: string): bigint | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)$/i.exec(text.trim())
  if (!m) return null
  const zone = m[4]!.toUpperCase() === "Z" ? "Z" : m[4]!.length === 3 ? `${m[4]}:00` : m[4]!.length === 5 ? `${m[4]!.slice(0, 3)}:${m[4]!.slice(3)}` : m[4]!
  const wall = `${m[1]}T${m[2]}`
  const seconds = Date.parse(`${wall}${zone}`)
  // A day or an hour that does not exist is rolled over to the next one by the clock: read back, it is another text.
  if (!Number.isFinite(seconds) || new Date(Date.parse(`${wall}Z`)).toISOString().slice(0, 19) !== wall.toUpperCase()) return null
  return BigInt(seconds) * 1000n + BigInt((m[3] ?? "").padEnd(6, "0"))
}

export interface LayerEditChanges {
  /** The `updatedAt` the caller last read, as it was answered (a copy cut to milliseconds is another time): the change is written only when the edit has not changed since. Absent = whatever the edit is now. */
  readonly ifUpdatedAt?: string
  readonly name?: string
  readonly background?: { readonly split: string }
  readonly backgroundHidden?: boolean
  readonly layers?: readonly LayerEditLayer[]
}

/** Change an edit: only the fields given; the rest stay as stored. */
export async function updateLayerEdit(
  ownerId: string,
  jobId: string,
  jobType: string,
  editId: string,
  changes: LayerEditChanges,
): Promise<LayerEditOutcome<{ readonly edit: LayerEditView }>> {
  const home = await splitLayerCounts(ownerId, [jobId], jobType)
  if (!home.has(jobId)) return { kind: "not_found" }
  let name: string | undefined
  if (changes.name !== undefined) {
    const normalized = normalizeLayerEditName(changes.name)
    if ("problem" in normalized) return { kind: "invalid", message: normalized.problem, path: "name" }
    name = normalized.name
  }
  const { data: current, error: readError } = await supabase
    .from("layer_edits")
    .select(ROW_COLUMNS)
    .eq("id", editId)
    .eq("job_id", jobId)
    .eq("user_id", ownerId)
    .maybeSingle()
  if (isMissingTableError(readError)) return { kind: "not_available" }
  if (readError) throw readError
  if (!current) return { kind: "not_found" }
  // A change made from an older edit than the one stored is refused with the edit as it is now: after the name is checked (a bad name is `invalid` first), before the layers and the background are judged.
  if (changes.ifUpdatedAt !== undefined) {
    const seen = layerEditInstant(changes.ifUpdatedAt)
    if (seen === null) return { kind: "invalid", message: "ifUpdatedAt must be the updatedAt of the edit as you last read it", path: "ifUpdatedAt" }
    if (seen !== layerEditInstant((current as Row).updated_at)) {
      return { kind: "conflict", current: (await viewsOf(ownerId, [current as Row], jobType, home))[0]! }
    }
  }

  const touchesContent = changes.background !== undefined || changes.backgroundHidden !== undefined || changes.layers !== undefined
  const patch: Record<string, unknown> = {}
  if (name !== undefined) patch.name = name
  if (touchesContent) {
    // The edit as it will be stored: what is sent, over what is there.
    const stored = contentOf((current as Row).edit, jobId)
    const content: LayerEditContent = {
      background: changes.background ? { split: changes.background.split } : stored.background,
      backgroundHidden: changes.backgroundHidden ?? stored.backgroundHidden,
      layers: changes.layers ? changes.layers.map(storedLayer) : stored.layers,
    }
    if (changes.background !== undefined || changes.layers !== undefined) {
      const problem = await judge(ownerId, jobType, home, { background: changes.background, layers: changes.layers }, content, stored)
      if (problem) return { kind: "invalid", ...problem }
    }
    patch.edit = content
  }
  // Written only onto the edit as it was read: a change that landed meanwhile moved `updated_at`, and this one then writes nothing.
  const { data, error } = await supabase
    .from("layer_edits")
    .update(patch)
    .eq("id", editId)
    .eq("job_id", jobId)
    .eq("user_id", ownerId)
    .eq("updated_at", (current as Row).updated_at)
    .select(ROW_COLUMNS)
    .maybeSingle()
  if (isMissingTableError(error)) return { kind: "not_available" }
  if (error) throw error
  if (!data) {
    // Changed meanwhile, or deleted meanwhile.
    const { data: still, error: stillError } = await supabase.from("layer_edits").select(ROW_COLUMNS).eq("id", editId).eq("job_id", jobId).eq("user_id", ownerId).maybeSingle()
    if (stillError) throw stillError
    return still ? { kind: "conflict", current: (await viewsOf(ownerId, [still as Row], jobType, home))[0]! } : { kind: "not_found" }
  }
  return { kind: "ok", edit: (await viewsOf(ownerId, [data as Row], jobType, home))[0]! }
}

/** Delete one edit of a split of the owner's. */
export async function deleteLayerEdit(ownerId: string, jobId: string, jobType: string, editId: string): Promise<LayerEditOutcome<{ readonly id: string }>> {
  const home = await splitLayerCounts(ownerId, [jobId], jobType)
  if (!home.has(jobId)) return { kind: "not_found" }
  const { data, error } = await supabase
    .from("layer_edits")
    .delete()
    .eq("id", editId)
    .eq("job_id", jobId)
    .eq("user_id", ownerId)
    .select("id")
    .maybeSingle()
  if (isMissingTableError(error)) return { kind: "not_available" }
  if (error) throw error
  if (!data) return { kind: "not_found" }
  return { kind: "ok", id: editId }
}
