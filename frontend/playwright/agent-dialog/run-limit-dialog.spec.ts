/**
 * The spending-limit dialog an outside app opens before it spends the person's credits, in real browser engines: the
 * real dialog and press rule (panel.tsx), framed by a page on another origin (host.html), at phone-sized panels.
 * Unit tests have no layout; this is where the dialog's layout, focus and presses meet a browser. Every wait here is
 * generous and no check is tighter in time than the rule itself: Allow works once the dialog has been on screen,
 * focused, with nothing pressed, for half a second.
 */
import { expect, test, type Frame, type Page } from "@playwright/test"

declare global {
  interface Window {
    __dialog?: { readonly open: (options?: { readonly long?: boolean }) => void; readonly answers: () => { readonly allows: number; readonly declines: number } }
  }
}

/** The host page at a panel size, with the panel framed from another origin; the panel's frame once its page is up. */
async function panelAt(page: Page, { w = 380, h = 640, lang = "en" }: { readonly w?: number; readonly h?: number; readonly lang?: string } = {}): Promise<Frame> {
  await page.goto(`/host.html?w=${w}&h=${h}&lang=${lang}`)
  await expect.poll(() => page.frames().find((f) => f.url().includes("/panel.html")) ?? null, { timeout: 30_000 }).not.toBeNull()
  const frame = page.frames().find((f) => f.url().includes("/panel.html"))!
  await frame.waitForFunction(() => typeof window.__dialog?.open === "function", null, { timeout: 30_000 })
  // The app's own faces, as globals.css loads them, before anything is measured: a font that does not load fails here
  // rather than leaving the layout checks to pass in a fallback face.
  const faces = await frame.evaluate(async () => {
    const loaded = await Promise.all(["16px 'Geist Variable'", "16px 'Geist Mono Variable'"].map((font) => document.fonts.load(font, "Allow 0123")))
    await document.fonts.ready
    return loaded.map((list) => list.filter((face) => face.status === "loaded").length)
  })
  for (const [i, n] of faces.entries()) expect(n, `${i === 0 ? "sans" : "mono"} face loaded from /fonts/`).toBeGreaterThan(0)
  return frame
}
/** Every font the page has asked for so far has loaded (or failed): the layout measured is the one it settles in. */
const fontsSettled = (frame: Frame) => frame.evaluate(async () => void (await document.fonts.ready))
/** The person presses in the panel: it has the focus, and they are at work in it. */
const pressInPanel = (frame: Frame) => frame.locator("#panel-button").click()
const open = (frame: Frame, long = false) => frame.evaluate((o) => window.__dialog!.open(o), { long })
const answers = (frame: Frame) => frame.evaluate(() => window.__dialog!.answers())
// The dialog's two buttons are Not now, then Allow, in that order in every language.
const allowOf = (frame: Frame) => frame.locator("dialog button").last()
const scrollingPartOf = (frame: Frame) => frame.locator('dialog [role="region"]').first()
const ready = (frame: Frame) => expect(allowOf(frame)).toHaveAttribute("aria-disabled", "false", { timeout: 10_000 })
/**
 * A mouse press and release at the centre of what `target` draws, as a person's: whether or not it says it works.
 * A press the very moment something new appears in a frame from another site can be dropped by the browser before it
 * reaches the frame (it hit-tests the frame a moment late): such a press would test nothing, so callers leave a moment.
 */
