---
"@nodaro/shared": minor
"@nodaro/sdk": minor
---

Song Mashup gets a Vocals choice, a price for each choice and a lines-per-turn setting.

`@nodaro/shared/models` adds:
- the limits `SUNO_MASHUP_LYRICS_MAX` (5000) and `SUNO_MASHUP_STYLE_MAX` (1000);
- `SUNO_MASHUP_VOCALS` (`songs`, `song1`, `song2`, `music-only`, `lyrics`), its type `SunoMashupVocals` and `DEFAULT_SUNO_MASHUP_VOCALS` (`songs`);
- `sunoMashupVocalsOf` (a stored value, read as the default when it is missing), `sunoMashupVocalsRefusal` (why a stored value that is set but none of the five cannot run), `sunoMashupVocalsRequested` (a request's choice, reading the older `lyrics` / `instrumental` spellings) and `sunoMashupSongOf`;
- `SUNO_MASHUP_LINES_PER_TURN` (2, 4, 8), its type `SunoMashupLinesPerTurn`, `DEFAULT_SUNO_MASHUP_LINES_PER_TURN` (4), `sunoMashupLinesPerTurnOf` and `sunoMashupLinesPerTurnRefusal`: how many lines each song sings before the other takes over, when the two songs' own words take turns.

`@nodaro/shared/credits` adds `sunoMashupCreditId` and `SUNO_MASHUP_CREDIT_IDS`, the price id of each Vocals choice: `suno-mashup` for `songs` (also what a request without a choice is charged), and `suno-mashup:song1`, `suno-mashup:song2`, `suno-mashup:music-only`, `suno-mashup:lyrics`.

`@nodaro/sdk` types `client.nodes.run("suno-mashup", params)` with the new `SunoMashupParams`: the two songs, `vocals`, `linesPerTurn`, `lyrics`, `model`, `style`, `title` and `vocalGender`.
