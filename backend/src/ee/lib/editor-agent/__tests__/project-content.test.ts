// What an agent is told of a project's saved content: no address of the person's, at any depth, under any key,
// in any spelling; the media by id, name and type; the file only on request, and only under its cap.
import { describe, expect, it } from "vitest"
import { AGENT_MEDIA_LISTED_MAX, AGENT_TEXT_MAX_CHARS, agentProjectContent, keyMayStay, mayStay, shownText, withoutAddresses, type Stripped } from "../project-content.js"

/** A walk that stayed under its cap. */
function done(stripped: Stripped): { value: unknown; removed: number; bytes: number } {
  if ("overLimit" in stripped) throw new Error("the walk passed its cap")
  return stripped
}

/** Addresses, in every spelling the allowlist must refuse: each is removed wherever it sits. */
const ADDRESSES = [
  "https://cdn.example.com/user-uploads/abc/1.mp4",
  "  HTTPS://CDN.EXAMPLE.COM/x.mp4",
  "http:example.com",
  "blob:https://tools.example.com/0b7c6a2e",
  "data:image/png;base64,iVBORw0KGgo=",
  "data:,hello",
  "javascript:alert(1)",
  "JavaScript:void(0)",
  "file:///Users/someone/video.mov",
  "//cdn.example.com/a.mp4",
  "www.example.org",
  "ｈｔｔｐｓ：／／ｅｘａｍｐｌｅ．ｏｒｇ",
  "ht\u200Btps://example.org/a",
  "https%3A%2F%2Fexample.org%2Fa.mp4",
  "https&#58;&#47;&#47;example.org",
  '{"src":"https:\\/\\/cdn.example.com\\/a.mp4"}',
  "cdn.example.com/a.mp4",
  "user-uploads/abc/def.mp4",
  "C:\\Users\\someone\\a.mov",
  "mailto:someone@example.org",
  "Visit example.org today",
  "192.168.0.1",
  "wss://x.example.org/socket",
  "tel:+15551234567",
  "see https://a.example/c in the notes",
  "image/x.evil.example.org",
  // IPv6, whole or inside text.
  "2001:4860:4860::8888",
  "[::1]",
  "[2001:db8::1]:443",
  "fe80:0:0:0:200:f8ff:fe21:67cf",
  "host ::ffff:7f00:1 here",
  // Look-alike slashes.
  "cdn⁄example⁄a",
  "drive∕secret",
  "a⧸b",
  // IPv4 written as a number, or with a hex or octal part, or the loopback shortened.
  "3232235777",
  "0x7f000001",
  "127.1",
  "127.0.1",
  "0x7f.1",
  "0177.0.0.1",
  // Hosts with the dot written out, or behind an at sign.
  "user@localhost",
  "example[.]com",
  "evil(dot)example",
  // Tokens: three dot-joined base64url parts, and a long run that is not words.
  "partOneAbc12.partTwoDef34.partThreeGh56", // gitleaks:allow (a made-up three-part shape, no credential)
  "run Zq8Xw2Lm9Pt4Vb7Nc1Rd6Hy3Kj5Gs0Fa8Ue2IoWn4Pq here", // gitleaks:allow (a made-up long run, no credential)
  "c2VjcmV0LWtleS1mb3ItdGhlLXNoYXJlZC1kcml2ZQ",
  // Digests, whole.
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "d41d8cd98f00b204e9800998ecf8427e",
  "da39a3ee5e6b4b0d3255bfef95601890afd80709",
  "ＤＡ３９Ａ３ＥＥ５Ｅ６Ｂ４Ｂ０Ｄ３２５５ＢＦＥＦ９５６０１８９０ＡＦＤ８０７０９",
  // Digests that are not the whole string, and standard-base64 ones.
  '"d41d8cd98f00b204e9800998ecf8427e"',
  '"d41d8cd98f00b204e9800998ecf8427e-3"',
  "md5-d41d8cd98f00b204e9800998ecf8427e",
  " d41d8cd98f00b204e9800998ecf8427e",
  "fp_d41d8cd98f00b204e9800998ecf8427e",
  "effect:x:y:d41d8cd98f00b204e9800998ecf8427e",
  "project:d41d8cd98f00b204e9800998ecf8427e:cover",
  "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=", // gitleaks:allow (the well-known digest of nothing)
  "sha384+abcdefghijklmnopqrstuvwxyzABCDEFGH0123456789==",
  // Controls and line separators read as spaces, and a word, spaces and a dot before letters.
  "evil\u0000.com",
  "evil\n.com",
  "evil\u2028.com",
  "evil .com",
  "evil      .com",
  // More look-alike slashes and backslashes, and the long solidus overlay.
  "drive╱secret",
  "drive⟋secret",
  "drive〳secret",
  "drive∖secret",
  "drive⧵secret",
  "drive\u0338secret",
  // More look-alike dots.
  "evil᠃com",
  "evil॰com",
  "evil٫com",
  "evil˙com",
  // Bullets and dot-like word marks inside a word run, also behind an invisible character, and as an IPv4's dots.
  "evil•com",
  "evil●com",
  "evilᐧcom",
  "evil་com",
  "evil๏com",
  "evil\u200B•com",
  "nas•local",
  "1•2•3•4",
  // ...with a combining mark set on the mark.
  "evil•\u0301com",
  "evil●\u0323com",
  "evil๏\u0E31com",
  "evil་\u0F71com",
  "evilᐧ\u0301com",
  // Another script's combining mark set on a Latin letter or a digit between two word runs, which no spelling uses.
  "evil\u05C5com",
  "evil\u093Ccom",
  "evil\u0E31com",
  "127\u05C50\u05C50\u05C51",
  // More characters drawn as a single dot, between two words or two digits.
  "evil\uA78Fcom",
  "evil\u2981com",
  "evil\u{10101}com",
  "evil\u{1F784}com",
  "evil\u02D1com",
  "127\uA78F0\uA78F0\uA78F1",
  "127\u29810\u29810\u29811",
  "127\u{10101}0\u{10101}0\u{10101}1",
  "127\u{1F784}0\u{1F784}0\u{1F784}1",
  "127\u02D10\u02D10\u02D11",
  // Any combining mark between two digits, a shared one included, but an enclosing one.
  "127\u03230\u03230\u03231",
  "127\u03070\u03070\u03071",
  "10\u03230\u03230\u03231",
  // A line overlay beside a dot-like mark between digits: the run still reads as a dot.
  "127\u0332\u03230\u0332\u03230\u0332\u03231",
  "127\u0336\u03070\u0336\u03070\u0336\u03071",
  // A media type that carries a host in its vendor tree.
  "application/vnd.pub-x.r2.dev",
  // Dots written or spoken.
  "evil [dot] com",
  "evil ( . ) com",
  "evil dot com",
  "hxxps[:]//evil[.]com",
  // A full stop with spaces on both sides, and more brackets around a written dot.
  "evil . com",
  "evil 。 com",
  "evil ． com",
  "evil ∙ com",
  "evil ‧ com",
  "evil ⸱ com",
  "evil ܁ com",
  "evil ∙com",
  "evil<.>com",
  "evil<dot>com",
  "evil |dot| com",
  "evil | . | com",
  // A private network's host, spoken, spaced, or as a media type's vendor tree.
  "nas dot local",
  "server dot lan",
  "db . internal",
  "application/vnd.nas.local",
  // The loopback host's name anywhere.
  "localhost/admin notes",
  "effect:localhost:3000:x",
  // A path vertex's property only whole, with one of the editor's six components.
  "pathVertex:1:inX.evil.com",
  "pathVertex:1:host",
  "pathVertex:evil.com:inX",
  "connect to localhost now",
  // IPv4 in octal, and the unspecified IPv6 address.
  "017700000001",
  "0177.1",
  "0177.0.0.1",
  "::",
  "[::]",
]

