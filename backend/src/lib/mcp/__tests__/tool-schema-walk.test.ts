/**
 * L4#3 — MCP tool schema ↔ implementation walk.
 *
 * Every `server.registerTool(name, opts, handler)` call in the MCP tool
 * files declares an `inputSchema` with parameter keys. The handler body
 * destructures or reads `args.<key>`. If the schema declares a key the
 * handler never reads, the schema is misleading. If the handler reads a
 * key the schema doesn't declare, the MCP runtime silently drops it
 * (request validation strips unknown fields).
 *
 * The walk is regex-based, not AST-based — sufficient for the structured
 * style the tool files use. Two checks per tool:
 *
 *   1. **Schema is non-trivial** — has at least one parameter key.
 *      Tools with no inputs are flagged via empty-input allowlist.
 *
 *   2. **Every schema key is referenced** somewhere in the file by the
 *      pattern `args.<key>` OR `{ <key> }` (destructuring). False
 *      positives are fine; false negatives (key not used) is the bug.
 *
 * Bug class: developer renames a schema key but forgets to update the
 * handler. Tool silently malfunctions when called from Claude.
 */

import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { LLM_MCP_FIELDS } from "../tools/_llm-fields.js"
import { SCENE3D_MCP_AUTHORING_FIELDS } from "../tools/verbs-scene3d.js"
import { imageBatchArgs } from "../tools/_image-batch.js"
import { imageFormatArgs } from "../tools/_image-format-args.js"
import { recordingsInputShape } from "../tools/verbs-use-case-recordings.js"
import { framingSourceInputShape } from "../tools/verbs-use-case-framing.js"
import { trendRunShape } from "../tools/trends.js"
import { castSwapRolePreviewArgs, castSwapRolePrevizArgs, castSwapRolePrevizArgsBrief } from "../tools/cast-swap.js"
import { videoOverlayBoxArgs } from "../tools/verbs-video-overlay.js"
import { editorAgentArgs, editorSessionArgs } from "../tools/_editor-args.js"

const TOOLS_DIR = join(__dirname, "..", "tools")
const TOOL_FILES = readdirSync(TOOLS_DIR).filter(
  (f) =>
    f.endsWith(".ts") &&
    !f.endsWith(".d.ts") &&
    !f.endsWith(".test.ts") &&
    !f.startsWith("_") /* helpers like _verb-helpers, _wait-for-job */,
)

interface ParsedTool {
  file: string
  name: string
  schemaKeys: string[]
  /** The full file source — used to check key references in handlers. */
  source: string
}

/**
 * Parse a tool file and return one entry per registerTool call. The shape we
 * scan for:
 *
 *   server.registerTool(
 *     "name",
 *     { ..., inputSchema: { keyA: z.foo(...), keyB: z.bar(...).optional(), ... }, ... },
 *     async (args) => { ... },
 *   )
 *
 * The inputSchema object body is captured by counting braces from the open
 * `{` to its matching `}`.
 */
