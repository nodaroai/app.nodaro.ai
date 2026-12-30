---
"@nodaro/shared": minor
"@nodaro/prompts": patch
---

Gemini Omni Flash costs what Gemini Omni Video costs for the same clip. A new clip is priced by its length at its resolution, so 1080p has rows of its own: `buildVideoCreditModelIdentifier` returns `gemini-omni-flash:1080p:<4|6|8|10>` for it, where it returned the 720p id. A video edit is priced by the seconds of the clip it edits: `geminiOmniBillsSourceClip` is true and `geminiOmniEditCreditId` returns `gemini-omni-flash[:1080p|:4k]:vref:<1-10>s` for this model too. The ids without a length stay, as the price of a run whose length nobody states. The Gemini Omni prompt guide says that both models cost the same and that 4K costs over twice the credits on both.
