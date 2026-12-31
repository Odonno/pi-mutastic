# Changelog

## Unreleased

- `/mutastic-review`: the ignore proposals waiting in `.mutastic/proposals.yaml` as a list, `y` to accept
  one and `n` to withdraw it, and a notification when the agent stops with some waiting.
- While `gate check` runs, the footer counts the seconds (`gate: checking the lines you changed… 12s`)
  instead of showing one static line.

## 0.1.0 - 2026-12-31

- First release: the mutastic gate (open on a prompt, check when the agent settles, cards sent back
  until the task is done), the mutastic skill for gated sessions, and `/mutastic-backlog`.
