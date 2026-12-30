// @vitest-environment node
// @test-watches frontend/src/components/editor/config-panels/video-configs.tsx frontend/src/components/editor/config-panels/seedance-task-type-select.tsx frontend/src/components/editor/config-panels/seedance-draft-toggle.tsx frontend/src/components/nodes/node-quick-configs.tsx frontend/src/components/nodes/use-generate-video-strip-model.ts frontend/src/components/presentation/config-field-renderer.tsx frontend/src/lib/surface-availability.ts frontend/src/lib/route-choice-options.ts frontend/src/lib/generate-video-provider-snap.ts
/**
 * ROUTE CHOICE SITES (editor) — the choices a model is not offered right now
 * arrive with the viewer's availability answer (`models.hiddenChoices`,
 * surface-availability.ts) and every editor surface that offers a routable video
 * model's size, length or shape reads them through lib/route-choice-options.ts:
 *
 *   - every quick strip lever and every published app's field
 *     (`resolveQuickConfigOptions`, which both read);
 *   - the Generate Video run strip's own levers (use-generate-video-strip-model.ts);
 *   - the video config panels: each panel's resolution and length lock
 *     (`freeResLock` / `freeDurLock`, which every resolution and length row of
 *     the panel reads) and each aspect-ratio grid over a routable model's ratios;
 *   - the app runner's aspect-ratio fields;
 *   - the Draft lever (the panel toggle and the quick strip);
 *   - the Generate Video model snap (it never writes a hidden value).
 *
 * What a control may hide follows the host's own decision of what a run is
 * judged on (\`routeChoiceJudgedSettings\`, read through
 * \`menuHiddenChoices\`): every control names its node type, so a lane
 * judged by its mode alone never hides a value.
 *
 * A new site that drew one of these without the read would offer a choice the
 * server refuses; this census fails it.
 */
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { menuHiddenChoices } from "@nodaro/render-rules"

const SRC = join(__dirname, "..", "..")
const source = (rel: string) => readFileSync(join(SRC, rel), "utf8")

/** Each `<Tag … />` element's text in `text`. */
function elements(text: string, tag: string): string[] {
  const out: string[] = []
  let at = text.indexOf(`<${tag}`)
  while (at >= 0) {
    const end = text.indexOf("/>", at)
    out.push(text.slice(at, end < 0 ? undefined : end))
    at = text.indexOf(`<${tag}`, at + 1)
  }
  return out
}

