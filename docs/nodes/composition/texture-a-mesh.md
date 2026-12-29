# Texture a Mesh

> Paint a texture onto a 3D model from photos of the same object, and download the textured model.

## Overview

Texture a Mesh takes a **3D model** and photos of the object it shows, and paints the photos onto the model as a texture with materials. The result is the same shape, now coloured, as a file in the format you pick.

Use it to texture a bare model made by [Image to 3D](./image-to-3d.md) (its **Texture** set to `none`), or a model of your own that you give as a link.

The node shows the finished model as a file card with its name, format and size and a **Download** button. It has no 3D preview yet: open the file in a 3D viewer to look at it.

The node runs on Seed3D 3.0.

## How it works

1. Connect a 3D model to **3D model**: the output of Image to 3D, with its **File format** set to `glb`. Or leave the input empty and paste a link to a GLB file in the node's settings.
2. Connect a photo of the same object to **Front** (Upload Image, Generate Image or any node that outputs an image).
3. Optionally connect more views of the object to **Back**, **Left**, **Right**, **Top** and **Bottom**. They help paint the sides the front photo does not show.
4. Pick the **Texture size** and the **File format**.
5. Run the node. A run takes a few minutes; an 8K texture takes longer.

## Inputs

| Handle | Type | Required | Description |
|--------|------|----------|-------------|
| 3D model | 3D model | **Yes**, unless a link is set | The model to texture, a GLB file. |
| Front | image | **Yes** | The object seen from the front. |
| Back | image | No | The same object from behind. |
| Left | image | No | The same object from its left. |
| Right | image | No | The same object from its right. |
| Top | image | No | The same object from above. |
| Bottom | image | No | The same object from below. |

### The model it takes

The model must be **one GLB file**. Nothing else can be textured:

- From Image to 3D, set its **File format** to `glb`. A model made as `usdz`, `3mf` or `stl` is refused by name, and a model made as `obj`, `fbx` or `usd` is a ZIP package with no single model file to hand on, so the input holds nothing and the run is refused.
- A link must point at the GLB file itself. A link to a ZIP package or to another 3D format is refused by its name; any other file is read, and refused when its contents are not a GLB.
- A model file larger than 500 MB is refused.
- A link to a file outside your account is copied into the platform's storage first, and that copy is what the model receives. A deployment that turned links to outside content off refuses such a link; a model made by a node is not affected.

The model is meant to be a bare one (no texture yet). Image to 3D with **Texture** `none` makes one.

Each photo is sent as a PNG or JPEG of at most 10 MB; another file type (WebP, HEIC, AVIF, …) or a larger file is converted first. The number of photos does not change the price.

## Outputs

| Handle | Type | Description |
|--------|------|-------------|
| Textured 3D model | 3D model | The textured model file. |

A 3D model is a kind of result of its own: the output connects only to an input that takes a 3D model, such as another Texture a Mesh node. It is not an image, a video or audio, and it cannot be placed in a 3D Scene node. Download the file, or find it in your Library.

## Configuration

| Field | Default | Description |
|-------|---------|-------------|
| **Link to a 3D model** (`meshUrl`) | empty | Optional: a link to a GLB file, used only when nothing is connected to **3D model**. |
| **Texture size** (`textureResolution`) | `4k` | `4k` or `8k`: the size of the texture painted on the model. Sets the price. |
| **File format** (`fileFormat`) | `glb` | `glb`, `usdz`, `3mf`, `obj`, `fbx` or `usd`: the format of the textured model. `stl` holds a shape only, so it is not offered. |
| **UV layout** (`preserveUv`) | automatic | Optional: keep the model's own UV layout (`true`) or make a new one (`false`). Left on automatic, the model picks. |

### What is refused, and when

A run is refused **before any credits are held** when:

- no model is connected and no link is set, or the connected model input holds no GLB file;
- the model's link is not a link to a GLB file by its spelling: another 3D format, a ZIP package, something that is not a link, or a link longer than the model takes;
- the model is a file already stored on this deployment (a model made by Image to 3D, for example) and that file is not a GLB, is gone, or is larger than 500 MB;
- there is no photo on **Front**, or a wire on a photo input hands over no picture, or something that is not an image;
- the file format is `stl`, or the texture size, the file format or the UV setting is not one of the values above (a value is never changed to the default for you);
- the model's link names a file that was restricted on this deployment ("This content is not available.");
- the model is a link to a file somewhere else and this deployment has turned links to outside content off.

