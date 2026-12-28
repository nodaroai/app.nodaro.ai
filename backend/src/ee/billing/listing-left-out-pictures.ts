import type { VideoRunStart } from "@nodaro/render-rules"
import type { AppListingEstimate, EstimateEdge } from "./credits.js"
import { LISTING_RANGE_MAX_COMBINATIONS, partwiseMax } from "./listing-range.js"

/**
 * The pictures an app or a component asks its user for, and what a run costs
 * that is not given all of them. Some models render, and charge, another clip
 * from text than from a picture, so a listing's "up to" covers those runs too
 * (credits.ts :: listingPricer): {@link leftOutPictures} names them,
 * {@link leftOutPlan} says how they are priced, {@link mostOverPictures} is the
 * most they cost.
 *
 * A graph and its inputs may be of any size, so the work is bounded. The start
 * rule reads a graph six times at most to plan its runs, whatever is in it. A
 * video that shares its pictures with no other is counted at its dearest run
 * inside the one pricing of the graph. Only the runs of videos that share
 * pictures, or that a List of the user's runs, are priced one at a time, and of
 * each the nodes it can change alone. Past either of the first two limits below
 * no run is told apart: one pricing takes every video at its dearest by itself,
 * which is no less than any run costs. The runs with one item in some of its
 * user's Lists, or without an input that a List's own cells stand in for
 * (credits.ts :: shortListsIn), then take one pricing more, or a few where those
 * hide each other and there is room.
 */

/**
 * The most the start rule follows, in wires into the videos and the nodes and
 * wires behind them, to find the pictures that are the user's, and again to tell
 * the runs without them apart: room for one video with a hundred pictures of its
 * own, or for a hundred videos on a Collect of a hundred.
 */
export const LEFT_OUT_WIRES_READ_AT_MOST = 50_000

/**
 * The most nodes one listing reads to price runs one at a time, over its saved
 * settings and every choice of its fields: a run reads the whole graph once, and
 * again for every List whose further items it may price otherwise. Room for two
 * runs on one List, at each of the combinations it prices in full, in a graph of
 * 32 nodes. A picture that several videos share is one run.
 */
export const LEFT_OUT_NODES_PRICED_AT_MOST = 2 * 2 * 32 * (LISTING_RANGE_MAX_COMBINATIONS + 1)

/**
 * The most nodes one listing reads to find which of its user's Lists run a node more often with one item in the others,
 * or with an input empty (credits.ts :: shortListsIn), over its saved settings and every choice of its fields: room for
 * four Lists in a graph of eighty nodes, were each choice to change how often a List runs one.
 */
export const SHORT_LISTS_NODES_READ_AT_MOST = 16 * LEFT_OUT_NODES_PRICED_AT_MOST

/** And of one graph, at one choice of them: room for a hundred and forty pictures that each fill a List of their own. */
export const SHORT_LISTS_NODES_READ_AT_ONCE = SHORT_LISTS_NODES_READ_AT_MOST / 4

/**
 * A node may be read as several: a video given wires of its own, once for each of many runs that one reading of the
 * graph then answers for; a List as each of its columns. Each is named after the node it is one of.
 */
export const oneOf = (nodeId: string, which: string | number): string => `${nodeId}\u0000${which}`

/** The node such a name is of; any other is its own. */
export const nodeOfOne = (id: string): string => (id.includes("\u0000") ? id.slice(0, id.lastIndexOf("\u0000")) : id)

