// @test-watches backend/skills/recipes/** backend/src/lib/mcp/__tests__/fixtures/tool-surface.json
/**
 * The recipe that teaches an agent to edit a video with a person in their own
 * editor tab (`backend/skills/recipes/video-editor-agent/`), and the serving
 * that follows what each session lists (recipes.ts, GATED RECIPES; the list is
 * recorded by listed-tools.ts as the server registers).
 *
 * It is served with no switch of its own (decided 2026-12-15): what the
 * session lists is the only thing between a client and text about tools it
 * cannot call. So the whole recipe, each section and each reference file is
 * held here against REAL builds of the server (`buildMcpServer`), for every
 * combination of edition, editor scopes, upload scopes and editor switches:
 *  - where `open_editor_session` is not listed, the recipe is neither listed
 *    nor loadable by name (body or file), exactly as an unknown name;
 *  - where it is, exactly the sections and files whose tools are listed;
 *  - no served text names a tool the session does not list;
 *  - every tool name the recipe uses is a registered tool (a rename fails);
 *  - no text holds a credit figure, a web address or a marker.
 *
 * The export part of the path sits between "Check before you say it is done"
 * and "Report", in a block of its own that needs the three export tools, with
 * its refusals in `references/refusals.md`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"
import type { Scope } from "../../../scopes.js"

vi.mock("../../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
let credits = true
vi.mock("../../../config.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>
  return { ...orig, hasCredits: () => credits }
})

const { buildMcpServer, createMcpServer, registerMcpTools, resolveMcpSession } = await import("../../server.js")
const { config } = await import("../../../config.js")
const { TOOL_NEEDS } = await import("../../tool-needs.js")
const { buildServer, callTool, listTools } = await import("./_helpers.js")
const { installToolOffer } = await import("../../tool-offer.js")
const { listedToolsOf, recordListedTools } = await import("../../listed-tools.js")
const { EDITOR_AGENT_RECIPE } = await import("../editor-session.js")
const { loadRecipeCatalog, loadRecipe, loadRecipeFile, recipeLines, servedRecipeText, loadAnyRecipe } = await import("../recipes.js")

const here = dirname(fileURLToPath(import.meta.url))
const RECIPES_DIR = resolve(here, "../../../../../skills/recipes")
const RECIPE_DIR = join(RECIPES_DIR, EDITOR_AGENT_RECIPE)
const FIXTURE = JSON.parse(readFileSync(resolve(here, "../../__tests__/fixtures/tool-surface.json"), "utf8")) as Record<string, string[]>
/** Every tool the platform registers in any recorded state (Cloud, every switch on included). */
const EVERY_TOOL = new Set(Object.values(FIXTURE).flat())

/** The files of a recipe folder a client can ask for by `file`. */
function filesOf(dir: string): string[] {
  const walk = (d: string): string[] => readdirSync(d).flatMap((e) => (statSync(join(d, e)).isDirectory() ? walk(join(d, e)) : [join(d, e)]))
  return walk(dir)
    .map((p) => relative(dir, p))
    .filter((p) => p !== "RECIPE.md")
    .sort()
}
const REFERENCE_FILES = filesOf(RECIPE_DIR)

type Feature = "crew" | "runs" | "projects" | "export"
const EDITOR: Scope[] = ["editor:read", "editor:write"]
const UPLOADS: Scope[] = ["assets:read", "assets:write"]
const EVERYTHING_ELSE: Scope[] = ["workflows:read", "workflows:write", "workflows:execute", "jobs:read", "assets:read", "assets:write", "credits:read", "apps:read"]
const ALL: Feature[] = ["crew", "runs", "projects", "export"]

/** The headings of the body, in order, as each case is to be served them. */
const H = {
  rules: "Hard rules",
  files: "Get the files in",
  open: "Open a session and connect",
  crew: "Declare your crew",
  read: "Read the timeline and look at it",
  add: "Add the files to the editor",
  edit: "Edit in small batches",
  look: "Look first",
  runs: "Edit with AI",
  projects: "Projects and versions",
  check: "Check before you say it is done",
  exports: "Export the video",
  report: "Report",
} as const

