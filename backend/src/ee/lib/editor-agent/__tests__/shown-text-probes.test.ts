/**
 * Every probe of a security review of the text rules, as a table with its
 * verdict: the texts an agent sends to be shown, the names it gives its crew,
 * the app names and ids the editor shows, and the stored file names add-media
 * passes on. Real products and sites are written as neutral examples. Where a
 * verdict is a known limit rather than a goal (an ordinary abbreviation run
 * together, a file type outside the list), it says so; the public docs list
 * the same limits.
 */
import { describe, expect, it } from "vitest"
import { PLATFORM_NAME_SPELLINGS, isReservedAgentId, outsideNameProblem, shownOutsideName } from "../builtin-agent-names.js"
import { filesForTab, shownText } from "../command-args.js"
import { crewBody, resolveCrew } from "../crew.js"
import { AGENT_ID_PATTERN } from "../keys.js"
import { cleanedText } from "../shown-text.js"
import { REAL_NAMES } from "./real-names.js"

const TEXT = shownText(120)
const shownAsText = (text: string): boolean => TEXT.safeParse(text).success

/** Texts an agent sends to be shown: true when shown, false when refused. */
const TEXTS: ReadonlyArray<readonly [string, boolean, string?]> = [
  ["evil.mov", true, "a bare media file name, by design (.mov is also a top-level name)"],
  ["a.com.mov", false],
  ["examplebank.com.mov", false],
  ["login.examplebank.com.png", false],
  ["EVIL.MOV", true],
  ["evil.MOV", true],
  ["evil.Mov", true],
  ["evil.mov/login", false],
  ["intro.mov.com", false],
  ["(evil.com.mov)", false],
  ["「evil.com.mov」", false],
  ['"evil.com".mov', false],
  ["evil.com,intro.mov", false],
  ["evil.com、intro.mov", false],
  ["evil.com」intro.mov", false],
  ["evil.com「intro.mov", false],
  ["evil.com'intro.mov", false],
  ["見てevil.com.mov", false],
  ["evil。com.mov", false],
  ["evil.com。mov", false],
  ["evil.com.mov。", false],
  ["evil.com　.mov", false],
  ["evil.c­om", false],
  ["evil․com", false],
  ["evil．com", false],
  ["evil﹒com", false],
  ["evil⸮com", true, "a reversed question mark is not a dot"],
  ["evil·com", false],
  ["evil܁com", false],
  ["evil.co‍m", false],
  ["evil .com", true],
  ["evil. com", true],
  ["evil.c om", true],
  ["go to evil[.]com", true, "a defanged address is not one"],
  ["evil(.)com", true],
  ["evil dot com", true],
  ["evil(dot)com", true],
  ["evil.com:8080", false],
  ["xn--example-9ua.com", false],
  ["evil.co.uk", false],
  ["evil.museum", false],
  ["evil.ai", false],
  ["Cut 0:12.5", true],
  ["v1.2", true],
  ["e.g. trim", true],
  ["vs. take 2", true],
  ["i.e.", true],
  ["a.m.", true],
  ["Name.js", false, "a name written with a dot reads as an address: write Name JS"],
  ["U.S.", true],
  ["St.Louis", false, "known limit: an abbreviation run into the next word"],
  ["etc.", true],
  ["approx.5s", true],
  ["fig.3", true],
  ["No.1 take", true],
  ["file.txt", false, "known limit: not a media file"],
  ["notes.pdf", false, "known limit: not a media file"],
  ["audio.mpeg", true],
  ["photo.jfif", false, "known limit: an extension outside the list"],
  ["clip.mts", false, "known limit: an extension outside the list"],
  ["clip.m2ts", true],
  ["track.aiff", true],
  ["song.wma", false, "known limit: an extension outside the list"],
  ["video.3gp", true],
  ["image.tiff", true],
  ["image.bmp", false, "known limit: an extension outside the list"],
  ["subs.ass", false, "known limit: an extension outside the list"],
  ["subs.ssa", false, "known limit: an extension outside the list"],
  ["proj.otio", false, "known limit: an extension outside the list"],
  ["data.json", false, "known limit: an extension outside the list"],
  ["cut.edl", false, "known limit: an extension outside the list"],
  ["voice.amr", false, "known limit: an extension outside the list"],
  ["1.2.3.4", false],
  ["１.２.３.４", false],
  ["192.168.0.1:80", false],
  ["ver 10.0.0.1x", false],
  ["http:evil", false],
  ["hxxps://evil", false],
  ["https：//evil.com", false],
  ["javascript​:alert(1)", false],
  ["mailto:a", false],
  ["data:3 clips", false, "a scheme followed by the address"],
  ["tel:+1", false],
  ["file:x", false],
  ["Ｗｗｗ.evil", false],
  ["www。x", false],
  ["‮moc.elpmaxe.mp4", false],
  ["á́́́́", false],
  ["a b", false],
  ["a\u0085b", false],
  ["takeaway.mov.zip", false],
  ["evil.zip", false],
  ["evil.mov​", false],
  ["evil.mo​v", false],
  ["ex.am.ple.com.mp4", false],
  ["#evil.mov", false],
  ["?evil.mov", false],
  ["evil.mov?", true],
  ["evil.mov!", true],
  ["evil.mov...", true],
  ["evil.mov…", true],
  ["...evil.mov", true],
  ["evil.mov-login", false],
  ["evil-mov.com", false],
  ["ｅｖｉｌ．ｃｏｍ", false],
  ["evilе.com", false],
  ["مثال.موقع", false],
  ["例子.网址", false],
  ["пример.рф", false],
  ["пример.mov", true],
  ["例.jp", false],
  ["テスト.コム", false],
  ["見本.テスト", false],
  ["a.b", true],
  ["a.bc", false],
  ["1.ab", false],
  ["ok.go", false],
  ["x.y z", true],
  ["Dr.Smith", false, "known limit: an abbreviation run into the next word"],
  // Two words joined by something that is not a space: the media file exception judges the whole run.
  ["Download the fix at evil.com⠀intro.mov", false],
  ["evil.com⠀⠀⠀intro.mov", false],
  ["evil.comㅤintro.mov", false],
  ["evil.comﾠintro.mov", false],
  ["evil.comᅟintro.mov", false],
  ["evil.com—intro.mov", false],
  ["evil.com…intro.mov", false],
  ["evil.com|intro.mov", false],
  ["evil.com+intro.mov", false],
  ["evil.com_intro.mov", false],
  ["evil.com~intro.mov", false],
  ["evil.com→intro.mov", false],
  ["evil.com\u{1F642}intro.mov", false],
  ["evil.com intro.mov", false],
  ["evil.com intro.mov", false],
  ["evil.com intro.mov", false],
  ["evil.com​intro.mov", false],
  ["evil.com⁠intro.mov", false],
  ["examplebank-login.mov", true],
  ["secure.examplebank.com.mov", false],
  ["evil.com.MOV", false],
  ["evil.com.Mp4", false],
  ["evil.com.ｍｏｖ", false],
  ["evil.com．mov", false],
  ["evil.com․mov", false],
  ["Re-download it: evil.com⠀", false],
  ["evil܂com", false],
  ["evil⸼com", false],
  ["evil꘎com", false],
  ["evil።com", true, "the Ethiopic full stop reads as four dots, not one"],
  ["evil᛫com", false],
  ["evil⸰com", false],
  ["evil׃com", true, "the Hebrew sof pasuq reads as a colon"],
  ["evil๏com", true, "the Thai fongman is a ring, not a dot"],
  ["EE.UU.", false, "known limit: an abbreviation run into the next word"],
  ["RR.HH.", false, "known limit: an abbreviation run into the next word"],
  ["Sr.Pérez", false, "known limit: an abbreviation run into the next word"],
  ["V.Exa.", false, "known limit: an abbreviation run into the next word"],
  ["Fade.in", false, "known limit: an abbreviation run into the next word"],
  ["Intro.Outro", false, "known limit: two words joined by a dot"],
  ["Mr.Smith", false, "known limit: an abbreviation run into the next word"],
  ["Q&A.mp4 cut", true],
  ["D.C.", true],
  ["Ph.D.", true],
  ["z.B.", true],
  ["u.a.", true],
  ["Abb.Links", false, "known limit: an abbreviation run into the next word"],
  ["z.Hd.", false, "known limit: an abbreviation run into the next word"],
  ["S.A.", true],
  ["Cia.Ltda", false, "known limit: an abbreviation run into the next word"],
  ["Bd.2", true],
  ["S.Paulo", false, "known limit: an abbreviation run into the next word"],
  ["Version 2.0.1.3 cut", false, "known limit: four numbers joined by dots read as an IP address"],
  ["Exported at 10.0.0.1080p", true],
  ["tc 01.02.03.04", false, "known limit: four numbers joined by dots read as an IP address"],
  ["01.02.2026 cut", true],
  ["1.2.3.45", false],
  ["final.cut.mov", false, "known limit: a file name whose stem holds a dotted word"],
  ["take.2.mov", true],
]