The node shows the problem under the setting or as a message on the run; the API answers `400` naming the field or the file (`422` for a restricted file, `403 link_imports_disabled` for a link this deployment does not fetch); in a workflow run the node fails with the same message.

A model given as a **link to a file somewhere else** is fetched by the run itself, after the credits are held, so starting a run never waits for a download. Such a run **fails and is refunded in full** when:

- the link cannot be read, or reading it takes longer than five minutes;
- the file is larger than 500 MB;
- the file is not a GLB by its contents (its header, version 2, and a stated length equal to the file's size);
- this deployment's upload rules refuse the file;
- the link leads to a file that was restricted on this deployment;
- every download slot of your account stays taken for five minutes (two files are fetched at a time for one account, so a list run fetches its models two by two).

In a workflow run, a model wired from another node is checked for its name before the hold; the stored file's size and presence are checked by the run, with the same full refund.

### The file you get

| File format | What you download |
|-------------|-------------------|
| `glb`, `usdz`, `3mf` | One model file: `model.glb`, `model.usdz` or `model.3mf`. |
| `obj`, `fbx`, `usd` | A ZIP package (`model-obj.zip`, `model-fbx.zip`, `model-usd.zip`) holding the model with its material and texture files, which these formats keep in separate files. |

A model package larger than 500 MB cannot be saved; such a run fails and is refunded.

### In a published app

An app built on a workflow with this node can let its users pick the **Texture size**; a run that sets it to any other value is refused before it starts. The app shows the finished model as a download card with the file's name, format and size.

## Credit Cost

A run is charged by its **texture size**. The file format, the UV layout and the number of photos do not change the price.

| Texture size | Price |
|--------------|-------|
| 4K (`4k`) | 143 credits<!-- credits: texture-a-mesh:4k --> |
| 8K (`8k`) | 215 credits<!-- credits: texture-a-mesh:8k --> |

For example, the default run (`4k`) costs 143 credits<!-- credits: texture-a-mesh:4k -->, and the same model with an 8K texture costs 215 credits<!-- credits: texture-a-mesh:8k -->.

The credits are held when the run starts and charged when the model is saved. A run that fails is refunded in full, including one whose photos or model are refused by content moderation and one whose model file cannot be saved. Community and Business editions have no credits.

## Library

The textured model is filed in your Library as a **3D model**, under its file's name, with its format and size and a Download button, like a model made by Image to 3D. A model counts toward your storage like any other result.

## API

`POST /v1/texture-a-mesh` with `{ meshUrl, frontImageUrl, backImageUrl?, leftImageUrl?, rightImageUrl?, topImageUrl?, bottomImageUrl?, textureResolution?, fileFormat?, preserveUv?, sessionId?, origin? }` queues a job and answers `{ jobId }` at once. `meshUrl` is a link to one GLB file of at most 500 MB (a finished Image to 3D job's `modelUrl` when its format is `glb`); `textureResolution` is `4k` (the default) or `8k`; `fileFormat` is `glb` (the default), `usdz`, `3mf`, `obj`, `fbx` or `usd`; `preserveUv` is `true` or `false`. A request that is refused before the hold (above) answers `400`: `validation_error` naming the field, or, for a model stored on this deployment, `input_wrong_kind`, `input_too_large` or `input_unreadable`; a restricted file answers `422 job_blocked`, and a link to outside content on a deployment that turned such links off answers `403 link_imports_disabled`.

The request does not read a file from a link to somewhere else: it holds the credits and queues the job with your link as you sent it. The job then copies the file to this deployment's storage and hands that copy to the model; a link that cannot be used fails the job with the reason in its `error`, and the hold is refunded in full. The copy is temporary: it is deleted when the job ends, or by the regular clean-up of temporary files. Send an `Idempotency-Key` header to make a repeated request answer the first job instead of starting a second one.

`POST /v1/quote` with `{ type: "texture-a-mesh", params }` prices the same body without running it. It refuses what a run refuses before the hold and reads nothing from a link to somewhere else: the price does not depend on the file.

The finished job's `output_data` names the file with the same fields as an Image to 3D job: `modelUrl` (a format that is one file) or `modelArchiveUrl` (a ZIP package), and `modelFormat`, `modelFileName` and `modelBytes`, plus `modelPreviewable` for a `glb` file (see [Image to 3D](image-to-3d.md)). Through MCP, `get_job`, `get_asset` and `display_asset` answer the download link as `outputUrl`, with the file's name, format and size in words.