/** The graph a listing prices, as {@link leftOutPictures} reads it. */
export interface PictureGraph {
  readonly edges: ReadonlyArray<EstimateEdge>
  /** Its Generate Video nodes. */
  readonly videos: ReadonlySet<string>
  /** What the user brings a picture to: an Upload Image, a column of a List whose rows they write ({@link oneOf}), a component's port. */
  readonly inputs: ReadonlySet<string>
  /**
   * What a video starts from on `wires` (`videoRunStartsOf`), in a run whose user fills the inputs `isGiven` names and
   * leaves the others empty. Many videos are asked about on the same `wires`, each as many times as there are runs of it
   * ({@link oneOf}): one reading of the graph answers for them all.
   */
  readonly startOf: (videoId: string, wires: ReadonlyArray<EstimateEdge>, isGiven: (inputId: string) => boolean) => VideoRunStart | undefined
  /**
   * What it starts from in a run given every input, with the rows each List among them was saved with. `startOf` reads
   * such a List as one of any length, whose pictures go where its wire lands. Absent when there are none.
   */
  readonly startOnRows?: (videoId: string, wires: ReadonlyArray<EstimateEdge>) => VideoRunStart | undefined
  /** And with several rows in each: every picture is then the start frame of a run of its own, on an input that takes no picture too. */
  readonly startOnSeveral?: (videoId: string, wires: ReadonlyArray<EstimateEdge>) => VideoRunStart | undefined
  /**
   * What it starts from in a run given every input, once the Lists the user writes are longer than any other where a Text
   * Prompt reads their words: two runs that start alike at the rows those were saved with may not then. Absent when there are none.
   */
  readonly startOnLongerLists?: (videoId: string, wires: ReadonlyArray<EstimateEdge>) => VideoRunStart | undefined
  /** What a picture on a wire into a video may come from (`videoWireSourcesOf`): each of the `inputs` there fills the wire by itself. */
  readonly sourcesOf: (wire: EstimateEdge) => Iterable<string>
  /** Whether a wire runs the node it lands on once per item it hands on. */
  readonly runsPerItem: (wire: EstimateEdge) => boolean
  /**
   * The Lists of several columns a wire may hand on one of that may be blank in a row: each that the user writes by its
   * id, each that its creator left such a cell in by how many rows it has.
   */
  readonly blankIn: (wire: EstimateEdge) => ReadonlyArray<string | number>
  /** The Lists whose rows its user writes, an input for pictures or not. */
  readonly writtenLists: ReadonlySet<string>
  /** Some nodes, and every other whose price may turn on them (credits.ts :: reachesIn). */
  readonly reachedFrom: (ids: Iterable<string>) => ReadonlySet<string>
}

/** A wire that brings a video a picture from the user, the inputs any one of which is enough for it, and what the video starts from on it. */
interface PictureWire {
  readonly wire: EstimateEdge
  /** One array for each set of inputs, however many wires it stands behind. */
  readonly from: readonly string[]
  readonly start: VideoRunStart
}

/** The most separate things that a run may go without of which every mix is read. */
export const EVERY_MIX_OF_AT_MOST = 4

/** What a run's user may leave short: a List of theirs at one item, or an input empty. `of` is the node it is. */
export interface LeftShort {
  readonly of: string
  /** The output that hands nothing on. Absent: the List holds one item. */
  readonly pip?: string
  /** Every wire that leaves it. */
  readonly blank: ReadonlySet<EstimateEdge>
}

/**
 * The inputs that a node may run more often without. One fills a column of a List that something reads, by way of a
 * Collect, a Group or a List with nothing of its own there too: the column hands on the one value it is brought, and else
 * every cell saved in it, or that its user writes.
 * The other is a column of a List of the user's beside another of it: blank, it leaves its node to a list that fills in a
 * Text Prompt, while the other runs its own as before.
 */