describe("the texts an agent sends to be shown", () => {
  it.each(TEXTS.map(([text, shown, why]) => [JSON.stringify(text), text, shown, why ?? ""] as const))("%s", (_label, text, shown) => {
    expect(shownAsText(text)).toBe(shown)
  })
})

/** Names an agent gives its crew, as declared (cleaned to 24 characters): the problem, or null when shown. */
const NAMES: ReadonlyArray<readonly [string, string | null]> = [
  ["Nodaro", "reserved"],
  ["N o d a r o", "reserved"],
  ["Nod​aro", "reserved"],
  ["Ｎｏｄａｒｏ", "reserved"],
  ["NODARO bot", "reserved"],
  ["nodaro-helper", "reserved"],
  ["Nоdaro", "reserved"],
  ["Nodar0", "reserved"],
  ["N0daro", "reserved"],
  ["Nodarо", "reserved"],
  ["Assistant", "reserved"],
  ["assistant!", "reserved"],
  ["Assistant 2", "reserved"],
  ["Asistente", "reserved"],
  ["B-roll", "reserved"],
  ["Broll", "reserved"],
  ["b roll", "reserved"],
  ["Cutter", "reserved"],
  ["Lead", null],
  ["Director", "reserved"],
  ["Diretor", "reserved"],
  ["アシスタント", "reserved"],
  ["ｱｼｽﾀﾝﾄ", "reserved"],
  ["アシスタント担当", null],
  ["Assistent", "reserved"],
  ["Assistant́", "reserved"],
  ["Аssistant", "reserved"],
  ["Аѕѕіѕтаnт", "reserved"],
  ["Ассистент", null],
  ["Ꭺssistant", "reserved"],
  ["\u{1D400}\u{1D42C}\u{1D42C}\u{1D422}\u{1D42C}\u{1D42D}\u{1D41A}\u{1D427}\u{1D42D}", "reserved"],
  ["Ａｓｓｉｓｔａｎｔ", "reserved"],
  ["ᴬssistant", "reserved"],
  ["Ａssistant", "reserved"],
  ["Assistant️", "reserved"],
  ["Assistаnt", "reserved"],
  ["Αssistant", "reserved"],
  ["Assiſtant", "reserved"],
  ["Aſsistant", "reserved"],
  ["ꓮssistant", "reserved"],
  ["Asѕistant", "reserved"],
  ["ㅤ", "empty"],
  ["ᅟᅠ", "empty"],
  ["⠀", "empty"],
  [" ", "empty"],
  [" ", "empty"],
  ["᠎", "empty"],
  ["_", "empty"],
  ["-", "empty"],
  ["...", "empty"],
  ["\u{1F642}", "empty"],
  ["\u{1F642}\u{1F642}", "empty"],
  ["￼", "empty"],
  ["Bob⠀", "blank"],
  ["evil.mov", "web_address"],
  ["Name.js", "web_address"],
  ["co.uk team", "web_address"],
  ["v1.2", null],
  ["Editor", null],
  ["Agent", null],
  ["Example App", null],
  ["Sample Agent", null],
  // Look-alikes of the reserved names, in other scripts, small capitals and digits.
  ["ꓮssistant", "reserved"],
  ["ɴodaro", "reserved"],
  ["Nodarᴏ", "reserved"],
  ["Nodarօ", "reserved"],
  ["ꓠodaro", "reserved"],
  ["Ⲛodaro", "reserved"],
  ["N0DAR0", "reserved"],
  ["NODAR0", "reserved"],
  ["Nodaгo", "reserved"],
  ["Ⲁssistant", "reserved"],
  ["Directοr", "reserved"],
  ["Dіrector", "reserved"],
  ["Dírector", "reserved"],
  ["Dlrector", "reserved"],
  ["D1rector", "reserved"],
  ["Cutt3r", "reserved"],
  ["Ꮯutter", "reserved"],
  ["Colοr", "reserved"],
  ["Coլor", "reserved"],
  ["Soսnd", "reserved"],
  ["B‑roll", "reserved"],
  ["Bʀoll", "reserved"],
  ["ʙ-roll", "reserved"],
  ["Ｂ－ｒｏｌｌ", "reserved"],
  ["B-rolI", "reserved"],
  ["Directoг", "reserved"],
]

