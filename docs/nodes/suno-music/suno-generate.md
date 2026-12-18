# Suno Create Music
> Full song generation using Suno AI with extensive creative controls.

## Overview

Suno Create Music creates complete songs from text prompts. It supports multiple Suno model versions, custom lyrics with metatag formatting, genre/style tags, and fine-grained controls for vocal gender, style weight, weirdness, and audio weight. The prompt field supports Suno metatag autocomplete for structured lyrics.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Prompt | string | `""` | Main text prompt describing the song (in custom mode, the lyrics). Supports Suno metatag autocomplete. Max length is per-version: **5000** for the V6 family (V6_1 / V6_1_WILD / V6 / V6_WILD / V6_MINI) and V4.5 / V4.5PLUS / V4.5ALL / V5 / V5.5, **3000** for V4; **3000** in non-custom (inspiration) mode on every version. Over-long input is truncated to the model's limit — the editor warns first so you can switch model or shorten. |
| Model | enum | `"V6_1"` | New nodes use `V6_1` for clearer vocals. Choose `V6_1_WILD` for more variation. API requests without a model still use `V6`. Other choices include `V6` (greater musical expression, more natural vocals, richer details), `V6_WILD` (bolder, more distinctive, less predictable), `V6_MINI` (lightweight and fast), `V5_5`, `V5`, `V4_5PLUS`, `V4_5ALL`, `V4_5`, `V4`. |
| Title | string (max 80) | `""` | Title for the generated song (Suno caps titles at 80 characters). |
| Lyrics | string | `""` | Song lyrics with metatag support (`[Verse]`, `[Chorus]`, `[Bridge]`, etc.). Same per-version max as Prompt (5000 for V6.1 / V6 / V4.5+ / V5, 3000 for V4). |
| Style | string (max 1000) | `""` | Genre and style tags (e.g., "pop rock, upbeat, energetic"). Max **1000** for V6.1 / V6 / V4.5+ / V5, **200** for V4. |
| Negative Style | string (max 500) | `""` | Styles to avoid in generation. |
| Vocal Gender | enum | auto | `"male"`, `"female"`, or unset for automatic selection. |
| Style Weight | number | `0.5` | Influence of style tags on output (0.0 to 1.0). |
| Weirdness | number | `0.0` | Controls experimental/unconventional output (0.0 to 1.0). |
| Audio Weight | number | `0.5` | Balance between prompt and audio characteristics (0.0 to 1.0). |
| Custom Mode | boolean | `false` | Enables advanced parameter control. |
| Instrumental | boolean | `false` | When true, generates instrumental-only (no vocals). |
| Duration | number (10–360) | auto | Requested song length in seconds. **V6 family (V6_1 / V6_1_WILD / V6 / V6_WILD / V6_MINI) + custom mode only** — with any other model, or outside custom mode, Suno ignores it and picks the length itself. Leave empty for automatic. |
| `promptPrefix` / `promptSuffix` | text | -- | Optional pre/post text wrapped around the prompt at run time (settings panel → **Pre & post text**; hidden from app users; captured by presets). See [Prompt pre & post text](../../prompt-pre-post-text.md). |

## Inputs & Outputs

**Inputs**

| Handle | Accepts | Routes to |
|--------|---------|-----------|
| Prompt | text producers + audio/visual pickers | `prompt` |
| Audio style | audio pickers (genre/mood/instrumentation), voice describers | folded into `style`/`prompt` |
| Voice | voice persona (suno-voice / voice-design / voice-character) | `personaId` |
| Style *(Advanced)* | text producers | `style` |
| Lyrics *(Advanced)* | text producers | `lyrics` |
| Title *(Advanced)* | text producers | `title` |
| Negative style *(Advanced)* | text producers | `negativeStyle` |

The four **Advanced** handles appear when you expand **Advanced ▾** on the node (or when the field already has content/a wire). Wiring any of Style / Lyrics / Title puts Suno into **custom mode** automatically.

**Outputs**

- `audio` — generated audio URL

The result also carries the Suno **Task ID** and **Track ID**, shown on the node under the player (click to copy). Each of the two generated tracks has its own Track ID; the one shown — and the one downstream nodes use — is the track **selected** in the result switcher. Downstream Suno nodes (Extend, Replace Section, Separate, Music Video, Add Instrumental / Vocals, Convert WAV) pick them up automatically when connected and show the inherited value under their ID fields — or paste them in to work with a track from an earlier session.