export function inputsLeftEmpty(
  drawn: ReadonlyArray<EstimateEdge>,
  typeOf: (nodeId: string) => string | undefined,
  /** What its user may leave empty. */
  mayBeEmpty: ReadonlySet<string>,
  /** How many items a List holds, or one of its columns. */
  itemsIn: (listId: string, column?: string | null) => number,
  /** The inputs in a Group: they hand on what they hold without a wire. */
  inputsIn: (groupId: string) => readonly string[],
): readonly LeftShort[] {
  type Wire = EstimateEdge & { readonly source: string }
  const edges = drawn.filter((e): e is Wire => e.source !== undefined)
  const at = (nodeId: string, handle: string | null | undefined) => JSON.stringify([nodeId, handle ?? ""])
  const pipOf = (e: Wire) => at(e.source, e.sourceHandle)
  const [into, on, leaving, from] = [byKeys(edges, (e) => [e.target]), byKeys(edges, (e) => [at(e.target, e.targetHandle)]), byKeys(edges, (e) => [pipOf(e)]), byKeys(edges, (e) => [e.source])]
  const readColumns = new Set(edges.map((e) => at(e.source, `${e.sourceHandle}_in`)))
  const pips = new Map<string, Set<string>>()
  for (const e of edges) pips.set(e.source, (pips.get(e.source) ?? new Set<string>()).add(pipOf(e)))
  /** Whether something reads more than one column of a List. */
  const hasColumnsBeside = (listId: string) => (pips.get(listId)?.size ?? 0) > 1
  /** Where a column gets its value: on the older input of the whole List, or on its own. */
  const inputsOf = (listId: string, column: string | null | undefined) => [at(listId, "in"), at(listId, `${column}_in`)]
  const filledByCreator = new Set(edges.flatMap((e) => (mayBeEmpty.has(e.source) ? [] : [at(e.target, e.targetHandle)])))
  /** A column is what a wire brings it before it is what its user writes. */
  const isTheirs = ({ source, sourceHandle }: Wire) => mayBeEmpty.has(source) && (typeOf(source) !== "list" || !inputsOf(source, sourceHandle).some((input) => filledByCreator.has(input)))

  const filled = edges.filter((e) => typeOf(e.target) === "list" && (e.targetHandle === "in" ? from(e.target).length > 0 : readColumns.has(at(e.target, e.targetHandle))))
  const long = new Set([...new Set(filled.map((e) => e.target))].filter((listId) => itemsIn(listId) > 1))
  // From one List of theirs into the only column of another, one item more costs the same in either, but on the older `in`.
  const countsLists = (e: Wire) => long.has(e.target) || (mayBeEmpty.has(e.target) && (e.targetHandle === "in" || hasColumnsBeside(e.target)))
  const emptied = new Map<string, string>()
  for (const [wires, withLists] of [[filled.filter(countsLists), true], [filled.filter((e) => mayBeEmpty.has(e.target) && !countsLists(e)), false]] as const) {
    const behind: Wire[] = [...wires]
    const [seen, opened] = [new Set<string>(), new Set<string>()]
    // It grows while it is walked, each output once: Groups and Lists may stand in or behind each other.
    for (const e of behind) {
      const type = typeOf(e.source)
      // A Collect and a Group hand the same on through each of theirs.
      const output = type === "collect" || type === "group" ? at(e.source, "") : pipOf(e)
      if (seen.has(output)) continue
      seen.add(output)
      if (type === "collect") for (const member of into(e.source)) behind.push(member)
      else if (type === "group") for (const id of inputsIn(e.source)) behind.push({ source: id, sourceHandle: from(id)[0]?.sourceHandle, target: e.source })
      else if (type === "list" && !isTheirs(e) && itemsIn(e.source, e.sourceHandle) === 0) {
        for (const input of inputsOf(e.source, e.sourceHandle)) {
          if (opened.has(input)) continue
          opened.add(input)
          for (const w of on(input)) behind.push(w)
        }
      } else if (isTheirs(e) && (withLists || type !== "list")) emptied.set(output, e.source)
    }
  }
  const filledTexts = new Set(edges.flatMap((e) => (typeOf(e.target) === "text-prompt" ? [e.target] : [])))
  const readsFilledText = new Set(edges.flatMap((e) => (filledTexts.has(e.source) ? [e.target] : [])))
  for (const e of edges) {
    if (typeOf(e.source) === "list" && hasColumnsBeside(e.source) && readsFilledText.has(e.target) && isTheirs(e)) emptied.set(pipOf(e), e.source)
  }
  return [...emptied].map(([pip, of]) => ({ of, pip, blank: new Set(leaving(pip)) }))
}

