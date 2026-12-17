---
"@nodaro/shared": minor
"@nodaro/prompts": minor
"@nodaro/sdk": minor
---

A deployment's own picker picture may carry a short clip. On a deployment that shows its own pictures (`catalogs.images: "own"`), a picker option it gave a clip for carries `imageClipUrl` on the REST replies (`GET /v1/catalogs`, `GET /v1/picker-catalogs/{nodeType}`): an absolute https address of the clip (`.mp4`, `.webm`, `.mov` or `.m4v`) on its media host, to play over `imageUrl` (looping, muted, only while on screen, with the picture shown until the clip plays and whenever it cannot). The MCP tool leaves it out, as it leaves out `imageLargeUrl`. Every other option, and every option on any other deployment, is exactly as before.

- `@nodaro/shared`: `ProjectedCatalogOption.imageClipUrl`.
- `@nodaro/prompts`: `PickerOwnPicture.clipUrl` (`@nodaro/prompts/picker-art`), carried as `PickerOptionImage.clipUrl` when a srcset is asked for (`srcSet: true`, like `largeUrl`) and projected as `imageClipUrl`.
- `@nodaro/sdk`: `ProjectedCatalogOption.imageClipUrl` (`client.catalogs.list()`) and `PickerOption.imageClipUrl` (`client.pickerCatalogs.get()`).