/** What one case is served: nothing (the recipe is not listed), or these headings, files and blocks. */
interface Served {
  headings: string[]
  files: string[]
  /** The upload tools' paragraph (an upload tool AND editor_add_media listed). */
  uploads: boolean
  /** The browse_uploads sentence. */
  browse: boolean
  /** The crew's paragraph inside the edit section. */
  showBeforeEdit: boolean
}

const base = (over: Partial<Served> & Pick<Served, "headings" | "files">): Served => ({ uploads: false, browse: false, showBeforeEdit: false, ...over })
const READ_ONLY = [H.rules, H.files, H.open, H.read, H.look, H.check, H.report]
const BASE = [H.rules, H.files, H.open, H.read, H.add, H.edit, H.look, H.check, H.report]
const withCrew = (h: string[]) => [...h.slice(0, 3), H.crew, ...h.slice(3)]
const withRuns = (h: string[]) => [...h.slice(0, h.indexOf(H.look) + 1), H.runs, ...h.slice(h.indexOf(H.look) + 1)]
const withProjects = (h: string[]) => [...h.slice(0, h.indexOf(H.check)), H.projects, ...h.slice(h.indexOf(H.check))]
const withExport = (h: string[]) => [...h.slice(0, h.indexOf(H.report)), H.exports, ...h.slice(h.indexOf(H.report))]

const CASES: Array<[name: string, edition: "cloud" | "community", scopes: Scope[], features: Feature[], served: Served | null]> = [
  // Where open_editor_session is not listed, the recipe does not exist for the session.
  ["community, every editor scope and switch", "community", [...EDITOR, ...EVERYTHING_ELSE], ALL, null],
  ["cloud, no editor scope (a personal key, or no editor consent), every switch", "cloud", EVERYTHING_ELSE, ALL, null],
  ["cloud, no scope at all", "cloud", [], ALL, null],
  // The base tools only (production today): no crew, run or project section.
  ["cloud, editor scopes, no switch", "cloud", EDITOR, [], base({ headings: BASE, files: ["references/refusals.md"] })],
  ["cloud, editor scopes and uploads, no switch", "cloud", [...EDITOR, ...UPLOADS], [], base({ headings: BASE, files: ["references/refusals.md"], uploads: true, browse: true })],
  ["cloud, editor:read only, no switch", "cloud", ["editor:read"], [], base({ headings: READ_ONLY, files: ["references/refusals.md"] })],
  // Each switch alone, then all of them.
  ["cloud, editor scopes, crew", "cloud", EDITOR, ["crew"], base({ headings: withCrew(BASE), files: ["references/crew-and-shows.md", "references/refusals.md"], showBeforeEdit: true })],
  ["cloud, editor scopes, runs", "cloud", EDITOR, ["runs"], base({ headings: withRuns(BASE), files: ["references/refusals.md", "references/runs.md"] })],
  ["cloud, editor scopes, projects", "cloud", EDITOR, ["projects"], base({ headings: withProjects(BASE), files: ["references/projects.md", "references/refusals.md"] })],
  ["cloud, editor scopes, export", "cloud", EDITOR, ["export"], base({ headings: withExport(BASE), files: ["references/refusals.md"] })],
  // editor:read alone with exports on: only following one is listed, so nothing of the export block is served.
  ["cloud, editor:read only, export", "cloud", ["editor:read"], ["export"], base({ headings: READ_ONLY, files: ["references/refusals.md"] })],
  [
    "cloud, editor scopes and uploads, every switch",
    "cloud",
    [...EDITOR, ...EVERYTHING_ELSE],
    ALL,
    base({ headings: withExport(withProjects(withRuns(withCrew(BASE)))), files: REFERENCE_FILES, uploads: true, browse: true, showBeforeEdit: true }),
  ],
  ["cloud, editor scopes, every switch", "cloud", EDITOR, ALL, base({ headings: withExport(withProjects(withRuns(withCrew(BASE)))), files: REFERENCE_FILES, showBeforeEdit: true })],
  // editor:read alone with every switch: the crew can be declared (editor:read), but no edit, no run (its start needs editor:write).
  ["cloud, editor:read only, every switch", "cloud", ["editor:read"], ALL, base({ headings: withProjects(withCrew(READ_ONLY)), files: ["references/crew-and-shows.md", "references/projects.md", "references/refusals.md"] })],
]