/** The separate pictures behind these wires: each the inputs that must all be left out for one of them to bring none. */
const picturesOf = (wires: readonly PictureWire[]): ReadonlyArray<readonly string[]> => [...new Set(wires.map((w) => w.from))]

const videosOf = (wires: readonly PictureWire[]): readonly string[] => [...new Set(wires.map((w) => w.wire.target))]

/** `all` by every key each of them has. */
function byKeys<T>(all: readonly T[], keysOf: (one: T) => readonly string[]): (key: string) => readonly T[] {
  const held = new Map<string, T[]>()
  for (const one of all) {
    for (const key of keysOf(one)) {
      const same = held.get(key)
      if (same) same.push(one)
      else held.set(key, [one])
    }
  }
  return (key) => held.get(key) ?? []
}

/** Every mix of a few things, at least one in each; of more, each one alone, all but each one, and all of them. */
export function mixesOf<T>(all: readonly T[]): ReadonlyArray<readonly T[]> {
  if (all.length <= EVERY_MIX_OF_AT_MOST) return Array.from({ length: 2 ** all.length - 1 }, (_, mix) => all.filter((_one, i) => ((mix + 1) >> i) & 1))
  return [...all.map((one) => [one]), ...all.map((one) => all.filter((other) => other !== one)), all]
}

/** How many mixes {@link mixesOf} makes of so many things. */
const mixCount = (things: number): number => (things <= EVERY_MIX_OF_AT_MOST ? 2 ** things - 1 : 2 * things + 1)

/** The pictures the user brings the videos of a graph. */
interface UserPictures {
  readonly wires: readonly PictureWire[]
  /** What the start rule follows to read each video once. Absent when that is more in all than {@link LEFT_OUT_WIRES_READ_AT_MOST}. */
  readonly toRead?: ReadonlyMap<string, number>
}

/**
 * The wires that bring a video a picture from its user: one from the `inputs`, and none without them. Each is asked
 * about alone, since a run is priced from its best start, whichever wire brings it. Past the limit none is told apart:
 * every wire that can bring a picture counts as the user's, so that a video without them all is one from text.
 */
function userPictures({ edges, videos, inputs, startOf, startOnSeveral, runsPerItem, sourcesOf }: PictureGraph): UserPictures {
  const behind = byKeys(edges, (e) => [e.target])
  const into = edges.filter((e) => videos.has(e.target))
  const alone = into.map((wire, i) => ({ ...wire, target: oneOf(wire.target, i) }))
  const drawn = [...edges, ...alone]
  let read = 0
  const noneGiven = () => false
  const toRead = new Map<string, number>()
  const sets = new Map<string, readonly string[]>()
  const from = into.map((wire, i) => {
    if (read > LEFT_OUT_WIRES_READ_AT_MOST) return []
    const before = read++
    const sources: string[] = []
    for (const id of sourcesOf(wire)) {
      sources.push(id)
      read += 1 + behind(nodeOfOne(id)).length
      if (read > LEFT_OUT_WIRES_READ_AT_MOST) return []
    }
    toRead.set(wire.target, (toRead.get(wire.target) ?? 0) + read - before)
    const start = startOf(alone[i]!.target, drawn, noneGiven) ?? "text"
    const theirs = start === "text" ? sources.filter((id) => inputs.has(id)).sort() : []
    const key = JSON.stringify(theirs)
    if (!sets.has(key)) sets.set(key, theirs)
    return sets.get(key)!
  })
  const told = read <= LEFT_OUT_WIRES_READ_AT_MOST
  const allGiven = () => true
  const wires = into.flatMap((wire, i): PictureWire[] => {
    if (told && from[i]!.length === 0) return []
    const onOne = startOf(alone[i]!.target, drawn, allGiven) ?? "text"
    const start = onOne === "text" && runsPerItem(wire) ? startOnSeveral?.(alone[i]!.target, drawn) ?? "text" : onOne
    return start === "text" ? [] : [{ wire, from: from[i]!, start }]
  })
  return { wires, ...(told && { toRead }) }
}

