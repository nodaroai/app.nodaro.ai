// @vitest-environment node
// @test-watches backend/src/lib/provider-names.ts backend/src/lib/provider-keys-runtime.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { HIDDEN_PROVIDER_HOSTS, HIDDEN_PROVIDER_WORDS } from "../provider-names"

/**
 * lib/provider-names.ts is the editor's copy of the server's rule
 * (backend/src/lib/provider-names.ts, `hiddenProviderNames()`): the names and
 * hosts of the providers a deployment that hides its provider details keeps out
 * of what it shows. The server derives its list from `PROVIDER_NAMING` (the
 * providers marked "hidden"), their `PROVIDER_KEY_META` name and domain, and
 * `EXTRA_HOSTS`; this test derives it the same way from the server's source
 * text and fails when the two lists differ. The names a private plugin adds on
 * the server at run time are in neither static list and are left out here.
 */

const BACKEND_LIB = join(__dirname, "..", "..", "..", "..", "backend", "src", "lib")
const NAMES_SOURCE = readFileSync(join(BACKEND_LIB, "provider-names.ts"), "utf8")
const KEYS_SOURCE = readFileSync(join(BACKEND_LIB, "provider-keys-runtime.ts"), "utf8")

/** The body of `const <name> … = { … }` up to the brace that closes it at the start of a line. */
function objectBody(source: string, name: string): string {
  const match = new RegExp(String.raw`\bconst ${name}\b[^=]*=\s*\{([\s\S]*?)\r?\n\}`).exec(source)
  if (!match) throw new Error(`${name} not found: the server's source changed shape, update this test with it`)
  return match[1]!
}

/** `id: …` entries of an object literal written one per line. */
function entries(body: string): ReadonlyArray<readonly [string, string]> {
  return body.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*([a-z][\w-]*)\s*:\s*(.+?),?\s*$/.exec(line)
    return match ? [[match[1]!, match[2]!] as const] : []
  })
}

const quoted = (text: string): readonly string[] => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)

function field(literal: string, key: string): string {
  const match = new RegExp(String.raw`\b${key}:\s*"([^"]*)"`).exec(literal)
  if (!match) throw new Error(`PROVIDER_KEY_META entry without ${key}: ${literal}`)
  return match[1]!
}

function hostLike(): RegExp {
  const match = /\bconst HOST_LIKE\s*=\s*\/(.+)\/([a-z]*)\s*$/m.exec(NAMES_SOURCE)
  if (!match) throw new Error("HOST_LIKE not found: the server's source changed shape, update this test with it")
  return new RegExp(match[1]!, match[2])
}

const NAMING = entries(objectBody(NAMES_SOURCE, "PROVIDER_NAMING")).map(([id, value]) => [id, quoted(value)[0]] as const)
const HIDDEN_IDS = NAMING.filter(([, naming]) => naming === "hidden").map(([id]) => id)
const EXTRA_HOSTS = new Map(entries(objectBody(NAMES_SOURCE, "EXTRA_HOSTS")).map(([id, value]) => [id, quoted(value)] as const))
const META = new Map(entries(objectBody(KEYS_SOURCE, "PROVIDER_KEY_META")).map(([id, value]) => [id, value] as const))

/** The server's static list, derived as `hiddenProviderNames()` derives it, without the plugin names. */
function serverStaticNames(): { readonly words: readonly string[]; readonly hosts: readonly string[] } {
  const words = new Set<string>()
  const hosts = new Set<string>()
  const host = hostLike()
  for (const id of HIDDEN_IDS) {
    const meta = META.get(id)
    if (meta === undefined) throw new Error(`PROVIDER_KEY_META has no entry for ${id}`)
    const name = field(meta, "name")
    words.add(name)
    words.add(name.split(".")[0]!)
    const domain = field(meta, "whereToGet").trim().toLowerCase()
    if (host.test(domain)) hosts.add(domain)
    for (const extra of EXTRA_HOSTS.get(id) ?? []) hosts.add(extra)
  }
  return { words: [...words].filter((word) => word.length >= 2), hosts: [...hosts] }
}

/** What is in one list and not the other, so a failure names the name. */
function difference(server: readonly string[], app: readonly string[]) {
  return {
    onlyOnTheServer: server.filter((name) => !app.includes(name)).sort(),
    onlyInTheApp: app.filter((name) => !server.includes(name)).sort(),
  }
}

describe("the editor's provider names are the server's", () => {
  it("the server's source still has the shape this test reads (guard against a vacuous pass)", () => {
    expect(HIDDEN_IDS.length).toBeGreaterThan(0)
    expect(HIDDEN_IDS).toContain("kie")
    // The derivation this test mirrors: a change to it needs the same change here.
    const derivation = /export function hiddenProviderNames\(\)[^{]*\{([\s\S]*?)\r?\n\}/.exec(NAMES_SOURCE)?.[1] ?? ""
    for (const step of [
      'naming !== "hidden"',
      "PROVIDER_KEY_META[id]",
      "words.add(meta.name)",
      'words.add(meta.name.split(".")[0]!)',
      "meta.whereToGet.trim().toLowerCase()",
      "HOST_LIKE.test(domain)",
      "EXTRA_HOSTS[id]",
      "word.length >= 2",
    ]) {
      expect(derivation, `hiddenProviderNames() no longer reads ${step}`).toContain(step)
    }
  })

  it("the hidden providers' names", () => {
    expect(difference(serverStaticNames().words, HIDDEN_PROVIDER_WORDS)).toEqual({ onlyOnTheServer: [], onlyInTheApp: [] })
  })

  it("the hidden providers' hosts", () => {
    expect(difference(serverStaticNames().hosts, HIDDEN_PROVIDER_HOSTS)).toEqual({ onlyOnTheServer: [], onlyInTheApp: [] })
  })
})
