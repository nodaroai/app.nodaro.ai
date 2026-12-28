# Remove FX
> Remove reverb, delay and other effects from one audio track and get it back dry.

## Overview

Remove FX takes one audio track (a vocal or an instrument) and returns it **dry**: with its reverb, delay and other effects removed. Use it on a vocal or a stem before you mix it, process it again or layer it under something new.

Every run returns **two dry files**. Both stay on the node; pick the one you prefer.

## Configuration

Remove FX has no settings. Connect the audio to clean and run it.

## Inputs & Outputs

- **Inputs:** `audio` — the track to clean, wired from any node that outputs audio: an upload, Suno Separate (a vocal or a stem), Audio Isolation, a Suno track, Extract Audio, …
- **Outputs:** `audio` — the selected dry file. Both dry files of every run stay on the node; switch between them on the node, and the output follows.

A run with no audio connected is refused before it starts and nothing is charged.

## Pricing

A run costs 33 credits<!-- credits: suno-remove-fx -->, for both dry files, whatever the track's length.

A run that fails is refunded in full.

## API

- REST: `POST /v1/suno-remove-fx` with `{ "audioUrl": "https://…/vocals.mp3" }` — a direct link to an audio file. It answers `{ "jobId" }`; the job's output has `audioUrl` (the first dry file), `audioUrls` (both) and `removeFxFiles` (each file's address, with its id and its length in seconds when the model reports them).
- A track or stem of a finished Suno task can also be named by its ids, with no file: `{ "taskId": "…", "audioId": "…" }` (a Suno node's `sunoTaskId` with one of its track or stem ids). Send both together. When a request carries an `audioUrl` too, the file is what is cleaned.
- Ids alone work only for your own runs: the task must be a finished Suno song or separation of yours, and the `audioId` one of the tracks or stems it saved. Another account's task is refused with `403 suno_task_not_yours`; your own task that has not finished, or an `audioId` it did not save, with `400 suno_track_source`; a Suno Speech take with `400 suno_not_a_track`. Each is refused before anything is charged, on a run and on a quote. For any other audio, pass the file as `audioUrl`.
- A link to a page on a social site is refused (`validation_error`): pass a link to the audio file itself.

## Best Practices

- Clean one source at a time: separate a song with Suno Separate first, then run Remove FX on the vocal or the stem, not on the full mix.
- Listen to both dry files before you continue; they can differ.

## Common Use Cases

- Drying a vocal before adding your own reverb or feeding it to Voice Changer.
- Cleaning a separated instrument stem before layering it into a new arrangement.
- Tidying a recording made in a room with a lot of echo.

## Tips

- In a workflow the node always sends the connected audio's file, so it works on any audio, whichever node made it.
- The two dry files replace nothing: the original track stays on the node it came from.
