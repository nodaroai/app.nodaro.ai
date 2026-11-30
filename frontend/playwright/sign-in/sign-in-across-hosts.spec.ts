/**
 * Sign-in across Nodaro's sites, in a real browser against the live sites.
 *
 * One session is shared by every Nodaro site (one cookie on the shared
 * domain), and a sign-in the auth server returns as failed lands on the app's
 * root address whichever site it began on. These tests hold both ends:
 *
 * - signed out (always run, nothing needed): the failure address is never a
 *   dead end, and a guarded page keeps its way back;
 * - signed in (run only with a test account, see below): no site asks a
 *   signed-in person to sign in again, a sign-in page sends them on to where
 *   they were going, and the failure address continues to the projects.
 *
 * The signed-in tests never open Google. They sign a dedicated test account in
 * with its password, through the same library the sites use, and seed the
 * cookies it writes on the shared domain. They are skipped unless all four of
 * these are set:
 *
 *   E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY   the sites' auth project
 *   E2E_SIGN_IN_EMAIL, E2E_SIGN_IN_PASSWORD   the test account
 *
 * The sites default to production and can be pointed elsewhere:
 *   E2E_APP_ORIGIN, E2E_FLOW_ORIGIN, E2E_SITE_ORIGIN, E2E_TOOLS_ORIGIN,
 *   E2E_STUDIO_ORIGIN, E2E_COOKIE_DOMAIN
 *
 * Run: cd frontend && npm run test:sign-in
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test"
import { createServerClient } from "@supabase/ssr"

const APP = process.env.E2E_APP_ORIGIN ?? "https://app.nodaro.ai"
const FLOW = process.env.E2E_FLOW_ORIGIN ?? "https://flow.nodaro.ai"
const SITE = process.env.E2E_SITE_ORIGIN ?? "https://nodaro.ai"
const TOOLS = process.env.E2E_TOOLS_ORIGIN ?? "https://tools.nodaro.ai"
const STUDIO = process.env.E2E_STUDIO_ORIGIN ?? "https://studio.nodaro.ai"
const COOKIE_DOMAIN = process.env.E2E_COOKIE_DOMAIN ?? ".nodaro.ai"

const ACCOUNT = {
  url: process.env.E2E_SUPABASE_URL ?? "",
  anonKey: process.env.E2E_SUPABASE_ANON_KEY ?? "",
  email: process.env.E2E_SIGN_IN_EMAIL ?? "",
  password: process.env.E2E_SIGN_IN_PASSWORD ?? "",
}
const HAS_ACCOUNT = Object.values(ACCOUNT).every((value) => value !== "")

/** The address the auth server returns a sign-in to when it cannot use its OAuth state. */
const FAILED_RETURN = `${APP}/?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+not+found+or+expired`

/** How long a page is watched for a late redirect to a sign-in page. */
const SETTLE_MS = 6_000

const isSignInPage = (url: URL) => /(^|\/)login\/?$/.test(url.pathname)

/** The page stays off every sign-in page while it settles. */
async function expectNoSignInPage(page: Page) {
  const arrived = await page
    .waitForURL(isSignInPage, { timeout: SETTLE_MS })
    .then(() => true)
    .catch(() => false)
  expect(arrived, `asked to sign in at ${page.url()}`).toBe(false)
}

/** The page settles at `target` (origin and path), off every sign-in page. */
async function expectLandsOn(page: Page, target: string) {
  const want = new URL(target)
  await page.waitForURL((url) => url.origin === want.origin && url.pathname.replace(/\/$/, "") === want.pathname.replace(/\/$/, ""), {
    timeout: 20_000,
  })
  await expectNoSignInPage(page)
}

/** Sign the test account in with its password and seed the cookies the sites' own library writes for it. */
async function signIn(context: BrowserContext) {
  const jar = new Map<string, string>()
  const client = createServerClient(ACCOUNT.url, ACCOUNT.anonKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) {
          if (value) jar.set(name, value)
          else jar.delete(name)
        }
      },
    },
  })
  const { error } = await client.auth.signInWithPassword({ email: ACCOUNT.email, password: ACCOUNT.password })
  if (error) throw new Error(`the test account could not sign in: ${error.message}`)
  expect(jar.size, "the sign-in wrote no session cookie").toBeGreaterThan(0)
  await context.addCookies(
    [...jar].map(([name, value]) => ({ name, value, domain: COOKIE_DOMAIN, path: "/", secure: true, sameSite: "Lax" as const })),
  )
}

/** The session cookie is still in the browser: no site signed the person out on the way. */
async function expectStillSignedIn(context: BrowserContext) {
  const cookies = await context.cookies(APP)
  expect(cookies.some((cookie) => /^sb-.+-auth-token/.test(cookie.name) && cookie.value !== "")).toBe(true)
}

test.describe("signed out", () => {
  test("the failure address is not a dead end: it says so and offers the sign-in again", async ({ page, context }) => {
    // The retry must reach the auth server; it is stopped there so the test never opens Google.
    let retried: URL | null = null
    await context.route("**/auth/v1/authorize**", (route) => {
      retried = new URL(route.request().url())
      return route.abort()
    })

    await page.goto(FAILED_RETURN)
    await page.waitForURL(isSignInPage, { timeout: 20_000 })
    expect(new URL(page.url()).searchParams.has("error")).toBe(false)

    const notice = page.getByRole("alert")
    await expect(notice).toBeVisible()
    await notice.getByRole("button").click()
    await expect.poll(() => retried?.searchParams.get("provider"), { timeout: 15_000 }).toBe("google")
    expect(retried!.searchParams.get("redirect_to")).toContain(new URL(APP).host)
  })

  test("a guarded page asks for the sign-in and keeps the way back", async ({ page }) => {
    await page.goto(`${APP}/projects`)
    await page.waitForURL(isSignInPage, { timeout: 20_000 })
    expect(new URL(page.url()).searchParams.get("redirect")).toBe("/projects")
  })
})

test.describe("signed in", () => {
  test.skip(!HAS_ACCOUNT, "needs the test account (E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY, E2E_SIGN_IN_EMAIL, E2E_SIGN_IN_PASSWORD)")

  test.beforeEach(async ({ context }) => {
    await signIn(context)
  })

  test("the failure address continues to the projects", async ({ page, context }) => {
    await page.goto(FAILED_RETURN)
    await expectLandsOn(page, `${APP}/projects`)
    await expectStillSignedIn(context)
  })

  for (const address of [`${APP}/projects`, `${FLOW}/projects`, `${STUDIO}/`]) {
    test(`no sign-in page at ${address}`, async ({ page, context }) => {
      await page.goto(address)
      await expectNoSignInPage(page)
      await expectStillSignedIn(context)
    })
  }

  for (const target of [`${SITE}/video`, `${SITE}/he/video`, `${TOOLS}/video/remake`]) {
    test(`the site's sign-in page sends a signed-in person on to ${target}`, async ({ page, context }) => {
      await page.goto(`${SITE}/login?redirect=${encodeURIComponent(target)}`)
      await expectLandsOn(page, target)
      await expectStillSignedIn(context)
    })
  }

  test("signed in on the app, then the site: still signed in", async ({ page, context }) => {
    await page.goto(`${APP}/projects`)
    await expectNoSignInPage(page)
    await page.goto(`${SITE}/video`)
    await expectNoSignInPage(page)
    await expectStillSignedIn(context)
  })
})