/** Text that is plain, odd as some of it looks: each stays as it is. */
const PLAIN = [
  "Wedding cut",
  "Note: the intro runs long",
  "16:9",
  "10:00:05",
  "1/2",
  "30000/1001",
  "2026-12-13T10:00:00.000Z",
  "intro.mov",
  "interview.raw.mp4",
  "video/mp4",
  "application/vnd.ms-excel",
  "שלום עולם",
  "日本語のテキスト",
  "rgba(0,0,0,0.5)",
  "#ff00aa",
  "50% off",
  "Tom & Jerry",
  "a,b;c",
  "",
  "track-1",
  "Q2 results",
  // The editor's own ids that read like a scheme, whole.
  "effect:gaussian-blur:3f2a6b1c-1234-4abc-8def-0123456789ab:radius",
  "project:3f2a6b1c-1234-4abc-8def-0123456789ab:cover",
  "pathVertex:0:positionX",
  "pathVertex:12:outY",
  // Ordinary numbers and ids that look like little else.
  "2026",
  "1234567",
  "12.5",
  "1.0.0",
  "01.12.2026",
  "1⁄2",
  "3f2a6b1c-1234-4abc-8def-0123456789ab",
  "item-3f2a6b1c-1234-4abc-8def-0123456789ab",
  "my_wedding_video_final_cut_for_the_family_2026.mp4",
  "a1b2c3",
  // Ordinary shapes allowed because no address can hide in them.
  "A/B testing",
  "Intro/Outro music",
  "We weighed the pros/cons of each take",
  "text.text",
  "shape.fillColor",
  "Inter-Regular.ttf",
  "notes.txt",
  "Kodak 2383 (D65).cube",
  "polka dot dress",
  "Hello. World",
  "First line.\nSecond line, with more words.",
  "3٫14",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "01.12.2026",
  // A spaced full stop that makes no host's name, and a middle dot between words (a title's separator).
  "the end . Then",
  "version 2 . 0",
  "Studio · Live",
  "Live ・ Studio",
  "x ∙ y",
  // A bullet with a space beside it is a list's or a title's, whatever words it sits between; a script's own word marks stay.
  "Studio • Live",
  "• Intro • Live • Credits",
  "Setlist\n• Intro\n• Live",
  "Intro ● Live",
  "A/B testing • Live",
  "Take 1•2",
  "བོད་སྐད་",
  "๏ สวัสดีครับ",
  "ᑕᐧᐁ ᓂᐦᐃ",
  // The shared accents and a script's own marks stay a letter's, uncomposed ones included (Turkish, Yoruba, Church Slavonic).
  "i\u0307stanbul",
  "\u1EB9\u0301k\u1ECD\u0301",
  "гдⷭ҇ь",
  "Hello\u0301World",
  // A Cyrillic letter's own script's marks stay part of it (Church Slavonic titla).
  "Хрⷭ҇то́съ",
  "млⷭ҇ть",
  "сщ҃енникъ",
  // A digit drawn in a keycap or an enclosing mark, and a digit with a variation selector, stay digits.
  "1\uFE0F\u20E32\uFE0F\u20E33\uFE0F\u20E3",
  "Room 1\uFE0F\u20E39\uFE0F\u20E32\uFE0F\u20E31\uFE0F\u20E3",
  "1\u20DD2\u20DD3\u20DD4\u20DD",
  // An underlined, overlined or struck-through number stays a number.
  "2\u03320\u03322\u03326\u0332",
  "2\u03330\u03332\u03336\u0333",
  "2\u03050\u03052\u03056\u0305",
  "2\u033F0\u033F2\u033F6\u033F",
  "2\u03360\u03362\u03366\u0336 edition",
  "2\u03350\u03352\u03356\u0335 edition",
  "Track 1\uFE0F2",
  // A spaced bullet or dot-like character between words is a separator.
  "Intro \u2981 Live",
  "Intro \u{1F784} Live",
  // A full stop with a space after it only is a sentence's, whatever word follows (left so on purpose).
  "evil. com",
  // Two and three part decimal numbers stay: the editor writes version numbers so.
  "10.0.1",
  "192.168.1",
  "0.42.0",
]

