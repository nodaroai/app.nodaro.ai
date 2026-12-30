/**
 * The runs of one node, told apart by what a price can depend on: what each wire
 * brings them. A run has a row, and a wire whose list is blank there brings it
 * nothing: a video whose picture is missing in one row starts from text in that
 * run alone.
 *
 * WHICH RUNS there are is for `node-run-lists.ts` to say. WHAT a wire brings one
 * of them is its value in the run's row, as that lands on its input (`landingOf`:
 * nothing, words, a picture, a clip or a sound, by the rules the engines place
 * values with), and so is every mapped setting that a price reads. Runs that get
 * the same are one group, whatever makes the lists: a List with an empty cell, a
 * batch with a failed row, a script's scene without a picture.
 *
 * Every row that is written out is read, once. Of runs on lists still to be made,
 * which are counted and never written, the first `RUNS_READ_AT_MOST` are read, and
 * a node has `GROUPS_AT_MOST` groups. The runs past either, and all runs of a node
 * whose list may turn out longer than anything says, cannot be told apart: they
 * are the group marked `rest`.
 */
import { isFanInNodeType, NODE_MAPPABLE_FIELDS, settingsSourceForField } from "@nodaro/shared/nodes"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import type { VideoRunPictureCounts } from "@nodaro/shared/models"
import { isFanOutUrlItem } from "@nodaro/shared/workflow"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { pickOf, rowsHandedOn } from "./counted-list"
import { isMeasured, listsRunning, listWireOf, listWiresOf, type ListWire, type RunningList } from "./node-run-lists"
import { outputMedium } from "./output-medium"
import { promptWiresLeftOut } from "./prompt-wires"
import { namesTooManyToWrite } from "./selected-count"
import { joinsReferences, type StartGraph, type VideoStartGraphNode } from "./video-start-outputs"
import { dearestOf, startByWire, type Landing, type VideoRunStart } from "./video-start-place"
import { asLastTime, hasText, isItemsPip, isMadeRows, MADE_WORDS, picked, rowCount, runsOfLists, valueCount, type Rows } from "./video-start-rows"
import { countsAsWords, fileAddress, isOnlyForAFile, linkLandsAs, placedAs } from "./wire-landing"
import { readWire } from "./wire-reading"

/** Runs of one node that get the same inputs, as far as a price can tell. */
export interface RunGroup {
  /** How many of the node's runs: 0 for inputs that a run may get and none is known to (see `rest`). */
  readonly runs: number
  /** One row they run on; undefined for runs that no list makes, and for `rest`. */
  readonly row: number | undefined
  /** The wires, as they are on the canvas, that bring these runs nothing: their list is blank in the row. */
  readonly empty: ReadonlySet<FanOutGraphEdge>
  /** What a video starts from; undefined for every other node. */
  readonly start: VideoRunStart | undefined
  /** The settings a price reads that a wire fills in for these runs, by field; undefined for a value that only the run knows. A blank row leaves the node's own. */
  readonly settings: Readonly<Record<string, string | undefined>>
  /** The type of the node, where a wire fills in a setting that only the run knows, or one that differs by run: it says which models a run may name. */
  readonly nodeType?: string
  /** The most pictures that a run of the group sends, one entry for each it may be: of a video whose model may charge a run by them (`mayPriceFramesWithReferences`). */
  readonly sent?: readonly VideoRunPictureCounts[]
  /** By node, the place of the saved take that these runs get of it, where its takes are not equally long (`takesByRow`). */
  readonly takes?: ReadonlyMap<string, number>
  /**
   * Set on the runs that cannot be told apart. Each costs no more than the dearest
   * of the node's other groups, those of 0 runs too, and of this one with any of
   * these settings, both with every wire that has a blank row anywhere (`empty`) and
   * without them all: less that is wired can cost more, and less.
   */
  readonly rest?: RestOfRuns
}
export interface RestOfRuns {
  /** Each value a list fills in for a run of the node, by field, once; "" is the node's own, undefined one that only the run knows. */
  readonly settings: Readonly<Record<string, readonly (string | undefined)[]>>
}

