---
"@nodaro/shared": patch
---

`videoAudioIntent` reads Kling 4.5 Preview's own switch, `generateAudio`, before `sound`, as its runs do: a request that carries both used to be read the other way round. `VIDEO_AUDIO_CAPABILITY` declares it (`readsGenerateAudio: "first"`).
