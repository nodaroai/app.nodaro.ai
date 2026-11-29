// @test-watches frontend/index.html
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STAFF_BROWSER_KEY } from "../site-analytics"

/**
 * index.html's analytics loader, run for real against a stand-in window: it is
 * the one gate site-analytics.ts relies on, and the staff mark only works if it
 * reaches the data layer BEFORE the container's own start entry.
 */

const html = readFileSync(join(__dirname, "..", "..", "..", "..", "index.html"), "utf8")
const loader = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((body) => body.includes("function startAnalytics()")) ?? ""

interface Visit {
  readonly hostname?: string
  readonly pathname?: string
  readonly framed?: boolean
  readonly staffBrowser?: boolean
  /** The nodaro_consent cookie; default: everything allowed. "" is a page with no choice yet. */
  readonly consent?: string
  readonly gpc?: boolean
  readonly ids?: { readonly gtm?: string; readonly ga?: string; readonly clarity?: string }
}

/** What one run of the loader left behind: the data layer, the exposed GA identity, and the address of every script it added. */
interface LoaderRun {
  readonly dataLayer: unknown[]
  readonly exposed: unknown
  readonly scripts: readonly string[]
  /** The header tells a (new) choice; what it left behind is read again. */
  readonly choose: (choice: { measurement: boolean; recording: boolean; ads: boolean }) => LoaderRun
  readonly page: Record<string, unknown>
}

function runLoader(visit: Visit = {}): LoaderRun {
  const ids = visit.ids ?? { gtm: "GTM-TEST99", ga: "G-TEST1234" }
  const script = loader
    .replace("%VITE_CLARITY_ID%", ids.clarity ?? "")
    .replace("%VITE_GTM_ID%", ids.gtm ?? "")
    .replace("%VITE_GA_ID%", ids.ga ?? "")
  const fakeWindow: Record<string, unknown> = {
    location: { hostname: visit.hostname ?? "app.nodaro.ai", pathname: visit.pathname ?? "/projects" },
    localStorage: { getItem: (key: string) => (visit.staffBrowser && key === STAFF_BROWSER_KEY ? "1" : null) },
  }
  fakeWindow.self = fakeWindow
  const listeners: (() => void)[] = []
  fakeWindow.addEventListener = (name: string, listener: () => void) => {
    if (name === "nodaro:consent") listeners.push(listener)
  }
  fakeWindow.top = visit.framed ? {} : fakeWindow
  const created: { src?: string }[] = []
  const fakeDocument = {
    cookie: visit.consent ?? "a=1; nodaro_consent=1.out.111.e.1790000000; b=2",
    prerendering: false,
    addEventListener: () => {},
    createElement: () => {
      const element: { src?: string } = {}
      created.push(element)
      return element
    },
    getElementsByTagName: () => [{ parentNode: { insertBefore: () => {} } }],
  }
  // The loader is a classic script: give it the globals it reads, nothing else.
  new Function("window", "document", "navigator", script)(fakeWindow, fakeDocument, { globalPrivacyControl: visit.gpc === true })
  const now = (): LoaderRun => ({
    dataLayer: (fakeWindow.dataLayer as unknown[]) ?? [],
    exposed: fakeWindow.__NODARO_GA__,
    scripts: created.map((element) => element.src ?? ""),
    page: fakeWindow,
    choose: (choice) => {
      fakeWindow.__NODARO_CONSENT__ = choice
      for (const listener of listeners) listener()
      return now()
    },
  })
  return now()
}

const CLARITY = "https://www.clarity.ms/tag/clartest01"
const GTM = "https://www.googletagmanager.com/gtm.js?id=GTM-TEST99"
const YES = { measurement: true, recording: true, ads: true }

/** Every id configured, Clarity's included, as a production build has them. */
const ALL_IDS = { gtm: "GTM-TEST99", ga: "G-TEST1234", clarity: "clartest01" }

const describeEntry = (entry: unknown): unknown =>
  Object.prototype.toString.call(entry) === "[object Arguments]" ? ["command", ...Array.from(entry as ArrayLike<unknown>)] : (entry as { event?: unknown }).event

