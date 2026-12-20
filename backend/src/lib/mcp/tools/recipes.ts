/**
 * Recipe catalog MCP tool — `get_recipe` discovers and loads multi-step
 * Nodaro "content recipes" (curated, terminal-verb-anchored playbooks like
 * `video-explainer`) from `backend/skills/recipes/<name>/RECIPE.md`.
 *
 * Each recipe file is a `---\n<yaml frontmatter>\n---\n<markdown body>`
 * document. The frontmatter (`name`, `description`, `triggers`, optional
 * `version`) powers the no-argument catalog listing; the body is the full
 * set of instructions returned when a specific recipe is requested.
 *
 * Loading strategy: mirrors `skill-loaders.ts` / `video-director.ts` — this
 * module resolves `backend/skills/recipes/` relative to its own compiled
 * location via `import.meta.url` (works from both `backend/src/...` under
 * tsx and `backend/dist/...` under the compiled build, since both sit four
 * levels deep under `backend/`), then reads recipe files directly off disk.
 * `backend/skills/` is shipped in the production Railway image (unlike
 * `.claude/`), so this works in development AND production.
 *
 * No scope gate: this is a content-delivery tool with no side effects, no
 * DB access, no API calls — same posture as `start_workflow_editor` /
 * `get_node_skill` / `start_video_director`. A recipe that teaches tools only
 * some sessions list declares them, and follows what the session lists (see
 * GATED RECIPES below).
 *
 * Registration: `registerRecipeTool` is wired into `registerVerbs` in
 * `verbs.ts`, ungated (no scope check) — pure content delivery, same posture
 * as `start_video_director` / `get_node_skill`.
 */
// @reads backend/skills/recipes/**
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { McpSession } from "../session.js"
import { getPluginRecipes } from "../../private-plugins/recipe-registry.js"
import { z } from "zod"
import { statedDocument } from "../served-documents.js"
import { listedToolsOf } from "../listed-tools.js"

export interface RecipeMeta {
  name: string
  description: string
  triggers: string[]
  version?: number
  /** The tools the recipe teaches as a whole: served only to a session that lists every one of them (`needs:` in its frontmatter). */
  needs?: string[]
}

/**
 * GATED RECIPES (decided 2026-12-15). A recipe can teach tools that only some
 * sessions list: a family on Cloud only, behind a scope the connection was not
 * granted, behind a deployment switch, or withheld by the deployment's offer.
 * Rather than a second list of scopes or switches, a recipe names the tools
 * themselves, and is served by what THIS session lists (`listed-tools.ts`):
 *
 *  - `needs: tool_a tool_b` in the frontmatter: the recipe is listed, and
 *    loadable by name (its body and its files), only where every one of them is
 *    listed. Elsewhere it is exactly as unknown as a name no recipe has.
 *  - In the body or a bundled file, a block between a line
 *    `<!-- needs: tool_a tool_b -->` and a line `<!-- end needs -->` is served
 *    only where every tool it names is listed. Blocks nest. The marker lines are
 *    never served. A bundled file that is empty once its blocks are left out
 *    (one wrapped whole in a block) is a miss, as a file the recipe lacks.
 *  - A marker anywhere but on a line of its own, or an unbalanced one, makes
 *    the text unservable (a miss), and `recipes.test.ts` fails it.
 *
 * A text with no marker is served byte for byte as it was.
 */
const NEEDS_OPEN = /^<!-- needs: ([a-z0-9_]+(?: [a-z0-9_]+)*) -->$/
const NEEDS_CLOSE = "<!-- end needs -->"
const ANY_NEEDS_MARKER = /<!--\s*(?:end\s+)?needs\b/

/** No tool at all: what a reader that was given no list sees (a gated recipe is then never served). */
const NOTHING_LISTED: ReadonlySet<string> = new Set()

