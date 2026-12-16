import { describe, expect, it } from "vitest"
import { NODARO_MOTION_ENGINES } from "@nodaro/shared/models"
import { DEFAULTS_SPEC, MOTION_SETTINGS_KEYS, MOTION_SETTINGS_SPECS } from "../settings-sections"

/**
 * A stored set holds each section as its route stores it, and the page names
 * a set live when the live settings, read the way the page reads them, are
 * that set. So the page must read a stored body back unchanged: a section
 * whose draft drops or rewrites a field the server keeps would send something
 * else on Save all, read "edited" right after it, and lose the field from
 * every set saved from the page.
 *
 * One body per section in the server's stored form (each route's `prepare`),
 * with every field the page edits away from its default — a new section must
 * bring one. A section kept per engine holds an entry for every engine, Nodaro
 * Wave included: a save replaces the whole row, so an engine the page dropped
 * would lose its entry. The Run defaults leave out an engine left at its base
 * (the server's `storedVideoRemakeDefaults`), so this body sets each one.
 */
const STORED: Readonly<Record<string, unknown>> = {
  "prompt-wording": { promptWording: { "nodaro-prism": "new", "nodaro-wave": "new" } },
  masking: {
    masking: {
      "nodaro-prism": { mode: "auto" },
      "nodaro-pulse": { mode: "always", fill: "none", faceMesh: true },
      "nodaro-wave": { mode: "always", fill: "none" },
    },
  },
  "face-grow": { faceGrow: { "nodaro-prism": 18, "nodaro-wave": 6 } },
  motion: {
    motion: {
      // Face mesh layers no parts value names, as the server saves them (only the layers on).
      "nodaro-prism": { masking: { mode: "always", faceMesh: true, faceMeshLayers: { eyes: true, irises: true, bold: true } }, promptStyle: "precise" },
      "nodaro-pulse": { promptStyle: "precise" },
      "nodaro-wave": { promptStyle: "precise" },
    },
  },
  steps: { steps: {} },
  style: { style: { "nodaro-prism": "precise", "nodaro-pulse": "flex", "nodaro-wave": "precise" } },
  defaults: {
    defaults: {
      "nodaro-prism": { style: "precise", quality: "full", resolution: "1080p" },
      "nodaro-pulse": { style: "motion" },
      "nodaro-wave": { style: "precise", resolution: "720p" },
    },
  },
  "pulse-audio": { pulseAudio: "generated" },
  "pulse-reference-audio": { pulseReferenceAudio: { "720p": { mode: "voice", semitones: 2.5 }, "1080p": { mode: "none" } } },
  "prism-reference-audio": { prismReferenceAudio: { "480p": "full", "720p": "voice", "1080p": "none" } },
  "style-only": { styleOnly: {} },
  "precise-art-style": { preciseArtStyle: { "nodaro-prism": { opener: "edit" } } },
  "no-person": { noPerson: { "nodaro-wave": { sourceClip: false } } },
  "precise-style-route": {
    preciseStyleRoute: {
      routing: "off",
      // The styles' routes in the catalog's order, as the page saves them.
      styleRoutes: { anime: "precise", cyberpunk: "precise-gray" },
      bypassEmails: ["tester@example.com", "second@example.com"],
      routedDepthBlur: 12,
      describeColours: false,
      faceMesh: true,
      faceMeshParts: "features",
      faceMeshWording: "shape",
    },
  },
  "precise-upscale": { preciseUpscale: { "480p": "off", "720p": "4k", "1080p": "1080p", flash: { "480p": "off", "720p": "4k" } } },
  advanced: { show: true },
  "custom-style": {
    customStyle: {
      enabled: false,
      medium: { instructions: "Stand-in instructions for the medium step.", model: "stand-in-model" },
      describe: { instructions: "Stand-in instructions for the describe step." },
    },
  },
  "plan-roles": {
    planRoles: {
      enabled: false,
      plan: { instructions: "Stand-in instructions for the planning step, at most <maxPersons> persons.", model: "stand-in-model" },
    },
  },
  previz: { previz: { enabled: false } },
  "shot-lock": {
    shotLock: { "nodaro-prism": { ordinary: "on", styleAlone: "on", styles: { cinematic: "off", custom: "on" } }, "nodaro-pulse": "on", "nodaro-wave": "on" },
  },
  "shot-list-fps": { shotListFps: { fps: 4 } },
  "flash-offer": { flashOffer: { "nodaro-pulse": "on" } },
  "prompt-parts": {
    promptParts: {
      "nodaro-prism": { precise: { face: "Keep the faces." }, motion: { avoid: "-" }, previz: { referenceOnly: "Only the camera of {video}." } },
      "nodaro-wave": { precise: { face: "Keep the faces." } },
    },
  },
}