describe("every editor site that offers a routable video model's choices reads the hidden ones", () => {
  it("the viewer's answer carries them", () => {
    expect(source("lib/surface-availability.ts")).toContain("json.models?.hiddenChoices")
  })

  it("every quick strip lever and app field leaves them out (resolveQuickConfigOptions)", () => {
    const text = source("components/nodes/node-quick-configs.tsx")
    const body = text.slice(text.indexOf("export function resolveQuickConfigOptions("), text.indexOf("function withoutHiddenRouteChoices("))
    expect(body).toContain("withoutHiddenRouteChoices(")
  })

  it("the Generate Video run strip reads them for its shape, length and size", () => {
    const text = source("components/nodes/use-generate-video-strip-model.ts")
    for (const setting of ["aspectRatio", "duration", "resolution"]) expect(text, setting).toMatch(new RegExp(`offeredRouteOptions\\("generate-video", routeData, "${setting}"`))
  })

  it("each video panel's size and length lock reads them first", () => {
    const text = source("components/editor/config-panels/video-configs.tsx")
    const locks = [...text.matchAll(/const (freeResLock|freeDurLock) = [^\n]*/g)].map((m) => m[0])
    expect(locks.length).toBeGreaterThanOrEqual(6)
    expect(locks.filter((l) => !l.includes("routeChoiceRowLock("))).toEqual([])
  })

  it("each sound switch of a generation panel cannot be moved onto a hidden value", () => {
    const text = source("components/editor/config-panels/video-configs.tsx")
    const lines = text.split(/\r?\n/)
    // Panels whose run is not a generation lane's (Pro runs, an extend), where the server reads no sound choice.
    const NOT_A_GENERATION_LANE = new Set(["gvp-generateAudio", "evp-generateAudio", "extendGenerateAudio"])
    const unswitched: string[] = []
    let boxes = 0
    lines.forEach((line, i) => {
      if (!/onUpdate\((videoSoundPatch\(e\.target\.checked\)|\{ generateAudio: e\.target\.checked \})\)/.test(line)) return
      const id = lines.slice(Math.max(0, i - 3), i).join(" ").match(/id="([^"]+)"/)?.[1] ?? `line ${i + 1}`
      if (NOT_A_GENERATION_LANE.has(id)) return
      boxes++
      const inline = line.includes("<input ") && line.includes("{...soundSwitch}") && line.includes("/>")
      if (!inline && !lines[i + 1]?.includes("{...soundSwitch}")) unswitched.push(id)
    })
    expect(unswitched).toEqual([])
    expect(boxes).toBeGreaterThanOrEqual(10)
  })

  it("the reference-mode menu leaves a hidden mode out, for the node it belongs to", () => {
    expect(source("components/editor/config-panels/seedance-task-type-select.tsx")).toContain('routeChoiceRowLock(routeNode ?? ')
    const selects = elements(source("components/editor/config-panels/video-configs.tsx"), "SeedanceTaskTypeSelect")
    expect(selects.length).toBeGreaterThan(0)
    expect(selects.filter((e) => !/\brouteNode=\{\{ nodeType: "/.test(e))).toEqual([])
  })

  it("every control reads the host's decision of what its node is judged on, and names its node type", () => {
    expect(source("lib/route-choice-options.ts")).toContain("menuHiddenChoices(")
    const hidden = { duration: ["5"] }
    const forLane = (nodeType: string, data = {}) => menuHiddenChoices(nodeType, { provider: "seedance-2-5", ...data }, "duration", () => hidden)
    expect(forLane("generate-video")).toEqual(hidden)
    expect([forLane("video-to-video"), forLane("generate-video-pro"), forLane("generate-video", { referenceTaskType: "edit" })]).toEqual([null, null, null])
    const text = source("components/editor/config-panels/video-configs.tsx")
    const calls = [...text.matchAll(/(routeChoiceRowLock|routeSoundSwitch)\(([^\n]*)/g)].map((m) => m[2]!)
    expect(calls.length).toBeGreaterThanOrEqual(10)
    expect(calls.filter((c) => !c.startsWith('{ nodeType: "'))).toEqual([])
  })

  it("the Draft lever is hidden where the draft's sizes are not offered", () => {
    expect(source("components/editor/config-panels/seedance-draft-toggle.tsx")).toContain("routeDraftLeverOffered(")
    const strip = source("components/nodes/node-quick-configs.tsx")
    const draft = strip.slice(strip.indexOf("export const seedanceDraftControl"), strip.indexOf("/** cinematic-avatar duration"))
    expect(draft).toContain("routeDraftLeverOffered(")
  })

  it("the model snap never writes a hidden value, and moves a saved one only on the person's switch", () => {
    expect(source("lib/generate-video-provider-snap.ts")).toContain('isRouteChoiceUnavailable("generate-video"')
    const text = source("components/editor/config-panels/video-configs.tsx")
    const snaps = [...text.matchAll(/generateVideoProviderSnap\(([^\n]*)\)/g)].map((m) => m[1]!)
    expect(snaps.length).toBeGreaterThanOrEqual(3)
    // Generate Video's names what its run starts from as well: the size a run renders may depend on it.
    expect(snaps.filter((s) => !/\{ switched(, start: runStart)? \}$/.test(s))).toEqual([])
  })

  it("each video panel's notice reads what is wired into the node", () => {
    const notices = elements(source("components/editor/config-panels/video-configs.tsx"), "RouteChoiceNotice")
    expect(notices.length).toBeGreaterThanOrEqual(3)
    expect(notices.filter((e) => !/\bnodeId=\{/.test(e) || !/\bedges=\{/.test(e))).toEqual([])
  })

  it("each aspect-ratio grid over a routable model's ratios names the model", () => {
    const text = source("components/editor/config-panels/video-configs.tsx")
    // Kling shares one grid. Check the node type and sound lock at each caller,
    // then verify that the shared grid forwards that type with the selected model.
    const start = text.indexOf("function KlingPreviewFields(")
    const end = text.indexOf("\n}", text.indexOf("  const provider =", start))
    const shared = text.slice(start, end)
    expect(shared).toContain('const provider = "kling-4-5-preview"')
    const sharedGrids = elements(shared, "AspectRatioSelector")
    expect(sharedGrids).toHaveLength(1)
    expect(sharedGrids[0]).toContain("routeNode={{ nodeType, data: { ...data, provider } }}")
    expect(elements(text, "KlingPreviewFields")).toHaveLength(3)
    for (const [panel, type] of [["ImageToVideo", "image-to-video"], ["TextToVideo", "text-to-video"], ["GenerateVideo", "generate-video"]]) {
      const body = text.split(`function ${panel}ConfigImpl(`)[1]!.split("\n}")[0]!
      expect(body).toContain(`const soundSwitch = routeSoundSwitch({ nodeType: "${type}"`)
      const calls = elements(body, "KlingPreviewFields")
      expect(calls).toHaveLength(1)
      expect(calls[0]).toContain(`nodeType="${type}"`)
      expect(calls[0]).toContain("soundSwitch")
    }
    const grids = elements(text.slice(0, start) + text.slice(end), "AspectRatioSelector").filter((e) => /getAspectRatiosForVideoModel\(|SEEDANCE_2_VIDEO_RATIOS/.test(e))
    expect(grids.length).toBeGreaterThan(5)
    expect(grids.filter((e) => !/\brouteNode=\{\{ nodeType: "/.test(e))).toEqual([])
    // The app runner's fields: a generation node's grid names its node; Generate Video Pro's
    // (judged by its mode and planned clip lengths alone) names none, so it is never narrowed.
    const renderer = source("components/presentation/config-field-renderer.tsx")
    const pro = renderer.slice(renderer.indexOf("function renderGenerateVideoPro("), renderer.indexOf("function renderEditVideoPro("))
    const appFields = elements(renderer.replace(pro, ""), "AspectRatioField").filter((e) => e.includes("getAspectRatiosForVideoModel("))
    expect(appFields.length).toBeGreaterThan(0)
    expect(appFields.filter((e) => !/\brouteNode=\{\{ nodeType: props\.nodeType/.test(e))).toEqual([])
    expect(elements(pro, "AspectRatioField").filter((e) => /\brouteNode=/.test(e))).toEqual([])
  })
})