/** Shapes left withheld on purpose: an address can hide in each (the allowlist's header says which and why). */
const NOT_LOOSENED = [
  // A bare word/word is also a two-part relative path; a pair counts only alone in a longer phrase with no dot.
  "uploads/final",
  "clients/acme",
  "Intro/Outro",
  "A/B",
  // ...also with spaces or punctuation around it: outside the pair there must be a space and a letter or digit.
  "uploads/final ",
  " uploads/final",
  "A/B ",
  "A/B !",
  "\tclients/acme\n",
  "A/B testing, and/or both",
  "A/B testing v2.0",
  "A/B testing on 1/2 of viewers",
  "A/B2 testing",
  "a/b/c testing",
  "localhost",
  " localhost ",
  // A dot with spaces beside it is read as a dot when that makes a host's name, a sentence's included.
  "the end . Now we start",
  "Studio . Live",
  "Title:Main",
  "spotify:track",
  "Mr.Smith joins us",
  "a/b/c",
  "uploads/2026",
  "user-uploads/abc",
  "and/or.example",
  "Roboto.zip",
  "20261213",
]

describe("what may stay", () => {
  it.each(ADDRESSES)("an address never stays: %j", (text) => {
    expect(mayStay(text)).toBe(false)
  })

  it.each(PLAIN)("plain text stays: %j", (text) => {
    expect(mayStay(text)).toBe(true)
  })

  it.each(NOT_LOOSENED)("a shape an address can hide in stays withheld: %j", (text) => {
    expect(mayStay(text)).toBe(false)
  })

  it("a key is read as a value is, and a key holding any dot is withheld: the editor writes none, and a private host has that shape", () => {
    for (const key of ["audioEqLowCutEnabled", "3f2a6b1c-1234-4abc-8def-0123456789ab", "__proto__", "params", "a b"]) {
      expect(keyMayStay(key), key).toBe(true)
    }
    for (const key of [
      "transform.scale",
      "style.fontSize",
      "items.0",
      "db.internal",
      "server.lan",
      "nas.local",
      "10.0.1",
      "localhost",
      "example.com",
      "8.8.8.8",
      "127.1",
      "evil。internal",
      "https://x",
      "d41d8cd98f00b204e9800998ecf8427e",
      "a/b/c",
      "evil dot com",
      "evil•com",
      "• item",
      "k".repeat(257),
    ]) {
      expect(keyMayStay(key), key).toBe(false)
    }
  })

  it("a name is cut to its length and passed as data; one holding an address is not passed at all", () => {
    expect(shownText("word ".repeat(AGENT_TEXT_MAX_CHARS))).toHaveLength(AGENT_TEXT_MAX_CHARS)
    expect(shownText("Promo cut")).toBe("Promo cut")
    expect(shownText("Promo for www.shop.example")).toBeNull()
    expect(shownText(42)).toBeNull()
  })
})