/** The wires whose pictures are left out together: of the videos that share a picture while theirs are few, else of each video by itself. */
function groupsOf(theirs: readonly PictureWire[]): ReadonlyArray<readonly PictureWire[]> {
  const endsOf = ({ wire, from }: PictureWire) => [wire.target, ...from]
  const touching = byKeys(theirs, endsOf)
  const grouped = new Set<PictureWire>()
  return theirs.flatMap((first) => {
    if (grouped.has(first)) return []
    // Every wire that shares a video or an input with one already in the group.
    const group: PictureWire[] = []
    const ends = new Set([first.wire.target])
    for (const end of ends) {
      for (const one of touching(end)) {
        if (grouped.has(one)) continue
        grouped.add(one)
        group.push(one)
        for (const other of endsOf(one)) ends.add(other)
      }
    }
    const ofVideo = byKeys(group, (w) => [w.wire.target])
    return picturesOf(group).length <= EVERY_MIX_OF_AT_MOST ? [group] : videosOf(group).map(ofVideo)
  })
}

/**
 * The runs that leave some of the user's pictures out, each as the wires that
 * then bring none: one entry per group of videos that share a picture, holding
 * the runs that differ in what those videos start from, now or once a List is
 * longer, or in the lists that run them.
 *
 * The start rule says which wires go: one that brings its video a picture from
 * those inputs and none without them, whatever stands between the two (a
 * Collect, a Group, a List's column, a Teleport). It goes when every input
 * behind it is left out. A wire that brings a picture either way (the creator's
 * own beside theirs in a Collect) stays, and so does every wire into another
 * node.
 *
 * Every mix of a group's pictures is read while they are few. Past that each of
 * its videos is read by itself, which counts no less than any run costs. One
 * video with more pictures than that is read with all of them out, each alone
 * out and each alone given: its price turns on whether a frame, a reference or
 * neither is left, and on the one list that runs it.
 */
export function leftOutPictures(graph: PictureGraph, groups = groupsOf(userPictures(graph).wires)): ReadonlyArray<ReadonlyArray<ReadonlySet<EstimateEdge>>> {
  const { edges, inputs, startOf, startOnRows, startOnLongerLists, runsPerItem } = graph
  /** The wires that go in each run of a group, the run that is given every picture first. */
  const runs = groups.map((wires) => {
    const pictures = picturesOf(wires)
    return [new Set<EstimateEdge>(), ...mixesOf(pictures).map((out) => {
      const empty = new Set(out.flat())
      const goes = new Set(pictures.filter((from) => from.every((id) => empty.has(id))))
      return new Set(wires.filter((w) => goes.has(w.from)).map((w) => w.wire))
    })]
  })
  // Each video of each run stands in the graph with the wires that run leaves it.
  const into = byKeys(edges, (e) => [e.target])
  const inRun = (g: number, run: number) => videosOf(groups[g]!).map((video) => ({ video, id: oneOf(video, `${g}.${run}`) }))
  const drawn = [...edges, ...runs.flatMap((ofGroup, g) => ofGroup.flatMap((gone, run) =>
    inRun(g, run).flatMap(({ video, id }) => into(video).filter((e) => !gone.has(e)).map((e) => ({ ...e, target: id }))),
  ))]
  const isTheirs = (id: string) => inputs.has(id)
  return runs.map((ofGroup, g) => {
    const distinct = new Map<string, ReadonlySet<EstimateEdge>>()
    for (const [run, gone] of ofGroup.entries()) {
      // What its videos are left with: two runs alike in it cost the same.
      const starts = inRun(g, run).map(({ id }) => [startOf(id, drawn, isTheirs), startOnRows?.(id, drawn), startOnLongerLists?.(id, drawn)])
      const left = JSON.stringify([starts, groups[g]!.flatMap(({ wire }, i) => (gone.has(wire) && runsPerItem(wire) ? [i] : []))])
      if (!distinct.has(left)) distinct.set(left, gone)
    }
    return [...distinct.values()].slice(1)
  })
}

