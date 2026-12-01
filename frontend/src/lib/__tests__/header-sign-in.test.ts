import { afterEach, describe, expect, it, vi } from "vitest"

const header = vi.hoisted(() => ({ mode: "default" as "default" | "white-label" | null }))
vi.mock("@/lib/shared-header", () => ({ sharedHeaderMode: () => header.mode }))

import { SWITCH_LIMIT_MS, adoptHeaderSignIn, askHeaderSignIn, listenForHeaderSignedIn, type SignInAdopter } from "../header-sign-in"

const SESSION = { access_token: "access-1", refresh_token: "refresh-1", user: { id: "user-b" } }

function adopter(session: typeof SESSION | null, setError: unknown = null) {
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    setSession: vi.fn(async () => ({ error: setError })),
  }
  return auth as typeof auth & SignInAdopter
}

const stops: Array<() => void> = []
function onWindow(name: string, listener: (event: Event) => void) {
  window.addEventListener(name, listener)
  stops.push(() => window.removeEventListener(name, listener))
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  header.mode = "default"
})

describe("asking the site header for its sign-in window", () => {
  it("asks with a cancelable event that carries the reason, and says the header took it", () => {
    const seen: Array<{ cancelable: boolean; detail: unknown }> = []
    onWindow("nodaro:open-sign-in", (event) => {
      seen.push({ cancelable: event.cancelable, detail: (event as CustomEvent).detail })
      event.preventDefault()
    })
    expect(askHeaderSignIn("action")).toBe(true)
    expect(seen).toEqual([{ cancelable: true, detail: { reason: "action" } }])
  })

  it("a header that does not take it leaves the caller to do what it always did", () => {
    const seen = vi.fn()
    onWindow("nodaro:open-sign-in", seen)
    expect(askHeaderSignIn("action")).toBe(false)
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it.each([null, "white-label"] as const)("never asks where the page shows no hosted header (%s)", (mode) => {
    header.mode = mode
    const seen = vi.fn((event: Event) => event.preventDefault())
    onWindow("nodaro:open-sign-in", seen)
    expect(askHeaderSignIn("action")).toBe(false)
    expect(seen).not.toHaveBeenCalled()
  })
})

describe("a sign-in the header completed in place", () => {
  it("is taken at once, so the header does not reload the page, and stops being taken once removed", () => {
    const onSignedIn = vi.fn()
    const stop = listenForHeaderSignedIn(onSignedIn)
    const first = new CustomEvent("nodaro:signed-in", { cancelable: true })
    window.dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(onSignedIn).toHaveBeenCalledTimes(1)

    stop()
    const second = new CustomEvent("nodaro:signed-in", { cancelable: true })
    window.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(false)
    expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  it("does nothing when the app already shows the person who signed in", async () => {
    const auth = adopter(SESSION)
    const reload = vi.fn()
    await adoptHeaderSignIn(auth, () => "user-b", reload)
    expect(auth.setSession).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("hands the auth client the session it just read, with no reload", async () => {
    const auth = adopter(SESSION)
    const reload = vi.fn()
    await adoptHeaderSignIn(auth, () => undefined, reload)
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "access-1", refresh_token: "refresh-1" })
    expect(reload).not.toHaveBeenCalled()
  })

  it("an app still showing someone else is given the new session and ends as the person who signed in", async () => {
    const auth = adopter(SESSION)
    const reload = vi.fn()
    let shown = "user-a"
    auth.setSession.mockImplementationOnce(async () => {
      shown = "user-b"
      return { error: null }
    })
    await adoptHeaderSignIn(auth, () => shown, reload)
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "access-1", refresh_token: "refresh-1" })
    expect(shown).toBe("user-b")
    expect(reload).not.toHaveBeenCalled()
  })

  it("an app that still shows someone else after the session was set reloads: it never stays as them", async () => {
    const auth = adopter(SESSION)
    const reload = vi.fn()
    await adoptHeaderSignIn(auth, () => "user-a", reload)
    expect(auth.setSession).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("leaves the session alone when the app switched while it was being read", async () => {
    const auth = adopter(SESSION)
    const reload = vi.fn()
    let shown: string | undefined
    auth.getSession.mockImplementationOnce(async () => {
      shown = "user-b"
      return { data: { session: SESSION } }
    })
    await adoptHeaderSignIn(auth, () => shown, reload)
    expect(auth.setSession).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("reloads when there is no session to read", async () => {
    const auth = adopter(null)
    const reload = vi.fn()
    await adoptHeaderSignIn(auth, () => undefined, reload)
    expect(auth.setSession).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads when the session could not be set and the app does not show the person", async () => {
    const reload = vi.fn()
    await adoptHeaderSignIn(adopter(SESSION, new Error("refused")), () => undefined, reload)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("does not reload after a failed set when the app shows the person after all", async () => {
    const auth = adopter(SESSION, new Error("refused"))
    const reload = vi.fn()
    let shown: string | undefined
    auth.setSession.mockImplementationOnce(async () => {
      shown = "user-b"
      return { error: new Error("refused") }
    })
    await adoptHeaderSignIn(auth, () => shown, reload)
    expect(reload).not.toHaveBeenCalled()
  })

  it("reloads when reading the session throws", async () => {
    const auth = adopter(SESSION)
    auth.getSession.mockRejectedValueOnce(new Error("storage"))
    const reload = vi.fn()
    await adoptHeaderSignIn(auth, () => undefined, reload)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  describe("the time limit", () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it("a set that never settles reloads the page once the limit is up, and only once", async () => {
      vi.useFakeTimers()
      const auth = adopter(SESSION)
      let settle: (value: { error: unknown }) => void = () => {}
      auth.setSession.mockImplementationOnce(() => new Promise<{ error: unknown }>((resolve) => (settle = resolve)))
      const reload = vi.fn()
      const switching = adoptHeaderSignIn(auth, () => undefined, reload)
      await vi.advanceTimersByTimeAsync(SWITCH_LIMIT_MS - 1)
      expect(reload).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(reload).toHaveBeenCalledTimes(1)
      await switching
      // The set answering late changes nothing: the page is already reloading.
      settle({ error: new Error("late") })
      await vi.advanceTimersByTimeAsync(0)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it("a read that never settles reloads the page once the limit is up", async () => {
      vi.useFakeTimers()
      const auth = adopter(SESSION)
      auth.getSession.mockImplementationOnce(() => new Promise(() => {}))
      const reload = vi.fn()
      const switching = adoptHeaderSignIn(auth, () => undefined, reload)
      await vi.advanceTimersByTimeAsync(SWITCH_LIMIT_MS)
      await switching
      expect(reload).toHaveBeenCalledTimes(1)
      expect(auth.setSession).not.toHaveBeenCalled()
    })

    it("a switch that finished in time leaves no reload behind", async () => {
      vi.useFakeTimers()
      const reload = vi.fn()
      await adoptHeaderSignIn(adopter(SESSION), () => undefined, reload)
      await vi.advanceTimersByTimeAsync(SWITCH_LIMIT_MS * 2)
      expect(reload).not.toHaveBeenCalled()
    })
  })
})
