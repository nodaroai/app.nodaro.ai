# Action FX

> Pick environmental action effects (multi-pick, up to 5) from a 72-entry catalog. Emits a scene-event prompt fragment.

## Overview

The Action FX parameter node describes environmental events that happen WITHIN a scene — earthquake, lightning strike, explosion, falling objects, smoke billowing, etc. Distinct from Character FX (which affects the subject directly): Action FX would make sense in an empty room. Multi-pick lets you compound up to 5 simultaneous effects. Injected into the consumer's prompt via the `cinematography` handle.

## Configuration

| Field     | Type         | Default | Description                                                                                        |
|-----------|--------------|---------|----------------------------------------------------------------------------------------------------|
| actionFx  | multi-select | `auto`  | Catalog entry id(s) — up to 5 entries for compound effects.                                        |
| Pre Text  | text         | empty   | Free-form text prepended to the composed hint.                                                     |
| Post Text | text         | empty   | Free-form text appended to the composed hint.                                                      |
| Hint mode   | select         | `full`    | Which fragment this picker injects downstream — `full` = the long descriptive hint, `compact` = the short professional term. See [Prompt hint mode](./README.md#prompt-hint-mode). |

## Catalog (72 entries)

Examples: `earthquake-tremor`, `earthquake-violent`, `lightning-strike`, `lightning-cluster`, `thunder-crack`, `explosion-fire`, `explosion-shockwave`, `falling-objects`, `falling-debris`, `glass-shatter`, `wall-collapse`, `tree-fall`, `wave-crash`, `flood-rising`, `volcano-eruption`, `tornado`, `dust-storm`, `meteor-impact`, `fire-engulfing`, `smoke-billow`, `mist-roll`, ...

## Inputs & Outputs

**Inputs:** `in` — optional upstream parameter input.
**Outputs:** `out` — composed prompt-hint clause, consumed by downstream AI video nodes via their `cinematography` handle.

## In a video request's `direction`

An `actionFx` id sent in a video request is written as its short name followed by its description in parentheses: `avalanche (a massive avalanche tumbling down a mountainside, wall of churning snow and ice cascading at speed with a billowing powder cloud rolling forward and crushing everything in its path)`. In side-by-side tests the bare name read as a scenery tag (`avalanche` produced nothing, `force field shimmer` vague ripples) while the description made the model perform the event. Some descriptions name a setting of their own (a mountainside, a stormy sky), which can pull the shot's place or light toward it. This rendering is the same whatever hint mode is requested. It applies to the id sent in the `direction` field of `POST /v1/generate-video` and `POST /v1/text-to-video` (from any client, the SDK included) and to a canvas video node's stored direction. Over the model's prompt limit the pick shortens before any clause of the prompt is dropped: it falls back to its short name alone. It is dropped only once every look clause has gone, and then ranks with the scene and framing picks (time of day, setting, shot size, angle and the like) and the camera move: the prompt loses the fewest of those picks that make it fit, and of sets as large the scene picks go first, then framing, then the effects (this pick among them), the camera move last (see [Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes)). The picker node follows its own **Hint mode**: `full` injects the full description, and `compact`, when the picker is wired into a video node's Look, Elements or Cinematography input, injects this same `term (description)` rather than the bare term, so a compact picker and a stored `direction` word a pick identically (its injection preview shows this text while every node it feeds is such a video input). Over the limit a wired picker shortens step by step before it is dropped: a `full` picker first takes this `term (description)`, then the term alone; a `compact` picker goes straight to the term. It is dropped in the same rank as a stored pick, and its own pre/post text stays. On a still-image node, a text input, or through `{Label}`, `compact` is the term.

## Notes

- Action FX is automatically suppressed for still-image consumers (Generate Image, Edit Image, Image-to-Image, Location) — environmental events are inherently temporal.
- For 6+ compound effects, wire two Action FX nodes in parallel into the consumer's `cinematography` handle.

## Common Use Cases

- Disaster sequences (earthquake + glass-shatter + dust-storm).
- Action-movie beats (explosion-fire + flying-debris + shockwave).
- Atmospheric world-building (smoke-billow + mist-roll).

## Distinction from Character FX

- **Action FX** — environmental: "lightning strikes the building", "an earthquake hits the scene".
- **Character FX** — subject-focused: "the subject transforms into a werewolf", "the subject breathes fire".

Both can be wired into the same consumer in parallel.

## See Also

- [Character FX](./character-fx.md), [Atmosphere](./atmosphere.md), [Camera Motion](./camera-motion.md).
