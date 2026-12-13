# Parameter nodes — shared behaviour

Parameter nodes are pickers on the canvas. They never call a model and never
produce a job: each one composes a **prompt fragment** that is injected into a
downstream node's prompt, either through that node's `cinematography` handle or
by wiring the picker straight into a Text Prompt / Combine Text / LLM Chat
input.

The per-node pages in this folder list each picker's own fields and catalog.
This page covers the fields **every** picker shares.

## Free text: `preText` / `postText`

Two optional free-text fragments composed around the structured hint:

```
preText, <composed hint>, postText
```

Both are plain strings, both default to empty, and an empty one contributes
nothing (no stray commas). Use them for one-off detail the catalog does not
cover — `"wet-haired, covered in paint"` before, `"wearing a leather jacket"`
after.

## Prompt hint mode

Every catalog-backed picker can inject its selection in one of two registers:

| `hintMode` | What gets injected | Example (Framing → medium close-up) |
|---|---|---|
| `full` (default) | The long descriptive hint — the full clause, written for models that respond to prose. | `medium close-up, subject framed from the chest up` |
| `compact` | The short professional term — the words a crew would actually use. | `medium close-up` |

Both registers describe the same selection. `full` gives a diffusion model more
to hold on to; `compact` keeps the prompt short when many pickers feed one
generation, or when the model already knows the trade vocabulary and the long
form only dilutes it. `preText` / `postText` are appended in both modes.

**Exception — Transition.** A transition is always written as its term followed by
its description in parentheses, in both modes, because video models did not
perform a transition from its term alone. See [Transition](./transition.md).

**Video — every motion picker.** For the same reason, an id in a video
request's `direction` field for Camera Motion, Action FX, Temporal, Transition or
Loop Subject is written as `term (description)`. Wired into a video node's Look,
Elements or Cinematography input, the Camera Motion, Action FX, Temporal and
Loop Subject picker nodes keep their hint mode with one change: `compact` there
is that same `term (description)` instead of the bare term, so a compact picker
and a stored `direction` word a pick identically; `full` is the full
description, as everywhere. Only the picker wired into the video node changes:
a picker wired into another picker's start or end state keeps its own text.
See each picker's page for its exact rule; Camera Motion uses a concise video
description for its long entries.

