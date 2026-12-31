# Split into Layers

> Pull one picture apart into a base picture and separate layers — each element on its own transparent PNG — with each layer's name, description, position box and stacking order.

## Overview

Split into Layers takes one image and finds its elements: a person, an animal, a product, a line of text, a logo. Each element comes back as its own **layer**, a transparent PNG cut out to that element, together with a **base** picture (the scene behind them) and **layer data** that says what each layer is and where it sits. Edit, animate or replace the layers one by one, then put them back together.

Leave **What to separate** empty and the node finds the main elements itself, or describe the elements you want.

Two models do the splitting. **Seedream 5.5** (the default) lets you set **Max layers**, crops each layer to its element and names it. **Nano Banana 3** makes the number of layers you set, one layer for each layer you describe, or, left on Auto, as many as it finds; each of its layers covers the whole picture with its element in its original place, and it is charged for each image it returns.

## How it works

1. Connect an image (Upload Image, Generate Image or any node that outputs an image), or upload one on the node.
2. Pick the **Model**. With Seedream 5.5 set **Max layers** and **Size**; with Nano Banana 3 set **Resolution** and, if you want, **Layers** and **Layer descriptions**. Optionally describe what to separate.
3. Run the node. A run usually takes under a minute.
4. The node shows the base picture and a strip of the layers, each with its name.

## Inputs

| Handle | Type | Required | Description |
|--------|------|----------|-------------|
| Image | image | **Yes** | The picture to split: JPEG, PNG or WebP on Seedream 5.5, JPEG or PNG (up to 50 MB) on Nano Banana 3. A larger or other file (WebP on Nano Banana 3, HEIC, AVIF, …) is converted first. A wired Character, Object or Location is used as the image. |

## Outputs

| Handle | Type | Description |
|--------|------|-------------|
| Base | image | The base picture: on Seedream 5.5 an opaque PNG; on Nano Banana 3 the background with the elements removed (usually a JPEG). |
| Layers | image list | Every layer, bottom to top: transparent PNGs, each cut out to its element (Seedream 5.5) or covering the whole picture with its element in place (Nano Banana 3). |
| Layer data | json | One entry per layer, in the same order as **Layers** (below). |

**Layers** is a list. A wire from it runs the next node **once per layer** (Each, the default): wire it into Upscale Image to upscale every layer, or into Generate Video to animate each one. Set the wire to **Bundle** to hand every layer at once to a node that takes several images, such as Image Collage or Generate Image's references.

### Layer data

```json
[
  {
    "name": "Arctic fox",
    "description": "The full body of the standing white arctic fox, with no background.",
    "zIndex": 1,
    "width": 1108,
    "height": 946,
    "box": { "x1": 228, "y1": 482, "x2": 897, "y2": 1070 },
    "boxNormalized": { "x1": 223, "y1": 314, "x2": 875, "y2": 696 },
    "url": "https://…/layer.png",
    "baseUrl": "https://…/base.png"
  }
]
```

- `zIndex`: the stacking order. 1 sits on the base; a higher number is drawn above.
- `box`: where the layer sits on the base picture, **in the base's pixels** — `x1`, `y1` the top-left corner, `x2`, `y2` the bottom-right.
- `boxNormalized`: the same box on a 0–1000 scale of the base's width and height.
- `width`, `height`: **the layer file's own pixels**. A layer is not cut at the base's scale: it is cropped to its element and saved at about the Size's pixel budget (about one megapixel at 1K), at the element's own shape. To put a layer back in place, scale it to its `box`.
- `name`, `description`: what the element is, in English where it could be translated. A layer may come without them. When the model writes one in another language (any text with a letter outside plain A–Z, such as another script or an accented letter), it is translated to English before the run is stored, so the node, the Library file names, the API and any app built on the node all get English. The translation is part of the run: it adds nothing to the price. Where a translation cannot be made, the model's own words are kept for that name or description, so one run can hold both. A translated description longer than 500 characters is cut at a word.
- `nameOriginal`, `descriptionOriginal`: the model's own words (at most 2,000 characters), present only on a layer whose `name` or `description` was translated.
- `url`: the layer's file (the same as its entry in **Layers**).
- `baseUrl`: the base picture the layer was cut from (the same as **Base**).

