# The files a job deleted for good leaves behind

A job's result is a set of files in object storage: its preview, its images,
its thumbnails, its audio, the pictures of a set, and for some videos a kept
original or a raw clip beside the playable copy. When a job is deleted for good
— the Trash's "delete forever", the purge 30 days after a delete, or deleting
the workflow or the project it belongs to — those files go too, unless
something still uses them. Moving a job to the Trash removes nothing.

This note is about how the platform tells "unused" apart from "still shown
somewhere", when the only thing that pointed at a file, the job's row, is
being deleted.

## Switched per deployment

The removal of a job's result files is off unless a deployment turns it on
(`DELETED_JOB_FILE_REMOVAL=on`, see [deployment](../deployment.md)). Off, a
delete for good behaves as it did before this removal existed:

- the files the job's output names stay in storage, and nothing is given back
  for them;
- a kept original or a raw clip is still removed under its own rules (see
  [a video's original and its preview](./video-original-and-preview.md)),
  inside the request, and its recorded storage is still given back;
- nothing is put on the storage-delete retry list ahead of the check;
- the retry pass neither reads nor claims a record of a deleted job's file:
  each stays exactly as it is. Two deployments can share one database, and a
  record another one wrote ahead of its check names a file nothing has checked
  yet. A claim would also stamp the record, which would hide it from that
  deployment's own pass for a day.

Everything the check reads is kept up to date in either mode (the indexes
below, the names video-editor projects hold). Most of those indexes are not
built yet (below: "Indexes built later"), and the removal stays off until they
are. The rest of this note describes a deployment that has it on.

## Where a file's address goes

A job's output holds the addresses of its files. Those addresses do not stay
in the job: the editor puts them in its workflow's nodes, and from there they
are copied as they are, into places that keep no other record of them:

- a duplicated or copied workflow's nodes and settings (Studio's settings
  among them), and every saved version of a workflow;
- a published app's snapshot, a template's snapshot, a community listing and
  its snapshot, a view link's snapshot;
- a run's node states, its inline graph and its inputs; an app run's inputs
  and node states;
- a character's, creature's, location's, object's or face's pictures, sheets,
  variants and clips;
- another job's input and output (a later job that used this one's result), a
  queued job's payload, a webhook delivery's payload;
- a Library item's metadata (a video's thumbnail, its companion files);
- collections, moodboards, saved and scheduled posts, node and style presets,
  prompt snippets, pipelines and their stages, shots, Copilot messages and
  memories, trends, profiles, project, workspace and organization settings,
  admin messages, tutorials, voice clones, a developer app's logo, deployment
  settings, app reports, workflow triggers, palettes, sessions, webhooks,
  stored LLM prompts, and the contexts a retained image or video's copy
  records;
- free text a person or a model writes where an address can be pasted:
  descriptions (a template's Markdown description is rendered, images
  included), prompts, titles, notes, labels;
- a video-editor project and its versions, by the names the backend recorded
  with their content (below).

That is 60 tables. Every other column that can hold text is either one whose
values a CHECK fixes, one whose name says it holds a machine value (an id, a
status, a hash, a time, a provider), or listed in the proof with why no file
of ours is named there; a new one fails the proof until it is one of those.

An address can be written several ways and still name the same file: the
public host or the fallback host, `http` or `https`, with a query string,
through an image or media transform (`/cdn-cgi/image/<options>/<key>`, whose
source can itself be a whole address), percent-escaped inside a proxy's
`url=` parameter, as a bare key, or inside a prompt or a message.

## One name per file, indexed everywhere

Every file a job writes is in its job's key family:
`<prefix>/<jobId>[-<suffix>].<ext>`. So a file is found by its **name** — its
file name, lower-cased: the job id, the suffix and the extension. That name
survives every spelling above, because none of them changes the characters a
file name is made of.

`named_file_tokens(jsonb[], text[])` is an immutable SQL function that returns
every such name a set of values holds: a job id followed by letters, digits,
`_`, `.` or `-`, trailing `.`, `_` and `-` trimmed, kept only when it ends in
an extension. It reads the whole text of each value (a JSON value's text: its
strings and object keys at any depth). It does not read hosts — an immutable
function cannot know the deployment's hosts — so a name another host also
serves only keeps a file that could have gone, never the other way round.

