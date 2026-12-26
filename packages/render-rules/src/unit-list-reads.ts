/**
 * Which of a node's settings decide how many items its list output makes, for
 * the node as saved (decided 2026-12-25). A unit's manifest declares every
 * setting its count rule can read (`listReads`, over all of the rule's
 * branches); a node on one branch reads fewer (a split on its default model
 * never reads the other model's layer count). So the question a listing asks
 * — "can the app's user change this node's count by typing this setting?" —
 * is answered by running the unit's own rule on the node's own settings and
 * recording what it read (`settingsRead`), never by the declared superset.
 *
 * A rule that branches on the node's model names that field and the models
 * the unit runs (`UNIT_LIST_RULE_MODELS`): a model typed freely is priced per
 * model (`unitListOpenModels`), each with the settings it reads, and never
 * opens the count by itself.
 */
import { UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { UNIT_LIST_RULE_MODELS, UNIT_LIST_RULES, type UnitListRuleModels } from "./unit-list-rules"

/** The settings a rule read, by key; `all` when it listed the settings' keys (it could read any of them). */
export interface SettingsRead {
  readonly keys: ReadonlySet<string>
  readonly all: boolean
}

/** The settings (top-level keys of `data`) `rule` reads when run on `data`. `rule` must be pure. */
export function settingsRead(rule: (data: Readonly<Record<string, unknown>>) => unknown, data: Readonly<Record<string, unknown>> | null | undefined): SettingsRead {
  const keys = new Set<string>()
  let all = false
  const recorded = new Proxy({ ...(data ?? {}) }, {
    get: (target, key, receiver) => {
      if (typeof key === "string") keys.add(key)
      return Reflect.get(target, key, receiver)
    },
    has: (target, key) => {
      if (typeof key === "string") keys.add(key)
      return Reflect.has(target, key)
    },
    ownKeys: (target) => {
      all = true
      return Reflect.ownKeys(target)
    },
  })
  rule(recorded)
  return { keys, all }
}

/** The list outputs of a node unit of `type` an open count can be counted at: sized by a rule, with a limit. */
const sizedOutputsOf = (type: string | null | undefined) =>
  UNIT_LIST_OUTPUTS.flatMap((r) => (r.type === type && r.rule !== undefined && r.limit !== undefined ? [{ ...r, rule: r.rule }] : []))

/**
 * The model fields among `openKeys` that a list rule of a node unit of `type`
 * branches on, each with the models the unit runs: a listing prices the node
 * once per model.
 */
export function unitListOpenModels(type: string | null | undefined, openKeys: ReadonlySet<string>): readonly UnitListRuleModels[] {
  const found = new Map<string, UnitListRuleModels>()
  for (const row of sizedOutputsOf(type)) {
    const models: UnitListRuleModels | null = UNIT_LIST_RULE_MODELS[row.rule]
    if (models && openKeys.has(models.field)) found.set(models.field, models)
  }
  return [...found.values()]
}

/**
 * Whether one of `openKeys` (settings someone else types at run time) decides
 * how many items a list output of this node makes, for these settings: a key
 * the output's rule read when run on them. The rule's model field is left
 * out: an open model is priced per model (`unitListOpenModels`).
 */
export function unitListCountOpens(type: string | null | undefined, data: Readonly<Record<string, unknown>> | null | undefined, openKeys: ReadonlySet<string>): boolean {
  if (openKeys.size === 0) return false
  return sizedOutputsOf(type).some((row) => {
    const model = UNIT_LIST_RULE_MODELS[row.rule]?.field
    const read = settingsRead(UNIT_LIST_RULES[row.rule], data)
    return [...openKeys].some((key) => key !== model && (read.all || read.keys.has(key)))
  })
}