**On Nano Banana 3** every layer is the size of the whole picture, with its element on it and the rest transparent. The model is meant to leave the element at its original place, but it can return it enlarged and moved inside the layer, so each layer also carries a `fit` (below) that says where its element belongs. Its `box` is the whole picture (`{ "x1": 0, "y1": 0, "x2": <width>, "y2": <height> }`, left out when the picture's size cannot be read), `boxNormalized` is `{ "x1": 0, "y1": 0, "x2": 1000, "y2": 1000 }`, `width` and `height` are the picture's, and `zIndex` follows the order the model returned the layers in. Nano Banana 3 returns no `name` or `description`.

### Fitted layers (Nano Banana 3)

After a Nano Banana 3 run, each layer is compared with the picture you split, and its entry gets a `fit`: where the layer's element sits in that picture. Merge Layers draws a placed layer by its fit, so a layer the model returned enlarged or moved goes back on its element. The layer files themselves are not changed, and the fit adds nothing to the price.

```json
{
  "zIndex": 1,
  "width": 1024,
  "height": 1024,
  "box": { "x1": 0, "y1": 0, "x2": 1024, "y2": 1024 },
  "boxNormalized": { "x1": 0, "y1": 0, "x2": 1000, "y2": 1000 },
  "fit": {
    "placed": true,
    "confidence": 0.68,
    "source": { "x1": 174, "y1": 352, "x2": 848, "y2": 870 },
    "sourceNormalized": { "x1": 169.922, "y1": 343.75, "x2": 828.125, "y2": 849.609 },
    "box": { "x1": 158, "y1": 552, "x2": 536, "y2": 842 },
    "boxNormalized": { "x1": 154.364, "y1": 538.865, "x2": 523.37, "y2": 822.463 }
  },
  "url": "https://…/layer.png",
  "baseUrl": "https://…/base.jpg"
}
```

- `fit.placed`: `true` when the element was found in the picture. `false` means the layer could not be placed with confidence: it is flagged, and it is drawn as the model returned it.
- `fit.confidence`: 0 to 1, how closely the element's pixels match the picture at the place chosen (1 is the same pixels). A layer is placed from 0.5 up.
- `fit.source`: the bounds of the element's opaque pixels **in the layer's own file**, in that file's pixels. `fit.sourceNormalized` is the same on a 0–1000 scale of the file's width and height.
- `fit.box`: where those bounds belong **in the picture you split**, in that picture's pixels. `fit.boxNormalized` is the same on a 0–1000 scale of the picture's width and height.
- `fit.reason`: only on a layer that was not placed. `no-match`: nothing in the picture looks like the element (for example, the model redrew it). `ambiguous`: the element matches two places about equally well (two cups alike, a plain patch on a plain wall). `shape`: the layer's width to height is not the picture's (more than 2% apart), so it does not show the same scene. `empty`: the layer has no opaque pixels. `budget`: the search ran out of time. `error`: the picture or the layer could not be read.

A layer that is already in place has a `fit.box` equal to its `fit.source`.

**Drawing a placed layer yourself.** Everything needed is in `fit`; use the two `…Normalized` boxes, which are shares (0–1000) and so hold for a layer file or a canvas of any pixel size. Let `s = fit.sourceNormalized` and `b = fit.boxNormalized`. The layer file is drawn whole, scaled by `kx = (b.x2 - b.x1) / (s.x2 - s.x1)` across and `ky = (b.y2 - b.y1) / (s.y2 - s.y1)` down (the two are equal but for rounding), with its top-left corner at `left = b.x1 - s.x1 × kx`, `top = b.y1 - s.y1 × ky` and a size of `1000 × kx` by `1000 × ky`, all on the 0–1000 scale of the canvas: multiply the across values by the canvas's width ÷ 1000 and the down values by its height ÷ 1000 to get pixels. Clip at the canvas's edge. On an HTML canvas that is `ctx.drawImage(layer, left × W / 1000, top × H / 1000, 1000 × kx × W / 1000, 1000 × ky × H / 1000)`, with `W` and `H` the canvas's size. Draw the layers in `zIndex` order on the base. A layer with `fit.placed` false, or with no `fit`, is drawn by its `boxNormalized` (for a Nano Banana 3 layer, over the whole canvas). Worked example, with the `fit` above: `kx = (523.37 - 154.364) / (828.125 - 169.922) = 0.5606`, `left = 154.364 - 169.922 × 0.5606 = 59.1`, `top = 538.865 - 343.75 × 0.5606 = 346.2`, size `560.6` by `560.6`; on a 1024×1024 canvas the layer is drawn 574 pixels wide with its corner at (61, 354).

The boxes are measured on the picture you split, and the base a Nano Banana 3 run returns has that picture's framing, so they are drawn as shares of the base. On a base of another shape the places no longer hold.

How a layer is found: the element (the layer's opaque pixels) is compared with the picture at every place and at sizes from 0.3 to 3 times its size in the layer, and the closest match is kept. The layer's own place wins when it matches about as well as the best one found. When a second, far-off place matches about as well as the best one (within a quarter of its difference), neither is chosen. Elements that are cut off by the picture's edge after the model enlarged them, turned, or redrawn cannot be placed and are flagged.

Time: one layer's search has 6 seconds of its own, and the fit of a run's layers has 90 seconds in all, from start to answer, downloads and any wait included; a layer not answered by then is flagged `budget`. A run is never failed or re-priced by the fit.

A Seedream 5.5 layer has no `fit`: its `box` already says where it goes.

### Several pictures in one run

Wire a list of pictures into **Image** (a List of image links, or a node that makes several images on an Each wire) and the node runs once per picture. Each run's result is its own take, with that picture's base, layers and layer data. Then:

- **Base** lists one base picture per picture that produced a result, in the order the pictures came in. A picture whose run failed has no base, so it is left out of the list.
- **Layers** hands on every picture's layers, picture by picture: an Each wire runs the next node once per layer of every picture (the first picture's layers, then the second's, and so on), Bundle hands them all at once, and `item:N` picks from the whole list. A list node (Filter List, Sort List and the like) collects every picture's layers too.
- **Layer data** lines up with those layers one for one. Each entry also carries `row`: the number of the input picture it came from, counting from 0. A picture with no layers adds nothing to **Layers** or **Layer data**, and neither does a picture whose run failed, but each keeps its number, so `row` can skip a number.

To pair a layer with its base, use its `baseUrl`, not `row`. **Base** lists only the pictures that produced a result, so once a picture fails, a later picture's `row` no longer matches its place in **Base**. In the example below, the second picture failed: the owl's base is the second item of **Base**, while its `row` is 2.

```json
[
  { "name": "Fox", "zIndex": 1, "url": "https://…/fox.png", "baseUrl": "https://…/base-1.png", "row": 0 },
  { "name": "Owl", "zIndex": 1, "url": "https://…/owl.png", "baseUrl": "https://…/base-3.png", "row": 2 }
]
```

A run on one picture gives layer data without `row`, as above.

**The take you pick.** The node shows the layers of the take you are looking at; pick another take to see its picture's layers. A plain wire (one with no Each, Bundle or `item:N` set) follows that take, from every output: **Base** hands on its base picture, **Layers** its first layer (nothing when that picture made none) and **Layer data** its own entries, without `row` (`[]` when it made none). So does a node that reads one JSON value, such as Extract Field or JSON Process: wire it from **Layer data** and it reads the picked take's entries. An Each wire, a Bundle, `item:N` and a list node still hand on every picture's, whichever take you pick.

**A later run on one picture ends the batch.** Run the node again on a single picture and the batch is over: **Base** no longer lists the earlier pictures, and **Base**, **Layers** and **Layer data** all hand on the take you are looking at — the new one, or an older one you pick, each with its own layers and layer data. An Each wire from **Base** then fans out over nothing: the next node runs once, on that take. A run that fails, or that you discard or stop, keeps the batch as it was.

Before the first run, the run estimate counts an Each wire from **Layers** at the most layers one run delivers, for every picture: with Seedream 5.5 its Max layers; with Nano Banana 3 its **Layers** number less the background, else one fewer than its **Layer descriptions**, else (on Auto, when the model decides) 99, the most layers a run delivers. An Each wire from **Base** counts one run per picture. After a run, it counts what each wire will hand on.

## Configuration

| Field | Default | Description |
|-------|---------|-------------|
| **Model** (`provider`) | `seedream-5.5` | `seedream-5.5` (Seedream 5.5) or `nano-banana-3` (Nano Banana 3). |
| **Resolution** (`resolution`) | `1K` | Nano Banana 3 only: `1K`, `2K`, `4K` or `8K`, the size of every image it returns (the background and each layer). |
| **Layers** (`numLayers`) | `auto` | Nano Banana 3 only: how many layers it returns, **the background included** — 3 to 6 (4 is the background and 3 element layers), or `auto`, and the model decides. |
| **Layer descriptions** (`layerPrompts`) | none | Nano Banana 3 only: one description per layer, 3 to 6 of them, each 1 to 500 characters — the background's first, then one for each element layer. The layers are split following them, one layer per description. |
| **Max layers** (`maxLayers`) | 9 | Seedream 5.5 only. The most layers a run makes, from 1 to 99. The base comes on top of them. A picture with more elements than this gets fewer, larger layers: elements are grouped, never dropped. |
| **Size** (`size`) | `1K` | Seedream 5.5 only. The pixel budget of each image: `1K`, `1.5K` or `2K`, or `auto` — the picture's own size, between 1K and 2K. |
| **What to separate** (`prompt`) | empty | Optional, up to 2,000 characters: which elements to split out, in plain words. You can mark where an element is with `<bbox>x1 y1 x2 y2</bbox>`, the corners on a 0–1000 scale of the picture, e.g. `Separate the title <bbox>179 58 809 197</bbox> and the parrot <bbox>330 274 641 991</bbox>`. Empty, the node finds the main elements itself. On Nano Banana 3, name the elements in plain words (the box marks are Seedream 5.5's); empty, every element gets its own layer. |

### Layers and layer descriptions (Nano Banana 3)

Set **Layers** to ask for an exact number of layers, or write **Layer descriptions** to say what each layer holds. With descriptions, **Layers** is Auto or their number: the run asks for one layer per description. A run is refused before any credits are held when it has fewer than 3 or more than 6 descriptions, a blank description or one longer than 500 characters, or a **Layers** number that is not the number of descriptions; the node shows the problem under the descriptions, and in a workflow run the node fails with the same message. With **Layers** on Auto and no descriptions, the request is the one Nano Banana 3 always got, and the model decides how many layers to return. Switching the node to Seedream 5.5 sets **Layers** back to Auto; typed descriptions are kept for when you switch back (a Seedream run never sends them).

Nano Banana 3 has no aspect-ratio setting: every image it returns keeps the picture's own shape (with a ratio set, the model returned only the background and no layers). A node saved with an aspect ratio, or a request that still sends `aspectRatio`, runs as if it had none: the value is ignored, never refused, and the price is the same (decided 2026-12-21).

### In a published app

An app built on a workflow with this node runs the model the creator picked on the node (with Nano Banana 3, at the node's resolution, layer count and layer descriptions). On Seedream 5.5 it can let its users set **Max layers** (a slider from 1 to 20) and **Size** (`auto`, `1K`, `1.5K` or `2K`). The app's slider, and any workflow run's override, are held to those values: Max layers from 1 to 20, Size one of the four; anything else is refused before the run starts. An app sends only the values its user changed, so a run that leaves Max layers untouched keeps the value the creator saved on the node (up to 99 layers) and is held for that value — for example 50 layers saved on the node hold for 51 images. With the slider set to its top, 20 layers at `2K` hold 369 credits<!-- credits: split-into-layers:2k:21 -->.

The app's listed price counts the node as saved; its "up to" price counts Max layers and Size at their dearest values, for this node and for every step wired to **Layers** on an Each wire. An app set up through the API can also expose settings the app builder does not offer. On Nano Banana 3, a layer count or layer descriptions its user types freely decide how many layers a run makes, so "up to" counts the most a run can make: the 10 images that model is charged for at most, and 99 runs of each such step. On Seedream 5.5 those two settings are not read, and Max layers is always the 1 to 20 slider, so they change neither figure. A model its user types freely is priced in "up to" for each of the two models, under every combination of the other settings the app offers, and the dearest counts. Such an app is priced exactly or not published: with more than 512 combinations in all (or more than 256 of the other settings alone) the publish is refused with `listing_too_many_choices`; expose fewer settings, restrict their values, or offer the model as a fixed list of choices. A user who types only another setting (the description of what to separate) changes neither figure.

## Credit Cost

A run is **held** for the most images it may return — its Max layers plus the base — and **charged only for the images it really returns**: the base and each layer. Sizes `1K` and `1.5K` cost the same; `2K` and `auto` cost more. The Run button shows the hold for the settings you chose.

| Example | Held | Charged |
|---------|------|---------|
| The default: 9 layers at 1K | 104 credits<!-- credits: split-into-layers:1k:10 --> | — |
| 3 layers returned at 1K (4 images) | | 44 credits<!-- credits: split-into-layers:1k:4 --> |
| 3 layers returned at 2K or `auto` (4 images) | | 74 credits<!-- credits: split-into-layers:2k:4 --> |
| Max layers 5 at 1K | 64 credits<!-- credits: split-into-layers:1k:6 --> | — |
| No element found: the base alone at 1K | | 15 credits<!-- credits: split-into-layers:1k:1 --> |

### Nano Banana 3

Nano Banana 3 is charged **per image it returns** — the background and each layer — at its resolution: N images cost N times the one-image rate, rounded up to a whole credit once. A run is **held** for the images it asks for: its **Layers** number when one is set (the background included), else one image per **Layer description**, else 10 images (the background and 9 layers), when the model decides how many to return. It is **charged** for the images it returns, never more than the hold. When the model decides how many layers to make (**Layers** on Auto, no descriptions) and returns more than 10 images, the run delivers every one of them and is charged the hold. When the run names its layers (a **Layers** number or **Layer descriptions**) and the model returns more, the run delivers only the images it was held for — the background and the first layers, in the model's order — and is charged the hold; the extra layers are not kept. Max layers and Size do not apply.

| Resolution | One image | Held (10 images) |
|------------|-----------|------------------|
| 1K | 22 credits<!-- credits: nano-banana-3-layers:1K --> | 220 credits<!-- credits: nano-banana-3-layers:1K:x10 --> |
| 2K | 25 credits<!-- credits: nano-banana-3-layers:2K --> | 242 credits<!-- credits: nano-banana-3-layers:2K:x10 --> |
| 4K | 35 credits<!-- credits: nano-banana-3-layers:4K --> | 341 credits<!-- credits: nano-banana-3-layers:4K:x10 --> |
| 8K | 68 credits<!-- credits: nano-banana-3-layers:8K --> | 671 credits<!-- credits: nano-banana-3-layers:8K:x10 --> |

For example, at 2K with **Layers** on Auto, a run that returns the background and 3 layers (4 images) is held 242 credits<!-- credits: nano-banana-3-layers:2K:x10 --> and charged 97 credits<!-- credits: nano-banana-3-layers:2K:x4 -->; one that returns 14 layers (15 images) is charged the hold, 242 credits<!-- credits: nano-banana-3-layers:2K:x10 -->; one that returns the background alone is charged 25 credits<!-- credits: nano-banana-3-layers:2K -->.

With **Layers** set to 4 at 2K, a run is held 97 credits<!-- credits: nano-banana-3-layers:2K:x4 --> and charged that when it returns 4 images, or 73 credits<!-- credits: nano-banana-3-layers:2K:x3 --> when it returns 3. Three **Layer descriptions** at 1K hold 66 credits<!-- credits: nano-banana-3-layers:1K:x3 -->, and six at 1K hold 132 credits<!-- credits: nano-banana-3-layers:1K:x6 -->.

### Both models

A run that finds no element completes with the base picture alone and is charged for that one image. If a layer cannot be saved after a few tries, the run completes without it and is charged only for the images it saved; the node says how many layers could not be saved (for example "2 of 9 layers could not be saved"). A run that fails, including one whose base picture cannot be saved, is refunded. Community and Business editions have no credits.

## Library

The base picture and every layer are filed in your Library; each layer is filed under its name.

## API

`POST /v1/split-into-layers` with `{ imageUrl, provider?, maxLayers?, size?, resolution?, numLayers?, layerPrompts?, prompt?, sessionId?, origin? }` queues a job (`provider`: `seedream-5.5`, the default, or `nano-banana-3`; `maxLayers` and `size` apply to Seedream 5.5, `resolution`, `numLayers` — `3` to `6` or `"auto"` — and `layerPrompts` — an array of 3 to 6 strings — to Nano Banana 3, and a Seedream 5.5 run ignores those three; an `aspectRatio` in the body is accepted and ignored) and answers `{ jobId }`; a malformed request answers `400 validation_error` before any credits are held, including layer descriptions refused as above (the error's `issues[0].path` names `layerPrompts`, `layerPrompts.<index>` or `numLayers`). `sessionId` files the job in one of your sessions and `origin` tags it with your app's slug; an `Idempotency-Key` header makes a retry answer the job the first request started (`{ jobId, deduped: true }`) instead of starting a second one. That holds however long after the first request the retry comes, and the retry is answered before any credit check, so the credits the first run holds do not make its own retry fail with `402`. A request answered `500 internal_error` because its job could not be queued started nothing: that job is failed at once, its credits are returned, and a retry with the same key starts a new run. In the rare case that the failure cannot be confirmed, either it did not land, and a retry with the same key is answered with that job (if that job then fails, send the request again with a new key), or it landed with only its answer lost, and the key was freed with it, so a retry with the same key starts a new run.

The finished job's `output_data.imageUrl` is the base picture, `output_data.layers` the layer files in order, `output_data.layerData` the layer data above, `output_data.layerCount` the number of layers saved and `output_data.layersNotSaved` the number the model returned that could not be saved (0 when every layer was saved). See [API Integration](../../api-integration.md) and the [SDK Reference](../../sdk-reference.md) (`client.media.splitIntoLayers`). MCP: `split_into_layers`. CLI: `nodaro media split-layers`.

**The price before a run.** `POST /v1/quote` with `{ "type": "split-into-layers", "params": { … the same body … } }` answers the hold without starting anything: `identifier` is the row it holds (`split-into-layers:<1k|2k>:<images>`), `reserve` the credits, a `max_images` adjustment says how many images that is, and the warning `settles_to_actual` says it is the most the run can cost. Max layers 5 at 1K quotes 64 credits<!-- credits: split-into-layers:1k:6 -->; the default quotes 104 credits<!-- credits: split-into-layers:1k:10 -->. A Nano Banana 3 run quotes its hold, `nano-banana-3-layers:<resolution>:x<N>`: 220 credits<!-- credits: nano-banana-3-layers:1K:x10 --> at 1K with **Layers** on Auto and no descriptions, 66 credits<!-- credits: nano-banana-3-layers:1K:x3 --> at 1K with `numLayers: 3` or three `layerPrompts`. SDK: `client.nodes.quote("split-into-layers", body)`. A deployment that does not offer you the node refuses the quote as it refuses the run (`403 node_not_available`).

### Saved edits (API)

A completed split can keep named edits in your account: pictures composed by hand from its layers, for an editor that moves, resizes, turns and hides layers. They are free, and they are data only: an edit is drawn by a merge ([Merge Layers](../processing-video/merge-layers.md#an-edit-api), or in a browser by the same rule).

| Method | Path | |
|--------|------|-|
| `GET` | `/v1/jobs/:id/layer-edits` | The split's edits, oldest first: `{ data: [edit, …] }`. |
| `POST` | `/v1/jobs/:id/layer-edits` | Keep a new one: body `{ name, background?, backgroundHidden?, layers }`, answers `201 { data: edit }`. |
| `PATCH` | `/v1/jobs/:id/layer-edits/:editId` | Change one: any of `name`, `background`, `backgroundHidden`, `layers` (`layers` replaces the whole list), answers `{ data: edit }`. Optional `ifUpdatedAt`: the `updatedAt` you last read. |
| `DELETE` | `/v1/jobs/:id/layer-edits/:editId` | Delete one: `{ data: { id, deleted: true } }`. The split and its layers are untouched. |

`:id` is the split job. An edit reads back as:

```json
{
  "id": "…",
  "jobId": "<the split job>",
  "name": "No sky",
  "background": { "split": "<a split job>" },
  "backgroundHidden": false,
  "layers": [
    { "split": "<a split job>", "key": 2, "visible": true, "box": { "x1": 100, "y1": 250, "x2": 500, "y2": 500 }, "rotation": 90 },
    { "split": "<a split job>", "key": 3, "visible": true, "box": { "x1": 620, "y1": 300, "x2": 780, "y2": 520 }, "part": { "x1": 410, "y1": 55, "x2": 690, "y2": 440 } },
    { "split": "<another split job>", "key": 1, "visible": false }
  ],
  "createdAt": "…",
  "updatedAt": "…"
}
```

- `layers` is the picture, bottom to top: the order of the list is the stacking order, not each layer's `zIndex`.
- A layer is named by its split job (`split`) and its place in that split's `output_data.layerData`, counting from 1 (`key`). The place never changes once the split has completed. Every entry of a split's `layerData` has its file (`url`), so this is the same number [Merge Layers](../processing-video/merge-layers.md#an-edit-api) calls the layer's `key` when it is handed that split's `layerData` alone.
- `split` may be another completed split of yours: split the same picture again and one edit can mix the layers of both. Up to 10 splits per edit, up to 100 layers, each layer once. Whether two splits are of the same picture is not checked.
- `box` is where the layer is drawn, on a 0–1000 scale of the picture (each corner from -1000 to 2000); without it the layer sits where its split put it. `rotation` is degrees about the centre of that box, positive clockwise, from -180 to 180.
- `part` is the part of the layer's own file that `box` holds, on a 0–1000 scale of **that file** (`x1`, `y1`, `x2`, `y2` from 0 to 1000, each side at least 1). With it, `box` is the box of the object you see, not of the whole file, and `rotation` turns the object about its own centre: use it for a layer that is a whole transparent canvas with one small object in it. It needs a `box` in the same layer (`400 validation_error` otherwise), it is measured on the whole file as it is stored and takes the place of the part the layer's `fit` names. It is stored and read back as sent; a layer without it is unchanged. [Merge Layers](../processing-video/merge-layers.md#an-edit-api) draws it by the same rule and gives the pixel arithmetic.
- `background.split` is the split whose background the picture uses (default: this split); `backgroundHidden` leaves it out.
- `name` is trimmed: 1 to 80 characters on one line (counted in Unicode code points: a simple emoji is one, an emoji joined from several, such as a family or a flag, counts as several). Line and paragraph separators, control characters, half of a surrogate pair standing alone and characters that turn the text's direction around (bidi embeddings, overrides and isolates) are refused, and so is a name of invisible characters only. A split keeps at most 50 edits (`400 limit_reached`); two saves at once cannot pass it together.
- A change (`PATCH`) is judged as the edit it will store: what you send, over what is already there. So a new `background` alone is refused when it would make an eleventh split with the stored layers. A change is written only if the edit has not changed since the server read it: of two changes at once one lands and the other answers `409 conflict` and writes nothing.
- To keep an old tab or another device from overwriting a newer edit, send `ifUpdatedAt` with a change: the `updatedAt` of the edit as you last read it. The change is then written only when the edit has not changed since; otherwise it answers `409 conflict` and writes nothing. The value is compared as a time, to the microsecond (the same instant with `Z` or another offset matches); text that is not a time with a zone, a date or an hour that does not exist, or more than six fraction digits answers `400 validation_error`. Send the `updatedAt` text exactly as you received it, never one rebuilt through a millisecond clock (a JavaScript `Date`): a value that lost its microseconds is a different instant and is refused. Without `ifUpdatedAt` a change is written onto whatever the edit is now.
- A `409 conflict` carries the edit as it is now: `{ "error": { "code": "conflict", "message": "…", "current": { …the edit… } } }`. Make the change from `current` (its `updatedAt` is the next `ifUpdatedAt`) and send it again.
- A job that is not a completed split of yours, or one that is in the Trash, answers `404 not_found` on all four routes (restore it and its edits are there again). A split in the Trash cannot be named in a new edit, or added by a change, either (`400 validation_error`, as any split that is not yours). A split, a `key`, a box or a `part` that is not valid answers `400 validation_error`, naming the field.
- When a split that an edit names is later deleted or is in the Trash, the edit stays: its layers from that split read back with `"missing": true` (so does `background`), and without the mark again once the split is restored. A change still goes through while it keeps those layers: a `PATCH` may send `layers` with a layer the edit already holds (the same `split` and `key`, its box, turn or place in the list changed or not) even though its split is gone, and the same for the `background` it already has. Only a layer or a background the change adds must be of a completed split of yours that is not in the Trash. Deleting the split the edit is kept under for good deletes the edit.
- OAuth apps need `jobs:read` to list and `assets:write` to change.

SDK: `client.jobs.listLayerEdits`, `createLayerEdit`, `updateLayerEdit`, `deleteLayerEdit` ([SDK Reference](../../sdk-reference.md)).

**From an edit to a picture.** Send [Merge Layers](../processing-video/merge-layers.md#an-edit-api) the background of `background.split` as `imageUrl`, the `layerData` lists of every split the edit names joined into one list, and the edit with each layer's `key` counted in that joined list (a layer of the second split is its own `key` plus the number of layers of the first).

## Tips

- To recompose a picture, wire **Base** and **Layer data** into [Merge Layers](../processing-video/merge-layers.md): it draws each layer on the base at its `box`, in `zIndex` order.
- Fewer Max layers groups elements together (a whole headline in one layer); more keeps them apart.
- Describe the elements you need when the main ones are not the ones you want, e.g. "the logo and the price tag".
- On Nano Banana 3, describe each layer when you need specific ones, e.g. "the bakery window and the street behind it, with the baker removed", "the baker in a white apron", "the tray of croissants".
