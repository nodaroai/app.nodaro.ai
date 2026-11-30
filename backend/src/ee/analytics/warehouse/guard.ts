import { isDerived, type CopiedField, type DerivedField, type WarehouseField, type WarehouseTable } from "./types.js"

/**
 * What may never leave for the warehouse, whatever the map says. A field is
 * refused when one of the words of its name or of what it reads names
 * something personal, secret or written by a user. The JSON the map may reach
 * into is a job's `input_data`, only for the keys that say what the run was
 * (never the prompt, never the files), and what the mailing tool was told of an
 * account (`sent`), which is four words of ours.
 */
const FORBIDDEN_WORDS: ReadonlySet<string> = new Set([
  "email", "emails", "mail", "phone", "address", "addresses", "ip", "agent",
  "name", "names", "fullname", "firstname", "lastname", "username", "slug", "avatar",
  "prompt", "prompts", "input", "inputs", "output", "outputs", "caption", "text", "content",
  "description", "comment", "comments", "title", "note", "notes", "message", "messages",
  "error", "errors", "hint", "detail", "details", "metadata", "raw", "payload",
  "token", "tokens", "secret", "secrets", "password", "key", "keys", "cookie", "cookies",
  "fingerprint", "card", "iban", "receipt", "url", "urls", "path", "paths", "location",
])

/** The words the warehouse's language keeps for itself: a question that names one without quotes is refused, so no table or column is called by one. */
const RESERVED_WORDS: ReadonlySet<string> = new Set(
  ("all and any array as asc assert_rows_modified at between by case cast collate contains create cross cube current default define desc distinct " +
    "else end enum escape except exclude exists extract false fetch following for from full group grouping groups hash having if ignore in inner " +
    "intersect interval into is join lateral left like limit lookup merge natural new no not null nulls of on or order outer over partition preceding " +
    "proto qualify range recursive respect right rollup rows select set some struct tablesample then to treat true unbounded union unnest using when " +
    "where window with within").split(" "),
)

/** The keys of each JSON column that may be read: of `jobs.input_data` those that say what a run was, and nothing about what the person asked for. */
const JSON_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  input_data: new Set(["type", "resolvedModel", "provider", "llmModel", "model"]),
  sent: new Set(["customerStage", "riskOfLeaving", "reachedAha", "nextBestAction"]),
}

/**
 * The columns a derived field may read without sending. An error's text: what
 * leaves is which of a few kinds it was. An email: what leaves is whether the
 * account is the company's own.
 */
const DERIVED_READS: ReadonlySet<string> = new Set(["status", "error_message", "role", "email", "name", "once_key"])

/**
 * Columns whose name says something that may not leave and which may, each
 * with why. A visit's paths are stored without anything that opens a private
 * thing (ee/journey/arrival.ts).
 */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  ["visits.landing_path", "the page a visit began on, hidden ids, tokens and names"],
  ["pageviews.path", "a page of a visit, hidden ids, tokens and names"],
  ["journey_events.step", "the column `name` holds one of seven steps, never a person's name"],
  ["checks.check_id", "the column `name` holds which check it is, never a person's name"],
  ["clarity_days.error_sessions", "how many visits had a script error: a count, never an error's text"],
  ["clarity_days.counted_of", "the column `key` holds a page, a source, a channel or a device, never a secret"],
])

const JSON_READ = /^([a-z_]+)->>([A-Za-z]+)$/
const COLUMN = /^[a-z][a-z0-9_]*$/
const VALUE = /^[a-z][a-z0-9_]{1,40}$/
const MAX_VALUES = 20

/** The words of an identifier: `firstTouch_channel` is first, touch, channel. */
function wordsOf(identifier: string): string[] {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}

const forbiddenWord = (...identifiers: readonly string[]): string | undefined =>
  identifiers.flatMap(wordsOf).find((w) => FORBIDDEN_WORDS.has(w))

const namesPersonal = (word: string): string => `"${word}" names something that may not leave the app database`

function copiedProblem(field: CopiedField): string | null {
  const json = JSON_READ.exec(field.select)
  if (json) {
    const [, column = "", key = ""] = json
    if (!Object.hasOwn(JSON_KEYS, column) || !JSON_KEYS[column]?.has(key)) return `reads the key "${key}" of ${column}, which is not one of the declared keys`
  } else if (!COLUMN.test(field.select)) {
    return `reads "${field.select}", which is neither a plain column nor a declared key of a JSON column`
  }
  const bad = forbiddenWord(field.name, ...(json ? [] : [field.select]))
  return bad ? namesPersonal(bad) : null
}

