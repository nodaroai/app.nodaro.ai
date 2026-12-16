/**
 * A white-label deployment's own words for its mini apps (`toolApps.words`)
 * and clips for its header's tiles (`toolApps.clips`), as every process reads
 * the profile: what is well formed is kept and reaches /config.js, each
 * problem is said and left out alone, and a profile that gives neither is
 * exactly what it was. The API's refusal to boot on a problem is
 * surface-tool-app-settings.test.ts.
 */
import { describe, it, expect, vi, afterEach } from "vitest"

vi.mock("../config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../config.js")>()), isCloud: () => true, isBusiness: () => false }))

import { MAX_APP_WORD, MAX_TILE_CLIPS, MAX_TILE_CLIP_KEY, MAX_TILE_CLIP_URL } from "@nodaro/shared/runtime-config"
import { SURFACE_PROFILE_DEFAULT, __resetSurfaceProfileCacheForTests, runtimeSurfaceProfile } from "../surface-profile.js"
import { renderSurfaceProfileForRuntimeConfig } from "../surface-profile-runtime-config.js"
import { readToolAppClips, readToolAppWords } from "../surface-tool-app-words.js"

const MEDIA = "https://media.example.com"

/** The words a deployment uses: Hebrew, three apps, no network named. */
const WORDS = {
  he: {
    "video-social": {
      name: "שינוי צורת סרטון",
      tagline: "אותו סרטון: עומד, שוכב או ריבוע",
      use: "כשאותו סרטון צריך לצאת בכמה צורות",
      get: "סרטון אחד בכל צורה שבחרתם",
    },
    "video-captions": { use: "כשכל מילה צריכה להיראות על המסך" },
    "music-video": { use: "כשלשיר צריך סרטון" },
  },
}
const CLIPS = { "tile:video:createVideo": `${MEDIA}/clips/create.mp4`, "video-social": `${MEDIA}/clips/social.webm` }

function useProfile(profile: Record<string, unknown> | undefined): void {
  if (profile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = JSON.stringify(profile)
  __resetSurfaceProfileCacheForTests()
}

const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {})
const printedToolApps = (): unknown => (JSON.parse(renderSurfaceProfileForRuntimeConfig()) as { toolApps?: unknown }).toolApps

afterEach(() => {
  useProfile(undefined)
  vi.restoreAllMocks()
})

describe("without toolApps.words and toolApps.clips, nothing changes", () => {
  it("the profile keeps no key for them, and /config.js is the profile as it always was", () => {
    const toolApps = { menus: true, pages: true, pictures: { "video-social": `${MEDIA}/social.webp` }, apps: ["video-social"] }
    useProfile({ toolApps })
    expect(runtimeSurfaceProfile().toolApps).toEqual(toolApps)
    expect(runtimeSurfaceProfile().toolApps).not.toHaveProperty("words")
    expect(runtimeSurfaceProfile().toolApps).not.toHaveProperty("clips")
    // Byte for byte: no redaction, so the printer's identity path.
    expect(renderSurfaceProfileForRuntimeConfig()).toBe(JSON.stringify(runtimeSurfaceProfile()))
    expect(printedToolApps()).toEqual(toolApps)
  })

  it("a profile without toolApps has none", () => {
    useProfile({ nav: { hide: ["gallery"] } })
    expect(runtimeSurfaceProfile().toolApps).toBeUndefined()
  })
})

