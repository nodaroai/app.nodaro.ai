---
"@nodaro/shared": minor
"@nodaro/prompts": patch
---

Muse Video 2.0 joins Extend Video as `muse-video-2-extend`: a 4–30 s continuation (default 10 s) of any video's last 10 seconds at 720p, always with sound, charged per second added at the generation's own per-second price (the seconds sent are not charged). It follows the prompt: describing a new subject or place can start a new shot. New in `@nodaro/shared`: the `MODEL_CATALOG` entry, `MUSE_VIDEO_2_EXTEND_PROVIDER` and `isMuseVideo2ExtendProvider` (`/models`), and `MUSE_EXTEND_BILLS_SOURCE_SECONDS` and `MUSE_EXTEND_MIN_SOURCE_SEC` (`/credits`); the id is in `EXTEND_VIDEO_PROVIDERS` and `TAIL_EXTEND_PROVIDERS`, and `tailExtendCreditId` prices it as `muse-video-2-extend:720p:per-2s:<units>u`, units = seconds added ÷ 2. `@nodaro/prompts`: its prompt-wizard description and a Continuing-a-clip section in Muse Video 2.0's prompt doctrine.