async function sessionFor(edition: "cloud" | "community", scopes: Scope[], features: Feature[]) {
  credits = edition === "cloud"
  config.EDITOR_AGENT_FEATURES = [...features]
  const server = await buildMcpServer({ userId: "u1", scopes, clientName: "Claude", fastify: Fastify(), conversation: { client: "claude", key: null } })
  const listed = new Set((await listTools(server)).map((t) => t.name))
  const text = async (args: Record<string, unknown>) => {
    const res = await callTool(server, "get_recipe", args)
    return { error: res.isError === true, text: (res.content as Array<{ text?: string }>)[0]?.text ?? "" }
  }
  return { listed, text }
}

const featuresBefore = config.EDITOR_AGENT_FEATURES
afterEach(() => {
  credits = true
  config.EDITOR_AGENT_FEATURES = featuresBefore
})

/** What every served text holds to, for a session listing `listed`. */
function expectServedTrue(text: string, listed: ReadonlySet<string>) {
  // Every tool a served text names is one this session lists.
  expect(toolsNamedIn(text).filter((t) => !listed.has(t))).toEqual([])
  // ...and no served text speaks of a feature whose tools are not listed, even without naming a tool.
  if (!listed.has("editor_show")) expect(text.match(/\bshows?\b|\bcrew\b/gi), "crew words with crews off").toBeNull()
  if (!listed.has("editor_get_run")) expect(text.match(/\bruns?\b|Edit with AI/gi), "run words with runs off").toBeNull()
  if (!listed.has("editor_run_ai_edit")) expect(text.match(/Edit with AI|\bspen[dt]/gi), "spending a run with no run to start").toBeNull()
  if (!listed.has("list_editor_projects")) expect(text.match(/\bversions?\b/gi), "versions with project reads off").toBeNull()
  if (!listed.has("editor_export")) expect(text.match(/\bexport(?:s|ed|ing)?\b/gi), "export words with exports off").toBeNull()
  expect(text).not.toMatch(/<!--|needs:/)
  expect(text).not.toMatch(/\n\n\n/)
}

const headingsOf = (body: string) => [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]!)
/** Every tool the platform has that `text` names, as a word. */
const toolsNamedIn = (text: string) => [...EVERY_TOOL].filter((t) => new RegExp(`\\b${t}\\b`).test(text))

/** A credit figure, read broadly (the served-documents check's reading), and any amount in credits written out. */
const CREDIT_FIGURE = /\d(?:[^\n.;:]|\.\d){0,40}?\b(?:credits?|cr)\b|<!--\s*credits|\bcredits?\b[^\n.;]{0,20}\d/gi
const ADDRESS = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|ai|io|app|dev|net|org)\b/gi
/** The one domain the recipe writes, on purpose: an example of on-video text that may name one. */
const ALLOWED_DOMAIN_EXAMPLE = '"Visit example.com"'

