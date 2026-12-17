# Suno Mashup
> Blend two songs into one, with the singing you choose.

## Overview

Suno Mashup takes two songs and blends them into one new song. The **Vocals** setting decides what the mashup sings: the two songs' own words (the default), the words of one of them, no singing at all, or lyrics you write. Each run returns two takes.

The mashup sings only the words it is given. That is why the default reads each song's words first: a mashup with no words to sing comes back as music only.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| Model | enum | `"V6_1"` | New nodes use `V6_1` for clearer vocals. Choose `V6_1_WILD` for more variation. API requests without a model still use `V6`. Other choices include `V6` (greater musical expression, more natural vocals, richer details), `V6_WILD` (bolder, more distinctive, less predictable), `V6_MINI` (lightweight and fast), `V5_5`, `V5`, `V4_5PLUS`, `V4_5ALL`, `V4_5`, `V4`. |
| Vocals (`vocals`) | enum | `"songs"` | What the mashup sings. See the table below. A node saved before this setting existed runs as `"songs"`; a value that is not one of the five is refused before the run starts. |
| Lines per turn (`linesPerTurn`) | `2` | `4` | `8` | `4` | Under **Show advanced settings**, shown when Vocals is **Both songs' words**: how many lines each song sings before the other where its words have no sections of their own. See below. A value that is not 2, 4 or 8 is refused before the run starts. |
| Lyrics (`lyrics`) | string (max 5000) | `""` | The words to sing. Shown and sent only when Vocals is **My own lyrics**. A text wired into the **Lyrics** input fills it. |
| Title | string (max 80) | the two songs' titles | Title for the mashup. |
| Style | string (max 1000) | the two songs' own styles | Genre and style tags for the mashup. |
| Vocal Gender | enum | auto | `"male"`, `"female"`, or unset to let the model choose. Hidden when Vocals is **Music only**. |

### Vocals

| Choice | Value | What the mashup sings |
|--------|-------|-----------------------|
| Both songs' words | `songs` | The words of both songs, taken in turn section by section, and kept to about one song's length. A song with no singing adds nothing; when neither song sings, the mashup has no singing. |
| Song 1's words | `song1` | Only the first song's words, over the music of both. |
| Song 2's words | `song2` | Only the second song's words, over the music of both. |
| Music only | `music-only` | No singing. |
| My own lyrics | `lyrics` | The lyrics you write, or a text wired into the **Lyrics** input. |

**How the two songs take turns.** With **Both songs' words**, each song's own sections (a `[Verse]` or `[Chorus]` header starts one, or else a blank line) are sung in turn: song 1's first section, then song 2's, and so on. A section of up to 8 lines is kept whole. A longer one, such as lyrics written as one unbroken block, is taken **Lines per turn** lines at a time, and words heard in a recording are set into stanzas of that many lines. So with the default 4, each song sings four lines before the other takes over; choose 2 for quicker turns or 8 for longer ones.

**How a song's words are found.** For each song the mashup needs, in this order:

1. A song made on Nodaro: the lyrics kept with it. A song made as an instrumental counts as having no singing.
2. Suno's own record of the song, when it was made with Suno.
3. The lyrics you wrote for it in custom mode.
4. Otherwise the song is listened to and its words written down. Songs made with Add Vocals or Add Instrumental are always listened to, since their record may hold directions for the voice rather than its words. Words heard in a song count as singing only when there are enough of them: at least 30 words, and at least 20 words a minute. A few words heard in an instrumental do not count.

The listening detects the song's language by itself. Words are counted by that language's own word rules, so a language written without spaces between words, such as Japanese, counts too. Words heard in a recording are set into lines of at most 8 words, ending early at a comma or full stop, and kept as written: no spaces are added where the language has none.

**When a song has no singing.** With **Song 1's words** or **Song 2's words**, a run whose chosen song has no singing stops with a message saying so, and nothing is charged. With **Both songs' words**, the mashup sings the song that has words, or nothing when neither does.

## Inputs & Outputs