Each place above gets one GIN index on that function over its columns, in a
migration of its own (an index build holds a lock on its table while it reads
it, and a migration file is one transaction). A test on a real database holds
the schema to the list: every JSON, array or address-like text column is
either read by the lookup's question for its place (the expression its index
is built on) or listed with the reason it cannot hold one of our files
(another site's addresses, ids and labels, billing and audit records, evidence
the legal hold already keeps). A new column fails that proof until it is one
or the other.

### Indexes built later

On production-sized tables most of these builds took longer than a migration
statement may run, so their migrations were made to build nothing (decided
2026-11-29). Seven places have their index (workflows, their saved versions,
templates, published apps, community listings and their snapshots, view
links); every other place's index is built later by a method that does not
block writes. Each one's definition is its place's question in the lookup as
it stands now. For Library rows that question reads the row's private
`companions` column beside its `metadata`, so their index is not the
metadata-only one 810 first described: migration 865 states the exact
statement to build. Until they are built the lookup gives the same answers, reading those tables
whole, so the removal stays off: on a large database each check would scan the
largest tables, and a check that cannot finish keeps every file.

The backend reads a key's name the same way, and the two readings are held to
one golden table. A key that does not read as exactly one name (no extension,
an unexpected character) is never removed: no index could tell it is unused.

## The check

Before a file of a deleted job is removed, one check asks, in this order:

1. the deployment deletes nothing, or storage would refuse the key: keep;
2. a Library row of any user names it — or, for a kept original, the preview
   it was kept beside: keep;
3. it is held as evidence of a complaint, or the relay target made it: keep;
4. an unfinished job or a running run names the deleted job's id anywhere: keep
   every file of that job;
5. any settled row of any place names the file's name: keep — a video-editor
   project or version of any user among them (below).

Jobs and runs are rewritten many times while they run, so their indexes hold
only settled rows, and step 4 reads the unfinished ones whole through their
status indexes. The two are exact complements, and step 4 is asked first: a
job or run settles by writing its status, so one that settles between the two
questions is seen by the second.

The lookup is a single service-role function that asks each place twice at
most, each time with exactly its index's expression: once for all the names
still unanswered (`&&`), and only when some row names any of them, once per
name (`@>`) to tell which. A deleted job's files are usually named nowhere, so
the usual cost is one index probe per place however many files are asked
about; a name one place answers is not asked of the places after it. The
function that computes the names declares a high cost: without it the
planner, guessing that a name matches a small share of the rows, prefers to
scan a large table "until the first match" — and a name nearly always matches
nothing, so the scan would read the whole table. The proof holds the probe of
each place whose index is built to that index in its generic plan, and to no
table scan.

Any lookup that fails keeps every file it was asked about. A delete storage
does not confirm goes to the daily retry pass, which asks the same check again
before it retries; a check that cannot run there (its lookup not on the
database yet, or failing) leaves those records for the next pass and never
stops the pass for the others.

The removal runs after the delete has answered, one removal at a time per
process, so a user's delete never waits for the lookups; the Trash purge, with
no request to hold, waits for each of its own. Before answering, the delete
writes every file it leaves to remove on the storage-delete retry list (one
write per 1,000 files), each record saying whose storage gets a deliverable's
charge back, and dated so the retry pass leaves it alone for a day. The
removal takes off the records of what it removed or kept, and leaves the ones
it could not check or whose delete storage did not confirm. A process that
stops before the removal ends (a deploy) leaves the records: the retry pass
runs the same check, deletes what nothing uses and gives the charge back for
what it deletes. A recorded file's charge came back with the delete itself, so
it never rides on a record. Whichever path deletes a file gives its charge
back, at most once (see Bytes); a file already gone gives nothing back to
either.

Those records are written only on a database that has the column saying whose
charge a file is. A record is written before the check, and the retry pass of
an earlier release takes a deleted job's record for one whose file was already
checked (staging and production share one database); the column arrives with
the release that reads the records. On a database without it nothing is written first, and a delete
behaves as before: a file whose first delete fails is recorded by the delete
itself, after the check, and its charge is given back at that first try.

