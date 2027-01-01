# Backlog

Ideas for pi-mutastic that use what Pi's extension API can do and the Claude Code and opencode plugins
can't, or do differently. Nothing here is planned; each is a few lines to a few dozen, and the first
three would change how the gate feels the most.

## Holding the agent

- **Carry on in the same run.** Today the gate sends the cards back as a new user message once the
  agent has settled. `agent_before_settle` can append the cards as a custom entry and return
  `continue: true`, so the agent never looks done: no user-looking turn, no settle, and the footer's
  "checking the lines you changed", then its verdict, are the only signs a gate ran. Unverified for a check that takes
  minutes; try it on a big crate first.
- **Guardrails as blocks, not advice.** The skill says "never ignore a mutant yourself"; a
  `tool_call` handler could enforce it: block `mutastic ignore` without `--propose`, `--accept`,
  `--remove`, `mutastic baseline` while a task is gated, and `write`/`edit` to `.mutastic/`, each
  with a `ctx.ui.confirm` for the person to allow it once.
- **One subagent per missed mutant.** Spawn `pi --mode json -p` per card (the pattern of Pi's
  subagent example), each with the mutastic skill and only what it takes to write one test and
  `verify` it, then one `gate check` for the lot. Subagents aren't gated, so they can't loop.
- **A gate for print mode**, on request: `pi -p --mutastic-gate` (`pi.registerFlag`) for scripts and
  CI that want the loop without a TUI.

## Seeing the gate

- **Live counts, once mutastic prints them.** `gate check` prints nothing to stderr in 1.5.4, whatever
  `MUTASTIC_PROGRESS` (auto, bar, counter or none; there's no `line`), `MUTASTIC_HEARTBEAT` or
  `MUTASTIC_AGENT` say, so there are no counts to parse and the footer counts the seconds instead. Only
  `mutastic run --since` prints a line per heartbeat (`mutants   [4/5] 66% · ✓ 0 caught · ✗ 2 missed`),
  and running it beside the gate's own check would double the wait for numbers that aren't the verdict.
  When a mutastic prints progress for `gate check`, parse it into `ctx.ui.setStatus`.
- **Cards rendered as cards.** A `tool_result` handler (or `registerToolRenderer`) for bash calls to
  `mutastic run|next|explain --format=agent`: the mutant id, file:line, suggested test and `done
  when` as a themed Pi tool result, collapsed by default, with the text the model needs unchanged.
- **Durable reports in the session.** `pi.appendEntry("mutastic-gate", …)` with a
  `registerEntryRenderer`: every check's outcome stays in the transcript, survives `/resume` and
  `/tree`, and renders as a compact card. Today the footer keeps the verdict until the next prompt, and the
  transcript a dim line.
- **Mutation score in a custom footer.** `setFooter` with the git branch and the last full run's
  score from `target/mutastic/mutation.json`.
- **Data as data, for you too.** `registerMarkdownTransformer` to collapse the `<<mutastic-data>>`
  blocks in the agent's replies, so the person sees them as mutastic's quotes, not instructions, as
  the model is told to.
- **Desktop notification** when a long check ends (OSC 777 as Pi's `notify.ts` example does), so you
  can leave the terminal during a slow build.

## Working the backlog

- **A picker instead of a budget.** `ctx.ui.custom()` listing `mutastic next --top=25`: arrow keys to
  a line, Enter sends the agent after it, Esc stops. The queue is the UI.
- **Mutant ids in autocomplete.** `getArgumentCompletions` for `/mutastic verify|explain|ignore <Tab>`
  from `mutastic mutants` or the last run's JSON report: no id is ever typed by hand.
- **A `/mutastic` family**: `/mutastic check` (run the gate now), `/mutastic off|on` for this
  session, `/mutastic next [N]`, `/mutastic explain <id>`, `/mutastic score`.
- **`ctrl+g`** (`registerShortcut`) to run `gate check` on demand, before settling.
- **Choose the module when several are around.** In a workspace of several builds, `ctx.ui.select`
  for the module the gate should cover, once, remembered for the session.

## Configuration and modes

- **Settings instead of environment variables.** `pi.getSettings()` for `mutastic: { path, gate: on |
  off, tries, operators }`, per project with `.pi/settings.json`; `$MUTASTIC` stays as the fallback.
- **Turn the gate off for a session** from the prompt: an `input` handler for `/mutastic-off` as a
  command, so a docs-only task doesn't pay for a check.
- **RPC, for editors.** Verify what an IDE gets over `--mode rpc`: the notifications and the cards
  back as a user message, so a VS Code extension could show them in a panel and `select` a mutant to
  work on. Pi's RPC dialogs (`ctx.ui.select` over JSON) are the only harness API here that lets an
  editor do that.
- **A smaller system-prompt patch.** Instead of the whole skill as a section, only the gate's note and
  a `promptGuidelines` bullet naming `/skill:mutastic`; Pi's skill loading brings the rest when the
  model wants it. Fewer tokens per gated session, at the risk a model doesn't load it.
- **Skill only while gated.** Remove the section once the gate passes (`promptGuidelines` and sections
  are diffed per run), so the agent stops carrying the loop after it's done.
- **Per-branch gate state.** On `session_tree`, show whether the leaf you navigated to was gated and
  what it left, so a `/tree` walk shows which branch passed.

## Around the edges

- **`mutastic init --agents --write`** offered once (`ctx.ui.confirm`) when a gated project has no
  agent notes in AGENTS.md, so tools without the extension get the gist.
- **A toast when a test was taken away**: the gate holds for it, and the person should know before the
  agent explains it.
- **`user_bash`**: when the person runs `!mutastic verify m123` themselves, notify the result rather
  than leave it in the scrollback.
- **Decide them all at once.** `/mutastic-review` takes one `y` or `n` at a time, so each undo stays on
  screen. `A` and `N` would accept or withdraw the whole list, behind a `ctx.ui.confirm`: a list accepted
  unseen is a review nobody made.
- **`e` to explain a proposal.** The screen shows the change and the code line that `.mutastic/proposals.yaml`
  already holds. `e` would run `mutastic explain <id>` for the chosen one: the diff, the operator's notes and
  which tests reach it. That builds and runs the mutant's tests, so it takes a build's worth of time: count
  the seconds in the footer, as `gate check` does.
- **Say when rows are hidden.** The screen shows eight proposals, and when there are more the title says
  `3–10 on screen`. A dim `↑ 2 more` above and `↓ 5 more` below would say it without the arithmetic; each
  takes a line from the eight's room.
