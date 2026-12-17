/**
 * registerPickerPictures — a deployment's own picture for a picker option
 * (`catalogs.images: "own"`), registered at its composition root (a deployment
 * overlay's register()). The registry ships no content: with nothing
 * registered, every catalog reply is what it was before the seam existed.
 *
 * What it refuses at registration, registering none of the call's entries
 * (the overlay loader turns the throw into a refused boot, as it does for a
 * preset pack): a malformed entry, an unknown key, an address that is neither
 * a path on this site (lib/site-picture-path.ts, the one rule) nor an https
 * address on this install's media host, a clip where a picture belongs, a
 * clip address (`clipUrl`) that is not an https address of a clip on this
 * install's media host, and an option registered twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const env = vi.hoisted(() => ({ publicUrl: "https://media.example.com", fallback: "", siteUrl: "https://studio.example.com" }))

vi.mock("../config.js", () => ({
  config: {
    get R2_PUBLIC_URL() {
      return env.publicUrl
    },
    get R2_PUBLIC_FALLBACK_DOMAIN() {
      return env.fallback
    },
    get PUBLIC_URL() {
      return env.siteUrl
    },
  },
}))

import {
  getRegisteredPickerPictures,
  hasRegisteredPickerPictures,
  registerPickerPictures,
  registeredPickerPicture,
  resetPickerPicturesForTests,
  type PickerPictureEntry,
} from "../picker-pictures.js"

const PICTURE = "https://media.example.com/pictures/style/film-noir.webp"
const LARGE = "https://media.example.com/pictures/style/film-noir.large.webp"
const CLIP = "https://media.example.com/clips/style/film-noir.mp4"

function entry(overrides: Partial<Record<keyof PickerPictureEntry, unknown>> & Record<string, unknown> = {}): PickerPictureEntry {
  return { catalogId: "style", optionId: "film-noir", pictureUrl: PICTURE, ...overrides } as PickerPictureEntry
}

beforeEach(() => {
  env.publicUrl = "https://media.example.com"
  env.fallback = ""
  env.siteUrl = "https://studio.example.com"
})
afterEach(() => resetPickerPicturesForTests())

describe("nothing registered", () => {
  it("holds nothing: the platform ships no picture of its own here", () => {
    expect(getRegisteredPickerPictures()).toEqual([])
    expect(hasRegisteredPickerPictures()).toBe(false)
    expect(registeredPickerPicture("style", "film-noir")).toBeUndefined()
  })
})

describe("registering", () => {
  it("keeps each entry, looked up by catalog and option", () => {
    registerPickerPictures([entry({ enlargedPictureUrl: LARGE }), entry({ catalogId: "person", optionId: "man", pictureUrl: "https://media.example.com/p/man.jpg" })])
    expect(hasRegisteredPickerPictures()).toBe(true)
    expect(registeredPickerPicture("style", "film-noir")).toEqual({ catalogId: "style", optionId: "film-noir", pictureUrl: PICTURE, enlargedPictureUrl: LARGE })
    expect(registeredPickerPicture("person", "man")?.pictureUrl).toBe("https://media.example.com/p/man.jpg")
    expect(registeredPickerPicture("person", "film-noir")).toBeUndefined()
    expect(getRegisteredPickerPictures()).toHaveLength(2)
  })

  it("the enlarged picture is optional", () => {
    registerPickerPictures([entry()])
    expect(registeredPickerPicture("style", "film-noir")).toEqual({ catalogId: "style", optionId: "film-noir", pictureUrl: PICTURE })
  })

  it("several calls add up", () => {
    registerPickerPictures([entry()])
    registerPickerPictures([entry({ optionId: "anime", pictureUrl: "https://media.example.com/a.webp" })])
    expect(getRegisteredPickerPictures().map((e) => e.optionId)).toEqual(["film-noir", "anime"])
  })

  it("stores a copy: what was checked is what is served", () => {
    const mine = { ...entry() }
    registerPickerPictures([mine])
    mine.pictureUrl = "https://elsewhere.example.org/x.webp"
    expect(registeredPickerPicture("style", "film-noir")?.pictureUrl).toBe(PICTURE)
  })

  it("accepts the install's media host whatever the path, and its fallback domain", () => {
    env.publicUrl = "https://media.example.com/bucket"
    env.fallback = "pub-123.r2.dev"
    registerPickerPictures([
      entry({ pictureUrl: "https://media.example.com/other/path.png?v=2" }),
      entry({ optionId: "anime", pictureUrl: "https://pub-123.r2.dev/a.webp", enlargedPictureUrl: "https://media.example.com/a-large.webp" }),
    ])
    expect(getRegisteredPickerPictures()).toHaveLength(2)
  })
})

describe("a path on this site", () => {
  it("is kept as registered, beside media-host addresses, for the picture and the enlarged picture alike", () => {
    registerPickerPictures([
      entry({ pictureUrl: "/brand/style/film-noir.webp", enlargedPictureUrl: "/brand/style/film-noir.large.webp" }),
      entry({ optionId: "anime", pictureUrl: "/brand/style/anime.png", enlargedPictureUrl: LARGE }),
      entry({ optionId: "cinematic", pictureUrl: PICTURE, enlargedPictureUrl: "/brand/style/cinematic.large.webp" }),
    ])
    expect(registeredPickerPicture("style", "film-noir")).toEqual({
      catalogId: "style",
      optionId: "film-noir",
      pictureUrl: "/brand/style/film-noir.webp",
      enlargedPictureUrl: "/brand/style/film-noir.large.webp",
    })
    expect(registeredPickerPicture("style", "anime")?.pictureUrl).toBe("/brand/style/anime.png")
    expect(registeredPickerPicture("style", "cinematic")?.enlargedPictureUrl).toBe("/brand/style/cinematic.large.webp")
  })

  it("needs no media host: an install without one can still name pictures on its site", () => {
    env.publicUrl = ""
    registerPickerPictures([entry({ pictureUrl: "/brand/style/film-noir.webp" })])
    expect(getRegisteredPickerPictures()).toHaveLength(1)
  })

  it("is judged by the one site-path rule, each problem named", () => {
    const refuses = (pictureUrl: string, message: RegExp) => {
      expect(() => registerPickerPictures([entry({ pictureUrl })])).toThrow(message)
      expect(getRegisteredPickerPictures()).toEqual([])
    }
    refuses("//evil.example.org/brand/a.webp", /entry 1 \("style\/film-noir"\): pictureUrl "\/\/evil\.example\.org\/brand\/a\.webp" starts with \/\//)
    refuses("/brand/../secret.webp", /pictureUrl .* has a \. or \.\. segment/)
    refuses("/brand/%2e%2e/secret.webp", /has a \. or \.\. segment/)
    refuses("/brand%2Fa.webp", /encodes a slash/)
    refuses("/brand/a.webp?v=2", /query or a fragment/)
    refuses("/v1/a.webp", /under \/v1\//)
    refuses("/picker-art/a.webp", /under \/picker-art\//)
    refuses("/brand/a.mp4", /does not name a picture/)
    refuses("/a.webp", /names no folder/)
    expect(() => registerPickerPictures([entry({ enlargedPictureUrl: "/brand/a.gif" })])).toThrow(/enlargedPictureUrl "\/brand\/a\.gif" does not name a picture/)
  })

  it("needs PUBLIC_URL to be the site's http(s) address (a reader off the site gets the path on it)", () => {
    env.siteUrl = ""
    expect(() => registerPickerPictures([entry({ pictureUrl: "/brand/style/film-noir.webp" })])).toThrow(/needs PUBLIC_URL set to the site's http\(s\) address/)
    // A media-host address does not.
    registerPickerPictures([entry()])
    expect(getRegisteredPickerPictures()).toHaveLength(1)
  })
})

describe("a clip (clipUrl)", () => {
  const refuses = (entries: unknown, message: RegExp) => {
    expect(() => registerPickerPictures(entries as PickerPictureEntry[])).toThrow(message)
    expect(getRegisteredPickerPictures()).toEqual([])
  }

  it("is kept beside the picture, and an entry without one is stored exactly as before", () => {
    registerPickerPictures([entry({ enlargedPictureUrl: LARGE, clipUrl: CLIP }), entry({ optionId: "anime", pictureUrl: "https://media.example.com/a.webp" })])
    expect(registeredPickerPicture("style", "film-noir")).toEqual({ catalogId: "style", optionId: "film-noir", pictureUrl: PICTURE, enlargedPictureUrl: LARGE, clipUrl: CLIP })
    expect(registeredPickerPicture("style", "anime")).toEqual({ catalogId: "style", optionId: "anime", pictureUrl: "https://media.example.com/a.webp" })
  })

  it("goes with a picture that is a path on this site too", () => {
    registerPickerPictures([entry({ pictureUrl: "/brand/style/film-noir.webp", clipUrl: CLIP })])
    expect(registeredPickerPicture("style", "film-noir")?.clipUrl).toBe(CLIP)
  })

  it("takes the clip formats in any case, on the media host and its fallback domain", () => {
    env.fallback = "files.example.net"
    registerPickerPictures([
      entry({ optionId: "a", clipUrl: "https://media.example.com/c/a.MP4" }),
      entry({ optionId: "b", clipUrl: "https://media.example.com/c/b.webm?v=2" }),
      entry({ optionId: "c", clipUrl: "https://media.example.com/c/c.mov" }),
      entry({ optionId: "d", clipUrl: "https://files.example.net/c/d.m4v" }),
    ])
    expect(getRegisteredPickerPictures().map((e) => e.clipUrl)).toEqual([
      "https://media.example.com/c/a.MP4",
      "https://media.example.com/c/b.webm?v=2",
      "https://media.example.com/c/c.mov",
      "https://files.example.net/c/d.m4v",
    ])
  })

  it("is stored as a copy too: what was checked is what is served", () => {
    const own = { ...entry(), clipUrl: CLIP }
    registerPickerPictures([own])
    own.clipUrl = "https://evil.org/a.mp4"
    expect(registeredPickerPicture("style", "film-noir")?.clipUrl).toBe(CLIP)
  })

  it("refuses an address that names no clip", () => {
    refuses([entry({ clipUrl: "https://media.example.com/c/a.webp" })], /clipUrl .*a\.webp.* is not a clip \(a \.mp4, \.webm, \.mov or \.m4v file\)/)
    refuses([entry({ clipUrl: "https://media.example.com/c/a.mp4.png" })], /clipUrl .* is not a clip/)
  })

  it("refuses an address that is not https, or not on this install's media host", () => {
    refuses([entry({ clipUrl: "http://media.example.com/c/a.mp4" })], /clipUrl .* is not an https address on this install's media host \(https:\/\/media\.example\.com\)/)
    refuses([entry({ clipUrl: "https://elsewhere.example.org/c/a.mp4" })], /clipUrl .* is not an https address on this install's media host/)
    refuses([entry({ clipUrl: "https://media.example.com.evil.org/c/a.mp4" })], /clipUrl .* is not an https address on this install's media host/)
    refuses([entry({ clipUrl: "clips/a.mp4" })], /clipUrl .* is not an https address on this install's media host/)
  })

  it("refuses a path on this site: a clip lives in the media storage", () => {
    refuses([entry({ clipUrl: "/brand/clips/a.mp4" })], /clipUrl .* is a path on this site: a clip must be an https address on this install's media host/)
  })

  it("refuses an address on the media host that names a user or a password (a browser would not load it, and the replies would publish it)", () => {
    refuses([entry({ clipUrl: "https://user:pass@media.example.com/c/a.mp4" })], /clipUrl .*user:pass@media\.example\.com.* carries a user name or a password/)
    refuses([entry({ clipUrl: "https://user@media.example.com/c/a.mp4" })], /clipUrl .* carries a user name or a password/)
  })

  it("refuses a value that is not a string", () => {
    refuses([entry({ clipUrl: 7 })], /clipUrl must be an https address of a clip on this install's media host/)
    refuses([entry({ clipUrl: null })], /clipUrl must be an https address of a clip on this install's media host/)
  })

  it("refuses every clip when the install has no media host configured", () => {
    env.publicUrl = ""
    refuses([entry({ pictureUrl: "/brand/style/film-noir.webp", clipUrl: CLIP })], /clipUrl: this install has no media host \(R2_PUBLIC_URL\), and a clip must be an https address on it/)
  })
})

describe("refused at registration", () => {
  const refuses = (entries: unknown, message: RegExp) => {
    expect(() => registerPickerPictures(entries as PickerPictureEntry[])).toThrow(message)
    expect(getRegisteredPickerPictures()).toEqual([])
  }

  it("a list that is not an array", () => refuses({ catalogId: "style" }, /must be an array/))

  it("an entry that is not an object", () => {
    refuses([null], /entry 1 is not an object/)
    refuses(["https://media.example.com/a.webp"], /entry 1 is not an object/)
  })

  it("a missing or blank catalog or option id", () => {
    refuses([entry({ catalogId: "" })], /catalogId must be a non-empty string/)
    refuses([entry({ catalogId: " style" })], /catalogId must be a non-empty string/)
    refuses([entry({ optionId: undefined })], /optionId must be a non-empty string/)
    refuses([entry({ optionId: 7 })], /optionId must be a non-empty string/)
  })

  it("a key an entry does not carry (a typo must not pass silently)", () => {
    refuses([entry({ enlargedPicture: LARGE })], /unknown key "enlargedPicture"/)
    refuses([entry({ clip: CLIP })], /unknown key "clip"/)
    refuses([entry({ enlargedClipUrl: CLIP })], /unknown key "enlargedClipUrl"/)
  })

  it("no picture address", () => refuses([entry({ pictureUrl: undefined })], /pictureUrl must be a path on this site \(\/<folder>\/<name>\) or an https address on this install's media host/))

  it("an address that is not a URL, or not https", () => {
    refuses([entry({ pictureUrl: "pictures/a.webp" })], /pictureUrl .* is not an https address on this install's media host/)
    refuses([entry({ pictureUrl: "http://media.example.com/a.webp" })], /pictureUrl .* is not an https address on this install's media host/)
  })

  it("an address on any other host", () => {
    refuses([entry({ pictureUrl: "https://cdn.nodaro.ai/picker-renders/a.webp" })], /pictureUrl .*cdn\.nodaro\.ai.* is not an https address on this install's media host \(https:\/\/media\.example\.com\)/)
    refuses([entry({ pictureUrl: "https://media.example.com.evil.org/a.webp" })], /not an https address on this install's media host/)
    refuses([entry({ pictureUrl: "https://user@evil.org/a.webp" })], /not an https address on this install's media host/)
    refuses([entry({ enlargedPictureUrl: "https://elsewhere.example.org/a.webp" })], /enlargedPictureUrl .* is not an https address on this install's media host/)
  })

  it("an address on the media host that names a user or a password", () => {
    refuses([entry({ pictureUrl: "https://user:pass@media.example.com/a.webp" })], /pictureUrl .* carries a user name or a password/)
    refuses([entry({ enlargedPictureUrl: "https://:secret@media.example.com/a.webp" })], /enlargedPictureUrl .* carries a user name or a password/)
  })

  it("every absolute address when the install has no media host configured", () => {
    env.publicUrl = ""
    refuses([entry()], /this install has no media host \(R2_PUBLIC_URL\), so only a path on this site/)
  })

  it("a clip where a picture belongs (the clip has a key of its own, clipUrl)", () => {
    refuses([entry({ pictureUrl: "https://media.example.com/a.mp4" })], /pictureUrl .* is a clip, not a picture/)
    refuses([entry({ enlargedPictureUrl: "https://media.example.com/a.webm?x=1" })], /enlargedPictureUrl .* is a clip, not a picture/)
  })

  it("an option registered twice, in one call or across calls", () => {
    refuses([entry(), entry({ pictureUrl: "https://media.example.com/b.webp" })], /"style\/film-noir" is registered twice/)
    registerPickerPictures([entry()])
    expect(() => registerPickerPictures([entry({ pictureUrl: "https://media.example.com/b.webp" })])).toThrow(/"style\/film-noir" is already registered/)
    expect(getRegisteredPickerPictures()).toHaveLength(1)
  })

  it("names every problem of the call in one message, and registers none of it", () => {
    const err = (() => {
      try {
        registerPickerPictures([entry({ optionId: "" }), entry({ optionId: "ok" }), entry({ optionId: "x", pictureUrl: "https://evil.org/a.png" })])
      } catch (e) {
        return (e as Error).message
      }
      return ""
    })()
    expect(err).toMatch(/entry 1: optionId/)
    expect(err).toMatch(/entry 3 .*evil\.org/)
    expect(getRegisteredPickerPictures()).toEqual([])
  })
})
