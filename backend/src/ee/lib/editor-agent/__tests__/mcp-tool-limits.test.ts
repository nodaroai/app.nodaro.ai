/**
 * The MCP editor tools (core) restate the scopes, ids and limits of the editor
 * session routes, because core may not import this folder. Each restated value
 * must equal the one the server enforces, and both scopes must be real OAuth
 * scopes a connection can be granted.
 */
// @test-watches backend/src/ee/routes/editor-agent-internal-projects.ts
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { OAUTH_SCOPES } from "@nodaro/shared/apps"
import * as core from "../../../../lib/mcp/editor-session-limits.js"
import * as request from "../../editor-projects/request.js"
import * as allowlist from "../address-allowlist.js"
import * as gate from "../agent-gate.js"
import * as crew from "../crew.js"
import * as ee from "../keys.js"
import * as exportStore from "../export-store.js"
import * as content from "../project-content.js"
import * as projects from "../project-limits.js"
import * as plan from "../run-plan.js"
import * as sessionVersion from "../session-version.js"
import * as show from "../show.js"
import * as shown from "../shown-text.js"

describe("the MCP editor tools' limits are the server's", () => {
  it("names the same scopes, and both are OAuth scopes", () => {
    expect(core.EDITOR_READ_SCOPE).toBe(ee.EDITOR_READ_SCOPE)
    expect(core.EDITOR_WRITE_SCOPE).toBe(ee.EDITOR_WRITE_SCOPE)
    expect(OAUTH_SCOPES as readonly string[]).toContain(ee.EDITOR_READ_SCOPE)
    expect(OAUTH_SCOPES as readonly string[]).toContain(ee.EDITOR_WRITE_SCOPE)
  })

  it("checks ids with the server's patterns", () => {
    expect(core.SESSION_ID_PATTERN.source).toBe(ee.SESSION_ID_PATTERN.source)
    expect(core.BATCH_ID_PATTERN.source).toBe(ee.BATCH_ID_PATTERN.source)
    expect(core.PROJECT_REF_PATTERN.source).toBe(ee.PROJECT_REF_PATTERN.source)
    expect(core.AGENT_ID_PATTERN.source).toBe(ee.AGENT_ID_PATTERN.source)
    for (const pair of [
      [core.SESSION_ID_PATTERN, ee.SESSION_ID_PATTERN],
      [core.BATCH_ID_PATTERN, ee.BATCH_ID_PATTERN],
      [core.PROJECT_REF_PATTERN, ee.PROJECT_REF_PATTERN],
      [core.AGENT_ID_PATTERN, ee.AGENT_ID_PATTERN],
    ] as const) {
      expect(pair[0].flags).toBe(pair[1].flags)
    }
  })

  it("states the server's limits", () => {
    expect(core.LABEL_MAX).toBe(ee.LABEL_MAX)
    expect(core.MAX_OPS).toBe(ee.MAX_OPS)
    expect(core.MAX_ADD_ITEMS).toBe(ee.MAX_ADD_ITEMS)
    expect(core.MAX_FRAMES).toBe(ee.MAX_FRAMES)
    expect([...core.FRAME_WIDTHS]).toEqual([...ee.FRAME_WIDTHS])
    expect(core.FRAME_BUDGET_PER_HOUR).toBe(ee.FRAME_BUDGET_PER_HOUR)
    expect(core.FRAMES_COMMANDS_PER_MINUTE).toBe(ee.FRAMES_COMMANDS_PER_MINUTE)
    expect(core.LINK_TTL_S).toBe(ee.LINK_TTL_S)
    expect(core.SESSION_MAX_S).toBe(ee.SESSION_MAX_S)
  })

  it("states the crew's and the show's limits and shapes as the server checks them", () => {
    expect(core.CREW_MAX).toBe(crew.CREW_MAX)
    expect(core.CREW_NAME_MAX).toBe(crew.CREW_NAME_MAX)
    expect(core.CREW_ROLE_MAX).toBe(crew.CREW_ROLE_MAX)
    expect([...core.CREW_HOMES]).toEqual([...crew.CREW_HOMES])
    expect(core.CREW_WRITES_PER_MINUTE).toBe(ee.CREW_WRITES_PER_MINUTE)
    expect(core.SHOWS_PER_MINUTE).toBe(ee.SHOWS_PER_MINUTE)
    expect(core.SHOW_DRAW_MAX_MS).toBe(ee.SHOW_DRAW_MAX_MS)
    expect([...core.SHOW_MOODS]).toEqual([...show.SHOW_MOODS])
    expect(core.SHOW_NOTE_MAX).toBe(show.SHOW_NOTE_MAX)
    expect(core.SHOW_SAY_MAX).toBe(show.SHOW_SAY_MAX)
    expect(core.SHOW_HIGHLIGHTS_MAX).toBe(show.SHOW_HIGHLIGHTS_MAX)
    expect(core.SHOW_TYPED_MAX).toBe(show.SHOW_TYPED_MAX)
    expect(core.SHOW_GESTURE_LABEL_MAX).toBe(show.SHOW_GESTURE_LABEL_MAX)
    expect(core.SHOW_LASSO_POINTS_MAX).toBe(show.SHOW_LASSO_POINTS_MAX)
    for (const [mine, theirs] of [
      [core.CREW_COLOR_PATTERN, crew.CREW_COLOR_PATTERN],
      [core.SHOW_TARGET_PATTERN, show.SHOW_TARGET_PATTERN],
      [core.EDITOR_ID_PATTERN, show.EDITOR_ID_PATTERN],
    ] as const) {
      expect(mine.source).toBe(theirs.source)
      expect(mine.flags).toBe(theirs.flags)
    }
  })

  it("states an Edit with AI run's plan, ids and limits as the server checks them", () => {
    expect([...core.RUN_STEPS]).toEqual([...plan.EDIT_STEPS])
    expect([...core.RUN_LOOKS]).toEqual([...plan.LOOKS])
    expect([...core.RUN_LAYOUTS]).toEqual([...plan.SPEAKER_LAYOUTS])
    expect([...core.RUN_TITLE_LOOKS]).toEqual([...plan.TITLE_LOOKS])
    expect(core.RUN_COUNTS).toEqual({
      pictureShots: [plan.PICTURE_SHOTS_MIN, plan.PICTURE_SHOTS_MAX],
      clips: [plan.CLIPS_MIN, plan.CLIPS_MAX],
      brollCount: [plan.BROLL_MIN, plan.BROLL_MAX],
      titleCount: [plan.TITLES_MIN, plan.TITLES_MAX],
    })
    // Every count the plan takes, and nothing else: the settings a count of 1 is taken for (with their step, and a
    // picture change has its instruction).
    const takesCount = (setting: keyof typeof plan.SETTING_STEP) => {
      const step = plan.SETTING_STEP[setting]
      return plan.runPlan.safeParse({ steps: [step], ...(step === "picture" ? { picture: { instruction: "Make the sky blue" } } : {}), [setting]: 1 }).success
    }
    expect(Object.keys(core.RUN_COUNTS).sort()).toEqual((Object.keys(plan.SETTING_STEP) as Array<keyof typeof plan.SETTING_STEP>).filter(takesCount).sort())
    expect(core.RUN_MUSIC_STYLE_MAX).toBe(plan.MUSIC_STYLE_MAX)
    expect(core.RUN_PICTURE_WHAT_MAX).toBe(plan.PICTURE_WHAT_MAX)
    expect(core.RUN_PICTURE_INSTRUCTION_MAX).toBe(plan.PICTURE_INSTRUCTION_MAX)
    expect(core.RUNS_PER_MINUTE).toBe(ee.RUNS_PER_MINUTE)
    expect(core.QUOTE_TTL_S).toBe(ee.QUOTE_TTL_S)
    for (const [mine, theirs] of [
      [core.RUN_ID_PATTERN, ee.RUN_ID_PATTERN],
      [core.QUOTE_ID_PATTERN, ee.QUOTE_ID_PATTERN],
    ] as const) {
      expect(mine.source).toBe(theirs.source)
      expect(mine.flags).toBe(theirs.flags)
    }
  })

  it("states an export's id, sizes, qualities and hourly limit as the server checks them", () => {
    expect(core.EXPORT_ID_PATTERN.source).toBe(ee.EXPORT_ID_PATTERN.source)
    expect(core.EXPORT_ID_PATTERN.flags).toBe(ee.EXPORT_ID_PATTERN.flags)
    expect(core.EXPORTS_PER_HOUR).toBe(ee.EXPORTS_PER_HOUR)
    expect(core.EXPORT_SIZES).toEqual(exportStore.EXPORT_SIZES)
    expect(core.EXPORT_QUALITIES).toEqual(exportStore.EXPORT_QUALITIES)
  })

  it("states the person's projects' list, name filter, version, file cap and rates as the server checks them", () => {
    expect(core.PROJECT_LIST_MAX).toBe(projects.PROJECT_LIST_MAX)
    expect(core.PROJECT_LIST_DEFAULT).toBe(projects.PROJECT_LIST_DEFAULT)
    expect(core.PROJECT_NAME_FILTER_MAX).toBe(projects.PROJECT_NAME_FILTER_MAX)
    expect(core.PROJECT_VERSIONS_LISTED_MAX).toBe(projects.PROJECT_VERSIONS_LISTED_MAX)
    expect(core.PROJECT_READS_PER_MINUTE).toBe(projects.PROJECT_READS_PER_MINUTE)
    expect(core.PROJECT_FILE_READS_PER_MINUTE).toBe(projects.PROJECT_FILE_READS_PER_MINUTE)
    expect(core.PROJECT_FILE_MAX_BYTES).toBe(content.AGENT_FILE_MAX_BYTES)
    expect(core.PROJECT_NAME_FILTER_PRINTABLE.source).toBe(shown.PRINTABLE.source)
    expect(core.PROJECT_NAME_FILTER_PRINTABLE.flags).toBe(shown.PRINTABLE.flags)
    expect(core.PROJECT_ID_PATTERN.source).toBe(gate.UUID.source)
    expect(core.PROJECT_ID_PATTERN.flags).toBe(gate.UUID.flags)
    expect(core.PROJECT_TEXT_MAX_CHARS).toBe(content.AGENT_TEXT_MAX_CHARS)
    expect(core.PROJECT_MEDIA_TYPE_PATTERN.source).toBe(allowlist.MEDIA_TYPE.source)
    expect(core.PROJECT_MEDIA_TYPE_PATTERN.flags).toBe(allowlist.MEDIA_TYPE.flags)
    // The cursor the list route takes back: the bound its schema states.
    const route = readFileSync(fileURLToPath(new URL("../../../routes/editor-agent-internal-projects.ts", import.meta.url)), "utf8")
    expect(Number(/const cursor = z\s*\.string\(\)\s*\.max\((\d+)\)/.exec(route)?.[1])).toBe(core.PROJECT_CURSOR_MAX)
    // The highest version a session is opened on, and a project read takes, and not one more.
    expect(sessionVersion.sessionVersionNumber.safeParse(core.PROJECT_VERSION_MAX).success).toBe(true)
    expect(sessionVersion.sessionVersionNumber.safeParse(core.PROJECT_VERSION_MAX + 1).success).toBe(false)
    expect(request.versionNumber.safeParse(String(core.PROJECT_VERSION_MAX)).success).toBe(true)
    expect(request.versionNumber.safeParse(String(core.PROJECT_VERSION_MAX + 1)).success).toBe(false)
  })

  it("states the longest media id and the asset id a project read answers, as the server reads them from a project file", () => {
    const id = (length: number) => "ab12-cd34-".repeat(30).slice(0, length)
    const entry = (assetId: string) => ({ ref: "r", name: "a.mov", type: "video/mp4", assetUrl: "https://cdn.example.com/a.mov", assetId })
    const media = (value: Record<string, unknown>) =>
      (content.agentProjectContent({ format: 1, projectJson: {}, media: value }, { withFile: false, fileMaxBytes: 1024 }).media ?? []).map((m) => [m.mediaId.length, m.assetId?.length ?? null])
    const longest = core.PROJECT_MEDIA_ID_MAX_CHARS
    expect(media({ [id(longest)]: entry(id(64)) })).toEqual([[longest, 64]])
    expect(media({ [id(longest + 1)]: entry(id(64)) })).toEqual([])
    expect(media({ [id(8)]: entry(id(65)) })).toEqual([[8, null]])
    expect(core.PROJECT_ASSET_ID_PATTERN.test(id(64))).toBe(true)
    expect(core.PROJECT_ASSET_ID_PATTERN.test(id(65))).toBe(false)
  })
})