async function pressAt(page: Page, target: ReturnType<Frame["locator"]>) {
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

test.describe("at open, at phone-sized panels", () => {
  for (const { w, h } of [
    { w: 380, h: 640 },
    { w: 667, h: 375 },
  ]) {
    for (const long of [false, true]) {
      for (const lang of ["en", "he"]) {
        test(`${w}x${h}, ${long ? "the real caps" : "a short run"}, ${lang}: the app's name, the total, both buttons and the line under them are each what is drawn at their own centre, inside the panel`, async ({ page }) => {
          const frame = await panelAt(page, { w, h, lang })
          await pressInPanel(frame)
          await open(frame, long)
          await expect(allowOf(frame)).toBeVisible()
          // Past the moment a browser scrolls a dialog it shows modal.
          await page.waitForTimeout(500)
          await fontsSettled(frame)
          const parts = await frame.evaluate(() => {
            const d = document.querySelector("dialog")!
            const heading = d.querySelector("h2")!
            const [notNow, allow] = Array.from(d.querySelectorAll("button"))
            const line = d.querySelector('[aria-live="polite"]')!.parentElement!
            const seen = (el: Element) => {
              const r = el.getBoundingClientRect()
              const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
              return { drawn: at !== null && el.contains(at), inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth }
            }
            return { name: seen(heading), total: seen(heading.nextElementSibling!), notNow: seen(notNow!), allow: seen(allow!), line: seen(line) }
          })
          for (const [part, at] of Object.entries(parts)) expect(at, part).toEqual({ drawn: true, inside: true })
        })
      }
    }
  }
})

test.describe("Allow", () => {
  test("is not ready as the dialog opens; a deliberate press once it is allows, exactly once", async ({ page }) => {
    const frame = await panelAt(page)
    await pressInPanel(frame)
    await open(frame)
    const atFirstFrames = await frame.evaluate(
      () => new Promise<string | null>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector("dialog")!.querySelectorAll("button")[1]!.getAttribute("aria-disabled"))))),
    )
    expect(atFirstFrames).toBe("true")
    await ready(frame)
    await allowOf(frame).click()
    await expect.poll(() => answers(frame)).toEqual({ allows: 1, declines: 0 })
    await page.waitForTimeout(500)
    expect(await answers(frame)).toEqual({ allows: 1, declines: 0 })
  })

  test("never allows a press made as the dialog appears; one once it works does", async ({ page }) => {
    const frame = await panelAt(page)
    await pressInPanel(frame)
    await open(frame)
    await expect(allowOf(frame)).toBeVisible()
    // Well inside the half-second wait (and a press restarts it).
    await page.waitForTimeout(150)
    await pressAt(page, allowOf(frame))
    await page.waitForTimeout(300)
    expect(await answers(frame)).toEqual({ allows: 0, declines: 0 })
    await ready(frame)
    await allowOf(frame).click()
    await expect.poll(() => answers(frame)).toEqual({ allows: 1, declines: 0 })
  })

  test("never allows a press begun before it works, though it is let go once Allow works", async ({ page }) => {
    const frame = await panelAt(page)
    await pressInPanel(frame)
    await open(frame)
    const box = (await allowOf(frame).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    // Drawn working under the held press (nothing pressed, by the wait's rule, is no press held from before).
    await page.waitForTimeout(1_500)
    await page.mouse.up()
    await page.waitForTimeout(300)
    expect(await answers(frame)).toEqual({ allows: 0, declines: 0 })
  })

  test("is reached by Tab forward past the other controls: Enter on it never allows, Space does", async ({ page }) => {
    const frame = await panelAt(page)
    await pressInPanel(frame)
    await open(frame)
    await ready(frame)
    const allow = allowOf(frame)
    for (let i = 0; i < 15 && !(await allow.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab")
    await expect(allow).toBeFocused()
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    expect(await answers(frame)).toEqual({ allows: 0, declines: 0 })
    // Enter started the wait over. As Allow works again the focus moves off it to the dialog itself, and one Tab
    // brings it back, a fresh arrival: Space on it then allows.
    await ready(frame)
    await page.keyboard.press("Tab")
    await expect(allow).toBeFocused()
    await page.keyboard.press("Space")
    await expect.poll(() => answers(frame)).toEqual({ allows: 1, declines: 0 })
  })

  test("is never where a run of Shift+Tab ends, from the dialog itself or any control", async ({ page }) => {
    const frame = await panelAt(page)
    await pressInPanel(frame)
    await open(frame)
    await ready(frame)
    const allow = allowOf(frame)
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Shift+Tab")
      expect(await allow.evaluate((el) => el === document.activeElement), `Shift+Tab ${i + 1}`).toBe(false)
    }
    expect(await answers(frame)).toEqual({ allows: 0, declines: 0 })
  })
})

