# Upload Image

> Upload or provide a URL to an image file.

## Overview

The Upload Image node provides a source image to the workflow. Enter a direct URL to an image or upload a file. The image is then available to any downstream node that accepts image input.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| URL | Text input | — | Direct URL to an image file; it is copied into your storage and opened in **Adjust Image**, like a chosen file (a link that cannot be copied is used as it is) |

Accepts: PNG, JPEG, WebP, GIF, AVIF and HEIC files. A pasted link in one of these formats, up to 20 MB, is copied and opened in **Adjust Image**; any other image link is used as it is.

A chosen file can be up to the server's upload limit for its kind: by default 25 MB, lower where the deployment sets a lower limit (`GET /v1/uploads/limits` states it). The editor checks the file before sending it: a larger one is not uploaded, and a message gives its size and the largest image you can upload. An image is checked after **Adjust Image**, on the size it has then: cropping can make it smaller, and converting it to another format can make it smaller or larger. A refusal then says the size is the one after editing.

## Adjust Image

Choosing a file, or pasting an image URL, opens an **Adjust Image** step before the upload is committed: crop with an aspect-ratio preset (or freeform), and optionally convert to PNG, JPEG or WebP (under **Advanced**). Cropping happens in the browser, so the uploaded file is already the cropped region.

A pasted URL is first copied into your storage (JPEG, PNG, WebP, AVIF, GIF or HEIC, up to 20 MB) and read back into the browser, so the picture can be cropped like a file of your own; the temporary copy is removed as soon as it is read, before **Adjust Image** opens. Copying someone's picture is an import, so the content rights box shows under the link: ticking it confirms the declaration for that link and starts the copy, and a link whose box is not ticked is not added. Each link asks for the box again. A link the platform refuses to import (the site's policy, a restriction on your account) is not added, and the node says so. The node then uses your adjusted upload, and cancelling adds nothing. If the link cannot be copied (a format other than those, a host that refuses the copy, a larger picture, full storage), the node uses the link as it is, without **Adjust Image**, and says so.

## Inputs & Outputs

**Inputs:** None (this is a source node)

**Outputs:**
- Image URL — accessible to downstream nodes
## Best Practices

- Use high-resolution source images for best downstream results
- Ensure the URL is publicly accessible or upload the file directly
- For AI generation workflows, clear and well-composed images produce better results

## Common Use Cases

- Source image for Image to Video generation
- Input for Image to Image transformation
- Reference image for character or style consistency
- Source for Edit Image (upscale, background removal)

## Tips

- Connect to multiple downstream nodes to use the same image across different operations
- For images from social platforms, use the Video URL node instead (it handles platform-specific downloads)
