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
below, the names video-editor projects hold, the stored file names of jobs,
runs and app runs). Most of those indexes are built after the migrations
(below: "Indexes built later"), and the file names of the jobs, runs and app
runs written before a release are read in the background after it (below:
"Stored file names for jobs, runs and app runs"). The removal stays off until
both are done (below: "Turning it on"). The rest of this note describes a
deployment that has it on.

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

That is 60 tables. Jobs, runs and app runs are asked by the file names stored
beside their rows (below: "Stored file names for jobs, runs and app runs"); the
other 57 by an index on their own columns. Every other column that can hold
text is either one whose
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

Each of the 57 places asked by an index gets one GIN index on that function
over its columns, in a migration of its own (an index build holds a lock on
its table while it reads it, and a migration file is one transaction). Jobs,
runs and app runs get none: their names are read by the backend and stored
(below). A test on a real database holds the schema to the list: every JSON,
array or address-like text column is either read by the lookup's question for
its place (the expression its index is built on; for jobs, runs and app runs,
the columns their names are read from) or listed with the reason it cannot
hold one of our files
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
whole, so the removal stays off: on a large database each check would scan
them, and a check that cannot finish keeps every file. Jobs, runs and app runs
were deferred the same way at first; their indexes are gone (migration 886
drops them), since their names are now stored beside them (below).

The 50 deferred indexes are defined in one file outside the migrations,
`supabase/deferred-indexes/file-name-indexes.sql`: one
`CREATE INDEX CONCURRENTLY IF NOT EXISTS` per place, each exactly its place's
two questions in the newest lookup. The Library's index reads its companions column, under the
name the swap in migration 866 would have given it. A test fails when a place
the lookup asks has neither a migration-built index nor a definition there,
when a definition names a place that is not deferred, or when a definition
differs from its place's question. `supabase db push` never reads that folder:
it applies `supabase/migrations/` only.

A `CONCURRENTLY` build reads its table without making reads or writes wait.
It cannot run inside a transaction, and a migration file is one, so the file
is run one statement at a time on a single session, with no statement time
limit, by `backend/scripts/build-deferred-indexes.mjs`. It is a dry run unless
given `--build`. For each index the runner:

- checks that the database's own lookup asks its place with exactly this
  definition, and refuses it otherwise (the database has not taken the release
  the file belongs to, so the index would never be used);
- leaves a valid index of the same definition as it is;
- drops an INVALID one (what an interrupted build leaves, which
  `IF NOT EXISTS` would skip forever) with `DROP INDEX CONCURRENTLY`, then
  builds it again; never while another session holds `SHARE UPDATE EXCLUSIVE`
  on that table (a build or a drop of its own may still be running there);
- reports a valid index of that name with another definition, and leaves it:
  a database that applied migration 810 before it was deferred has the
  Library's index without the companions column. Someone drops it
  (`DROP INDEX CONCURRENTLY public.idx_assets_named_file_tokens;`) and runs
  the runner again;
- builds a missing one, and prints its name, its table, the seconds it took
  and whether it ended valid.

