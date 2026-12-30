/**
 * The lengths, sizes and shapes a run of a published app is made with. One the app was saved with and does not offer
 * moves to one it does, as it moves on the app's own page (`appSettingCorrection`, @nodaro/render-rules: the rule of
 * the page's cards), so the app makes the same whether its page, the API, the SDK, the CLI or MCP runs it. Its
 * listing reads the saved settings the same way (ee/billing/credits.ts).
 *
 * A moved setting becomes a value of the run, as the page sends it: whatever checks, holds, makes or shows the run
 * after this reads what it is made with. What the caller sends is never moved: a value the app does not offer keeps
 * its own answer, and a field sent as null runs at its model's own.
 */
import { appInputItems, appOfferedValues, appSettingCorrection, isAppSettingField, readLeftOutChoices, withNamedHandles, type AppSettingRun, type VideoRunStart } from "@nodaro/render-rules"
import { canonicalExposedFieldKey, flattenItems } from "@nodaro/shared/apps"
import { withRunOverrides } from "@nodaro/shared/nodes"
import { normalizeLegacyNodeTypes } from "../services/workflow-engine/normalize-node-types.js"
import { videoRunStartsOf } from "../services/workflow-engine/video-run-start.js"
import { exposedMediaNodeIds } from "./exposed-media-nodes.js"
import { nodaroTransparentAvailable } from "./nodaro-transparent-available.js"
import { routeChoicesNow } from "./route-choices.js"

type Data = Record<string, unknown>

/** Each node's values in a run, by node id and field. */
export type RunValues = Readonly<Record<string, Readonly<Data>>>

interface AppNode {
  readonly id: string
  readonly type: string
  readonly data?: Data
  readonly parentId?: string | null
}
interface AppWire {
  readonly source: string
  readonly target: string
  readonly sourceHandle?: string | null
  readonly targetHandle?: string | null
}

/** A published version, and which of its nodes a run makes. */
export interface AppRunGraph {
  readonly nodes: readonly AppNode[]
  readonly wires: readonly AppWire[]
  /** Its `snapshot_settings`: the fields the app shows, and the choices it leaves out. */
  readonly settings: unknown
  /** The nodes the run executes; every node when undefined. */
  readonly runNodeIds?: readonly string[]
}

/**
 * A size may decide which lengths are left, and a length which sizes: the page draws its cards again after each move
 * until none moves. Two that keep sending each other back never settle; the run then keeps where they stand, and is
 * refused if that is a choice the app leaves out.
 */
const ROUNDS_AT_MOST = 10

const dataOf = (node: { readonly data?: unknown } | undefined): Data => (node?.data ?? {}) as Data

/** A length, a size or a shape the app shows to its user, with the publisher's restriction. */
interface ShownSetting {
  readonly nodeId: string
  readonly field: string
  /** The key the app names it by. */
  readonly savedAs: string
  readonly allowedValues?: Parameters<typeof appOfferedValues>[3]
}

function shownSettings(nodes: readonly AppNode[], settings: unknown): readonly ShownSetting[] {
  const { presentationSettings } = (settings ?? {}) as { readonly presentationSettings?: Parameters<typeof appInputItems>[0] }
  const typeOf = new Map(nodes.map((n) => [n.id, n.type]))
  return flattenItems(appInputItems(presentationSettings, [])).flatMap((item) => {
    if (item.type !== "field") return []
    const { nodeId, field: savedAs, allowedValues } = item
    const field = canonicalExposedFieldKey(typeOf.get(nodeId), savedAs)
    return isAppSettingField(typeOf.get(nodeId), field) ? [{ nodeId, field, savedAs, allowedValues }] : []
  })
}

/** The settings of one app, for every run made of it. */
export interface OfferedAppSettings {
  /** The values of a run that is sent `sent`: those, with every setting the app moves beside them; `sent` itself where none moves. */
  readonly valuesOf: (sent?: RunValues) => RunValues | undefined
  /** The same for a great many runs, which differ in a node or two: what each node is given is worked out once. */
  readonly valuesOfEach: (sent: RunValues) => RunValues
  /** What one of them holds in a run that sets its node's other fields to `beside` and leaves it alone. */
  readonly leftAlone: (nodeId: string, field: string, beside: Data) => unknown
}

