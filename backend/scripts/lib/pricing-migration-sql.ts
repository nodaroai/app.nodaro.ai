/**
 * The statements a generated pricing migration seeds each price with, in the
 * one shape a migration may reprice an existing `model_pricing` row since
 * migration 901 (the migration linter fails any other):
 *
 *   INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('id', N)
 *     ON CONFLICT (model_identifier) DO NOTHING;     -- a new id: seeded
 *   SELECT public.seed_model_price('id', N[, OLD]);   -- an existing row: repriced,
 *                                                     -- unless an admin locked it
 *
 * With the row's old price known, the seed moves the row only from that price
 * (`OLD`): a price somebody set by hand since stays as it is, locked or not.
 * Without it (missing from the sheet) any unlocked row moves. Every row the
 * seed leaves at another price is named in the migration's output: the
 * function raises a NOTICE for it (locked, or not at `OLD`).
 *
 * NOT FOR A CHANGE OF THE PRICE UNIT (a re-denomination, every price times a
 * factor). That must move every row, locked and hand-set ones too, and the
 * prices locked rows hold must move with it: it is a migration of its own,
 * written and reviewed by hand, never this generator's output.
 */

export interface PricingMigrationRow {
  readonly identifier: string
  readonly newCredits: number
  /** The price the row is repriced from; null or absent when unknown (the seed then moves any unlocked row). */
  readonly oldCredits?: number | null
}

const literal = (text: string): string => `'${text.split("'").join("''")}'`

function wholeCredits(n: number, what: string): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${what} must be a whole number of credits, 0 or more (got ${n})`)
  return String(n)
}

/** The two statements of one row. */
export function pricingMigrationStatements(row: PricingMigrationRow): string {
  const id = literal(row.identifier)
  const credits = wholeCredits(row.newCredits, `the new price of ${row.identifier}`)
  const from = row.oldCredits === null || row.oldCredits === undefined ? "" : `, ${wholeCredits(row.oldCredits, `the old price of ${row.identifier}`)}`
  return (
    `INSERT INTO model_pricing (model_identifier, credit_cost) VALUES (${id}, ${credits})\n` +
    `  ON CONFLICT (model_identifier) DO NOTHING;\n` +
    `SELECT public.seed_model_price(${id}, ${credits}${from});`
  )
}
