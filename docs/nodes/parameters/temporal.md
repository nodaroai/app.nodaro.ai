# Temporal

> Multi-dim picker for temporal-speed + freeze + direction + shutter (18 catalog options across 4 fields). Emits a temporal-effect prompt fragment.

## Overview

The Temporal parameter node controls time-based effects in generated video — slow-motion, time-freeze, time-lapse, reverse, shutter-blur signature. Video-only: automatically suppressed for still-image consumers (Generate Image, Edit Image, Image-to-Image, Location). Wired to an AI video node's `cinematography` handle.

## Configuration (4 sub-fields)

| Field             | Type   | Description                                                                                            |
|-------------------|--------|--------------------------------------------------------------------------------------------------------|
| temporalSpeed     | string | Playback speed — `normal`, `slow-motion`, `super-slow-motion`, `fast-motion`, `time-lapse`, `hyperlapse`. |
| temporalFreeze    | string | Freeze treatment — `none`, `freeze-frame`, `bullet-time`, `time-stop`.                                 |
| temporalDirection | string | Direction of time — `forward`, `reverse`, `oscillating`, `loop`.                                       |
| temporalShutter   | string | Shutter signature — `natural`, `high-shutter-crisp`, `low-shutter-blur`, `strobe`, `rolling-shutter`.  |
| Pre Text          | text   | Free-form text prepended to the composed hint.                                                         |
| Post Text         | text   | Free-form text appended to the composed hint.                                                          |
| Hint mode           | select   | Which fragment this picker injects downstream — `full` (default) = the long descriptive hint, `compact` = the short professional term. See [Prompt hint mode](./README.md#prompt-hint-mode). |

## Catalog (18 catalog options across 4 fields)

The picker UI groups choices by dimension. Each dimension is optional.

## Inputs & Outputs

**Inputs:** `in` — optional upstream parameter input.
**Outputs:** `out` — composed prompt-hint clause, consumed by downstream AI video nodes via their `cinematography` handle.

## In a video request's `direction`

A temporal id sent in a video request (`temporalSpeed`, `temporalFreeze`, `temporalDirection`, `temporalShutter`) is written as its short name followed by its description in parentheses, with any part of the description that only repeats the name removed: `slow motion (footage slowed down with smooth deliberate movement)`, `bullet time (bullet time effect, subject completely frozen mid-motion while camera orbits around them, …)`. In side-by-side tests the name alone did not work — `bullet time` was read as flying debris and `speed ramp` produced no speed change — while the name with its description did. This rendering is the same whatever hint mode is requested. It applies to the id sent in the `direction` field of `POST /v1/generate-video` and `POST /v1/text-to-video` (from any client, the SDK included) and to a canvas video node's stored direction. Over the model's prompt limit the pick shortens before any clause of the prompt is dropped: it falls back to its short name alone. It is dropped only once every look clause has gone, and then ranks with the scene and framing picks (time of day, setting, shot size, angle and the like) and the camera move: the prompt loses the fewest of those picks that make it fit, and of sets as large the scene picks go first, then framing, then the effects (this pick among them), the camera move last (see [Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes)). The picker node follows its own **Hint mode**: `full` injects the full description, and `compact`, when the picker is wired into a video node's Look, Elements or Cinematography input, injects this same `term (description)` rather than the bare term, so a compact picker and a stored `direction` word a pick identically (its injection preview shows this text while every node it feeds is such a video input). Over the limit a wired picker shortens step by step before it is dropped: a `full` picker first takes this `term (description)`, then the term alone; a `compact` picker goes straight to the term. It is dropped in the same rank as a stored pick, and its own pre/post text stays. On a still-image node, a text input, or through `{Label}`, `compact` is the term.

## Composition

Output joins the set sub-field descriptors. Example with `temporalSpeed: "slow-motion"`, `temporalDirection: "reverse"`:

> *"slow motion, reverse playback"*

## Common Use Cases

- Sports / action cinematography (slow-motion at peak action).
- Time-lapse city/nature scenes.
- Music-video stylistic beats (bullet-time at the drop).
- Reverse-direction storytelling moments.

## See Also

- [Camera Motion](./camera-motion.md), [Composition Effect](./composition-effects.md), [Action FX](./action-fx.md).
