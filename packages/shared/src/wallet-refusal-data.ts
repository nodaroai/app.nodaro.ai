/**
 * What a deployment's external wallet said when it declined a run (its
 * reason, its offer and the offer's link) belongs to the person who ran it.
 * It is kept with the run, in the run's node states and jobs, where they and
 * their agents read it, and never with the workflow: a workflow's saved
 * graph is what a published app, a template, a view link or a copy hands to
 * other people. So the places a run writes it into node data lose it on a
 * graph's way in, and nothing else does:
 *
 *  - node data's own `walletRefusal` (a live failure's), `failedClipsWalletRefusal`
 *    and `__listWalletRefusals` (a list run's, row by row);
 *  - a list row's stamp (`__listResultStamps[i].walletRefusal`);
 *  - a Clip Pack take (`generatedResults[i].failedClipsWalletRefusal`) and its
 *    declined clips (`generatedResults[i].failedClipList[j].walletRefusal`);
 *  - a failed job's credits hint (`errorHint`), which keeps only what the
 *    hint of a decline that said nothing holds: its kind and its code.
 *
 * A value of the same name anywhere else in node data (a field of an HTTP or
 * LLM node's JSON result, a List item) is the person's own and is kept as it
 * stands. Every save applies it (`stripTransientRuntimeData`, the editor's
 * and the server's), and so does the server's one funnel for a graph anyone
 * but its author receives (`ugcPublishedGraph`), whichever client wrote the
 * graph. A graph that holds none of it comes back as it is: the same array,
 * nodes and data, nothing copied.
 */

/** Node data's own fields that hold what a deployment's external wallet said. */
export const WALLET_REFUSAL_DATA_KEYS: ReadonlySet<string> = new Set(["walletRefusal", "failedClipsWalletRefusal", "__listWalletRefusals"])

/** The same fields as a list, built once: every save asks each node for them, and a clean node allocates nothing. */
const WALLET_REFUSAL_DATA_KEY_LIST: readonly string[] = [...WALLET_REFUSAL_DATA_KEYS]

/** A row's (a list row's stamp, a declined clip's) own field that holds what the wallet said. */
const ROW_REFUSAL_KEY = "walletRefusal"

/** The credits hint of a run a deployment's external wallet declined (backend `walletCreditsHint`). */
const CREDITS_HINT_KIND = "credits"
const WALLET_DENIED_CODE = "external_wallet_denied"

type NodeData = Readonly<Record<string, unknown>>

function isPlainRecord(value: unknown): value is NodeData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** `record` without its own `key`; the same object when it has none. */
function withoutKey(record: unknown, key: string): unknown {
  if (!isPlainRecord(record) || !Object.hasOwn(record, key)) return record
  // fromEntries defines each key as the copy's own, so a "__proto__" key stays a key.
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
}

/** Each item of `value` through `row`; the same array when no item changed, and `value` itself when it is no array. */
function mapRows(value: unknown, row: (item: unknown) => unknown): unknown {
  if (!Array.isArray(value)) return value
  let rows: unknown[] | undefined
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i]
    const next = row(item)
    if (next === item) continue
    rows ??= value.slice()
    rows[i] = next
  }
  return rows ?? value
}

/** A list row's stamp, or a declined clip, without its refusal; the same row when it holds none. */
function rowWithoutRefusal(row: unknown): unknown {
  return withoutKey(row, ROW_REFUSAL_KEY)
}

/** Whether node data holds one of its own wallet fields: a plain loop over the list built once. */
function holdsOwnRefusalField(data: NodeData): boolean {
  for (let i = 0; i < WALLET_REFUSAL_DATA_KEY_LIST.length; i++) {
    if (Object.hasOwn(data, WALLET_REFUSAL_DATA_KEY_LIST[i])) return true
  }
  return false
}

/** Whether a hint holds an own key besides its kind and code: a plain loop, so a bare hint allocates nothing. */
function holdsMoreThanKindAndCode(hint: NodeData): boolean {
  for (const key in hint) {
    if (Object.hasOwn(hint, key) && key !== "kind" && key !== "code") return true
  }
  return false
}

/** A wallet decline's credits hint as a decline that said nothing carries it: its kind and code alone. Any other hint as it is. */
function bareWalletHint(hint: unknown): unknown {
  if (!isPlainRecord(hint) || hint.kind !== CREDITS_HINT_KIND || hint.code !== WALLET_DENIED_CODE) return hint
  return holdsMoreThanKindAndCode(hint) ? { kind: CREDITS_HINT_KIND, code: WALLET_DENIED_CODE } : hint
}

/** A Clip Pack take without the refusal of its first declined clip, nor of each declined clip it lists. */
function takeWithoutRefusals(take: unknown): unknown {
  if (!isPlainRecord(take)) return take
  const clips = mapRows(take.failedClipList, rowWithoutRefusal)
  if (clips === take.failedClipList) return withoutKey(take, "failedClipsWalletRefusal")
  const entries = Object.entries(take).flatMap(([key, value]): Array<[string, unknown]> =>
    key === "failedClipsWalletRefusal" ? [] : [[key, key === "failedClipList" ? clips : value]],
  )
  return Object.fromEntries(entries)
}

/**
 * One node's `data` without what a deployment's external wallet said, in the
 * places listed above. Pure: the input is never changed, and data that holds
 * none of it is returned as it is (the same object), so a node no wallet
 * declined is saved exactly as before.
 */
export function nodeDataWithoutWalletRefusals<D extends object>(data: D): D {
  if (!isPlainRecord(data)) return data
  const hint = bareWalletHint(data.errorHint)
  const stamps = mapRows(data.__listResultStamps, rowWithoutRefusal)
  const takes = mapRows(data.generatedResults, takeWithoutRefusals)
  // Data that holds none of it allocates nothing on its way: the row functions are the module's
  // own, and the field check a plain loop over a list built once.
  if (!holdsOwnRefusalField(data) && hint === data.errorHint && stamps === data.__listResultStamps && takes === data.generatedResults) return data
  const replaced: Readonly<Record<string, unknown>> = { errorHint: hint, __listResultStamps: stamps, generatedResults: takes }
  const entries = Object.entries(data).flatMap(([key, value]): Array<[string, unknown]> => {
    if (WALLET_REFUSAL_DATA_KEYS.has(key)) return []
    return [[key, Object.hasOwn(replaced, key) ? replaced[key] : value]]
  })
  // fromEntries defines each key as the copy's own, so a "__proto__" key stays a key.
  return Object.fromEntries(entries) as D
}

/** A node without what a deployment's external wallet said in its data; the same node when its data holds none. */
export function nodeWithoutWalletRefusals<N extends object>(node: N): N {
  const data: unknown = (node as { readonly data?: unknown }).data
  if (!isPlainRecord(data)) return node
  const kept = nodeDataWithoutWalletRefusals(data)
  return kept === data ? node : { ...node, data: kept }
}

/** One item of a graph's node list without the refusals its data holds; anything but an object as it is. */
function graphNodeWithoutRefusals(node: unknown): unknown {
  return typeof node === "object" && node !== null ? nodeWithoutWalletRefusals(node) : node
}

/** A graph's nodes without what a deployment's external wallet said; the same array when no node holds any. */
export function nodesWithoutWalletRefusals<A extends ReadonlyArray<object>>(nodes: A): A {
  return mapRows(nodes, graphNodeWithoutRefusals) as A
}
