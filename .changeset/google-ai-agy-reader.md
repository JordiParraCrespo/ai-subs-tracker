---
"@flama/shared": minor
"@flama/usage-providers": minor
"@flama/desktop": minor
"@flama/api": minor
"@flama/api-client": minor
"@flama/frontend-consumer": minor
"@flama/web": minor
"@flama/translations": minor
---

Read a Google AI plan's usage through Antigravity CLI. In the desktop app, Automatic reading → Turn on runs `agy usage --json` (Antigravity CLI 1.5.22 or later) on the computer every few minutes: no key, the login stays Antigravity's, and only one Google AI subscription per computer reads from it, since `agy` holds one login. The Gemini models' weekly and 5-hour limits drive the ranking; the Claude and GPT pool is kept beside them. Readings carry the new snapshot source `cli`, are labelled "Read from Antigravity CLI on this computer", and lapse like hand-typed ones.
