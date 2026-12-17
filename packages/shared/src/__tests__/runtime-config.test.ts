import { describe, expect, it } from "vitest"
import {
  APP_WORD_FIELDS,
  MAX_APP_WORD,
  MAX_TILE_CLIPS,
  MAX_TILE_CLIP_KEY,
  MAX_TILE_CLIP_URL,
  isTileClipAddress,
  MAX_APP_EXAMPLES,
  MAX_APP_EXAMPLE_ASK,
  MAX_APP_EXAMPLE_TEXT,
  MAX_APP_EXAMPLE_TITLE,
  MAX_SAMPLE_REFERENCES,
  MAX_SURFACE_SAMPLES,
  MAX_TOOL_APPS,
  MAX_VIDEO_SAMPLE_PROMPT,
  RUNTIME_CONFIG_GLOBAL,
  RUNTIME_SURFACE_DEFAULT,
  UI_STRING_PRODUCTS,
  WORLD_IDS,
  buildUiStringManifest,
  uiStringManifestFile,
  uiStringPlaceholders,
  WORLD_REQUIRED_NODE_TYPES,
  isBrandLogoRef,
  isSameSitePath,
  isHttpsOrigin,
  isSsoOnly,
  isToolAppId,
  isWorldId,
  orderWorlds,
  ownPictureAddress,
  parseRuntimeConfig,
  parseRuntimeStrings,
  parseRuntimeSurface,
  readRuntimeConfig,
  resolveRuntimeApiBase,
  resolveRuntimeSupabaseUrl,
  surfaceRequiresSignIn,
  surfaceStringOverride,
  surfaceUnitLabel,
  worldAllowed,
  worldSoon,
  type SurfaceAppExample,
} from "../entries/runtime-config.js"

describe("worlds", () => {
  it("lists every world once, in the shared header's display order", () => {
    expect([...WORLD_IDS]).toEqual(["explore", "image", "video", "music", "trends", "motion", "voice", "app", "studio"])
    expect(Object.keys(WORLD_REQUIRED_NODE_TYPES).sort()).toEqual([...WORLD_IDS].sort())
    expect(isWorldId("image")).toBe(true)
    expect(isWorldId("ads")).toBe(false)
    expect(isWorldId(undefined)).toBe(false)
  })

  it("names the node types each world runs", () => {
    expect(WORLD_REQUIRED_NODE_TYPES).toEqual({
      explore: [],
      image: ["generate-image"],
      video: ["generate-video", "text-to-video"],
      music: ["suno-generate"],
      trends: ["cast-swap"],
      motion: ["cast-swap"],
      voice: ["voice-changer-pro"],
      app: [],
      studio: [],
    })
    expect(Object.isFrozen(WORLD_REQUIRED_NODE_TYPES)).toBe(true)
    expect(Object.isFrozen(WORLD_REQUIRED_NODE_TYPES.video)).toBe(true)
  })

  it("an absent allowlist lets every world through; a present one exactly its members — [] none", () => {
    expect(worldAllowed(undefined, "explore")).toBe(true)
    expect(worldAllowed({}, "explore")).toBe(true)
    expect(worldAllowed({ allow: ["image"] }, "image")).toBe(true)
    expect(worldAllowed({ allow: ["image"] }, "explore")).toBe(false)
    expect(worldAllowed({ allow: [] }, "image")).toBe(false)
  })

  it("a world still to come (soon) is never let through, whatever the allowlist says", () => {
    expect(worldSoon({ soon: ["music"] }, "music")).toBe(true)
    expect(worldSoon({ soon: ["music"] }, "image")).toBe(false)
    expect(worldSoon({}, "music")).toBe(false)
    expect(worldSoon(undefined, "music")).toBe(false)
    expect(worldAllowed({ soon: ["music"] }, "music")).toBe(false)
    expect(worldAllowed({ soon: ["music"] }, "image")).toBe(true)
    expect(worldAllowed({ allow: ["image", "music"], soon: ["music"] }, "music")).toBe(false)
    expect(worldAllowed({ allow: ["image", "music"], soon: ["music"] }, "image")).toBe(true)
  })

  it("orders the deployment's choice first, then the rest canonically, each world once", () => {
    expect(orderWorlds(undefined)).toEqual([...WORLD_IDS])
    expect(orderWorlds(["voice", "image", "voice", "bogus"])).toEqual(["voice", "image", "explore", "video", "music", "trends", "motion", "app", "studio"])
  })
})

describe("sign-in rules", () => {
  it("SSO-only means SSO is the one method offered", () => {
    expect(isSsoOnly(["sso"])).toBe(true)
    expect(isSsoOnly(["sso", "email"])).toBe(false)
    expect(isSsoOnly([])).toBe(false)
  })

  it("an explicit requireSignIn wins; absent, it follows SSO-only", () => {
    expect(surfaceRequiresSignIn({ methods: ["sso"] })).toBe(true)
    expect(surfaceRequiresSignIn({ methods: ["email", "sso"] })).toBe(false)
    expect(surfaceRequiresSignIn({ methods: ["sso"], requireSignIn: false })).toBe(false)
    expect(surfaceRequiresSignIn({ methods: [], requireSignIn: true })).toBe(true)
    expect(surfaceRequiresSignIn(undefined)).toBe(false)
  })
})

describe("isBrandLogoRef — a path on the page's own site, or an https URL", () => {
  it.each(["/brand/logo.svg", "/logo.png?v=2", "https://media.example.com/logo.svg"])("accepts %s", (ref) => {
    expect(isBrandLogoRef(ref)).toBe(true)
  })

  it.each([
    "//evil.example/logo.svg",
    "/\\evil.example/logo.svg",
    "http://media.example.com/logo.svg",
    "data:image/svg+xml;base64,PHN2Zy8+",
    "javascript:alert(1)",
    "logo.svg",
    "https://user:pass@media.example.com/logo.svg",
    " /logo.svg",
    "/logo .svg",
    "",
    42,
    undefined,
  ])("refuses %j", (ref) => {
    expect(isBrandLogoRef(ref)).toBe(false)
  })
})

