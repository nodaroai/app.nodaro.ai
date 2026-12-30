# Component

> Embed a published Nodaro Component (reusable sub-workflow) from the marketplace directly into your workflow.

## Overview

The Component node lets you drop any published Component — a curated, versioned sub-workflow from the Nodaro marketplace or your own published apps — into your current workflow. The component's exposed inputs, settings, and outputs are surfaced directly in the config panel, so you configure and wire it just like any other node.

A component cannot stop for a review: one that holds an [Apply EDL](../processing-video/apply-edl.md) render set to **Preview** is refused when it is published, and the run of a version published earlier is refused before any of its nodes runs (code `preview_render_nested`). Set the render's **Quality** to **Final** before publishing. A node with **Review before render** on ([Tighten Episode](../processing-video/tighten-episode.md#review-before-render), [Trailer](../processing-video/episode-trailer.md#review-before-render), [Clip Pack](../processing-video/clip-pack.md#review-before-render)) holds a review too, and is refused the same way: “A component cannot stop for a review: turn off “Review before render” on every node that has it on before publishing it.” A run that is refused for it records `preview_render_nested_review_on` (`preview_render_nested_mixed` when a render set to Preview holds it too). (Rolled out under a flag, `PREVIEW_STOP_RULE_ENABLED`; see [Apply EDL](../processing-video/apply-edl.md#a-run-stops-at-a-preview). Where it is off, publishing is not refused and neither is a run up front: a render set to Preview hands its preview on, and a node with Review before render on — which nobody can review inside a component — fails when the component's run reaches it (`preview_review_required`, nothing charged for it), after the nodes before it have run and been charged.)

Components are versioned. The node records the version it was added at (`pinnedVersion`). When the component publisher releases a new version, you can refresh the node to pick it up. The credit cost is estimated from the component's content and shown in the config panel.

## When to Use

- Reuse a polished generation sub-workflow (e.g., a "Portrait Reel" template) across multiple projects without rebuilding it
- Drop in a community-published image or video pipeline as a black-box step
- Build complex, deeply-nested pipelines by composing multiple components

## Configuration

After adding a Component node from the toolbar, a picker dialog opens for you to choose the component. Once selected, the config panel shows:

| Section | Description |
|---------|-------------|
| **Inputs** | Input handles exposed by the component. Wired connections show "Connected from upstream"; unwired text inputs are editable inline. |
| **Settings** | Exposed settings the component author made configurable (text, number, select, toggle, aspect-ratio). Each shows the value the component runs with until you choose another; the sizes listed for a video or a Lip Sync are the ones its model renders. Values are stored per `nodeId:field` key. |
| **Outputs** | Read-only list of output handles and their types. |

The credit estimate updates as you change settings (debounced 400 ms), and opening the panel again keeps it at the node's own settings.

## Inputs & Outputs

**Inputs:** Dynamically determined by the component's exposed input handles (`in_<handleId>`). Type and required status are shown per handle in the config panel.

**Outputs:** Dynamically determined by the component's exposed output handles. Types include `text`, `image`, `video`, `audio`, and `json`.

## Pricing

Variable — determined by the nodes inside the component and the settings you configure. An estimated credit cost is shown on the node and in the config panel.

The cost counts each picture the component asks for as given. Some video models charge more for a video made from text than for one made from a picture (see [Generate Video](../ai-video/generate-video.md#a-start-picture-and-the-price-shown)), so a component that asks you for the picture of one is listed as a range: from a run that is given its pictures, up to one that is not. A picture you cannot leave out has one price: the creator's own inside the component, or a sample saved in an input, which a run uses when you leave that input empty. A text the component asks for counts as given too. Where that text fills a column of a [List](../input/list.md) inside the component, a run without it makes one run for each cell saved in that column, and the "up to" figure counts that run.

On your canvas the node shows the figure that fits what you give it: its cost, its **Run** button, the total of every run it is part of and the credit check before a run all use it. An input with a wire into it counts as given, and one that is empty as left out: while a picture input is empty, the figure is what a run without that picture costs.

A text is priced as what it says, whether it comes from a [Text](../input/text-prompt.md) node or is typed into the component. Where it fills a List inside the component, each of its lines is a run of its own; where a voice reads it, its length counts. A text that another step has still to write is not known before the run: it counts as one line, or as the text its creator saved in that input.

When you change a text, the node shows the higher of its last price and the component's own until the new one arrives. If the new price cannot be had before a run, the confirmation says that the price is not checked and that the run may cost more.

An app that holds a component prices it the same way on its page, with what its user typed, once you are signed in.

## Common Use Cases

- Include a "Remove Background + Upscale" component as a processing step in a larger pipeline
- Drop a community "Storyboard Generator" component and wire its video output to Combine Videos
- Build a library of personal components (publish your own workflows) and reuse them across projects

## Tips

- Click the refresh icon in the config panel to pull the latest published metadata and credit estimate.
- Input handles that are not wired can be filled inline (text type) or require a wire (image/video/audio type).
- The `pinnedVersion` is set when you add the node; it does not auto-upgrade. Use the refresh to move to the latest version intentionally.
- Outputs vary by component — inspect the **Outputs** section in the config panel to see handle names and types before wiring downstream nodes.
