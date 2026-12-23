import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

import { buildToolkit, toolkitForPlugin } from "../toolkit.js"
import { CONTRACT_VERSION, type NodaroPrivatePlugin, type PrivatePluginsModule } from "../types.js"

/**
 * `tk.capabilities` is the additive marker a plugin reads to learn what THIS
 * host supports. `CONTRACT_VERSION` is an exact-match integer (a mismatch is
 * fatal on cloud), so it cannot say "this host also understands `duck`" and
 * bumping it would stop every published plugin from loading. Decided
 * 2026-10-06: ship capability markers, leave the version alone.
 */
describe("tk.capabilities", () => {
  it("advertises the second version of the alternate route (per-model routing, quoted holds, no fallback)", () => {
    expect(buildToolkit().capabilities?.alternateRouteV2).toBe(true)
  })

  it("advertises that the route service's routeChoices is read (lib/route-choices.ts)", () => {
    // An older host never asks: a choice the route cannot serve is offered and left to accepts / platformRoute.
    expect(buildToolkit().capabilities?.routeChoices).toBe(true)
  })

  it("advertises that this host decides per environment which task types the alternate route takes (lib/video-route-task-types.ts)", () => {
    // It states only that the switch exists: with no `video_route_task_types` row every edit stays on the default supplier.
    expect(buildToolkit().capabilities?.videoRouteTaskTypes).toBe(true)
  })

  it("advertises that this host reads a routed 4K finish of a draft for its whole render (lib/route-finish-budget.ts)", () => {
    // Without it the route refuses a draft's 4K finish, so a host that would stop reading it never pays for one.
    expect(buildToolkit().capabilities?.readsRouted4kFinishToEnd).toBe(true)
  })

  it("advertises mix-audio ducking", () => {
    expect(buildToolkit().capabilities?.mixAudioDuck).toBe(true)
  })

  it("advertises the lossless/local applyAudioFx output options", () => {
    // An older host ignores `format: "wav"` silently and hands back an mp3, so
    // a plugin must read this flag before relying on it.
    expect(buildToolkit().capabilities?.audioFxLossless).toBe(true)
  })

  it("advertises that the Voice Changer Pro pricing applies the translated Re-speak allowance itself", () => {
    // An older host ignores `respeakTranslated` silently and reserves the
    // transcript at 1×, so the plugin multiplies the characters itself unless
    // this is true — and must not, where it is (that would reserve 2.25×).
    expect(buildToolkit().capabilities?.voiceChangerProRespeakSlotArgs).toBe(true)
  })

  it("advertises that internalRequest honours a declared provenance", () => {
    // An older host ignores `provenance` / `request` silently: the job then
    // carries no origin and no session, so a plugin gates on this flag.
    expect(buildToolkit().capabilities?.internalRequestProvenance).toBe(true)
  })

  it("advertises tk.settings.nodaroMotionMasking, and has it", () => {
    // An older host has no tk.settings at all: the plugin reads that as never saved (no masking).
    const tk = buildToolkit()
    expect(tk.capabilities?.nodaroMotionMasking).toBe(true)
    expect(typeof tk.settings?.nodaroMotionMasking).toBe("function")
  })

  it("advertises tk.http.quoteSeedanceRefVideo, and has it", () => {
    // An older host has no such member: the Cast Swap plugin derives its
    // Seedance hold itself unless this is true.
    const tk = buildToolkit()
    expect(tk.capabilities?.seedanceRefVideoQuote).toBe(true)
    expect(typeof tk.http.quoteSeedanceRefVideo).toBe("function")
  })

  it("advertises that a plugin can declare its job types' concurrency lanes", () => {
    // tk.capabilities.jobLanes === true: the loader reads NodaroPrivatePlugin.jobLanes().
    expect(buildToolkit().capabilities?.jobLanes).toBe(true)
  })

  it("advertises a queue-aware tk.jobs.waitForJob", () => {
    // A child's queued time does not count against the plugin's timeout
    // (toolkit-wait-queue-aware.test.ts proves the wait itself).
    expect(buildToolkit().capabilities?.queueAwareWait).toBe(true)
  })

  it("advertises idempotent keyed chat child calls", () => {
    // llm-chat-idempotency.test.ts proves the route: the same key answers the
    // first call's text, waits for one still running, and refuses another body.
    expect(buildToolkit().capabilities?.llmChatIdempotency).toBe(true)
  })

  it("advertises a workflow estimate that prices an llm-chat node at its own expected usage", () => {
    // ee/billing/__tests__/llm-chat-expected-usage.test.ts proves the pricing.
    expect(buildToolkit().capabilities?.llmChatEstimateUsage).toBe(true)
  })

  it("advertises that the chat route holds a plugin child call at most at its holdCapCredits", () => {
    // routes/__tests__/llm-metered-text-routes.test.ts proves the route: the hold and the pre-check capped, the charge not.
    expect(buildToolkit().capabilities?.llmChatHoldCap).toBe(true)
  })

  it("advertises the video scene cuts route", () => {
    // routes/__tests__/video-scene-cuts.test.ts proves the route: a child of a
    // job only, the cuts of a real clip in seconds from its first frame.
    expect(buildToolkit().capabilities?.videoSceneCuts).toBe(true)
  })

  it("advertises that the face mesh route draws only the parts a child asks for", () => {
    // routes/__tests__/video-face-mesh.test.ts and services/face-mesh/__tests__ prove the route and the drawing.
    expect(buildToolkit().capabilities?.videoFaceMeshParts).toBe(true)
  })

  it("advertises a pitch shift of up to two octaves in one pass", () => {
    // providers/video/__tests__/pitch-tempo-two-octaves.test.ts proves the filter: ±24 and the half steps, one pass.
    expect(buildToolkit().capabilities?.pitchTempoTwoOctaves).toBe(true)
  })

  it("advertises that /v1/generate-video takes referenceTaskType for Seedance 2.5", () => {
    // An older host drops the field silently (its Zod strips it): the child runs
    // undeclared there. lib/__tests__/video-request-norm.test.ts proves the resolution.
    expect(buildToolkit().capabilities?.seedanceReferenceTaskType).toBe(true)
  })

  it("advertises that it reads and answers the engine ids nodaro-prism / nodaro-pulse", () => {
    // A plugin answers those ids only where this is true; an older host reads an id it does not know as Prism.
    expect(buildToolkit().capabilities?.nodaroEngineIds).toBe(true)
  })

  it("advertises that Video Remake refuses every engine and choice it does not offer here, by any id", () => {
    // middleware/__tests__/nodaro-motion-engine-offer.test.ts proves the refusal (happywan and nodaro-wave-prime
    // included); a plugin admits those ids only where this is true.
    expect(buildToolkit().capabilities?.videoRemakeOffer).toBe(true)
  })

  it("advertises Video Remake's routes: /v1/video-remake beside /v1/cast-swap in every gate, guard and hook", () => {
    // lib/__tests__/video-remake-paths.test.ts, route-node-gate.test.ts and the engine hook tests prove the host side.
    expect(buildToolkit().capabilities?.videoRemake).toBe(true)
  })

  it("advertises tk.ffmpeg.downloadFile's optional bounds ({ timeoutMs, signal })", () => {
    // toolkit-download-file.test.ts proves the bounds reach the download.
    expect(buildToolkit().capabilities?.downloadFileBounds).toBe(true)
  })

  it("advertises tk.storage.uploadFileToR2's { uncounted: true }", () => {
    // toolkit-upload-uncounted.test.ts proves the option reaches the upload.
    expect(buildToolkit().capabilities?.uncountedUploads).toBe(true)
  })

  it("advertises that image jobs are offered to the route service's image members", () => {
    // lib/__tests__/image-route.test.ts and ee/billing/__tests__/image-route-admission.test.ts prove the host side.
    expect(buildToolkit().capabilities?.alternateImageRoute).toBe(true)
  })

  it("advertises that a watched platform answer keeps the run on the default provider and reports how it ended", () => {
    // lib/__tests__/platform-run-watch.test.ts and the admission/settle tests prove the host side.
    expect(buildToolkit().capabilities?.platformRunReports).toBe(true)
  })

  it("advertises tk.adminPricing, and has its six members where credits exist", () => {
    // ee/billing/__tests__/admin-pricing.test.ts proves the members; they reach ee/ only through a dynamic import.
    const tk = buildToolkit()
    expect(tk.capabilities?.adminPricing).toBe(true)
    for (const member of ["get", "set", "markupOf", "setMarkup", "offers", "sheet"] as const) {
      expect(typeof tk.adminPricing?.[member]).toBe("function")
    }
  })

  it("advertises tk.operatorAlerts, and has its record member", () => {
    // toolkit-operator-alerts.test.ts proves the member: the host's own alert list, deduplicated by key; it reaches ee/ only through a dynamic import.
    const tk = buildToolkit()
    expect(tk.capabilities?.operatorAlerts).toBe(true)
    expect(typeof tk.operatorAlerts?.record).toBe("function")
  })

  it("advertises tk.foundersSlack, and has its post member", () => {
    // ee/notifications/__tests__/plugin-founders-slack.test.ts proves the member; it reaches ee/ only through a dynamic import.
    const tk = buildToolkit()
    expect(tk.capabilities?.foundersSlack).toBe(true)
    expect(typeof tk.foundersSlack?.post).toBe("function")
  })

  it("each plugin gets tk.foundersSlack bound to its own name; every other member is the same", () => {
    const tk = buildToolkit()
    const forA = toolkitForPlugin(tk, "plugin-a")
    expect(forA.foundersSlack).not.toBe(tk.foundersSlack)
    expect(typeof forA.foundersSlack?.post).toBe("function")
    expect(forA.operatorAlerts).toBe(tk.operatorAlerts)
    expect(forA.capabilities).toBe(tk.capabilities)
    // A stand-in toolkit without the member is handed over as it is.
    const bare = { capabilities: {} } as unknown as typeof tk
    expect(toolkitForPlugin(bare, "plugin-a")).toBe(bare)
  })

  it("advertises tk.providers.defaultFor, and has it", () => {
    // providers/__tests__/serving-provider.test.ts proves the pick is the router's own; toolkit-provider-defaults.test.ts the member.
    const tk = buildToolkit()
    expect(tk.capabilities?.providerDefaults).toBe(true)
    expect(typeof tk.providers.defaultFor).toBe("function")
  })

  it("advertises tk.providers.balance, and has it where credits exist", () => {
    // toolkit-provider-defaults.test.ts proves the member; it reaches ee/ only through a dynamic import.
    const tk = buildToolkit()
    expect(tk.capabilities?.providerBalance).toBe(true)
    expect(typeof tk.providers.balance).toBe("function")
  })

  it("advertises tk.adminPricing.sheet, and has it where credits exist", () => {
    // ee/routes/__tests__/admin-price-sheet.test.ts proves it answers what the sheet's route answers.
    const tk = buildToolkit()
    expect(tk.capabilities?.adminPriceSheet).toBe(true)
    expect(typeof tk.adminPricing?.sheet).toBe("function")
  })

  it("advertises that the price sheet asks a plugin for the words beside its prices", () => {
    // ee/billing/__tests__/price-sheet-beside.test.ts and ee/routes/__tests__/admin-price-sheet.test.ts prove the asking.
    expect(buildToolkit().capabilities?.adminPriceSheetBeside).toBe(true)
  })

  it("advertises the admin site's input cells and sticky tables (the panel renderer ships with this build)", () => {
    // frontend/src/ee/components/admin/panels/__tests__/panel-input-cells.test.tsx proves the renderer.
    const caps = buildToolkit().capabilities
    expect(caps?.panelInputCells).toBe(true)
    expect(caps?.panelStickyTables).toBe(true)
  })

  it("advertises the panel layouts the admin site draws (the panel renderer ships with this build)", () => {
    // frontend/src/ee/components/admin/panels/__tests__/panel-layouts.test.tsx proves the renderer.
    const caps = buildToolkit().capabilities
    const flags = [
      "panelDetailCards",
      "panelSentences",
      "panelJumps",
      "panelChoices",
      "panelHiddenLabels",
      "panelFileNames",
      "panelInnerScreens",
      "panelHeadings",
      "panelCellChips",
      "panelCellAsides",
      "panelSelectedCells",
      "panelRowActionStyles",
      "panelOptionChips",
      "panelSelectedCards",
      "panelHiddenCaptions",
      "panelBoxedCheckboxes",
      "panelWideFields",
      "panelLineGroups",
      "panelTextFlow",
      "panelLineEnds",
      "panelWidthHints",
      "panelLineFiles",
      "panelChipsWhole",
      "panelColumnWidths",
      "panelBoxFrames",
      "panelCellSubLines",
      "panelLineLinks",
      "panelColumns",
      "panelDialogs",
      "panelButtonTones",
      "panelNumberWidths",
      "panelStripeBoxes",
      "panelTableFrames",
      "panelCompactCards",
    ] as const
    for (const flag of flags) {
      expect(caps?.[flag], flag).toBe(true)
    }
  })

  it("is a stable, frozen snapshot, not a per-call mutable object", () => {
    const caps = buildToolkit().capabilities
    expect(caps).toBeDefined()
    expect(Object.isFrozen(caps)).toBe(true)
    expect(buildToolkit().capabilities).toEqual(caps)
  })

  it("leaves a plugin that never reads it unaffected", () => {
    const oldPlugin: NodaroPrivatePlugin = {
      name: "legacy",
      handlers: (tk) => ({ "legacy-job": async () => { void tk.media.mixAudio } }),
    }
    const handlers = oldPlugin.handlers!(buildToolkit())
    expect(Object.keys(handlers)).toEqual(["legacy-job"])
  })

  it("does not bump CONTRACT_VERSION", () => {
    expect(CONTRACT_VERSION).toBe(1)
    const mod: PrivatePluginsModule = { contractVersion: 1, plugins: [] }
    expect(mod.contractVersion).toBe(CONTRACT_VERSION)
  })

  it("advertises the stop rule and the unassembled delivery a plugin gates on", () => {
    expect(buildToolkit().capabilities?.proStopFinishesSegment).toBe(true)
    expect(buildToolkit().capabilities?.proDeliveryFallback).toBe(true)
  })

  it("advertises the Video Remake Quality choice the engine gates on (its first-Remake offer reads `quality`)", () => {
    expect(buildToolkit().capabilities?.castSwapQuality).toBe(true)
  })
})