describe("isHttpsOrigin — an https origin, spelled exactly as a browser spells one", () => {
  it.each(["https://media.example.com", "https://media.example.com:8443", "https://xn--mnchen-3ya.example"])("accepts %s", (value) => {
    expect(isHttpsOrigin(value)).toBe(true)
  })

  it.each([
    "http://media.example.com",
    "https://media.example.com/",
    "https://media.example.com/bucket",
    "https://media.example.com?x=1",
    "https://media.example.com#x",
    "https://user:pass@media.example.com",
    "https://MEDIA.example.com",
    "https://media.example.com:443",
    " https://media.example.com",
    "https://media.example.com ",
    "//media.example.com",
    "media.example.com",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "",
    42,
    null,
    undefined,
  ])("refuses %j", (value) => {
    expect(isHttpsOrigin(value)).toBe(false)
  })
})

describe("the same-origin sentinels never become an absolute URL", () => {
  it('apiUrl "/" resolves to relative (""); absent to undefined; anything else verbatim', () => {
    expect(resolveRuntimeApiBase({ apiUrl: "/" })).toBe("")
    expect(resolveRuntimeApiBase({ apiUrl: "  /  " })).toBe("")
    expect(resolveRuntimeApiBase({})).toBeUndefined()
    expect(resolveRuntimeApiBase({ apiUrl: "   " })).toBeUndefined()
    expect(resolveRuntimeApiBase(undefined)).toBeUndefined()
    expect(resolveRuntimeApiBase({ apiUrl: "https://api.example.com" })).toBe("https://api.example.com")
    expect(resolveRuntimeApiBase({ apiUrl: "/api" })).toBe("/api")
  })

  it('supabaseUrl "/supabase" resolves against the page origin it is given', () => {
    expect(resolveRuntimeSupabaseUrl({ supabaseUrl: "/supabase" }, "https://studio.example.com")).toBe("https://studio.example.com/supabase")
    expect(resolveRuntimeSupabaseUrl({ supabaseUrl: "/supabase" }, "https://studio.example.com/")).toBe("https://studio.example.com/supabase")
    expect(resolveRuntimeSupabaseUrl({ supabaseUrl: "https://x.supabase.co" }, "https://studio.example.com")).toBe("https://x.supabase.co")
    expect(resolveRuntimeSupabaseUrl({}, "https://studio.example.com")).toBeUndefined()
  })
})

describe("parseRuntimeConfig — typed, lenient, never throws", () => {
  it("keeps each top-level key only with its expected type", () => {
    expect(
      parseRuntimeConfig({
        apiUrl: "/",
        supabaseUrl: " /supabase ",
        supabaseAnonKey: "anon",
        defaultLocale: "",
        freecutUrl: 7,
        moderation: { uploadImage: true },
        previewStopRule: "true",
        unknownKey: "x",
      }),
    ).toEqual({ apiUrl: "/", supabaseUrl: "/supabase", supabaseAnonKey: "anon", moderation: { uploadImage: true } })
  })

  it.each([undefined, null, "x", 42, [1, 2]])("anything but an object is an empty config (%j)", (raw) => {
    expect(() => parseRuntimeConfig(raw)).not.toThrow()
    expect(parseRuntimeConfig(raw)).toEqual({})
  })

  it("keeps legacyUiHosts as the host names it lists, and nothing else", () => {
    expect(parseRuntimeConfig({ legacyUiHosts: ["app.example.com", "", 7, "Bad Host", "next.app.example.com"] })).toEqual({ legacyUiHosts: ["app.example.com", "next.app.example.com"] })
    expect("legacyUiHosts" in parseRuntimeConfig({ legacyUiHosts: [] })).toBe(false)
    expect("legacyUiHosts" in parseRuntimeConfig({ legacyUiHosts: "app.example.com" })).toBe(false)
  })

  it("keeps flowUiOrigin and linkOrigin only when each is an https origin", () => {
    expect(parseRuntimeConfig({ apiUrl: "/", flowUiOrigin: "https://flow.example.com", linkOrigin: "https://app.example.com" })).toEqual({
      apiUrl: "/",
      flowUiOrigin: "https://flow.example.com",
      linkOrigin: "https://app.example.com",
    })
    for (const malformed of ["http://flow.example.com", "https://flow.example.com/", "nope", ""]) {
      expect(parseRuntimeConfig({ flowUiOrigin: malformed, linkOrigin: malformed })).toEqual({})
    }
    expect("flowUiOrigin" in parseRuntimeConfig({ apiUrl: "/" })).toBe(false)
  })

  it("keeps mediaOrigin only when it is an https origin", () => {
    expect(parseRuntimeConfig({ apiUrl: "/", mediaOrigin: "https://media.example.com" })).toEqual({ apiUrl: "/", mediaOrigin: "https://media.example.com" })
    for (const malformed of ["http://media.example.com", "https://media.example.com/", "https://media.example.com/bucket", "media.example.com", "", "  ", 7, null, ["https://media.example.com"]]) {
      expect(parseRuntimeConfig({ apiUrl: "/", mediaOrigin: malformed })).toEqual({ apiUrl: "/" })
    }
  })

  it("keeps providerDetailsHidden only when it is true, and no key otherwise", () => {
    expect(parseRuntimeConfig({ apiUrl: "/", providerDetailsHidden: true })).toEqual({ apiUrl: "/", providerDetailsHidden: true })
    for (const notTrue of [false, "true", 1, "1", null, {}, [true]]) {
      expect(parseRuntimeConfig({ apiUrl: "/", providerDetailsHidden: notTrue })).toEqual({ apiUrl: "/" })
    }
    expect("providerDetailsHidden" in parseRuntimeConfig({ apiUrl: "/" })).toBe(false)
    expect(readRuntimeConfig({ __NODARO_RUNTIME__: { providerDetailsHidden: true } })).toEqual({ providerDetailsHidden: true })
  })

  it("keeps storageOrigins' https origins only, and no key when none is one", () => {
    expect(parseRuntimeConfig({ storageOrigins: ["https://cdn.example.com", "https://pub-1.r2.dev"] })).toEqual({ storageOrigins: ["https://cdn.example.com", "https://pub-1.r2.dev"] })
    expect(parseRuntimeConfig({ storageOrigins: ["https://cdn.example.com", "http://cdn.example.com", "https://cdn.example.com/path", 7] })).toEqual({ storageOrigins: ["https://cdn.example.com"] })
    for (const malformed of [[], ["http://cdn.example.com"], "https://cdn.example.com", null]) {
      expect("storageOrigins" in parseRuntimeConfig({ storageOrigins: malformed })).toBe(false)
    }
  })

  it("no mediaOrigin key ⇒ no mediaOrigin (a deployment that is not white-label)", () => {
    expect("mediaOrigin" in parseRuntimeConfig({ apiUrl: "/" })).toBe(false)
    expect("mediaOrigin" in parseRuntimeConfig({})).toBe(false)
  })

  it("no surface key ⇒ no surface (the deployment configured none)", () => {
    expect("surface" in parseRuntimeConfig({ apiUrl: "/" })).toBe(false)
    expect(parseRuntimeConfig({ surface: "x" }).surface).toBeUndefined()
  })

  it("readRuntimeConfig reads the global /config.js sets", () => {
    expect(readRuntimeConfig({ [RUNTIME_CONFIG_GLOBAL]: { apiUrl: "/" } })).toEqual({ apiUrl: "/" })
    expect(readRuntimeConfig({})).toEqual({})
    expect(readRuntimeConfig(undefined)).toEqual({})
  })
})

