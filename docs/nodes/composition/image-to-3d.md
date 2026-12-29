# Image to 3D

> Turn one to six photos of an object into a 3D model file you can download.

## Overview

Image to 3D takes a photo of an object from the front, and up to five more views of it (back, left, right, top, bottom), and builds a **3D model** of the object: its shape, and optionally a texture painted on it. The result is a file, in the format you pick, that opens in 3D software, game engines, AR viewers and 3D-printing tools.

The node shows the finished model as a file card with its name, format and size and a **Download** button. A **GLB** model also gets a **3D preview** above the card, which you can turn, zoom and move (see [3D preview](#3d-preview)). The other formats have no preview: open the file in a 3D viewer to look at it.

The node runs on Seed3D 3.0.

## How it works

1. Connect a photo of the object to **Front** (Upload Image, Generate Image or any node that outputs an image). A plain background and even lighting give the cleanest model.
2. Optionally connect more views of the same object to **Back**, **Left**, **Right**, **Top** and **Bottom**. More views help with the sides the front photo does not show.
3. Pick the **Geometry quality**, the **Texture** and the **File format**.
4. Run the node. A model takes minutes, longer at the higher qualities, and longest at Ultra.

## Inputs

| Handle | Type | Required | Description |
|--------|------|----------|-------------|
| Front | image | **Yes** | The object seen from the front. |
| Back | image | No | The same object from behind. |
| Left | image | No | The same object from its left. |
| Right | image | No | The same object from its right. |
| Top | image | No | The same object from above. |
| Bottom | image | No | The same object from below. |

Each photo is sent as a PNG or JPEG of at most 10 MB; another file type (WebP, HEIC, AVIF, …) or a larger file is converted first. The number of photos does not change the price.

## Outputs

| Handle | Type | Description |
|--------|------|-------------|
| 3D model | 3D model | The model file. |

A 3D model is a kind of result of its own: it is not an image, a video or audio, so the **3D model** output connects only to an input that takes a 3D model: today, [Texture a Mesh](./texture-a-mesh.md), which paints a texture onto a model made as `glb`. Otherwise download the file, or find it in your Library.

## Configuration

| Field | Default | Description |
|-------|---------|-------------|
| **Geometry quality** (`geometryQuality`) | `medium` | `low`, `medium`, `high`, `xhigh` or `ultra`: how detailed the shape is. Higher qualities cost more and take longer. |
| **Texture** (`texture`) | `4k` | `none` (the bare shape, no colour), `4k` or `8k`: the size of the texture painted on the model. |
| **File format** (`fileFormat`) | `glb` | `glb`, `usdz`, `3mf`, `stl`, `obj`, `fbx` or `usd`. `stl` holds a shape only, so it is offered only with **Texture** `none`. |
| **Face count** (`faceCount`) | automatic | Optional: how many faces (polygons) the model has, a whole number inside the quality's range (below). Left empty, the model picks. |
| **Geometry detail** (`geometryDetail`) | automatic | Optional, only at `high`, `xhigh` and `ultra`: `micro` (fine surface detail) or `smooth` (smoother surfaces). |

### Face count by quality

| Geometry quality | Fewest faces | Most faces |
|------------------|--------------|------------|
| `low` | 10,000 | 500,000 |
| `medium` | 30,000 | 1,000,000 |
| `high` | 30,000 | 2,000,000 |
| `xhigh` | 1,500,000 | 2,500,000 |
| `ultra` | 2,000,000 | 3,500,000 |

### Settings that go together

A run is refused **before any credits are held** when its settings do not go together:

- a **Geometry detail** below `high` quality;
- the `stl` format with a texture (`4k` or `8k`);
- a **Face count** that is not a whole number, or outside its quality's range;
- no photo on **Front**, or a wire on a photo input that hands over no picture, or something that is not an image.

The node shows the problem under the setting; the API answers `400 validation_error` naming the field; in a workflow run the node fails with the same message. In the editor, a geometry detail is cleared when the quality drops below `high`, and `stl` moves back to `glb` when a texture is picked; a face count that falls outside the new quality's range stays, with the problem shown under it, until you change it.

### The file you get

| File format | What you download |
|-------------|-------------------|
| `glb`, `usdz`, `3mf`, `stl` | One model file: `model.glb`, `model.usdz`, `model.3mf` or `model.stl`. |
| `obj`, `fbx`, `usd` | A ZIP package (`model-obj.zip`, `model-fbx.zip`, `model-usd.zip`) holding the model with its material and texture files, which these formats keep in separate files. |

A model package larger than 500 MB cannot be saved; such a run fails and is refunded.

### In a published app

An app built on a workflow with this node can let its users pick the **Geometry quality** and the **Texture**; a run that sets either to any other value is refused before it starts. The app shows the finished model as a download card with the file's name, format and size.

## Credit Cost

A run is charged by its **geometry quality** and its **texture**. The file format, the face count, the geometry detail and the number of photos do not change the price.

| Geometry quality | No texture | 4K texture | 8K texture |
|------------------|------------|------------|------------|
| Low (`low`) | 84 credits<!-- credits: image-to-3d:low:none --> | 227 credits<!-- credits: image-to-3d:low:4k --> | 297 credits<!-- credits: image-to-3d:low:8k --> |
| Medium (`medium`) | 108 credits<!-- credits: image-to-3d:medium:none --> | 250 credits<!-- credits: image-to-3d:medium:4k --> | 322 credits<!-- credits: image-to-3d:medium:8k --> |
| High (`high`) | 203 credits<!-- credits: image-to-3d:high:none --> | 346 credits<!-- credits: image-to-3d:high:4k --> | 416 credits<!-- credits: image-to-3d:high:8k --> |
| Extra high (`xhigh`) | 250 credits<!-- credits: image-to-3d:xhigh:none --> | 393 credits<!-- credits: image-to-3d:xhigh:4k --> | 465 credits<!-- credits: image-to-3d:xhigh:8k --> |
| Ultra (`ultra`) | 1082 credits<!-- credits: image-to-3d:ultra:none --> | 1225 credits<!-- credits: image-to-3d:ultra:4k --> | 1296 credits<!-- credits: image-to-3d:ultra:8k --> |

For example, the default run (`medium`, `4k`) costs 250 credits<!-- credits: image-to-3d:medium:4k -->, and the bare shape at `low` quality costs 84 credits<!-- credits: image-to-3d:low:none -->.

The credits are held when the run starts and charged when the model is saved. A run that fails is refunded in full, including one whose photos or model are refused by content moderation and one whose model file cannot be saved. Community and Business editions have no credits.

## 3D preview

A model in the **GLB** format is shown in a 3D preview: on the node, in the Library (open the model's tile) and on the result card of a published app.

| To | Mouse or touch | Keyboard (with the preview focused) | Buttons in the preview's corner |
|----|----------------|-------------------------------------|---------------------------------|
| Turn the model | Drag | Arrow keys | — |
| Zoom | Mouse wheel, or pinch | `+` and `-` | **+** and **−** |
| Move the view | Right-drag, or drag with two fingers | `Shift` with the arrow keys | — |
| Go back to the first view | — | `0` or `Home` | Reset |

- **On a page that scrolls** (the result card of a published app), the preview does not hold the scroll. The mouse wheel scrolls the page; hold `Ctrl` (or `⌘`) and turn the wheel to zoom, and a short hint says so when you turn the wheel without it. On a touch screen one finger scrolls the page and two fingers turn and zoom the model. On the node and in the Library's dialog the wheel zooms and one finger turns, as in the table.
- **Size.** A model up to 32 MB loads when its preview comes into view. A larger one, up to 128 MB, shows a **Load preview** button with the file's size and loads when you press it. A model above 128 MB has no preview. A download that started by itself stops at 32 MB whatever size the result stated, and one you pressed for stops at 128 MB. Sizes are counted as the file card shows them: 1 MB is 1,048,576 bytes. Download works for every size.
- **Several previews.** At most four previews are live at once, and no more than four downloads run at once. When another comes into view, one that is out of view goes back to its **Load preview** button. When all four are in view, the new one shows **Load preview** and waits for you; pressing it takes the place of the one open the longest.
- **What is previewed.** When the model is saved, the file is checked, and your browser checks the downloaded file the same way before it draws anything. A GLB that does not pass is still delivered and charged as usual, as a download with no preview. The file must:
  - be a complete GLB (glTF 2.0) that holds its geometry and pictures inside itself, links to no other file and needs no extra decoder (Draco, Meshopt or Basis Universal compression);
  - hold no more than 10,000 nodes, 10,000 meshes, 10,000 mesh parts, 50,000 accessors, 50,000 buffer views, 16 buffers, 64 pictures, 256 textures, 256 samplers, 1,024 materials, 16 scenes, 64 animations, 64 skins and 64 cameras;
  - come to no more than 20,000,000 vertices, 30,000,000 indices and 10,000,000 triangles, with no more than 10,000 meshes placed in the scene, 100,000 mesh parts and 20,000,000 triangles once every placement is counted, and nodes nested at most 256 deep;
  - be made of plain lists of triangles (a model drawn as points, lines, triangle strips or triangle fans is not previewed), with only the standard attributes on each mesh part (position, normal, tangent, and texture coordinates, colours, joints and weights numbered 0 to 7), at most 16 attributes and 64 morph targets a part, each with as many entries as the part has positions, and at most 1 GB of vertex and index data once every use is counted (data stored in rows with a stride counts by its whole rows, morph targets by what a viewer builds from them);
  - back every number with data: each accessor has a buffer view (none is sparse), is aligned to its data type and fits inside it (whole rows, for data stored with a stride), each buffer view fits inside its buffer, each buffer is the file's binary part or inline data and no longer than it, and the nodes form a plain tree (no node with two parents, no loop);
  - hold only PNG, JPEG or WebP pictures (judged by the picture's own first bytes, so an SVG, AVIF or KTX2 picture is not previewed), each at most 8,192 pixels a side and together at most 268,435,456 pixels (four 8K maps). A picture that materials use with several samplers, or both as colour and as data, is loaded once for each such use: those uses, with a third more for the smaller copies a viewer keeps, come to at most 402,653,184 pixels. A texture names at most 4 pictures, and the materials refer to textures at most 16,384 times.

  The preview loads the model file from this deployment's storage and nothing else.
- **No preview?** The file card is shown alone, with a line that says why: the format is not GLB, the file did not pass the check, the browser has no WebGL, or the model is too large. When the file could not be fetched, the preview says so and offers **Try again**. The preview draws only when something changes and turns nothing by itself. It shows the model as it stands: a file's animations are not played and its skeleton is not posed, and lights stored in the file are not used.
- **Screen readers.** The preview is a named region you can focus; its description lists the keys above, and each key or button press announces the rotation, tilt and zoom.

## Library

The model is filed in your Library as a **3D model**, under its file's name, with its format and size and a Download button. A GLB model's tile opens its 3D preview. The Library's type filter has a **3D models** entry. A model counts toward your storage like any other result.

## API

`POST /v1/image-to-3d` with `{ frontImageUrl, backImageUrl?, leftImageUrl?, rightImageUrl?, topImageUrl?, bottomImageUrl?, geometryQuality?, texture?, fileFormat?, faceCount?, geometryDetail?, sessionId?, origin? }` queues a job and answers `{ jobId }`. `geometryQuality` is `low`, `medium` (the default), `high`, `xhigh` or `ultra`; `texture` is `none`, `4k` (the default) or `8k`; `fileFormat` is `glb` (the default), `usdz`, `3mf`, `stl`, `obj`, `fbx` or `usd`; `faceCount` is a whole number inside the quality's range; `geometryDetail` is `micro` or `smooth`. A malformed request, or settings that do not go together (above), answers `400 validation_error` naming the field, before any credits are held.

`POST /v1/quote` with `{ type: "image-to-3d", params }` prices the same body without running it.

The finished job's `output_data` names the file:

| Field | Description |
|-------|-------------|
| `modelUrl` | The model file's link, for a format that is one file (`glb`, `usdz`, `3mf`, `stl`). Absent for a format that is several files. |
| `modelArchiveUrl` | The ZIP package's link, for a format that is several files (`obj`, `fbx`, `usd`). Absent otherwise. |
| `modelFormat` | The format asked for: `glb`, `usdz`, `3mf`, `stl`, `obj`, `fbx` or `usd`. |
| `modelFileName` | The download's file name (`model.glb`, `model-obj.zip`, …). |
| `modelBytes` | The download's size in bytes. |
| `modelPreviewable` | For `glb` only: `true` when the saved file passed the check for the [3D preview](#3d-preview) (a complete glTF 2.0 binary that links to no other file, needs no decoder and is within the preview's limits), `false` when it is a download only. Absent for the other formats. |

Exactly one of `modelUrl` and `modelArchiveUrl` is present. Through MCP, `get_job`, `get_asset` and `display_asset` answer the download link as `outputUrl`, with the file's name, format and size in words; a 3D model has no picture to show.