/** Each line of `raw` with the tools the blocks around it need, or null when its markers are malformed. */
export function recipeLines(raw: string): Array<{ text: string; needs: readonly string[] }> | null {
  const out: Array<{ text: string; needs: readonly string[] }> = []
  const stack: string[][] = []
  for (const text of raw.split("\n")) {
    const open = NEEDS_OPEN.exec(text)
    if (open) {
      stack.push(open[1]!.split(" "))
      continue
    }
    if (text === NEEDS_CLOSE) {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    if (ANY_NEEDS_MARKER.test(text)) return null
    out.push({ text, needs: [...new Set(stack.flat())] })
  }
  return stack.length === 0 ? out : null
}

/** `raw` as a session listing `listed` is served it: blocks whose tools are not all listed left out, markers never. Null when malformed. */
export function servedRecipeText(raw: string, listed: ReadonlySet<string>): string | null {
  if (!ANY_NEEDS_MARKER.test(raw)) return raw
  const lines = recipeLines(raw)
  if (!lines) return null
  return lines
    .filter((l) => l.needs.every((t) => listed.has(t)))
    .map((l) => l.text)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
}

/** Whether a session listing `listed` is served the recipe `meta` at all. */
export function recipeServedTo(meta: Pick<RecipeMeta, "needs">, listed: ReadonlySet<string>): boolean {
  return (meta.needs ?? []).every((t) => listed.has(t))
}

/**
 * Resolve `backend/skills/recipes/` relative to this module's compiled
 * location. In `npx tsc` output (rootDir = .., outDir = dist/) this file
 * becomes `backend/dist/lib/mcp/tools/recipes.js`, four levels deep from
 * `backend/`. In development (tsx watch) `import.meta.url` points at the
 * src file `backend/src/lib/mcp/tools/recipes.ts`, also four levels deep,
 * so the same `../../../../` traversal resolves correctly in both cases.
 */
function resolveRecipesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, "../../../../skills/recipes")
}

/**
 * Strict kebab-case validator for recipe names — enforced before any disk
 * read. No dots or slashes are ever allowed through, so this alone blocks
 * `..`-style traversal; the explicit prefix checks below are belt-and-braces
 * defense-in-depth, matching the pattern in `skill-loaders.ts`.
 */
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

/** Parse a `---\n...\n---\nbody` block. Throws if the fenced frontmatter is absent. */
export function parseRecipeFrontmatter(raw: string): { meta: RecipeMeta; body: string } {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!m) throw new Error("recipe frontmatter block missing")
  const yaml = m[1]
  const body = m[2].trimStart()
  const get = (k: string) => {
    const line = yaml.split("\n").find((l) => l.startsWith(`${k}:`))
    return line ? line.slice(k.length + 1).trim() : ""
  }
  const name = get("name")
  const description = get("description").replace(/^["']|["']$/g, "")
  const trigRaw = get("triggers")
  let triggers: string[] = []
  if (trigRaw.startsWith("[")) {
    triggers = trigRaw
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean)
  }
  const versionRaw = get("version")
  if (!name || !description || triggers.length === 0) {
    throw new Error("recipe frontmatter incomplete (name/description/triggers)")
  }
  const needsRaw = get("needs")
  const needs = needsRaw ? needsRaw.split(/\s+/) : []
  if (needs.some((t) => !/^[a-z0-9_]+$/.test(t))) throw new Error("recipe needs: tool names separated by spaces")
  return {
    meta: { name, description, triggers, ...(versionRaw ? { version: Number(versionRaw) } : {}), ...(needs.length > 0 ? { needs } : {}) },
    body,
  }
}

/**
 * Catalog every recipe under `backend/skills/recipes/` — one entry per
 * subdirectory that has a readable, well-formed `RECIPE.md`. Malformed or
 * unreadable recipes are skipped rather than throwing, so one broken recipe
 * folder never takes the whole catalog down.
 */