/** A text's first `n` characters (code points), as a name is cut. */
const firstChars = (text: string, n: number) => Array.from(text).slice(0, n).join("")

describe("a name cut to its length", () => {
  /** Media file extensions whose first letters end a host's name once a cut takes the rest ("evil.mp4" cut to "evil.mp"). */
  const EXTENSIONS = [".mp4", ".mp3", ".mov", ".png", ".jpg", ".jpeg", ".gif", ".webm", ".wav", ".ttf", ".otf", ".woff", ".woff2", ".txt", ".cube", ".lut", ".csv", ".json"]

  it.each(EXTENSIONS)("a long name ending in a host's word and %s is never shown cut to the bare host", (extension) => {
    for (let length = 119; length <= 123; length++) {
      const name = `${("a ".repeat(100) + "see evil").slice(-(length - extension.length))}${extension}`
      expect(Array.from(name)).toHaveLength(length)
      // The whole name may stay: a media file's, or a file type's, name.
      expect(mayStay(name), name).toBe(true)
      const shown = shownText(name)
      expect(shown, `${length}: ${name}`).not.toBeNull()
      expect(name.startsWith(shown!), `${length}`).toBe(true)
      expect(Array.from(shown!).length).toBeLessThanOrEqual(AGENT_TEXT_MAX_CHARS)
      expect(mayStay(shown!), `${length}: ${JSON.stringify(shown!.slice(-16))}`).toBe(true)
      // Where the plain cut would end in part of the extension, the name is shortened before its dot.
      if (Array.from(name).length > AGENT_TEXT_MAX_CHARS && !mayStay(firstChars(name, AGENT_TEXT_MAX_CHARS))) expect(shown!.endsWith("see evil"), shown!.slice(-16)).toBe(true)
    }
  })

  it("an ordinary long media file's name is still shown: cut, and shortened at a word when the cut would end in part of its extension", () => {
    const words = "Family holiday at the lake, day three, morning swim and breakfast on the deck with grandma and the kids, take 2, "
    // 116 characters and ".mp4": shown whole.
    const whole = `${firstChars(words.repeat(2), 112)}clip.mp4`
    expect(Array.from(whole)).toHaveLength(AGENT_TEXT_MAX_CHARS)
    expect(shownText(whole)).toBe(whole)
    // 117 and ".mp4": the cut would end ".mp", so it ends at the word before the dot.
    const stem = `${firstChars(words.repeat(2), 113)}clip`
    expect(shownText(`${stem}.mp4`)).toBe(stem)
    // A cut that passes as it is, the start of a long name, is shown exactly as before.
    const long = `${"Interview with the director about the making of the film, ".repeat(3)}final.mp4`
    expect(mayStay(firstChars(long, AGENT_TEXT_MAX_CHARS))).toBe(true)
    expect(shownText(long)).toBe(firstChars(long, AGENT_TEXT_MAX_CHARS))
  })

  it("is null, and shows nothing, when nothing short enough may stay", () => {
    expect(shownText(`${"x".repeat(AGENT_TEXT_MAX_CHARS - 4)}-localhost-x`)).toBeNull()
    expect(shownText(`${"x".repeat(AGENT_TEXT_MAX_CHARS - 2)}.com${"y".repeat(20)}`)).toBeNull()
  })

  /** Pieces a name is made of, the hostile ones among them: dots and their look-alikes, schemes, numeric hosts, invisible and astral characters. */
  const PIECES = [
    "a", "word", "see", "evil", "com", "local", "mp4", "mp", "web", "jp", " ", "  ", "-", "_", ".", "..", "．", "﹒", "․", "。", "…", "·", "∙",
    "•", "●", "ᐧ", "་", "๏", "᠃", "˙", ".mp4", ".mov", ".webm", ".jpeg", ".ttf", ".cube", ".json", "https:", "http", "://", "/", "\\", "@",
    "dot", " dot ", " . ", "[.]", "(dot)", "0x7f", "127", "0", "1", "192.168", ".0.1", "2130706433", "localhost", "local", "nas", "​",
    "́", "𝐞", "😀", "é", "ש", "日本", "A/B", "1/2", ":", "%2e", "&#46;",
  ]

  it("whatever it shows, the allowlist passes, starts the whole, and is at most the length; a name refused whole shows nothing (property, 6,000 names)", () => {
    let cutAndShortened = 0
    for (let seed = 1; seed <= 6_000; seed++) {
      const random = prng(seed)
      const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
      // A run of plain words to near the cut, then, around it, hostile pieces, or a file's name whose extension the cut splits.
      let name = ""
      const hostile = random() < 0.5
      const lead = hostile ? 100 + Math.floor(random() * 22) : 108 + Math.floor(random() * 10)
      while (Array.from(name).length < lead) name += pick(["a ", "word ", "clip ", "take ", "x", "é ", "日本 ", "𝐞 ", "😀 "])
      name = firstChars(name, lead)
      if (hostile) {
        const tail = 1 + Math.floor(random() * 8)
        for (let n = 0; n < tail; n++) name += pick(PIECES)
      } else {
        name += `${pick(["", " ", "-", "_"])}${pick(["evil", "nas", "x", "see evil", "𝐞vil", "dot com", "a.b", "1.2", "ש"])}${pick(EXTENSIONS)}${pick(["", " take 2", " (1)", "\u200B"])}`
      }
      const shown = shownText(name)
      const cut = firstChars(name, AGENT_TEXT_MAX_CHARS)
      if (!mayStay(name)) {
        expect(shown, `seed ${seed}`).toBeNull()
        continue
      }
      if (Array.from(name).length <= AGENT_TEXT_MAX_CHARS) {
        expect(shown, `seed ${seed}`).toBe(name)
        continue
      }
      if (mayStay(cut)) {
        // An ordinary cut is shown as it always was.
        expect(shown, `seed ${seed}`).toBe(cut)
        continue
      }
      cutAndShortened++
      if (shown === null) continue
      expect(name.startsWith(shown), `seed ${seed}`).toBe(true)
      expect(Array.from(shown).length, `seed ${seed}`).toBeLessThan(AGENT_TEXT_MAX_CHARS)
      expect(mayStay(shown), `seed ${seed}: ${JSON.stringify(shown.slice(-20))}`).toBe(true)
    }
    // Anti-vacuity: many names passed whole and needed a shorter cut.
    expect(cutAndShortened).toBeGreaterThan(200)
  })
})

