/**
 * Which addresses a panel's text may link to, and which files a file field
 * reads: pure rules, every edge named.
 */
import { describe, expect, it } from "vitest"
import { DEFAULT_MAX_FILE_BYTES, acceptsFile, maxBytesOf, readFileText, sentBytesOf } from "../panel-file"
import { safeHrefOf, splitAtLink } from "../panel-link"

describe("a panel link's address", () => {
  it("an admin page of this site is linked in place, query and fragment kept", () => {
    expect(safeHrefOf("/admin")).toEqual({ kind: "internal", to: "/admin" })
    expect(safeHrefOf("/admin/panels/router?tab=2#top")).toEqual({ kind: "internal", to: "/admin/panels/router?tab=2#top" })
    expect(safeHrefOf("  /admin/models ")).toEqual({ kind: "internal", to: "/admin/models" })
  })

  it("a full https address is linked as it is", () => {
    expect(safeHrefOf("https://example.com/a?b=1")).toEqual({ kind: "external", href: "https://example.com/a?b=1" })
  })

  it("anything else is no link", () => {
    for (const href of [
      "javascript:alert(1)",
      "http://example.com",
      "data:text/html,x",
      "mailto:a@example.com",
      "//example.com/admin",
      "/\\example.com",
      "/users",
      "/adminx",
      "/admin/../users",
      "/admin/%2e%2e/users",
      "admin/models",
      "https://user:pass@example.com",
      "https://example.com/\u0000",
      "",
      42,
      null,
    ]) {
      expect(safeHrefOf(href), String(href)).toBeNull()
    }
  })

  it("a text's {link} mark is where the link goes; without one the link follows the text", () => {
    expect(splitAtLink("See {link} first.")).toEqual({ before: "See ", after: " first.", marked: true })
    expect(splitAtLink("See more")).toEqual({ before: "See more", after: "", marked: false })
  })
})

describe("what a file field reads", () => {
  const file = (name: string, type = "") => ({ name, type })

  it("takes a file whose extension or media type the list names, any case", () => {
    expect(acceptsFile(".csv", file("List.CSV"))).toBe(true)
    expect(acceptsFile(".csv, .tsv", file("a.tsv"))).toBe(true)
    expect(acceptsFile("text/csv", file("a", "text/csv"))).toBe(true)
    expect(acceptsFile("text/*", file("a.txt", "text/plain"))).toBe(true)
  })

  it("refuses one the list does not name", () => {
    expect(acceptsFile(".csv", file("a.csv.png", "image/png"))).toBe(false)
    expect(acceptsFile("text/*", file("a.png", "image/png"))).toBe(false)
    expect(acceptsFile("text/csv", file("a.png", "image/png"))).toBe(false)
  })

  it("takes a file by its extension when the type the browser reports is not the one listed", () => {
    // A spreadsheet's .csv is often reported as Excel's type, or as no type at all.
    expect(acceptsFile("text/csv", file("list.csv", "application/vnd.ms-excel"))).toBe(true)
    expect(acceptsFile("text/csv", file("list.csv", ""))).toBe(true)
    expect(acceptsFile("text/*", file("list.csv", "application/vnd.ms-excel"))).toBe(true)
    expect(acceptsFile("application/json", file("a.json", "application/octet-stream"))).toBe(true)
  })

  it("takes any file where there is no list", () => {
    expect(acceptsFile(undefined, file("a.bin"))).toBe(true)
    expect(acceptsFile(" , ", file("a.bin"))).toBe(true)
  })

  it("counts the size the text takes in the request", () => {
    expect(sentBytesOf("abc")).toBe(5)
    // A newline is two characters in JSON; a Hebrew letter is two bytes in UTF-8.
    expect(sentBytesOf("a\nb")).toBe(6)
    expect(sentBytesOf("א")).toBe(4)
  })

  it("reads UTF-8 strictly: a byte-order mark is dropped, another encoding is refused, never sent mangled", async () => {
    expect(await readFileText(new Blob([new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x2c, 0xd7, 0x90])]))).toEqual({ text: "a,א" })
    // "שלום" as a Windows Hebrew code page writes it.
    expect(await readFileText(new Blob([new Uint8Array([0xf9, 0xec, 0xe5, 0xed])]))).toEqual({ refused: "not-utf8" })
  })

  it("reads up to the field's own limit, else the default", () => {
    expect(maxBytesOf({ maxBytes: 5000 })).toBe(5000)
    expect(maxBytesOf({ maxBytes: 10.9 })).toBe(10)
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "10" as unknown as number, undefined as unknown as number]) {
      expect(maxBytesOf({ maxBytes: bad })).toBe(DEFAULT_MAX_FILE_BYTES)
    }
  })
})
