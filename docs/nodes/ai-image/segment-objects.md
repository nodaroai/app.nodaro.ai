# Segment Objects

> Cut the objects you name out of a picture, each on its own transparent PNG, in the order you name them.

## Overview

Segment Objects takes one picture and cuts out the objects you ask for: a product, a person, a mug on a table, a logo. Each object comes back as its own **cutout**, a transparent PNG, in the order you named them. Name up to 6 objects in plain words ("the red mug", "the woman in the blue coat"), or wire a **marked image** — a copy of the picture with a red box or circle drawn around what to cut — and leave the names empty. With both, the names describe the marked objects.

Each cutout either keeps the picture's shape with the object where it was (**In place**, the default), or is cropped tightly around the object and redrawn as a cleaner version (**Centered**).

The node runs on Nano Banana 3 Segment and is charged for each cutout it returns.

## How it works

1. Connect an image (Upload Image, Generate Image or any node that outputs an image), or upload one on the node.
2. Under **Objects to cut out**, add a name for each object (up to 6). Or wire a marked copy of the picture into **Marked image**.
3. Pick the **Placement** and **Resolution**, and add **Extra instructions** if you want.
4. Run the node. The node shows the first cutout and a strip of every cutout, each labelled with its object's name or its number (see below).

## Inputs

| Handle | Type | Required | Description |
|--------|------|----------|-------------|
| Image | image | **Yes** | The picture to cut from: JPEG or PNG, up to 50 MB. Another file type (WebP, HEIC, AVIF, …) is converted first, without changing its size in pixels. A wired Character, Object or Location is used as the image. |
| Marked image | image | No | A copy of the picture, **the same width and height**, with a red box or circle around each object to cut out. JPEG or PNG, up to 50 MB. Required when no object is named. |

## Outputs

| Handle | Type | Description |
|--------|------|-------------|
| First object | image | The first cutout (a transparent PNG). |
| Objects | image list | Every cutout, in the order the objects were named, the first included. |

**Objects** is a list. A wire from it runs the next node **once per cutout** (Each, the default): wire it into Upscale Image to upscale every cutout, or into Generate Video to animate each one. Set the wire to **Bundle** to hand every cutout at once to a node that takes several images, such as Image Collage or Generate Image's references. A plain wire (Selected) hands on the first cutout.

Wire a list of pictures into **Image** and the node runs once per picture; each run is its own take, and **Objects** hands on every picture's cutouts, picture by picture.

Before the first run, the run estimate counts an Each wire from **Objects** as one run of the next node per object named (never more than 6, the most one run takes), times the pictures when the node runs once per picture: three names quote three upscales. With no names (a marked image alone says what to cut), it counts 6 runs of the next node: the most cutouts one run returns, and the cutouts the node itself is held for. After a run, it counts the cutouts the run made, whatever the names say. The price of a published app, template or component built on the workflow counts the same way.

## Configuration

| Field | Default | Description |
|-------|---------|-------------|
| **Objects to cut out** (`objects`) | none | The objects to cut out, in order: 1 to 6 names, each 1 to 200 characters. One cutout per name, in this order. May be left empty when a marked image is wired. |
| **Placement** (`placement`) | `original` | `original` (In place): each cutout keeps the picture's shape, with the object where it was and everything else transparent. `centered`: each cutout is cropped tightly around its object and redrawn as a cleaner version, so the sizes vary. |
| **Resolution** (`resolution`) | `1K` | `1K`, `2K`, `4K` or `8K`, the size of every cutout. |
| **Extra instructions** (`prompt`) | empty | Optional, up to 500 characters: anything more about the cutouts, e.g. "keep the shadow under the mug". |

### Names and a marked image

A run needs at least one name or a marked image. It is refused before any credits are held when it has neither, more than 6 names, an empty name, a name longer than 200 characters, or extra instructions longer than 500 characters; the node shows the problem under the names, and in a workflow run the node fails with the same message. A **Marked image** that is wired to a node that made no picture also refuses the run, rather than running without it.

When the model returns exactly one cutout per name, the cutouts after the first are filed in your Library under their objects' names. When it returns a different number (with a marked image alone, when it could not find one of the objects, or when it found more), they are filed unnamed. The node labels each cutout it shows with its object's name only when the model returned exactly one cutout per name and every one was saved, and numbers them otherwise: when one of them could not be saved, the node numbers the cutouts it shows while the Library still files the saved ones under their names. The names are the ones the run that made the take was given: names you change afterwards label the next run, not the takes already made.

### In a published app