describe(`${EDITOR_AGENT_RECIPE}: served by what the session lists`, () => {
  it.each(CASES)("%s", async (_name, edition, scopes, features, served) => {
    const s = await sessionFor(edition, scopes, features)
    const listing = await s.text({})
    if (served === null) {
      expect(s.listed.has("open_editor_session")).toBe(false)
      expect(listing.text).not.toContain(EDITOR_AGENT_RECIPE)
      // A load by name, of the body or any file, is answered exactly as a name no recipe has.
      const body = await s.text({ recipe: EDITOR_AGENT_RECIPE })
      const unknown = await s.text({ recipe: "no-such-recipe" })
      expect(body.error).toBe(true)
      expect(body.text).toBe(unknown.text.replace("no-such-recipe", EDITOR_AGENT_RECIPE))
      for (const file of REFERENCE_FILES) {
        const f = await s.text({ recipe: EDITOR_AGENT_RECIPE, file })
        expect(f, file).toEqual({ error: true, text: `No file '${file}' in recipe '${EDITOR_AGENT_RECIPE}'.` })
      }
      return
    }
    expect(s.listed.has("open_editor_session")).toBe(true)
    expect(listing.text).toContain(`**${EDITOR_AGENT_RECIPE}**`)
    const body = await s.text({ recipe: EDITOR_AGENT_RECIPE })
    expect(body.error).toBe(false)
    expect(headingsOf(body.text)).toEqual(served.headings)
    expect(body.text.includes("`prepare_video_upload`"), "the uploads paragraph").toBe(served.uploads)
    expect(body.text.includes("`browse_uploads`"), "the browse sentence").toBe(served.browse)
    expect(body.text.includes("Each edit moves its `agent` to what it changes by itself"), "show before an edit").toBe(served.showBeforeEdit)
    const files: string[] = []
    const texts = [body.text]
    for (const file of REFERENCE_FILES) {
      const f = await s.text({ recipe: EDITOR_AGENT_RECIPE, file })
      if (!f.error) {
        files.push(file)
        texts.push(f.text)
      } else expect(f.text).toBe(`No file '${file}' in recipe '${EDITOR_AGENT_RECIPE}'.`)
    }
    expect(files).toEqual(served.files)
    for (const text of texts) expectServedTrue(text, s.listed)
  })

  it("the listing names it only where open_editor_session is listed, with nothing else of the listing moved", async () => {
    const without = await sessionFor("cloud", EVERYTHING_ELSE, ALL)
    const withIt = await sessionFor("cloud", [...EDITOR, ...EVERYTHING_ELSE], ALL)
    const entry = (await withIt.text({})).text.split("\n- ").find((e) => e.startsWith(`**${EDITOR_AGENT_RECIPE}**`))!
    expect(entry).toBeTruthy()
    expect((await withIt.text({})).text.replace(`\n- ${entry}`, "")).toBe((await without.text({})).text)
  })
})

