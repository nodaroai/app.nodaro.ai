// @test-watches supabase/tests/job-delete-deliverables.behavior.sql
/**
 * The names of our stored files, read here as migration 798's
 * `named_file_tokens` reads them (decided 2026-11-23). The golden rows live in
 * supabase/tests/job-delete-deliverables.behavior.sql, which CI runs against
 * the database; this test reads the same rows from that file, so the two
 * readings cannot drift apart.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { fileTokenOfKey, namedFileTokens } from "../named-file-tokens.js"

const PROOF = readFileSync(new URL("../../../../supabase/tests/job-delete-deliverables.behavior.sql", import.meta.url), "utf8")

/** The rows between `-- <marker>:begin` and `-- <marker>:end`, each `('<text>', <value>)`. */
function goldenRows(marker: string): Array<[string, string]> {
  const start = PROOF.indexOf(`-- ${marker}:begin`)
  const end = PROOF.indexOf(`-- ${marker}:end`)
  expect(start, `${marker} begins`).toBeGreaterThan(0)
  expect(end, `${marker} ends`).toBeGreaterThan(start)
  return PROOF.slice(start, end)
    .split("\n")
    .slice(1)
    .filter((line) => line.trim().startsWith("("))
    .map((line) => {
      const m = /^\s*\('((?:[^']|'')*)', (NULL|'(?:[^']|'')*')\),?\s*$/.exec(line)
      expect(m, `a golden row: ${line}`).not.toBeNull()
      const unquote = (s: string) => s.replace(/''/g, "'")
      return [unquote(m![1]!), m![2] === "NULL" ? "NULL" : unquote(m![2]!.slice(1, -1))]
    })
}

/** A Postgres text[] literal of names (no quoting needed: names have no comma, brace or quote). */
function arrayLiteral(text: string): string[] {
  const inner = text.replace(/^\{|\}$/g, "")
  return inner === "" ? [] : inner.split(",")
}

describe("the file names a value holds", () => {
  const rows = goldenRows("golden")

  it("the golden table is there and covers the spellings it claims to", () => {
    expect(rows.length).toBeGreaterThanOrEqual(20)
  })

  it.each(rows)("%s", (input, expected) => {
    expect([...namedFileTokens([input])].sort()).toEqual([...arrayLiteral(expected)].sort())
  })

  it("reads several values, skipping empty ones, into one set", () => {
    const a = "https://cdn.test/images/0f8b2c4d-1111-4222-8333-444455556666.png"
    expect(namedFileTokens([a, null, undefined, "", a.toUpperCase()])).toEqual(["0f8b2c4d-1111-4222-8333-444455556666.png"])
  })
})

describe("the one name a key is indexed by", () => {
  const rows = goldenRows("golden-keys")

  it("the key table is there", () => {
    expect(rows.length).toBeGreaterThanOrEqual(6)
  })

  it.each(rows)("%s", (key, expected) => {
    expect(fileTokenOfKey(key)).toBe(expected === "NULL" ? null : expected)
  })

  it("a key with a name is found by every spelling of its address", () => {
    const key = "thumbnails/0f8b2c4d-1111-4222-8333-444455556666-v3.png"
    const token = fileTokenOfKey(key)!
    for (const address of [
      `https://cdn.test/${key}`,
      `https://cdn.test/${key}?v=1`,
      `http://pub-1.r2.dev/${key}`,
      `https://cdn.test/cdn-cgi/image/width=200/${key}`,
      `https://cdn.test/cdn-cgi/image/width=200/https://cdn.test/${key}`,
      `https://api.test/v1/image-proxy?url=${encodeURIComponent(`https://cdn.test/${key}`)}`,
      key,
      `![x](https://cdn.test/${key})`,
    ]) {
      expect(namedFileTokens([address]), address).toContain(token)
    }
  })
})
