import { describe, it, expect } from "vitest"
import { composeVideoPromptText, foldVideoPrompt, MAX_BEST_FIT_CANDIDATES, type VideoPromptHint } from "../assemble-video-input.js"
import { wiredPickerHint } from "../wired-video-hint.js"
import { DROP_SEARCH_BUDGET } from "../video-prompt-search.js"

/**
 * A VIDEO PROMPT OVER ITS MODEL'S LIMIT, WITH LITERAL EXPECTED TEXT (decided
 * 2026-12-13). The other fold suites compare the fold with the shared pieces it
 * is built from, which proves the engines agree; these pin what it SENDS, worked
 * out by hand, so they prove the order is the one decided:
 *
 *  - shorter forms by best fit (the combination that keeps the most text):
 *    looks first, then scene and framing, then motion;
 *  - looks dropped before scene, framing and motion, whichever way they were
 *    picked; then the fewest scene, framing and motion picks, and of sets as
 *    large the one that spares the camera move, then effects, then framing,
 *    then scene picks — never by character count;
 *  - a wired look picker shortened, then dropped, keeping its own pre/post text;
 *  - whatever fits again put back, fuller forms included.
 *
 * The texts carry catalog wording: a catalog edit that changes one of them
 * should fail here and be re-read.
 */

const KNIGHT = "A knight rides through the rain toward the castle gate. ".repeat(3)
/** The prose as the fold joins it (trimmed): 167 characters. */
const KNIGHT_TRIMMED =
  "A knight rides through the rain toward the castle gate. A knight rides through the rain toward the castle gate. A knight rides through the rain toward the castle gate."

describe("shorter forms: the best fit, not the first fit", () => {
  // The reviewer's counter-example. Over 729 the four motion rows each have a
  // bare term; one swap at a time (taking the swap that saves least among those
  // that fit, else the largest) ended at 676 characters. Of all sixteen
  // combinations, baring the camera move and the freeze keeps 707.
  it("keeps 707 characters at 729, baring the camera move and the freeze", () => {
    const out = composeVideoPromptText(
      "A lone rider crosses a windswept ridge at dusk. ".repeat(4),
      { cameraMotion: "orbit-360", actionFx: ["avalanche", "tornado"], temporalSpeed: "slow-motion", temporalFreeze: "bullet-time" },
      undefined,
      { cap: 729 },
    )
    expect(out).toBe(
      "A lone rider crosses a windswept ridge at dusk. A lone rider crosses a windswept ridge at dusk. A lone rider crosses a windswept ridge at dusk. A lone rider crosses a windswept ridge at dusk. " +
        "full orbit, one complete circle around the subject. " +
        "avalanche (a massive avalanche tumbling down a mountainside, wall of churning snow and ice cascading at speed with a billowing powder cloud rolling forward and crushing everything in its path). " +
        "tornado (a massive tornado funnel cloud touching down in the scene, dark spiraling vortex tearing across the landscape with debris ripped into the air and a trailing dust cloud at its base). " +
        "slow motion (footage slowed down with smooth deliberate movement). " +
        "bullet time",
    )
    expect(out!.length).toBe(707)
  })

  it(`searches up to ${MAX_BEST_FIT_CANDIDATES} shorter forms at once, and greedily above that`, () => {
    expect(MAX_BEST_FIT_CANDIDATES).toBe(8)
    // Hints joined "P. a…, b…", each falling back to its first letter: A saves
    // 50, B and C save 30, every filler saves 9. The limit is 60 under the full
    // text. B + C is the one combination that saves exactly 60.
    const A: VideoPromptHint = { text: `a${"z".repeat(50)}`, shorter: ["a"] }
    const B: VideoPromptHint = { text: `b${"z".repeat(30)}`, shorter: ["b"] }
    const C: VideoPromptHint = { text: `c${"z".repeat(30)}`, shorter: ["c"] }
    const fillers = (count: number): VideoPromptHint[] =>
      Array.from({ length: count }, (_, i) => ({ text: `${String.fromCharCode(100 + i)}${"z".repeat(9)}`, shorter: [String.fromCharCode(100 + i)] }))
    const fold = (hints: VideoPromptHint[]) =>
      foldVideoPrompt({ prompt: "P", hints, cap: foldVideoPrompt({ prompt: "P", hints })!.length - 60 })
    // Eight candidates: the best fit swaps B and C.
    const eight = [A, B, C, ...fillers(5)]
    expect(fold(eight)).toBe(`P. ${A.text}, b, c, ${fillers(5).map((h) => h.text).join(", ")}`)
    // Nine: one swap at a time — none fits alone, so the largest (A), then the
    // fitting swap that saves least (B or C, a tie to the later: C). 80 saved.
    const nine = [A, B, C, ...fillers(6)]
    expect(fold(nine)).toBe(`P. a, ${B.text}, c, ${fillers(6).map((h) => h.text).join(", ")}`)
  })
})