/** A small seeded generator, so a failure names the seed that made it. */
function prng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A random document, and what it must become: an address string becomes null, an address key goes with its
 * value, everything else stays. Built side by side, so the oracle never asks the allowlist itself.
 */
function generate(random: () => number, depth: number): { input: unknown; expected: unknown; addresses: number } {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const leaf = (): { input: unknown; expected: unknown; addresses: number } => {
    const roll = random()
    if (roll < 0.3) {
      const address = pick(ADDRESSES)
      return { input: address, expected: null, addresses: 1 }
    }
    if (roll < 0.7) {
      const text = pick(PLAIN)
      return { input: text, expected: text, addresses: 0 }
    }
    const other = pick([0, 1.5, -3, true, false, null, 123456789])
    return { input: other, expected: other, addresses: 0 }
  }
  if (depth <= 0 || random() < 0.25) return leaf()
  const size = Math.floor(random() * 5)
  if (random() < 0.5) {
    const items = Array.from({ length: size }, () => generate(random, depth - 1))
    return { input: items.map((i) => i.input), expected: items.map((i) => i.expected), addresses: items.reduce((n, i) => n + i.addresses, 0) }
  }
  const input: Record<string, unknown> = {}
  const expected: Record<string, unknown> = {}
  let addresses = 0
  for (let n = 0; n < size; n++) {
    const child = generate(random, depth - 1)
    const asKey = random() < 0.15 ? pick(ADDRESSES) : null
    if (asKey !== null && !Object.hasOwn(input, asKey)) {
      // An address used as a key, as it is: dropped with its value, counted once.
      input[asKey] = child.input
      addresses += 1
    } else {
      const key = `${pick(["src", "url", "assetUrl", "thumbnailUrl", "label", "name", "text", "id", "__proto__", "items", "media", "fontSize", "audio_eq"])}${n}`
      input[key] = child.input
      expected[key] = child.expected
      addresses += child.addresses
    }
  }
  return { input, expected, addresses }
}

