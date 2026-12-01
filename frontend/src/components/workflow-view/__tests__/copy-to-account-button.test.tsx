import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"

const auth = vi.hoisted(() => ({ userId: undefined as string | undefined }))
const importer = vi.hoisted(() => ({
  importFrom: vi.fn(async (read: () => Promise<string>) => {
    await read()
  }),
  isImporting: false,
}))
vi.mock("@/hooks/use-auth", () => ({ useCachedUserId: () => auth.userId }))
vi.mock("@/hooks/use-import-workflow-json", () => ({ useImportWorkflowJson: () => importer }))
vi.mock("@/lib/api", () => ({ workflowViewExportPath: (token: string) => `https://api.test/v1/workflow-views/${token}/export` }))
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }))
const header = vi.hoisted(() => ({ mode: null as "default" | "white-label" | null }))
vi.mock("@/lib/shared-header", () => ({ sharedHeaderMode: () => header.mode }))

import { CopyToAccountButton } from "../copy-to-account-button"

const TOKEN = "t".repeat(43)

let path = ""
function Where() {
  path = useLocation().pathname
  return null
}

function renderButton() {
  return render(
    <MemoryRouter initialEntries={[`/view/${TOKEN}`]}>
      <CopyToAccountButton token={TOKEN} />
      <Where />
    </MemoryRouter>,
  )
}

/** Stands in for the site header: counts the asks for its sign-in window, and takes them or not. */
function headerWindow(takes: boolean) {
  const asked = vi.fn((event: Event) => {
    if (takes) event.preventDefault()
  })
  window.addEventListener("nodaro:open-sign-in", asked)
  return { asked, stop: () => window.removeEventListener("nodaro:open-sign-in", asked) }
}

describe("CopyToAccountButton", () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ ok: true, text: async () => '{"nodes":[],"edges":[]}' })
    vi.stubGlobal("fetch", fetchMock)
    importer.importFrom.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    auth.userId = undefined
    header.mode = null
  })

  it("signed out: a link to sign in that comes back to this page, and nothing is fetched or imported", () => {
    renderButton()
    const link = screen.getByRole("link", { name: "workflowView.signInToCopy" })
    expect(link).toHaveAttribute("href", `/login?redirect=${encodeURIComponent(`/view/${TOKEN}`)}`)
    expect(screen.queryByRole("button")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("signed in: imports the owner's saved copy, read without the session", async () => {
    auth.userId = "user-1"
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "workflowView.copyToAccount" }))
    await waitFor(() => expect(importer.importFrom).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith(`https://api.test/v1/workflow-views/${TOKEN}/export`, { credentials: "omit" })
  })

  it("signed in: a saved copy that is gone fails the import instead of importing nothing", async () => {
    auth.userId = "user-1"
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => "" })
    let failure: unknown = null
    importer.importFrom.mockImplementationOnce(async (read) => {
      await read().catch((err: unknown) => {
        failure = err
      })
    })
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "workflowView.copyToAccount" }))
    await waitFor(() => expect(failure).toBeInstanceOf(Error))
  })

  describe("signed out, under the site header", () => {
    beforeEach(() => {
      header.mode = "default"
    })

    it("asks the header for its sign-in window and stays on the page when it opens", () => {
      const { asked, stop } = headerWindow(true)
      renderButton()
      fireEvent.click(screen.getByRole("link", { name: "workflowView.signInToCopy" }))
      stop()
      expect(asked).toHaveBeenCalledTimes(1)
      expect((asked.mock.calls[0][0] as CustomEvent).detail).toEqual({ reason: "action" })
      expect(path).toBe(`/view/${TOKEN}`)
    })

    it("goes to the sign-in page as before when the header does not open its window", () => {
      const { asked, stop } = headerWindow(false)
      renderButton()
      fireEvent.click(screen.getByRole("link", { name: "workflowView.signInToCopy" }))
      stop()
      expect(asked).toHaveBeenCalledTimes(1)
      expect(path).toBe("/login")
    })

    it("a click meant for a new tab is left to the link", () => {
      const { asked, stop } = headerWindow(true)
      renderButton()
      // The test page has no other tab to open: the browser's own handling of the link stops here.
      window.addEventListener("click", (event) => event.preventDefault(), { once: true })
      fireEvent.click(screen.getByRole("link", { name: "workflowView.signInToCopy" }), { metaKey: true })
      stop()
      expect(asked).not.toHaveBeenCalled()
    })
  })

  it("signed out, with no site header: the link goes to the sign-in page and nothing is asked", () => {
    const { asked, stop } = headerWindow(true)
    renderButton()
    fireEvent.click(screen.getByRole("link", { name: "workflowView.signInToCopy" }))
    stop()
    expect(asked).not.toHaveBeenCalled()
    expect(path).toBe("/login")
  })
})
