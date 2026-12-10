// The names and texts an agent or an outside app shows the person: cleaned, folded and checked one way everywhere.
import { describe, expect, it } from "vitest"
import { outsideNameProblem, shownOutsideName } from "../builtin-agent-names.js"
import { EXTENSION_MIME, getExtensionFromMime } from "../../../../utils/file-validation.js"
import {
  MARKS_PER_CHARACTER_MAX,
  MEDIA_FILE_EXTENSIONS,
  cleanedText,
  foldedName,
  hasBlankLetter,
  hasMarkPile,
  hasVisibleText,
  hasWebAddress,
  hasWebAddressInAppName,
  hasWebAddressInText,
} from "../shown-text.js"
import { mixesScripts } from "../name-scripts.js"
import { REAL_NAMES } from "./real-names.js"
import { shownText } from "../command-args.js"

/** A name as a crew declaration cleans it: at most 24 characters. */
const asDeclared = (raw: string) => cleanedText(raw, 24)

/** Each a way to write a reserved name (the platform's, a built-in agent's) that the eye reads as that name. */
const READS_AS_RESERVED: Record<string, string> = {
  "plain Nodaro": "Nodaro",
  "full-width": "Ｎｏｄａｒｏ",
  "mathematical bold": "\u{1D40D}\u{1D428}\u{1D41D}\u{1D41A}\u{1D42B}\u{1D428}",
  "zero-width space inside": "Nod​aro",
  "right-to-left override": "‮Nodaro",
  spaced: "N o d a r o",
  "trailing dot": "Nodaro.",
  "grapheme joiner U+034F inside": "Nod͏aro",
  "variation selector U+FE0F at the end": "Nodaro️",
  "variation selector U+FE00 inside": "Nod︀aro",
  "Mongolian variation selector U+180B": "Nodaro᠋",
  "combining acute": "Nódaro",
  "precomposed accent": "Nódaro",
  "Cyrillic o": "N\u043Edaro",
  "Greek capital Nu": "\u039Dodaro",
  "Director with U+FE0F": "Director️",
  "Assistant with U+034F": "Assis͏tant",
  "Nodaro with another word": "Nodaro AI",
  "Nodaro inside a word": "MyNodaroBot",
  "Nodaro, accented, inside": "the nódaro team",
}