describe("parseRuntimeSurface — every default applied", () => {
  it("the stock surface: nothing narrowed, the new keys at their defaults", () => {
    expect(RUNTIME_SURFACE_DEFAULT).toEqual({
      nav: { hide: [] },
      features: { hide: [] },
      dashboard: { tabs: [] },
      nodes: { deny: [], allow: [] },
      models: { deny: [], allow: [] },
      auth: { methods: [], requireSignIn: false },
      siblings: { apps: [] },
      brand: { productName: "Nodaro" },
      locale: { picker: true },
      outputs: { allowPublic: true },
      voice: { allowedGenders: [] },
      billing: { costTab: "inherit", sidebarCard: "inherit", selfServe: true },
      catalogs: { required: false, factoryPresets: true, images: "default" },
      imports: { links: true },
      header: "default",
      worlds: {},
      toolApps: { menus: false, pages: false, pictures: {}, examples: {}, words: {}, clips: {} },
      samples: { image: [], video: [] },
      strings: {},
    })
    expect(Object.isFrozen(RUNTIME_SURFACE_DEFAULT.auth)).toBe(true)
  })

  it("toolApps: a switch is on only for the literal true; pictures by key, each an address a deployment may name", () => {
    expect(parseRuntimeSurface({ toolApps: { menus: true, pages: true } }).toolApps).toEqual({ menus: true, pages: true, pictures: {}, examples: {}, words: {}, clips: {} })
    expect(parseRuntimeSurface({ toolApps: { menus: "true", pages: 1 } }).toolApps).toEqual({ menus: false, pages: false, pictures: {}, examples: {}, words: {}, clips: {} })
    expect(parseRuntimeSurface({ toolApps: true }).toolApps).toEqual({ menus: false, pages: false, pictures: {}, examples: {}, words: {}, clips: {} })
    const pictures = {
      "image-upscale": " /brand/apps/upscale.webp ",
      "tile:image:createImage": "https://media.example.com/create.png",
      "image-outpaint": "//elsewhere.example.com/a.png",
      "video-captions": "http://media.example.com/captions.png",
      "video-trim": 7,
      "": "/brand/apps/none.webp",
      ["x".repeat(81)]: "/brand/apps/long.webp",
    }
    expect(parseRuntimeSurface({ toolApps: { pictures } }).toolApps.pictures).toEqual({
      "image-upscale": "/brand/apps/upscale.webp",
      "tile:image:createImage": "https://media.example.com/create.png",
    })
    expect(parseRuntimeSurface({ toolApps: { pictures: ["/a.png"] } }).toolApps.pictures).toEqual({})
  })

  it("toolApps.apps: absent, there is no list; a list keeps its app ids, each once; anything else names none", () => {
    expect(parseRuntimeSurface({ toolApps: { menus: true } }).toolApps).not.toHaveProperty("apps")
    expect(parseRuntimeSurface({}).toolApps).not.toHaveProperty("apps")
    expect(parseRuntimeSurface({ toolApps: { apps: ["image-upscale", "video-captions", "image-upscale", "Bad Id", 7, "", "-x"] } }).toolApps.apps).toEqual(["image-upscale", "video-captions"])
    expect(parseRuntimeSurface({ toolApps: { apps: [] } }).toolApps.apps).toEqual([])
    // A reader must not offer more than a value it cannot read asks for.
    expect(parseRuntimeSurface({ toolApps: { apps: "image-upscale" } }).toolApps.apps).toEqual([])
    expect(parseRuntimeSurface({ toolApps: { apps: { "image-upscale": true } } }).toolApps.apps).toEqual([])
    const many = Array.from({ length: MAX_TOOL_APPS + 5 }, (_, i) => `app-${i}`)
    expect(parseRuntimeSurface({ toolApps: { apps: many } }).toolApps.apps).toHaveLength(MAX_TOOL_APPS)
    expect(isToolAppId("image-upscale")).toBe(true)
    for (const bad of ["Image-Upscale", "image upscale", "-image", "", "x".repeat(81), 7, null, undefined]) expect(isToolAppId(bad)).toBe(false)
  })

  it("toolApps.examples: by app id, each a before and an after a deployment may name; the ask, title and text when given", () => {
    const examples = {
      "image-upscale": [
        {
          before: " /brand/examples/room-before.webp ",
          after: "https://media.example.com/room-after.webp",
          ask: "  make it a loft  ",
          title: "  A loft  ",
          text: "  One picture in, one out.  ",
          note: "a key no reader knows",
        },
        { before: "/b.webp", after: "/a.webp", ask: "", title: 7, text: "   " },
        { before: "/b.webp" },
        { after: "/a.webp" },
        { before: "//elsewhere.example.com/b.webp", after: "/a.webp" },
        { before: "/b.webp", after: "http://media.example.com/a.webp" },
        { before: "/b.webp", after: "data:image/png;base64,AAAA" },
        { before: 7, after: null },
        "a string",
        null,
      ],
      "video-captions": [{ before: "/c-before.webp", after: "/c-after.webp" }],
    }
    const kept: Readonly<Record<string, readonly SurfaceAppExample[]>> = parseRuntimeSurface({ toolApps: { examples } }).toolApps.examples
    expect(kept).toEqual({
      "image-upscale": [
        { before: "/brand/examples/room-before.webp", after: "https://media.example.com/room-after.webp", ask: "make it a loft", title: "A loft", text: "One picture in, one out." },
        { before: "/b.webp", after: "/a.webp" },
      ],
      "video-captions": [{ before: "/c-before.webp", after: "/c-after.webp" }],
    })
  })

  it("toolApps.examples: a video app's clips are kept by the pictures' rule, each left out alone; phone only when it is true", () => {
    const pictures = { before: "/b.webp", after: "/a.webp" }
    const examples = {
      "video-captions": [
        { ...pictures, beforeVideo: " /b.mp4 ", afterVideo: "https://media.example.com/a.mp4", phone: true },
        { ...pictures, beforeVideo: "//elsewhere.example.com/b.mp4", afterVideo: "http://media.example.com/a.mp4", phone: "true" },
        { ...pictures, beforeVideo: "data:video/mp4;base64,AAAA", afterVideo: "/a.mp4", phone: false },
        { ...pictures, beforeVideo: 7, phone: true },
        pictures,
      ],
    }
    const kept: readonly SurfaceAppExample[] | undefined = parseRuntimeSurface({ toolApps: { examples } }).toolApps.examples["video-captions"]
    expect(kept).toStrictEqual([
      { ...pictures, beforeVideo: "/b.mp4", afterVideo: "https://media.example.com/a.mp4", phone: true },
      pictures,
      { ...pictures, afterVideo: "/a.mp4" },
      { ...pictures, phone: true },
      pictures,
    ])
    // A clip never makes an example: without its two pictures it is left out as before.
    expect(parseRuntimeSurface({ toolApps: { examples: { "video-captions": [{ beforeVideo: "/b.mp4", afterVideo: "/a.mp4" }] } } }).toolApps.examples).toEqual({})
  })

  it("toolApps.examples: a key that is no app id, a value that is no list and an app left with no example are left out", () => {
    const one = [{ before: "/b.webp", after: "/a.webp" }]
    const examples = {
      "image-upscale": one,
      "Image-Upscale": one,
      "tile:image:createImage": one,
      "-image": one,
      "": one,
      ["x".repeat(81)]: one,
      "video-trim": one[0],
      "video-captions": "none",
      "image-outpaint": [],
      "image-relight": [{ before: "/b.webp" }],
    }
    expect(parseRuntimeSurface({ toolApps: { examples } }).toolApps.examples).toEqual({ "image-upscale": one })
    // Absent, or anything but an object by app id: none.
    for (const bad of [undefined, null, "all", 7, true, one]) expect(parseRuntimeSurface({ toolApps: { examples: bad } }).toolApps.examples).toEqual({})
    expect(parseRuntimeSurface({}).toolApps.examples).toEqual({})
    expect(parseRuntimeSurface({ toolApps: true }).toolApps.examples).toEqual({})
    // The examples say nothing about what is offered: the switches and the list stand as they were.
    expect(parseRuntimeSurface({ toolApps: { examples } }).toolApps).toEqual({ menus: false, pages: false, pictures: {}, examples: { "image-upscale": one }, words: {}, clips: {} })
  })

  it("toolApps.examples: at most six an app and 200 apps; an ask, a title or a text over its limit is left out alone", () => {
    const example = { before: "/b.webp", after: "/a.webp" }
    const many = Array.from({ length: MAX_APP_EXAMPLES + 3 }, (_, i) => ({ ...example, title: `example ${i}` }))
    // The first six that are examples: an entry that is not one takes no place.
    const first = parseRuntimeSurface({ toolApps: { examples: { "image-upscale": [{ before: "/b.webp" }, ...many] } } }).toolApps.examples["image-upscale"]
    expect(first?.map((e) => e.title)).toEqual(many.slice(0, MAX_APP_EXAMPLES).map((e) => e.title))
    // The first 200 apps that have an example: a key that is no app id, or an app with none, takes no place.
    const apps = Object.fromEntries(Array.from({ length: MAX_TOOL_APPS + 5 }, (_, i) => [`app-${i}`, [example]]))
    const keptApps = Object.keys(parseRuntimeSurface({ toolApps: { examples: { "Bad Id": [example], "app-none": [], ...apps } } }).toolApps.examples)
    expect(keptApps).toEqual(Object.keys(apps).slice(0, MAX_TOOL_APPS))
    const atLimit = { ...example, ask: "a".repeat(MAX_APP_EXAMPLE_ASK), title: "t".repeat(MAX_APP_EXAMPLE_TITLE), text: "x".repeat(MAX_APP_EXAMPLE_TEXT) }
    const over = { ...example, ask: "a".repeat(MAX_APP_EXAMPLE_ASK + 1), title: "t".repeat(MAX_APP_EXAMPLE_TITLE + 1), text: "x".repeat(MAX_APP_EXAMPLE_TEXT + 1) }
    expect(parseRuntimeSurface({ toolApps: { examples: { "image-upscale": [atLimit, over, { ...over, title: "Kept" }] } } }).toolApps.examples["image-upscale"]).toEqual([atLimit, example, { ...example, title: "Kept" }])
    expect([MAX_APP_EXAMPLES, MAX_APP_EXAMPLE_ASK, MAX_APP_EXAMPLE_TITLE, MAX_APP_EXAMPLE_TEXT]).toEqual([6, 200, 80, 240])
  })

  it("toolApps.words: by language, then app id; each of the four words kept when it is text, trimmed, not blank and within its limit", () => {
    const words = {
      he: {
        "video-social": { name: "  שינוי צורת סרטון ", tagline: "אותו סרטון: עומד, שוכב או ריבוע" },
        "video-captions": { use: "כתוביות לכל סרטון", get: "", other: "not read", name: 7 },
        "Bad Id": { name: "dropped" },
        "music-video": { name: "   " },
      },
      "pt-BR": { "video-social": { get: "Um vídeo em cada formato" } },
      de: { "image-upscale": "not an object" },
      "": { "image-upscale": { name: "no language" } },
    }
    expect(parseRuntimeSurface({ toolApps: { words } }).toolApps.words).toEqual({
      he: {
        "video-social": { name: "שינוי צורת סרטון", tagline: "אותו סרטון: עומד, שוכב או ריבוע" },
        "video-captions": { use: "כתוביות לכל סרטון" },
      },
      "pt-BR": { "video-social": { get: "Um vídeo em cada formato" } },
    })
    // At the limit kept, past it left out alone (never cut); counted in characters, not code units.
    const atLimit = "ש".repeat(MAX_APP_WORD)
    expect(parseRuntimeSurface({ toolApps: { words: { he: { "image-upscale": { name: atLimit, tagline: "x".repeat(MAX_APP_WORD + 1) } } } } }).toolApps.words).toEqual({ he: { "image-upscale": { name: atLimit } } })
    expect(parseRuntimeSurface({ toolApps: { words: { en: { "image-upscale": { name: "😀".repeat(MAX_APP_WORD) } } } } }).toolApps.words.en?.["image-upscale"]?.name).toHaveLength(MAX_APP_WORD * 2)
    // A "__proto__" key is an ordinary key, never the prototype.
    const proto = JSON.parse('{"__proto__": {"image-upscale": {"name": "x"}}, "en": {"__proto__": {"name": "y"}}}') as unknown
    expect(Object.getPrototypeOf(parseRuntimeSurface({ toolApps: { words: proto } }).toolApps.words)).toBe(Object.prototype)
    for (const bad of [undefined, null, "all", 7, true, []]) expect(parseRuntimeSurface({ toolApps: { words: bad } }).toolApps.words).toEqual({})
    expect([...APP_WORD_FIELDS]).toEqual(["name", "tagline", "use", "get"])
    expect(MAX_APP_WORD).toBe(400)
  })

  it("toolApps.clips: by tile key, each an https address of a clip file; anything else left out alone", () => {
    const clips = {
      "tile:video:createVideo": "https://media.example.com/clips/create.mp4",
      "image-upscale": "https://media.example.com/clips/upscale.WEBM?v=2",
      "video-social": "https://media.example.com/clips/social.mov",
      "video-captions": "https://media.example.com/clips/captions.m4v#t=1",
      "http-clip": "http://media.example.com/clips/a.mp4",
      "site-path": "/brand/clips/a.mp4",
      picture: "https://media.example.com/clips/a.webp",
      "mp4-in-query": "https://media.example.com/clips/a.webp?f=a.mp4",
      credentials: "https://user:secret@media.example.com/clips/a.mp4",
      "not-text": 7,
      [`${"k".repeat(MAX_TILE_CLIP_KEY + 1)}`]: "https://media.example.com/clips/long-key.mp4",
      "long-url": `https://media.example.com/${"a".repeat(MAX_TILE_CLIP_URL)}.mp4`,
    }
    expect(parseRuntimeSurface({ toolApps: { clips } }).toolApps.clips).toEqual({
      "tile:video:createVideo": "https://media.example.com/clips/create.mp4",
      "image-upscale": "https://media.example.com/clips/upscale.WEBM?v=2",
      "video-social": "https://media.example.com/clips/social.mov",
      "video-captions": "https://media.example.com/clips/captions.m4v#t=1",
    })
    expect(isTileClipAddress(`https://m.example.com/${"a".repeat(MAX_TILE_CLIP_URL - 27)}.mp4`)).toBe(true)
    // At most 200; one left out takes no place among them.
    const many = Object.fromEntries(Array.from({ length: MAX_TILE_CLIPS + 5 }, (_, i) => [`tile:image:t${i}`, i === 0 ? "http://x.example.com/a.mp4" : `https://x.example.com/${i}.mp4`]))
    const kept = parseRuntimeSurface({ toolApps: { clips: many } }).toolApps.clips
    expect(Object.keys(kept)).toHaveLength(MAX_TILE_CLIPS)
    expect(kept).not.toHaveProperty("tile:image:t0")
    expect(kept).toHaveProperty("tile:image:t200")
    for (const bad of [undefined, null, "all", 7, true, ["https://x.example.com/a.mp4"]]) expect(parseRuntimeSurface({ toolApps: { clips: bad } }).toolApps.clips).toEqual({})
    expect([MAX_TILE_CLIPS, MAX_TILE_CLIP_KEY, MAX_TILE_CLIP_URL]).toEqual([200, 80, 2048])
  })

  it("worlds.soon keeps known ids once each, and is absent when none is left", () => {
    expect(parseRuntimeSurface({ worlds: { soon: ["music", "bogus", "music", "voice"] } }).worlds).toEqual({ soon: ["music", "voice"] })
    expect(parseRuntimeSurface({ worlds: { soon: ["bogus"] } }).worlds).toEqual({})
    expect(parseRuntimeSurface({ worlds: { soon: "music" } }).worlds).toEqual({})
  })

  it("samples.image: a prompt and a picture a deployment may name; the model, ratio and centre when given; at most 12", () => {
    const good = { prompt: "  a lighthouse at dusk  ", picture: "/brand/samples/lighthouse.webp", model: "model-a", aspectRatio: "16:9", center: true }
    const image = [
      good,
      { prompt: "a fox", picture: "https://media.example.com/fox.png", model: "", aspectRatio: 3, center: "yes" },
      { prompt: "", picture: "/a.png" },
      { prompt: "x".repeat(4001), picture: "/a.png" },
      { prompt: "elsewhere", picture: "//elsewhere.example.com/a.png" },
      { prompt: "plain http", picture: "http://media.example.com/a.png" },
      { prompt: "no picture" },
      "a string",
      null,
    ]
    expect(parseRuntimeSurface({ samples: { image } }).samples.image).toEqual([
      { ...good, prompt: "a lighthouse at dusk" },
      { prompt: "a fox", picture: "https://media.example.com/fox.png" },
    ])
    const many = Array.from({ length: 15 }, (_, i) => ({ prompt: `sample ${i}`, picture: `/s/${i}.png` }))
    expect(parseRuntimeSurface({ samples: { image: many } }).samples.image).toHaveLength(MAX_SURFACE_SAMPLES)
    expect(parseRuntimeSurface({ samples: { image: good } }).samples).toEqual({ image: [], video: [] })
    expect(parseRuntimeSurface({ samples: "all" }).samples).toEqual({ image: [], video: [] })
  })

  it("samples.video: a title, a prompt, a clip and a still; the rest when of its kind; a bad reference is left out alone", () => {
    const good = {
      title: "  The talking suitcase  ",
      prompt: "  a suitcase rolls through a corridor  ",
      video: "/brand/samples/suitcase.mp4",
      picture: "/brand/samples/suitcase.webp",
      original: "https://media.example.com/suitcase.mp4",
      model: "model-a",
      duration: 12,
      aspectRatio: "16:9",
      resolution: "720p",
      references: ["/brand/samples/sheet.webp", "http://media.example.com/plain.png", 7, "https://media.example.com/second.png"],
    }
    const bare = { title: "Bare", prompt: "a clip", video: "https://media.example.com/a.mp4", picture: "/a.webp" }
    const video = [
      good,
      { ...bare, original: "//elsewhere.example.com/a.mp4", model: "", duration: "12", aspectRatio: 3, references: "none" },
      { ...bare, title: "" },
      { ...bare, title: "x".repeat(121) },
      { ...bare, prompt: "x".repeat(MAX_VIDEO_SAMPLE_PROMPT + 1) },
      { ...bare, video: "http://media.example.com/a.mp4" },
      { ...bare, picture: undefined },
      "a string",
      null,
    ]
    expect(parseRuntimeSurface({ samples: { video } }).samples.video).toEqual([
      { ...good, title: "The talking suitcase", prompt: "a suitcase rolls through a corridor", references: ["/brand/samples/sheet.webp", "https://media.example.com/second.png"] },
      bare,
    ])
    expect(parseRuntimeSurface({ samples: { video: [{ ...bare, prompt: "x".repeat(MAX_VIDEO_SAMPLE_PROMPT), duration: 0 }] } }).samples.video).toEqual([{ ...bare, prompt: "x".repeat(MAX_VIDEO_SAMPLE_PROMPT) }])
    const references = Array.from({ length: 20 }, (_, i) => `/r/${i}.png`)
    expect(parseRuntimeSurface({ samples: { video: [{ ...bare, references }] } }).samples.video[0]?.references).toHaveLength(MAX_SAMPLE_REFERENCES)
    const many = Array.from({ length: 15 }, (_, i) => ({ ...bare, title: `clip ${i}` }))
    expect(parseRuntimeSurface({ samples: { video: many } }).samples.video).toHaveLength(MAX_SURFACE_SAMPLES)
  })

  it("ownPictureAddress: a path on the site or an https address, trimmed; nothing else", () => {
    expect(ownPictureAddress(" /brand/a.webp ")).toBe("/brand/a.webp")
    expect(ownPictureAddress("https://media.example.com/a.png")).toBe("https://media.example.com/a.png")
    for (const bad of ["//elsewhere.example.com/a.png", "http://media.example.com/a.png", "brand/a.webp", "data:image/png;base64,AAAA", "https://", "", 7, null, undefined]) {
      expect(ownPictureAddress(bad)).toBeUndefined()
    }
  })

  it("keeps a deployment's values, and derives requireSignIn from SSO-only when it is absent", () => {
    const s = parseRuntimeSurface({
      auth: { methods: ["sso"], ssoLabel: "Continue" },
      brand: { productName: "Acme", platformLinks: false, logo: "/brand/logo.svg" },
      locale: { default: "he", picker: true, offered: ["he", "en"] },
      catalogs: { required: true, factoryPresets: false, images: "own" },
      imports: { links: false },
      header: "white-label",
      worlds: { allow: ["image", "app"], home: "app", order: ["app", "image"] },
    })
    expect(s.auth).toEqual({ methods: ["sso"], ssoLabel: "Continue", requireSignIn: true })
    expect(s.brand).toEqual({ productName: "Acme", platformLinks: false, logo: "/brand/logo.svg" })
    expect(s.locale).toEqual({ default: "he", picker: true, offered: ["he", "en"] })
    expect(s.catalogs).toEqual({ required: true, factoryPresets: false, images: "own" })
    expect(s.imports).toEqual({ links: false })
    expect(s.header).toBe("white-label")
    expect(s.worlds).toEqual({ allow: ["image", "app"], home: "app", order: ["app", "image"] })
  })

  it("never carries the server-only billing keys, even if they were sent", () => {
    const s = parseRuntimeSurface({
      billing: { unitLabel: "units", unitRate: 2000, selfServe: false, payerAccount: "billing@acme.example", defaultAllowanceUnits: 400000, allowances: "enforce" },
    })
    expect(s.billing).toEqual({ costTab: "inherit", sidebarCard: "inherit", selfServe: false, unitLabel: "units", unitRate: 2000 })
    expect(JSON.stringify(s)).not.toMatch(/payerAccount|defaultAllowanceUnits|allowances|billing@acme/)
  })

  it("the unit label and rate come both or neither", () => {
    expect(parseRuntimeSurface({ billing: { unitLabel: "units" } }).billing.unitLabel).toBeUndefined()
    expect(parseRuntimeSurface({ billing: { unitRate: 2000 } }).billing.unitRate).toBeUndefined()
  })

  it("the unit's per-language words ride beside a coherent unit, are dropped without one, and keep text only", () => {
    const unit = { unitLabel: "units", unitRate: 2000 }
    const words = { en: "units", he: "יחידות", "pt-BR": "unidades" }
    expect(parseRuntimeSurface({ billing: { ...unit, unitLabels: words } }).billing.unitLabels).toEqual(words)
    // Nothing to stand beside: a word without a coherent label and rate is no unit.
    expect(parseRuntimeSurface({ billing: { unitLabels: words } }).billing).toEqual(RUNTIME_SURFACE_DEFAULT.billing)
    expect(parseRuntimeSurface({ billing: { unitLabel: "units", unitLabels: words } }).billing).not.toHaveProperty("unitLabels")
    // Only text survives; nothing left, no key. Built from entries: a "__proto__" key stays an ordinary key.
    expect(parseRuntimeSurface({ billing: { ...unit, unitLabels: { en: "units", he: 7, ja: "" } } }).billing.unitLabels).toEqual({ en: "units" })
    expect(parseRuntimeSurface({ billing: { ...unit, unitLabels: "units" } }).billing).not.toHaveProperty("unitLabels")
    const parsed = parseRuntimeSurface({ billing: { ...unit, unitLabels: JSON.parse('{"__proto__": "x", "he": "יחידות"}') } }).billing.unitLabels
    expect(Object.keys(parsed ?? {}).sort()).toEqual(["__proto__", "he"])
  })

  it("surfaceUnitLabel: the viewer's word, else the single label", () => {
    const words = { en: "units", he: "יחידות" }
    expect(surfaceUnitLabel(words, "he", "single")).toBe("יחידות")
    expect(surfaceUnitLabel(words, "ja", "single")).toBe("single")
    expect(surfaceUnitLabel(undefined, "he", "single")).toBe("single")
    expect(surfaceUnitLabel(words, undefined, "single")).toBe("single")
    // Not fooled by an inherited key or a blank word.
    expect(surfaceUnitLabel(words, "__proto__", "single")).toBe("single")
    expect(surfaceUnitLabel(words, "constructor", "single")).toBe("single")
    expect(surfaceUnitLabel({ he: "" }, "he", "single")).toBe("single")
  })

  it("a value it does not know falls to the restrictive side, never to more", () => {
    // A reader older than its platform must not show what a newer value hides.
    expect(parseRuntimeSurface({ catalogs: { images: "reviewed" } }).catalogs.images).toBe("none")
    expect(parseRuntimeSurface({ imports: { links: "no" } }).imports.links).toBe(false)
    expect(parseRuntimeSurface({ imports: "off" }).imports.links).toBe(false)
    expect(parseRuntimeSurface({ header: "minimal" }).header).toBe("white-label")
    expect(parseRuntimeSurface({ worlds: "image" }).worlds).toEqual({ allow: [] })
    expect(parseRuntimeSurface({ worlds: { allow: "image" } }).worlds).toEqual({ allow: [] })
  })

  it("a home the allowlist does not let through is dropped; unknown order ids too", () => {
    expect(parseRuntimeSurface({ worlds: { allow: ["image"], home: "explore" } }).worlds).toEqual({ allow: ["image"] })
    expect(parseRuntimeSurface({ worlds: { home: "nowhere", order: ["bogus"] } }).worlds).toEqual({})
  })

  it("an unsafe logo is dropped and the rest of the brand stays", () => {
    expect(parseRuntimeSurface({ brand: { productName: "Acme", logo: "//evil.example/x.svg" } }).brand).toEqual({ productName: "Acme" })
  })

  it("is idempotent: parsing what it returned changes nothing", () => {
    const once = parseRuntimeSurface({ auth: { methods: ["sso"] }, worlds: { allow: ["image"] }, catalogPolicy: { a: 1 } })
    expect(parseRuntimeSurface(once)).toEqual(once)
  })
})