An app built on a workflow with this node cuts out the objects the creator named on the node. In the app builder it can let its users pick the **Resolution** (`1K`, `2K`, `4K` or `8K`) and the **Placement** (`original` or `centered`); a run that sets either to any other value is refused before it starts.

An app set up through the API can also expose the object names (`objects`). A run that sends a list of names cuts those instead of the creator's: it is checked like any run of the node (1 to 6 names, none empty or longer than 200 characters) and charged for the names it sends, one cutout per name. A run that sends anything but a list has no names, so it is refused unless a marked image is wired, which then says what to cut.

The app's listed price counts the names the creator saved, for this node and for every step wired to **Objects** on an Each wire. The names are the setting that decides the count: when the app's user can type them (exposed as above), the app's "up to" price counts the most a run can make, 6 cutouts on this node and 6 runs of each such step. A user who types only another setting (the extra instructions) changes neither figure.

## Credit Cost

A run is charged **per cutout it returns**, at its resolution: N cutouts cost N times the one-cutout rate, rounded up to a whole credit once. A run is **held** for the cutouts it asks for — one per object named, or 6 (the most one run returns) when a marked image alone says what to cut — and **charged** for the cutouts it returns, never more than the hold. If the model returns more cutouts than the run named objects, only the first ones are kept, and the run is charged the hold. The Run button shows the hold for the settings you chose.

| Resolution | One cutout | Held for 6 (no names) |
|------------|------------|-----------------------|
| 1K | 22 credits<!-- credits: segment-objects:1K --> | 132 credits<!-- credits: segment-objects:1K:x6 --> |
| 2K | 25 credits<!-- credits: segment-objects:2K --> | 146 credits<!-- credits: segment-objects:2K:x6 --> |
| 4K | 35 credits<!-- credits: segment-objects:4K --> | 205 credits<!-- credits: segment-objects:4K:x6 --> |
| 8K | 68 credits<!-- credits: segment-objects:8K --> | 403 credits<!-- credits: segment-objects:8K:x6 --> |

For example, three names at 1K hold 66 credits<!-- credits: segment-objects:1K:x3 -->; a run that returns all three is charged 66 credits<!-- credits: segment-objects:1K:x3 -->, and one whose third cutout cannot be saved is charged 44 credits<!-- credits: segment-objects:1K:x2 -->. A marked image with no names at 2K holds 146 credits<!-- credits: segment-objects:2K:x6 --> and, when it returns the one marked object, is charged 25 credits<!-- credits: segment-objects:2K -->. Four names at 2K hold 97 credits<!-- credits: segment-objects:2K:x4 -->.

If a cutout after the first cannot be saved after a few tries, the run completes without it and is charged only for the cutouts it saved; the node says how many could not be saved (for example "1 of 3 cutouts could not be saved"). A run that fails, including one that returns no cutout or whose first cutout cannot be saved, is refunded. Community and Business editions have no credits.

## Library

Every cutout is filed in your Library. The first is filed as the run's own image, like any node's result; each cutout after it is named after its object when the model returned exactly one cutout per name.

## API

`POST /v1/segment-objects` with `{ imageUrl, objects?, markedImageUrl?, placement?, resolution?, prompt?, sessionId?, origin? }` queues a job (`objects`: an array of 1 to 6 strings; `placement`: `original`, the default, or `centered`; `resolution`: `1K`, the default, `2K`, `4K` or `8K`) and answers `{ jobId }`. A malformed request answers `400 validation_error` before any credits are held, including the refusals above (the error's `issues[0].path` names `objects`, `objects.<index>` or `prompt`). `sessionId` files the job in one of your sessions and `origin` tags it with your app's slug; an `Idempotency-Key` header makes a retry answer the job the first request started (`{ jobId, deduped: true }`) instead of starting a second one, however long after the first request the retry comes, and before any credit check. A request answered `500 internal_error` because its job could not be queued started nothing: that job is failed at once, its credits are returned, and a retry with the same key starts a new run.

`POST /v1/quote` prices the same body without running it: the hold, with a note that the run settles to the cutouts it returns.

The finished job's `output_data.imageUrl` is the first cutout, `output_data.objects` every cutout saved, in order (the first included), `output_data.objectsNotSaved` the number the model returned that could not be saved (0 when every one was saved), and `output_data.objectsReturned` how many cutouts the model returned, any past the cutouts the run was held for included (those are not kept); the cutouts are filed under their names only when it equals the number of names. See [API Integration](../../api-integration.md) and the [SDK Reference](../../sdk-reference.md) (`client.media.segmentObjects`). MCP: `segment_objects`. CLI: `nodaro media segment-objects`.