describe("scene, framing and motion: the fewest picks, then a fixed order", () => {
  // A camera move, an Action FX, a close-up, a low angle and a style: 497
  // characters in full.
  const ALL = { cameraMotion: "dolly-in", actionFx: ["avalanche"], shotSize: "close-up", angle: "low-angle", style: "cinematic" }

  it("over 280, drops nothing: every pick shortens, and the close-up gets its full form back", () => {
    // Every pick in its short form is 227 characters; the room left gives back,
    // most important first, the one fuller form that fits: the close-up's.
    const out = composeVideoPromptText(KNIGHT, ALL, undefined, { cap: 280 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche\n\n[style]:\ncinematic\nclose-up shot, the subject's face fills the frame. low angle`)
    expect(out!.length).toBe(268)
  })

  it("over 240, still drops nothing", () => {
    const out = composeVideoPromptText(KNIGHT, ALL, undefined, { cap: 240 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche\n\n[style]:\ncinematic\nclose-up. low angle`)
    expect(out!.length).toBe(227)
  })

  it("over 200, the style goes, then the two framing picks: no single pick is enough", () => {
    const out = composeVideoPromptText(KNIGHT, ALL, undefined, { cap: 200 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche`)
    expect(out!.length).toBe(187)
  })

  it("over 180, the avalanche goes and the camera move stays", () => {
    const out = composeVideoPromptText(KNIGHT, ALL, undefined, { cap: 180 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in`)
    expect(out!.length).toBe(176)
  })

  // Nine picks: a camera move, two Action FX, two Temporal picks, a close-up, a
  // low angle, a pose and a setting. Every one in its short form is 287.
  const NINE = {
    cameraMotion: "dolly-in",
    actionFx: ["avalanche", "tornado"],
    temporalSpeed: "slow-motion",
    temporalFreeze: "bullet-time",
    shotSize: "close-up",
    angle: "low-angle",
    pose: "standing-upright",
    setting: "forest",
  }

  it("over 260, the scene pick goes first, then the framing pick latest in the text", () => {
    const out = composeVideoPromptText(KNIGHT, NINE, undefined, { cap: 260 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche. tornado. slow motion. bullet time\n\n[style]:\nclose-up. low angle`)
    expect(out!.length).toBe(252)
  })

  it("over 240, the fewest picks come first: a Temporal pick goes while two framing picks stay", () => {
    // No two picks are enough. Of the sets of three that fit, none is scene and
    // framing alone; the one that spares the most important drops the setting,
    // the pose and the freeze — the effect latest in the text.
    const out = composeVideoPromptText(KNIGHT, NINE, undefined, { cap: 240 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche. tornado. slow motion\n\n[style]:\nclose-up. low angle`)
    expect(out!.length).toBe(239)
  })

  it(`past ${DROP_SEARCH_BUDGET} measurements, drops in the fixed order until it fits`, () => {
    // Over 220 no set of four is enough, and the sets up to four take all 255
    // measurements: the setting, the pose, the low angle, the close-up and the
    // freeze go, one at a time.
    expect(DROP_SEARCH_BUDGET).toBe(255)
    const out = composeVideoPromptText(KNIGHT, NINE, undefined, { cap: 220 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in. avalanche. tornado. slow motion`)
    expect(out!.length).toBe(209)
  })

  it("drops the camera move when it is the only single pick that fits, though two scene picks would also do", () => {
    // 254 characters with every pick short. Over 236, without the fog 243 is
    // still over, without the night 238; without the orbit, 203. Fewest first:
    // the orbit goes, and the time of day and atmosphere stay.
    const out = composeVideoPromptText(KNIGHT, { cameraMotion: "orbit-360", atmosphere: ["fog"], timeOfDay: "night" }, undefined, { cap: 236 })
    expect(out).toBe(`${KNIGHT_TRIMMED}\n\n[style]:\nnight lighting. dense fog`)
    expect(out!.length).toBe(203)
  })

  // The time of day is a scene pick (decided 2026-12-13): it no longer goes
  // with the looks, and it goes before any framing pick.
  const SCENE = { cameraMotion: "dolly-in", shotSize: "close-up", timeOfDay: "night", style: "cinematic" }

  it("the time of day outlasts the style", () => {
    const out = composeVideoPromptText(KNIGHT, SCENE, undefined, { cap: 220 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\nclose-up. night lighting`)
    expect(out!.length).toBe(211)
  })

  it("the time of day goes before the close-up", () => {
    const out = composeVideoPromptText(KNIGHT, SCENE, undefined, { cap: 200 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\nclose-up`)
    expect(out!.length).toBe(195)
  })

  // The older whole-catalog key `lightingId` takes any Lighting id: its group
  // follows the id's own catalog entry (decided 2026-12-13). A time of day
  // ranks as a scene pick, any other Lighting id as a look.
  const LIGHTING_ID = (lightingId: string) => ({ cameraMotion: "dolly-in", shotSize: "close-up", lightingId, style: "cinematic" })

  it("a stored lightingId time of day outlasts the style", () => {
    // 218 characters with every pick short. Over 215 one look must go: the style.
    const out = composeVideoPromptText(KNIGHT, LIGHTING_ID("golden-hour"), undefined, { cap: 215 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\nclose-up. golden hour`)
    expect(out!.length).toBe(208)
  })

  it("a stored lightingId time of day drops with the scene picks, before the close-up", () => {
    // Over 205: the style goes (208), then the golden hour, a scene pick, before
    // the close-up (195); the style then fits again.
    const out = composeVideoPromptText(KNIGHT, LIGHTING_ID("golden-hour"), undefined, { cap: 205 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\ncinematic\nclose-up`)
    expect(out!.length).toBe(205)
  })

  it("a stored lightingId that is not a time of day drops with the looks", () => {
    // 225 characters with every pick short. Over 215 the Rembrandt lighting, a
    // look at the end of the text, goes first; the style stays.
    const out = composeVideoPromptText(KNIGHT, LIGHTING_ID("rembrandt"), undefined, { cap: 215 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\ncinematic\nclose-up`)
    expect(out!.length).toBe(205)
  })
})

describe("a wired look picker shortens, then drops before scene, framing and motion", () => {
  it("a full Style shortens to its compact form, keeping its pre/post text", () => {
    const style = wiredPickerHint({ id: "s", type: "style", data: { style: "cinematic", preText: "moody", postText: "no text overlays" } }, undefined, "video")!
    // 628 characters in full; over 260 the Style takes its compact form, then
    // the camera move its bare term: 212.
    const out = foldVideoPrompt({ prompt: KNIGHT, hints: [style], direction: { cameraMotion: "dolly-in" }, cap: 260 })
    expect(out).toBe(`${KNIGHT_TRIMMED} moody, cinematic, no text overlays. dolly in`)
  })

  it("a compact Lighting is dropped before the close-up and the camera move; its own words stay", () => {
    const lighting = wiredPickerHint(
      { id: "l", type: "lighting", data: { lightingStyle: "rembrandt", hintMode: "compact", postText: "rain on the visor" } },
      undefined,
      "video",
    )!
    expect(lighting).toEqual({ text: "rembrandt lighting, rain on the visor", group: "look", remains: "rain on the visor" })
    // With the camera move bare and the close-up compact the prompt is 234
    // characters. The lighting pick is the only look: it goes, its post text
    // stays, and 214 fit.
    const out = foldVideoPrompt({ prompt: KNIGHT, hints: [lighting], direction: { cameraMotion: "dolly-in", shotSize: "close-up" }, cap: 230 })
    expect(out).toBe(`${KNIGHT_TRIMMED} rain on the visor. dolly in\n\n[style]:\nclose-up`)
    expect(out!.length).toBe(214)
  })
})

describe("what fits again is put back", () => {
  it("puts a short wired look back after the camera move had to go", () => {
    const lighting = wiredPickerHint(
      { id: "l", type: "lighting", data: { lightingStyle: "rembrandt", hintMode: "compact", postText: "rain on the visor" } },
      undefined,
      "video",
    )!
    // 257 characters with the orbit bare. Over 235: the lighting pick goes
    // (237), and the orbit must go too (185). The lighting pick then fits again.
    const out = foldVideoPrompt({ prompt: KNIGHT, hints: [lighting], direction: { cameraMotion: "orbit-360" }, cap: 235 })
    expect(out).toBe(`${KNIGHT_TRIMMED} rembrandt lighting, rain on the visor`)
    expect(out!.length).toBe(205)
  })

  it("gives fuller forms back from the start of the text: the film line's style before the scene line's lighting", () => {
    // 822 characters in full. Every look short, the orbit fits in full; of the
    // two looks' full forms the style reads first (the [style] film line), so
    // it comes back first, and the Rembrandt lighting keeps its short form: 460.
    const out = composeVideoPromptText(KNIGHT, { cameraMotion: "orbit-360", style: "3d-render", lightingStyle: "rembrandt" }, undefined, { cap: 460 })
    expect(out).toBe(
      `${KNIGHT_TRIMMED} full orbit, one complete circle around the subject\n\n[style]:\n` +
        "Stylised 3D render animation, computer-generated: every person, vehicle and room modelled in smooth matte CG surfaces, simplified clean forms, soft studio lighting, gentle ambient occlusion, bright clean colours.\n" +
        "rembrandt lighting",
    )
    expect(out!.length).toBe(460)
  })

  it("puts the style back after the time of day had to go", () => {
    // 221 characters with every pick short. Over 210: the style goes (211), then
    // the time of day (195); the style fits again.
    const out = composeVideoPromptText(KNIGHT, { cameraMotion: "dolly-in", shotSize: "close-up", timeOfDay: "night", style: "cinematic" }, undefined, { cap: 210 })
    expect(out).toBe(`${KNIGHT_TRIMMED} dolly in\n\n[style]:\ncinematic\nclose-up`)
    expect(out!.length).toBe(205)
  })
})

describe("the user's text wired into a composed picker is never shortened or dropped", () => {
  // A Camera Motion or Transition picker composes whatever is wired into its
  // start and end state. Over the limit the picker shortens and drops as motion;
  // the text the user wired in — a Text Prompt, a Tone, a picker with no group
  // whole, a grouped picker's own pre/post text — stays, in the order it read.
  const PROSE = "A woman walks down a street at night."
  const dollyIn = (data: Record<string, unknown> = {}) => ({ id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in", hintMode: "compact", ...data } })
  const umbrella = { id: "t", type: "text-prompt", data: { text: "the red umbrella snaps open" } }
  const fold = (nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>, edges: Array<{ source: string; target: string; targetHandle: string }>, cap: number) =>
    foldVideoPrompt({ prompt: PROSE, hints: [wiredPickerHint(nodes[0], { nodes, edges }, "video")!], cap })

  it("a Text Prompt in a Camera Motion's start state stays when the move is dropped", () => {
    const nodes = [dollyIn(), umbrella]
    const edges = [{ source: "t", target: "cm", targetHandle: "startState" }]
    // The bare form, "dolly in, beginning with the red umbrella snaps open", needs 90.
    expect(fold(nodes, edges, 90)).toBe("A woman walks down a street at night. dolly in, beginning with the red umbrella snaps open")
    expect(fold(nodes, edges, 86)).toBe("A woman walks down a street at night. the red umbrella snaps open")
  })

  it("a Tone in a Camera Motion's end state stays when the move is dropped", () => {
    const nodes = [dollyIn(), { id: "t", type: "tone", data: { tone: "quiet dread" } }]
    const edges = [{ source: "t", target: "cm", targetHandle: "endState" }]
    expect(fold(nodes, edges, 86)).toBe("A woman walks down a street at night. dolly in, ending with quiet dread")
    expect(fold(nodes, edges, 60)).toBe("A woman walks down a street at night. quiet dread")
  })

  it("a Text Prompt in a Transition's start state stays when the transition is dropped", () => {
    const nodes = [{ id: "cm", type: "transition", data: { transition: "cross-dissolve", hintMode: "compact" } }, umbrella]
    const edges = [{ source: "t", target: "cm", targetHandle: "startState" }]
    expect(fold(nodes, edges, 86)).toBe("A woman walks down a street at night. the red umbrella snaps open")
  })

  it("a nested picker keeps its own pre/post text, and a picker with no group stays whole", () => {
    const nodes = [
      dollyIn({ postText: "slowly" }),
      { id: "f", type: "framing", data: { shotSize: "close-up", postText: "on her hands" } },
      { id: "p", type: "person", data: { type: "woman", postText: "in a yellow coat" } },
    ]
    const edges = [
      { source: "f", target: "cm", targetHandle: "startState" },
      { source: "p", target: "cm", targetHandle: "endState" },
    ]
    expect(fold(nodes, edges, 140)).toBe(
      "A woman walks down a street at night. dolly in, beginning with close-up, on her hands, ending with woman, in a yellow coat, slowly",
    )
    expect(fold(nodes, edges, 86)).toBe("A woman walks down a street at night. on her hands, woman, in a yellow coat, slowly")
  })

  it("a full Camera Motion keeps the wired text in each shorter form", () => {
    const nodes = [dollyIn({ hintMode: "full" }), umbrella]
    const edges = [{ source: "t", target: "cm", targetHandle: "startState" }]
    expect(fold(nodes, edges, 400)).toBe(
      "A woman walks down a street at night. dolly in (the camera physically travels steadily forward toward the subject on a fixed focal length, the subject growing larger as the distance shrinks; strong depth parallax, near elements expand outward faster than distant ones; no zoom, no sideways travel, no orbiting), beginning with the red umbrella snaps open",
    )
    expect(fold(nodes, edges, 90)).toBe("A woman walks down a street at night. dolly in, beginning with the red umbrella snaps open")
    expect(fold(nodes, edges, 86)).toBe("A woman walks down a street at night. the red umbrella snaps open")
  })
})

describe("a full wired motion picker: its compact form, then its bare term, before it is dropped", () => {
  // 461 characters of prose and a full Dolly In (1,212 characters) on a
  // 1,000-character model: the picker used to be dropped whole.
  const prose = `${"A woman walks down a street at night, rain on the cobbles, neon signs flickering overhead. ".repeat(6).slice(0, 460)}.`
  const node = { id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in" } }
  const hint = wiredPickerHint(node, { nodes: [node], edges: [] }, "video")!

  it("reads its compact form at 1,000", () => {
    expect(prose.length).toBe(461)
    expect(hint.text.length).toBe(1212)
    const out = foldVideoPrompt({ prompt: prose, hints: [hint], cap: 1000 })!
    expect(out).toBe(
      `${prose} dolly in (the camera physically travels steadily forward toward the subject on a fixed focal length, the subject growing larger as the distance shrinks; strong depth parallax, near elements expand outward faster than distant ones; no zoom, no sideways travel, no orbiting)`,
    )
    expect(out.length).toBe(734)
  })

  it("reads its bare term at 600", () => {
    expect(foldVideoPrompt({ prompt: prose, hints: [hint], cap: 600 })).toBe(`${prose} dolly in`)
  })
})

describe("among picks of one group, the later in the text goes first, never by length", () => {
  // Nine Action FX hints of 40, 45, 60 and six of 9 characters. Over by 85, no
  // single drop fits. Of the pairs, the first and second would keep the most
  // (129); the order drops the latest in the text that fit — the second and
  // third — and keeps 109.
  const z = (n: number) => "z".repeat(n)
  const lengths = [40, 45, 60, 9, 9, 9, 9, 9, 9]
  const hints: VideoPromptHint[] = lengths.map((n, i) => ({ text: `${String.fromCharCode(97 + i)}${z(n - 1)}`, group: "effect" }))

  it("drops the second and third", () => {
    const full = foldVideoPrompt({ prompt: "P.", hints })!
    expect(full.length).toBe(218)
    const out = foldVideoPrompt({ prompt: "P.", hints, cap: 133 })
    expect(out).toBe(`P. a${z(39)}, d${z(8)}, e${z(8)}, f${z(8)}, g${z(8)}, h${z(8)}, i${z(8)}`)
    expect(out!.length).toBe(109)
  })
})
