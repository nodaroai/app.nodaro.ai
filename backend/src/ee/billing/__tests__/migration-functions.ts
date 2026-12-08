// @test-watches supabase/migrations/*.sql
import { readFileSync, readdirSync } from "fs"
import path from "path"

/**
 * The migrations as the database applies them, and the SQL functions they
 * define: a function's last definition in the last migration that defines it
 * is the one the database runs. For tests that hold a rule to that. Every
 * file is read once.
 */
export const MIGRATIONS_DIR = path.resolve(__dirname, "../../../../../supabase/migrations")

/** Every numbered migration file, in the order they apply. */
export const migrationFiles: readonly string[] = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()

const contents = new Map<string, string>()

export function readMigration(file: string): string {
  let sql = contents.get(file)
  if (sql === undefined) {
    sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8").replace(/\r\n/g, "\n")
    contents.set(file, sql)
  }
  return sql
}

const HEAD = /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi

/** Each function definition in one file, in order: its name and its text from CREATE OR REPLACE to the end of its body. */
function definitionsOf(sql: string): Array<{ name: string; text: string }> {
  return [...sql.matchAll(HEAD)].map((m) => {
    const from = m.index ?? 0
    const bodyStart = sql.indexOf("$$", from)
    const bodyEnd = bodyStart === -1 ? -1 : sql.indexOf("$$;", bodyStart + 2)
    return { name: m[1]!.toLowerCase(), text: sql.slice(from, bodyEnd === -1 ? undefined : bodyEnd + 3) }
  })
}

/** A function's definitions in one file, in order. */
export function definitionsIn(sql: string, name: string): string[] {
  return definitionsOf(sql).filter((d) => d.name === name.toLowerCase()).map((d) => d.text)
}

let latest: Map<string, { file: string; sql: string }> | undefined

/** Every function's last definition across the migrations, read in one pass. */
function latestDefinitions(): Map<string, { file: string; sql: string }> {
  if (!latest) {
    latest = new Map()
    for (const file of migrationFiles) for (const d of definitionsOf(readMigration(file))) latest.set(d.name, { file, sql: d.text })
  }
  return latest
}

/** The definition the database runs: the last one, in the last migration that defines the function. */
export function latestDefinition(name: string): { file: string; sql: string } {
  const found = latestDefinitions().get(name.toLowerCase())
  if (!found) throw new Error(`no migration defines ${name}`)
  return found
}

/** Every function name any migration defines. */
export function definedFunctionNames(): string[] {
  return [...latestDefinitions().keys()].sort()
}
