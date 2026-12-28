/**
 * Lip sync in a film is charged for each spoken line, so it is on only when the
 * film's settings turn it on, however the film is started or saved.
 */
import { describe, expect, it } from "vitest"
import { filmLipSyncEnabled, PipelineConfigSchema, PipelineInputSchema } from "../pipeline-types.js"

const film = (config?: Record<string, unknown>) =>
  PipelineInputSchema.parse({
    root_node_id: "r",
    story_prompt: "A lighthouse keeper finds a letter.",
    target_duration_seconds: 30,
    format: "short_film",
    ...(config ? { config } : {}),
  })

describe("lip sync of a film", () => {
  it.each([
    ["no settings", undefined],
    ["empty settings", {}],
    ["settings that do not name it", { music_enabled: true, video_model: "kling-turbo" }],
    ["settings that turn it off", { lipsync_enabled: false }],
  ])("is off with %s", (_name, config) => {
    expect(filmLipSyncEnabled(film(config).config)).toBe(false)
  })

  it("is on when the settings turn it on", () => {
    expect(film({ lipsync_enabled: true }).config).toMatchObject({ lipsync_enabled: true })
    expect(filmLipSyncEnabled(film({ lipsync_enabled: true }).config)).toBe(true)
  })

  it("only lip sync changed: music and narration are on unless turned off", () => {
    expect(PipelineConfigSchema.parse({})).toMatchObject({ lipsync_enabled: false, music_enabled: true, narration_enabled: true })
  })

  it.each([null, undefined, {}, { lipsync_enabled: null }, { lipsync_enabled: "true" }, { lipsync_enabled: 1 }])("a saved film with %j has none", (config) => {
    expect(filmLipSyncEnabled(config)).toBe(false)
  })
})