describe("with them, every page is told", () => {
  it("the words and the clips reach /config.js as given", () => {
    useProfile({ toolApps: { menus: true, pages: true, words: WORDS, clips: CLIPS } })
    expect(runtimeSurfaceProfile().toolApps?.words).toEqual(WORDS)
    expect(runtimeSurfaceProfile().toolApps?.clips).toEqual(CLIPS)
    expect(printedToolApps()).toEqual({ menus: true, pages: true, words: WORDS, clips: CLIPS })
  })

  it("a word is trimmed; a language in any case is kept under the platform's spelling", () => {
    useProfile({ toolApps: { words: { "PT-br": { "video-social": { name: "  Mudar o formato  " } } } } })
    expect(runtimeSurfaceProfile().toolApps?.words).toEqual({ "pt-BR": { "video-social": { name: "Mudar o formato" } } })
  })

  it("a problem never fails the profile: what is well formed is kept, each problem said once", () => {
    const warn = quiet()
    useProfile({
      outputs: { allowPublic: false },
      toolApps: {
        menus: true,
        words: { he: { "video-social": { name: "", tagline: "אותו סרטון" } }, xx: { "video-social": { name: "x" } } },
        clips: { "video-social": `${MEDIA}/social.mp4`, "tile:video:createVideo": "http://media.example.com/a.mp4" },
      },
    })
    const profile = runtimeSurfaceProfile()
    // Loaded, so every narrowing key stands (a worker never serves the stock profile over a word).
    expect(profile).not.toBe(SURFACE_PROFILE_DEFAULT)
    expect(profile.outputs.allowPublic).toBe(false)
    expect(profile.toolApps).toEqual({
      menus: true,
      pages: false,
      words: { he: { "video-social": { tagline: "אותו סרטון" } } },
      clips: { "video-social": `${MEDIA}/social.mp4` },
    })
    const said = warn.mock.calls.map((call) => String(call[0]))
    expect(said).toContain('[surface-profile] toolApps.words["he"]["video-social"].name is empty — left out')
    expect(said).toContain('[surface-profile] toolApps.words["xx"]: "xx" is not a language id (such as "en", "he" or "pt-BR") — left out')
    expect(said).toContain('[surface-profile] toolApps.clips["tile:video:createVideo"] "http://media.example.com/a.mp4" is not an https address — left out')
  })

  it("nothing well formed: the key stays out", () => {
    quiet()
    useProfile({ toolApps: { menus: true, words: { he: { "video-social": { name: " " } } }, clips: { a: "/a.mp4" } } })
    expect(runtimeSurfaceProfile().toolApps).toEqual({ menus: true, pages: false })
  })
})

describe("readToolAppWords — every problem in a sentence", () => {
  const problemsOf = (raw: unknown) => readToolAppWords(raw).problems

  it("absent: nothing, no problem", () => {
    expect(readToolAppWords(undefined)).toEqual({ problems: [] })
  })

  it("the shape: by language, then app id, then the four words", () => {
    expect(problemsOf("names")).toEqual(['toolApps.words must be an object { <language>: { <app id>: { name, tagline, use, get } } }'])
    expect(problemsOf(["he"])).toHaveLength(1)
    expect(problemsOf({ he: "video-social" })).toEqual(['toolApps.words["he"] must be an object { <app id>: { name, tagline, use, get } }'])
    expect(problemsOf({ he: {} })).toEqual(['toolApps.words["he"] names no app: name one, or leave the language out'])
    expect(problemsOf({ he: { "video-social": "a name" } })).toEqual(['toolApps.words["he"]["video-social"] must be an object { name, tagline, use, get } (any of the four)'])
    expect(problemsOf({ he: { "video-social": {} } })).toEqual(['toolApps.words["he"]["video-social"] gives no word: give any of name, tagline, use, get, or leave the app out'])
  })

  it("an app id, a language and a field are each checked", () => {
    expect(problemsOf({ he: { "Video Social": { name: "x" } } })).toEqual([
      'toolApps.words["he"]["Video Social"]: "Video Social" is not an app id (lowercase letters, digits and dashes, such as "video-social")',
    ])
    expect(problemsOf({ klingon: { "video-social": { name: "x" } } })).toEqual(['toolApps.words["klingon"]: "klingon" is not a language id (such as "en", "he" or "pt-BR")'])
    expect(problemsOf({ he: { "video-social": { title: "x" } } })).toEqual([
      'toolApps.words["he"]["video-social"].title is not one of an app\'s words (name, tagline, use, get)',
    ])
    expect(problemsOf({ he: { "video-social": { name: 7 } } })).toEqual(['toolApps.words["he"]["video-social"].name is not text'])
  })

  it("a word that is empty, too long, or not plain text", () => {
    expect(problemsOf({ he: { a: { name: "" } } })).toEqual(['toolApps.words["he"]["a"].name is empty'])
    expect(problemsOf({ he: { a: { name: "   " } } })).toEqual(['toolApps.words["he"]["a"].name is empty'])
    expect(problemsOf({ he: { a: { name: "ש".repeat(MAX_APP_WORD) } } })).toEqual([])
    expect(problemsOf({ he: { a: { name: "ש".repeat(MAX_APP_WORD + 1) } } })).toEqual([`toolApps.words["he"]["a"].name is ${MAX_APP_WORD + 1} characters long; the limit is ${MAX_APP_WORD}`])
    expect(problemsOf({ he: { a: { name: "<b>bold</b>" } } })[0]).toMatch(/contains HTML markup/)
    expect(problemsOf({ he: { a: { name: "Hello {name}" } } })[0]).toMatch(/uses placeholders/)
    expect(problemsOf({ he: { a: { name: "a\u0007b" } } })[0]).toMatch(/control character/)
  })

  it("one language twice (two spellings of one id) keeps neither", () => {
    const read = readToolAppWords({ he: { a: { name: "x" } }, HE: { a: { name: "y" } }, en: { a: { name: "z" } } })
    expect(read.problems).toEqual(['toolApps.words names he more than once ("he", "HE"): give each language once'])
    expect(read.words).toEqual({ en: { a: { name: "z" } } })
  })

  it("a \"__proto__\" key is an ordinary key, never the prototype", () => {
    const read = readToolAppWords(JSON.parse('{"he": {"__proto__": {"name": "x"}}}') as unknown)
    expect(read.problems).toEqual(['toolApps.words["he"]["__proto__"]: "__proto__" is not an app id (lowercase letters, digits and dashes, such as "video-social")'])
    expect(Object.getPrototypeOf(read.words ?? {})).toBe(Object.prototype)
  })
})

