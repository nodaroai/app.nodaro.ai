// @vitest-environment node
// @test-watches frontend/src/** frontend/vite.config.ts
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import postcss from "postcss"
import tailwindcss from "@tailwindcss/postcss"

import {
  HEADER_SIDEWAYS,
  PHONE_QUERY,
  PHONE_WIDTH_QUERY,
  SHORT_TOUCH_SCREEN,
  TOUCH_PHONE_QUERY,
  WIDE_QUERY,
  headerPhoneQuery,
  phoneLayoutMedia,
  phoneLayoutPostcss,
} from "../phone-layout"

/**
 * The app's phone layout (decided 2026-11-30): below its own width (Tailwind's `md` for the pages, a touch screen
 * under 900 px for the editor), or a touch screen whose short side is under 500 px (a phone held sideways), read
 * from the screen, never the viewport. Written once (`src/lib/phone-layout.ts`): JS reads its queries, and every
 * stylesheet's media query at the app's width becomes the rule at build.
 */
const SRC = join(__dirname, "..", "..")
const ROOT = join(SRC, "..")
const rel = (path: string) => relative(ROOT, path).split(sep).join("/")

function walk(dir: string, test: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === "node_modules" || name === "__tests__") continue
      walk(p, test, out)
    } else if (test.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

/** One pair of outer parentheses: `${query} and (…)` keeps its meaning. */
const oneCondition = (query: string) => {
  let depth = 0
  for (let i = 0; i < query.length; i++) {
    depth += query[i] === "(" ? 1 : query[i] === ")" ? -1 : 0
    if (depth === 0 && i < query.length - 1) return false
  }
  return depth === 0
}

describe("the phone layout's rule", () => {
  it("is the app's own width, or a coarse pointer whose screen's short side is under 500 px", () => {
    expect(PHONE_QUERY).toBe("((width < 48rem) or ((pointer:coarse) and ((device-width<500px) or (device-height<500px))))")
    expect(WIDE_QUERY).toBe(`(not ${PHONE_QUERY})`)
    expect(TOUCH_PHONE_QUERY).toBe("(((max-width: 899px) and (pointer: coarse)) or ((pointer:coarse) and ((device-width<500px) or (device-height<500px))))")
    for (const query of [PHONE_QUERY, WIDE_QUERY, TOUCH_PHONE_QUERY, PHONE_WIDTH_QUERY]) expect(oneCondition(query)).toBe(true)
  })

  it("spells its touch clause as the shared header does (SHORT_TOUCH_SCREEN, phoneQuery(768, true))", () => {
    // The package is installed on cloud images only, so its spelling is written here: `phoneQuery(breakpoint, true)`
    // is `((width < ${breakpoint}px) or ${SHORT_TOUCH_SCREEN})`.
    expect(SHORT_TOUCH_SCREEN).toBe("((pointer:coarse) and ((device-width<500px) or (device-height<500px)))")
  })

  it("is the editor's switch (useIsMobile)", async () => {
    const { MOBILE_QUERY } = await import("@/hooks/use-is-mobile")
    expect(MOBILE_QUERY).toBe(TOUCH_PHONE_QUERY)
  })

  it("holds each header's box to the header's own switch: both headers follow the pages (the hosted one since shell 0.42.0, the pin)", () => {
    expect(HEADER_SIDEWAYS).toEqual({ hosted: true, whiteLabel: true })
    expect(readFileSync(join(SRC, "ee/shell/install-package.sh"), "utf8")).toMatch(/^PIN="0\.(4[2-9]|[5-9]\d)\.\d+"$/m)
    expect(headerPhoneQuery("white-label")).toBe(PHONE_QUERY)
    expect(headerPhoneQuery("default")).toBe(PHONE_QUERY)
    const header = readFileSync(join(SRC, "ee/shell/white-label-header.tsx"), "utf8")
    expect(header).toContain("sidewaysPhone={HEADER_SIDEWAYS.whiteLabel}")
    expect(header).toContain("phoneBreakpoint={PHONE_BREAKPOINT}")
    expect(header).toMatch(/const PHONE_BREAKPOINT = 768\n/)
  })
})

describe("phoneLayoutMedia: a stylesheet's media query at the app's width is the rule", () => {
  it.each([
    ["(width < 48rem)", PHONE_QUERY],
    ["(width<48rem)", PHONE_QUERY],
    ["(width >= 48rem)", WIDE_QUERY],
    ["(width>=48rem)", WIDE_QUERY],
    ["(min-width: 768px)", WIDE_QUERY],
    ["(max-width: 767px)", PHONE_QUERY],
    // A production build's Tailwind writes the width the old way.
    ["(min-width:48rem)", WIDE_QUERY],
    ["not all and (min-width:48rem)", `not all and ${WIDE_QUERY}`],
    ["(min-width:48rem) and (not (min-width:64rem))", `${WIDE_QUERY} and (not (min-width:64rem))`],
  ])("%s", (prelude, rule) => {
    expect(phoneLayoutMedia(prelude)).toBe(rule)
  })

  it("keeps what is beside the width", () => {
    expect(phoneLayoutMedia("(width >= 48rem) and (width < 64rem)")).toBe(`${WIDE_QUERY} and (width < 64rem)`)
    expect(phoneLayoutMedia("(hover: none), (width < 48rem)")).toBe(`(hover: none), ${PHONE_QUERY}`)
  })

  it("leaves every other width as it is (sm, lg, xl, the tutorials' own widths)", () => {
    for (const prelude of ["(width >= 40rem)", "(width < 40rem)", "(width >= 64rem)", "(width >= 80rem)", "(max-width: 640px)", "(max-width: 700px)", "(max-width: 820px)", "(max-width: 900px)", "(pointer: coarse)", "(prefers-reduced-motion: reduce)"]) {
      expect(phoneLayoutMedia(prelude)).toBe(prelude)
    }
  })

  it("is unchanged by a second pass (a stylesheet processed twice)", () => {
    for (const prelude of ["(width < 48rem)", "(min-width: 768px)", "not all and (min-width:48rem)", "(hover: none), (width < 48rem)"]) {
      const once = phoneLayoutMedia(prelude)
      expect(phoneLayoutMedia(once)).toBe(once)
    }
  })

  it.each(["(max-width: 767.98px)", "(max-width: 768px)", "(min-width: 769px)", "(width < 767px)", "(max-width: 48rem)", "(max-width: 47.99rem)", "(min-width: 766px)"])(
    "fails another spelling of the width: %s",
    (prelude) => {
      expect(() => phoneLayoutMedia(prelude)).toThrow(/a phone width the app does not use/)
    },
  )
})

describe("the app's stylesheets", () => {
  const sheets = walk(SRC, /\.css$/)

  it("are found", () => {
    expect(sheets.length).toBeGreaterThan(5)
  })

  it("write the phone layout at the app's width only (every media query passes the build's rule)", () => {
    const stray: string[] = []
    for (const file of sheets) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
      const preludes = [...css.matchAll(/@media([^{;]+)\{/g), ...css.matchAll(/@custom-variant\s+[\w-]+\s*\(\s*@media\s+(.+)\)\s*;/g)]
      for (const match of preludes) {
        try {
          phoneLayoutMedia(match[1].trim())
        } catch {
          stray.push(`${rel(file)}: @media ${match[1].trim()}`)
        }
      }
    }
    expect(stray).toEqual([])
  })
})

describe("the app's code", () => {
  /** A media query string at a phone width, in code (never in a comment): the rule is phone-layout.ts's. */
  const WIDTH_QUERY = /\(\s*(?:(?:min-|max-)width\s*:\s*(?:76[6-9]|899|900)(?:\.\d+)?px|(?:min-|max-)width\s*:\s*48rem|width\s*(?:<=?|>=?)\s*(?:48rem|768px|900px))\s*\)/

  it("reads the phone layout from phone-layout.ts, never from a width of its own", () => {
    const found: string[] = []
    for (const file of walk(SRC, /\.tsx?$/)) {
      if (file.endsWith(join("lib", "phone-layout.ts"))) continue
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ""))
        .replace(/(^|[^:"'`])\/\/.*$/gm, "$1")
      code.split("\n").forEach((line, i) => {
        if (WIDTH_QUERY.test(line)) found.push(`${rel(file)}:${i + 1}: ${line.trim().slice(0, 120)}`)
      })
    }
    expect(found).toEqual([])
  })
})

describe("the build (Tailwind, then the rule)", () => {
  const input = `@import "tailwindcss" source(none); @source inline("flex sm:grid md:block max-md:hidden md:max-lg:flex lg:inline max-xl:flex"); @media (max-width: 767px) { .own { color: red } } @media (min-width: 768px) { .own { color: blue } }`
  const preludes = (css: string) => [...css.matchAll(/@media([^{]+)\{/g)].map((match) => match[1].trim())

  it("turns Tailwind's md / max-md and globals.css's 768 px into the rule in place, leaving the cascade's order as Tailwind made it", async () => {
    const from = join(SRC, "phone-layout-probe.css")
    const tailwind = preludes((await postcss([tailwindcss({ base: ROOT })]).process(input, { from })).css)
    const built = preludes((await postcss([tailwindcss({ base: ROOT }), phoneLayoutPostcss(SRC)]).process(input, { from })).css)
    expect(built).toEqual(tailwind.map(phoneLayoutMedia))
    expect(built).toContain(PHONE_QUERY)
    expect(built).toContain(WIDE_QUERY)
    expect(built).toContain("(width >= 40rem)")
    expect(built).toContain("(width >= 64rem)")
    expect(built.join(" ").replaceAll(PHONE_QUERY, "")).not.toMatch(/48rem|76[78]px/)
  })

  it("does the same to a production build's Tailwind, which writes the width the old way (not all and (min-width:48rem))", async () => {
    const from = join(SRC, "phone-layout-probe.css")
    const tailwind = preludes((await postcss([tailwindcss({ base: ROOT, optimize: true })]).process(input, { from })).css)
    const built = preludes((await postcss([tailwindcss({ base: ROOT, optimize: true }), phoneLayoutPostcss(SRC)]).process(input, { from })).css)
    expect(built).toEqual(tailwind.map(phoneLayoutMedia))
    expect(built.some((prelude) => prelude.includes(WIDE_QUERY))).toBe(true)
    expect(built.join(" ").replaceAll(PHONE_QUERY, "")).not.toMatch(/48rem|76[78]px/)
  })

  it("leaves a package's stylesheet to the package (the shared header's carries its own rule)", async () => {
    const { css } = await postcss([phoneLayoutPostcss(SRC)]).process("@media (width < 48rem) { .x { color: red } }", { from: join(ROOT, "node_modules/x/x.css") })
    expect(css).toContain("@media (width < 48rem)")
  })
})
