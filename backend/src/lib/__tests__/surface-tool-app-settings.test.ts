/**
 * The boot check of `toolApps.words` and `toolApps.clips`
 * (lib/surface-tool-app-settings.ts), run by every process that builds the
 * app: every problem refuses the boot, an app, tile or language the build does
 * not know included, and a deployment that sets neither is never checked (no
 * list is read, nothing is rendered). That app.ts acts on it is
 * surface-tool-app-settings-boot.test.ts.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it, expect, afterEach } from "vitest"
import { MAX_APP_WORD, buildUiStringManifest, uiStringManifestFile } from "@nodaro/shared/runtime-config"
import { config } from "../config.js"
import { __resetSurfaceProfileCacheForTests } from "../surface-profile.js"
import { RUNTIME_SURFACE_MAX_BYTES, type RuntimeSurfaceRender } from "../surface-profile-runtime-config.js"
import {
  SHELL_APP_KEYS_FILE,
  readFlowLocales,
  readShellAppKeys,
  readToolsAppIds,
  surfaceSizeProblem,
  toolAppSettingsBootProblems,
  toolAppSettingsProblems,
  type RenderRuntimeSurface,
  type ToolAppKeyLists,
} from "../surface-tool-app-settings.js"

const MEDIA = "https://media.example.com"

/** The header's apps and tiles, as a build carries them (the header package's `app-keys.json`). */
const SHELL = {
  apps: ["video-social", "video-captions", "music-video", "image-upscale"],
  tiles: ["tile:video:createVideo", "video-social", "video-captions", "tile:image:createImage"],
}
/** The tools app's key manifest: one app with its four words, and keys that name no app. */
const TOOLS = buildUiStringManifest(
  "tools",
  {
    "apps.image-relight.name": "Relight",
    "apps.image-relight.tagline": "New light on a photo",
    "apps.image-relight.use": "When the light is wrong",
    "apps.image-relight.get": "The photo, lit again",
    "apps.head.app": "{name} | {brand}",
    "apps.half-made.name": "Only a name",
  },
  ["en", "he"],
)
/** This app's languages, as its build writes them into its own key manifest. */
const PLATFORM = ["en", "de", "es", "he", "ja", "ko", "pt-BR"]
const FLOW = buildUiStringManifest("flow", { "nav.home": "Home" }, PLATFORM)
const LISTS: ToolAppKeyLists = { shell: { keys: SHELL }, tools: { ids: ["image-relight"], locales: ["en", "he"] }, flow: { locales: PLATFORM } }

const WORDS = {
  he: {
    "video-social": { name: "שינוי צורת סרטון", tagline: "אותו סרטון: עומד, שוכב או ריבוע" },
    "video-captions": { use: "כשכל מילה צריכה להיראות על המסך" },
    "music-video": { use: "כשלשיר צריך סרטון" },
  },
}
const CLIPS = { "tile:video:createVideo": `${MEDIA}/clips/create.mp4`, "video-social": `${MEDIA}/clips/social.webm` }

const dirs: string[] = []
/** A build directory holding the lists given (null: that file is not there). */
function buildDir(files: { shell?: unknown; tools?: unknown; flow?: unknown } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "tool-app-settings-"))
  dirs.push(dir)
  const shell = "shell" in files ? files.shell : SHELL
  const tools = "tools" in files ? files.tools : TOOLS
  const flow = "flow" in files ? files.flow : FLOW
  if (shell !== null) writeFileSync(join(dir, SHELL_APP_KEYS_FILE), typeof shell === "string" ? shell : JSON.stringify(shell))
  if (tools !== null) writeFileSync(join(dir, uiStringManifestFile("tools")), JSON.stringify(tools))
  if (flow !== null) writeFileSync(join(dir, uiStringManifestFile("flow")), JSON.stringify(flow))
  return dir
}
/** A render of the surface /config.js carries: `text`, and the bytes it would take with the strings it had to leave out. */
const surface = (text: string, bytesWithStrings?: number): RuntimeSurfaceRender => (bytesWithStrings === undefined ? { text } : { text, bytesWithStrings })
const SMALL_SURFACE: RenderRuntimeSurface = () => surface("{}")
const boot = (toolApps: unknown, dir = buildDir(), render = SMALL_SURFACE) => toolAppSettingsBootProblems({ profile: JSON.stringify({ toolApps }), dir, render })