function parseToolFile(filename: string): ParsedTool[] {
  const path = join(TOOLS_DIR, filename)
  const source = readFileSync(path, "utf8")
  const tools: ParsedTool[] = []

  // Find each `server.registerTool(...)` opening + tool name.
  const callMatches = source.matchAll(
    /server\.registerTool\(\s*["']([^"']+)["']\s*,\s*\{/g,
  )
  for (const m of callMatches) {
    const name = m[1]
    const matchEnd = (m.index ?? 0) + m[0].length
    const inputSchemaIdx = source.indexOf("inputSchema", matchEnd)
    if (inputSchemaIdx === -1) {
      tools.push({ file: filename, name, schemaKeys: [], source })
      continue
    }
    // A use-case run verb's schema is its shared input's `shape` (verbs-use-case-input.ts:
    // `inputSchema: X_INPUT.shape`, the same shape estimate_use_case validates against):
    // walk that object literal, in the same file, as if it were written inline.
    const shared = /^inputSchema\s*:\s*([A-Z][A-Z0-9_]*)\.shape\b/.exec(source.slice(inputSchemaIdx))
    const sharedAt = shared ? source.search(new RegExp(`const ${shared[1]} = useCaseVerbInput\\(\\{`)) : -1
    if (shared && sharedAt === -1) {
      throw new Error(`Tool "${name}" in ${filename} takes ${shared[1]}.shape, but no \`const ${shared[1]} = useCaseVerbInput({\` is in that file`)
    }
    const openIdx = source.indexOf("{", shared ? source.indexOf("shape:", sharedAt) : inputSchemaIdx)
    if (openIdx === -1) {
      tools.push({ file: filename, name, schemaKeys: [], source })
      continue
    }
    // Walk to matching `}`
    let depth = 1
    let i = openIdx + 1
    while (i < source.length && depth > 0) {
      if (source[i] === "{") depth++
      else if (source[i] === "}") depth--
      i++
    }
    const schemaBody = source.slice(openIdx + 1, i - 1)
    // Top-level keys: lines like `  keyName: z.something(...)` or
    // `  "keyName": z.something(...)`. Only count keys with a direct `z.`
    // value; defensive against future helper functions.
    // Allow whitespace (including newlines) between `z` and `.method()` —
    // multi-line builders like `key: z\n  .string()\n  .optional()` are
    // common for keys with several modifiers.
    const keyMatches = schemaBody.matchAll(
      /^\s*(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\s*:\s*z\s*\./gm,
    )
    const keys = [...keyMatches].map((k) => (k[1] ?? k[2]) as string)
    tools.push({ file: filename, name, schemaKeys: [...keys, ...spreadKeys(schemaBody, name)], source })
  }
  return tools
}

/**
 * Shared schema fragments a tool may spread into its `inputSchema`.
 *
 * The key-scan above only sees literal `key: z.…` lines, so a spread would
 * silently REMOVE its keys from the walk — coverage quietly shrinking as the
 * codebase gets more DRY, which is the opposite of what should happen. Each
 * fragment is resolved to its real keys here, and an unrecognised spread is a
 * hard failure rather than a silent skip.
 */
const SCHEMA_FRAGMENTS: Record<string, readonly string[]> = {
  SCENE3D_MCP_AUTHORING_FIELDS: Object.keys(SCENE3D_MCP_AUTHORING_FIELDS),
  LLM_MCP_FIELDS: Object.keys(LLM_MCP_FIELDS),
  // generate_image reads these by name (`args.count`, `args.models`), so they
  // need no mapper below.
  imageBatchArgs: Object.keys(imageBatchArgs),
  // A use-case verb's recordings (media_url / media_urls, master_audio_url, cameras).
  recordingsInputShape: Object.keys(recordingsInputShape),
  // A framing use-case verb's framing source (framing_source).
  framingSourceInputShape: Object.keys(framingSourceInputShape),
  // estimate_trend / run_trend: a trend run's inputs (slug, slots, example, …).
  trendRunShape: Object.keys(trendRunShape),
  // video_remake: every role kind's preview-only settings (preview_name, in_preview),
  // read by name where the roles are mapped, so they need no mapper below.
  castSwapRolePreviewArgs: Object.keys(castSwapRolePreviewArgs),
  // video_remake: every role kind's previz-only setting (subject), sent with the rest of the role as it is.
  castSwapRolePrevizArgs: Object.keys(castSwapRolePrevizArgs),
  castSwapRolePrevizArgsBrief: Object.keys(castSwapRolePrevizArgsBrief),
  // overlay_images: a layer's box (anchor, x, y, width, height, fit), forwarded
  // with the rest of the layer; `base_box` takes the same fields by name.
  videoOverlayBoxArgs: Object.keys(videoOverlayBoxArgs),
  // generate_image / modify_image / image_to_image: the output format and a GIF's or an SVG's levers.
  imageFormatArgs: Object.keys(imageFormatArgs),
  // The editor-session tools: the session every in-session tool names (session_id),
  // and the history name the edit tools keep changes under (agent); both read by name.
  editorSessionArgs: Object.keys(editorSessionArgs),
  editorAgentArgs: Object.keys(editorAgentArgs),
}

/**
 * The mapper each fragment's keys are read through. A fragment is consumed by
 * passing `args` wholesale (`...llmPayloadFields(args)`), so the literal
 * `args.<key>` reference the walk looks for can never appear — the reference
 * check accepts the mapper call instead. Requiring a specific mapper (rather
 * than exempting fragment keys outright) keeps the check real: spread the
 * fields and forget to forward them, and this still fails.
 */
const FRAGMENT_CONSUMERS: Record<string, string> = {
  LLM_MCP_FIELDS: "llmPayloadFields(args)",
  recordingsInputShape: "recordingsPayload(args)",
  framingSourceInputShape: "framingSourcePayload(args)",
  trendRunShape: "runBody(args)",
  // generate_image passes its `effective` args, the edit verbs `args`.
  imageFormatArgs: "imageFormatBody(",
}

/** Keys that a spread fragment contributes, mapped to the consumer call that
 *  must appear in the file for them to count as read. */
const FRAGMENT_KEY_CONSUMER = new Map<string, string>(
  Object.entries(SCHEMA_FRAGMENTS).flatMap(([name, keys]) =>
    keys.map((k) => [k, FRAGMENT_CONSUMERS[name] as string] as [string, string]),
  ),
)

function spreadKeys(schemaBody: string, toolName: string): string[] {
  const out: string[] = []
  for (const m of schemaBody.matchAll(/^\s*\.\.\.([A-Za-z_][A-Za-z0-9_]*)\s*,?\s*$/gm)) {
    const fragment = SCHEMA_FRAGMENTS[m[1] as string]
    if (!fragment) {
      throw new Error(
        `Tool "${toolName}" spreads unknown schema fragment "${m[1]}". Add it to ` +
          `SCHEMA_FRAGMENTS in tool-schema-walk.test.ts so its keys stay covered by the walk.`,
      )
    }
    out.push(...fragment)
  }
  return out
}

const ALL_TOOLS: ParsedTool[] = []
for (const f of TOOL_FILES) {
  ALL_TOOLS.push(...parseToolFile(f))
}

/**
 * Tools that legitimately have no input parameters (e.g. `check_balance`,
 * `ping`). Add entries here ONLY when truly parameter-less.
 */
const TOOLS_WITHOUT_INPUTS: ReadonlySet<string> = new Set<string>([
  // Tools confirmed parameter-less by manual inspection. Most "list_*" tools
  // accept pagination params (limit/cursor/search) and are NOT in this set.
  "check_balance",
  // A person tracks at most COMPETITORS_MAX (50) brands, so the list returns
  // all of them, and the cards are each brand's latest scan's cards — bounded
  // the same way. No pagination or filter to offer. See competitors.ts.
  "competitor_cards",
  "list_competitors",
  // A person has at most a few hundred collections (COLLECTION_TIER_CAPS tops
  // out at 300), so the list returns all of them with their counts and the
  // plan's caps — no pagination or filter to offer. See collections.ts.
  "list_collections",
  // A person connects a handful of social accounts, so the list returns all of
  // them: no pagination or filter to offer. See social-posts.ts.
  "list_social_accounts",
  // A person stars at most MAX_VOICE_FAVORITES_PER_USER (500) voices, so the
  // list returns all of them, newest first — no pagination or filter to offer.
  // See voice-favorites.ts.
  "list_voice_favorites",
  // A person keeps a handful of voices of their own (the per-account limit of
  // saved designed voices, plus any cloned before cloning was retired), so the
  // list returns all of them — no pagination or filter to offer. See
  // saved-voices.ts.
  "list_saved_voices",
  // Pure content-delivery tool — returns the generated recast authoring guide
  // verbatim. No knobs, no per-call variation. See recast.ts.
  "get_recast_authoring_skill",
  // Projects are few per user (one folder per workspace area), so the list
  // tool intentionally returns all of them — no pagination/filter params.
  "list_projects",
  // Pure content-delivery tool — returns the canonical Film Director SKILL.md
  // verbatim. No knobs, no per-call variation. See film-director.ts.
  "start_film_director",
  // Pure content-delivery tool — returns backend/skills/workflow-editor.md
  // verbatim. No knobs, no per-call variation. See skill-loaders.ts.
  // (get_node_skill takes a `node_type` arg, so it has a schema and is NOT
  // in this allowlist.)
  "start_workflow_editor",
  // Pure content-delivery tool — returns the Video Director motion-doctrine
  // (HEADER + doctrine.md + explainer.md + product-launch.md). No inputs,
  // no side effects. Same posture as start_film_director. See video-director.ts.
  "start_video_director",
  // Blueprint catalog listing — returns all 6 shot-sequence blueprints. No
  // filter params (only 6 blueprints; a filter would add complexity without
  // value). Use get_shot_shape for per-blueprint detail. See shot-shapes.ts.
  "list_shot_shapes",
  // Brand-token preset catalog listing — returns all 8 presets. No filter
  // params (only 8 presets; a filter would add complexity without value).
  // See brand-presets.ts.
  "list_brand_presets",
  // Reads what THIS account belongs to — a person is in a handful of
  // workspaces, not a page of them, and there is nothing to filter by that
  // the caller does not already know. A parameter here would also invite the
  // idea that it can look up someone else's, which it cannot. See
  // workspaces.ts.
  "list_workspaces",
])

// ---------------------------------------------------------------------------
// Sanity: parser found a non-trivial number of tools.
// ---------------------------------------------------------------------------

describe("MCP tool walk sanity", () => {
  it("found at least 20 registered tools", () => {
    expect(ALL_TOOLS.length).toBeGreaterThanOrEqual(20)
  })

  it("baseline tools were parsed (list_components, get_component_inputs)", () => {
    const names = new Set(ALL_TOOLS.map((t) => t.name))
    expect(names.has("list_components")).toBe(true)
    expect(names.has("get_component_inputs")).toBe(true)
  })

  it("tool names are snake_case (no whitespace, lowercase)", () => {
    for (const t of ALL_TOOLS) {
      expect(
        /^[a-z][a-z0-9_]*$/.test(t.name),
        `Tool "${t.name}" in ${t.file} doesn't follow snake_case naming. MCP tool names should be lowercase letters, digits, and underscores only.`,
      ).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// Test 1 — every tool either has at least one schema key OR is in the
// no-inputs allowlist. Empty schemas with no allowlist entry mean the
// developer forgot to add params (or the parser missed them).
// ---------------------------------------------------------------------------

describe("MCP tools declare a non-empty inputSchema", () => {
  it.each(ALL_TOOLS.map((t) => [t.name, t.file, t.schemaKeys.length] as const))(
    'tool "%s" (in %s) has %d schema keys (or is in TOOLS_WITHOUT_INPUTS)',
    (name) => {
      const tool = ALL_TOOLS.find((t) => t.name === name)
      if (!tool) {
        throw new Error(`Tool ${name} not found in ALL_TOOLS — internal test bug`)
      }
      if (TOOLS_WITHOUT_INPUTS.has(name)) return
      expect(
        tool.schemaKeys.length,
        `Tool "${name}" in ${tool.file} has an empty inputSchema. Either it really takes no inputs (add to TOOLS_WITHOUT_INPUTS allowlist with explanation), OR the parser missed the schema body (check that keys use the "key: z.foo()" form, not a helper).`,
      ).toBeGreaterThan(0)
    },
  )
})

// ---------------------------------------------------------------------------
// Test 2 — every schema key is referenced somewhere in the tool's file
// (the handler body lives in the same file).
// ---------------------------------------------------------------------------

describe("MCP tool schema keys are referenced in the handler", () => {
  const cases: Array<[string, string, string]> = []
  for (const t of ALL_TOOLS) {
    for (const k of t.schemaKeys) {
      cases.push([t.name, k, t.file])
    }
  }

  it.each(cases)(
    'tool "%s" — schema key "%s" appears in %s',
    (toolName, key) => {
      const tool = ALL_TOOLS.find((t) => t.name === toolName)
      if (!tool) {
        throw new Error(`Tool ${toolName} not found — internal test bug`)
      }
      // A key that only arrives via a spread fragment is read through its
      // mapper, not by name.
      const consumer = FRAGMENT_KEY_CONSUMER.get(key)
      if (consumer && tool.source.includes(consumer)) return

      const escaped = key.replace(/[$()*+./?[\\\]^{|}-]/g, "\\$&")
      // Reference patterns: args.key, args["key"], or `{ key } = args` /
      // `({ key }) =>` destructuring.
      const pattern = new RegExp(
        `\\bargs\\s*\\.\\s*${escaped}\\b|\\bargs\\s*\\[\\s*["']${escaped}["']\\s*\\]|\\{[^}]*?\\b${escaped}\\b[^}]*?\\}`,
        "s",
      )
      expect(
        pattern.test(tool.source),
        `Tool "${toolName}" declares schema key "${key}" but the handler in ${tool.file} doesn't appear to read it (no \`args.${key}\`, \`args["${key}"]\`, or \`{ ${key} }\` reference found). Either the handler ignores this input (remove from schema), or it reads via a helper fn this static check missed (add an inline comment so future readers don't get confused).`,
      ).toBe(true)
    },
  )
})

// ---------------------------------------------------------------------------
// Test 3 — TOOLS_WITHOUT_INPUTS integrity.
// ---------------------------------------------------------------------------

describe("TOOLS_WITHOUT_INPUTS integrity", () => {
  it("every entry corresponds to a registered tool with no schema keys", () => {
    const stale: string[] = []
    const allNames = new Set(ALL_TOOLS.map((t) => t.name))
    for (const name of TOOLS_WITHOUT_INPUTS) {
      if (!allNames.has(name)) {
        stale.push(`${name} (no longer registered)`)
        continue
      }
      const tool = ALL_TOOLS.find((t) => t.name === name)
      if (tool && tool.schemaKeys.length > 0) {
        stale.push(`${name} (now declares ${tool.schemaKeys.length} keys)`)
      }
    }
    expect(
      stale,
      `These TOOLS_WITHOUT_INPUTS entries are stale — remove from allowlist: ${stale.join(", ")}`,
    ).toEqual([])
  })
})