function derivedProblem(field: DerivedField): string | null {
  const bad = forbiddenWord(field.name)
  if (bad) return namesPersonal(bad)
  const unread = field.from.find((c) => !DERIVED_READS.has(c))
  if (unread) return `is worked out from "${unread}", which no derived column may read`
  if (field.values.length === 0 || field.values.length > MAX_VALUES) return `must list between 1 and ${MAX_VALUES} values it can take`
  const odd = field.values.find((v) => !VALUE.test(v))
  return odd ? `"${odd}" is not a plain word` : null
}

/** Why a field may not be exported, or null when it may. `table` is the warehouse table it is of. */
export function fieldProblem(field: WarehouseField, table = ""): string | null {
  if (!COLUMN.test(field.name)) return `${field.name}: the column name must be lower case words joined by _`
  if (RESERVED_WORDS.has(field.name)) return `${field.name}: is a word of the warehouse's own language`
  const allowed = !isDerived(field) && COLUMN.test(field.select) && ALLOWED.has(`${table}.${field.name}`)
  const problem = allowed ? null : isDerived(field) ? derivedProblem(field) : copiedProblem(field)
  if (problem) return `${field.name}: ${problem}`
  if (field.reason.trim().length < 15) return `${field.name}: the reason must say why it is needed`
  return null
}

function duplicates(names: readonly string[]): string[] {
  return [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
}

/** The copied field of a warehouse column that is read straight from a plain column, or null. */
export function plainField(table: WarehouseTable, name: string): CopiedField | null {
  const field = table.fields.find((f) => f.name === name)
  return field && !isDerived(field) && COLUMN.test(field.select) ? field : null
}

/** The tables whose rows can be a person's through the browser's random id. */
export const visitorTables = (tables: readonly WarehouseTable[]): readonly WarehouseTable[] =>
  tables.filter((t) => t.visitorColumn !== undefined && t.personColumn !== null)

function historyProblem(table: WarehouseTable): string | null {
  const { copy } = table
  if (copy.kind !== "history") return null
  const by = table.fields.find((f): f is CopiedField => !isDerived(f) && f.select === copy.by)
  if (by?.type !== "TIMESTAMP") return `it is read by "${copy.by}", which is not one of its time columns`
  return copy.windowDays >= 1 ? null : "its window must be at least a day"
}

function tableProblems(table: WarehouseTable): string[] {
  const about = (text: string): string => `${table.name}: ${text}`
  const history = historyProblem(table)
  return [
    ...(COLUMN.test(table.name) ? [] : [about("the table name must be lower case words joined by _")]),
    ...(RESERVED_WORDS.has(table.name) ? [about("its name is a word of the warehouse's own language")] : []),
    ...(table.fields.length > 0 ? [] : [about("exports no column")]),
    ...duplicates(table.fields.map((f) => f.name)).map((name) => `${table.name}.${name}: named twice`),
    ...table.fields.map((f) => fieldProblem(f, table.name)).filter((p): p is string => p !== null).map((p) => `${table.name}.${p}`),
    ...(table.personColumn === null || plainField(table, table.personColumn) ? [] : [about(`its person column "${table.personColumn}" is not exported`)]),
    ...(table.visitorColumn === undefined || plainField(table, table.visitorColumn) ? [] : [about(`its visitor column "${table.visitorColumn}" is not exported`)]),
    ...(table.key.length > 0 ? [] : [about("names no key")]),
    ...table.key.filter((key) => !plainField(table, key)).map((key) => about(`its key column "${key}" is not exported as it is`)),
    ...(history ? [about(history)] : []),
  ]
}

/** Whose rows a table's are must lead to columns that are there, so a person's export is whole. */
function throughProblems(table: WarehouseTable, tables: readonly WarehouseTable[]): string[] {
  return (table.through ?? []).flatMap(({ column, table: other, its }) => {
    const target = tables.find((t) => t.name === other)
    const ok = plainField(table, column) !== null && target !== undefined && plainField(target, its) !== null
    return ok ? [] : [`${table.name}: its rows are somebody's through "${column}" and ${other}.${its}, which are not both exported as they are`]
  })
}

/** Every problem in the map: an empty list means it may be exported. */
export function dataMapProblems(tables: readonly WarehouseTable[]): string[] {
  return [
    ...duplicates(tables.map((t) => t.name)).map((name) => `${name}: named twice`),
    ...tables.flatMap(tableProblems),
    ...tables.flatMap((t) => throughProblems(t, tables)),
  ]
}
