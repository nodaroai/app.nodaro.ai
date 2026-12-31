# Merge Layers

> Put a split picture back together: the base picture with its layers drawn on it, each in its place and in stacking order.

## Overview

Merge Layers is the other half of **[Split into Layers](../ai-image/split-into-layers.md)**. It takes a **base** picture and the **layer data** of a split, and returns one picture: the base with every layer drawn back on it, each scaled to its position box, lowest first. Split a picture, edit or drop some layers, and merge what is left.

It is a local, deterministic compositing step, with no AI model and no provider: nothing is redrawn. It uses the same compositor as **[Image Overlay](./image-overlay.md)**, and it runs with zero API keys in the community edition.

It works with both of Split into Layers' models. A **Seedream 5.5** layer is cropped to its element, so it is scaled back to its position box. A **Nano Banana 3** layer covers the whole picture with its element in place, so it is laid over the whole base as it is.

## How it works

1. Wire Split into Layers' **Base** output into **Base**, and its **Layer data** output into **Layer data**.
2. Optionally pick which layers to merge, and the format.
3. Before a run, the node shows a preview of the merge as the wires stand (the browser draws it from the base and the layer files). Run the node to make the file.

The base does not have to be the split's own: wire any picture into **Base** (a retouched or upscaled copy of it, or a new background) and the layers are drawn on that picture.

## Inputs

| Handle | Type | Required | Description |
|--------|------|----------|-------------|
| Base | image | **Yes** | The picture the layers are drawn on. Any image producer or an uploaded image. |
| Layer data | json | **Yes** | The layers to draw: Split into Layers' **Layer data** output, a list with one entry per layer. Each entry's `url` is the layer's file; its `boxNormalized` or `box` says where it goes (or its `fit`, on a Nano Banana 3 layer) and its `zIndex` its stacking order. Every entry is an object: a bare link in the list is refused. An entry's other fields (`name`, `description`, and `nameOriginal` / `descriptionOriginal` on a layer whose name was translated to English) are not used by the merge. |