describe("isSameSitePath — a brand.favicon entry", () => {
  it.each(["/brand/favicon.svg", "/icon.png?v=2", "/favicon.ico"])("accepts %s", (path) => {
    expect(isSameSitePath(path)).toBe(true)
  })

  it.each([
    "https://media.example.com/favicon.svg",
    "//evil.example/favicon.svg",
    "/\\evil.example/favicon.svg",
    "favicon.svg",
    '/brand/"onload="x.svg',
    "/brand/<x>.svg",
    "/brand/'x'.svg",
    "/brand/`x`.svg",
    "/brand/fav icon.svg",
    "",
    7,
    undefined,
  ])("refuses %j", (path) => {
    expect(isSameSitePath(path)).toBe(false)
  })

  it("the brand keeps its same-site icons, each once, and drops the rest", () => {
    expect(parseRuntimeSurface({ brand: { productName: "Example Studio", favicon: ["/brand/a.svg", "https://x.example/b.png", "/brand/a.svg"] } }).brand).toEqual({
      productName: "Example Studio",
      favicon: ["/brand/a.svg"],
    })
    expect(parseRuntimeSurface({ brand: { productName: "Example Studio", favicon: "/brand/a.svg" } }).brand.favicon).toEqual(["/brand/a.svg"])
    expect(parseRuntimeSurface({ brand: { productName: "Example Studio", favicon: ["//x.example/a.svg"] } }).brand).toEqual({ productName: "Example Studio" })
  })
})

