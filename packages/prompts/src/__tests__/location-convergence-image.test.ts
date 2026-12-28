import { describe, it, expect } from "vitest"
import { buildImagePrompt } from "../prompt-builder.js"
import type { ConnectedReference } from "@nodaro/shared/types"

// Location token format is `@slug:N(:bucket/variant)?(:mode)?` per
// `findLocationMentionTokens` — the canonical mention is just `@slug:N`.
const library: ConnectedReference = {
  id: "l", defaultName: "Old Library", source: "wired-location",
  url: "https://cdn/library.png", locationSlug: "old-library",
}

describe("location reference converges onto the image hybrid form", () => {
  // The DEFAULT role for a wired location became "location" (2026-08-05) — a
  // place, not a backdrop to paste. This assertion previously pinned "the
  // background from …", the wording measured to produce cut-out composites.
  // The explicit `:background` token below is unaffected and still renders it.
  it("wired location (canonical) → 'the location from reference image A', no legacy block", () => {
    const out = buildImagePrompt({
      prompt: "a detective at her desk", connectedReferences: [library],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the location from reference image A")
    expect(out.prompt).not.toContain("Use these locations:")
    expect(out.referenceImageUrls).toContain("https://cdn/library.png")
  })

  it("@-mention with style mode (location node default) → 'the style from reference image A'", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1 a chase scene",
      connectedReferences: [{ ...library, defaultUsageMode: "style" } as ConnectedReference],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the style from reference image A")
    expect(out.prompt).not.toContain("Use these locations:")
    expect(out.referenceImageUrls).toContain("https://cdn/library.png")
  })

  it("@-mention with explicit :layout mode → 'the layout from reference image A'", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1:layout a chase scene",
      connectedReferences: [library],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the layout from reference image A")
    expect(out.prompt).not.toContain("Use these locations:")
  })

  // A PLACE, NOT A BACKDROP — the `identical` usage mode (which IS
  // `DEFAULT_LOCATION_USAGE_MODE`, i.e. what a bare `@old-library:1` resolves to)
  // used to render "the background from reference image A". That is the exact
  // wording measured on gpt-image-2 to produce cut-out composites, and the reason
  // `DEFAULT_LABEL_BY_SOURCE["wired-location"]` became "location" on 2026-08-05;
  // the mode map missed that fix. An EXPLICIT `:background` token still renders
  // the backdrop wording (pinned in the Phase-D guard below).
  it("bare @-mention (identical = the default mode) → 'the location from reference image A'", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1 a chase scene",
      connectedReferences: [library],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the location from reference image A")
    expect(out.prompt).not.toContain("the background from reference image")
    expect(out.prompt).not.toContain("Use these locations:")
  })

  it("explicit :identical mode → the same 'the location from …' phrase", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1:identical a chase scene",
      connectedReferences: [library],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the location from reference image A")
    expect(out.prompt).not.toContain("the background from reference image")
  })

  it("opt-in identity lock surfaces a lock line; default OFF emits none", () => {
    const locked = buildImagePrompt({
      prompt: "@old-library:1 a chase scene",
      connectedReferences: [{
        ...library,
        identityLock: { enabled: true, text: "Lock the exact setting in {ref}." },
      } as ConnectedReference],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(locked.prompt).toContain("the location from reference image A")
    expect(locked.prompt).toContain("Lock the exact setting in reference image A.")

    const unlocked = buildImagePrompt({
      prompt: "@old-library:1 a chase scene", connectedReferences: [library],
      provider: "nano-banana-pro", referenceFormat: "hybrid",
    })
    expect(unlocked.prompt).not.toContain("Lock the exact setting")
  })

  it("LEGACY (no referenceFormat) unchanged → still the block, not the hybrid phrase", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1 scene", connectedReferences: [library], provider: "nano-banana-pro",
    })
    // legacy still uses the location block / legacy directive form
    expect(out.prompt).not.toContain("the background from reference image A")
  })
})

/**
 * Phase D restored-legacy guard (the review blocker). Pre-Phase-D the bare-slug
 * ROLE tokens — `@old-library:1:background` / `:atmosphere` / `:as-is` /
 * `:empty-background` / `:lighting` — did NOT parse, so they stayed literal text
 * on the prod-default LEGACY path. The additive Phase-D parser now PARSES them
 * (with `role` set), but `resolveLocationMentions` (legacy) must STILL leave them
 * untouched so legacy stays byte-identical. The HYBRID resolver SHOULD resolve
 * them to the inline role phrase — pinned here so the two paths can't silently
 * converge again. (`layout`/`style` were already usage modes → unaffected.)
 */
describe("Phase D legacy guard: bare-slug ROLE location tokens", () => {
  it("LEGACY: @old-library:1:background stays literal — no bullet, no inline swap, no hybrid phrase", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1:background a scene",
      connectedReferences: [library],
      provider: "nano-banana-pro",
      // no referenceFormat → legacy (the prod default)
    })
    // The role token is left verbatim (literal text exactly as pre-Phase-D).
    expect(out.prompt).toContain("@old-library:1:background")
    // No legacy mention bullet claimed by the role token.
    expect(out.prompt).not.toContain("Use these locations:")
    // No hybrid role phrase leaking onto the legacy path.
    expect(out.prompt).not.toContain("the background from reference image")
  })

  it("LEGACY: the other four role slugs (:atmosphere/:as-is/:empty-background/:lighting) also stay literal", () => {
    for (const slug of ["atmosphere", "as-is", "empty-background", "lighting"]) {
      const token = `@old-library:1:${slug}`
      const out = buildImagePrompt({
        prompt: `${token} a scene`,
        connectedReferences: [library],
        provider: "nano-banana-pro",
      })
      expect(out.prompt).toContain(token)
      expect(out.prompt).not.toContain("Use these locations:")
    }
  })

  it("HYBRID counterpart still resolves the role → 'the background from reference image A'", () => {
    const out = buildImagePrompt({
      prompt: "@old-library:1:background a scene",
      connectedReferences: [library],
      provider: "nano-banana-pro",
      referenceFormat: "hybrid",
    })
    expect(out.prompt).toContain("the background from reference image A")
    // Token consumed by the inline phrase, not left raw.
    expect(out.prompt).not.toContain("@old-library:1:background")
    expect(out.prompt).not.toContain("Use these locations:")
    expect(out.referenceImageUrls).toContain("https://cdn/library.png")
  })
})