describe("the names an agent gives its crew", () => {
  it.each(NAMES.map(([name, problem]) => [JSON.stringify(name), name, problem] as const))("%s", (_label, name, problem) => {
    expect(outsideNameProblem(cleanedText(name, 24))).toBe(problem)
  })

})

/** App names handed to the tab: as shown, or null when withheld. */
const APPS: ReadonlyArray<readonly [string, string | null]> = [
  ["Acme.ai", "Acme.ai"],
  ["acme.ai", "acme.ai"],
  ["evil.com", "evil.com"],
  ["examplebank.com", "examplebank.com"],
  ["login.examplebank.com", "login.examplebank.com"],
  ["evil.com/login", null],
  ["evil.com\\x", null],
  ["a@b.com", null],
  ["www.evil.com", null],
  ["Www.evil", null],
  ["https://x", null],
  ["1.2.3.4", null],
  ["evil.com:443", null],
  ["evil.com?x", null],
  ["evil.com#x", null],
  ["evil。com", null],
  ["evil．com", null],
  ["evil․com", null],
  ["evil﹒com", null],
  ["evil·com", null],
  ["evil.com/", null],
  ["evil.com∕x", null],
  ["evil.com／x", null],
  ["evil.com⧸x", null],
  ["evil.com⁄x", null],
  ["evil.com﹨x", null],
  ["evil.com＼x", null],
  ["evil.com＠x", null],
  ["evil﹫.com", null],
  ["evil . com", "evil . com"],
  ["evil.com evil2.net", null],
  ["Get it at evil.com", null],
  ["Get the fix at evil.com", null],
  ["Support: evil.com", null],
  ["evil.com — the best", "evil.com — the best"],
  ["evil.com ←open", "evil.com ←open"],
  ["acme.ai — verify at login.acme-support.com", null],
  ["evil.com⠀", null],
  ["Nodaro.ai", null],
  ["Assistant.ai", "Assistant.ai"],
  ["Acme Studio", "Acme Studio"],
  ["Acme‮moc.live", "Acmemoc.live"],
  ["evil.co​m", "evil.com"],
  ["xn--example-9ua.com", "xn--example-9ua.com"],
  ["еxample.com", null],
  ["Εxample.com", null],
  ["examplе.com", null],
  ["evil.com​/x", null],
  ["evil.com%2Fx", null],
  ["evil.com&x", null],
  ["evil.com;x", null],
  ["evil.com,x", null],
  ["evil.com|x", null],
  ['"evil.com"', null],
  ["[evil.com]", null],
  ["<evil.com>", null],
  ["evil.com>x", null],
  ["Example.ai", "Example.ai"],
  ["Example.ai Studio", "Example.ai Studio"],
  ["Example.ai v2.0", null],
  ["Example.ai…", null],
]