describe("UI-string overrides — surface.strings", () => {
  it("names the products that read their own namespace", () => {
    expect([...UI_STRING_PRODUCTS]).toEqual(["flow", "tools", "voice"])
    expect(Object.isFrozen(UI_STRING_PRODUCTS)).toBe(true)
  })

  it("keeps text only, and leaves out a level the parse empties", () => {
    expect(
      parseRuntimeStrings({
        flow: { he: { "credits.allowanceExceeded": "טקסט", "common.cancel": 7 }, en: { "common.cancel": null }, ja: "x" },
        tools: "x",
        voice: {},
      }),
    ).toEqual({ flow: { he: { "credits.allowanceExceeded": "טקסט" } } })
    expect(parseRuntimeStrings(undefined)).toEqual({})
    expect(parseRuntimeStrings([1])).toEqual({})
  })

  it("a __proto__ key stays an ordinary key and changes no prototype", () => {
    const parsed = parseRuntimeStrings(JSON.parse('{"flow":{"__proto__":{"common.cancel":"x"},"en":{"__proto__":"y"}}}'))
    expect(Object.getPrototypeOf(parsed.flow)).toBe(Object.prototype)
    expect(Object.keys(parsed.flow)).toEqual(["__proto__", "en"])
    expect(surfaceStringOverride(parsed, "flow", "en", "__proto__")).toBe("y")
  })

  it("reads one override, and nothing an object inherits", () => {
    const strings = parseRuntimeStrings({ flow: { he: { "credits.allowanceExceeded": "טקסט" } } })
    expect(surfaceStringOverride(strings, "flow", "he", "credits.allowanceExceeded")).toBe("טקסט")
    expect(surfaceStringOverride(strings, "flow", "en", "credits.allowanceExceeded")).toBeUndefined()
    expect(surfaceStringOverride(strings, "flow", "he", "toString")).toBeUndefined()
    expect(surfaceStringOverride(strings, "voice", "he", "credits.allowanceExceeded")).toBeUndefined()
    expect(surfaceStringOverride(undefined, "flow", "he", "credits.allowanceExceeded")).toBeUndefined()
  })

  it("rides parseRuntimeSurface, and a surface that sets none has none", () => {
    expect(parseRuntimeSurface({ strings: { flow: { en: { "common.cancel": "Back out" } } } }).strings).toEqual({ flow: { en: { "common.cancel": "Back out" } } })
    expect(parseRuntimeSurface({ nav: { hide: ["gallery"] } }).strings).toEqual({})
  })
})