describe(`${EDITOR_AGENT_RECIPE}: what it names`, () => {
  /** Backticked lowercase names in the recipe that are fields, values and codes, never tools. */
  const NOT_TOOLS = new Set([
    // Fields of the editor tools' arguments and answers.
    "agent", "agents", "asset_id", "at", "at_seconds", "batch_id", "before", "can_edit", "charged", "color", "confirm", "crew",
    "cut", "details", "edit", "expect_revision", "feed", "feed_after", "gesture", "highlights", "home", "id", "item_id", "items",
    "label", "limit", "link", "made", "media_adds", "media_id", "mood", "name", "name_contains", "new_track", "next_before",
    "note", "ops", "parts", "place", "plan", "project_id", "public_url", "question", "quote_id", "reason", "recent_batches",
    "recovery", "removed_addresses", "renamed", "request_id", "revision", "role", "say", "session_id", "settled", "shown",
    "state", "steps", "target", "total", "track_id", "urls", "version", "versions", "versions_more", "video", "will_do",
    "cannot", "already_done", "within_limit", "with_file", "with_operations", "width", "batches", "person_run", "run",
    "run_id", "points", "value", "kind", "to", "from", "text", "frame", "lasso", "slide", "progress", "drag", "click",
    "marquee", "duration_ms", "music_style", "look", "picture", "picture_shots", "clips", "layout", "broll_count",
    "title_count", "title_look", "number", "author", "created_at", "updated_at", "open_in_tab", "size_bytes", "file",
    "on_one_device_only", "content", "src", "thumbnail", "ref", "true", "null", "hint", "type", "applied", "results", "estimate", "seq",
    // Values.
    "action", "play", "pause", "seek",
    "above", "below", "connected", "waiting_for_tab", "ended", "added", "placed", "failed", "requested", "yes", "no",
    "working", "waiting", "done", "stopped", "declined", "interrupted", "awaiting_person", "awaiting_answer", "starting",
    "reading", "listening", "pending", "restored", "kept_latest", "not_restored", "unknown", "person", "pauses", "fillers",
    "mistakes", "captions", "music", "broll", "titles", "color", "zoom", "phone", "cameras", "trailer", "chapters", "warm",
    "cool", "vivid", "bw", "stacked", "side", "grid", "pip", "outline", "clean", "sticker", "too_large", "unsupported_media",
    "storage_full", "tab_not_connected", "editor_not_answering",
    // Refusal codes.
    "outcome_unknown", "tab_not_responding", "editor_unreachable", "batch_already_sent", "revision_changed", "too_late",
    "op_failed", "validation_error", "not_newest", "batch_not_found", "tab_hidden", "tab_was_busy", "project_not_open",
    "tab_outdated", "answer_too_large", "store_unavailable", "not_available", "frames_rate_limited", "frames_budget_exhausted",
    "revision_required", "reserved_agent", "editor_not_granted", "asset_not_found", "color_taken", "color_unreadable",
    "crew_rate_limited", "shows_rate_limited", "editor_too_old", "read_only_session", "quote_expired", "quote_mismatch",
    "quote_changed", "run_busy", "needs_person", "no_question", "already_answered", "video_not_listed", "quote_unavailable",
    "run_unavailable_here", "tab_left_session", "run_not_found", "runs_rate_limited", "project_not_found", "version_not_found",
    "file_too_large", "projects_rate_limited", "busy", "project_unreadable", "storage_limit_exceeded",
    "unsupported_type", "wrong_kind", "request_failed", "unreadable_answer", "fetch_failed", "invalid_url", "import_failed",
    "unsupported_content_type", "upload_in_progress", "too_many_uploads", "upload_unavailable", "invalid_form",
    // Exports.
    "size", "quality", "asset", "export_id", "expired", "export_revision_changed", "exports_declined", "exports_unanswered",
    "export_unavailable_here", "export_busy", "nothing_to_export", "media_missing", "export_busy_editor", "export_not_started",
    "export_failed", "exports_rate_limited", "export_not_found",
  ])
  const rawTexts = (): Array<[string, string]> => [["RECIPE.md", loadRecipe(EDITOR_AGENT_RECIPE)!], ...REFERENCE_FILES.map((f): [string, string] => [f, loadRecipeFile(EDITOR_AGENT_RECIPE, f)!])]

  it("every backticked name is a registered tool, or a field, value or code it is listed as", () => {
    for (const [file, text] of rawTexts()) {
      const names = [...text.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)*)`/g)].map((m) => m[1]!)
      expect([...new Set(names)].filter((n) => !NOT_TOOLS.has(n) && !EVERY_TOOL.has(n)), file).toEqual([])
    }
  })

  it("the guard reads a renamed tool as unknown", () => {
    const unknown = (text: string) =>
      [...text.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)*)`/g)].map((m) => m[1]!).filter((n) => !NOT_TOOLS.has(n) && !EVERY_TOOL.has(n))
    expect(unknown("Call `editor_get_timeline`, then `editor_apply_edit`.")).toEqual(["editor_apply_edit"])
  })

  it("every block names only the tools it needs, or tools listed wherever the recipe is", () => {
    // The tools the recipe as a whole needs (it is served only where all of them are listed), and get_recipe itself.
    const alwaysThere = new Set([...loadRecipeCatalog().find((r) => r.name === EDITOR_AGENT_RECIPE)!.needs!, "get_recipe"])
    for (const [file, text] of rawTexts()) {
      for (const { text: line, needs } of recipeLines(text)!) {
        const named = toolsNamedIn(line).filter((t) => !alwaysThere.has(t) && !needs.includes(t))
        expect(named, `${file}: ${line}`).toEqual([])
      }
    }
  })

  it("every tool a block or the recipe needs is a registered tool", () => {
    const meta = loadRecipeCatalog().find((r) => r.name === EDITOR_AGENT_RECIPE)!
    const needed = new Set([...(meta.needs ?? []), ...rawTexts().flatMap(([, t]) => recipeLines(t)!.flatMap((l) => l.needs))])
    expect([...needed].filter((t) => !EVERY_TOOL.has(t))).toEqual([])
  })

  it("states no credit figure and holds no web address, in any file", () => {
    for (const [file, text] of rawTexts()) {
      expect(text.match(CREDIT_FIGURE), file).toBeNull()
      expect(text.replaceAll(ALLOWED_DOMAIN_EXAMPLE, "").match(ADDRESS), file).toBeNull()
    }
  })

  it("the figure and address checks find what they are for", () => {
    expect("A run costs 12 credits.".match(CREDIT_FIGURE)).not.toBeNull()
    expect("credits: 40 for the run".match(CREDIT_FIGURE)).not.toBeNull()
    expect("Open https://x.example".match(ADDRESS)).not.toBeNull()
    expect("on app.nodaro.ai".match(ADDRESS)).not.toBeNull()
    expect("go to example.com".match(ADDRESS)).not.toBeNull()
  })

  it("teaches look first after an unclear outcome, and the read-back rule", () => {
    const body = loadRecipe(EDITOR_AGENT_RECIPE)!
    for (const code of ["502 outcome_unknown", "504 tab_not_responding", "409 batch_already_sent", "recent_batches"]) expect(body, code).toContain(`${code}`)
    expect(body).toContain("never repeat an edit blind")
    expect(body).toContain("Never write an item you read back whole")
    expect(body).toContain("withheld from you, not empty")
  })
})