/** The runs of videos that share a picture, or that a List of the user's runs. */
export interface LeftOutGroup {
  /** The runs to price one at a time ({@link leftOutPictures}). */
  readonly runs: ReadonlyArray<ReadonlySet<EstimateEdge>>
  /** The nodes they may price otherwise than the run that has every picture: the videos, and what reads them. */
  readonly reaches: ReadonlySet<string>
  /** The user's Lists whose further items may run one of those nodes. */
  readonly lists: ReadonlySet<string>
}

/** How a listing prices the runs that leave some of its user's pictures out. */
export interface LeftOutPlan {
  /**
   * The runs of the videos that share no picture and that no List of the user's runs, as the wires that then bring
   * none, one run of each video in a set: a single pricing counts each video at its dearest (`ChargedPriceTable.leftOutPictures`).
   */
  readonly apart: ReadonlyArray<ReadonlySet<EstimateEdge>>
  /** The runs to price one at a time. Absent when there are too many: then `byItself` and `lists` stand for them. */
  readonly together?: ReadonlyArray<LeftOutGroup>
  /** How many pricings of the graph those take. */
  readonly pricings: number
  /** The wires that bring all of the user's pictures. */
  readonly wires: ReadonlySet<EstimateEdge>
  /**
   * Every video by itself: the user's frames, and all of their pictures. Whatever a run leaves out, each video starts
   * as it does without one of these, or as it does with every picture; so a pricing of each at its dearest is no less.
   */
  readonly byItself: ReadonlyArray<ReadonlySet<EstimateEdge>>
  /** Of the wires that bring those pictures, the ones that run their video once per item: a List's. */
  readonly lists: ReadonlySet<EstimateEdge>
  /** What single rows of a video may start from, where no run without some of the wires stands for them ({@link startsByRow}). */
  readonly byRow: StartsByRow
}

/** How many rows of a video may be such, where the user's Lists hold so many items. */
export type RowsOfVideo = (itemsIn: (listId: string) => number) => number
/** By the video, how many rows may start from reference images, and from text, beside others that start from a frame. */
export type StartsByRow = Readonly<Record<"images" | "text", ReadonlyMap<string, RowsOfVideo>>>

/**
 * The videos that a list of the user's pictures runs, beside a list that may be blank in a row: another column of theirs,
 * or one its creator left cells of blank. Lists of as many rows are read row by row, so where one of two pictures is blank
 * a row starts from the other, as a reference when that is where its wire lands; and beside the creator's words a row may
 * hold no picture. No more rows than the second longest of those lists has are such. Not a video with a picture of its
 * creator's in every run.
 */