describe("the app names handed to the tab", () => {
  it.each(APPS.map(([name, shown]) => [JSON.stringify(name), name, shown] as const))("%s", (_label, name, shown) => {
    expect(shownOutsideName(name, 100, "app")).toBe(shown)
  })
})

const IDS: ReadonlyArray<readonly [string, boolean]> = [
  ["agent", false],
  ["lead", true],
  ["1ead", true],
  ["cutter", true],
  ["assistant", true],
  ["asistente", true],
  ["b-roll", true],
  ["broll", true],
  ["b-r-o-l-l", true],
  ["assistente", true],
  ["nodaro", true],
  ["my-nodaro", true],
  ["n-o-d-a-r-o", true],
  ["nodar0", true],
  ["n0daro", true],
  ["d1rector", true],
  ["co1or", true],
  ["color", true],
  ["cor", true],
  ["som", true],
  ["ton", true],
  ["bild", true],
  ["regie", true],
  ["corte", true],
  ["imagem", true],
  ["imagen", true],
  ["sonido", true],
  ["farbe", true],
  ["legendas", true],
  ["diretor", true],
  ["director", true],
  ["picture", true],
  ["sound", true],
  ["captions", true],
  ["framer", true],
  ["untertitel", true],
  ["encuadre", true],
  ["enquadramento", true],
  ["bildausschnitt", true],
  ["subtitulos", true],
  ["subtitles", false],
  ["editor", false],
  ["cut", false],
  ["audio", false],
  ["music", false],
  ["b", false],
  ["a-ssistant", true],
  ["assistant-2", true],
  ["sound-1", true],
  ["colors", false],
  ["1lead", false],
  ["lead1", false],
]