One index's failure does not stop the others. What stops the whole run,
building and dropping nothing, is another session building an index anywhere
on the database (a row of `pg_stat_progress_create_index`, which every role
sees even when it may not see the row's table). A build keeps running on the
server after the job that started it is cancelled or times out, and a second
build beside it would race it. The dry run says whether the role it runs as
can see other sessions' builds in full, and warns when it cannot.

Two lock wait limits:

- **around a build** (default 15 minutes, never 0). A `CONCURRENTLY` build
  waits for every transaction already writing its table before it reads it,
  and at the end for every older snapshot anywhere in the database. A build
  that times out there is left INVALID and its work is lost; the next run
  drops it and builds it again. The limit is sized to the longest transaction
  in the database, not to the table.
- **around the drop** of an INVALID leftover (default 10 seconds, never 0).

A build on a large table can take hours: the function reads the whole text of
every row's values, one row at a time (a GIN build has no parallel workers),
and a hosted CI job cannot outlast 6 hours. So the runner sizes a build before
starting it, with a second session that is read-only:

- **an estimate per index**: it runs the index's function on a sample of the
  table (`TABLESAMPLE SYSTEM`, about 2000 rows, timed on the server) and scales
  that time to the whole table. That is the scan alone; sorting and writing
  the entries and the second, validating scan come on top. A dry run prints
  every estimate, and also names any transaction that has been open longer
  than 5 minutes, since a build waits for it.
- **a time limit** (`MAX_BUILD_MINUTES`; the workflow's `max_build_minutes`,
  default 240, below its build step's 320). The runner builds the cheapest
  indexes first (by estimate; any without one last). An index whose estimate
  is longer than the time the run has left, or any index once no time is left,
  is not started and is reported "not run", so one large table cannot use up a
  run and leave the small ones unbuilt. A dry run counts each estimate against
  what the cheaper ones before it leave.
- **progress while it builds**: every minute it prints the build's phase, the
  blocks read so far with the time left at that rate, and the transaction it
  waits for, if any. If the build's own database session is gone (its
  connection was cut on the way), the run stops waiting at once. If a reading
  fails (the read-only session lost its own connection), that session is
  opened again with a fresh login at the next reading. An earlier
  run printed nothing for 5h 20m and could not say whether the build was slow
  or already dead.
- **its memory** (`MAINTENANCE_WORK_MEM`; the workflow's `maintenance_work_mem`,
  empty by default to keep the database's own, at most 2GB). A GIN build
  flushes its entries less often with more memory, which comes out of the
  database server's memory while the build runs: size it to the server, since
  a build past what the server has is killed and every session restarts.

Nothing may change the schema while it runs. A build holds a lock that an
`ALTER TABLE` of the same table would wait behind, and that table's writes
would then wait behind the `ALTER TABLE`. So `main` is frozen for the whole
run: no release and no migration until it has ended.

On the cloud database the **Build Deferred Indexes** workflow runs the runner,
reaching the database the way the release's migration step does. It runs from
`main` only, it never fails its check (a red check on `main`'s head can stop a
production deploy, so a step that failed or a build that did not end valid is
an error annotation and a line in the run's summary), and it is a dry run
unless told otherwise. A dry run warns, with counts, when any index is not
valid, refused or differs. The order:

1. Merge the release that carries the file to `main`, and let its production
   deploy finish.
2. Run the workflow as a dry run (the default). It connects, reads the state
   and prints, for each index: missing, valid, INVALID, refused, or another
   definition, with its estimate. This proves the connection before anything
   is built, and shows which builds fit in one run (an index estimated past
   `max_build_minutes` is built some other way, never by a run that cannot
   finish it).
3. Freeze `main`: no release and no migration until the last build has ended.
4. Build in three dispatches with `dry_run` off, off-peak:
   1. `only` one small table's index (for example
      `idx_tutorial_categories_named_file_tokens`), to see a real build end
      valid;
   2. `only` the index of one of the largest tables (the dry run's longest
      estimates), if its estimate fits;
   3. the rest (`only` empty: whatever is built already is left as it is,
      and an index estimated past the time left is not started).
   Before dispatching again after a run that did not finish clean, check that
   no build of it is still running on the database.
5. Run the dry run again. Every one of the 50 must read valid. Fix any that
   does not (an INVALID one: run again; another definition: drop it, run
   again) and repeat. Then lift the freeze.
6. Only then, and once the stored file names are read (below: "Turning it
   on"), consider `DELETED_JOB_FILE_REMOVAL=on`, on staging first, then
   production. Staging and production share one database, so the indexes are
   built once for both; a staging project with its own database
   (`SUPABASE_STAGING_PROJECT_ID`) is built with the workflow's `staging`
   target.

The main-only guard stops accidents, not people: anyone who may dispatch a
workflow on `main` can run it. A follow-up, not built yet, puts this workflow
and the migration step of `ci.yml` behind a GitHub Environment limited to
`main`, with a required reviewer and the database secrets scoped to that
environment.

A self-hosted install builds them the same way from a checkout (see
[deployment](../deployment.md#2c-1-the-file-name-indexes-built-after-the-migrations)).

The backend reads a key's name the same way, and the two readings are held to
one golden table. A key that does not read as exactly one name (no extension,
an unexpected character) is never removed: no index could tell it is unused.

## Stored file names for jobs, runs and app runs

Jobs, workflow runs and app runs hold the most rows and the largest values of
all the places, and are written the most. An index on `named_file_tokens` over
them cannot be built on a large database without exhausting the database
server's memory; once
built, it would run that function over a whole row on every write that settles
one; and without it, every check would read those tables whole. So their file
names are kept outside the rows, picked out by the backend rather than by the
database (migrations 884 to 886).

Two tables hold them. `stored_file_names` keeps a row's names, lower-cased and
GIN-indexed, by place and row id. `file_names_unread` lists the rows whose
names are not stored. No client role may write either: only the functions and
triggers below do.

**A trigger marks a row unread, in the writer's own transaction.** Every write
of a column the names are read from (and, for jobs and runs, of `status`)
deletes the row's stored names and queues it as unread. A job or run still in
flight is taken off the queue instead: in-flight rows are searched by job id
(below: "The check"), and the trigger queues each one when it settles. An app
run has no such split: every write queues it. So stored names are never
trusted past a write of anything they were read from, and the write itself
reads no value: two primary-key writes (a delete, then an upsert or a delete).
A deleted row's
entries go with it. Migration 885 queued every settled job and run, and every
app run, written before the trigger existed (the backfill).

**A background pass reads the unread rows and stores their names.** It runs
in the API, in every edition and on every replica, every 30 seconds by
default. It claims a page of unread rows at a time (a claim is leased, so no
two replicas read the same row), reads their text on a worker thread of its
own, picks out the names with the backend's reading of `named_file_tokens`
(held to the database's by the golden table above), and records them. A
record writes nothing for a row written since it was read: the row stays
queued and its new version is read later. Small rows are read together; a
large one (64 KiB stored or more) alone, and at most one large row is claimed
at a time across every process. A large row is read in slices of 8 MiB over
several calls, its names taken slice by slice, so no answer holds more than
about one slice, or one value larger than a slice. A small row whose text
turns out too long for a call that reads several rows (under 8 MiB of text in
all) is read next on its own, still whole: a row merely crowded out of the
batch fits a call of its own. One that does not fit that either costs as much
to read in slices as a large row, so it is read as one: its claim takes the
one large-row slot first, and if another row holds it, the row is let go,
marked, and handed out later as a large row in its turn (no back-off, no
failure counted). A process that stops (a deploy) hands back every row it
still has claimed, the large one included, at once: unclaimed, its tries as
they were, nothing recorded and nothing backed off, so another process reads
it without waiting out the 10-minute claim. Every call must answer the
same version of the row; a row written between two slices is backed off and
read again later, never marked too large. The database never renders a whole large value as text: it walks each
JSON column one key and string at a time, within a budget. Logs carry counts
only, never a name.

**Too large.** A row stored over 2 MiB is never read. A row whose text is
longer than the pass reads, or whose names take too long or too much memory
to pick out when it is read on its own, is not read either (a lone row whose
names take too long or too much memory to pick out counts as size). Each is
marked too large and stays unread. While any too-large row exists, no file of
a deletion is removed, since that row's names are unknown, and the check logs
it once per process. Those files are not kept for good: they stay on the
storage-delete retry list and are checked again a day later, up to five
times (see step 5 below). A row stops being too large when it is written again (the
trigger queues it afresh) or deleted. Only size marks a row too large. A row
that fails for any other reason (a failed read or record, a crashed worker,
a batch of small rows killed together, whose rows are then read one by one) is
backed off and read again later: after 2 minutes, then twice as long each
time, up to 6 hours. It is never marked too large.

**A bulk write re-queues every row it touches.** A later migration or backfill
that updates a column the names are read from, on many jobs, runs or app runs,
fires the trigger on each row: each row's stored names are dropped and the row
is queued again, so deletions wait (the check above) until the pass has read
them all again. Write only the rows that need it, or plan for the re-read.

**Settings.** `STORED_FILE_NAMES_FILLER` (`off` pauses the pass),
`STORED_FILE_NAMES_INTERVAL_MS`, `STORED_FILE_NAMES_PAUSE_MS`,
`STORED_FILE_NAMES_PASS_STORED_BYTES` and `STORED_FILE_NAMES_MAX_TEXT_BYTES`;
see [deployment](../deployment.md#every-backend-variable--reference). A longer
pause or a smaller per-pass size slows the backfill.

## The check

Before a file of a deleted job is removed, one check asks, in this order:

1. the deployment deletes nothing, or storage would refuse the key: keep;
2. a Library row of any user names it — or, for a kept original, the preview
   it was kept beside: keep;
3. it is held as evidence of a complaint, or the relay target made it: keep;
4. an unfinished job or a running run names the deleted job's id anywhere: keep
   every file of that job;
5. a job, run or app run is too large to read, or one not read yet is stored
   over 2 MiB, is marked to be read in slices, or does not fit the check's one
   whole read of it (below): no file asked about is removed now. This answer
   is not final: the files stay on the storage-delete retry list and the
   daily retry pass checks them again, by when such a row is usually read. Each
   check counts as one of the five tries a record gets; a file still waiting
   after the fifth stays in storage. Counts of the files waiting are logged;
6. any settled row of any place names the file's name: keep — a video-editor
   project or version of any user among them (below), and a job, run or app
   run by its stored names or, while they are not read yet, by its text.

Steps 4 to 6 are one database call per batch of up to 200 names
(`file_names_kept`), and every statement in it reads the calling query's
snapshot. A job or run settles by writing its status, and the trigger queues
it as unread in that same transaction; the pass later moves its names from
the queue to the stored names in one transaction too. So the call sees each
row in exactly one state (in flight, unread or stored), and a name moving
between them is never missed.

Unfinished jobs and running runs are read whole through their status indexes
and searched for the job id (a file name's first 36 characters). So a run
still running that names a job keeps every file of that job.

A row not read yet is searched for the file names themselves, never for a
bare job id, so a settled run that only mentions a job keeps none of its
files. Each such row is read in one whole read of the row alone, as the
pass first reads a row: under 8 MiB of text, each JSON column walked, never
cast whole. The check never reads a row in slices (one string can take
hundreds of megabytes there; only the pass reads slices, one row at a time
across every process). A row that does not fit that one read, or that the pass
has marked to be read in slices, keeps every name, as a too-large row does.
Then the stored names: one GIN probe per name, stopping at the first
row. (A single probe of that table for all the names at once, `&&`, is planned
as a scan of the whole table.)

**While many rows are unread the check waits.** It reads every unread row, so
before the call the backend asks how many there are and their size as stored
(`file_names_unread_load`). Over 500 rows, or over 16 MiB stored, it does not
ask: the check is put off as if the database did not have the lookup yet (the
delete leaves the files on the retry list, and the retry pass leaves those
records for a later pass). That covers the backfill after a release.

The other 57 places are asked by a single service-role function that asks each
twice at most, each time with exactly its index's expression: once for all the names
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
database yet, failing, or waiting while many rows are unread) leaves those
records for the next pass and never stops the pass for the others.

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
nodes about 12 ms more.

A write of a job, run or app run computes no names: its trigger deletes the
row's stored names, then queues it (or, for a job or run in flight, takes it
off the queue): two primary-key writes, whatever the size of the values
written. The names are picked out later by the
background pass, on a worker thread of the API; the database reads a settled
row's text only for that pass and, while few rows are unread, for the lookup.

## Turning it on

`DELETED_JOB_FILE_REMOVAL=on` waits for all of these:

1. All 50 deferred indexes read valid in a dry run of the runner (above:
   "Indexes built later").
2. The stored-names backfill has finished: `file_names_unread_load()` shows no
   rows left unread, beyond the few written since the pass last ran.
3. No row is too large (the same call's `too_large` count is 0), or each one
   is understood: while one exists, no deletion removes any file (each is
   checked again daily, five times, then left in storage).
4. A dry run of the lookup: `file_names_kept`, called as the service role on
   the file names of a few deleted jobs, answers in time and keeps exactly
   what something still names.
5. Staging first, then production. Where the two share one database, the
   indexes and the stored names serve both.
