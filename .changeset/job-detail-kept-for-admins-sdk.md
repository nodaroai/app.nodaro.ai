---
"@nodaro/sdk": patch
---

`Job.error_detail` documents one more case where it is `null`: a job of a feature whose technical detail is kept for the deployment's administrators, who read it with `[admin only]` at its start.
