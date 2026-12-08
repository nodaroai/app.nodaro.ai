/**
 * The pieces the customer numbers' screens share: what is said when something
 * fails, what stays on the screen when only a refresh failed, and how a share, a
 * length of time and a score read in both languages.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { readData } from "../api"
import { ApiError, errorWords } from "../errors"
import { agoWords, changeWords, durationWords, peopleWords, percent, signKept, usd } from "../format"
import { __forgetLanguage } from "../language"
import { AskFirst, CopyLine, HealthPill, Loaded, Pager, Table, Waiting } from "../parts"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))

const LRM = "‎"

const inLanguage = (lang: "en" | "he") => {
  localStorage.setItem("nodaro-admin-numbers-language", lang)
  __forgetLanguage(lang)
}

beforeEach(() => inLanguage("en"))
afterEach(() => vi.unstubAllGlobals())

async function refusal(status: number, body: unknown): Promise<ApiError> {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })))
  return readData("/v1/x", { en: "Failed to load the numbers", he: "לא ניתן לטעון את המספרים" }).then(
    () => {
      throw new Error("it was not refused")
    },
    (err: ApiError) => err,
  )
}

describe("what is said when something fails", () => {
  it("is the server's sentence in English, and in Hebrew words for its code", async () => {
    const err = await refusal(409, { error: { code: "already_running", message: "A run is already under way." } })
    expect(err).toMatchObject({ status: 409, message: "A run is already under way." })
    expect(errorWords(err)).toEqual({ en: "A run is already under way.", he: "הרצה כבר פועלת." })
  })

  it("has Hebrew for the app's own limit, which is of minutes as often as of one, and for a week that is there", async () => {
    expect((await refusal(429, { error: { code: "rate_limit_exceeded", message: "Too many requests." } })).words.he).toBe("יותר מדי בקשות. אפשר לנסות שוב מאוחר יותר.")
    expect((await refusal(409, { error: { code: "already_there", message: "That week has a summary." } })).words.he).toBe("כבר יש סיכום לשבוע הזה. הוא מוחלף רק אם מבקשים.")
  })

  it("is what was tried where the server's code has no Hebrew of its own, or it said nothing", async () => {
    expect((await refusal(400, { error: { code: "new_code", message: "Something new." } })).words).toEqual({ en: "Something new.", he: "לא ניתן לטעון את המספרים" })
    expect((await refusal(502, "not json")).words).toEqual({ en: "Failed to load the numbers", he: "לא ניתן לטעון את המספרים" })
    // A name every object has is no code of ours.
    expect((await refusal(400, { error: { code: "constructor", message: "x" } })).words.he).toBe("לא ניתן לטעון את המספרים")
  })

  it("has words for a request that never came back", () => {
    expect(errorWords(new TypeError("Failed to fetch"))).toEqual({ en: "Failed to fetch", he: "משהו השתבש. אפשר לנסות שוב." })
  })
})

describe("a page that is read again", () => {
  const failed = new ApiError({ en: "Down for a moment", he: "לא זמין לרגע" }, 503)

  it("says why when there is nothing to show", () => {
    render(<Loaded isLoading={false} error={failed} ready={false}>the page</Loaded>)
    expect(screen.getByRole("alert")).toHaveTextContent("Down for a moment")
    expect(screen.queryByText("the page")).toBeNull()
  })

  it("keeps what it has when only the next read failed, and says that it is from before", () => {
    render(<Loaded isLoading={false} error={failed} ready><p>the page</p></Loaded>)
    expect(screen.getByText("the page")).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("It could not be read again just now")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says it in Hebrew too", () => {
    inLanguage("he")
    render(<Loaded isLoading={false} error={failed} ready={false}>the page</Loaded>)
    expect(screen.getByRole("alert")).toHaveTextContent("לא זמין לרגע")
  })

  it("shows rows of a question asked before as waiting for the new one's", () => {
    const { container, rerender } = render(<Waiting on>rows</Waiting>)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    rerender(<Waiting on={false}>rows</Waiting>)
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })
})

describe("a button that asks first", () => {
  const words = { en: "Stop it", he: "לעצור" }
  const ask = { en: "Nobody else enters. Stop?", he: "לעצור?" }

  function Asking({ onYes, question = ask }: { readonly onYes: () => void; readonly question?: typeof ask | null }) {
    const [busy, setBusy] = useState(false)
    return <AskFirst words={words} ask={question} busy={busy} busyWords={{ en: "Being stopped…", he: "נעצר…" }} onYes={() => { setBusy(true); onYes() }} />
  }

  it("names the question by what it asks, and acts only on a yes", async () => {
    const onYes = vi.fn()
    render(<Asking onYes={onYes} />)
    await userEvent.click(screen.getByRole("button", { name: "Stop it" }))
    expect(screen.getByRole("group", { name: "Nobody else enters. Stop?" })).toHaveFocus()
    await userEvent.click(screen.getByRole("button", { name: "No" }))
    expect(screen.getByRole("button", { name: "Stop it" })).toHaveFocus()
    expect(onYes).not.toHaveBeenCalled()
  })

  it("keeps the keyboard while what was asked for goes on, and does not ask for it twice", async () => {
    const onYes = vi.fn()
    render(<Asking onYes={onYes} />)
    await userEvent.click(screen.getByRole("button", { name: "Stop it" }))
    await userEvent.click(screen.getByRole("button", { name: "Yes" }))
    const button = screen.getByRole("button", { name: "Being stopped…" })
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute("aria-disabled", "true")
    await userEvent.click(button)
    expect(screen.queryByRole("group")).toBeNull()
    expect(onYes).toHaveBeenCalledTimes(1)
  })

  it("asks nothing where there is nothing to ask", async () => {
    const onYes = vi.fn()
    render(<Asking onYes={onYes} question={null} />)
    await userEvent.click(screen.getByRole("button", { name: "Stop it" }))
    expect(onYes).toHaveBeenCalledTimes(1)
    const button = screen.getByRole("button", { name: "Being stopped…" })
    expect(button).toHaveFocus()
    await userEvent.click(button)
    expect(onYes).toHaveBeenCalledTimes(1)
  })
})

describe("how it reads", () => {
  it("a score says what its colour says: the risk, not how good it is", () => {
    const { container, rerender } = render(<HealthPill score={82} risk="low" />)
    expect(container).toHaveTextContent("82low risk")
    rerender(<HealthPill score={90} risk="high" />)
    expect(container).toHaveTextContent("90high risk")
    inLanguage("he")
    rerender(<HealthPill score={82} risk="low" />)
    expect(container).toHaveTextContent("82סיכון נמוך")
  })

  it("a sign stays before its number inside Hebrew", () => {
    expect(percent(0.004)).toBe(`${LRM}<1%`)
    expect(percent(-0.14)).toBe(`${LRM}-14%`)
    expect(signKept("-14%")).toBe(`${LRM}-14%`)
    expect(signKept("14%")).toBe("14%")
    expect(usd(-4)).toBe(`${LRM}-$4.00`)
  })

  it("one minute, one hour and one person have words of their own", () => {
    expect([60, 120, 3_600, 3_660, 7_200, 7_500, 10_800].map((s) => durationWords(s).he)).toEqual(["דקה אחת", "2 דקות", "שעה", "שעה ודקה אחת", "שעתיים", "שעתיים ו־5 דקות", "3 שעות"])
    expect([60, 3_660].map((s) => durationWords(s).en)).toEqual(["1 min", "1 h 1 min"])
    expect([0, 1, 63].map((n) => peopleWords(n).en)).toEqual(["0 people", "1 person", "63 people"])
    expect([0, 1, 63].map((n) => peopleWords(n).he)).toEqual(["אין אנשים", "אדם אחד", "63 אנשים"])
  })

  it("a change too small for a percent is said so, and a day that is not known is a dash", () => {
    expect(changeWords(312, 311).words).toEqual({ en: "▲ up under 1%", he: "▲ עלייה של פחות מאחוז" })
    expect(changeWords(100, 101).words).toEqual({ en: "▼ down 1%", he: "▼ ירידה של אחוז אחד" })
    expect(agoWords(null, "2026-11-29")).toEqual({ en: "—", he: "—" })
    expect(agoWords("2026-11-28", "2026-11-29").en).toBe("yesterday")
  })

  it("a page of many says which are shown", () => {
    inLanguage("he")
    render(<Pager page={1} pageSize={50} total={120} onPage={() => undefined} />)
    expect(screen.getByText("מוצגים 51 עד 100 מתוך 120")).toBeInTheDocument()
  })

  it("pages are turned only by a count that is of this question, and never out of reach of the way back", async () => {
    const onPage = vi.fn()
    const { container, rerender } = render(<Pager page={0} pageSize={50} total={120} waiting onPage={onPage} />)
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(onPage).not.toHaveBeenCalled()
    expect(screen.getByText("…")).toBeInTheDocument()
    // Its answer is here: one page is all there is, and there is nothing to turn.
    rerender(<Pager page={0} pageSize={50} total={30} onPage={onPage} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<Pager page={2} pageSize={50} total={120} onPage={onPage} />)
    expect(screen.getByRole("button", { name: "Next" })).toHaveAttribute("aria-disabled", "true")
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(onPage).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Previous" }))
    expect(onPage).toHaveBeenCalledWith(1)
  })

  it("a page past the end is turned back to the last one there is", async () => {
    const onPage = vi.fn()
    const { rerender } = render(<Pager page={1} pageSize={50} total={30} waiting onPage={onPage} />)
    expect(onPage).not.toHaveBeenCalled()
    // Not known yet, so it does not go away either.
    expect(screen.getByRole("button", { name: "Previous" })).toHaveAttribute("aria-disabled", "true")
    rerender(<Pager page={1} pageSize={50} total={30} onPage={onPage} />)
    await waitFor(() => expect(onPage).toHaveBeenCalledWith(0))
    rerender(<Pager page={9} pageSize={50} total={120} onPage={onPage} />)
    await waitFor(() => expect(onPage).toHaveBeenLastCalledWith(2))
  })

  it("the keyboard stays on the button that turned the page, also on the first and the last", async () => {
    function Paged() {
      const [page, setPage] = useState(1)
      return <Pager page={page} pageSize={50} total={120} onPage={setPage} />
    }
    render(<Paged />)
    await userEvent.click(screen.getByRole("button", { name: "Previous" }))
    expect(screen.getByText("Showing 1–50 of 120")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Previous" })).toHaveFocus()
  })

  it("a table says what its columns mean in words, not only under the pointer", () => {
    render(
      <Table label="Numbers" head={[{ key: "a", label: "Net", hint: "After fees" }, { key: "b", label: "Payers" }]}>
        <tr>
          <td>1</td>
          <td>2</td>
        </tr>
      </Table>,
    )
    expect(screen.getByText("What the columns say")).toBeInTheDocument()
    expect(screen.getByText("After fees")).toBeInTheDocument()
  })

  it("a column whose heading is hidden still names its cells for a screen reader, and shows no words", () => {
    render(
      <Table label="Numbers" head={[{ key: "a", label: "Net" }, { key: "act", label: "Action", hidden: true, end: true }]}>
        <tr>
          <td>1</td>
          <td>
            <button type="button">Open</button>
          </td>
        </tr>
      </Table>,
    )
    expect(screen.getByRole("columnheader", { name: "Action" })).toContainElement(screen.getByText("Action"))
    expect(screen.getByText("Action")).toHaveClass("sr-only")
    // A heading that is shown is not wrapped away.
    expect(screen.getByText("Net")).not.toHaveClass("sr-only")
    // The hidden words are placed by the table's box, never by the page.
    expect(screen.getByRole("table", { name: "Numbers" }).parentElement).toHaveClass("relative")
  })

  it("a line that is copied says so, and says so when it could not be", async () => {
    const write = vi.fn(async () => undefined)
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: write } }))
    const { rerender } = render(<CopyLine text="one line" />)
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
    fireEvent.click(screen.getByRole("button", { name: "Copy" }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied."))
    expect(write).toHaveBeenCalledWith("one line")
    write.mockRejectedValueOnce(new Error("not allowed"))
    fireEvent.click(screen.getByRole("button", { name: "Copy" }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("It could not be copied: select the line and copy it."))
    // A page that is not a secure one has no clipboard at all.
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: undefined }))
    rerender(<CopyLine key="again" text="one line" />)
    fireEvent.click(screen.getByRole("button", { name: "Copy" }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("It could not be copied"))
  })

  it("a table's box is what holds its hidden words, which would widen the page on a phone if the page held them", () => {
    render(
      <Table label="Numbers" head={[{ key: "a", label: "Net" }]}>
        <tr>
          <td>
            1 <span className="sr-only">truly between 0 and 3</span>
          </td>
        </tr>
      </Table>,
    )
    const box = screen.getByRole("table", { name: "Numbers" }).parentElement
    expect(box).toHaveClass("overflow-x-auto", "relative")
    expect(box).toContainElement(screen.getByText("truly between 0 and 3"))
  })
})
