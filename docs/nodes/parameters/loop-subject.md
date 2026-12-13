# Loop Subject

> Pick a loop subject from a 35-entry catalog across 2 categories. Emits a subject descriptor for seamlessly looped video content.

## Overview

The Loop Subject parameter node names the focal element of a looped video clip — tunnel, kaleidoscope, fractal, vortex, flowing-river, etc. Optimized for content that needs to loop seamlessly (background loops, screen-savers, ambient visuals). Injected into the consumer's prompt via the `cinematography` handle.

## Configuration

| Field        | Type   | Default    | Description                                              |
|--------------|--------|------------|----------------------------------------------------------|
| loopSubject  | string | `"tunnel"` | Catalog entry id (e.g. `"kaleidoscope"`, `"vortex"`).    |
| Pre Text     | text   | empty      | Free-form text prepended to the composed hint.           |
| Post Text    | text   | empty      | Free-form text appended to the composed hint.            |
| Hint mode      | select   | `full`       | Which fragment this picker injects downstream — `full` = the long descriptive hint, `compact` = the short professional term. See [Prompt hint mode](./README.md#prompt-hint-mode). |

## Catalog (35 entries across 2 categories)

| Category | Examples |
|---|---|
| **Abstract / Geometric** | tunnel, kaleidoscope, fractal, vortex, mandala, mosaic, spiral, prism, fractured-glass |
| **Natural / Organic** | flowing-river, ocean-waves, drifting-clouds, falling-leaves, snowfall, fire-flicker, lava-flow, smoke-plume |

## Inputs & Outputs

**Inputs:** `in` — optional upstream parameter input.
**Outputs:** `out` — composed prompt-hint clause, consumed by downstream AI video nodes via their `cinematography` handle.

## In a video request's `direction`

A `loopSubject` id sent in a video request is written as its short name followed by its description in parentheses — `ocean waves (…)` — so the loop composition the description carries (typically a wide, centred frame with no foreground subject) reaches the model; the name alone is only the subject noun. This rendering is the same whatever hint mode is requested. It applies to the id sent in the `direction` field of `POST /v1/generate-video` and `POST /v1/text-to-video` (from any client, the SDK included) and to a canvas video node's stored direction. Over the model's prompt limit the pick shortens before any clause of the prompt is dropped: it falls back to its short name alone. It is dropped only once every look clause has gone, and then ranks with the scene and framing picks (time of day, setting, shot size, angle and the like) and the camera move: the prompt loses the fewest of those picks that make it fit, and of sets as large the scene picks go first, then framing, then the effects (this pick among them), the camera move last (see [Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes)). The picker node follows its own **Hint mode**: `full` injects the full description, and `compact`, when the picker is wired into a video node's Look, Elements or Cinematography input, injects this same `term (description)` rather than the bare term, so a compact picker and a stored `direction` word a pick identically (its injection preview shows this text while every node it feeds is such a video input). Over the limit a wired picker shortens step by step before it is dropped: a `full` picker first takes this `term (description)`, then the term alone; a `compact` picker goes straight to the term. It is dropped in the same rank as a stored pick, and its own pre/post text stays. On a still-image node, a text input, or through `{Label}`, `compact` is the term.

## Common Use Cases

- Background loops for live streams, podcasts, or installations.
- Ambient screen-savers and digital-signage assets.
- Music-video b-roll where the visual loops seamlessly.

## See Also

- [Camera Motion](./camera-motion.md), [Composition Effect](./composition-effects.md), [Atmosphere](./atmosphere.md).