The layer files are read from the layer data (each entry's `url`), so there is no separate layers wire: the **Layers** output of Split into Layers does not need to be connected.

## Outputs

| Handle | Type | Description |
|--------|------|-------------|
| Image | image | The merged picture, at the base's pixel size (a base over the size limits below is scaled down to them first). |

## How a layer is placed

- A layer with a position box is scaled to it: its `boxNormalized` (a 0–1000 scale of the base's width and height), else its `box` (the base's pixels). Because `boxNormalized` is a share of the picture, the layers land in the right place on a base of any size.
- A layer with no box is stretched over the whole base. That is what a Nano Banana 3 layer is: the size of the whole picture, with its element on it.
- A layer with a `fit` that placed it (`fit.placed` is `true`; Split into Layers writes it for every Nano Banana 3 layer) is drawn by the fit instead of its box. The whole layer file is scaled and moved so that the element's bounds in the file (`fit.sourceNormalized`) land on its place in the picture (`fit.boxNormalized`); what would land outside the base is cropped. This puts back a layer the model returned enlarged or moved. Example: a layer whose element fills `169.9–828.1` of the file's width and belongs at `154.4–523.4` of the picture's is drawn at 0.56 times its size, its left edge at 59.1 of the base's 1000.
- A layer whose `fit` did not place it (`fit.placed` is `false`), or whose `fit` cannot be read, is drawn by its box as if it had no `fit`: for a Nano Banana 3 layer, over the whole base, as the model returned it. A `fit` that leaves the layer where it is changes nothing either.
- Layers are drawn in `zIndex` order, lowest first. A layer with no `zIndex` takes its place in the list; equal ones keep the list's order.
- A layer that reaches outside the base is cropped to it. A layer with no part on the base is left out; that is not an error.
- The result is the base's pixel size. A base over the size limits below is scaled down to them first, and the result is that size; a pixel `box` is still read on the base as it was sent.
- A box may reach outside the picture (the layer is cropped). A box far outside it is refused before the run starts: a `boxNormalized` corner more than one whole picture away from the base (below -1000 or above 2000), or a `box` corner more than 65,536 pixels from the base's corner.

## An edit (API)

Through the API a run can carry an `edit`: the picture composed by hand instead of put back as it was. The node on the canvas has no setting for it; a request without `edit` is read exactly as described above.

```json
{
  "imageUrl": "https://…/base.png",
  "layerData": [ … ],
  "edit": {
    "backgroundHidden": false,
    "layers": [
      { "key": 3 },
      { "key": 1, "box": { "x1": 100, "y1": 250, "x2": 500, "y2": 500 }, "rotation": 90 },
      { "key": 4, "box": { "x1": 620, "y1": 300, "x2": 780, "y2": 520 }, "part": { "x1": 410, "y1": 55, "x2": 690, "y2": 440 } },
      { "key": 2, "visible": false }
    ]
  }
}
```

- `edit.layers` lists the layers of the picture, bottom to top. `key` is the layer's place in the layer list, counting from 1 (the same numbering as **Layers to merge**: its place in `layerUrls`, or among the `layerData` entries that name a file). Only the layers listed are drawn, in the order listed, whatever their `zIndex`. `layersToMerge` cannot be sent with it. The limit of 100 layers per run counts the layers the edit draws, not the list it draws from: an edit can draw a few layers out of a longer joined `layerData`. Every entry a Split into Layers job stores names its file, so for a split's own `layerData` this `key` is the `key` of a [saved edit](../ai-image/split-into-layers.md#saved-edits-api); when you join the `layerData` of several splits, a layer's `key` is its place in the joined list.
- `visible: false` keeps the layer in the list but leaves it out of the picture.
- `box` (a 0–1000 scale of the base's width and height, each corner from -1000 to 2000) is where the layer is drawn instead of its own box or its fit's. What the layer draws does not change: its whole file, or, for a layer its `fit` moved, the part of the file the fit names. A layer with no `box` in the edit is drawn where a run without an edit draws it.
- `part` (a 0–1000 scale of the **layer's own file**, not of the base: `x1`, `y1`, `x2`, `y2` from 0 to 1000, `x2` at least 1 more than `x1` and `y2` at least 1 more than `y1`) is the part of the layer's file that is drawn: that part is cut out of the file and scaled to the entry's `box`. The box is then the box of what you see (one object in a layer that is a whole transparent canvas), not of the whole file, so `rotation` turns the object about its own centre. Rules:
  - `part` needs a `box` in the same entry; without one the request is refused.
  - It is measured on the whole file as it is stored (after its EXIF orientation), whatever the layer's `fit` says, and it takes the place of the part a `fit` names: with `part`, the layer's `fit` is not read.
  - The cut is in whole pixels of the file: `left = round(x1 ÷ 1000 × file width)`, `right = round(x2 ÷ 1000 × file width)`, the same for `top` and `bottom`, kept inside the file and never narrower or shorter than 1 pixel (a part too small to be a pixel of a small file draws the nearest pixel).
  - A `part` of `0, 0, 1000, 1000` is the whole file. An entry without `part` is drawn exactly as before.
- `rotation` (degrees, -180 to 180, positive clockwise) turns the layer about the centre of the box it is drawn into, after it is scaled to that box. The corners the turn uncovers are transparent.
- `edit.backgroundHidden: true` leaves the base out: the result keeps the base's pixel size and is a PNG, transparent wherever no layer is drawn (`format: "jpeg"` is refused with it). The base is still sent: it gives the picture its size.
- With `edit.layers`, the layer data is used whole: it is not narrowed to the entries whose `baseUrl` is this run's base. So the `layerData` lists of several splits of the same picture can be joined into one request and their layers mixed; a layer of another split lands by its `boxNormalized` (its share of the picture), whatever pixel size that split had. `edit` without `layers` (only `backgroundHidden`) keeps every layer and the usual reading.
- An edit that names a layer that is not in the list, lists a layer twice, hides every layer, or gives a box that is not a rectangle, a rotation past ±180, a `part` that is not a rectangle inside the file (or is under the least size) or a `part` with no `box` answers `400 validation_error` on `edit`, before any credits are held.

**The placement rule, with numbers.** A layer's box in pixels is each corner's share of the base, rounded: `left = round(x1 ÷ 1000 × width)`, `top = round(y1 ÷ 1000 × height)`, the box's width `round(x2 ÷ 1000 × width) − left` and its height likewise (at least 1). The layer is scaled to exactly that box, then turned about the box's centre (`left + width ÷ 2`, `top + height ÷ 2`).

| Base | `box` | `rotation` | Box in pixels (left, top, width × height) | Centre | Rectangle that holds the turned layer |
|------|-------|-----------|--------------------------------------------|--------|----------------------------------------|
| 1000 × 800 | 100, 200 → 500, 700 | 0 | 100, 160, 400 × 400 | 300, 360 | the box itself |
| 1000 × 800 | 100, 250 → 500, 500 | 90 | 100, 200, 400 × 200 | 300, 300 | 200, 100, 200 × 400 |
| 1000 × 1000 | 0, 0 → 500, 500 | 45 | 0, 0, 500 × 500 | 250, 250 | -104, -104, 708 × 708 |
| 1920 × 1080 | 250, 250 → 750, 500 | -30 | 480, 270, 960 × 270 | 960, 405 | 477, 48, 967 × 714 |

The rectangle that holds a turned layer is `⌈|w·cos| + |h·sin|⌉` wide and `⌈|w·sin| + |h·cos|⌉` tall, centred on the same point. A layer is left out only when that rectangle has no part on the base, and it counts toward the size limits below in place of the box. On a canvas the same picture is `translate(centre)`, `rotate(rotation × π ÷ 180)`, then the layer drawn at `-width ÷ 2, -height ÷ 2` at the box's size. With a `part`, draw that part of the file there: `drawImage(file, left, top, right − left, bottom − top, -width ÷ 2, -height ÷ 2, width, height)`, the first four the cut in the file's pixels as above.

**A part and its box, against the whole file's box.** The two say the same picture. If the whole file would sit at box `F` on the base, the object at `part` of it sits at `box.x1 = F.x1 + part.x1 ÷ 1000 × (F.x2 − F.x1)`, `box.x2 = F.x1 + part.x2 ÷ 1000 × (F.x2 − F.x1)`, and the same for `y`. For example a file at `F = -300, 0 → 900, 900` with `part = 500, 100 → 950, 500` is `box = 300, 90 → 840, 450`. Only the box sent is held to the -1000 to 2000 bound, so an object near a corner of its file can be enlarged and turned about its own centre where the whole file's box would be refused.

An edit costs what any Merge Layers run costs.

## Configuration

| Field | Default | Description |
|-------|---------|-------------|
| **Layers to merge** (`layersToMerge`) | every layer | Which layers to keep, as their places in the layer list, counting from 1: `1, 3, 4` merges the first, third and fourth. Empty merges every layer. A number past the end of the list is refused. |
| **Format** (`format`) | `png` | `png` keeps every pixel as it is, transparency included; `jpeg` is a smaller file. JPEG has no transparency: where the merged picture is still transparent (a base with clear areas that no layer covers), it is filled white. |

## Limits

- At most **100 layers** in one run. With more, pick fewer under **Layers to merge**.
- The base and each layer file may be up to 25 MB, and the files of one run (the base and every different layer file) may add up to **400 MB**. A file that several layers name is downloaded once and counted once. A run over the total fails with a message that says so, and is refunded.
- A base or a layer file larger than 8192 pixels on its long side, or than 67 megapixels, is scaled down to fit first. A picture over 100 megapixels cannot be read and fails the run.
- All the downloads of one run have **8 minutes** together. A run whose files take longer fails with a message that says so, and is refunded.
- The layers of one run may add up to 400 megapixels of drawing (each layer counts its box on the base). A run over that is refused; merge fewer layers, or a smaller picture.
- A layer that cannot be downloaded or read fails the run with a message that names it by its place in the list ("layer 3 could not be read as a picture"). The run is refunded; it never completes with a layer missing.

## One base per run

A run merges the layers of **one** picture. When the layer data names the base each layer was cut from (`baseUrl`, which Split into Layers writes) and one of them is the picture wired into **Base**, only that picture's layers are drawn. Otherwise every layer in the data is drawn on the base.

After Split into Layers has run once per picture, a plain wire from its **Base** and **Layer data** hands on the take you are looking at: its base and its own layers. That is the pair Merge Layers merges. Pick another take on the Split into Layers node to merge another picture.

## Credit Cost

**11 credits**<!-- credits: merge-layers --> per run, whatever the picture's size or the number of layers: the same base price as Image Overlay. A run that fails is refunded. Community and Business editions have no credits.

## Library

The merged picture is filed in your Library like any image result.

## API

`POST /v1/merge-layers` with `{ imageUrl, layerUrls?, layerData?, layersToMerge?, format?, edit?, sessionId?, origin? }` queues a job and answers `{ jobId }`.

- `imageUrl`: the base picture.
- `layerUrls`: the layer files, up to 100. Optional when `layerData` names each layer's file.
- `layerData`: a list of layer entries, as Split into Layers' `output_data.layerData` gives it. With `layerUrls`, each file takes the entry with the same `url` (a link that differs only after its `?` or `#`, such as another signed copy of the same file, still matches); the entries are read by place only when none of them carries a `url`. Every entry is an object, and when `layerData` is sent, every layer file that is merged must have an entry: a file no entry names is refused, naming its place. With no `layerData` at all, each file is laid over the whole base.
- `layersToMerge`: a list of whole numbers from 1, each a layer's place in the layer list.
- `format`: `png` (the default) or `jpeg`.
- `edit`: `{ backgroundHidden?, layers?: [{ key, visible?, box?, part?, rotation? }] }`, the picture composed by hand: see [An edit](#an-edit-api).

A request with no layer, a place that is not in the list, a position box that is not a rectangle or is far outside the picture, or a layer file its `layerData` does not name answers `400 validation_error` before any credits are held.

**Retries.** Send an `Idempotency-Key` header: the same request sent again with the same key answers the job the first one started (`{ jobId, deduped: true }`) and holds no credits again.

```json
{
  "imageUrl": "https://…/base.png",
  "layerData": [
    { "zIndex": 1, "boxNormalized": { "x1": 223, "y1": 314, "x2": 875, "y2": 696 }, "url": "https://…/fox.png" },
    { "zIndex": 2, "boxNormalized": { "x1": 120, "y1": 60, "x2": 860, "y2": 190 }, "url": "https://…/title.png" }
  ]
}
```

The finished job's `output_data.imageUrl` is the merged picture, `output_data.width` and `output_data.height` its pixel size, `output_data.layersMerged` the number of layers drawn and `output_data.layersSkipped` the places of the layers left out because no part of them is on the base (absent when there are none). See [API Integration](../../api-integration.md) and the [SDK Reference](../../sdk-reference.md) (`client.media.mergeLayers`).

**The price before a run.** `POST /v1/quote` with `{ "type": "merge-layers", "params": { … the same body … } }` answers the price without starting anything.

## Tips

- To drop an element from a picture, split it, leave that layer's number out of **Layers to merge**, and merge the rest.
- To move a picture's elements onto another background, wire the new background into **Base**.
- For free placement, text, shadows or blend modes, use [Image Overlay](./image-overlay.md).