function startsByRow(graph: PictureGraph, theirs: readonly PictureWire[], blankIn: PictureGraph["blankIn"]): StartsByRow {
  const isTheirs = new Set(theirs.map((w) => w.wire))
  const lists = byKeys(theirs.filter((w) => graph.runsPerItem(w.wire)), (w) => [w.wire.target])
  const onLists = new Set(graph.edges.filter((e) => lists(e.target).length > 0 && graph.runsPerItem(e)))
  // What a list brings to a run that another makes is a picture on the input its wire lands on. Each that its creator left
  // cells of blank is asked about alone, and what the rest bring to every run by the video itself.
  const alone = new Map([...onLists].filter((e) => !isTheirs.has(e) && blankIn(e).some((list) => typeof list === "number")).map((e, i) => [e, oneOf(e.target, i)] as const))
  const wires = graph.edges.flatMap((e) => (isTheirs.has(e) ? [] : [onLists.has(e) ? { ...e, data: { outputMode: "all" }, target: alone.get(e) ?? e.target } : e]))
  const noneGiven = () => false
  const startOf = (id: string) => graph.startOf(id, wires, noneGiven) ?? "text"
  const creators = byKeys([...alone.keys()], (e) => [e.target])
  const [images, text] = [new Map<string, RowsOfVideo>(), new Map<string, RowsOfVideo>()]
  for (const id of new Set([...onLists].map((e) => e.target))) {
    // Each picture of the user's once, however many wires bring it.
    const columns = [...new Map(lists(id).map((w) => [w.from, blankIn(w.wire)])).values()]
    const mayBeBlank = columns.filter((of) => of.length > 0)
    const beside = creators(id).map((e) => ({ of: blankIn(e), start: startOf(alone.get(e)!) }))
    const always = mayBeBlank.length + beside.length > 0 ? startOf(id) : "frame"
    if (always === "frame") continue
    const words = beside.filter(({ start }) => start === "text").map(({ of }) => of)
    // Beside words a list of the user's makes a row of each of its own, though none of those can be blank.
    const pictures = [...(words.length > 0 ? columns.map((of) => (of.length > 0 ? of : words.flat())) : mayBeBlank), ...beside.map(({ of }) => of)]
    const shared = (all: ReadonlyArray<ReadonlyArray<string | number>>): RowsOfVideo => (itemsIn) =>
      all.map((of) => Math.max(...of.map((list) => (typeof list === "string" ? itemsIn(list) : list)))).sort((a, b) => b - a)[1] ?? 0
    if (pictures.length > 1 && [...lists(id), ...beside].some(({ start }) => start === "images")) images.set(id, shared(pictures))
    if (words.length > 0 && mayBeBlank.length > 0 && always === "text") text.set(id, shared([...words, ...mayBeBlank]))
  }
  return { images, text }
}

/**
 * The plan for a graph, or undefined when its user can leave no picture out of it. `nodesPriced` is how many nodes the
 * listing reads for one run of each graph it prices: all of them, at its saved settings and at every choice of its fields.
 */
export function leftOutPlan(graph: PictureGraph, nodesPriced: number): LeftOutPlan | undefined {
  const { wires: theirs, toRead } = userPictures(graph)
  if (theirs.length === 0) return undefined
  const wiresOf = (wires: readonly PictureWire[]) => new Set(wires.map((w) => w.wire))
  const lists = wiresOf(theirs.filter((w) => graph.runsPerItem(w.wire)))
  const all = wiresOf(theirs)
  const byRow = startsByRow(graph, theirs, toRead ? graph.blankIn : () => [Infinity])
  const tooMany: LeftOutPlan = { apart: [], pricings: 0, wires: all, byItself: [wiresOf(theirs.filter((w) => w.start === "frame")), all], lists, byRow }
  if (!toRead) return tooMany

  const groups = groupsOf(theirs)
  const inOneRun = (wires: readonly PictureWire[]) => videosOf(wires).reduce((sum, video) => sum + (toRead.get(video) ?? 0), 0)
  if (groups.reduce((sum, wires) => sum + inOneRun(wires) * (1 + mixCount(picturesOf(wires).length)), 0) > LEFT_OUT_WIRES_READ_AT_MOST) return tooMany

  const runs = leftOutPictures(graph, groups)
  const isApart = groups.map((wires) => videosOf(wires).length === 1 && !wires.some((w) => lists.has(w.wire)))
  const fed = [...graph.writtenLists].map((listId) => [listId, graph.reachedFrom([listId])] as const)
  const together = groups.flatMap((wires, g): LeftOutGroup[] => {
    if (isApart[g] || runs[g]!.length === 0) return []
    const reaches = graph.reachedFrom(videosOf(wires))
    return [{ runs: runs[g]!, reaches, lists: new Set(fed.flatMap(([listId, ofList]) => ([...reaches].some((id) => ofList.has(id)) ? [listId] : []))) }]
  })
  const pricings = together.reduce((sum, group) => sum + group.runs.length * (1 + group.lists.size), 0)
  if (pricings * nodesPriced > LEFT_OUT_NODES_PRICED_AT_MOST) return tooMany
  const apart = runs.filter((_, g) => isApart[g])
  return {
    ...tooMany,
    pricings,
    apart: Array.from({ length: Math.max(0, ...apart.map((ofVideo) => ofVideo.length)) }, (_, run) => new Set(apart.flatMap((ofVideo) => [...(ofVideo[run] ?? [])]))),
    together,
  }
}