const originalEdition = config.EDITION
afterEach(() => {
  config.EDITION = originalEdition
  if (process.env.NODARO_SURFACE_PROFILE !== undefined) {
    delete process.env.NODARO_SURFACE_PROFILE
    __resetSurfaceProfileCacheForTests()
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("without toolApps.words and toolApps.clips, the boot is as before", () => {
  const NOT_READ = "/no/such/build"
  const neverRendered: RenderRuntimeSurface = () => {
    throw new Error("the surface was rendered")
  }

  it("nothing is checked, read or rendered", () => {
    for (const profile of [undefined, "", "{}", JSON.stringify({ nav: { hide: ["gallery"] } }), JSON.stringify({ toolApps: { menus: true, pages: true, pictures: { a: `${MEDIA}/a.webp` } } })]) {
      expect(toolAppSettingsBootProblems({ profile, dir: NOT_READ, render: neverRendered })).toEqual([])
    }
  })

  it("a profile that did not load is H8's to refuse, not this check's", () => {
    expect(toolAppSettingsBootProblems({ profile: "{ not json", dir: NOT_READ, render: neverRendered })).toEqual([])
    expect(toolAppSettingsBootProblems({ profile: "@/no/such/profile.json", dir: NOT_READ, render: neverRendered })).toEqual([])
  })

  it("community ignores the profile, and this check with it", () => {
    config.EDITION = "community"
    const bad = JSON.stringify({ toolApps: { words: { he: { "no-such-app": { name: "" } } } } })
    expect(toolAppSettingsBootProblems({ profile: bad, dir: NOT_READ, render: neverRendered })).toEqual([])
  })
})

describe("with them, the boot goes on only when every entry is known and well formed", () => {
  it("words for the header's apps and the tools app's, clips for the header's tiles: no problem", () => {
    expect(boot({ menus: true, pages: true, words: WORDS, clips: CLIPS })).toEqual([])
    expect(boot({ words: { en: { "image-relight": { name: "Light" } } } })).toEqual([])
    expect(boot({ words: { "pt-br": { "video-social": { name: "Formato do vídeo" } } } })).toEqual([])
  })

  it("an app this build does not know refuses the boot, and says which apps it knows", () => {
    expect(boot({ words: { he: { "video-socail": { name: "x" } } } })).toEqual([
      'toolApps.words["he"]["video-socail"]: no app "video-socail" in this build; its apps are video-social, video-captions, music-video, image-upscale, image-relight',
    ])
    // A key that names an app's name alone is not an app.
    expect(boot({ words: { he: { "half-made": { name: "x" } } } })).toHaveLength(1)
  })

  it("an empty word, or any malformed entry, refuses the boot", () => {
    expect(boot({ words: { he: { "video-social": { name: "" } } } })).toEqual(['toolApps.words["he"]["video-social"].name is empty'])
    expect(boot({ words: { he: { "video-social": { name: "שם", get: "   " } } } })).toEqual(['toolApps.words["he"]["video-social"].get is empty'])
    expect(boot({ words: { xx: { "video-social": { name: "x" } } } })).toEqual(['toolApps.words["xx"]: "xx" is not a language id (such as "en", "he" or "pt-BR")'])
    expect(boot({ words: "video-social" })).toHaveLength(1)
  })

  it("a language no page of this build is shown in refuses the boot, and says which languages it has", () => {
    expect(boot({ words: { fr: { "video-social": { name: "Format" } } } })).toEqual([
      'toolApps.words["fr"]: no page of this build is shown in fr; its languages are en, de, es, he, ja, ko, pt-BR',
    ])
  })

  it("the languages are every key manifest's: without this app's, the tools app's languages", () => {
    expect(boot({ words: { de: { "video-social": { name: "Format" } } } }, buildDir({ flow: null }))).toEqual([
      'toolApps.words["de"]: no page of this build is shown in de; its languages are en, he',
    ])
    expect(boot({ words: WORDS }, buildDir({ flow: null }))).toEqual([])
    expect(boot({ words: WORDS }, buildDir({ flow: null, tools: null }))).toEqual(["toolApps.words cannot be checked: the build carries no key manifest to read its languages from"])
  })

  it("a tile the header does not draw refuses the boot, and says which tiles it draws", () => {
    expect(boot({ clips: { "tile:video:nope": `${MEDIA}/a.mp4` } })).toEqual([
      'toolApps.clips["tile:video:nope"]: no tile "tile:video:nope" in this build\'s header; its tiles are tile:video:createVideo, video-social, video-captions, tile:image:createImage',
    ])
    // An app the header knows is not a tile unless the header draws it as one.
    expect(boot({ clips: { "music-video": `${MEDIA}/a.mp4` } })).toHaveLength(1)
  })

  it("a tile key such as __proto__ is a key like any other: refused as a tile the header does not draw, never dropped unseen", () => {
    const clips = JSON.parse(`{ "__proto__": "${MEDIA}/a.mp4" }`) as Record<string, string>
    expect(boot({ clips })).toEqual([`toolApps.clips["__proto__"]: no tile "__proto__" in this build's header; its tiles are ${SHELL.tiles.join(", ")}`])
  })

  it("an address that is not https, or not a clip, refuses the boot", () => {
    expect(boot({ clips: { "video-social": "http://media.example.com/a.mp4" } })).toEqual(['toolApps.clips["video-social"] "http://media.example.com/a.mp4" is not an https address'])
    expect(boot({ clips: { "video-social": `${MEDIA}/a.png` } })).toEqual([`toolApps.clips["video-social"] "${MEDIA}/a.png" is not a clip (a .mp4, .webm, .mov or .m4v file)`])
  })

  it("every problem is listed, not only the first", () => {
    const problems = boot({
      words: { he: { "video-social": { name: "" }, "no-such-app": { name: "x" } } },
      clips: { "tile:video:nope": `${MEDIA}/a.mp4`, "video-social": "http://media.example.com/a.mp4" },
    })
    expect(problems).toHaveLength(4)
  })

  it("a build without the header's list: clips cannot be checked, and words only against the tools app's apps", () => {
    const dir = buildDir({ shell: null })
    const noShell = `the build carries no ${SHELL_APP_KEYS_FILE} (the header's apps and tiles)`
    expect(boot({ clips: CLIPS }, dir)).toEqual([`toolApps.clips cannot be checked: ${noShell}`])
    // An app only the header knows is refused, saying why; the tools app's own still pass.
    expect(boot({ words: { en: { "image-relight": { name: "Light" } } } }, dir)).toEqual([])
    expect(boot({ words: { he: { "video-social": { name: "x" } } } }, dir)).toEqual([
      `toolApps.words["he"]["video-social"]: no app "video-social" in this build (the header's list could not be read: ${noShell}); its apps are image-relight`,
    ])
    expect(boot({ clips: CLIPS }, buildDir({ shell: "{ broken" }))).toEqual([`toolApps.clips cannot be checked: ${SHELL_APP_KEYS_FILE} is not valid JSON`])
    expect(boot({ clips: CLIPS }, buildDir({ shell: { apps: [] } }))).toEqual([`toolApps.clips cannot be checked: ${SHELL_APP_KEYS_FILE} is not { "apps": [...], "tiles": [...] }`])
  })

  it("a build with neither list cannot check words, and refuses them whole", () => {
    const [problem, ...rest] = boot({ words: WORDS }, buildDir({ shell: null, tools: null }))
    expect(rest).toEqual([])
    expect(problem).toMatch(new RegExp(`^toolApps\\.words cannot be checked: the build carries no ${SHELL_APP_KEYS_FILE.replace(".", "\\.")} \\(the header's apps and tiles\\), and the tools app's list could not be read \\(.+\\)$`))
  })

  it("a build without the tools app: the header's apps still pass, an app of the tools app's alone is refused, saying why", () => {
    const dir = buildDir({ tools: null })
    expect(boot({ words: WORDS }, dir)).toEqual([])
    const [problem] = boot({ words: { en: { "image-relight": { name: "Light" } } } }, dir)
    expect(problem).toMatch(/^toolApps\.words\["en"\]\["image-relight"\]: no app "image-relight" in this build \(the tools app's list could not be read: .+\); its apps are video-social, /)
  })
})

describe("/config.js must still carry everything with them", () => {
  it("must fit its limit", () => {
    expect(boot({ words: WORDS }, buildDir(), () => surface("x".repeat(RUNTIME_SURFACE_MAX_BYTES)))).toEqual([])
    expect(boot({ words: WORDS }, buildDir(), () => surface("x".repeat(RUNTIME_SURFACE_MAX_BYTES + 1)))).toEqual([
      `with toolApps.words and toolApps.clips the surface /config.js carries is ${RUNTIME_SURFACE_MAX_BYTES + 1} bytes, over its ${RUNTIME_SURFACE_MAX_BYTES}-byte limit: shorten the words or name fewer clips`,
    ])
    expect(surfaceSizeProblem("ש".repeat(RUNTIME_SURFACE_MAX_BYTES / 2 + 1))).toBeDefined()
  })

  it("must keep the deployment's strings: strings left out only for the words or clips refuse the boot", () => {
    // Rendered as set the strings do not fit; rendered without the words and clips they do.
    const crowded: RenderRuntimeSurface = (shape) => (shape === undefined ? surface("{}", RUNTIME_SURFACE_MAX_BYTES + 10) : surface("{}"))
    expect(boot({ words: WORDS }, buildDir(), crowded)).toEqual([
      `with toolApps.words and toolApps.clips the surface /config.js carries would be ${RUNTIME_SURFACE_MAX_BYTES + 10} bytes with the deployment's strings, over its ${RUNTIME_SURFACE_MAX_BYTES}-byte limit, so every strings override would be left out (without them, they fit): shorten the words, name fewer clips or shorten the strings`,
    ])
  })

  it("strings too large on their own are left out with a warning, as before, and refuse nothing here", () => {
    expect(boot({ words: WORDS }, buildDir(), () => surface("{}", RUNTIME_SURFACE_MAX_BYTES + 10))).toEqual([])
  })
})

describe("/config.js, rendered as it is written", () => {
  const KEYS = Array.from({ length: 50 }, (_, i) => `test.key${i}`)
  const FLOW_WITH_KEYS = buildUiStringManifest("flow", Object.fromEntries(KEYS.map((key) => [key, "x"])), PLATFORM)
  /** About 50 KB of the deployment's own strings: room for them, and not much more. */
  const STRINGS = { flow: { en: Object.fromEntries(KEYS.map((key) => [key, "a".repeat(1000)])) } }
  const LONG = "ש".repeat(MAX_APP_WORD)
  /** Every word of every known app, as long as a word may be, in each language given: about 16 KB a language. */
  const longWords = (languages: readonly string[]) =>
    Object.fromEntries(languages.map((locale) => [locale, Object.fromEntries([...SHELL.apps, "image-relight"].map((id) => [id, { name: LONG, tagline: LONG, use: LONG, get: LONG }]))]))
  const bootAsWritten = (profile: Record<string, unknown>, dir: string) => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify(profile)
    __resetSurfaceProfileCacheForTests()
    return toolAppSettingsBootProblems({ profile: process.env.NODARO_SURFACE_PROFILE, dir })
  }

  it("words that leave no room for the deployment's strings refuse the boot", () => {
    const problems = bootAsWritten({ strings: STRINGS, toolApps: { words: longWords(["en", "de", "es", "he", "ja", "ko"]) } }, buildDir({ flow: FLOW_WITH_KEYS }))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^with toolApps\.words and toolApps\.clips the surface \/config\.js carries would be \d+ bytes with the deployment's strings, over its \d+-byte limit, so every strings override would be left out/)
  })

  it("the same strings beside a few words: the boot goes on", () => {
    expect(bootAsWritten({ strings: STRINGS, toolApps: { words: WORDS } }, buildDir({ flow: FLOW_WITH_KEYS }))).toEqual([])
  })
})

describe("the lists, as a build carries them", () => {
  it("the header's apps and tiles", () => {
    expect(readShellAppKeys(buildDir())).toEqual({ keys: SHELL })
  })

  it("the tools app's apps: each id whose four words its manifest names, with its languages", () => {
    expect(readToolsAppIds(buildDir())).toEqual({ ids: ["image-relight"], locales: ["en", "he"] })
    expect(readToolsAppIds(buildDir({ tools: null }))).toHaveProperty("problem")
  })

  it("this app's languages: its key manifest's", () => {
    expect(readFlowLocales(buildDir())).toEqual({ locales: PLATFORM })
    expect(readFlowLocales(buildDir({ flow: null }))).toHaveProperty("problem")
  })

  it("the pure check reads only what it is handed", () => {
    expect(toolAppSettingsProblems({ words: WORDS, clips: CLIPS }, LISTS)).toEqual([])
    expect(toolAppSettingsProblems(undefined, LISTS)).toEqual([])
    expect(toolAppSettingsProblems("x", LISTS)).toEqual([])
  })
})