/**
 * A second, broader reader of the answer as it goes out: nothing in it may look like an address, a host, a token or a
 * digest at all (never the allowlist itself).
 */
const LOOKS_LIKE_AN_ADDRESS = new RegExp(
  [
    String.raw`[a-z][a-z0-9+.-]*:\/\/`,
    String.raw`\/\/`,
    String.raw`\b(?:https?|blob|data|javascript|vbscript|file|mailto|tel|wss?|ftp):`,
    String.raw`www\.`,
    String.raw`%[0-9a-f]{2}`,
    "&#",
    String.raw`\.(?:com|org|example)\b`,
    String.raw`\d+\.\d+\.\d+\.\d+`,
    String.raw`\\\\`,
    String.raw`[0-9a-f]::|::[0-9a-f]`,
    String.raw`(?<!\d)[⁄∕⧸]|[⁄∕⧸](?!\d)`,
    String.raw`"(?:\d{8,10}|0x[0-9a-f]+|127\.\d[\d.]*)"`,
    String.raw`@localhost|\[\.\]|\(dot\)`,
    String.raw`"[0-9a-f]{32,128}"`,
    String.raw`[A-Za-z0-9]{40,}`,
    // A bare word/word value (a two-part path), also with spaces around it, "localhost" anywhere, and any key holding a dot.
    String.raw`"(?!(?:video|audio|image|text|application|font|model)\/)(?:\s|\\[tn])*[A-Za-z]{1,40}\/[A-Za-z]{1,40}(?:\s|\\[tn])*"`,
    String.raw`\blocalhost\b`,
    String.raw`"[^"\\]*\.[^"\\]*":`,
    // A dot spaced, bracketed or spoken into a host's name, a private network's included.
    String.raw`[a-z]\s{1,3}[.。۔ꓸ∙⋅‧⸱⸳܁܂⸼꘎᛫⸰]\s{0,3}(?:com|org|example|local|internal|lan)\b`,
    String.raw`<\s*(?:\.|dot)\s*>|\|\s*(?:\.|dot)\s*\|`,
    String.raw`\bdot\s+(?:com|local|internal|lan)\b`,
  ].join("|"),
  "i",
)
/** Three dot-joined parts of 8 or more, each holding an upper-case letter or a digit (as a token's base64 does; a media type's lower-case words do not). Case matters here. */
const PART = String.raw`(?=[A-Za-z0-9_-]{8,})[A-Za-z0-9_-]*[A-Z0-9][A-Za-z0-9_-]*`
const LOOKS_LIKE_A_TOKEN = new RegExp(`${PART}\\.${PART}\\.${PART}`)
const asWritten = (value: unknown) => JSON.stringify(value).normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "")

