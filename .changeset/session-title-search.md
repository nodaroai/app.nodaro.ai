---
"@nodaro/sdk": minor
---

`sessions.list({ q })` finds sessions by title: only those whose title contains `q`, in any letter case, over all of your sessions and with the other filters. An untitled session never matches. A blank `q` is not sent, and a server older than this ignores it and lists as before.