describe("names an outside agent or app gives", () => {
  it("every way to write a reserved name that reads as it is reserved", () => {
    for (const [label, raw] of Object.entries(READS_AS_RESERVED)) expect(outsideNameProblem(asDeclared(raw)), label).toBe("reserved")
  })

  it("a name mixing scripts is refused, whatever it spells: look-alike letters are how a name passes for another", () => {
    for (const raw of ["Rеsearcher", "Νοra Helper", "Bot Иван", "μTrim", "Ꭺlex"]) {
      expect(outsideNameProblem(asDeclared(raw)), raw).toBe("mixed_scripts")
    }
    expect(mixesScripts("Иван")).toBe(false)
    expect(mixesScripts("B ロール")).toBe(false)
  })

  it("a name that would render blank is refused, and so is a letter drawn as nothing", () => {
    for (const raw of ["️", "ㅤ", "​​", "ᅟᅠ"]) expect(asDeclared(raw), JSON.stringify(raw)).toBe("")
    for (const raw of ["⠀", "★★", "..."]) expect(outsideNameProblem(asDeclared(raw)), raw).toBe("empty")
    for (const raw of ["Bob\u2800", "\u2800Bob"]) expect(outsideNameProblem(asDeclared(raw)), raw).toBe("blank")
    for (const raw of ["\u115F", "\u1160", "\u3164", "\uFFA0", "\u2800"]) expect(hasBlankLetter(`a${raw}b`), JSON.stringify(raw)).toBe(true)
    expect(hasBlankLetter("한국어 도우미")).toBe(false)
  })

  it("real names in the editor's languages pass, exactly as written", () => {
    for (const name of REAL_NAMES) {
      expect(asDeclared(name), name).toBe(name)
      expect(outsideNameProblem(name), name).toBeNull()
    }
  })

  it("characters that are never drawn are dropped, not turned into spaces; other unprintable ones become one space", () => {
    expect(asDeclared("Re‮searcher​")).toBe("Researcher")
    expect(asDeclared("Sound\u0007 \tTeam\n")).toBe("Sound Team")
    expect(asDeclared("x".repeat(30))).toHaveLength(24)
    // Cut by character, never inside one.
    expect(asDeclared("\u{1F3AC}".repeat(30))).toBe("\u{1F3AC}".repeat(24))
  })

  it("one folded form: compatibility forms, accents, invisible characters, case, spaces and punctuation are one name", () => {
    expect(foldedName("Ｂ-Ｒｏｌｌ")).toBe("broll")
    expect(foldedName("  Sóund​ ")).toBe("sound")
    expect(foldedName("İstanbul")).toBe("istanbul")
    expect(foldedName("שָׁלוֹם")).toBe("שלום")
    expect(foldedName("한국어")).toBe("한국어")
  })

  it("an app name or agent title that cannot be shown as it is is withheld; one that can is cleaned", () => {
    expect(shownOutsideName("Example App", 100)).toBe("Example App")
    expect(shownOutsideName("Exam\u200Bple App\uFE0F", 100)).toBe("Example App")
    expect(shownOutsideName("\u202ESample Agent\u0007", 100)).toBe("Sample Agent")
    expect(shownOutsideName("x".repeat(120), 100)).toHaveLength(100)
    for (const raw of ["Nodaro Helper", "Assistant", "Regie", "Nоdaro", "evil.com", "Example.ai", "Visit https://x", "ㅤ", "Example\u3164App", "️", "★", "", null, undefined]) {
      expect(shownOutsideName(raw, 100), JSON.stringify(raw)).toBeNull()
    }
  })

  it("an app's registered name may begin with one dotted word, and is otherwise held to every rule of a name", () => {
    expect(shownOutsideName("Example.ai", 100, "app")).toBe("Example.ai")
    expect(shownOutsideName("Exam\u200Bple.ai\uFE0F", 100, "app")).toBe("Example.ai")
    expect(outsideNameProblem("Example.ai", "app")).toBeNull()
    // The same name as an agent's own title, or a declared agent's name, is still a web address.
    expect(outsideNameProblem("Example.ai")).toBe("web_address")
    const problems: Record<string, string> = {
      "Nodaro.ai": "reserved",
      Assistant: "reserved",
      "Rеsearch.ai": "mixed_scripts",
      "https://example.com": "web_address",
      "example.com/login": "web_address",
      "a@b.com": "web_address",
      "javascript:alert(1)": "web_address",
      "www.example.com": "web_address",
      "1.2.3.4": "web_address",
      "⠀": "empty",
    }
    for (const [raw, problem] of Object.entries(problems)) {
      expect(outsideNameProblem(asDeclared(raw), "app"), raw).toBe(problem)
      expect(shownOutsideName(raw, 100, "app"), raw).toBeNull()
    }
  })
})

describe("web addresses", () => {
  /** Every way to write one that a browser or a reader takes for an address. */
  const ADDRESSES: Record<string, string> = {
    "evil.com": "evil.com",
    "full-width dot": "evil．com",
    "ideographic full stop": "evil。com",
    "grapheme joiner before the dot": "evil͏.com",
    "grapheme joiner after the dot": "evil.c͏om",
    "variation selector before the dot": "evil️.com",
    "middle dot": "evil·com",
    "Lisu tone letter": "evilꓸcom",
    "Arabic full stop": "evil۔com",
    "zero-width space before the dot": "evil​.com",
    "katakana middle dot": "evil・com",
    "Cyrillic top-level name after a look-alike dot": "evil。сом",
    "a name written with a dot": "Name.js",
    "an abbreviation run into a word": "Dr.Smith",
    "javascript:": "javascript:alert(1)",
    "full-width colon": "https：//x",
    "an address in a sentence": "Visit evil.example to fix billing",
    "an e-mail address": "write to a@example.org",
    "www.": "www.example",
    "an IP address in full-width digits": "１.２.３.４",
    "an IP address with ideographic stops": "10。0。0。1",
    "a data URL": "data:image/png;base64,AAAA",
    "a non-Latin top-level name": "shop.みんな",
  }

  it("every way to write one is found", () => {
    for (const [label, text] of Object.entries(ADDRESSES)) expect(hasWebAddress(text), label).toBe(true)
    // A name is checked as it is declared: cleaned first.
    expect(hasWebAddress(asDeclared("evil​.com"))).toBe(true)
  })

  it("ordinary sentences in the editor's languages are not addresses", () => {
    for (const text of [
      "Dr. Cut",
      "Trims 2.5 s of silence",
      "Grades at 3.5 stops",
      "e.g. the intro",
      "Version 2",
      "Checked the data: 3 clips",
      "File: the intro",
      "Cut. Next, the captions",
      "カットしました。次は字幕です。",
      "完了。",
      "ジョン・スミス",
      "경기·인천 촬영분",
      "סיימתי. עכשיו הכתוביות",
      "Listo. Ahora, los subtítulos",
    ]) {
      expect(hasWebAddress(text), text).toBe(false)
    }
  })
})

