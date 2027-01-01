# Changelog

## 0.2.0 - 2027-01-01

- Once `gate check` is done, the footer keeps the verdict (`✓ mutastic gate: passed: …`, `✗` when it holds
  the task, `⚠` when mutastic couldn't check, `–` when nothing is open) until the next prompt, instead of
  going blank. In the transcript, the verdict and the waiting proposals share one line: a passed gate was a
  dim line, and one the proposals' line replaced whenever any waited.

## 0.1.0 - 2026-12-31

- First release: the mutastic gate (open on a prompt, check when the agent settles, cards sent back
  until the task is done), the mutastic skill for gated sessions, and `/mutastic-backlog`.
- `/mutastic-review`: the ignore proposals waiting in `.mutastic/proposals.yaml` as a list, `y` to accept
  one and `n` to withdraw it, and a notification when the agent stops with some waiting.
- While `gate check` runs, the footer counts the seconds (`gate: checking the lines you changed… 12s`)
  instead of showing one static line.
