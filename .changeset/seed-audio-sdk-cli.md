---
"@nodaro/sdk": minor
"@nodaro/cli": minor
---

Seed Audio 1.5 on the SDK and the CLI, where the platform already ran it:

- `audio.separate()` takes `provider` (`"demucs"` or `"seed-audio-1-5-separation"`), and for Seed Audio a `prompt` naming the tracks wanted and an `outputFormat` (`"mp3"` or `"wav"`).
- `voices.dub()` / `dubbing.create()` take `provider` (`"elevenlabs"` or `"seed-audio-1-5-dubbing"`) and, for Seed Audio, `outputFormat`.
- `voices.textToDialogue()` takes a Seed Audio 1.5 scene (`provider: "seed-audio-1-5"`, `prompt`, `referenceAudioUrls` or `referenceImageUrl`, `outputFormat`) beside a script; the input types are exported as `TextToDialogueInput`, `TextToDialogueScriptInput` and `TextToDialogueSeedAudioInput`.
- `nodes.run("video-sfx", …)` / `runAndWait` have a typed overload, `VideoSfxParams`, with `provider` `"replicate-mmaudio"` or `"seed-audio-1-5-v2a"`.
- CLI: `nodaro audio separate --provider --prompt --output-format`, `nodaro voice dub --provider --output-format` and `nodaro voice dialogue --model seed-audio-1-5 --prompt --reference-audio --reference-image --output-format`.
