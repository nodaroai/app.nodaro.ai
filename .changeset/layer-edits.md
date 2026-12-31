---
"@nodaro/sdk": minor
---

Saved edits of a Split into Layers job. `client.jobs.listLayerEdits`, `createLayerEdit`, `updateLayerEdit` and `deleteLayerEdit` keep named edits of a completed split in the account: which layers are drawn, bottom to top, each one's box and rotation, whether the background is shown and which split's background it is. An edit may draw layers from several of your splits of the same picture. New types: `LayerEdit`, `LayerEditLayer`, `LayerEditLayerInput`, `LayerEditBox`, `CreateLayerEditParams`, `UpdateLayerEditParams`.

`client.media.mergeLayers` runs Merge Layers (`POST /v1/merge-layers`): a base picture and its layers drawn into one. Its `edit` composes the picture by hand: the layers to draw, bottom to top, each with an optional `box` and `rotation`, and `backgroundHidden` for a PNG with no base. New types: `MergeLayersInput`, `MergeLayersEdit`, `MergeLayersOutput`.
