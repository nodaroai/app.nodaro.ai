/**
 * Who says the line of each shot (`shotSpeakers`): the plan gives every line of
 * a scene to a character, and the shot list carries those lines over.
 */
import { describe, expect, it } from "vitest"
import { shotSpeakers, type PlannedLine } from "../shot-speech.js"

const ASKS: PlannedLine = { cast_key: "father", line: "Where were you?" }
const ANSWERS: PlannedLine = { cast_key: "daughter", line: "I was at school, Dad, and then I walked home." }

/** Who says each shot's line, in the shots' order; undefined: nobody the plan knows. */
function speakers(lines: readonly (string | null)[], planned: readonly PlannedLine[]) {
  const said = shotSpeakers(lines.map((dialogue_line, i) => ({ shot_id: `s${i}`, dialogue_line })), planned)
  return lines.map((_, i) => said.get(`s${i}`))
}

describe("shotSpeakers", () => {
  it("a line is said by the character the plan gives it to, whatever shot it is in", () => {
    expect(speakers([ANSWERS.line, null, ASKS.line], [ASKS, ANSWERS])).toEqual(["daughter", undefined, "father"])
  })

  it("neither case nor punctuation makes it another line", () => {
    expect(speakers(["WHERE were you", "\u201cI was at school, Dad \u2014 and then I walked home!\u201d"], [ASKS, ANSWERS])).toEqual(["father", "daughter"])
  })

  it("a line divided between shots is one character's", () => {
    expect(speakers(["Where were you?", "I was at school, Dad,", "and then I walked home."], [ASKS, ANSWERS])).toEqual(["father", "daughter", "daughter"])
  })

  it("so is a line with something written before it", () => {
    expect(speakers(["(quietly) Where were you?", `DAUGHTER: ${ANSWERS.line}`], [ASKS, ANSWERS])).toEqual(["father", "daughter"])
  })

  it("words that are only part of another word are not the line", () => {
    const planned = [{ cast_key: "father", line: "I know her." }, { cast_key: "daughter", line: "No." }]
    expect(speakers(["No.", "I know her."], planned)).toEqual(["daughter", "father"])
  })

  it("the same words of two characters are said in the plan's order", () => {
    const planned = [{ cast_key: "father", line: "Goodbye." }, { cast_key: "daughter", line: "Goodbye!" }]
    expect(speakers(["Goodbye.", "Goodbye."], planned)).toEqual(["father", "daughter"])
  })

  it("a line that was rewritten since stays with its character", () => {
    expect(speakers(["Where were you?", "At the library. Sorry."], [ASKS, ANSWERS])).toEqual(["father", "daughter"])
    expect(speakers(["You are late.", "At the library. Sorry."], [ASKS, ANSWERS])).toEqual(["father", "daughter"])
    const short = [{ cast_key: "father", line: "No." }, { cast_key: "daughter", line: "I was at school." }]
    expect(speakers(["No.", "No, I was at the library."], short)).toEqual(["father", "daughter"])
  })

  it("a line on top of the plan's is nobody's the plan knows", () => {
    expect(speakers([ASKS.line, ANSWERS.line, "Sit down."], [ASKS, ANSWERS])).toEqual(["father", "daughter", undefined])
    expect(speakers(["Sit down."], [])).toEqual([undefined])
  })

  it("in a scene where one character speaks, every line is theirs", () => {
    expect(speakers(["Sit down.", ANSWERS.line], [ANSWERS])).toEqual(["daughter", "daughter"])
  })
})
