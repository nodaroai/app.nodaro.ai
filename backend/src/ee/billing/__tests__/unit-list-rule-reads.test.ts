// @test-watches frontend/src/nodes/*/unit.json backend/src/nodes/*/price.ee.ts packages/render-rules/src/**
/**
 * A node unit's list output sized by a run rule declares, in its manifest, the
 * settings that rule reads to decide the count (`listReads`, generated into
 * `UNIT_LIST_OUTPUTS` as `reads`). A published app's "up to" price counts the
 * most a run can make only when its user types one of THOSE settings (decided
 * 2026-12-25), so a rule that reads a setting its unit does not declare would
 * list an "up to" below what a run can cost.
 *
 * Behavioural, not a reading of the source: each rule is run over settings
 * that reach every one of its branches (`SETTINGS`, by the rule's own name),
 * through the recording proxy the listing itself uses (`settingsRead`,
 * `@nodaro/render-rules`). For the COUNT rule: a read of a key the manifest
 * does not declare fails, and so does a declared key no branch reads (a
 * declaration gone stale), a rule that lists the settings' keys (it could read
 * any), and a rule with no settings here.
 *
 * The unit's HOLD rule (its price.ee.ts `creditId`: the node's own line) is
 * held the same way: every setting it reads is a declared count setting, an
 * app field of the unit (a select or a bounded number the range enumerates),
 * or listed in `PRICED_AS_SAVED` with why; and with the count left open it
 * prices no less than it does for any count settings in the table, the
 * model's own apart (a typed model is priced once per model), as the limit is
 * never below the rule's count for them.
 *
 * What a hand-written table cannot catch: a branch none of its rows reaches.
 * A rule that gains a branch (a new model, a new setting that takes over the
 * count) needs a row here that reaches it; until then its reads, and its price
 * on that branch, go unchecked. A rule with no rows at all fails.
 */
import { describe, expect, it } from "vitest"
import { UNIT_LIST_OUTPUTS, UNIT_LIST_RULE_MODELS, UNIT_LIST_RULES, settingsRead, withOpenListCount, type UnitListRule } from "@nodaro/render-rules"
import { UNIT_PRICES } from "../../nodes/_generated/prices.js"
import { unitDescriptorOf } from "../../../lib/unit-descriptors.js"

/** Settings that reach each branch of a rule: every key a branch can read is present in at least one. */
const SETTINGS: Readonly<Record<UnitListRule, ReadonlyArray<Record<string, unknown>>>> = {
  // The default model by Max layers; the other model by its layer count, by its layer descriptions, and deciding by itself.
  "layer-split-layers": [
    {},
    { maxLayers: 5, size: "2K", prompt: "the people" },
    { provider: "seedream-5.5", maxLayers: 99 },
    { provider: "nano-banana-3", resolution: "2K" },
    { provider: "nano-banana-3", numLayers: 4 },
    { provider: "nano-banana-3", numLayers: "auto", layerPrompts: ["the sky", "the house", "the tree"] },
    { provider: "nano-banana-3", numLayers: 3, layerPrompts: ["the sky", "the house", "the tree"], maxLayers: 7 },
  ],
  // Names given, none given (a marked copy alone), and more than a run takes.
  "object-segment-cutouts": [
    {},
    { objects: [], resolution: "4K", placement: "centered", prompt: "keep the shadows" },
    { objects: ["the mug", "the lamp"], resolution: "1K" },
    { objects: ["a", "b", "c", "d", "e", "f", "g"] },
  ],
}

/**
 * Settings a unit's hold rule reads that are neither count settings nor app fields: an app cannot offer
 * them in its builder, and one exposed through the API as free text is priced as saved. `<type>: key → why`.
 */
const PRICED_AS_SAVED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "split-into-layers": { resolution: "the other model's size: not an app field of the unit" },
}

const sized = UNIT_LIST_OUTPUTS.flatMap((row) => (row.rule !== undefined ? [{ ...row, rule: row.rule }] : []))
const cases = sized.map((row) => [`${row.type}.${row.pip}`, row] as const)