- **Inputs:** `audio1`, `audio2` -- the two songs to blend (both required). Song 1 is always the one on `audio1` and song 2 the one on `audio2`, whatever order they were connected in. A run with only one song connected stops before anything is charged. `field-lyrics` -- a text to sing when Vocals is **My own lyrics**.
- **Outputs:** `audio` -- the mashup. Both takes stay on the node; switch between them on the node, and the output follows.

## When Suno refuses

Suno will not mash up a recording it recognises as **commercially released**. The run fails with a message that says so and is refunded in full. Use a song you made here, your own recording, or audio you have the rights to.

## Pricing

A run is priced by its Vocals choice, for both takes. Lines per turn does not change the price.

| Vocals | Standard | Max Mode |
|--------|-----------------| ---: |
| Both songs' words | 72 credits<!-- credits: suno-mashup --> | 105 credits<!-- credits: suno-mashup:max --> |
| Song 1's words | 66 credits<!-- credits: suno-mashup:song1 --> | 99 credits<!-- credits: suno-mashup:song1:max --> |
| Song 2's words | 66 credits<!-- credits: suno-mashup:song2 --> | 99 credits<!-- credits: suno-mashup:song2:max --> |
| Music only | 60 credits<!-- credits: suno-mashup:music-only --> | 93 credits<!-- credits: suno-mashup:music-only:max --> |
| My own lyrics | 60 credits<!-- credits: suno-mashup:lyrics --> | 93 credits<!-- credits: suno-mashup:lyrics:max --> |

A standard request that sends no Vocals choice runs as **Both songs' words** and is charged 72 credits<!-- credits: suno-mashup -->. Reading the songs' words is included in the price. A run that stops before it starts (one song missing, or the chosen song has no singing) is not charged.

## API and MCP

- REST: `POST /v1/suno/mashup` with `{ "uploadUrlList": ["<song 1>", "<song 2>"], "vocals": "songs", "linesPerTurn": 4 }`. `vocals` is one of `songs`, `song1`, `song2`, `music-only`, `lyrics`; send `lyrics` only with `"vocals": "lyrics"`. `linesPerTurn` is `2`, `4` or `8` (`4` when left out). Older requests keep working: `lyrics` without `vocals` sings those lyrics, and `"instrumental": true` is **Music only**. A request that sends both a choice and a field that contradicts it (lyrics with another choice, `instrumental` with another choice) is refused with `400 validation_error` before anything is charged.
- MCP: the `suno_mashup` tool takes the same `vocals` and `lyrics`, `lines_per_turn`, plus `audio_url_1` / `audio_url_2` (or `audio_asset_id_1` / `audio_asset_id_2`), `style`, `title` and `vocal_gender`.
- SDK: `client.nodes.run("suno-mashup", { uploadUrlList: [a, b], vocals: "song2" })`, or `{ uploadUrlList: [a, b], vocals: "songs", linesPerTurn: 2 }` for quicker turns.
- CLI: `nodaro nodes run suno-mashup --param uploadUrlList='["<song 1>","<song 2>"]' --param vocals=songs --param linesPerTurn=2`.

## Best Practices

- Choose songs in compatible keys and tempos for the most musical results.
- Leave Vocals on **Both songs' words** for a mashup that sings; pick one song's words when the two sets of words clash.
- Use Style to guide the mashup toward one genre.
- Test with shorter songs first to judge the blend before using full-length ones.

## Common Use Cases

- Combining two Suno-generated songs into one.
- Singing one song's words over the music of both.
- Writing new words over a blend of two instrumentals with **My own lyrics**.
- Building remix workflows: Suno Create Music (song A) + Suno Create Music (song B) -> Suno Mashup.

## Tips

- This is the only Suno node that needs exactly two audio inputs (`audio1` and `audio2`).
- A song made on Nodaro is read from what was kept with it, so it needs no listening step.
- To sing words written by another node (Suno Lyrics, Generate Text), choose **My own lyrics** and wire the text into the **Lyrics** input.

## Max Mode

Max Mode is off by default. It is available on active V6 and V6.1 models. See the table above for the price of each Vocals choice.
