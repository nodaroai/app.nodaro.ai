/**
 * The app's phone layout, ONE rule (decided 2026-11-30): below the app's own width, OR a touch screen (a coarse
 * pointer) whose SHORT side is under 500 px. So a phone held sideways (667 × 375, 844 × 390, 932 × 430) keeps the
 * phone's layout at any width, and no tablet gets it (an iPad mini's short side is 744 px). The short side is the
 * SCREEN's (`device-width` / `device-height`, the media features of `screen.width` / `screen.height`), never the
 * window's: a tablet's on-screen keyboard shrinks the window, not the screen, so it never flips the layout while
 * someone types. A mouse is never a phone at any height.
 *
 * The app keeps its two widths and adds only the touch clause:
 *  - the pages (the sidebar, the dashboard, the app runner, the admin) switch at Tailwind's `md` (48rem, 768 px):
 *    `PHONE_QUERY` / `WIDE_QUERY`;
 *  - the canvas editor, the app runner's phone shell and the presentation's columns switch on a touch screen under
 *    900 px wide (`useIsMobile`): `TOUCH_PHONE_QUERY`. A phone held sideways at 932 × 430 was the desktop editor
 *    (a 384 px side panel on a 430 px tall screen); it is the phone editor now.
 *
 * It is a media query, so CSS reads it before the first paint (no script, no flash from the wide layout to the
 * phone's), and JS reads the same answer with `matchMedia`.
 *
 * Where it is read:
 *  - JS: `PHONE_QUERY` / `WIDE_QUERY` (the app runner's sidebar), `TOUCH_PHONE_QUERY` (`useIsMobile`), and the
 *    header's box while its chunk loads (`headerPhoneQuery`, `components/layout/site-header-slot.tsx`);
 *  - CSS, written at the app's width: `md:` / `max-md:` (Tailwind's `(width >= 48rem)` / `(width < 48rem)`, and a
 *    production build's `(min-width:48rem)` / `not all and (min-width:48rem)`) and globals.css's
 *    `(min-width: 768px)` / `(max-width: 767px)`. The build (`phoneLayoutPostcss`, vite.config.ts) turns each into
 *    the rule in place, so no rule moves in the cascade; any other spelling of that width (767.98px, 768px as a
 *    max-width, 47.99rem…) fails the build.
 *
 * Left as they are, as tweaks inside either layout: `sm:` (640 px), `lg:` (1024 px), the dialogs' 640 px checks, the
 * tutorials' own widths and every container query (`@max-[760px]:`, which follow their box, not the screen).
 */

/**
 * A touch screen whose short side is under 500 px: a phone, however it is held. Spelled exactly as the shared header
 * spells it (its `SHORT_TOUCH_SCREEN`; `__tests__/phone-layout.test.ts` holds the spelling).
 */
export const SHORT_TOUCH_SCREEN = "((pointer:coarse) and ((device-width<500px) or (device-height<500px)))"

/** The app's width alone (Tailwind's `md`): the shared header's phone switch on a header that has not opted in. */
export const PHONE_WIDTH_QUERY = "(width < 48rem)"

/**
 * The pages' phone layout, as one media condition (one pair of outer parentheses, so `${PHONE_QUERY} and (…)`
 * composes). Its width part comes first and is written as Tailwind compiles `max-md:` (rem-based, so it never parts
 * from the stylesheets under a non-default browser font size).
 */
export const PHONE_QUERY = `(${PHONE_WIDTH_QUERY} or ${SHORT_TOUCH_SCREEN})`

/** Everything that is not the pages' phone layout: the wide (tablet and desktop) layout, Tailwind's `md:`. */
export const WIDE_QUERY = `(not ${PHONE_QUERY})`

/**
 * The editor's phone layout (`useIsMobile`): a touch screen under 900 px wide, or a short touch screen at any width.
 * A coarse pointer either way, so a desktop window resized narrow keeps the desktop editor. A phone's "Request Desktop
 * Site" (a viewport of about 980 px) used to turn the phone editor off; the screen's short side is still a phone's,
 * so it no longer does, the same as the pages and the shared header.
 */
export const TOUCH_PHONE_QUERY = `(((max-width: 899px) and (pointer: coarse)) or ${SHORT_TOUCH_SCREEN})`

