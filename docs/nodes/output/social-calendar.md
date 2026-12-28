# Calendar

> Put finished videos, a picture or a text on your posting calendar: one post per account, each at its own time.

## Overview

The Calendar node ends a workflow by placing its result on your posting calendar instead of publishing it at once. It makes one post for each account you choose. By default every post waits for your approval; you can also let the node schedule the posts itself.

## How it works

- Connect your social accounts in **Integrations** first.
- Wire in one or more finished videos, a picture, a text, or any mix of them, and turn on the accounts to publish to.
- When both a tall and a wide video are wired, each account gets the one its network shows best: tall for TikTok, Instagram and Facebook, wide for YouTube, X and LinkedIn. You can pick the shape for each account yourself. A tall video sent to YouTube is uploaded as a Short.
- Each post is dated by the account's usual hours, which you set on the calendar page. An account with no usual hours publishes at 18:00. An hour that already holds a post is passed over for the next one. The hours follow the time zone your browser was in when you last ran the node in the editor or changed its accounts.
- Running the node again replaces the posts its last run made. Posts you approved, edited or moved stay, and so does everything already published. In **Schedule by itself**, this includes a scheduled post that has not gone out yet: if the workflow runs more often than an account publishes, the newest run's post takes its place.
- A list of videos, connected so the node runs once per video, gives every video its own post at the next free hour.

## Configuration

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| When the flow finishes | Select | Wait for my approval | **Wait for my approval**: posts are drafts, and nothing goes out before you approve it. **Schedule by itself**: posts are scheduled at once; you can cancel one in the calendar until it goes out |
| Publish to | Switches | none | The accounts that get a post |
| Time (per account) | Select | Usual hour | **Usual hour**: the account's next free usual hour. **A day later**: the next one on a later day. **As soon as ready**: about a minute after the run, or when you approve |
| Video (per account) | Select | Best fit | Best fit, tall or wide |
| Post text | Text | `""` | The text of every post. A wired text replaces it. For YouTube, its first line becomes the title |

## Inputs & Outputs

**Inputs:** Videos (up to 10), one picture, and a text.

**Outputs:** Posts, a JSON list of what was placed: the account, the network, draft or scheduled, the date, and any account that was left out and why.

## Pricing

Costs **0 credits**<!-- credits: social-calendar -->. Each post costs the usual publishing credits when it goes out.

## Notes

- These wait for you even when the node schedules by itself: TikTok posts, because you choose who sees each one; Instagram and Facebook posts, which are saved as drafts for now; and any post that is not ready to go out, such as a text longer than the network allows an account that has to be connected again, or a text that still holds a step's name in braces.
- YouTube videos the node schedules by itself are public and labeled as AI-generated, unless a step you moved here chose otherwise. X posts are labeled as AI-generated too. Change either one on the post in the calendar.
- The file must be yours: made or uploaded in your account. A link from another site is refused.
- The older publishing nodes still publish the moment they run. When a workflow also has a Calendar node, their settings offer to move the post to it. A YouTube title, privacy and the other choices move with it; connect the video and the text to the Calendar node yourself.
- Telegram and the other networks are not in the calendar yet; use [Publish to Social](publish-social.md).