/** The most runs on lists still to be made that are told apart. */
const RUNS_READ_AT_MOST = 1_000
/** The most groups of one node, `rest` aside. */
const GROUPS_AT_MOST = 32

/** The settings a price reads. */
const PRICED_SETTINGS = ["duration", "provider", "aspectRatio", "resolution", "quality"] as const

/** What one wire brings, by row: a shorter list starts over, and one entry stands for every run. */
interface ByRow<T> {
  readonly rows: readonly T[]
}
interface Brings extends ByRow<Landing> {
  readonly wire: ListWire
  readonly isBlank: (row: number) => boolean
}
interface Sets extends ByRow<string | undefined> {
  readonly field: string
}

const FILES: ReadonlySet<string> = new Set<Landing>(["image", "video", "audio"])
const at = <T>({ rows }: ByRow<T>, row: number): T => rows[row % rows.length]!
const varies = ({ rows }: ByRow<unknown>): boolean => rows.some((value) => value !== rows[0])

/** The values a list hands its runs on an Each wire, by row, and the scene of each. */
function byRowOn({ edge, output }: ListWire, read: (rows: Rows) => Rows): { readonly rows: Rows; readonly scenes?: readonly number[] } | undefined {
  const list = output.list()
  if (!list) return undefined
  const rows = read(list.rows)
  if (list.sceneOf === undefined || isMadeRows(rows) || namesTooManyToWrite(rows.length, pickOf(edge))) return { rows: picked(rows, edge) }
  const places = picked(rows.map((_, place) => String(place)), edge) as readonly string[]
  return { rows: places.map((place) => rows[Number(place)] ?? ""), scenes: places.map((place) => list.sceneOf![Number(place)]!) }
}

/** What a wire that hands each run an item of its own gives them, by row: "" for a blank one, undefined for words the run has yet to find. None where it does no such thing. */
export function valuesOnWire(graph: StartGraph, drawn: FanOutGraphEdge): readonly (string | undefined)[] {
  const wire = listWireOf(graph, drawn)
  if (!wire?.each) return []
  graph.readBehind([{ source: wire.source.id, sourceHandle: wire.pip }])
  const rows = byRowOn(wire, (list) => list)?.rows
  return !rows || isMadeRows(rows) ? [] : rows.map((value) => (value === MADE_WORDS ? undefined : value))
}

/** What a value of this wire is where it lands. `makesTheRuns`: its list supplies the item of each run. */
function landingOf(graph: StartGraph, { edge, source, pip }: ListWire, byRow: boolean, makesTheRuns: boolean, isLeftOut: boolean): (value: string | undefined, isShown?: boolean) => Landing {
  const target = { type: graph.nodeOf(edge.target)?.type ?? "", handle: edge.targetHandle }
  // A List's column counts as an upload of its kind.
  const as = placedAs({ type: source.type ?? "", data: source.data }, pip)
  const isWords = countsAsWords(as)
  const medium = joinsReferences(source.type ?? "", pip) ? "image" : outputMedium({ type: as, data: source.data }, pip)
  const isFrame = source.type === "scene" && pip === "last_frame"
  const own: Landing = isFrame ? "image" : !isWords && FILES.has(medium) ? (medium as Landing) : "words"
  const isForAFile = isOnlyForAFile(target.type, target.handle)
  return (value, isShown = false) => {
    if (!hasText(value)) return ""
    // A record on such an input is read there: the ticket of a clip, a post.
    // Nor are words that the run has yet to find known to be a link: they count as no file, the dearest they can be.
    if (byRow && isForAFile && !fileAddress(value) && !value.trimStart().startsWith("{")) return value === MADE_WORDS ? "none" : ""
    const lands = isWords && (isForAFile || (byRow && !isShown)) && isFanOutUrlItem(value) ? (linkLandsAs(value, target, makesTheRuns).file ?? "words") : own
    return isLeftOut && !(makesTheRuns && FILES.has(lands)) ? "none" : lands
  }
}

/** Of several values that one run gets together: a file before words. */
const together = (all: readonly Landing[]): Landing => (["image", "video", "audio", "words", "none", ""] as const).find((one) => all.includes(one)) ?? ""