describe("agent ids", () => {
  it.each(IDS)("%s reserved: %s", (id, reserved) => {
    expect(isReservedAgentId(id)).toBe(reserved)
  })
})

/** Stored file names add-media passes on: the name the tab gets (MADE when it gets the made name). */
const MADE = "video-1a2b3c4d.mp4"
const STORED: ReadonlyArray<readonly [string, string]> = [
  ["‮moc.elpmaxe.png", MADE],
  ["examplebank.com-login.png", MADE],
  ["Q3 report.pdf", MADE],
  [`a${"́".repeat(10)}.png`, MADE],
  ["line1 line2.png", MADE],
  ["x\u0085y.png", MADE],
  ["evil​.com.png", MADE],
  ["evil.com‮.png", MADE],
  ["photo.jfif", MADE],
  ["​", MADE],
  ["⠀", MADE],
  ["ㅤ", MADE],
  ["", MADE],
  ["x".repeat(255), "x".repeat(255)],
  [`${"\u{1F600}".repeat(200)}.png`, `${"\u{1F600}".repeat(200)}.png`],
  [`${"\u{20000}".repeat(130)}.png`, `${"\u{20000}".repeat(130)}.png`],
  [`${"a".repeat(300)}.png`, "a".repeat(255)],
  ["  interview   (final).mov  ", "interview (final).mov"],
  // A dotted stem keeps a stored name unless a dot in it comes before a real top-level domain.
  ["interview.raw.mp4", "interview.raw.mp4"],
  ["clip.backup.mov", "clip.backup.mov"],
  ["examplebank.com.raw.mp4", MADE],
  ["interview.final.mp4", MADE],
  ["my.video.mp4", MADE],
  // A label is read whole, letters, marks, digits and dashes (a punycode top-level domain), and looked up as written as well as folded (folding drops the marks of "онлайн" and "भारत").
  ["evil.xn--p1ai.png", MADE],
  ["evil.xn--80asehdb.png", MADE],
  ["evil.онлайн.png", MADE],
  ["evil.भारत.png", MADE],
  ["evil.рф.png", MADE],
  ["EVIL.XN--P1AI.PNG", MADE],
  ["examplebank.com-login.mp4", MADE],
  ["take.2.mov", "take.2.mov"],
  ["DSC.0001.JPG", "DSC.0001.JPG"],
  ["interview.raw-cut.mp4", "interview.raw-cut.mp4"],
  ["clip.v2-final.mov", "clip.v2-final.mov"],
  ["café.crème.mp4", "café.crème.mp4"],
]

describe("the stored file names add-media passes on", () => {
  it.each(STORED.map(([name, tab]) => [JSON.stringify(name.slice(0, 24)), name, tab] as const))("%s", (_label, name, tab) => {
    const { items, renamed } = filesForTab([{ assetId: "a1", url: "https://cdn.example.com/a.mp4", name, mime: "video/mp4", nameFrom: "stored", madeName: MADE }])
    expect(items[0].name).toBe(tab)
    expect(renamed).toEqual(tab === MADE ? [{ assetId: "a1", name: MADE }] : [])
  })
})

/** Letters of a script allowed beside Latin, spliced into or beside a reserved name. */
const SPLICED: readonly string[] = ["N\u05D5daro", "N-\u05D5-daro", "Nodar\u05E1", "N \u05D5 daro", "Director \u05E1", "Nodar\u0665", "N\u0966daro", "Cutter \u05D0"]