/** `hiddenOf`: the choices each model is not offered right now, never what a setting moves to. */
export function offeredAppSettings(app: AppRunGraph, hiddenOf?: AppSettingRun["hiddenOf"]): OfferedAppSettings {
  const nodes = normalizeLegacyNodeTypes(app.nodes)
  const savedById = new Map(nodes.map((n) => [n.id, n]))
  const shown = shownSettings(nodes, app.settings)
  const leftOut = readLeftOutChoices(app.settings)
  const wires = withNamedHandles(app.wires)
  const ran = app.runNodeIds && new Set(app.runNodeIds)
  const transparentRuns = nodaroTransparentAvailable()
  let asked: ReadonlySet<string> | undefined
  /** What a video starts from. A picture the app asks for counts as added, as it does on the page, which does not run without it. */
  const startsIn = (graph: readonly AppNode[]) => {
    const inputs = (asked ??= exposedMediaNodeIds(app.settings as Data | null | undefined, nodes))
    return videoRunStartsOf(graph, wires, new Set(graph.flatMap((n) => (dataOf(n).skipped !== true && (!ran || ran.has(n.id)) ? [n.id] : []))), (id) => inputs.has(id))
  }

  /** What the page writes over a setting, in a run whose nodes are those of `nodeOf`. */
  const moveOf = ({ nodeId, field, allowedValues }: ShownSetting, nodeOf: (id: string) => AppNode | undefined, start: () => VideoRunStart | undefined): Data | undefined => {
    const node = nodeOf(nodeId)
    const offered = appOfferedValues(leftOut, nodeId, field, allowedValues, (id, key) => dataOf(nodeOf(id))[key])
    return appSettingCorrection({ nodeType: node?.type, field, data: dataOf(node), saved: dataOf(savedById.get(nodeId)), allowedValues: offered }, { start, hiddenOf, transparentRuns })
  }

  const correct = (sent: RunValues | undefined, among: readonly ShownSetting[]): RunValues | undefined => {
    const isSent = (nodeId: string, key: string) => sent?.[nodeId] !== undefined && Object.hasOwn(sent[nodeId], key)
    const left = among.filter(({ nodeId, field, savedAs }) => !isSent(nodeId, field) && !isSent(nodeId, savedAs))
    let values = sent
    for (let round = 0; left.length > 0 && round < ROUNDS_AT_MOST; round++) {
      const asRun = normalizeLegacyNodeTypes(withRunOverrides(nodes, values))
      const nodeById = new Map(asRun.map((n) => [n.id, n]))
      let startOf: ReturnType<typeof startsIn> | undefined
      const moved = new Map<string, Data>()
      for (const setting of left) {
        const { nodeId } = setting
        const patch = moveOf(setting, (id) => nodeById.get(id), () => (startOf ??= startsIn(asRun))(nodeId))
        for (const [key, value] of Object.entries(patch ?? {})) {
          // A setting a run clears is a null among its values.
          if (!isSent(nodeId, key)) moved.set(nodeId, { ...moved.get(nodeId), [key]: value ?? null })
        }
      }
      if (moved.size === 0) break
      values = { ...values, ...Object.fromEntries([...moved].map(([nodeId, patch]) => [nodeId, { ...values?.[nodeId], ...patch }])) }
    }
    return values
  }
  const valuesOf: OfferedAppSettings["valuesOf"] = (sent) => correct(sent, shown)

  const shownOn = new Map<string, ShownSetting[]>()
  for (const setting of shown) shownOn.set(setting.nodeId, [...(shownOn.get(setting.nodeId) ?? []), setting])
  const known = new Map<string, Readonly<Data> | undefined>()
  const valuesOfNode = (nodeId: string, sent: Readonly<Data> | undefined): Readonly<Data> | undefined => {
    const key = JSON.stringify([nodeId, sent])
    if (!known.has(key)) known.set(key, correct(sent && { [nodeId]: sent }, shownOn.get(nodeId) ?? [])?.[nodeId])
    return known.get(key)
  }
  const valuesOfEach: OfferedAppSettings["valuesOfEach"] = (sent) => {
    // A choice left out at publish may tie the settings of two nodes.
    if (leftOut) return valuesOf(sent) ?? {}
    return Object.fromEntries([...new Set([...shownOn.keys(), ...Object.keys(sent)])].flatMap((nodeId) => {
      const values = valuesOfNode(nodeId, sent[nodeId])
      return values ? [[nodeId, values] as const] : []
    }))
  }

  let savedStarts: ReturnType<typeof startsIn> | undefined
  const shownById = new Map([...shown].reverse().map((setting) => [`${setting.nodeId}\u0000${setting.field}`, setting]))
  const leftAlone: OfferedAppSettings["leftAlone"] = (nodeId, field, beside) => {
    const saved = savedById.get(nodeId)
    const [node] = saved ? normalizeLegacyNodeTypes(withRunOverrides([saved], { [nodeId]: beside })) : []
    const setting = shownById.get(`${nodeId}\u0000${field}`)
    const patch = setting && moveOf(setting, (id) => (id === nodeId ? node : savedById.get(id)), () => (savedStarts ??= startsIn(nodes))(nodeId))
    return (patch && Object.hasOwn(patch, field) ? patch : dataOf(node))[field]
  }

  return { valuesOf, valuesOfEach, leftAlone }
}

/** The values of a run started now: with the choices each model is offered at this moment. */
export async function withAppRunSettings(app: AppRunGraph, sent: RunValues | undefined): Promise<RunValues | undefined> {
  if (shownSettings(normalizeLegacyNodeTypes(app.nodes), app.settings).length === 0) return sent
  const choices = await routeChoicesNow()
  return offeredAppSettings(app, (model) => choices.hiddenFor(model)).valuesOf(sent)
}
