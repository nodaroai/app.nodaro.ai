---
"@nodaro/shared": minor
"@nodaro/sdk": minor
---

`@nodaro/shared/pricing-page`: `PricingPageModel.resultKind` (additive, optional), only on a row whose `kind` is `"other"` (a tool: an upscale, a lip sync, a voice changer): what one result of it is, `"image"`, `"video"` or `"audio"`, or `null` where it is none of the three (a transcript, an analysis). Its type, `PricingPageResultKind`, is exported from `@nodaro/shared/pricing-page` and from the SDK's package entry beside the other pricing page types.