/** Every key `rule` reads over `rows`; fails a rule that lists its settings' keys. */
function readsOver(name: string, rule: (data: Readonly<Record<string, unknown>>) => unknown, rows: ReadonlyArray<Record<string, unknown>>): Set<string> {
  const read = new Set<string>()
  for (const settings of rows) {
    const r = settingsRead(rule, settings)
    expect(r.all, `${name} lists its settings' keys: it could read any of them, so its reads cannot be declared`).toBe(false)
    for (const key of r.keys) read.add(key)
  }
  return read
}

/** `settings` with its count settings (`keys`) replaced by `from`'s: present ones copied, absent ones removed. */
function withCountSettings(settings: Record<string, unknown>, from: Record<string, unknown>, keys: ReadonlyArray<string>): Record<string, unknown> {
  const out = { ...settings }
  for (const key of keys) {
    if (key in from) out[key] = from[key]
    else delete out[key]
  }
  return out
}

describe("a list output's rule reads only the settings its unit declares", () => {
  it("there are sized list outputs, and each rule has settings here", () => {
    expect(sized.length).toBeGreaterThan(0)
    for (const row of sized) expect(SETTINGS[row.rule]?.length ?? 0, `${row.type}.${row.pip}: add settings for "${row.rule}"`).toBeGreaterThan(0)
  })

  it.each(cases)("%s: the count rule", (name, row) => {
    const declared = new Set(row.reads ?? [])
    const read = readsOver(name, UNIT_LIST_RULES[row.rule], SETTINGS[row.rule])
    // A read the manifest does not declare: add the key to the output's listReads in unit.json.
    expect([...read].filter((key) => !declared.has(key))).toEqual([])
    // A declared key no branch reads: remove it, or add the settings that reach the branch.
    expect([...declared].filter((key) => !read.has(key))).toEqual([])
    // The rule's model field is one of its declared reads.
    const models = UNIT_LIST_RULE_MODELS[row.rule]
    if (models) expect(declared.has(models.field), `${name}: its model field is a count setting`).toBe(true)
  })

  it.each(cases)("%s: the unit's hold rule reads count settings, app fields, or settings listed as priced as saved", (name, row) => {
    const hold = UNIT_PRICES[row.type]?.creditId
    expect(hold, `${name}: a unit priced by its settings`).toBeTypeOf("function")
    const rows = SETTINGS[row.rule]
    const read = readsOver(name, (data) => hold!(data), [...rows, ...rows.map((s) => withOpenListCount(s))])
    const allowed = new Set([
      ...(row.reads ?? []),
      ...(unitDescriptorOf(row.type)?.appFields ?? []).map((f) => f.field),
      ...Object.keys(PRICED_AS_SAVED[row.type] ?? {}),
    ])
    expect([...read].filter((key) => !allowed.has(key))).toEqual([])
    // An entry no longer read is removed, so the list only names what is priced as saved.
    expect(Object.keys(PRICED_AS_SAVED[row.type] ?? {}).filter((key) => !read.has(key))).toEqual([])
  })

  it.each(cases)("%s: with the count left open, the limit and the hold are never below any count settings in the table", (name, row) => {
    const price = UNIT_PRICES[row.type]!
    const cost = (data: Record<string, unknown>) => {
      const id = price.creditId!(data)
      const credits = (price.staticCosts as Readonly<Record<string, number>>)[id]
      expect(credits, `${name}: ${id} is a priced row`).toBeTypeOf("number")
      return credits!
    }
    const model = UNIT_LIST_RULE_MODELS[row.rule]?.field
    const countKeys = (row.reads ?? []).filter((key) => key !== model)
    const rows = SETTINGS[row.rule]
    for (const settings of rows) {
      const open = cost(withOpenListCount(settings))
      for (const from of rows) {
        const typed = withCountSettings(settings, from, countKeys)
        expect(open, `${name}: ${JSON.stringify(typed)}`).toBeGreaterThanOrEqual(cost(typed))
        expect(row.limit!, `${name}: ${JSON.stringify(typed)}`).toBeGreaterThanOrEqual(UNIT_LIST_RULES[row.rule](typed))
      }
    }
  })
})
