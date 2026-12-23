// @test-watches backend/skills/recipes/** backend/src/lib/mcp/__tests__/fixtures/tool-surface.json
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"
import { describe, it, expect, vi, beforeEach } from "vitest"
import { listRecipes, loadAnyRecipe, loadRecipeCatalog, loadRecipe, loadRecipeFile, parseRecipeFrontmatter, registerRecipeTool } from "../recipes.js"

vi.mock("../../../private-plugins/recipe-registry.js", () => ({ getPluginRecipes: () => mockRecipes }))
let mockRecipes: Record<string, { description: string; triggers: string[]; library?: boolean; body: string; files: Record<string, string> }> = {}
const session = (firstParty = false) => ({ firstParty }) as never

/** backend/skills/recipes, resolved from this test file's location. */
const RECIPES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../skills/recipes")

function recipeDirs(): string[] {
  return readdirSync(RECIPES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
}

/** Every file shipped inside a recipe folder (RECIPE.md + references/*). */
function recipeFiles(name: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry)
      if (statSync(p).isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(join(RECIPES_DIR, name))
  return out
}

describe("recipe catalog", () => {
  it("every recipe directory on disk parses and appears in the catalog", () => {
    // loadRecipeCatalog SKIPS malformed recipes by design (one broken folder
    // must not take the catalog down in production). This test is the flip
    // side: in CI a skipped recipe is a silently unshipped recipe, so every
    // directory that exists must round-trip into a catalog entry.
    const catalog = loadRecipeCatalog()
    const names = catalog.map((r) => r.name)
    for (const dir of recipeDirs()) {
      expect(names, `recipe '${dir}' is on disk but missing from the catalog (malformed frontmatter?)`).toContain(dir)
    }
    for (const entry of catalog) {
      expect(entry.description.length).toBeGreaterThan(0)
      expect(entry.triggers.length).toBeGreaterThan(0)
      expect(loadRecipe(entry.name)).toBeTruthy()
    }
  })

  it("no recipe file carries a URL, a uuid, or an emoji", () => {
    // Recipes are served content that teaches STRUCTURE and idioms — never an
    // address or a concrete asset. The copilot's media posture depends on ids
    // arriving from the user, not from prose it read; a URL in a recipe would
    // also rot the moment the asset moves.
    const urlRe = /https?:\/\//i
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
    for (const dir of recipeDirs()) {
      for (const file of recipeFiles(dir)) {
        const text = readFileSync(file, "utf-8")
        expect(urlRe.test(text), `URL in ${file}`).toBe(false)
        expect(uuidRe.test(text), `uuid in ${file}`).toBe(false)
        expect(emojiRe.test(text), `emoji in ${file}`).toBe(false)
      }
    }
  })

  it("loads the full recipe body with frontmatter stripped", () => {
    const body = loadRecipe("video-explainer")
    expect(body).toBeTruthy()
    expect(body!.startsWith("---")).toBe(false) // frontmatter removed
    expect(body!).toContain("assemble_narrated_video")
  })

  it("one-character-any-scene teaches the token idiom", () => {
    const body = loadRecipe("one-character-any-scene")
    expect(body).toBeTruthy()
    // The load-bearing idiom the recipe exists to teach.
    expect(body!).toContain("{image:1:person} with {image:2:face}")
    expect(body!).toContain("references")
  })

  it("podcast-editing walks multicam → Preview → review → Render final, and names the stop-rule flag", () => {
    const body = loadRecipe("podcast-editing")
    expect(body).toBeTruthy()
    // The multicam chain, in the verbs that run it.
    for (const verb of ["transcribe", "audio_sync", "plan_edit", "switch_cameras", "apply_edl"]) {
      expect(body!, verb).toContain(`\`${verb}\``)
    }
    expect(body!).toContain("diarize: true")
    expect(body!).toContain("offsets")
    // A speaker left out of speaker_map goes first to the source whose
    // `speakers` list names them — Camera Switch's own order.
    expect(body!.replace(/\s+/g, " ")).toContain("goes to the source whose `speakers` list names them, else the `wide` camera")
    // Review on a Preview, then the final render.
    expect(body!).toContain('quality: "proxy"')
    expect(body!).toContain('quality: "final"')
    expect(body!).toContain("Render final")
    // A workflow run that holds a Preview render is refused off the editor
    // only where the flag is on — the recipe must say both halves.
    expect(body!).toContain("PREVIEW_STOP_RULE_ENABLED")
    expect(body!).toContain("preview_review_required")
  })

  /** The backticked tokens in `body` that are neither a known field name nor
   *  a registered tool. Single-word tokens count: `transcribe` is a verb too. */
  function unknownVerbs(body: string): string[] {
    const surface = JSON.parse(
      readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../__tests__/fixtures/tool-surface.json"), "utf8"),
    ) as Record<string, string[]>
    const known = new Set(surface["cloud/all"])
    const fields = new Set([
      "word_timestamps", "threshold_db", "min_silence_ms", "pad_ms", "target_duration_sec", "target_aspect",
      "output_data", "plan_tier", "clip_key", "crossfade_ms", "speaker_map", "speaker_names", "transcript_source_id",
      "offset_ms", "layout_hints", "error_message", "job_id", "preview_review_required", "preview_render_nested",
      "media_url", "intro_card_url", "formats", "target_length_sec", "edited_edl",
      // tighten_episode's and make_trailer's recordings (verbs-use-case-recordings.ts).
      "media_urls", "master_audio_url", "cameras", "wide_camera", "already_synced", "speaker_cameras",
      // …and its framing source (verbs-use-case-framing.ts).
      "framing_source",
      // The refusal codes that say what held a run, and the list-driven refusal.
      "preview_review_required_review_on", "preview_review_required_mixed", "preview_render_nested_review_on",
      "preview_render_nested_mixed", "use_case_review_list_driven",
      // Single-word field names, values and EDL vocabulary the recipe names.
      "audio", "chapters", "clips", "clock", "count", "crossfade", "cut", "edl", "emphasis", "filler", "id",
      "layout", "meta", "mic", "mode", "notes", "offsets", "pan", "ranges", "reason", "reference", "segments",
      "silence", "sources", "speakers", "tighten", "trailer", "transcript", "transition", "video", "wide", "xfade", "zoom",
    ])
    const tokens = [...body.matchAll(/`([a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1]!)
    return [...new Set(tokens)].filter((t) => !fields.has(t) && !known.has(t))
  }

  it("podcast-editing names only verbs that exist", () => {
    // Every backticked lower-case token that is not a known field name must be
    // a registered tool — a renamed or imagined verb fails here.
    expect(unknownVerbs(loadRecipe("podcast-editing")!)).toEqual([])
  })

  it("the verb guard catches a single-word verb that is not registered", () => {
    // A renamed `transcribe` must not slip past: one-word tokens are checked too.
    expect(unknownVerbs("Call `transcriber`, then `plan_edit`.")).toEqual(["transcriber"])
    expect(unknownVerbs("Call `transcribe`, then `plan_edit`.")).toEqual([])
  })

  it("product-photoshoot teaches the ownership fork", () => {
    const body = loadRecipe("product-photoshoot")
    expect(body).toBeTruthy()
    // The load-bearing distinction: a foreign photo may only feed the
    // describe node — never any generate node's references input.
    expect(body!).toContain("Is the photo YOUR product")
    expect(body!).toContain("the foreign photo touches ONLY the describe node")
  })

  it("song-from-reference leads with the ownership fork — analysis, never a cover, for foreign songs", () => {
    const body = loadRecipe("song-from-reference")
    expect(body).toBeTruthy()
    // The load-bearing lesson (incident 2026-08-25: a released song wired
    // into suno-cover was refused by catalog matching AFTER the pipeline ran).
    expect(body!).toContain("whose recording is it?")
    expect(body!).toContain("Do NOT build a cover from it")
    // The v4 lesson (owner's correct example): the analysis emits a FILM
    // JSON, so an llm-chat DISTILLER sits between analyzer and composer,
    // with its name-scrubbing system prompt shipped as a reference file.
    expect(body!).toContain("Never wire it")
    expect(body!).toContain("references/style-brief-system-prompt.md")
  })

  it("bundled reference files load through loadRecipeFile", () => {
    for (const [recipe, rel] of [
      ["one-character-any-scene", "references/prompts.md"],
      ["camera-coverage", "references/coverage-brief.md"],
      ["multi-reference-control", "references/prompt-walkthrough.md"],
      ["instagram-carousel", "references/system-prompt.md"],
      ["product-photoshoot", "references/shot-list.md"],
      ["song-from-reference", "references/style-brief-system-prompt.md"],
    ] as const) {
      expect(loadRecipeFile(recipe, rel), `${recipe}/${rel}`).toBeTruthy()
    }
  })

  it("returns null for an unknown recipe", () => {
    expect(loadRecipe("does-not-exist")).toBeNull()
  })

  it("rejects a malformed frontmatter block", () => {
    expect(() => parseRecipeFrontmatter("no frontmatter here")).toThrow()
  })

  it("blocks path traversal in loadRecipeFile", () => {
    // Attempts to escape the recipe's own folder and read a sibling
    // recipe's doctrine file — the resolved path must be rejected before
    // any read is attempted, regardless of whether the target exists.
    expect(loadRecipeFile("video-explainer", "../../video-director/doctrine.md")).toBeNull()
  })

  it("sanity: the RECIPES_DIR this test scans is the directory the loader serves", () => {
    // If the relative resolution here ever drifts from resolveRecipesDir()'s,
    // the sweep above would scan nothing and pass vacuously.
    expect(existsSync(join(RECIPES_DIR, "video-explainer", "RECIPE.md"))).toBe(true)
    expect(recipeDirs().length).toBeGreaterThanOrEqual(8)
  })
})

describe("plugin recipe seam", () => {
  beforeEach(() => {
    mockRecipes = {
      "cloud-flow": { description: "A cloud flow", triggers: ["cloud"], body: "FLOW", files: { "ref.md": "REF" } },
      "cloud-lib": { description: "lib", triggers: ["lib"], library: true, body: "LIB", files: {} },
      "video-explainer": { description: "shadow", triggers: ["x"], body: "SHADOW", files: {} },
    }
  })
  it("lists plugin recipes but not libraries", () => {
    const names = listRecipes(session()).map((r) => r.name)
    expect(names).toContain("cloud-flow")
    expect(names).not.toContain("cloud-lib")
  })
  it("a local recipe wins a name collision", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    expect(loadAnyRecipe("video-explainer")).not.toBe("SHADOW")
    expect(listRecipes(session()).filter((r) => r.name === "video-explainer")).toHaveLength(1)
    expect(warnSpy.mock.calls.flat().join(" ")).toContain("video-explainer")
    warnSpy.mockRestore()
  })
  it("loads a plugin recipe body, a plugin file, and a library by name", () => {
    expect(loadAnyRecipe("cloud-flow")).toBe("FLOW")
    expect(loadAnyRecipe("cloud-flow", "ref.md")).toBe("REF")
    expect(loadAnyRecipe("cloud-lib")).toBe("LIB")
  })
  it.each(["../ref.md", "/etc/passwd", "..\\ref.md", "%2e%2e/ref.md"])("path-shaped file key %s is a plain miss", (f) => {
    expect(loadAnyRecipe("cloud-flow", f)).toBeNull()
  })
  it.each(["constructor", "__proto__"])("prototype-shaped recipe name %s is a plain miss", (n) => {
    expect(loadAnyRecipe(n)).toBeNull()
    expect(loadAnyRecipe(n, "x.md")).toBeNull()
  })
  it("constructor is a miss even with no plugins registered", () => {
    mockRecipes = {}
    expect(loadAnyRecipe("constructor")).toBeNull()
    expect(loadAnyRecipe("constructor", "x.md")).toBeNull()
  })
  it("first-party (copilot) sessions see no plugin recipes", () => {
    expect(listRecipes(session(true)).map((r) => r.name)).not.toContain("cloud-flow")
  })
  it("localOnly makes every plugin recipe, file and library a miss; local recipes still load", () => {
    expect(loadAnyRecipe("cloud-flow", undefined, { localOnly: true })).toBeNull()
    expect(loadAnyRecipe("cloud-flow", "ref.md", { localOnly: true })).toBeNull()
    expect(loadAnyRecipe("cloud-lib", undefined, { localOnly: true })).toBeNull()
    expect(loadAnyRecipe("video-explainer", undefined, { localOnly: true })).toBe(loadRecipe("video-explainer"))
    expect(loadAnyRecipe("video-explainer", "references/prompts.md", { localOnly: true })).toBe(
      loadRecipeFile("video-explainer", "references/prompts.md"),
    )
  })
  describe("get_recipe handler", () => {
    type ToolResult = { isError?: boolean; content: { type: string; text: string }[] }
    const handlerFor = (firstParty: boolean) => {
      let handler: ((args: { recipe?: string; file?: string }) => Promise<ToolResult>) | undefined
      const server = { registerTool: (_n: string, _c: unknown, h: typeof handler) => { handler = h } }
      registerRecipeTool(server as never, session(firstParty))
      if (!handler) throw new Error("get_recipe was not registered")
      return handler
    }
    it("a first-party (copilot) session cannot load a plugin recipe, library or file by name", async () => {
      const get = handlerFor(true)
      const body = await get({ recipe: "cloud-flow" })
      expect(body.isError).toBe(true)
      expect(body.content[0].text).toContain("No recipe 'cloud-flow'")
      expect(body.content[0].text).not.toContain("FLOW")
      const lib = await get({ recipe: "cloud-lib" })
      expect(lib.isError).toBe(true)
      expect(lib.content[0].text).toContain("No recipe 'cloud-lib'")
      const file = await get({ recipe: "cloud-flow", file: "ref.md" })
      expect(file.isError).toBe(true)
      expect(file.content[0].text).not.toContain("REF")
    })
    it("a first-party (copilot) session still loads local recipes and their files", async () => {
      const get = handlerFor(true)
      const body = await get({ recipe: "video-explainer" })
      expect(body.isError).toBeUndefined()
      expect(body.content[0].text).toBe(loadRecipe("video-explainer"))
      const file = await get({ recipe: "video-explainer", file: "references/prompts.md" })
      expect(file.isError).toBeUndefined()
      expect(file.content[0].text).toBe(loadRecipeFile("video-explainer", "references/prompts.md"))
    })
    it("a third-party session loads plugin recipes and files", async () => {
      const get = handlerFor(false)
      expect((await get({ recipe: "cloud-flow" })).content[0].text).toBe("FLOW")
      expect((await get({ recipe: "cloud-flow", file: "ref.md" })).content[0].text).toBe("REF")
      expect((await get({ recipe: "cloud-lib" })).content[0].text).toBe("LIB")
    })
  })
  it("with no plugins the listing equals the local catalog, a recipe that needs tools only where they are listed", () => {
    mockRecipes = {}
    const catalog = loadRecipeCatalog()
    expect(listRecipes(session()).map((r) => r.name)).toEqual(catalog.filter((r) => !r.needs).map((r) => r.name))
    const every = new Set(catalog.flatMap((r) => r.needs ?? []))
    expect(listRecipes(session(), every).map((r) => r.name)).toEqual(catalog.map((r) => r.name))
  })
  it("a plugin recipe never takes the name of a local recipe this session is not served", () => {
    const gated = loadRecipeCatalog().find((r) => r.needs)!
    mockRecipes = { [gated.name]: { description: "shadow", triggers: ["x"], body: "SHADOW", files: {} } }
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    expect(listRecipes(session()).map((r) => r.name)).not.toContain(gated.name)
    expect(loadAnyRecipe(gated.name)).toBeNull()
    warnSpy.mockRestore()
  })
})

describe("video understanding and recreation", () => {
  const recipe = "video-understanding"
  const required = ["video_analysis", "get_job", "list_models"]
  const all = new Set([...required, "video_analysis_prompts"])
  const read = (listed: Set<string>) => loadAnyRecipe(recipe, undefined, { listed })

  it.each(required)("omits the recipe from discovery and direct reads without %s", missing => {
    const listed = new Set(all)
    listed.delete(missing)
    expect(listRecipes(session(), listed).map(r => r.name)).not.toContain(recipe)
    expect(read(listed)).toBeNull()
  })

  it("keeps questions and original writing available without the recreation tool", () => {
    const text = read(new Set(required))
    expect(text).toContain("Answer directly from existing evidence")
    expect(text).toContain("write the answer yourself")
    expect(text).toContain("Never invoke the dedicated writer")
    expect(text).toContain("Never rerun analysis just to write another prompt")
    expect(text).not.toMatch(/video_analysis_prompts|prompt_quote_credits|target_seconds|video-prompt:/)
  })

  it("teaches the decision, grouped questions, approval and delivery in order", () => {
    expect(listRecipes(session(), all).find(r => r.name === recipe)?.triggers)
      .toEqual(expect.arrayContaining(["turn this video into a prompt", "write a new prompt in the same style"]))
    const text = read(all)!
    const steps = ["Unclear intent", "Ask all unanswered", "Recreation choices", "Confirm costs", "call `video_analysis`", "Call `video_analysis_prompts`", "outputData.output.clips"]
    let offset = -1
    for (const step of steps) {
      const next = text.indexOf(step, offset + 1)
      expect(next, step).toBeGreaterThan(offset)
      offset = next
    }
    for (const choice of ["Smart", "Lite", "ranges", "target_seconds", "references", "max_seconds", "instructions",
      "analysis_job_id", "prompt_quote_credits", "full source duration", "combined selected source seconds", "free-only", "output.references"]) {
      expect(text).toContain(choice)
    }
  })
})
