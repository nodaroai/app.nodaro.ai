# Content Check — Design Note

## Summary

A deployment may need to look at what it sends to some suppliers, and at what
comes back, beyond what those suppliers check themselves. The **content
check** makes that a registration: a deployment installs one checker, and the
platform asks it at two hooks, the **request** (just before a supplier is sent
a generation) and the **result** (just before that job completes).

What a checker looks for is its own. Nothing in this repository names it; a
public description would explain how to get around it. With **no** checker
installed every hook returns at its first line, nothing is read or recorded,
and the platform is byte-identical.

## Where it is asked

A job row does not always hold what a supplier is sent: a route assembles the
final prompt, a workflow step's row is a placeholder, a plugin builds its own
request mid-run. So the request hook sits at the send itself, in the one place
each supplier's requests leave the platform:

| Supplier | Send point | What it sees |
|---|---|---|
| The alternate route | each send of a request to the route (a video job's, an image job's, a plugin's segment's), checked once before anything about it is written: before the job is claimed for the route, or a segment's start is recorded (`lib/content-check-routes.ts`) | the prompt, the frames, references and keyframes, the reference videos |
| A supplier reached through its own client | the client's send function, the only place that supplier is called from (`lib/content-check-send.ts` is the check it runs first) | the fields the caller declares |

Every caller of such a client's send function declares, as a required
argument, either the fields that carry its texts, pictures and videos, or
`exempt` with a reason. The exempt sends are those that make no picture or
video from the request (speech to text, splitting or making sound, depth maps,
masks, training a model). A mask is never sent to the check, and neither is
sound. A request resumed after a restart was checked when it was first sent.

The checker may answer with replacement texts; the send then carries them in
the same fields. In `record` mode the platform only records that it would have.

On the alternate route the answer is kept for the whole send: a second start
after a refusal, and a start after a wait for room, send the first answer and
are not checked again. A run picked up again by another process is checked
again.

The result hook sits in the completion funnel (`markJobCompletedDetailed`,
`workers/shared.ts`), ahead of the job-policy result gate. It runs only for a
job whose request was checked: one indexed read of the request's record in
this environment names the supplier, model and job type. It looks at each
picture the job stored (every one of a set) or its video, never a thumbnail.

## What a block is

A blocked request stops the send before anything leaves the platform. The job
fails as a job-policy block does: a final failure with a `policy-block` hint
and the check's own sentence, its credits returned. It never moves to another
supplier: on the alternate route a block ends the run where it is, and neither
the default request nor another route is tried.

A blocked result fails the job through the job-policy gate's own block: the
credits are returned and the files the job stored are deleted. Every other
answer lets the completion go on.

A failure of the hook's own (a record it cannot read) lets the run go on,
logged. The checker declares whether a check that cannot answer stops the run:
one that throws, answers in a shape the platform does not read, or gives no
answer within the wait the checker asks for (kept within the platform's own
range). Either way the record names what went wrong. A job's own end
(cancelled, stopped) is never the check's failure.

## Records

Every check is one row of `content_checks` (server-only), with the
environment, the job, the hook, the supplier, the model and the decision. The
texts sent are not stored. What the checker adds to the record is kept only as
short words (a slug) and figures, a few named ones at most; anything else is
dropped before the row is written, so no text or address can be stored.

## Loading

The checker comes with the private plugin build and is registered in every
process that loads plugins: the API server and the workers that load them.
Processes that load none (the render worker, the workflow orchestrator) have
no checker, and every hook there does nothing.

## Totality

- `providers/__tests__/content-check-send-sites.test.ts` fails the build on a
  supplier send outside its client (an SDK create, run, stream or raw
  request, a load of either SDK, or the supplier's API address outside the
  listed readers), or a client send that is not checked first.
- `__tests__/video-route-send-sites.test.ts` and
  `__tests__/image-route-send-sites.test.ts` fail an alternate-route start
  that sends anything but the check's answer, and a claim or a recorded start
  ahead of the check. A claim takes the check's answer as a required argument,
  which only the check can make.
  No other file starts a run on the route service.
- `lib/__tests__/content-check-imports.test.ts` keeps the modules a send point
  and the completion funnel import light: the run, the gate and the host tools
  load only when a checker is installed.