/**
 * Whether each shared header draws its phone row on a phone held sideways. The npm header (a white-label
 * deployment's) is told so here (`sidewaysPhone`, `ee/shell/white-label-header.tsx`), together with the pages. The
 * hosted header decides it itself, from its page table: it follows once its release lists this app's pages; until
 * then it switches on the width alone. Flip `hosted` in the same change that bumps the header's pin to that release.
 */
export const HEADER_SIDEWAYS = { hosted: false, whiteLabel: true } as const

/** The phone switch of the header that draws on this page: its box while its chunk loads must match what it draws. */
export function headerPhoneQuery(mode: "default" | "white-label"): string {
  return HEADER_SIDEWAYS[mode === "default" ? "hosted" : "whiteLabel"] ? PHONE_QUERY : PHONE_WIDTH_QUERY
}

/** The rules in place, longest first (the wide query holds the phone's), so a prelude already rewritten is left as it is. */
const RULES = [WIDE_QUERY, PHONE_QUERY] as const
/**
 * Each spelling of the app's width, and the rule it becomes. A production build's Tailwind (its Lightning CSS pass)
 * writes `md:` as `(min-width:48rem)` and `max-md:` as `not all and (min-width:48rem)`, which is the negation of the
 * wide rule, so it is the phone rule too.
 */
const WIDTHS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\(\s*width\s*<\s*(?:48rem|768px)\s*\)/g, RULES.indexOf(PHONE_QUERY)],
  [/\(\s*max-width\s*:\s*767px\s*\)/g, RULES.indexOf(PHONE_QUERY)],
  [/\(\s*(?:width\s*>=|min-width\s*:)\s*(?:48rem|768px)\s*\)/g, RULES.indexOf(WIDE_QUERY)],
]
/** Any other spelling of that width (767.98px, 768px as a max-width, 769px, 47.99rem…): never written, so a stray one fails the build. */
const OTHER_WIDTH = /(?<![\w-])(?:min-|max-)?width\s*(?::|<=?|>=?)\s*(?:76[6-9](?:\.\d+)?px|4[78](?:\.\d+)?rem)/
const MARK = "\u0000"
const marked = (index: number) => `${MARK}${index}${MARK}`

/**
 * One `@media` prelude with the app's width turned into the rule. A prelude that already holds the rule is left as
 * it is (a stylesheet processed twice is unchanged). Throws on any other spelling of the width.
 */
export function phoneLayoutMedia(prelude: string): string {
  let out = RULES.reduce((text, rule, index) => text.split(rule).join(marked(index)), prelude)
  for (const [width, index] of WIDTHS) out = out.replace(width, marked(index))
  if (OTHER_WIDTH.test(out)) {
    throw new Error(
      `@media ${prelude}: a phone width the app does not use. The phone layout is Tailwind's md (max-md: / md:, or (max-width: 767px) / (min-width: 768px)); the build turns it into the phone rule (src/lib/phone-layout.ts)`,
    )
  }
  return out.split(MARK).map((part, n) => (n % 2 === 1 ? RULES[Number(part)] : part)).join("")
}

interface AtRuleLike {
  params: string
  error(message: string): Error
}
interface RootLike {
  source?: { input?: { file?: string } }
  walkAtRules(name: string, callback: (rule: AtRuleLike) => void): void
}

/**
 * The PostCSS plugin that applies `phoneLayoutMedia` to every `@media` of the app's own stylesheets (under `src/`),
 * after Tailwind has compiled them (`OnceExit`), so Tailwind's breakpoints keep their place in the cascade. A
 * package's stylesheet (`node_modules`) is its own: the shared header's carries its own rule.
 */
export function phoneLayoutPostcss(srcDir: string) {
  const own = `${srcDir.replace(/\/+$/, "")}/`
  return {
    postcssPlugin: "nodaro-phone-layout",
    OnceExit(root: RootLike) {
      const file = root.source?.input?.file ?? ""
      if (!file.startsWith(own)) return
      root.walkAtRules("media", (rule) => {
        try {
          rule.params = phoneLayoutMedia(rule.params)
        } catch (error) {
          throw rule.error((error as Error).message)
        }
      })
    },
  }
}