## Bottom-strip controls

The node's bottom strip exposes the most-used non-text controls without opening the config panel:

- **Model** — Suno model version.
- **Instrumental** — `With vocals` / `Instrumental — no vocals`.
- **Vocal** — `Auto` / `Male` / `Female` (hidden when Instrumental is on).
- **Mix ▾** — three advanced sliders (0.00–1.00):
  - **Style Weight** — how literally Suno follows your Style tags.
  - **Weirdness** — how far Suno strays from genre norms.
  - **Audio Weight** — how strongly a wired voice-persona / reference steers the song.

The same sliders (with these descriptions) are in the config panel.

## Editing fields from the node

Each field — **Prompt**, **Style**, **Lyrics**, **Title**, **Negative style** — is filled one of three ways, with no manual source-picker:

- **Type** directly (with Suno tag suggestions), or
- **Connect a node** to the field's input handle — its output is injected into that field automatically. A wired field shows read-only; unwire it to type by hand. (Wired input pips stay visible even when Advanced is collapsed, so you never lose track of a live connection.) Or
- **Reference a `{variable}`** in the text — it resolves from the upstream node with that label at run time.

Expand **Advanced ▾** and use **Edit ▾** to edit any field — including **Prompt** — in a focused modal (the same editors as the config panel). The node's **Final** view shows the fully-assembled result — prompt + style + lyrics + title + negative + any connected style pickers — so you always see exactly what will be sent.

### Generate with AI

The **Prompt**, **Style**, **Lyrics**, and **Negative style** fields each have a ✨ **AI** button (in the config panel and the field-edit modal) that runs the prompt wizard:

- **Style** / **Negative style** → a comma-separated list of Suno style **tags** (genres, moods, instruments, production traits — for Negative style, traits to *exclude*).
- **Lyrics** → complete song **lyrics** with `[Verse]`/`[Chorus]`/`[Bridge]` section tags — actual sung words, not tags or a prompt.

Each button is hidden when its field is wired from another node. (Title has no AI button — it's a short label.)

## Best Practices

- Use Suno metatags in lyrics (`[Verse]`, `[Chorus]`, `[Bridge]`, `[Outro]`) to structure the song.
- Keep Style Weight around 0.5 for balanced results; push toward 1.0 only when you need strict genre adherence.
- Set Weirdness to 0.0 for predictable output; increase gradually for more experimental results.
- Use Negative Style to explicitly exclude unwanted genres (e.g., "metal, screaming") rather than relying on the prompt alone.
- New nodes start on `V6_1`. Pick `V6_WILD` when you want bolder, less predictable results, and `V6_MINI` when turnaround matters more than the last bit of detail.

## Common Use Cases

- Generating a complete song from a text description and lyrics.
- Creating instrumental background music for video content.
- Producing genre-specific tracks (pop, rock, jazz, electronic) using style tags.
- Rapid prototyping of song ideas before professional production.
- Generating multiple variations of a concept by adjusting style weight and weirdness.

## Tips

- Combine structured lyrics (with metatags) and a descriptive prompt for the most coherent results.
- The Instrumental toggle is useful for creating backing tracks that can later receive vocals via Suno Add Vocals.
- When using Custom Mode, all advanced parameters (style weight, weirdness, audio weight) become active.
- Connect a Suno Lyrics node upstream to auto-generate lyrics before song creation.

## Max Mode

Max Mode is off by default. It is available on active V6 and V6.1 models. A Max run costs 66 credits<!-- credits: suno-generate:max -->. Turn on Custom Mode first.

## MIDI reference

Disconnect the voice persona or remove the MIDI reference before running. Using both stops the run before you are charged.

In Simple Mode choose **V6.1**, **V6.1 Wild** or **V6 Wild**. Attach one
`.mid` or `.midi` file (up to 256 KB) in the MIDI field. To reuse a reference,
connect a Text node with its HTTPS file URL to **MIDI URL** under Advanced,
or map the field to a workflow input. The reference can be used on its own
or with a prompt. On deployments that require a particular vocal gender, choose Instrumental or remove the MIDI file. Simple Mode cannot enforce a vocal gender. A different model or Custom Mode keeps the attachment
but prevents the run until you change the setting or remove the file.

For the API use `midiUrl` on `POST /v1/suno/generate`. For MCP pass
`midi_url` to `suno_generate` or `generate_music`. The address must be
readable by the server and the music service. Standard generation pricing applies.