/** What each wire into the node brings its runs. */
function broughtTo(graph: StartGraph, node: VideoStartGraphNode, wires: readonly ListWire[], byRow: boolean, driver: ListWire | undefined, read: (rows: Rows) => Rows): readonly Brings[] {
  const leavesOut = promptWiresLeftOut({ type: node.type ?? "", data: node.data })
  return wires.filter(({ edge }) => !edge.targetHandle?.startsWith("field-")).map((wire): Brings => {
    const { edge, source, pip, output, unset, each } = wire
    const lands = landingOf(graph, wire, byRow, driver !== undefined && wire.drawn === driver.drawn, leavesOut(edge.targetHandle, source))
    const isScript = isItemsPip(source.type ?? "", pip) && source.type === "generate-script"
    const ofScene = (scene: number): Landing => (graph.scenePicture(source.id, scene) ? "image" : "words")
    const listed = byRow && each ? byRowOn(wire, read) : undefined
    if (listed) {
      const { rows, scenes } = listed
      const landings = isMadeRows(rows) ? [isScript ? "words" : lands(rows.item)] : rows.map((value, place) => (scenes && hasText(value) ? ofScene(scenes[place]!) : lands(value)))
      const known: readonly Landing[] = landings.length > 0 ? landings : [""]
      return { wire, rows: known, isBlank: (row) => known[row % known.length] === "" }
    }
    const list = output.list()
    // A link that its node shows stays among the words where the input takes those too.
    const one = (value: string | undefined) => ({ wire, rows: [lands(value, true)], isBlank: () => false })
    if (isScript && list && !isMadeRows(list.rows)) {
      const reading = readWire({ ...list, rows: list.rows }, pickOf(edge), unset, undefined)
      return { wire, rows: [reading.kind === "values" ? together((reading.scenes ?? []).map(ofScene)) : ""], isBlank: () => false }
    }
    const taken = rowsHandedOn({ wire: edge, list, unset })
    if (taken === "none") return one(undefined)
    if (taken === "shown") return one(output.one())
    return { wire, rows: [isMadeRows(taken) ? lands(taken.item) : together(taken.map((value) => lands(value)))], isBlank: () => false }
  })
}

/** The value one of these wires fills a setting in with where it hands no row of a list (`valueOnWire` of the run): "" for none, undefined for one that only the run knows. */
function valueSet({ edge, output, unset }: ListWire): string | undefined {
  const taken = rowsHandedOn({ wire: edge, list: output.list(), unset })
  const values = taken === "none" ? [] : taken === "shown" ? [output.one()] : isMadeRows(taken) ? [MADE_WORDS] : taken
  const held = values.filter(hasText)
  if (held.includes(MADE_WORDS)) return undefined
  // Of several files the first, of several words all.
  return (held.length > 0 && held.every(isFanOutUrlItem) ? held[0]! : held.join(", ")).trim()
}

/**
 * The settings of the node that a wire fills in, a value per row: one entry for a
 * wire that hands every run the same, "" where it leaves the node's own. A picker
 * and a Settings node are read by the price itself (`withSettingsWired`).
 */
function settingsBy(graph: StartGraph, node: VideoStartGraphNode, byRow: boolean, read: (rows: Rows) => Rows): readonly Sets[] {
  const mappable = NODE_MAPPABLE_FIELDS[node.type ?? ""] ?? []
  const { fieldMappings } = (node.data ?? {}) as { readonly fieldMappings?: Readonly<Record<string, { readonly sourceNodeId?: unknown; readonly sourceHandle?: string | null } | null | undefined>> | null }
  const into = graph.wiresInto(node.id)
  return PRICED_SETTINGS.filter((field) => mappable.includes(field)).flatMap((field): Sets[] => {
    const targetHandle = `field-${field}`
    const drawn = into.find((edge) => edge.targetHandle === targetHandle)
    if (!drawn && settingsSourceForField(node.id, node.type ?? "", field, into, (id) => graph.nodeOf(id)?.type)) return []
    const mapping = fieldMappings?.[field]
    const from = drawn ?? (typeof mapping?.sourceNodeId === "string" ? { source: mapping.sourceNodeId, sourceHandle: mapping.sourceHandle ?? null, target: node.id, targetHandle } : undefined)
    const wire = from && listWireOf(graph, from)
    if (!wire) return []
    const { type } = wire.source
    // The words of a Text that something is wired to are put together in the run.
    if (type === "text-prompt" && graph.wiresInto(wire.source.id).length > 0) return [{ field, rows: [undefined] }]
    if (PARAMETER_NODE_TYPES.has(type ?? "")) return []
    graph.readBehind([{ source: wire.source.id, sourceHandle: wire.pip }])
    const rows = byRow && wire.each ? byRowOn(wire, read)?.rows : undefined
    if (!rows || rowCount(rows) === 0) return [{ field, rows: [valueSet(wire)] }]
    return [{ field, rows: isMadeRows(rows) ? [undefined] : rows.map((value) => (value === MADE_WORDS ? undefined : value.trim())) }]
  })
}