describe("index.html analytics loader", () => {
  it("is found", () => {
    expect(loader).toContain("startAnalytics")
  })

  it("exposes the measurement id where it loads the container", () => {
    expect(runLoader().exposed).toEqual({ measurementId: "G-TEST1234", internal: false })
  })

  it("marks a staff browser's traffic internal before the container's start entry, and says so", () => {
    const staff = runLoader({ staffBrowser: true })
    expect(staff.dataLayer.map(describeEntry).slice(1)).toEqual([
      ["command", "set", { traffic_type: "internal" }],
      "gtm.js",
    ])
    expect(staff.exposed).toEqual({ measurementId: "G-TEST1234", internal: true })
    expect(runLoader().dataLayer.map(describeEntry).slice(1)).toEqual(["gtm.js"])
  })

  it("exposes nothing, and marks nothing, wherever it does not load the container", () => {
    for (const visit of [
      { hostname: "localhost" },
      { hostname: "next.app.nodaro.ai" },
      { pathname: "/app/some-app" },
      { framed: true },
      { ids: { gtm: "", ga: "G-TEST1234" } },
    ] satisfies Visit[]) {
      const run = runLoader({ ...visit, staffBrowser: true })
      expect(run.exposed, JSON.stringify(visit)).toBeUndefined()
      expect(run.dataLayer.map(describeEntry), JSON.stringify(visit)).not.toContainEqual(["command", "set", { traffic_type: "internal" }])
    }
  })

  it("with no measurement id configured: still loads the container, but exposes nothing and marks nothing", () => {
    const run = runLoader({ ids: { gtm: "GTM-TEST99", ga: "" }, staffBrowser: true })
    expect(run.exposed).toBeUndefined()
    expect(run.dataLayer.map(describeEntry).slice(1)).toEqual(["gtm.js"])
  })

  // Flow's production pages have two hosts: flow.nodaro.ai, their own, and
  // app.nodaro.ai, which keeps serving them in full. Both are measured.
  it("loads Clarity and Tag Manager on both of Flow's production hosts", () => {
    for (const hostname of ["app.nodaro.ai", "flow.nodaro.ai"]) {
      const run = runLoader({ hostname, ids: ALL_IDS })
      expect(run.scripts, hostname).toEqual([
        "https://www.clarity.ms/tag/clartest01",
        "https://www.googletagmanager.com/gtm.js?id=GTM-TEST99",
      ])
      expect(run.exposed, hostname).toEqual({ measurementId: "G-TEST1234", internal: false })
    }
  })

  // No third-party script on any staging host, and a local build must not send
  // its traffic to the live property either.
  it("loads neither on a staging host, the site's staging, a local build or a look-alike host", () => {
    for (const hostname of ["next.app.nodaro.ai", "next.flow.nodaro.ai", "next.nodaro.ai", "localhost", "flow.nodaro.ai.example.com", "notflow.nodaro.ai"]) {
      const run = runLoader({ hostname, ids: ALL_IDS, staffBrowser: true })
      expect(run.scripts, hostname).toEqual([])
      expect(run.exposed, hostname).toBeUndefined()
    }
  })
})

describe("the visitor's privacy choice", () => {
  it("starts nothing while there is no choice, and what is allowed once the header tells one", () => {
    for (const consent of ["", "nodaro_consent=garbage", "nodaro_consent=1.in.11.e.1", "xnodaro_consent=1.out.111.e.1790000000"]) {
      const run = runLoader({ ids: ALL_IDS, consent })
      expect(run.scripts, consent).toEqual([])
      expect(run.exposed, consent).toBeUndefined()
      expect(run.choose(YES).scripts, consent).toEqual([CLARITY, GTM])
    }
  })

  it("starts only what was allowed", () => {
    const of = (bits: string) => runLoader({ ids: ALL_IDS, consent: `nodaro_consent=1.in.${bits}.e.1790000000` })
    expect(of("000").scripts).toEqual([])
    expect(of("010").scripts).toEqual([CLARITY])
    expect(of("100").scripts).toEqual([GTM])
    expect(of("001").scripts).toEqual([GTM])
  })

  it("tells the Google tags what each may do before the container, and keeps measurement off with ads alone", () => {
    const ads = runLoader({ ids: ALL_IDS, consent: "nodaro_consent=1.in.001.e.1790000000" })
    expect(ads.dataLayer.map(describeEntry)[0]).toEqual([
      "command",
      "consent",
      "default",
      { analytics_storage: "denied", ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" },
    ])
    expect(ads.page["ga-disable-G-TEST1234"]).toBe(true)
    expect(ads.exposed).toBeUndefined()
    const both = ads.choose(YES)
    expect(both.page["ga-disable-G-TEST1234"]).toBe(false)
    expect(both.exposed).toEqual({ measurementId: "G-TEST1234", internal: false })
    expect(both.scripts).toEqual([GTM, CLARITY])
  })

  it("a later no stops the recording and the measurement, and a yes after it starts them again", () => {
    const run = runLoader({ ids: ALL_IDS })
    const calls: unknown[][] = []
    run.page.clarity = (...args: unknown[]) => calls.push(args)
    const off = run.choose({ measurement: false, recording: false, ads: false })
    expect(calls[0]).toEqual(["stop"])
    expect(calls[1]).toEqual(["consentv2", { ad_Storage: "denied", analytics_Storage: "denied" }])
    expect(off.page["ga-disable-G-TEST1234"]).toBe(true)
    expect(off.exposed).toBeUndefined()
    const on = off.choose(YES)
    expect(calls[2]).toEqual(["start"])
    expect(on.exposed).toEqual({ measurementId: "G-TEST1234", internal: false })
    expect(on.scripts).toEqual([CLARITY, GTM])
  })

  it("Global Privacy Control is a no, whatever is stored or told", () => {
    const run = runLoader({ ids: ALL_IDS, gpc: true })
    expect(run.scripts).toEqual([])
    expect(run.choose(YES).scripts).toEqual([])
  })
})
