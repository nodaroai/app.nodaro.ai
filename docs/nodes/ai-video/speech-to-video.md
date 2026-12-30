# Speech to Video

> Generate video driven by speech audio input using Wan 2.2.

## Overview

The Speech to Video node creates video content driven by speech audio. It uses Wan 2.2 to generate visual content that corresponds to the spoken input, offering fine-grained control over generation parameters.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Resolution | Select | 480p | Output resolution: 480p, 580p, 720p |
| Prompt | Textarea | — | Scene description to guide visuals |
| Negative Prompt | Textarea | — | Elements to exclude |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

### Advanced Settings (Collapsible)

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Seed | Number | Random | Fixed seed for reproducibility |
| Num Frames | Number | 80 | Frame count: 40-80, in steps of 4 |
| FPS | Number | 16 | Frames per second: 8-24 |
| Inference Steps | Number | 27 | Quality steps: 2-40 |
| Guidance Scale | Number | — | Prompt adherence: 0-20 |
| Shift | Number | — | Shift parameter: 0-20 |

**Num Frames and FPS set the clip's length**: Num Frames ÷ FPS seconds, so 5 seconds at the defaults and between about 1.7 and 10 seconds across the ranges. A saved node with a value outside these ranges runs at the nearest one in them.

## Inputs & Outputs

**Inputs:**
- Audio (required) — speech audio track
- Image (required) — the portrait that speaks

With several nodes wired to one input, the run takes the one picked in the settings panel, or the last one wired when none is picked. A picked node that is no longer wired is used only when nothing is wired to that input. A [List](../input/list.md) wired to any of these inputs gives each run the picture or audio in its own row, on that input.

**Outputs:**
- Generated video URL

## Credit Cost

Priced per second of the clip the run renders, by resolution. The length is Num Frames ÷ FPS, rounded up to a whole second; the length of the audio does not change the price. **An FPS above 16 makes the clip shorter but not cheaper**: it costs what the same frames cost at 16 FPS. The price id is `speech-to-video:<resolution>:<N>s`.

| Clip | 480p (default) | 580p | 720p |
|---|---:|---:|---:|
| 3 s | 99<!-- credits: speech-to-video:480p:3s --> | 154<!-- credits: speech-to-video:580p:3s --> | 198<!-- credits: speech-to-video:720p:3s --> |
| 4 s | 132<!-- credits: speech-to-video:480p:4s --> | 198<!-- credits: speech-to-video:580p:4s --> | 264<!-- credits: speech-to-video:720p:4s --> |
| 5 s (default) | 165<!-- credits: speech-to-video:480p:5s --> | 253<!-- credits: speech-to-video:580p:5s --> | 330<!-- credits: speech-to-video:720p:5s --> |
| 6 s | 198<!-- credits: speech-to-video:480p:6s --> | 297<!-- credits: speech-to-video:580p:6s --> | 396<!-- credits: speech-to-video:720p:6s --> |
| 7 s | 231<!-- credits: speech-to-video:480p:7s --> | 352<!-- credits: speech-to-video:580p:7s --> | 462<!-- credits: speech-to-video:720p:7s --> |
| 8 s | 264<!-- credits: speech-to-video:480p:8s --> | 396<!-- credits: speech-to-video:580p:8s --> | 528<!-- credits: speech-to-video:720p:8s --> |
| 9 s | 297<!-- credits: speech-to-video:480p:9s --> | 451<!-- credits: speech-to-video:580p:9s --> | 594<!-- credits: speech-to-video:720p:9s --> |
| 10 s | 330<!-- credits: speech-to-video:480p:10s --> | 495<!-- credits: speech-to-video:580p:10s --> | 660<!-- credits: speech-to-video:720p:10s --> |

A setting left empty is priced, and rendered, at its default: a run with nothing set is a 5 s clip at 480p.

**Examples:**

- 720p, 64 frames at 16 fps: 4 s, 264 credits<!-- credits: speech-to-video:720p:4s -->.
- 580p, 40 frames at 16 fps: 2.5 s, priced as 3 s, 154 credits<!-- credits: speech-to-video:580p:3s -->.
- 480p, 80 frames at 24 fps: a 3.3 s clip, priced as the 5 s its frames last at 16 fps, 165 credits<!-- credits: speech-to-video:480p:5s -->.

## Best Practices

- Use clear, well-recorded speech audio for best results
- Provide a descriptive prompt alongside the audio for better visual control
- Start with default advanced settings and adjust only if needed
- Higher inference steps improve quality but increase generation time

## Common Use Cases

- Create video presentations driven by narration
- Generate animated content from podcast audio
- Build speech-synchronized visual content
- Create talking character animations from audio

## Tips

- 480p is great for quick previews; 580p is a middle option; use 720p for final output ([what each costs](#credit-cost))
- Increase inference steps for more detailed results at the cost of longer processing
- The Guidance Scale controls how closely the output follows your prompt — higher values are more faithful but less creative