/** The nodes chosen for the frames of a video in its panel: each is one of its frames where no wire gives that frame. */
export function pickedFrames(data: unknown, isKnown: (nodeId: string) => boolean): { readonly start?: string; readonly end?: string } {
  const { selectedStartFrameNodeId: start, selectedEndFrameNodeId: end } = (data ?? {}) as Readonly<Record<string, unknown>>
  const known = (id: unknown): id is string => typeof id === "string" && isKnown(id)
  return { ...(known(start) && { start }), ...(known(end) && { end }) }
}

/** One way to read the lists of a node: as they are, or as they were last time. */
interface Reading {
  /** Whether each run takes a row: not one that a list of a single item leaves by itself. */
  readonly byRow: boolean
  readonly brings: readonly Brings[]
  readonly sets: readonly Sets[]
  /** The rows the runs are on, in order. */
  readonly rows: Iterable<number>
}

function* firstRows(count: number): Iterable<number> {
  for (let row = 0; row < count; row++) yield row
}

/** The ways to read the lists of a node that its wires make run it. */
interface Readings {
  readonly now: Reading & { readonly unread: number; readonly count: number }
  /** That one, and for a list the run finds again those it may be instead. */
  readonly all: readonly Reading[]
  readonly isOpen: boolean
}

function readingsOf(graph: StartGraph, node: VideoStartGraphNode, wires: readonly ListWire[], lists: readonly RunningList[]): Readings {
  const isOpen = !lists.every(isMeasured)
  const readingOf = (read: (rows: Rows) => Rows, running: readonly RunningList[]): Readings["now"] => {
    const runs = running.every(isMeasured) ? runsOfLists(running, node.type ?? "") : undefined
    const driver = runs?.driver === undefined ? undefined : running[runs.driver]!.wire
    const brings = broughtTo(graph, node, wires, true, driver, read)
    const sets = settingsBy(graph, node, true, read)
    if (runs && !runs.made) return { byRow: true, brings, sets, count: runs.count, unread: 0, rows: { *[Symbol.iterator]() { for (let run = 0; run < runs.count; run++) yield runs.row(run) } } }
    // Every row that a wire or a list beside it has; two at least of a list that nothing measures.
    const written = Math.max(0, ...[...brings, ...sets].map(({ rows }) => rows.length))
    const count = runs?.count ?? Math.max(2, written, ...running.map(({ rows }) => rowCount(rows)))
    const told = Math.min(count, Math.max(RUNS_READ_AT_MOST, runs ? 0 : written))
    return { byRow: true, brings, sets, count, unread: count - told, rows: firstRows(told) }
  }

  const now = readingOf((rows) => rows, lists)
  // A list the run finds again may be as it was, with the blank rows it had then.
  const readings: Reading[] = isOpen ? [now, readingOf(asLastTime, lists.map((list) => ({ ...list, rows: asLastTime(list.rows) })))] : [now]
  // Or it holds no more than one item: then the node runs by itself.
  if (lists.every((list) => !isMeasured(list) && valueCount(list.rows) <= 1)) {
    readings.push({ byRow: false, brings: broughtTo(graph, node, wires, false, undefined, (rows) => rows), sets: settingsBy(graph, node, false, (rows) => rows), rows: [0] })
  }
  return { now, all: readings, isOpen }
}

