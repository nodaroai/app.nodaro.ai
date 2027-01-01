import { expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { tx } from "@/lib/i18n"
import { FinalCut } from "../final-cut"

it("plays the finished film and offers it for download", () => {
  const url = "https://media.example.com/film.mp4"
  const { container } = render(<FinalCut url={url} />)
  expect(container.querySelector("video")).toHaveAttribute("src", url)
  expect(screen.getByRole("link", { name: tx("common.download") })).toHaveAttribute("href", expect.stringContaining("film.mp4"))
})
