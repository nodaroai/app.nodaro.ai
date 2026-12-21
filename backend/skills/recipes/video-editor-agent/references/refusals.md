# Refusals, and what to do next

A refusal is `isError: true` with `{ "error": { status, code, message, recovery, details } }`. `recovery` says what to do next: do that. No tool sends a call again by itself.

## The outcome is unclear: look first

On a call that changes something, `502 outcome_unknown`, `504 tab_not_responding`, `502 editor_unreachable`, `409 batch_already_sent`, `413 answer_too_large`, `500 request_failed` and `502 unreadable_answer` mean the editor may have done it, and so does any answer whose `recovery` says to look first. Read before anything else, where its `recovery` says: `editor_get_timeline` and its `recent_batches` for an edit or an undo, `media_adds` in `get_editor_session` for files. Send it again only when it is not there, rebuilt on the revision you just read.

## The session and the tab

- `409 tab_not_connected`: call again in a few seconds (a reloaded tab rejoins by itself). If the tab stays away, ask the person to bring the editor tab to the front, or open a new session and give them its link.
- `409 tab_was_busy`, `409 project_not_open`: the tab did not start the call; send it again. If `project_not_open` repeats, ask the person to open the session's project in that tab.
- `409 tab_hidden`: the tab is in the background and could not draw frames. Nothing changed: ask the person to bring it to the front, then call again.
- `409 editor_too_old`: the editor in the tab cannot take agent commands yet. Ask the person to reload the editor tab, then open a new session and give them its link.
- `403 read_only_session`: the session was opened without edit permission, so it refuses every change; reading still works. Ask the person to reconnect your client and allow it to edit in the editor, then open a new session.
- `409 tab_outdated`: the tab has an older panel. Send the call again in about 15 seconds; if it is refused again, ask the person to reload the editor tab (it rejoins by itself).
- `503 editor_unreachable` on a read: ask again.
- `413 answer_too_large`: the answer is over 2 MB. On a read, read less: without `with_operations`, or fewer frames or a smaller width. On a call that changes something, it may have been made: look first.
- `503 store_unavailable`, `503 not_available`: try again later.
- `429 frames_rate_limited`, `429 frames_budget_exhausted`: the account's frames limit; wait, and ask for fewer frames.
<!-- needs: editor_apply_edits -->

## Edits

- `409 revision_changed`: the timeline moved since the revision you sent. Nothing was applied: read again and rebuild the batch on what is there now.
- `409 too_late`: the editor could not start the batch in time (the person was mid-change, or the tab was busy). Nothing changed. Read again: if the `revision` is still the one the batch was built on, send it again; otherwise rebuild it on what is there now, as for `revision_changed`.
- `422 op_failed`: one operation failed, so nothing was applied. `details.failedIndex` names it.
- `422 revision_required`: send the batch again with `expect_revision`.
- `400 validation_error`: nothing was sent. `details.problems` lists up to 20 problems, each with the operation's index, the field, the rule and a `hint` saying what to write instead. Fix them all.
- `400 reserved_agent`: your `agent` is, or imitates, one of the editor's own agents, or holds the platform's name. Pick another id.
- `403 editor_not_granted` with `details.scope`: this connection may read the editor but not edit it.
<!-- end needs -->
<!-- needs: editor_undo -->
- `409 not_newest`: only the newest change can be undone; reverse your batch with a new one instead. `409 batch_not_found`: it was undone already. `409 too_late` on an undo: nothing changed; send it again as it was.
<!-- end needs -->
<!-- needs: editor_add_media -->

## Files

- `404 asset_not_found`: an id is not a file the person made or uploaded (or its upload has not completed), and nothing was added; `details.refused` says which and why. Do not send it again: a file saved from someone else's work, or an older extracted or converted file, cannot be added by an app. Ask the person to add it in the editor themselves, or extract or convert it again and add the new result.
- `422 unsupported_media`: a file cannot go on a timeline (a document, for one).
- A `media_adds` item that reads `failed` has a `reason`: `too_large`: ask the person to import it in the editor; `unsupported_media`: it cannot go on a timeline, choose another file; `asset_not_found`: the id is not a finished file of this account; `storage_full`: the person must free space; `tab_not_connected` and `editor_not_answering`: once the tab is back, add it again. Any other reason (`fetch_failed`, `invalid_url`, `import_failed`, `failed`): add it once more, then ask the person to import it in the editor.
<!-- end needs -->
<!-- needs: upload_video_widget upload_image_widget upload_audio_widget request_video_upload request_image_upload request_audio_upload prepare_video_upload prepare_image_upload prepare_audio_upload editor_add_media -->

## Uploads