describe("the UI-string key manifest", () => {
  it("names one file per product", () => {
    expect(uiStringManifestFile("flow")).toBe("ui-strings-manifest.flow.json")
    expect(uiStringManifestFile("tools")).toBe("ui-strings-manifest.tools.json")
    expect(uiStringManifestFile("voice")).toBe("ui-strings-manifest.voice.json")
  })

  it("reads {name} placeholders only, each once, sorted", () => {
    expect(uiStringPlaceholders("{b} and {a} and {b}")).toEqual(["a", "b"])
    expect(uiStringPlaceholders("no placeholders")).toEqual([])
    expect(uiStringPlaceholders("{image:1} and { spaced } stay text")).toEqual([])
    expect(uiStringPlaceholders("{{now}}")).toEqual(["now"])
  })

  it("keeps every key with visible text and its placeholders, and no text", () => {
    const manifest = buildUiStringManifest("flow", { "a.plain": "Plain", "a.one": "{n} left of {max}", "a.gender": "", "a.gap": " " }, ["en", "he"])
    expect(manifest).toEqual({ product: "flow", locales: ["en", "he"], keys: { "a.plain": [], "a.one": ["max", "n"] } })
    expect(JSON.stringify(manifest)).not.toContain("left of")
  })
})

describe("isLegacyUiHost: the one rule for a host the app's pages move away from", () => {
  it("is a bare host name, lower case, nothing around it", async () => {
    const { isLegacyUiHost } = await import("../runtime-config/contract.js")
    for (const host of ["app.example.com", "next.app.example.com", "localhost"]) expect(isLegacyUiHost(host), host).toBe(true)
    for (const bad of ["app.example.com\n", "https://app.example.com", "app.example.com:443", "app.example.com/", "a.test\tb.test", "App.example.com", "", " app.example.com", 42, null]) {
      expect(isLegacyUiHost(bad), JSON.stringify(bad)).toBe(false)
    }
  })
})