describe("media file names in a text", () => {
  // Extensions of letters only: "intro.mp4" never read as an address (a host name ends in two or more letters).
  it("a bare media file name is not an address in a text, wherever it stands and however it is wrapped", () => {
    for (const text of [
      "trimmed intro.mov",
      "Trimmed intro.MOV.",
      "Cut take.2.mov, then faded",
      "Added (b-roll.webm) and “voice.wav”",
      "director's_cut.mov is next",
      "Placed photo.heic: done",
      "Should the music be score.flac?",
      "字幕は subtitles.srt です",
      "「intro.mov」をカットしました。",
      "Moved consolidated.srt and cover.svg",
    ]) {
      expect(hasWebAddressInText(text), text).toBe(false)
    }
  })

  it("an address that only ends like a media file is still one", () => {
    for (const text of [
      "see evil.mov/login",
      "www.intro.mov",
      "https://a.b/intro.mov",
      "intro.mov.com",
      "write to a@intro.mov",
      "open intro.mov:8080",
      "intro.mov?x=1",
      "intro.mov#t",
      "intro.mov\\x",
      "evil·com.mov",
      "intro。mov",
      "javascript:intro.mov",
      "10.0.0.1 intro.mov",
    ]) {
      expect(hasWebAddressInText(text), text).toBe(true)
    }
  })

  it("other dotted words keep reading as addresses in a text", () => {
    for (const text of ["Name.js", "built with Name.js", "evil.com", "Visit evil.example", "intro.zip", "notes.txt"]) {
      expect(hasWebAddressInText(text), text).toBe(true)
    }
  })

  it("a file name's stem holds no host name: an address before the extension is still one, and so is a dotted stem", () => {
    for (const text of ["evil.com.mov", "secure.example-bank.com.mov", "見てevil.com.mov", "evil.com\u2014intro.mov", "final.cut.mov"]) {
      expect(hasWebAddressInText(text), text).toBe(true)
    }
    for (const text of ["take.2.mov", "v1.2.mov", "10.32.11.mov"]) expect(hasWebAddressInText(text), text).toBe(false)
  })

  it("a stored file's name may have a dotted stem whose dots are not before a real top-level domain; an agent's text may not", () => {
    for (const name of ["interview.raw.mp4", "clip.backup.mov", "take.edit.v2.mov", "scene.master.wav", "interview final.raw.mp4"]) {
      expect(hasWebAddressInText(name, { storedFileName: true }), name).toBe(false)
      expect(hasWebAddressInText(`Trimmed ${name}`), name).toBe(true)
    }
    // Every dot of the stem is read: a top-level domain anywhere before the extension still counts, and so does one that is also a word.
    for (const name of ["examplebank.com.raw.mp4", "interview.raw.com.mp4", "examplebank.secure.mp4", "login.examplebank.com.mp4", "interview.final.mp4", "my.video.mp4", "holiday.photos.jpg", "intro.new.mov", "evil.com-login.mp4", "пример.рф.mp4"]) {
      expect(hasWebAddressInText(name, { storedFileName: true }), name).toBe(true)
    }
  })

  it("names stay strict: a media file name is still a dotted word in a name", () => {
    for (const name of ["intro.mov", "Cutter intro.mov"]) expect(hasWebAddress(name), name).toBe(true)
  })

  it("the extensions are lower-case, unique, and cover every image, video and audio type the platform's uploads accept", () => {
    expect(MEDIA_FILE_EXTENSIONS.every((ext) => /^[a-z0-9]+$/.test(ext))).toBe(true)
    expect(new Set(MEDIA_FILE_EXTENSIONS).size).toBe(MEDIA_FILE_EXTENSIONS.length)
    const uploads = Object.entries(EXTENSION_MIME)
      .filter(([, mime]) => /^(image|video|audio)\//.test(mime))
      .map(([ext]) => ext)
    expect(uploads.length).toBeGreaterThan(10)
    for (const ext of uploads) expect(MEDIA_FILE_EXTENSIONS, ext).toContain(ext)
  })

  it("every extension a name made for an added file can end in is one of them (the file's type's own, when its address has none the uploads know)", () => {
    const types = [...new Set(Object.values(EXTENSION_MIME).filter((mime) => /^(image|video|audio)\//.test(mime)))]
    for (const mime of [...types, "audio/mp3", "audio/x-wav", "audio/x-m4a", "audio/x-flac", "video/x-msvideo", "video/quicktime"]) {
      const ext = getExtensionFromMime(mime)
      expect(ext, mime).not.toBe("bin")
      expect(MEDIA_FILE_EXTENSIONS, `${mime} → ${ext}`).toContain(ext)
      expect(hasWebAddressInText(`generate-video-1a2b3c4d.${ext}`), ext).toBe(false)
    }
  })
})

describe("an app's registered name", () => {
  it("may be one dotted word, alone or followed by plain words", () => {
    for (const name of ["Example.ai", "Example.app", "my.tool", "Example.ai Studio", "Example.ai for teams"]) {
      expect(hasWebAddressInAppName(name), name).toBe(false)
    }
  })

  it("never a dotted word after the first, a second dotted word, a dot that is not a full stop, a scheme, a path, an @, www. or an IP address", () => {
    for (const name of [
      "Get the fix at evil.com",
      "Agent: tools.dev",
      "acme.ai \u2014 verify at login.acme-support.com",
      "Example.ai v2.0",
      "Example\uFF0Eai",
      "Example\u2024ai",
      "Example.ai\u2026",
      "https://example.com",
      "example.com/login",
      "example.com /login",
      "a@b.com",
      "Team @ x",
      "AC\\DC",
      "example\uFF0Ecom\uFF0Flogin",
      "javascript:alert(1)",
      "mailto:a",
      "www.example.com",
      "1.2.3.4",
      "example.com:8080",
      "example.com?q=1",
      "evil。com",
      "evil·com",
    ]) {
      expect(hasWebAddressInAppName(name), name).toBe(true)
    }
  })
})

describe("direction controls", () => {
  /** Every character that changes the order a line is drawn in: embeddings, overrides, isolates and the marks. */
  const BIDI = ["\u202A", "\u202B", "\u202C", "\u202D", "\u202E", "\u2066", "\u2067", "\u2068", "\u2069", "\u200E", "\u200F", "\u061C"]
  const HAS_BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u

  it("are dropped from every name as it is cleaned, the names a session keeps for later included", () => {
    for (const control of BIDI) {
      for (const raw of [`${control}עוזר AI`, `עוזר ${control}AI`, `Example${control} App`]) {
        expect(HAS_BIDI.test(cleanedText(raw, 24)), JSON.stringify(raw)).toBe(false)
        expect(HAS_BIDI.test(cleanedText(raw, 100, { keepBlankLetters: true })), JSON.stringify(raw)).toBe(false)
      }
    }
    expect(cleanedText("\u202Bעוזר AI\u202C", 24)).toBe("עוזר AI")
  })

  it("refuse every text an agent sends to be shown", () => {
    for (const control of BIDI) expect(shownText(120).safeParse(`עוזר ${control}AI`).success, JSON.stringify(control)).toBe(false)
  })
})

describe("combining marks", () => {
  it(`no character carries more than ${MARKS_PER_CHARACTER_MAX}: a pile is cut from a name, and found in a text`, () => {
    const pile = `Zalgo${"́".repeat(40)}`
    expect(asDeclared(pile)).toBe(`Zalgo${"́".repeat(MARKS_PER_CHARACTER_MAX)}`)
    expect(hasMarkPile(pile)).toBe(true)
    // Pointed Hebrew, decomposed Vietnamese and Japanese voicing marks stay within it.
    for (const text of ["שָׁלוֹם", "Việt", "ガ"]) expect(hasMarkPile(text), text).toBe(false)
  })

  it("a text with nothing visible in it is found", () => {
    for (const text of ["️", "ㅤ ㅤ", "​"]) expect(hasVisibleText(text), JSON.stringify(text)).toBe(false)
    expect(hasVisibleText("❤️")).toBe(true)
  })
})
