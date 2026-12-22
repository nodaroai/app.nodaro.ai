import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A run whose graph makes a choice its model is not offered right now
 * (lib/route-choice-refusal.ts): refused before anything runs or is held — by
 * the orchestrator for every run, up front by every app-run lane, and by every
 * estimate — with the refusal its node's admission gives, naming the choice.
 * Never changed to another value. Nothing hidden: nothing refused.
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined }))

const { appInputsOffered, hiddenRouteChoiceGraphRefusal, hiddenRouteChoiceRunRefusal, refuseIfHiddenRouteChoice } = await import("../route-choice-refusal.js")
const { routeChoicesFrom, _resetRouteChoicesForTests } = await import("../route-choices.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../private-plugins/services-registry.js")
const { readLeftOutChoices, ROUTE_HIDDEN_CHOICE_REASON, routeOnlyModelIds } = await import("@nodaro/render-rules")

const EXCLUSIVE = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["1080p"], aspectRatio: ["21:9"] } } })
const NONE = routeChoicesFrom({})

const video = (data: Record<string, unknown>, type = "generate-video") => ({ id: "v1", type, data: { provider: "seedance-2-5", ...data } })

function fakeReply() {
  const sent: { status?: number; body?: unknown } = {}
  const reply = {
    status(code: number) {
      sent.status = code
      return reply
    },
    send(body: unknown) {
      sent.body = body
      return reply
    },
  }
  return { reply, sent }
}

beforeEach(() => {
  h.settings = {}
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
})

