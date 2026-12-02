/**
 * The shape of the analytics warehouse's data map: which tables leave the app
 * database, which columns, and why. The map (data-map.ts) is the only place
 * that can name a column to export: the reader's `select` list is built from
 * it, so a column it does not name cannot be read for the warehouse at all.
 */

/** A BigQuery column type the map may use. */
export type BqType = "STRING" | "INT64" | "FLOAT64" | "NUMERIC" | "BOOL" | "TIMESTAMP" | "DATE"

/**
 * How long a row stays in the warehouse:
 * - `behavior`: what people did (runs, visits, shares). Up to 25 months, and
 *   removed the night after the account is deleted.
 * - `money`: what was paid, refunded or charged. Seven years, the bookkeeping
 *   rule, with the person's id removed once their account is deleted.
 */
export type RetentionClass = "behavior" | "money"

/** Days a row of each class is kept (BigQuery drops the day's partition after it). */
export const KEEP_DAYS: Readonly<Record<RetentionClass, number>> = { behavior: 762, money: 2557 }

/** A column that leaves for the warehouse as it is. */
export interface CopiedField {
  /** The column's name in the warehouse. */
  readonly name: string
  /** How it is read: a column of the source table, or one of the declared keys of one of two JSON columns (`input_data->>key`). */
  readonly select: string
  readonly type: BqType
  /** Why it is needed, in one sentence a privacy reviewer can read. */
  readonly reason: string
  /**
   * The amount is in credits, and rows from before the unit change (migration
   * 289) still hold the old unit: those are sent times ten, by the row's
   * `created_at`.
   */
  readonly oldCreditUnit?: true
  /** A source's key, told already where it was worked out (facts/load.ts) or entered by an admin: sent when it is plain words, else as "other". */
  readonly plain?: true
  /** A tag somebody put in a link: sent only when it is made of known words (tag-words.ts), else as a few letters. */
  readonly tag?: true
  /** The site a visit came from, or the name of one: the same. */
  readonly host?: true
  /** A page's path: sent by the words our own pages are made of (own-pages.ts), without its ids and a name somebody gave an organization or an app. */
  readonly path?: true
  /** Of the rows about a page (`dimension`): the page, as host and path, the same. */
  readonly page?: true
  /** The site a visit was on, as the visit said: sent only when it is one of ours, else as "other". */
  readonly site?: true
  /** With `site`: a counts table's `*`, its total over every site, is sent as it is. Any other table's `*` is told like a site nobody listed. */
  readonly everySite?: true
  /** What a request said a run was: sent only by a name the app knows (known-names.ts), else as "other". */
  readonly known?: "kind" | "model"
}

/**
 * A column worked out here from columns that stay behind. Whatever it was read
 * from, it can only leave as one of `values`: a fixed list of words.
 */
export interface DerivedField {
  readonly name: string
  readonly type: "STRING"
  readonly reason: string
  /** The source columns it is worked out from. They are read and never sent. */
  readonly from: readonly string[]
  /** The only values it can take. Anything else is sent as null. */
  readonly values: readonly string[]
  readonly derive: (row: Readonly<Record<string, unknown>>) => string | null
}

export type WarehouseField = CopiedField | DerivedField

export function isDerived(field: WarehouseField): field is DerivedField {
  return "derive" in field
}

/**
 * How a table is kept up to date:
 * - `mirror`: small and changing. Every night it is made the same as the
 *   source; a row gone there goes here too.
 * - `history`: its rows stay after the app database deletes them (a run in the
 *   trash is gone there after 30 days). Read in full once, then every night the
 *   rows of the last `windowDays` are read again, since a run's status and
 *   charge change after it starts. Rows that can arrive long after they were made
 *   say when they were written (`changed`, a column of the source): of those the
 *   night reads what was written since, whenever it is of.
 */
export type CopyMode =
  | { readonly kind: "mirror" }
  | { readonly kind: "history"; readonly by: string; readonly changed?: string; readonly windowDays: number }

/**
 * Whose rows a table's are when it names no person itself: a row is a
 * person's when its `column` is the `its` of one of that person's rows in the
 * other table.
 */
export interface Through {
  readonly column: string
  readonly table: string
  readonly its: string
}

/** One table of the app database that is copied. */
export interface WarehouseTable {
  /** The warehouse table. */
  readonly name: string
  /** The app database table it is read from. */
  readonly source: string
  /** What the table is for, in one sentence. */
  readonly description: string
  readonly retention: RetentionClass
  readonly copy: CopyMode
  /** The warehouse column that names the person, or null for a table with no person. */
  readonly personColumn: string | null
  /**
   * The warehouse column of a browser's random id. A row from before the
   * browser had an account names nobody, and is a person's when another row of
   * the same browser is.
   */
  readonly visitorColumn?: string
  /** How a row with no person of its own is still somebody's, for the export of what is known of a person. */
  readonly through?: readonly Through[]
  /** The warehouse columns that make a row one row. */
  readonly key: readonly string[]
  readonly fields: readonly WarehouseField[]
}

export type Row = Readonly<Record<string, string | number | boolean | null>>
