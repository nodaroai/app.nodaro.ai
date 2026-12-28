/**
 * Where the two run engines read one graph otherwise than each other. The
 * browser runs one node's own Run, the server every run of more nodes, and a
 * price asked before a run reads the graph as the engine that will run it does
 * (`video-run-start.ts`, `video-start-outputs.ts`).
 *
 * Each field is one fact of the two input resolvers (the editor's
 * `workflow-editor/node-input-resolver.ts`, the server's
 * `workflow-engine/input-resolver.ts`), and goes when they read alike. What an
 * engine reads off a node (a frozen Teleport, a Scene, a Preview) is its
 * readers' to say (`VideoStartReaders`).
 */
import { FAN_OUT_EACH_TYPES } from "@nodaro/shared/nodes"

export interface RunEngineReading {
  /**
   * Whether the mode of a wire from or into a List is followed: Selected, an
   * item or a Bundle out of it is one value for every run, and Selected or an
   * item into a column is its only row. Else each run takes its own row, and the
   * column the whole list.
   */
  readonly followsListModes: boolean
  /** Whether a wire that names none of a List's columns hands on the first one, row by row. Else it hands on its first cell. */
  readonly listsFirstColumn: boolean
  /** Whether such a wire brings a picture when the first column is of pictures. Else it brings words, but on an input that names a place for a picture. */
  readonly typesUnnamedColumn: boolean
  /**
   * Whether a List by itself is the first cell of its table, whatever column a
   * wire names: that cell fills another List's column, and a node wired to a
   * later column gets none. Else it is the first cell of the column named.
   */
  readonly readsFirstCell: boolean
  /**
   * Whether the older `in` wire of a List brings the list its source holds,
   * without the blanks. Else it brings the one value, split into rows (Generate
   * Text's items come whole either way), and is not read for a wire that names
   * no output of the List.
   */
  readonly listsOlderWire: boolean
  /** Whether a list of one item is its one value, though the wire picks that item twice: one run, and one row of a List's column. */
  readonly countsBeforePick: boolean
  /** The list nodes that run a video once per item through a Text Prompt they fill in. */
  readonly textPromptLists: ReadonlySet<string>
  /** Of several such lists, whether the longest makes the runs. Else the first wired. */
  readonly longestTextPromptList: boolean
  /** Whether the members of a Group or a Collect are a list, whatever their medium: a run each on an Each wire, a row each in a List's column. Else the first is handed on. */
  readonly listsMembers: boolean
  /**
   * Whether a picture that comes through a frozen Teleport pair is placed by the
   * output it left its node from. Else it is placed by the pair's own, which is
   * no picture lane of a Group or a scraper.
   */
  readonly placesPastFrozenPair: boolean
  /** Whether a mask wired to an input that names no place for a picture is the start frame. Else its link is written in the prompt. */
  readonly startsFromMasks: boolean
  /** Whether the characters, places and objects that a Scene names are sent beside what it hands on. */
  readonly sendsSceneCast: boolean
  /** Whether a picture of an ad or a post is the start frame on an input of reference images too. Else it is a reference image there. */
  readonly startsFromScrapes: boolean
  /** Whether reference images put in order by hand are, on any input of theirs, the pictures their nodes show. Else on the older `references` input alone. */
  readonly ordersImageReferences: boolean
}

/** One node's own Run, in the browser. */
export const BROWSER_READING: RunEngineReading = {
  followsListModes: true,
  listsFirstColumn: false,
  typesUnnamedColumn: true,
  readsFirstCell: false,
  listsOlderWire: true,
  countsBeforePick: false,
  textPromptLists: FAN_OUT_EACH_TYPES,
  longestTextPromptList: true,
  listsMembers: true,
  placesPastFrozenPair: true,
  startsFromMasks: true,
  sendsSceneCast: false,
  startsFromScrapes: false,
  ordersImageReferences: false,
}

/** Every other run, on the server. */
export const SERVER_READING: RunEngineReading = {
  followsListModes: false,
  listsFirstColumn: true,
  typesUnnamedColumn: false,
  readsFirstCell: true,
  listsOlderWire: false,
  countsBeforePick: true,
  textPromptLists: new Set(["list", "split-text"]),
  longestTextPromptList: false,
  listsMembers: false,
  placesPastFrozenPair: false,
  startsFromMasks: false,
  sendsSceneCast: true,
  startsFromScrapes: true,
  ordersImageReferences: true,
}