describe("a graph that makes a hidden choice", () => {
  const graph = (...nodes: ReturnType<typeof video>[]) => ({ nodes })

  it("is refused by name, as its node's admission refuses it", () => {
    const refusal = hiddenRouteChoiceGraphRefusal({ nodes: [{ id: "t", type: "text", data: {} }, video({ resolution: "1080p" })] }, EXCLUSIVE)
    expect(refusal).toMatchObject({ code: "route_cannot_take_request", reason: "choice_not_offered", status: 422, choice: { setting: "resolution", value: "1080p" } })
    expect(refusal?.message).toContain("1080p")
  })

  it("is not refused for a value the model is offered, another model, or with nothing hidden", () => {
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ resolution: "720p", aspectRatio: "16:9" })), EXCLUSIVE)).toBeNull()
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ provider: "seedance-2", resolution: "1080p" })), EXCLUSIVE)).toBeNull()
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ resolution: "1080p" })), NONE)).toBeNull()
  })

  it("hides what the answer names whatever `exclusive` says; an empty answer, or none, hides nothing", () => {
    const notExclusive = routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: { resolution: ["1080p"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ resolution: "1080p" })), notExclusive)).toMatchObject({ reason: "choice_not_offered" })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ resolution: "1080p" }, "text-to-video")), notExclusive)).toMatchObject({ reason: "choice_not_offered" })
    const empty = routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: null } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ resolution: "1080p" })), empty)).toBeNull()
  })

  it("a setting left unset is judged as the value its run asks (the model's default, as admission fills it)", () => {
    const soundOn = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { sound: ["on"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({})), soundOn)).toMatchObject({ choice: { setting: "sound", value: "on" } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ generateAudio: false })), soundOn)).toBeNull()
    const sizeShown = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["480p"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({})), sizeShown)).toMatchObject({ choice: { setting: "resolution", value: "480p" } })
  })

  it("judges what is wired into a node, and the mode it makes, before the run", () => {
    const noFrames = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { mode: ["i2v"] } } })
    const nodes = [{ id: "img", type: "upload-image", data: { imageUrl: "https://m.example/a.png" } }, video({})]
    const edges = [{ source: "img", target: "v1", targetHandle: "startFrame" }]
    expect(hiddenRouteChoiceGraphRefusal({ nodes, edges }, noFrames)).toMatchObject({ choice: { setting: "mode", value: "i2v" } })
    expect(hiddenRouteChoiceGraphRefusal({ nodes, edges: [] }, noFrames)).toBeNull()
    // Only the judged nodes are refused; the rest feed their wiring.
    expect(hiddenRouteChoiceGraphRefusal({ nodes, edges, judge: [nodes[0]!] }, noFrames)).toBeNull()
  })

  it("an edit, an extend or a voiced run is judged by its mode alone, never by its length or size", () => {
    const autoHidden = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { duration: ["auto"], resolution: ["720p"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ v2vResolution: "720p" }, "video-to-video")), autoHidden)).toBeNull()
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ referenceTaskType: "edit", duration: -1, resolution: "720p" })), autoHidden)).toBeNull()
    const voiced = video({ resolution: "720p", dialogue: [{ text: "hi" }], characterVoices: { a: "v" } })
    expect(hiddenRouteChoiceGraphRefusal(graph(voiced), autoHidden)).toBeNull()
    const noEdits = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { mode: ["v2v"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({}, "video-to-video")), noEdits)).toMatchObject({ choice: { setting: "mode", value: "v2v" } })
    const noExtends = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { mode: ["extend"], duration: ["5"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ provider: "seedance-2-5-extend", duration: 5 }, "extend-video")), noExtends)).toMatchObject({ choice: { setting: "mode", value: "extend" } })
  })

  it("Generate Video Pro: the clip lengths its plan states, never its whole length", () => {
    const tenHidden = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { duration: ["10", "20"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ duration: 20 }, "generate-video-pro")), tenHidden)).toBeNull()
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ duration: 20, segmentDurations: [10, 10] }, "generate-video-pro")), tenHidden)).toMatchObject({ choice: { setting: "duration", value: "10" } })
  })

  it("a draft whose finalize size is hidden is refused up front, naming it; so is that finalize", () => {
    const noFinalize = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["1080p"] } } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ draft: true, resolution: "480p" })), noFinalize)).toMatchObject({ choice: { setting: "resolution", value: "1080p" } })
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ draft: true, resolution: "480p" })), routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["720p"] } } }))).toBeNull()
    expect(hiddenRouteChoiceGraphRefusal(graph(video({ provider: "seedance-2-5-hd" }, "video-upscale")), noFinalize)).toMatchObject({ choice: { setting: "resolution", value: "1080p" } })
  })

  it("the run check reads a component's graphs only when something is hidden and the run's own graphs are clean", async () => {
    setPluginServices({ alternateRoutes: { accepts: () => null, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" as const }), routeChoices: () => ({ exclusive: true, cannotServe: { resolution: ["1080p"] } }) } as never })
    const more = vi.fn(async () => [graph(video({ resolution: "1080p" }))])
    await expect(hiddenRouteChoiceRunRefusal([graph(video({ resolution: "720p" }))], more)).resolves.toMatchObject({ reason: "choice_not_offered" })
    expect(more).toHaveBeenCalledTimes(1)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(hiddenRouteChoiceRunRefusal([graph(video({ resolution: "1080p" }))], more)).resolves.toMatchObject({ reason: "choice_not_offered" })
    expect(more).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    _resetRouteChoicesForTests()
    setPluginServices({})
    // Nothing hidden: the components are read only while the catalog marks a model served only
    // by a route (one of them may name it), as the shipped catalog does.
    await expect(hiddenRouteChoiceRunRefusal([graph(video({ resolution: "1080p" }))], more)).resolves.toBeNull()
    expect(more).toHaveBeenCalledTimes(routeOnlyModelIds().length > 0 ? 2 : 1)
  })
})

describe("an app's input lists follow the live state", () => {
  const nodes = [{ id: "v1", type: "generate-video", data: { provider: "seedance-2-5", resolution: "720p" } }]
  const fields = [
    { key: "video_resolution", label: "Resolution", type: "select", required: false, options: ["480p", "720p", "1080p"] },
    { key: "video_prompt", label: "Prompt", type: "text", required: false },
  ]
  const keyMap = { video_resolution: { nodeId: "v1", fieldKey: "resolution" }, video_prompt: { nodeId: "v1", fieldKey: "prompt" } }

  it("an option the model is not offered right now is not listed; listed again once it is", () => {
    expect(appInputsOffered(fields, keyMap, nodes, EXCLUSIVE)[0]!.options).toEqual(["480p", "720p"])
    expect(appInputsOffered(fields, keyMap, nodes, NONE)[0]!.options).toEqual(["480p", "720p", "1080p"])
    // Hidden whatever `exclusive` says; an empty answer hides nothing.
    expect(appInputsOffered(fields, keyMap, nodes, routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: { resolution: ["1080p"] } } }))[0]!.options)
      .toEqual(["480p", "720p"])
    expect(appInputsOffered(fields, keyMap, nodes, routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: null } }))[0]!.options)
      .toEqual(["480p", "720p", "1080p"])
    // A lane judged by its mode alone never narrows its fields (a Video to Video edit, Generate Video Pro).
    const proNodes = [{ id: "v1", type: "generate-video-pro", data: { provider: "seedance-2-5", resolution: "720p" } }]
    expect(appInputsOffered(fields, keyMap, proNodes, EXCLUSIVE)[0]!.options).toEqual(["480p", "720p", "1080p"])
    // A field no setting names is left as it is.
    expect(appInputsOffered(fields, keyMap, nodes, EXCLUSIVE)[1]).toBe(fields[1])
  })

  it("when the app also exposes the model: an option is listed while at least one offered model serves it, and the model list is left as it is", () => {
    const withModel = [
      { key: "video_model", label: "Model", type: "select", required: false, options: ["seedance-2-5", "seedance-2"] },
      ...fields,
    ]
    const map = { ...keyMap, video_model: { nodeId: "v1", fieldKey: "provider" } }
    // Seedance 2.5 hides 1080p, Seedance 2 hides nothing: 1080p is still offered (with Seedance 2).
    const one = appInputsOffered(withModel, map, nodes, EXCLUSIVE)
    expect(one[1]!.options).toEqual(["480p", "720p", "1080p"])
    expect(one[0]).toBe(withModel[0])
    // Every offered model hides it: dropped.
    const both = routeChoicesFrom({
      "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["1080p"] } },
      "seedance-2": { exclusive: true, cannotServe: { resolution: ["1080p", "480p"] } },
    })
    expect(appInputsOffered(withModel, map, nodes, both)[1]!.options).toEqual(["480p", "720p"])
    // A model list restricted to the hiding model narrows the sizes to what it serves.
    const onlyHiding = [{ ...withModel[0]!, options: ["seedance-2-5"] }, ...fields]
    expect(appInputsOffered(onlyHiding, map, nodes, EXCLUSIVE)[1]!.options).toEqual(["480p", "720p"])
  })

  it("a version never keeps a hidden choice among the ones it left out: one stored reads as none", () => {
    const stored = {
      leftOutChoices: {
        fields: [{ nodeId: "v1", field: "resolution", values: ["720p", "1080p"], model: false }],
        choices: [
          { values: ["1080p"], reason: ROUTE_HIDDEN_CHOICE_REASON, identifier: "seedance-2-5:8s:1080p" },
          { values: ["720p"], reason: "size_or_length", identifier: "seedance-2-5:8s:720p" },
        ],
      },
    }
    const read = readLeftOutChoices(stored)
    expect(read?.choices.map((c) => c.values[0])).toEqual(["720p"])
    expect(readLeftOutChoices({ leftOutChoices: { ...stored.leftOutChoices, choices: [stored.leftOutChoices.choices[0]] } })).toBeNull()
  })
})