/** What one wire brings a run, or each of the values it may bring one that is not told apart. */
export interface WireLanding {
  readonly wire: ListWire
  readonly lands: readonly Landing[]
}
/** What the wires of a node bring one run of it. */
export interface RunLandings {
  /** Whether a list makes the run: it takes a row of its own. */
  readonly byRow: boolean
  readonly wires: readonly WireLanding[]
}

/**
 * What lands on a node, run by run: `on(row)` for the run on that row, and for
 * every different run without one. Of runs on a list still to be found, and of
 * those past the ones that are read, whatever each wire may bring any of them.
 */
export function landingsOf(graph: StartGraph, node: VideoStartGraphNode, wires: readonly ListWire[]): (row: number | undefined) => readonly RunLandings[] {
  graph.readBehind(wires.map(({ source, pip }) => ({ source: source.id, sourceHandle: pip })))
  const lists = listsRunning(graph, node)
  const whole = (brings: readonly Brings[], byRow: boolean): RunLandings => ({ byRow, wires: brings.map(({ wire, rows }) => ({ wire, lands: [...new Set(rows)] })) })
  if (lists.length === 0) {
    const alone = [whole(broughtTo(graph, node, wires, false, undefined, (rows) => rows), false)]
    return () => alone
  }
  const { now, all, isOpen } = readingsOf(graph, node, wires, lists)
  if (isOpen) {
    const any = all.map(({ brings, byRow }) => whole(brings, byRow))
    return () => any
  }
  const onRow = (row: number): RunLandings => ({ byRow: true, wires: now.brings.map((one) => ({ wire: one.wire, lands: [at(one, row)] })) })
  let every: readonly RunLandings[] | undefined
  const everyRun = (): readonly RunLandings[] => {
    const different = new Map<string, RunLandings>()
    for (const row of now.rows) {
      const signature = now.brings.map((one) => at(one, row)).join()
      if (!different.has(signature)) different.set(signature, onRow(row))
    }
    return [...different.values(), ...(now.unread > 0 ? [whole(now.brings, true)] : [])]
  }
  return (row) => (row === undefined ? (every ??= everyRun()) : [onRow(row)])
}