describe("a place the prompt names goes with its main picture, never with one of its reference photos", () => {
  const photo = (kind: "wide" | "interior"): ConnectedReference => ({
    id: `l_refphoto_${kind}`, defaultName: `Old Library (${kind})`, source: "wired-location",
    url: `https://cdn/library-${kind}.png`, locationSlug: "old-library", locationReferencePhotoKind: kind,
  })
  const rain: ConnectedReference = {
    ...library, id: "l_weather_rain", defaultName: "Old Library / rain", url: "https://cdn/library-rain.png",
    locationVariantBucket: "weather", locationVariantSlug: "rain", locationVariantDisplayName: "rain",
  }
  const sent = (prompt: string, refs: readonly ConnectedReference[], referenceFormat?: "hybrid") =>
    buildImagePrompt({ prompt, connectedReferences: [...refs], provider: "nano-banana-pro", ...(referenceFormat ? { referenceFormat } : {}) })

  it.each([["hybrid", "hybrid"], ["legacy", undefined]] as const)("%s, wherever the photos stand in the list", (_, format) => {
    for (const refs of [[library, rain, photo("wide"), photo("interior")], [photo("wide"), library, rain, photo("interior")], [photo("wide"), photo("interior"), rain, library]]) {
      const out = sent("the shelves of @old-library:1", refs, format)
      expect(out.referenceImageUrls).toEqual([library.url])
      expect(out.prompt).not.toMatch(/wide|interior|@old-library/)
      expect(sent("the shelves of @old-library:1:weather/rain", refs, format).referenceImageUrls).toEqual([rain.url])
      expect(sent("a street", refs, format).referenceImageUrls).toHaveLength(3)
    }
  })

  describe("and what the mention leaves out takes none of the places of a model's limit", () => {
    // FLUX.2 [pro] takes four pictures.
    const image = (name: string): ConnectedReference => ({ id: name, defaultName: name, source: "wired-image", url: `https://cdn/${name}.png` })
    const [a, b, c, d] = ["a", "b", "c", "d"].map(image) as [ConnectedReference, ConnectedReference, ConnectedReference, ConnectedReference]
    const looks = ["dawn", "dusk", "night", "fog"].map((name): ConnectedReference => ({ ...rain, id: name, url: `https://cdn/library-${name}.png`, locationVariantSlug: name, locationVariantDisplayName: name }))
    const place = [library, ...looks, rain, photo("wide"), photo("interior")]
    const run = (prompt: string, refs: readonly ConnectedReference[], format?: "hybrid") =>
      buildImagePrompt({ prompt, connectedReferences: [...refs], provider: "flux-2-pro", ...(format ? { referenceFormat: format } : {}) })
    const urls = (...refs: readonly ConnectedReference[]) => refs.map(({ url }) => url)

    it.each([["hybrid", "hybrid", "the location from reference image A"], ["legacy", undefined, "Old Library"]] as const)("%s", (_, format, called) => {
      for (const [mention, picture] of [["@old-library:1", library], ["@old-library:1:weather/rain", rain]] as const) {
        const out = run(`the shelves of ${mention}`, [...place, a, b, c], format)
        expect(out.referenceImageUrls).toEqual(urls(picture, a, b, c))
        expect(out.prompt).toContain(`the shelves of ${called}`)
        expect(run(`the shelves of ${mention}`, [...place, a, b, c, d], format).referenceImageUrls).toEqual(urls(picture, a, b, c))
      }
    })

    it("a role is a mention in the hybrid format only", () => {
      const refs = [library, photo("wide"), photo("interior"), a, b]
      expect(run("behind them @old-library:1:background", refs, "hybrid").referenceImageUrls).toEqual(urls(library, a, b))
      expect(run("behind them @old-library:1:background", refs).referenceImageUrls).toEqual(urls(library, photo("wide"), photo("interior"), a))
    })

    it.each([["hybrid", "hybrid"], ["legacy", undefined]] as const)("%s: a mention whose own picture has no place there leaves nothing else in", (_, format) => {
      expect(run("the shelves of @old-library:1:weather/rain", [a, b, c, d, ...place], format).referenceImageUrls).toEqual(urls(a, b, c, d))
      const librarian: ConnectedReference = { id: "k", defaultName: "Old Library", source: "wired-character", url: "https://cdn/librarian.png", characterSlug: "old-library" }
      // The mention of a name that both have is the character's.
      expect(run("@old-library:1 reads", [librarian, library, photo("wide"), photo("interior"), a], format).referenceImageUrls).toEqual(urls(librarian, library, photo("wide"), photo("interior")))
    })
  })

  it("a place sent with photos alone is still named by one of them, and of two places with one name the last is meant", () => {
    expect(sent("@old-library:1", [photo("wide"), photo("interior")]).referenceImageUrls).toEqual([photo("interior").url])
    const other = { ...library, id: "l2", url: "https://cdn/other-library.png" }
    expect(sent("@old-library:1", [library, photo("wide"), other, photo("interior")]).referenceImageUrls).toEqual([other.url])
  })
})