describe("an app run that makes a hidden choice", () => {
  const version = { snapshot_nodes: [{ id: "v1", type: "generate-video", data: { provider: "seedance-2-5", resolution: "720p" } }] }
  const exclusiveService = {
    accepts: () => null,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    routeChoices: (m: string) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p"] } } : null),
  }

  it("is answered with the refusal before anything is written, the run's own values merged", async () => {
    setPluginServices({ alternateRoutes: exclusiveService as never })
    const { reply, sent } = fakeReply()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await refuseIfHiddenRouteChoice(reply as never, version, { v1: { resolution: "1080p" } }, "POST /v1/app/:slug/run")).toBe(true)
    warn.mockRestore()
    expect(sent.status).toBe(422)
    expect(sent.body).toMatchObject({ error: { code: "route_cannot_take_request", reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" } } })
  })

  it("is let through when its values make no hidden choice, or when no route service is loaded", async () => {
    setPluginServices({ alternateRoutes: exclusiveService as never })
    const first = fakeReply()
    expect(await refuseIfHiddenRouteChoice(first.reply as never, version, null, "POST /v1/app/:slug/run")).toBe(false)
    expect(first.sent).toEqual({})
    setPluginServices({})
    const second = fakeReply()
    expect(await refuseIfHiddenRouteChoice(second.reply as never, version, { v1: { resolution: "1080p" } }, "POST /v1/app/:slug/run")).toBe(false)
    expect(second.sent).toEqual({})
  })
})