/** The groups of a node that runs `total` times. `alike`: tells apart runs whose inputs another price reads more of, by their row. */
export function groupsOf(graph: StartGraph, node: VideoStartGraphNode, total: number, alike?: (row: number | undefined) => string): readonly RunGroup[] {
  const isVideo = node.type === "generate-video"
  const wires = listWiresOf(graph, node.id)
  graph.readBehind(wires.map(({ source, pip }) => ({ source: source.id, sourceHandle: pip })))
  const lists = isFanInNodeType(node.type ?? "") ? [] : listsRunning(graph, node)
  const byRow = lists.length > 0
  const frames = isVideo ? Object.values(pickedFrames(node.data, (id) => graph.nodeOf(id) !== undefined)) : []
  // A run on a row takes a node that is wired by its wire alone.
  const hasPickedFrame = (byRow: boolean) => frames.some((id) => hasText(graph.shownBy(id)) && !(byRow && wires.some(({ edge, source }) => source.id === id || edge.source === id)))
  const startOf = (byRow: boolean, brings: readonly Brings[], landing: (one: Brings) => Landing): VideoRunStart | undefined => {
    if (!isVideo) return undefined
    if (hasPickedFrame(byRow)) return "frame"
    const starts = brings.map((one) => startByWire(one.wire, landing(one), byRow))
    return starts.includes("frame") ? "frame" : starts.includes("images") ? "images" : "text"
  }

  if (!byRow) {
    const brings = isVideo ? broughtTo(graph, node, wires, false, undefined, (rows) => rows) : []
    const set = settingsBy(graph, node, false, (rows) => rows).filter(({ rows }) => rows[0] !== "")
    return [{
      runs: total, row: undefined, empty: new Set(), start: startOf(false, brings, ({ rows }) => rows[0]!),
      settings: Object.fromEntries(set.map(({ field, rows }) => [field, rows[0]])),
      ...(set.some(({ rows }) => rows[0] === undefined) && { nodeType: node.type ?? undefined }),
    }]
  }

  const { now, all: readings, isOpen } = readingsOf(graph, node, wires, lists)
  const copies = isOpen ? 0 : total / Math.max(1, now.count)
  const files = readings.map(({ brings }) => brings.map((one) => one.rows.some((landing) => FILES.has(landing))))
  // Wires that bring words alone tell no price anything here.
  const counts = now.brings.map((_, i) => files.some((ofReading) => ofReading[i]) && readings.some(({ brings }) => varies(brings[i]!) || brings[i]!.rows[0] !== now.brings[i]!.rows[0]))
  const setCounts = now.sets.map((_, i) => readings.some(({ sets }) => varies(sets[i]!) || sets[i]!.rows[0] !== now.sets[i]!.rows[0]))
  const ofType = setCounts.includes(true) || now.sets.some(({ rows }) => rows.includes(undefined)) ? { nodeType: node.type ?? undefined } : {}
  const settingsAt = (sets: readonly Sets[], row: number | undefined): RunGroup["settings"] => Object.fromEntries(sets.flatMap((one, i) => {
    if (row === undefined) return setCounts[i] ? [] : [[one.field, one.rows[0]] as const] // the rest says which values there are
    return at(one, row) === "" ? [] : [[one.field, at(one, row)] as const]
  }).filter(([, value]) => value !== ""))

  interface Tally { runs: number; readonly group: Omit<RunGroup, "runs"> }
  const told = new Map<string, Tally>()
  let rest = isOpen ? total : now.unread * copies
  const isOneGroup = !counts.includes(true) && !setCounts.includes(true) && !alike && readings.every((reading) => reading.byRow)
  for (const { byRow: hasRow, brings, sets, rows } of readings) {
    for (const row of rows) {
      const start = startOf(hasRow, brings, (one) => at(one, row))
      const signature = JSON.stringify([start, brings.map((one, i) => (counts[i] ? at(one, row) : 0)), sets.map((one, i) => (setCounts[i] ? at(one, row) ?? null : 0)), alike?.(hasRow ? row : undefined)])
      const known = told.get(signature)
      if (known) known.runs += copies
      else if (told.size >= GROUPS_AT_MOST) rest += copies
      else {
        told.set(signature, {
          runs: copies,
          group: {
            row: hasRow ? row : undefined,
            empty: new Set(brings.flatMap((one, i) => (counts[i] && one.isBlank(row) ? [one.wire.drawn] : []))),
            start,
            settings: settingsAt(sets, row),
            ...ofType,
          },
        })
      }
      if (isOneGroup) break
    }
  }
  if (isOneGroup) return [...told.values()].slice(0, 1).map(({ group }) => ({ ...group, runs: total }))

  const groups = [...told.values()].map(({ runs, group }): RunGroup => ({ ...group, runs }))
  if (rest === 0) return groups
  if (isOpen && groups.length === 1) return [{ ...groups[0]!, runs: total }]
  const mayBeBlank = now.brings.map((_, i) => counts[i]! && readings.some(({ brings }) => brings[i]!.rows.includes("")))
  const standIn = startOf(true, now.brings, (one) => (mayBeBlank[now.brings.indexOf(one)] ? "" : one.rows[0]!))
  return [...groups, {
    runs: rest,
    row: undefined,
    empty: new Set(now.brings.flatMap(({ wire }, i) => (mayBeBlank[i] ? [wire.drawn] : []))),
    start: isVideo ? dearestOf(new Set([standIn, ...groups.map(({ start }) => start)])) : undefined,
    settings: settingsAt(now.sets, undefined),
    ...ofType,
    rest: { settings: Object.fromEntries(now.sets.flatMap(({ field }, i) => (setCounts[i] ? [[field, [...new Set(readings.flatMap(({ sets }) => sets[i]!.rows))]] as const] : []))) },
  }]
}

/** The dearest start of a video's runs: text before reference images before a frame. */
export const dearestStartOf = (groups: readonly RunGroup[]): VideoRunStart | undefined => dearestOf(new Set(groups.map(({ start }) => start)))