describe("readToolAppClips — every problem in a sentence", () => {
  const problemsOf = (raw: unknown) => readToolAppClips(raw).problems

  it("absent: nothing, no problem; well formed: kept, every file kind", () => {
    expect(readToolAppClips(undefined)).toEqual({ problems: [] })
    const clips = { a: `${MEDIA}/a.mp4`, b: `${MEDIA}/b.WEBM?v=2`, c: `${MEDIA}/c.mov`, d: `${MEDIA}/d.m4v#t=1` }
    expect(readToolAppClips(clips)).toEqual({ clips, problems: [] })
  })

  it("an address that is not https, not a clip, not absolute, or carries a password", () => {
    expect(problemsOf("x")).toEqual(['toolApps.clips must be an object { <tile key>: "https://…/clip.mp4" }'])
    expect(problemsOf({ a: "http://media.example.com/a.mp4" })).toEqual(['toolApps.clips["a"] "http://media.example.com/a.mp4" is not an https address'])
    expect(problemsOf({ a: `${MEDIA}/a.webp` })).toEqual([`toolApps.clips["a"] "${MEDIA}/a.webp" is not a clip (a .mp4, .webm, .mov or .m4v file)`])
    expect(problemsOf({ a: `${MEDIA}/a.webp?f=a.mp4` })).toHaveLength(1)
    expect(problemsOf({ a: "/brand/a.mp4" })).toEqual(['toolApps.clips["a"] "/brand/a.mp4" is not an absolute address (an https address of a .mp4, .webm, .mov or .m4v file)'])
    expect(problemsOf({ a: "https://u:p@media.example.com/a.mp4" })).toEqual(['toolApps.clips["a"] "https://u:p@media.example.com/a.mp4" carries a user name or a password'])
    expect(problemsOf({ a: 7 })).toEqual(['toolApps.clips["a"] is not an address'])
  })

  it("a \"__proto__\" tile key is kept as a key of its own (the boot then refuses it as a tile it does not know), never lost to the prototype", () => {
    const read = readToolAppClips(JSON.parse(`{"__proto__": "${MEDIA}/a.mp4"}`) as unknown)
    expect(read.problems).toEqual([])
    expect(Object.keys(read.clips ?? {})).toEqual(["__proto__"])
    expect(Object.getPrototypeOf(read.clips)).toBe(Object.prototype)
  })

  it("the limits: a key's length, an address's length, how many", () => {
    expect(MAX_TILE_CLIP_KEY).toBe(80)
    expect(problemsOf({ "": `${MEDIA}/a.mp4` })).toEqual([`toolApps.clips[""]: a tile key is 1 to ${MAX_TILE_CLIP_KEY} characters (an app id, or tile:<world>:<tile>)`])
    expect(problemsOf({ ["k".repeat(MAX_TILE_CLIP_KEY)]: `${MEDIA}/a.mp4` })).toEqual([])
    expect(problemsOf({ ["k".repeat(MAX_TILE_CLIP_KEY + 1)]: `${MEDIA}/a.mp4` })).toHaveLength(1)
    const long = `${MEDIA}/${"a".repeat(MAX_TILE_CLIP_URL)}.mp4`
    expect(problemsOf({ a: long })).toEqual([`toolApps.clips["a"] is ${long.length} characters long; the limit is ${MAX_TILE_CLIP_URL}`])
    const many = Object.fromEntries(Array.from({ length: MAX_TILE_CLIPS + 1 }, (_, i) => [`t${i}`, `${MEDIA}/${i}.mp4`]))
    const read = readToolAppClips(many)
    expect(read.problems).toEqual([`toolApps.clips names ${MAX_TILE_CLIPS + 1} clips; the limit is ${MAX_TILE_CLIPS}`])
    expect(Object.keys(read.clips ?? {})).toHaveLength(MAX_TILE_CLIPS)
  })
})