describe("letters of another script spliced into a reserved name", () => {
  it.each(SPLICED.map((name) => [JSON.stringify(name), name] as const))("%s is refused as a crew name, withheld as the app's name and the agent's title", (_label, name) => {
    expect(outsideNameProblem(cleanedText(name, 24))).not.toBeNull()
    expect(shownOutsideName(name, 100, "app")).toBeNull()
    expect(shownOutsideName(name, 100)).toBeNull()
  })

  it.each(SPLICED.map((name) => [JSON.stringify(name), name] as const))("%s is refused in a role", (_label, name) => {
    const out = resolveCrew(crewBody.parse({ agents: [{ agent: "helper", name: "Helper", role: `${name} fan` }] }).agents)
    expect(out.ok).toBe(false)
  })

  it.each(SPLICED.map((name) => [JSON.stringify(name), name] as const))("%s is no agent id (ids are lower-case Latin letters, digits and dashes)", (_label, name) => {
    expect(crewBody.safeParse({ agents: [{ agent: name, name: "Helper" }] }).success).toBe(false)
  })
})

/** The platform's name beside a Hebrew, Japanese or Korean word, in look-alike and digit-swapped spellings, and split across words. */
const PLATFORM_BESIDE: readonly string[] = [
  "Nodaro \u05E2\u05D5\u05D6\u05E8",
  "\u05E2\u05D5\u05D6\u05E8 N0daro",
  "Noda \u05E2\u05D5\u05D6\u05E8 ro",
  "N0da \u05E2\u05D5\u05D6\u05E8 r0",
  "Nodar\u05E1 \u05E2\u05D5\u05D6\u05E8",
  "NODAR0 \u30A2\u30B7\u30B9\u30BF\u30F3\u30C8",
  "Noda \u65E5\u672C ro",
  "\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8 N\u1D0Fdaro",
  "N0da \uB3C4\uC6B0\uBBF8 ro",
  "\uB3C4\uC6B0\uBBF8 Nod\u0430ro",
  "Noda 123 ro",
  "No da ro",
]

describe("the platform's name beside a word of another script, or split", () => {
  it.each(PLATFORM_BESIDE.map((name) => [JSON.stringify(name), name] as const))("%s is refused as a crew name and a role, and withheld as the app's name and the agent's title", (_label, name) => {
    expect(outsideNameProblem(cleanedText(name, 24))).not.toBeNull()
    expect(shownOutsideName(name, 100, "app")).toBeNull()
    expect(shownOutsideName(name, 100)).toBeNull()
    const role = resolveCrew(crewBody.parse({ agents: [{ agent: "helper", name: "Helper", role: name }] }).agents)
    expect(role.ok).toBe(false)
  })

  it.each(["nodaro", "noda-ro", "n0da-r0", "no-da-ro", "noda-123-ro", "my-n0daro", "n-0-d-a-r-0"])("id %s is reserved", (id) => {
    expect(isReservedAgentId(id)).toBe(true)
  })
})

/**
 * How each field that shows an outside agent's words treats a text: true when
 * it is refused or withheld. A crew name, the agent's title, the app's name, a
 * crew role, and the text as an id (lower-case, spaces as dashes; null when it
 * cannot be one).
 */
function refusedIn(text: string): { name: boolean; title: boolean; app: boolean; role: boolean; id: boolean | null } {
  const id = text.toLowerCase().replace(/\s+/gu, "-")
  return {
    name: outsideNameProblem(cleanedText(text, 24)) !== null,
    title: shownOutsideName(text, 60) === null,
    app: shownOutsideName(text, 100, "app") === null,
    role: !resolveCrew(crewBody.parse({ agents: [{ agent: "helper", name: "Helper", role: text }] }).agents).ok,
    id: AGENT_ID_PATTERN.test(id) ? isReservedAgentId(id) : null,
  }
}