describe("an address-free copy of a document", () => {
  it("removes every address, at every depth and under every key, keeps every other value, and counts what it removed (property, 500 documents)", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const random = prng(seed)
      const doc = generate(random, 6)
      const before = JSON.stringify(doc.input)
      const { value, removed, bytes } = done(withoutAddresses(doc.input))
      expect(value, `seed ${seed}`).toEqual(doc.expected)
      // The size counted as the copy was built is its JSON text's.
      expect(bytes, `seed ${seed}`).toBe(Buffer.byteLength(JSON.stringify(value), "utf8"))
      expect(removed, `seed ${seed}`).toBe(doc.addresses)
      expect(asWritten(value), `seed ${seed}`).not.toMatch(LOOKS_LIKE_AN_ADDRESS)
      expect(asWritten(value), `seed ${seed}`).not.toMatch(LOOKS_LIKE_A_TOKEN)
      // The input is never changed.
      expect(JSON.stringify(doc.input), `seed ${seed}`).toBe(before)
    }
  })

  it("never sets a prototype: a __proto__ key is an own property of the copy", () => {
    const input = JSON.parse('{"__proto__":{"polluted":"yes"},"a":"https://x.example/y"}') as unknown
    const { value } = done(withoutAddresses(input))
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype)
    expect(Object.hasOwn(value as object, "__proto__")).toBe(true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("walks nesting far deeper than a recursive walk could", () => {
    let deep: unknown = "https://cdn.example.com/a.mp4"
    for (let n = 0; n < 100_000; n++) deep = [deep]
    const { removed } = done(withoutAddresses(deep))
    expect(removed).toBe(1)
  })

  it("stops as soon as the copy passes its cap, without walking the rest", () => {
    // 200,000 kept values: the cap is passed after a few thousand, and nothing past it is read.
    const values = Array.from({ length: 200_000 }, (_, n) => `כיתוב ${n}`)
    let reads = 0
    const watched = new Proxy(values, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    })
    expect(withoutAddresses(watched, { maxBytes: 8 * 1024 })).toEqual({ overLimit: true })
    expect(reads).toBeLessThan(1_000)
  })

  it("counts every removed key toward the cap, so a file of many keys that are all removed is not walked whole either", () => {
    const keys: Record<string, number> = {}
    for (let n = 0; n < 50_000; n++) keys[`שם${n}.קום/${n}`] = n
    const started = performance.now()
    expect(withoutAddresses(keys, { maxBytes: 8 * 1024 })).toEqual({ overLimit: true })
    expect(performance.now() - started).toBeLessThan(2_000)
    // Under the cap they are all removed and counted, and the copy is empty.
    expect(withoutAddresses({ "https://a.example/1": 1, "https://a.example/2": 2 }, { maxBytes: 8 * 1024 })).toEqual({ value: {}, removed: 2, bytes: 2 })
  })
})

const ENVELOPE = {
  format: 1,
  projectJson: {
    name: "Wedding",
    thumbnail: "data:image/jpeg;base64,/9j/4AAQ",
    items: [
      { id: "i1", mediaId: "m1", src: "blob:https://tools.example.com/77", label: "Intro" },
      { id: "i2", type: "text", text: "Visit www.shop.example now" },
    ],
    mediaReferences: [{ id: "m1", fileName: "intro.mov", mimeType: "video/quicktime" }],
  },
  media: {
    m1: { ref: "r1", name: "intro.mov", type: "video/quicktime", assetUrl: "https://cdn.example.com/user-uploads/u/1.mov", assetId: "asset-1" },
    m2: { ref: "r2", name: "phone.mp4", type: "video/mp4", deviceOnly: true },
    m3: { name: "broken.mp4", type: "video/mp4", assetUrl: "https://cdn.example.com/3.mp4", assetId: "asset-3" },
    m4: { ref: "r4", name: "https://evil.example.org/x.mp4", type: "video/mp4; codecs=avc1", assetUrl: "https://cdn.example.com/4.mp4", assetId: "https://x" },
  },
}

