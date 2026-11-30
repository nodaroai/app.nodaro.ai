/**
 * Entering a month's amount: what counts as one, what is typed while another is
 * being saved, what could not be saved, taking one away, and where the keyboard
 * is afterwards.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query"
import { useState } from "react"
import { AmountsDialog, amountOf } from "../amounts-dialog"
import { __forgetLanguage } from "../language"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<object>()), hasAdmin: () => true, hasCredits: () => true }))

const h = {
  entered: [] as readonly unknown[],
  saved: [] as unknown[],
  /** Lets a save end. */
  end: null as null | (() => void),
  slow: false,
  /** Refuses a save of this much. */
  refuse: undefined as number | null | undefined,
  /** No answer comes to a save until it is given up on. */
  silent: false,
  /** How often the list was read. */
  reads: 0,
}

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  __forgetLanguage("en")
  h.entered = []
  h.saved = []
  h.slow = false
  h.end = null
  h.refuse = undefined
  h.silent = false
  h.reads = 0
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
    if (init.method === "PUT") {
      const amount = JSON.parse(String(init.body)) as { usd: number | null }
      h.saved.push(amount)
      if (h.slow) await new Promise<void>((r) => (h.end = r))
      if (h.silent) await new Promise<void>((_, no) => init.signal?.addEventListener("abort", () => no(init.signal?.reason)))
      if (h.refuse !== undefined && amount.usd === h.refuse) return new Response("", { status: 500 })
      return new Response(JSON.stringify({ data: { saved: true } }), { status: 200 })
    }
    h.reads += 1
    return new Response(JSON.stringify({ data: h.entered }), { status: 200 })
  }))
})

function Opener() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Enter provider invoices
      </button>
      {open && <AmountsDialog book="provider-invoices" onClose={() => setOpen(false)} />}
    </>
  )
}

async function openDialog(): Promise<HTMLElement> {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Opener />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole("button", { name: "Enter provider invoices" }))
  return screen.findByRole("dialog")
}

describe("an amount", () => {
  it("is dollars and cents, thousands parted or not", () => {
    expect(["0", "12", "12.5", "1250.50", "1,250.50", "$1,234,567.89", " $ 40 "].map(amountOf)).toEqual([0, 12, 12.5, 1250.5, 1250.5, 1_234_567.89, 40])
    expect(amountOf("  ")).toBeNull()
  })

  it("is none where it may be read two ways, or is too much", () => {
    expect(["12,50", "1.234,56", "1,2345", "12.505", "1e5", "0x10", "-5", "12 50", "abc", "999999999"].map(amountOf)).toEqual(Array(10).fill(undefined))
  })
})