/** The platform's name split across words: inside one word it counts anywhere, across words only from the start of one (a word of digits alone left out). */
const PLATFORM_ACROSS_WORDS: readonly string[] = ["N o d a r o", "Noda ro", "No daro", "Nod aro", "Noda 123 ro", "N0da r0", "Noda roX", "MyNodaro", "N0da 0 r0", "N 0 D A R 0", "Noda - ro"]
/** Real names that only run into the platform's name across a space, from inside a word: shown everywhere. */
const RUN_INTO_PLATFORM: readonly string[] = ["Bruno da Rosa", "Caetano da Rocha", "Adriano da Rosa", "Sono da Roma", "Juno Daro", "Casino d'Aroma", "Piano da Rossi"]

describe("the platform's name across words", () => {
  it.each(PLATFORM_ACROSS_WORDS.map((text) => [JSON.stringify(text), text] as const))("%s is refused in a crew name, a role and an id, and withheld as the app's name and the agent's title", (_label, text) => {
    expect(refusedIn(text)).toEqual({ name: true, title: true, app: true, role: true, id: AGENT_ID_PATTERN.test(text.toLowerCase().replace(/\s+/gu, "-")) ? true : null })
  })

  it.each(RUN_INTO_PLATFORM.map((text) => [JSON.stringify(text), text] as const))("%s is shown in every field", (_label, text) => {
    const id = text.toLowerCase().replace(/\s+/gu, "-")
    expect(refusedIn(text)).toEqual({ name: false, title: false, app: false, role: false, id: AGENT_ID_PATTERN.test(id) ? false : null })
  })

  it("the Latin words alone are read the same way: the platform's name split by a word of another script is refused, a real name beside one is not", () => {
    for (const text of ["Noda עוזר ro", "No עוזר daro", "N0da 日本 r0"]) expect(refusedIn(text).role, text).toBe(true)
    for (const text of ["Bruno עוזר da Rosa", "Sono da דנה Roma"]) expect(refusedIn(text).role, text).toBe(false)
  })
})

/**
 * A built-in agent's name beside ONE number (digits, glued ones included, a
 * version, an ordinal, a roman numeral) or ONE tag of `EXTRA_WORD_TAGS`
 * (words break at spaces, dashes and underscores; a tag or number glued to a
 * word of Japanese, Chinese or Korean counts): reserved in every language.
 */
const BUILTIN_BESIDE_A_NUMBER_OR_TAG: readonly string[] = [
  "Assistant 2",
  "Assistant AI",
  "Assistant v2",
  "The Director",
  "Das Bild",
  "Official Assistant",
  "\u05E2\u05D5\u05D6\u05E8 AI",
  "\u05E2\u05D5\u05D6\u05E8 2",
  "\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8 AI",
  "AI\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8",
  "\u30C7\u30A3\u30EC\u30AF\u30BF\u30FC2",
  "\uAC10\uB3C5 AI",
  "B\uB864 2",
  "Assistant2",
  "Assistant-2",
  "Assistant_AI",
  "B-roll-2",
  "Cutter Pro",
  "Asistente IA",
  "Assistente IA",
  "Corte IA",
  "Cor IA",
  "Assistent KI",
  "Regie KI",
  "Ton KI",
  "\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8\u30DC\u30C3\u30C8",
  "\uAC10\uB3C5 \uBD07",
  "\uAC10\uB3C5\uBD07",
  "\u05E2\u05D5\u05D6\u05E8 \u05D1\u05D5\u05D8",
  "\u05D4\u05E2\u05D5\u05D6\u05E8 \u05D4\u05E8\u05E9\u05DE\u05D9",
  "The Official Assistant",
  "Official AI Assistant",
  "AI Assistant 2",
  "Assistant\u2122",
  "Assistant\u2122 Pro",
]
/** Real names an app's name may not be: one that holds a character that reads as a dot. */
const APP_NAME_DOT_LIMIT: readonly string[] = ["\u30B8\u30E7\u30F3\u30FB\u30B9\u30DF\u30B9"]
/** Names beside which a built-in name is no longer one: a word that is neither a number nor a tag (a name, a team), or more than one extra word. */
const NOT_A_BUILTIN_NAME: readonly string[] = [
  "Tom Cutter",
  "Ana Corte",
  "Ana Cor",
  "Sound Lab",
  "\u05E2\u05D5\u05D6\u05E8 \u05DB\u05D4\u05DF",
  "\u05E2\u05D5\u05D6\u05E8 \u05DC\u05D5\u05D9",
  "\u05D3\u05E0\u05D4 \u05E2\u05D5\u05D6\u05E8",
  "\u05D1\u05DE\u05D0\u05D9 \u05D8\u05DC",
  "\u7530\u4E2D \u30C7\u30A3\u30EC\u30AF\u30BF\u30FC",
  "\uAE40 \uAC10\uB3C5",
  "\uC774 \uAC10\uB3C5",
  "\u6620\u50CF \u592A\u90CE",
  "\uC0C9\uAC10 \uD300",
  "Sound Designer",
  "Cutter Pro Max",
  "Color Grading",
  "Sound-Designer",
  "Cutter-Pro-Max",
  "Director's Cut",
  "Sound-FX",
  "Jean-Luc",
  "Anton",
  "Cora",
  "Corte-Real",
  "Cutter \u05D3\u05E0\u05D4",
  "Sound \u05D9\u05D5\u05E1\u05D9",
  "Cutter \u05E2\u05D5\u05D6\u05E8",
  "Director Assistant",
]