describe("the content an agent is told", () => {
  it("lists the media by the editor's id, name and type, with the Media id only of a file in Media, and never an address or the page's own reference", () => {
    const content = agentProjectContent(ENVELOPE, { withFile: false, fileMaxBytes: 96 * 1024 })
    expect(content).toEqual({
      media: [
        { mediaId: "m1", name: "intro.mov", type: "video/quicktime", assetId: "asset-1", onOneDeviceOnly: false },
        { mediaId: "m2", name: "phone.mp4", type: "video/mp4", assetId: null, onOneDeviceOnly: true },
        // An entry the page reads as on one device (no reference of its own), as the page reads it.
        { mediaId: "m3", name: "broken.mp4", type: "video/mp4", assetId: null, onOneDeviceOnly: true },
        { mediaId: "m4", name: null, type: null, assetId: null, onOneDeviceOnly: false },
      ],
    })
    expect(JSON.stringify(content)).not.toMatch(/https?:|blob:|data:|"ref"|assetUrl/)
  })

  it("gives the editor's project file only when asked, every address removed and counted", () => {
    const content = agentProjectContent(ENVELOPE, { withFile: true, fileMaxBytes: 96 * 1024 })
    expect(content.file).toEqual({
      name: "Wedding",
      thumbnail: null,
      items: [
        { id: "i1", mediaId: "m1", src: null, label: "Intro" },
        { id: "i2", type: "text", text: null },
      ],
      mediaReferences: [{ id: "m1", fileName: "intro.mov", mimeType: "video/quicktime" }],
    })
    expect(content.removedAddresses).toBe(3)
    expect(asWritten(content)).not.toMatch(LOOKS_LIKE_AN_ADDRESS)
  })

  it("a file over the cap once its addresses are removed is not given: its cap is said", () => {
    const big = { format: 1, projectJson: { text: Array.from({ length: 2_000 }, (_, n) => `caption number ${n} of a long talk`) }, media: {} }
    const content = agentProjectContent(big, { withFile: true, fileMaxBytes: 32 * 1024 })
    expect(content.file).toBeUndefined()
    expect(content.fileTooLarge).toEqual({ limit: 32 * 1024 })
  })

  it("withholds the digest of a file and keeps the editor's own ids that read like a scheme", () => {
    const doc = {
      format: 1,
      projectJson: {
        mediaReferences: [{ id: "m1", fileName: "intro.mov", contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }],
        thumbnailId: "project:3f2a6b1c-1234-4abc-8def-0123456789ab:cover",
        keyframes: [{ property: "effect:gaussian-blur:3f2a6b1c-1234-4abc-8def-0123456789ab:radius" }, { property: "effect:x:y" }],
      },
      media: {},
    }
    const content = agentProjectContent(doc, { withFile: true, fileMaxBytes: 96 * 1024 })
    expect(content.file).toEqual({
      mediaReferences: [{ id: "m1", fileName: "intro.mov", contentHash: null }],
      thumbnailId: "project:3f2a6b1c-1234-4abc-8def-0123456789ab:cover",
      keyframes: [{ property: "effect:gaussian-blur:3f2a6b1c-1234-4abc-8def-0123456789ab:radius" }, { property: null }],
    })
    expect(content.removedAddresses).toBe(2)
  })

  it("passes a media item's type only when the allowlist passes it: a vendor tree that names a host is not passed", () => {
    const media = {
      m1: { ref: "r", name: "a.mov", type: "application/vnd.pub-x.r2.dev", assetUrl: "x" },
      m2: { ref: "r", name: "b.mov", type: "application/vnd.evil.com", assetUrl: "x" },
      m3: { ref: "r", name: "c.mov", type: "application/prs.nas.local", deviceOnly: true },
      m4: { ref: "r", name: "d.xls", type: "application/vnd.ms-excel", deviceOnly: true },
      m5: { ref: "r", name: "e.mov", type: "Video/QuickTime", deviceOnly: true },
    }
    const content = agentProjectContent({ format: 1, projectJson: {}, media }, { withFile: false, fileMaxBytes: 96 * 1024 })
    expect(content.media?.map((m) => [m.mediaId, m.type])).toEqual([["m1", null], ["m2", null], ["m3", null], ["m4", "application/vnd.ms-excel"], ["m5", "video/quicktime"]])
  })

  it("lists at most 50 media items and counts the rest", () => {
    const media = Object.fromEntries(Array.from({ length: AGENT_MEDIA_LISTED_MAX + 7 }, (_, n) => [`m${String(n).padStart(3, "0")}`, { ref: "r", name: `clip ${n}.mp4`, type: "video/mp4", deviceOnly: true }]))
    const content = agentProjectContent({ format: 1, projectJson: {}, media }, { withFile: false, fileMaxBytes: 96 * 1024 })
    expect(content.media).toHaveLength(AGENT_MEDIA_LISTED_MAX)
    expect(content.mediaMore).toBe(7)
  })

  it("content that is not the page's project file lists no media, and its file is the whole document, addresses removed", () => {
    const content = agentProjectContent({ format: 2, data: "https://x.example/y", n: 1 }, { withFile: true, fileMaxBytes: 96 * 1024 })
    expect(content).toEqual({ media: null, file: { format: 2, data: null, n: 1 }, removedAddresses: 1 })
  })
})
