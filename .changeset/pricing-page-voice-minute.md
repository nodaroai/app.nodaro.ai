---
"@nodaro/shared": minor
"@nodaro/sdk": minor
---

`@nodaro/shared/pricing-page`: a `minutes` unit carries `estimate` (additive, optional) where the minute is estimated, not measured: `{ from: "characters", charactersPerMinute: 1000 }`. The pricing page now shows a voice model priced by length per minute of voice with this unit, priced at exactly what a request of 1,000 characters is charged, its counts in minutes; word them as about that many. A minute is counted as `PRICING_PAGE_VOICE_CHARS_PER_MINUTE` (1,000) characters, deliberately more than a minute of speech usually holds, so a minute is never stated cheaper than it is. The constant and the type `PricingPageVoiceMinuteEstimate` are exported beside the other pricing page types, and the type from the SDK.