export function loadRecipeCatalog(): RecipeMeta[] {
  try {
    const dir = resolveRecipesDir()
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && NAME_RE.test(d.name))
      .map((d) => {
        const p = resolve(dir, d.name, "RECIPE.md")
        if (!existsSync(p)) return null
        try {
          const { meta, body } = parseRecipeFrontmatter(readFileSync(p, "utf-8"))
          // A body whose blocks are malformed could never be served: skipped as a malformed frontmatter is.
          return recipeLines(body) ? meta : null
        } catch {
          return null
        }
      })
      .filter((m): m is RecipeMeta => m != null)
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

/** Load a recipe's full body (frontmatter stripped). Null when unknown, unreadable, or malformed. */
export function loadRecipe(name: string): string | null {
  if (!NAME_RE.test(name)) return null
  const dir = resolveRecipesDir()
  const p = resolve(dir, name, "RECIPE.md")
  if (!p.startsWith(resolve(dir, name) + "/")) return null
  if (!existsSync(p)) return null
  try {
    return parseRecipeFrontmatter(readFileSync(p, "utf-8")).body
  } catch {
    return null
  }
}

/**
 * Read a bundled reference file inside a recipe folder, e.g.
 * `loadRecipeFile("video-explainer", "references/prompts.md")`. The
 * traversal guard resolves `relPath` against the recipe's own directory and
 * rejects any result that escapes it (`../../video-director/doctrine.md`
 * and similar), so a caller can never read outside its recipe folder.
 */
export function loadRecipeFile(name: string, relPath: string): string | null {
  if (!NAME_RE.test(name)) return null
  const base = resolve(resolveRecipesDir(), name)
  const target = resolve(base, relPath)
  if (!target.startsWith(base + "/")) return null // traversal guard
  if (!existsSync(target)) return null
  try {
    return readFileSync(target, "utf-8")
  } catch {
    return null
  }
}

/** Cached at module load — no per-invocation directory walk. */
const CATALOG = loadRecipeCatalog()

/**
 * The recipes a session can discover: the local catalog, plus (cloud
 * installs) recipes a private plugin provides through `recipes()`. Plugin
 * `library` recipes are loadable by name but never listed. A local recipe
 * wins a name collision (the plugin one is dropped with a warning), and a
 * plugin name that is not strict kebab-case is ignored. First-party
 * (copilot) sessions see the local catalog only. A local recipe that `needs`
 * tools is listed only where `listed` (the tools this session lists) holds
 * every one of them; with no list, never.
 */
export function listRecipes(session: McpSession, listed: ReadonlySet<string> = NOTHING_LISTED): RecipeMeta[] {
  const local = CATALOG.filter((r) => recipeServedTo(r, listed))
  if (session.firstParty) return local
  const plugin = getPluginRecipes()
  // Every local name wins, a gated one this session is not served included.
  const localNames = new Set(CATALOG.map((r) => r.name))
  const remote = Object.entries(plugin)
    .filter(([name, r]) => !r.library && !localNames.has(name) && NAME_RE.test(name))
    .map(([name, r]) => ({ name, description: r.description, triggers: [...r.triggers] }))
  for (const name of Object.keys(plugin)) {
    if (localNames.has(name)) console.warn(`[recipes] plugin recipe "${name}" shadowed by a local recipe`)
  }
  return [...local, ...remote]
}

/**
 * Load a recipe body (no `file`) or one bundled file, local first. A local
 * recipe is read off disk with the traversal guards above; a plugin recipe is
 * an exact own-key lookup on both axes — its name in the registry and its
 * `file` in its `files` map — so a prototype name (`constructor`) or a
 * path-shaped key (`../x`, `/etc/passwd`) is simply a miss.
 *
 * `localOnly` stops before the plugin lookup: first-party (copilot) sessions
 * cannot reach the tools plugin recipes drive, so for them a plugin recipe,
 * library or file is a miss on the load path exactly as it is on the list.
 *
 * `listed` is the tools the session lists: a local recipe that `needs` a tool
 * not among them is a miss, its body and every file, exactly as on the list,
 * and every text is served without the blocks whose tools are not listed
 * (`servedRecipeText`). With no list, a gated recipe is never served.
 */
export function loadAnyRecipe(name: string, file?: string, opts?: { localOnly?: boolean; listed?: ReadonlySet<string> }): string | null {
  if (!NAME_RE.test(name)) return null
  const local = CATALOG.find((r) => r.name === name)
  if (local) {
    const listed = opts?.listed ?? NOTHING_LISTED
    if (!recipeServedTo(local, listed)) return null
    const raw = file ? loadRecipeFile(name, file) : loadRecipe(name)
    if (raw == null) return null
    const served = servedRecipeText(raw, listed)
    // A file left empty once its blocks are out teaches nothing this session can call: a miss.
    if (served == null || (file !== undefined && served !== raw && served.trim() === "")) return null
    return served
  }
  if (opts?.localOnly) return null
  // Own-key lookup on the name axis too: a plain index would resolve a
  // prototype name like `constructor` to Object.prototype's member.
  const table = getPluginRecipes()
  if (!Object.prototype.hasOwnProperty.call(table, name)) return null
  const remote = table[name]
  if (!remote) return null
  if (!file) return remote.body
  return Object.prototype.hasOwnProperty.call(remote.files, file) ? remote.files[file] : null
}

export function registerRecipeTool(server: McpServer, session: McpSession): void {
  // No scope gate — pure content delivery, same posture as
  // start_workflow_editor / get_node_skill / start_video_director. The
  // actions a recipe instructs the LLM to take (e.g. assemble_narrated_video)
  // are themselves scope-gated by their own tools.
  server.registerTool(
    "get_recipe",
    {
      title: "Get Recipe",
      description:
        "Discover and load multi-step Nodaro content recipes — proven playbooks for known content goals (a narrated explainer, a consistent-character composite, …). Call with NO argument to list available recipes (name, description, trigger phrases) and load the matching one BEFORE building. Call with `recipe` to load that recipe's full instructions; add `file` to read a bundled reference file inside it. The \"video-explainer\" recipe is for explainers told through generated animated footage; for kinetic-typography/motion-graphics explainers use start_video_director instead. When the user hasn't specified a style, the recipe itself asks. On Nodaro Cloud the listing also includes a UGC website video: a creator talking to camera about a site, with its screenshots as cards.",
      inputSchema: {
        recipe: z.string().min(1).optional().describe("Recipe name, e.g. 'video-explainer'. Omit to list all."),
        file: z.string().min(1).optional().describe("Relative path inside the recipe folder, e.g. 'references/prompts.md'. Requires `recipe`."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args: { recipe?: string; file?: string }) => {
      // What this session lists, read now that every family has registered (listed-tools.ts): a recipe and
      // each of its blocks is served only where the tools it teaches are listed.
      const listed = listedToolsOf(server)
      // Every recipe text is served in the deployment's own terms where it has them (lib/mcp/served-documents.ts).
      if (!args.recipe) {
        const list = listRecipes(session, listed).map((r) => `- **${r.name}** — ${r.description}\n  triggers: ${r.triggers.join(", ")}`).join("\n")
        return { content: [{ type: "text" as const, text: list ? statedDocument(`Available recipes:\n${list}`, session) : "No recipes available." }] }
      }
      if (args.file) {
        const f = loadAnyRecipe(args.recipe, args.file, { localOnly: session.firstParty, listed })
        if (f == null) return { isError: true as const, content: [{ type: "text" as const, text: `No file '${args.file}' in recipe '${args.recipe}'.` }] }
        return { content: [{ type: "text" as const, text: statedDocument(f, session) }] }
      }
      const body = loadAnyRecipe(args.recipe, undefined, { localOnly: session.firstParty, listed })
      if (body == null) {
        const names = listRecipes(session, listed).map((r) => r.name).join(", ") || "(none)"
        return { isError: true as const, content: [{ type: "text" as const, text: `No recipe '${args.recipe}'. Available: ${names}.` }] }
      }
      return { content: [{ type: "text" as const, text: statedDocument(body, session) }] }
    },
  )
}