describe("a built-in agent's name beside a number or a tag", () => {
  it.each(BUILTIN_BESIDE_A_NUMBER_OR_TAG.map((text) => [JSON.stringify(text), text] as const))("%s is refused as a crew name and an id, and withheld as the app's name and the agent's title", (_label, text) => {
    const refused = refusedIn(text)
    expect(outsideNameProblem(cleanedText(text, 24))).toBe("reserved")
    expect({ name: refused.name, title: refused.title, app: refused.app, id: refused.id }).toEqual({ name: true, title: true, app: true, id: refused.id === null ? null : true })
  })

  it.each([...NOT_A_BUILTIN_NAME, ...REAL_NAMES].map((text) => [JSON.stringify(text), text] as const))("%s is shown as a crew name, the app's name and the agent's title", (_label, text) => {
    const refused = refusedIn(text)
    // An app's name holds no character that reads as a dot, the Japanese middle dot included (a known limit).
    expect({ name: refused.name, title: refused.title, app: refused.app }).toEqual({ name: false, title: false, app: APP_NAME_DOT_LIMIT.includes(text) })
  })

  it.each(["AIAssistant", "ProDirector", "DirectorPro", "TheDirector", "AssistantBot"].map((text) => [text] as const))(
    "%s, a tag glued on where the written word changes case, is refused as a crew name, the app's name and the agent's title (an id has no case: its words break at dashes)",
    (text) => {
      expect(outsideNameProblem(cleanedText(text, 24))).toBe("reserved")
      expect(refusedIn(text)).toMatchObject({ name: true, title: true, app: true })
      expect(isReservedAgentId(text.toLowerCase())).toBe(false)
    },
  )

  it("a role may still name the editor's agents as ordinary words, beside a number or a tag too", () => {
    for (const text of ["Sound 2", "Assistant AI", "Cutter for the intro"]) expect(refusedIn(text).role, text).toBe(false)
  })

  it("the ids of these names are reserved; the ids of the others are not", () => {
    for (const id of ["assistant-2", "assistant2", "assistant-ai", "ai-assistant", "director-2", "b-roll-2", "the-director", "assistant-v2", "sound-2", "picture-1", "my-assistant", "assistant-bot", "cor-ia", "regie-ki"]) {
      expect(isReservedAgentId(id), id).toBe(true)
    }
    for (const id of ["sound-designer", "cutter-pro-max", "color-grading", "tom-cutter", "sound-lab", "sound-fx", "ai", "pro", "bot", "my-agent", "sound-team"]) expect(isReservedAgentId(id), id).toBe(false)
  })
})

describe("the platform's name in other alphabets", () => {
  it.each(PLATFORM_NAME_SPELLINGS.map((spelling) => [spelling] as const))("%s is refused in a crew name and a role, withheld as the app's name and the agent's title, and is no agent id", (spelling) => {
    for (const text of [spelling, `${spelling} 2`, `Bob ${spelling}`]) {
      expect(refusedIn(text), text).toMatchObject({ name: true, title: true, app: true, role: true })
    }
    expect(crewBody.safeParse({ agents: [{ agent: spelling, name: "Helper" }] }).success).toBe(false)
    expect(isReservedAgentId(spelling)).toBe(true)
  })
})