test.describe("a dialog opened while the page around the panel has the focus", () => {
  test("leaves that page its focus and typing; the first press in the panel only wakes it; a press once it works allows", async ({ page }) => {
    const frame = await panelAt(page)
    await page.locator("#host-input").click()
    await page.keyboard.type("ab")
    await open(frame)
    await expect(allowOf(frame)).toBeVisible()
    await page.keyboard.type("cd")
    await expect(page.locator("#host-input")).toHaveValue("abcd")
    await expect(page.locator("#host-input")).toBeFocused()
    // The first press, on Allow itself (not working yet): it only wakes the dialog.
    await page.waitForTimeout(500)
    await pressAt(page, allowOf(frame))
    await page.waitForTimeout(300)
    expect(await answers(frame)).toEqual({ allows: 0, declines: 0 })
    await ready(frame)
    await allowOf(frame).click()
    await expect.poll(() => answers(frame)).toEqual({ allows: 1, declines: 0 })
  })
})

test.describe("Escape", () => {
  for (const where of ["top", "bottom"] as const) {
    test(`declines exactly once with the part that scrolls at its ${where}`, async ({ page }) => {
      const frame = await panelAt(page, { w: 667, h: 375 })
      await pressInPanel(frame)
      await open(frame, true)
      await expect(allowOf(frame)).toBeVisible()
      await page.waitForTimeout(500)
      await scrollingPartOf(frame).evaluate((el, end) => {
        el.scrollTop = end ? el.scrollHeight : 0
      }, where === "bottom")
      await page.waitForTimeout(200)
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
      await expect.poll(() => answers(frame)).toEqual({ allows: 0, declines: 1 })
      await page.waitForTimeout(300)
      expect(await answers(frame)).toEqual({ allows: 0, declines: 1 })
    })
  }
})

test.describe("by touch", () => {
  test.use({ hasTouch: true })

  test("a tap on Allow once it works allows", async ({ page }) => {
    const frame = await panelAt(page)
    await frame.locator("#panel-button").tap()
    await open(frame)
    await ready(frame)
    await allowOf(frame).tap()
    await expect.poll(() => answers(frame)).toEqual({ allows: 1, declines: 0 })
  })
})

test.describe("a wheel over the dialog", () => {
  test("never scrolls the page around the panel: over the dark area around the card, its foot, or past the end of the part that scrolls", async ({ page }) => {
    const frame = await panelAt(page, { w: 667, h: 375 })
    await pressInPanel(frame)
    await open(frame, true)
    await expect(allowOf(frame)).toBeVisible()
    await page.waitForTimeout(500)
    await fontsSettled(frame)
    const card = (await frame.locator("dialog > div").first().boundingBox())!
    const frameBox = (await page.locator("#panel").boundingBox())!
    const points = {
      "the dark area around the card": { x: frameBox.x + 20, y: frameBox.y + frameBox.height / 2 },
      "the foot": { x: card.x + card.width / 2, y: card.y + card.height - 12 },
      "the part that scrolls": { x: card.x + card.width / 2, y: card.y + 60 },
    }
    for (const [where, at] of Object.entries(points)) {
      await page.mouse.move(at.x, at.y)
      for (let i = 0; i < 6; i++) {
        await page.mouse.wheel(0, 600)
        await page.waitForTimeout(80)
      }
      await page.waitForTimeout(200)
      expect(await page.evaluate(() => window.scrollY), where).toBe(0)
    }
  })
})
