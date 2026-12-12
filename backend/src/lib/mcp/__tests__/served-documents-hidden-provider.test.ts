// @test-watches backend/skills/** .claude/skills/nodaro-film-director/SKILL.md
/**
 * The documents the MCP lane serves (node skills, recipes, the workflow
 * editor, the video and film directors) on a deployment that hides its
 * provider details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): through
 * `statedDocument`, every one names no provider that serves other makers'
 * models, and keeps its markdown as written (its lines, its table cells, its
 * code). With the variable unset every document is the very string it was.
 *
 * Read from the source files themselves, so a new skill is covered the day it
 * is written.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readdirSync, readFileSync, existsSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

vi.hoisted(() => {
  for (const key of ["NODARO_SURFACE_PROFILE", "NODARO_PRICE_ANNOTATIONS", "DEPLOYMENT_WALLET_URL", "DEPLOYMENT_WALLET_TOKEN", "DEPLOYMENT_WALLET_SSO_PROVIDER"]) {
    process.env[key] = ""
  }
})

vi.mock("../../supabase.js", () => ({ supabase: { from: () => ({}), rpc: async () => ({ data: null, error: null }) } }))

const { statedDocument } = await import("../served-documents.js")
const { replaceProviderNames } = await import("../../provider-names.js")
const { __resetSurfaceProfileCacheForTests } = await import("../../surface-profile.js")

const here = dirname(fileURLToPath(import.meta.url))
const SKILLS_DIR = resolve(here, "../../../../skills")
const FILM_DIRECTOR = resolve(here, "../../../../../.claude/skills/nodaro-film-director/SKILL.md")

/** Every markdown document under backend/skills, and the film director's skill when the checkout has it. */
function documents(): Array<{ name: string; text: string }> {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(resolve(dir, e.name)) : [resolve(dir, e.name)]))
  const files = [...walk(SKILLS_DIR).filter((p) => p.endsWith(".md")), ...(existsSync(FILM_DIRECTOR) ? [FILM_DIRECTOR] : [])]
  return files.map((p) => ({ name: p.slice(SKILLS_DIR.length - "skills".length), text: readFileSync(p, "utf8") }))
}

const SESSION = {} as const
const count = (text: string, char: string) => text.split(char).length - 1

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  __resetSurfaceProfileCacheForTests()
})

afterEach(() => {
  vi.unstubAllEnvs()
  __resetSurfaceProfileCacheForTests()
})

describe("statedDocument and the provider's names", () => {
  it("reads documents (the census below is not empty)", () => {
    expect(documents().length).toBeGreaterThan(200)
  })

  it("unset: every document is the very string it was", () => {
    for (const { name, text } of documents()) expect(statedDocument(text, SESSION) === text, name).toBe(true)
  })

  it("hidden: no document names a provider, and none mentions the platform's markup", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    for (const { name, text } of documents()) {
      const shown = statedDocument(text, SESSION)
      expect(replaceProviderNames(shown) === shown, name).toBe(true)
      expect(/\b(?:pre|post)-?mark-?up\b/i.test(shown), name).toBe(false)
    }
  })

  it("hidden: every document keeps its markdown: its lines, each line's table cells and code marks, its fences", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    for (const { name, text } of documents()) {
      const before = text.split("\n")
      const after = statedDocument(text, SESSION).split("\n")
      expect(after.length, name).toBe(before.length)
      before.forEach((line, i) => {
        const shown = after[i]!
        const where = `${name}:${i + 1}`
        expect(count(shown, "|"), where).toBe(count(line, "|"))
        expect(count(shown, "`"), where).toBe(count(line, "`"))
        // A heading stays a heading of its level, a fence the fence it was.
        expect(shown.match(/^#{1,6}\s/)?.[0], where).toBe(line.match(/^#{1,6}\s/)?.[0])
        if (line.startsWith("```")) expect(shown, where).toBe(line)
      })
    }
  })

  it("hidden: a node skill reads 'the provider' where it named one, and its ids stay ids", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const doc = "Uses KIE's Kling 3.0 (via KIE). Pass `kie_task_id` or `runway-kie`; see https://docs.kie.ai/market/kling for more."
    expect(statedDocument(doc, SESSION)).toBe("Uses Kling 3.0. Pass `kie_task_id` or `runway-kie`; see the provider for more.")
  })
})