describe("the dialog", () => {
  it("says so of what is no amount, and saves nothing", async () => {
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("Dollars"), "12,50{Enter}")
    expect(within(dialog).getByLabelText("Dollars")).toHaveAccessibleDescription("That is not an amount: write it as 1250.50.")
    expect(within(dialog).getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true")
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(h.saved).toEqual([])
  })

  it("is not closed while an amount is being saved, so what became of it is seen", async () => {
    h.slow = true
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("Dollars"), "100{Enter}")
    await within(dialog).findByRole("button", { name: "Saving…" })
    await userEvent.keyboard("{Escape}")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    h.end?.()
    await within(dialog).findByRole("button", { name: "Save" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("says which amount could not be saved, until that one is", async () => {
    h.refuse = 1200
    const dialog = await openDialog()
    const box = within(dialog).getByLabelText("Dollars")
    const of = within(dialog).getByLabelText("Provider")
    const [first, second] = within(of).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)
    await userEvent.type(box, "1200{Enter}")
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/^Not saved: KIE, [A-Z][a-z]{2} 20\d\d, \$1,200\.00\. Failed to save the amount$/)
    // What was typed is there to be sent again.
    expect(box).toHaveValue("1200")
    await userEvent.selectOptions(of, second!)
    await userEvent.clear(box)
    await userEvent.type(box, "300{Enter}")
    await waitFor(() => expect(box).toHaveValue(""))
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Not saved: KIE")
    h.refuse = undefined
    await userEvent.selectOptions(of, first!)
    await userEvent.type(box, "1200{Enter}")
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull())
  })

  it("says it again when it could not be saved again", async () => {
    h.refuse = 1200
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("Dollars"), "1200{Enter}")
    const first = await within(dialog).findByRole("alert")
    await userEvent.type(within(dialog).getByLabelText("Dollars"), "{Enter}")
    // The same words in the same place would not be read out.
    await waitFor(() => expect(within(dialog).getByRole("alert")).not.toBe(first))
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Not saved: KIE")
  })

  it("gives up where no answer comes, says that it may have been saved, and reads the list again", async () => {
    const gaveUp = new AbortController()
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(gaveUp.signal)
    try {
      h.silent = true
      const dialog = await openDialog()
      await userEvent.type(within(dialog).getByLabelText("Dollars"), "100{Enter}")
      await waitFor(() => expect(h.saved).toHaveLength(1))
      expect(timeout).toHaveBeenCalledWith(30_000)
      const reads = h.reads
      gaveUp.abort(new DOMException("signal timed out", "TimeoutError"))
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(/^No answer came about KIE, [A-Z][a-z]{2} 20\d\d, \$100\.00: the list says whether it was saved\.$/)
      await waitFor(() => expect(h.reads).toBe(reads + 1))
    } finally {
      timeout.mockRestore()
    }
  })

  it("says so at once where there is no connection, rather than wait for one with the dialog shut in", async () => {
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      if (init?.method === "PUT") throw new TypeError("Failed to fetch")
      return new Response(JSON.stringify({ data: h.entered }), { status: 200 })
    })
    const dialog = await openDialog()
    onlineManager.setOnline(false)
    try {
      await userEvent.type(within(dialog).getByLabelText("Dollars"), "100{Enter}")
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("No answer came about KIE")
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it("keeps the keyboard where it was pressed", async () => {
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("Dollars"), "100")
    const save = within(dialog).getByRole("button", { name: "Save" })
    await userEvent.click(save)
    await waitFor(() => expect(within(dialog).getByLabelText("Dollars")).toHaveValue(""))
    expect(save).toHaveFocus()
  })

  it("keeps what is typed while another amount is being saved", async () => {
    h.slow = true
    const dialog = await openDialog()
    const box = within(dialog).getByLabelText("Dollars")
    await userEvent.type(box, "100{Enter}")
    expect(await within(dialog).findByRole("button", { name: "Saving…" })).toHaveAttribute("aria-disabled", "true")
    await userEvent.clear(box)
    await userEvent.type(box, "100{Enter}")
    h.end?.()
    expect(await within(dialog).findByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "false")
    // The second was not sent, the same amount as it is: it is still there to be sent.
    expect(box).toHaveValue("100")
    expect(h.saved).toHaveLength(1)
  })

  it("empties the box of what was saved", async () => {
    const dialog = await openDialog()
    const box = within(dialog).getByLabelText("Dollars")
    await userEvent.type(box, "100{Enter}")
    await waitFor(() => expect(box).toHaveValue(""))
    expect(h.saved).toEqual([expect.objectContaining({ usd: 100 })])
  })

  it("takes an amount away only on a yes, as nothing and not as zero", async () => {
    h.entered = [{ month: "2026-10", of: "kie", usd: 100, updatedAt: "2026-11-01T00:00:00Z" }]
    const dialog = await openDialog()
    const takeAway = await within(dialog).findByRole("button", { name: "Take away KIE, Oct 2026" })
    await userEvent.click(takeAway)
    expect(within(dialog).getByRole("group", { name: "Take away KIE, Oct 2026?" })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole("button", { name: "No" }))
    expect(within(dialog).getByRole("button", { name: "Take away KIE, Oct 2026" })).toHaveFocus()
    expect(h.saved).toEqual([])
    await userEvent.click(within(dialog).getByRole("button", { name: "Take away KIE, Oct 2026" }))
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(h.saved).toEqual([{ month: "2026-10", of: "kie", usd: null }]))
  })

  it("taking an amount away is no save, and says so when it failed", async () => {
    h.entered = [{ month: "2026-10", of: "kie", usd: 100, updatedAt: "2026-11-01T00:00:00Z" }]
    h.slow = true
    h.refuse = null
    const dialog = await openDialog()
    await userEvent.click(await within(dialog).findByRole("button", { name: "Take away KIE, Oct 2026" }))
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(h.saved).toHaveLength(1))
    expect(within(dialog).queryByRole("button", { name: "Saving…" })).toBeNull()
    expect(within(dialog).getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true")
    // Asked twice is sent once.
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes" }))
    h.end?.()
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Not taken away: KIE, Oct 2026. Failed to take the amount away")
    expect(h.saved).toHaveLength(1)
  })

  it("says what could not be saved in Hebrew", async () => {
    localStorage.setItem("nodaro-admin-numbers-language", "he")
    __forgetLanguage("he")
    h.refuse = 1200
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("דולרים"), "1200{Enter}")
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/^לא נשמר: KIE, .+ 20\d\d, \$1,200\.00\. לא ניתן לשמור את הסכום\.$/)
  })

  it("gives the keyboard back to the button it was opened with", async () => {
    await openDialog()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(screen.getByRole("button", { name: "Enter provider invoices" })).toHaveFocus())
  })
})