The column can also be there while a deployment still runs the earlier release
(its deploy was skipped, or is late). So a record written before the check is
marked as one: the moment its delete failed is set to the earliest moment
there is, because no delete of it has failed yet, and when it was written goes
in the record's creation moment. The earlier cleanup deletes a listed file only
when the stored file is older than the failure moment; no stored file is older
than that mark, so the old cleanup code that may still be running keeps such a
file and drops its record. The cost is accepted: a file whose record was
dropped that way stays in storage with nothing naming it, as every such file
did before the records existed. A file still in use is never deleted. The
current retry pass reads the creation moment wherever it asks "since when" of
a marked record (a newer job that links the file, a new file stored under the
same key), so its own behaviour is the same as with a real moment. A delete
that fails after the check records that failure's real moment over the mark,
and from then on the record is an ordinary failed delete to every release.

A kept original beside a preview, and a raw clip, keep the rules they had
before deliverables were removed: a Library row, an unfinished job's input,
another job's output, the hold and the relay rule. Nothing reads them from a
copy of the job's output.

## Video-editor projects

A video-editor project's content is a file in its own bucket, which no
database index can read, and it can hold the address of any file. The backend
writes every project file and every version file itself, from text it has
just built, so it also records the file names that text holds (`named_files`,
read the same way, on the same thread that builds the text) with the save and
with every version row. Those names are read like every other place's (their
index is one of those built later), so a project or version of any user that
names a file keeps it.

Projects and versions saved before that have no names yet. While any project
with content, or any version, has none, every file is kept (a project never
saved holds nothing, and a new project is made naming nothing). Their content is only in the bucket, which a
migration cannot read, so the backend reads it once: on Cloud, at boot and
then hourly while a read failed, a page at a time, writing a row's names only
while it still names the file it read and still has none. A file that is gone
or that no editor could load names nothing.

## Long names

A name is at most 255 bytes, in both readings. A longer run of file-name
characters is not indexed (so a GIN entry never grows past what a write can
store, which would fail the save), and a key whose file name is longer is
never removed.

## Bytes

Every file a job stores in its own key family is counted against its owner's
storage when it is stored, unless it is marked uncounted. Three things give a
file's count back, and each at most once:

- a kept original or raw clip, whose bytes the job's record holds: the delete
  answers them and gives them back as it happens;
- a file a Library row was counted for — a completed job's filed result, its
  extra images, their companion files: that row gives it back when it is
  deleted, even when the file itself stays. A Library row that still names the
  file keeps it, and one already deleted gave it back, so the job's delete
  never does;
- every other file (a thumbnail, a child job's result, a by-product the job
  says is not a Library item, a job's set of pictures, the files of a job that
  did not complete): every other path that gives one back also deletes it, and
  gives back only what storage confirmed gone. So such a file still in storage
  was never given back, and whichever path deletes it — the job's removal, or
  the retry pass for one left on its list — gives back its size then, at most
  once: the size read from storage before the delete, nothing when storage
  cannot say.

A deleted file's count is not given back at all in three cases:

- the process stops between the storage delete and the give-back;
- storage reported a delete as failed but had in fact removed the object: the
  retry pass finds it gone, and a file already gone gives nothing back;
- a file's first delete fails when its retry record carries no owner: the
  write that puts the delete's files on the list failed, or the file already
  had a record of its own, which that write never takes over.

Which files a Library row was counted for is one rule, shared by the worker
that files a job and by the delete, which answers the facts the rule reads off
the rows it takes (the job completed, it is not a child job, and the output
fields the rule reads). A job a retention pass already processed gives nothing
back: the canceled-account wipe resets the whole count. The account delete
removes the count itself.

## What it cannot see

- A row written after the check and before the storage delete, naming the
  file for the first time.
- A completed job whose Library row was never written (a failed insert): its
  result is taken as counted by a row, so its size is not given back.
- A name written with one of its own characters percent-escaped.

## What it costs

Every write of an indexed column computes the names again. Measured on one
machine under load, a workflow save of 300 nodes (about 350 KB of nodes) took
about 13 ms more, one of 30 nodes about 1.3 ms more, and a saved version of 300
nodes about 12 ms more. A running run's node-state writes and an unfinished
job's status writes cost nothing extra (their rows are not indexed); a settled
job's output write about 0.1 ms more.
