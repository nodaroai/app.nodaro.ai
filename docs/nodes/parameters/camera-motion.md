# Camera Motion
> Specify the camera movement type for connected video generation nodes.

## Overview

The Camera Motion parameter node defines the type of camera movement to apply in generated video content. It provides five standard camera motion presets that influence how the virtual camera behaves during video generation. This parameter is consumed by video generation nodes and script generation nodes to control the cinematographic feel of output clips.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Camera Motion | select | `"static"` | Camera movement type: `static`, `pan-left`, `pan-right`, `zoom-in`, `zoom-out` |
| Hint mode     | select | `full`     | Which fragment this picker injects downstream — `full` = the long descriptive hint, `compact` = the short professional term. See [Prompt hint mode](./README.md#prompt-hint-mode). |

### Camera Motion Types

| Type | Description |
|------|-------------|
| `static` | No camera movement. Locked-off shot. Best for dialogue, product shots, and scenes where subject motion provides visual interest. |
| `pan-left` | Camera pans horizontally to the left. Reveals new scene elements from right to left. Good for establishing shots and landscape reveals. |
| `pan-right` | Camera pans horizontally to the right. Reveals new scene elements from left to right. Good for following subject movement or establishing shots. |
| `zoom-in` | Camera zooms into the subject. Creates focus and intimacy. Good for dramatic emphasis, reveals, and drawing attention to details. |
| `zoom-out` | Camera zooms out from the subject. Reveals context and environment. Good for establishing shots, endings, and showing scale. |

## In a video request's `direction`

A `cameraMotion` id sent in a video request is written as the move's short name followed by a description in parentheses: `crane up (the camera rises on a jib arm in a sweeping arc, climbing higher while drawing back, and tilts steadily downward as it rises until it looks down over the whole scene from a high, wide vantage; fixed focal length, strong parallax as the scene slides down the frame; no zoom, no sideways drift)`. In side-by-side tests the name alone was misread — `truck left` produced a vehicle driving into frame and `crane up` a sinking camera — while the name with its description produced the intended move. Moves whose catalog description is longer than 300 characters (the pans, tilts, zooms, dollies, trucks, pedestals, cranes, the push/pull family, arcs and orbits, and the texture, roll, aerial and special moves whose tested descriptions are paragraphs) use a concise video description of at most 300 characters instead, keeping the direction of travel, whether the focal length changes, the parallax, and what must not happen; the full paragraph is unchanged and is still what the picker injects in `full` mode, on video too. A compact picker on a video node keeps its wired start and end states after the description: `dolly in (…), beginning with …, ending with …`. No rendered camera fragment exceeds ~350 characters. This rendering is the same whatever hint mode is requested. It applies to the id sent in the `direction` field of `POST /v1/generate-video` and `POST /v1/text-to-video` (from any client, the SDK included) and to a canvas video node's stored direction. Over the model's prompt limit the pick shortens before any clause of the prompt is dropped: it falls back to its short name alone. It is dropped only once every look clause has gone, and then ranks with the scene and framing picks (time of day, setting, shot size, angle and the like) and the effects: the prompt loses the fewest of those picks that make it fit, and of sets as large the camera move goes last (see [Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes)). The picker node follows its own **Hint mode**: `full` injects the full description, and `compact`, when the picker is wired into a video node's Look, Elements or Cinematography input, injects this same `term (description)` rather than the bare term, so a compact picker and a stored `direction` word a pick identically (its injection preview shows this text while every node it feeds is such a video input). Over the limit a wired picker shortens step by step before it is dropped: a `full` picker first takes this `term (description)`, then the term alone; a `compact` picker goes straight to the term. Every form keeps a Text Prompt, a Tone or a picker with no drop group wired into its start and end state as it read; a look, framing or motion picker wired there reads at its compact detail in the shorter forms. It is dropped in the same rank as a stored pick, and the user's own words in it stay, in the order they read: its pre/post text, a Text Prompt or Tone wired into a start or end state, a picker with no drop group there (a Person, for example) whole, and a nested look, framing or motion picker's own pre/post text (its catalog text goes with the move). On a still-image node, a text input, or through `{Label}`, `compact` is the term.

## Inputs & Outputs

**Inputs:**
- `in` -- optional upstream input (rarely used; Camera Motion is typically a root parameter node)

**Outputs:**
- `out` -- camera motion string, consumed by downstream video generation and script nodes
## Supported Providers

Not applicable. This is a data-passing parameter node with no AI provider.

## Best Practices

- Use "static" as the default when the scene's subject motion provides enough visual interest on its own.
- Alternate camera motions across consecutive scenes in a storyboard to create visual variety and maintain viewer engagement.
- Match camera motion to narrative intent: zoom-in for reveals and emphasis, zoom-out for context and conclusions, pans for environmental storytelling.
- Combine Camera Motion with the Motion parameter node for full control: Camera Motion defines how the camera moves, while Motion defines how much the subjects move.

## Common Use Cases

- Adding cinematic camera movement to AI-generated video clips.
- Creating consistent camera language across all scenes in a multi-clip storyboard.
- Parameterizing template workflows for different shooting styles (static documentary vs. dynamic action).

## Tips

- Camera motion is a hint to the video generation provider. Not all providers support all camera motion types natively. Some may approximate the requested motion through prompt engineering.
- The output handle is named `out` (not `cameraMotion`), which means it connects to the generic input on downstream nodes.
- For more complex camera movements (dolly, crane, tracking), describe them in the text prompt of the video generation node directly rather than using this parameter node.
