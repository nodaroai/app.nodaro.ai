---
"@nodaro/shared": minor
---

"auto" with a photo on GPT Image 2's edit (`gpt-image-2-i2i`) now follows the photo's shape. The model's own auto turned a tall phone screenshot (512x1112, about 9:19.5) into 3:4, so `normalizeModelInput` now resolves "auto" from the source image's size there, as it does on GPT Image 2.6. It picks among the fifteen ratios the provider renders for this model, not only the six its menus offer, and takes the nearest one that renders at the size asked. That screenshot resolves to 9:21 at 1K (or with no size named) and to 1:2 at 2K and 4K, because 9:21 does not render at those sizes. The size, and so the price, is never moved by this. With no source image, or one whose size cannot be read, the model's own "auto" is still sent. A ratio named in a request is still held to the six listed ratios, and `aspectRatios` is unchanged, so no menu gains or loses an option.

New optional catalog field `ModelCatalogEntry.autoAspectRatios`: a map from each ratio "auto" may resolve to onto the sizes it renders at. It is read only where "auto" is resolved from a photo, and is declared on `gpt-image-2-i2i` only. `GET /v1/models` and MCP `list_models` do not serve it.