describe("the page reads a stored set back unchanged", () => {
  it("has a body for every section", () => {
    expect(Object.keys(STORED).sort()).toEqual([...MOTION_SETTINGS_KEYS].sort())
  })

  for (const key of MOTION_SETTINGS_KEYS) {
    it(key, () => {
      const spec = MOTION_SETTINGS_SPECS[key]
      const body = STORED[key]
      expect(spec.bodyOf(spec.draftOf(spec.storedOfBody(body)))).toEqual(body)
    })
  }

  it("a never-saved Run defaults row starts every engine on its own style, Nodaro Wave on Precise", () => {
    const draft = DEFAULTS_SPEC.draftOf(null)
    expect(Object.keys(draft)).toEqual([...NODARO_MOTION_ENGINES])
    expect(draft).toEqual({ "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise" }, "nodaro-wave": { style: "precise" } })
  })

  it("Run defaults send, save in a set and export no engine left at its base: nothing set, no key (Nodaro Wave included)", () => {
    // The page with nothing saved, and a row saved before (every engine at its base): the server's stored form.
    for (const stored of [null, { "nodaro-prism": { style: "motion" as const }, "nodaro-pulse": { style: "precise" as const }, "nodaro-wave": { style: "precise" as const } }]) {
      expect(DEFAULTS_SPEC.bodyOf(DEFAULTS_SPEC.draftOf(stored))).toEqual({ defaults: {} })
    }
    // An engine with anything set keeps its whole entry; the others stay out.
    const draft = { ...DEFAULTS_SPEC.draftOf(null), "nodaro-pulse": { style: "precise" as const, quality: "full" as const }, "nodaro-wave": { style: "precise" as const, quality: undefined } }
    expect(DEFAULTS_SPEC.bodyOf(draft)).toEqual({ defaults: { "nodaro-pulse": { style: "precise", quality: "full" } } })
  })

  it("Run defaults keep each engine's saved entry and drop a key that is no engine", () => {
    const draft = DEFAULTS_SPEC.draftOf({ "nodaro-wave": { resolution: "1080p" }, ...({ "not-an-engine": { style: "motion" } } as object) })
    expect(draft).toEqual({ "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise" }, "nodaro-wave": { style: "precise", resolution: "1080p" } })
  })

  it("keeps the route's face mesh layers when they are saved as layers", () => {
    const spec = MOTION_SETTINGS_SPECS["precise-style-route"]
    const body = { preciseStyleRoute: { faceMesh: true, faceMeshLayers: { eyes: true, lips: true, bold: true } } }
    expect(spec.bodyOf(spec.draftOf(spec.storedOfBody(body)))).toEqual(body)
  })

  it("keeps the route's per-style map, an entry for a style this catalog lacks included", () => {
    const spec = MOTION_SETTINGS_SPECS["precise-style-route"]
    const body = { preciseStyleRoute: { styleRoutes: { cyberpunk: "precise-gray", "a-future-style": "precise" } } }
    expect(spec.bodyOf(spec.draftOf(spec.storedOfBody(body)))).toEqual(body)
  })
})