describe(`${EDITOR_AGENT_RECIPE}: how an agent finds it`, () => {
  it("needs the tools no part of it can do without, and get_recipe is listed in every session", () => {
    expect(loadRecipeCatalog().find((r) => r.name === EDITOR_AGENT_RECIPE)?.needs).toEqual(["open_editor_session", "get_editor_session", "editor_get_timeline"])
    expect(TOOL_NEEDS.get_recipe?.none).toBeTruthy()
  })

  it("open_editor_session's description names the recipe (its answer's next: editor-projects-tools.test.ts)", async () => {
    const s = await buildMcpServer({ userId: "u1", scopes: EDITOR, clientName: "Claude", fastify: Fastify(), conversation: { client: "claude", key: null } })
    const open = (await listTools(s)).find((t) => t.name === "open_editor_session")!
    expect(open.description).toContain(`First load the recipe ${EDITOR_AGENT_RECIPE} with get_recipe`)
  })
})

/**
 * A server built through the real registration (`createMcpServer` + `registerMcpTools`, as every request is), with
 * every editor scope and switch, and an offer from this deployment that withholds `withheld`: what it lists and what
 * get_recipe serves it, the body and every reference file (a file it misses is left out).
 */
async function servedWithOffer(withheld: string) {
  credits = true
  config.EDITOR_AGENT_FEATURES = [...ALL]
  const fastify = Fastify()
  const { session } = await resolveMcpSession({ userId: "u1", scopes: [...EDITOR, ...EVERYTHING_ELSE], clientName: "Claude", fastify, conversation: { client: "claude", key: null } })
  const offer = {
    viewer: { admin: false },
    refusalOf: (t: string) => (t === withheld ? { code: "node_not_available" as const, message: "withheld here" } : undefined),
    nodeOffered: () => true,
    modelOffered: () => true,
  }
  const server = createMcpServer()
  registerMcpTools(server, session, { fastify, conversation: true, offer })
  const listed = new Set((await listTools(server)).map((t) => t.name))
  const texts: string[] = []
  for (const args of [{ recipe: EDITOR_AGENT_RECIPE }, ...REFERENCE_FILES.map((file) => ({ recipe: EDITOR_AGENT_RECIPE, file }))]) {
    const res = await callTool(server, "get_recipe", args)
    if (res.isError !== true) texts.push((res.content as Array<{ text?: string }>)[0]?.text ?? "")
  }
  return { server, listed, texts }
}

/** Every tool the recipe names or needs, in any file, served or not. */
const RECIPE_TOOLS = (): string[] => {
  const meta = loadRecipeCatalog().find((r) => r.name === EDITOR_AGENT_RECIPE)!
  const raw = [loadRecipe(EDITOR_AGENT_RECIPE)!, ...REFERENCE_FILES.map((f) => loadRecipeFile(EDITOR_AGENT_RECIPE, f)!)].join("\n")
  return [...new Set([...(meta.needs ?? []), ...toolsNamedIn(raw)])].sort()
}

describe(`${EDITOR_AGENT_RECIPE}: a tool the deployment's offer withholds`, () => {
  it("is not among the tools the server records as listed, and its part of the recipe is not served (the recorder sits beneath the offer)", async () => {
    const { server, listed, texts } = await servedWithOffer("editor_add_media")
    expect(listed.has("editor_add_media")).toBe(false)
    expect(listed.has("editor_apply_edits")).toBe(true)
    expect(listedToolsOf(server).has("editor_add_media")).toBe(false)
    expect([...listedToolsOf(server)].sort()).toEqual([...listed].sort())
    expect(texts.length).toBeGreaterThan(0)
    expect(headingsOf(texts[0]!)).not.toContain(H.add)
    expect(headingsOf(texts[0]!)).toContain(H.edit)
    for (const text of texts) expect(text).not.toContain("editor_add_media")
  })

  it.each(RECIPE_TOOLS())("withholding %s alone: no served text names it, and every served text holds", async (tool) => {
    const { listed, texts } = await servedWithOffer(tool)
    expect(listed.has(tool)).toBe(false)
    for (const text of texts) expectServedTrue(text, listed)
  })
})