**Video — over the model's prompt limit.** A picker wired into a video node is
not always sent whole. When the prompt is too long for the model, every pick
shortens before any is dropped, looks first, then scene and framing, then
motion: a look picker (Style, Mood, Color Look and the other look pickers) set
to `full` falls back to its `compact` form, then a `full` scene or framing
picker, then a `full` motion picker (Camera Motion, Action FX, Temporal, Loop
Subject) to its compact `term (description)` and then to the term alone, a
`compact` one straight to the term. Then the looks are dropped, before any
other pick. Scene pickers (Setting, Atmosphere, Era, Backdrop), framing pickers
(Framing, Pose, Lens) and motion pickers rank together after every look, the
same way as the ids stored on the node: the fewest picks that make the prompt
fit go, and among sets as large the scene picks go first, then framing, then
effects (Action FX, Temporal, Loop Subject, Transition), the camera move last.
A Lighting picker ranks with the scene picks when it sets a time of day, with
the looks otherwise. Your own
text is never shortened or dropped: a picker's `preText` / `postText`, and
what is wired into a Camera Motion's or Transition's start and end state that
is not a picker's catalog text — a Text Prompt, a Tone, a picker with no drop
group (Person, Styling and the like) — stays when the picker goes, in the
order it read. Under the limit nothing changes.
The full order is in
[Cinematic direction on the video routes](../../api-integration.md#cinematic-direction-on-the-video-routes).

**Where to set it.** Two places, same lever. On the canvas: hover (or select)
any picker node — the control row at the top of the card carries a **Prompt
hint** toggle on the left — `Full` / `Compact` — beside the existing Picks /
Prompt / Both display-mode toggle. Switch the node to the **Prompt** or **Both**
display mode to read the exact fragment the node will inject; the preview
updates with the toggle. In the config panel: the same toggle sits beside the
**Will inject into prompt** preview at the top of every picker's panel, and that
preview shows the same composed fragment.

**Defaults and compatibility.** The field is absent on nodes created before the
lever existed, and absent means `full` unless the node is composed by a compact
composer (see *Inheritance* below) — no existing workflow changes behaviour.
Nothing is rewritten when you switch: the mode is stored as `hintMode` in the
node's data, so it travels with copy/paste and node duplication, is captured by
[node presets](../presets.md), and survives export/import.

**Inheritance.** Two pickers compose *other* pickers into one sentence:
[Camera Motion](./camera-motion.md) and [Transition](./transition.md), through
their `startState` / `endState` handles. Setting either of those to `compact`
propagates the mode into the pickers wired to those handles, so the composed
sentence stays at one level of detail instead of mixing a short term with two
paragraphs. A wired picker that declares its own `hintMode` always wins over
what it inherits — including an explicit `"full"`, which is how you opt one
input back out of a compact composer. A picker read on its own (the canvas
preview, the config-panel preview, a direct wire into a Text Prompt or an LLM
Chat) inherits nothing and uses its own mode, so the same node can read `full`
in its preview and inject `compact` inside a compact composer.

[Character FX](./character-fx.md) and [Character Motion](./character-motion.md)
compose a `target` too (Character Motion also a `partner`), but those are
character / face / object / location references rather than pickers — each
contributes a NAME, not a fragment, and that name is injected in both modes.

**Authoring workflow JSON directly** (MCP, SDK, or an imported file): set it on
the picker node's `data`.

```json
{
  "id": "framing-1",
  "type": "framing",
  "data": { "label": "Framing", "shotSize": "medium-close-up", "hintMode": "compact" }
}
```

Only `"full"` and `"compact"` are meaningful; any other value is treated as
undeclared — which means `full`, or the mode inherited from a compact composer.
Compact is opt-in, so a typo can never silently shorten a prompt.

**Which nodes have it.** Every picker listed under *Picker nodes* in the
[node reference](../README.md) — all five families: Look, Camera,
Subject / Object, Multi-dim composed pickers (Framing, Lighting, Person,
Styling, Temporal, Exposure Settings) and Sound / Music / Voice. The free-text
and pure-runtime parameter nodes (Tone, Style Guide, Provider, Scene Count,
Duration, Aspect Ratio, Motion) have no catalog term behind them, so they carry
no hint-mode toggle.

## Preview pictures: real or illustration

On nodaro.ai, the Look and Camera pickers picture each option with a real
render: the same base frame put through that option. For Camera Motion it is a
short silent clip that loops over its still wherever the option is pictured —
the picker, the canvas node and a published app's input card (icon-size spots
such as a dropdown's items show the still); with reduced motion turned on in
your OS, only the still shows. Each of those pickers also
has a drawn illustration, and you can pick which one a node shows.

**Which pickers.** Camera Motion, Color / Look, Style, Lens, Lighting,
Atmosphere, Camera / Film, Framing and Mood (whose illustration is its emoji).
Era and Composition Effects have no illustration, so they always show the
render. Self-hosted installs (Community / Business) have no renders at all:
they show the illustrations and never offer the switch.

**Where to switch.** Two places, same setting. On the canvas: hover (or
select) the node — a two-icon switch (film = real, pen = illustration) sits
beside the selected option's title, in the **Picks** and **Both** display
modes. In the config panel and the fullscreen picker: the same switch sits
beside the picker's heading and changes both the option grid and the node.

**What is saved.** The choice is saved on the node as `previewStyle` (`"real"`
or `"illustration"`); absent means `"real"`, so existing workflows look the
same as before. It changes only the pictures, never the prompt fragment. A
published app's input card follows the creator's saved choice and offers app
users no switch. Your last choice for each picker type is remembered in this
browser and applied to the next node of that type you add. Camera Motion and
Color / Look remember separately, and nodes already on the canvas keep
their own setting.
