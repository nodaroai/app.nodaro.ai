# Image to 3D

> Turn one to six photos of an object into a 3D model file you can download.

## Overview

Image to 3D takes a photo of an object from the front, and up to five more views of it (back, left, right, top, bottom), and builds a **3D model** of the object: its shape, and optionally a texture painted on it. The result is a file, in the format you pick, that opens in 3D software, game engines, AR viewers and 3D-printing tools.

The node shows the finished model as a file card with its name, format and size and a **Download** button. It has no 3D preview yet: open the file in a 3D viewer to look at it.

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

A 3D model is a kind of result of its own: it is not an image, a video or audio, so the **3D model** output connects only to an input that takes a 3D model. No node takes one yet; download the file, or find it in your Library.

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

## Library

The model is filed in your Library as a **3D model**, under its file's name, with its format and size and a Download button. The Library's type filter has a **3D models** entry. A model counts toward your storage like any other result.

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

Exactly one of `modelUrl` and `modelArchiveUrl` is present. Through MCP, `get_job`, `get_asset` and `display_asset` answer the download link as `outputUrl`, with the file's name, format and size in words; a 3D model has no picture to show.