A refused upload does not use up its link: act on the refusal, then send to the same link.

- `400 unsupported_type`, `413 file_too_large`: the upload does not take this file; ask the person to import it in the editor themselves.
- `400 wrong_kind`: another kind's file; use the upload tool for its own kind.
- `415 unsupported_content_type`: send the file again with a `Content-Type` header of the file's own type.
- `409 upload_in_progress`: the link is already receiving a file. Wait for that upload to finish; do not open another link for the same file.
- `429 too_many_uploads`: too many uploads arrive at once; wait, then send again.
- `503 upload_unavailable`: try again shortly.
- `400 invalid_form`: the page or widget sent something before the file; send the file again.
- `storage_limit_exceeded`: the person's storage is full; tell them, and wait until they free space.
<!-- end needs -->
<!-- needs: editor_set_crew editor_show -->

## Crew and shows

- `400 color_unreadable`, `400 color_taken`: use one of `details.freeColors`, or leave `color` out.
- `429 crew_rate_limited` (10 declarations a minute), `429 shows_rate_limited` (60 shows a minute): wait `details.retryAfterSeconds`; put several moves into one show.
- In a session opened without edit permission (`read_only_session`), a show without `edit` still works.
<!-- end needs -->
<!-- needs: editor_run_ai_edit editor_get_run editor_answer_run editor_stop_run -->

## Edit with AI runs

- An unclear start, answer or stop (`502 outcome_unknown`, `504 tab_not_responding`, `413 answer_too_large`, `500 request_failed`, `502 unreadable_answer`, or `503 store_unavailable` with `details.runId`): read the run with `editor_get_run` first, and start no other run until it reads an end.
- `410 quote_expired`: the quote is unknown, was used, or is older than 10 minutes. Ask for a new one.
- `409 quote_mismatch`: the start sent another plan or video than its quote's.
- `409 quote_changed`: the price went up. Tell the person the new quote in `details.quote`, and start it only once they agree.
- `409 run_busy`: a run is going in the tab (the person's own when `details.by` is `person`). Wait for it to end.
- `409 needs_person`: a yes would pass the person's limit; only they can answer, in the editor.
- `409 no_question`, `409 already_answered` (`details.by` says who answered first).
- `409 video_not_listed`: no file the tab can run on for that video; add it to the editor, or leave `video` out.
- `503 quote_unavailable`: the tab has not loaded a price yet; ask again in a few seconds.
- `409 run_unavailable_here`: ask the person to open the Edit with AI panel.
- `409 tab_left_session`: nothing was started; check the session, then quote and start again.
- `404 run_not_found`: not a run of this session.
- `429 runs_rate_limited` (20 quotes and starts a minute): wait `details.retryAfterSeconds`.
<!-- end needs -->
<!-- needs: editor_export editor_get_export editor_cancel_export -->

## Exports

- An unclear start or cancel (`502 outcome_unknown`, `504 tab_not_responding`): read the export with `editor_get_export` first (`get_editor_session` names the newest), and start no other until it reads an end.
- `409 export_revision_changed`: the timeline moved since your `expect_revision`. Read it again, check it is what the person wants exported, then start with its `revision`.
- `409 exports_declined`: the person said Not now in this session. Do not ask again in it.
- `409 exports_unanswered`: two asks in this session went unanswered. Do not ask again in it; ask the person in your conversation.
- `409 export_unavailable_here`: the editor page or the editor in the tab cannot export for an agent yet (`details.missing`). Ask the person to reload the tab once; if it is refused again, tell them export is not available there yet, and stop asking.
- `409 export_busy`: an export of this session is still going; follow it, or cancel it only when the person asks.
- `409 nothing_to_export`, `409 media_missing`: add the media, or ask the person to re-link the missing files, first.
- `409 export_busy_editor`: the person's own export is rendering; start once it is done.
- `504 export_not_started`, `422 export_failed`: nothing is being exported. Ask the person to keep the tab in front, then start once more at most.
- `429 exports_rate_limited`: wait `details.retryAfterSeconds`.
- `404 export_not_found`: use the `export_id` the start answered.
<!-- end needs -->
<!-- needs: list_editor_projects get_editor_project -->

## Projects

- `404 project_not_found`: `list_editor_projects` lists the person's projects with their ids.
- `404 version_not_found`: read the project's `versions` with `get_editor_project`.
- `413 file_too_large`: read the project without `with_file`, or open a session on it and read the timeline.
- `429 projects_rate_limited`, `429 busy`: wait `details.retryAfterSeconds`, and read one at a time.
- `500 project_unreadable`: open a session on the project and read the timeline.
<!-- end needs -->