describe("the tools a server lists (listed-tools.ts)", () => {
  it("records what reached the SDK beneath the offer: a withheld tool is not among them", () => {
    const server = buildServer()
    recordListedTools(server)
    const offer = { viewer: { admin: false }, refusalOf: (t: string) => (t === "list_models" ? { code: "node_not_available" as const, message: "x" } : undefined), nodeOffered: () => true, modelOffered: () => true }
    installToolOffer(server, { session: { userId: "u1" }, offer })
    for (const name of ["ping", "list_models", "get_recipe"]) server.registerTool(name, { description: name }, async () => ({ content: [] }))
    expect([...listedToolsOf(server)].sort()).toEqual(["get_recipe", "ping"])
  })

  it("a server nothing was recorded on lists nothing", () => {
    expect(listedToolsOf(buildServer()).size).toBe(0)
  })
})

describe("gated recipes: the serving itself", () => {
  it("every other recipe declares no need, holds no marker, and is served byte for byte", () => {
    for (const { name, needs } of loadRecipeCatalog()) {
      if (name === EDITOR_AGENT_RECIPE || name === "video-understanding") continue
      expect(needs, name).toBeUndefined()
      const raw = loadRecipe(name)!
      expect(servedRecipeText(raw, new Set()), name).toBe(raw)
      expect(loadAnyRecipe(name), name).toBe(raw)
      for (const file of filesOf(join(RECIPES_DIR, name))) {
        const f = loadRecipeFile(name, file)!
        expect(servedRecipeText(f, new Set()), `${name}/${file}`).toBe(f)
        expect(loadAnyRecipe(name, file), `${name}/${file}`).toBe(f)
      }
    }
  })

  it("every file of the editor recipe has well-formed markers", () => {
    expect(recipeLines(loadRecipe(EDITOR_AGENT_RECIPE)!)).not.toBeNull()
    for (const file of REFERENCE_FILES) expect(recipeLines(loadRecipeFile(EDITOR_AGENT_RECIPE, file)!), file).not.toBeNull()
  })

  it("a block is served only when every tool it needs is listed; blocks nest; markers are never served", () => {
    const raw = ["a", "<!-- needs: x y -->", "b", "<!-- needs: z -->", "c", "<!-- end needs -->", "<!-- end needs -->", "d"].join("\n")
    expect(servedRecipeText(raw, new Set())).toBe("a\nd")
    expect(servedRecipeText(raw, new Set(["x"]))).toBe("a\nd")
    expect(servedRecipeText(raw, new Set(["x", "y"]))).toBe("a\nb\nd")
    expect(servedRecipeText(raw, new Set(["x", "y", "z"]))).toBe("a\nb\nc\nd")
    expect(servedRecipeText(raw, new Set(["z"]))).toBe("a\nd")
  })

  it("a malformed marker makes the text unservable", () => {
    expect(servedRecipeText("a\n<!-- needs: x -->\nb", new Set(["x"]))).toBeNull()
    expect(servedRecipeText("a\n<!-- end needs -->", new Set())).toBeNull()
    expect(servedRecipeText("a <!-- needs: x --> b", new Set(["x"]))).toBeNull()
    expect(servedRecipeText("<!-- needs: X -->\nb\n<!-- end needs -->", new Set(["X"]))).toBeNull()
  })

  it("with no list given, the gated recipe is never served, body or file", () => {
    expect(loadAnyRecipe(EDITOR_AGENT_RECIPE)).toBeNull()
    expect(loadAnyRecipe(EDITOR_AGENT_RECIPE, "references/refusals.md")).toBeNull()
    expect(loadAnyRecipe(EDITOR_AGENT_RECIPE, undefined, { listed: new Set(["open_editor_session", "get_editor_session"]) })).toBeNull()
    expect(loadAnyRecipe(EDITOR_AGENT_RECIPE, undefined, { listed: new Set(["open_editor_session", "get_editor_session", "editor_get_timeline"]) })).not.toBeNull()
  })
})