/** What a further item of a List adds to one part of the listing, read at one count of it (credits.ts :: furtherItemsIn). */
export interface FurtherItemPrice {
  readonly listId: string
  /**
   * Where it was read: 0 at the count the List was saved with, 1 and 2 at later ones, below 0 at one that runs only some
   * of its nodes again (minus the count); else the count that the items it is shared by lead up to.
   */
  readonly step: number
  readonly part: "preview" | "final"
  readonly credits: number
}

/** One run's listing, with each List's price per further item (the listing names the largest). */
export interface ListedRun {
  readonly listing: AppListingEstimate
  readonly items: ReadonlyArray<FurtherItemPrice>
}

/** A {@link LeftOutGroup} as priced: the nodes it reaches, in the run that has every picture and in its own runs. */
export interface PricedGroup {
  readonly given: AppListingEstimate
  /** With them the whole price of a further item of the Lists it holds: one of any other List costs the same in every run. */
  readonly runs: ReadonlyArray<ListedRun>
}

/**
 * The most a run costs whose user may leave pictures out. `given` is the run
 * that has them all; `leftOut` holds, per group of videos that share a picture
 * ({@link leftOutPictures}), the runs without some of that group's and with
 * every other. A group adds the most any one of its runs adds, so pictures no
 * two videos share are left out one by one, and one that two videos share is
 * out for both at once. Every figure is counted so on its own, each List's
 * price per further item included.
 */
export function mostOverPictures(given: ListedRun, leftOut: ReadonlyArray<PricedGroup>): AppListingEstimate {
  const most = (asGiven: number, addedBy: (run: ListedRun, group: PricedGroup) => number): number =>
    leftOut.reduce((sum, group) => sum + Math.max(0, ...group.runs.map((run) => addedBy(run, group))), asGiven)
  const part = (name: "preview" | "final" | "previewPerMinute" | "finalPerMinute") =>
    most(given.listing[name], (run, group) => run.listing[name] - group.given[name])

  const runs = [given, ...leftOut.flatMap((group) => group.runs)]
  const itemsOf = new Map(runs.map((run) => [run, byKeys(run.items, (item) => [JSON.stringify([item.listId, item.part])])] as const))
  const perItem = (part: FurtherItemPrice["part"]): number => {
    const read = new Map(runs.flatMap((run) => run.items.filter((item) => item.part === part).map((item) => [JSON.stringify([item.listId, item.step]), item] as const)))
    return Math.max(0, ...[...read.values()].map(({ listId, step }) => {
      const at = (run: ListedRun) => {
        const own = itemsOf.get(run)!(JSON.stringify([listId, part]))
        // A run that is not read there adds no more than where it is.
        return own.find((item) => item.step === step)?.credits ?? Math.max(0, ...own.map(({ credits }) => credits))
      }
      return most(at(given), (run) => at(run) - at(given))
    }))
  }
  return partwiseMax([given.listing, {
    preview: part("preview"),
    final: part("final"),
    previewPerMinute: part("previewPerMinute"),
    finalPerMinute: part("finalPerMinute"),
    previewPerItem: perItem("preview"),
    finalPerItem: perItem("final"),
  }])
}
