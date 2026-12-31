# pi-mutastic

[![npm](https://img.shields.io/npm/v/pi-mutastic)](https://www.npmjs.com/package/pi-mutastic)
[![CI](https://github.com/Odonno/pi-mutastic/actions/workflows/ci.yml/badge.svg)](https://github.com/Odonno/pi-mutastic/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![Pi](https://img.shields.io/badge/Pi-extension-blue)](https://pi.dev)
[![mutastic](https://img.shields.io/badge/mutastic-%E2%89%A51.0.0-blue)](https://mutastic.io)

[mutastic](https://mutastic.io) for [Pi](https://pi.dev): mutation testing, checked while the agent is
still in the code. mutastic plants small bugs (mutants) in the lines a task changed and runs the tests
against each; a mutant the tests miss is behaviour no test checks. This package brings it to Pi:

- **The gate** holds "done". When a prompt starts a task, it notes where the task starts; when the
  agent settles, it runs mutastic on the lines the task changed. While a mutant there is missed, the
  agent gets the cards back and carries on. When it can't get there, the gate lets it stop and tells
  you what's left.
- **The mutastic skill** tells the agent how to read mutastic's cards, write the test each one asks
  for, prove it with `mutastic verify`, and propose an ignore, rather than contrive a test, when a
  case can't happen. It's added to the system prompt of every gated session.
- **`/mutastic-backlog`** works through the mutants the project's tests already miss: the agent takes
  the one `mutastic next` says is most worth a test, writes the test, proves it, and asks for the
  next, until a budget you give it runs out (`/mutastic-backlog 10` for ten items,
  `/mutastic-backlog 30m` for half an hour). It changes tests only.
- **`/mutastic-review`** decides the ignore proposals the agent left in `.mutastic/proposals.yaml`: a list
  with each mutant's change beside the agent's reason, `y` to accept one and `n` to withdraw it.

Adapted from the [Claude Code and opencode plugins](https://github.com/tasticlabs/plugins) of
tasticlabs; see [License](#license).

- [Install](#install)
- [How the gate works](#how-the-gate-works)
- [Reviewing proposals](#reviewing-proposals)
- [The backlog](#the-backlog)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)

## Install

1. **mutastic** 1.0.0 or later, with `mutastic gate` (1.5.4 is what this was tested against):
   `curl -fsSL https://mutastic.io/install.sh | sh`, or however you manage tools. The extension
   runs the `mutastic` on Pi's PATH, or the one `$MUTASTIC` names.
2. **The package**, from npm, for every project:

   ```sh
   pi install npm:pi-mutastic
   ```

   or for one project only (`--local` writes to the project's `.pi/settings.json`):

   ```sh
   pi install --local npm:pi-mutastic
   ```

   To try it once, without adding it to any settings:

   ```sh
   pi -e npm:pi-mutastic
   ```

   From a checkout instead of npm: `pi install ./pi-mutastic`, or
   `pi -e ./pi-mutastic/extensions/index.ts` (which loads the extension but not the skills).
   `pi remove npm:pi-mutastic` takes it away again, and `pi update --extensions` brings in a newer
   version. Restart Pi after installing.
3. **A project in git** that mutastic reads, in a language one of its editions covers (Java, Kotlin,
   Rust, Swift) with its build tool installed. mutastic decides which projects it reads, so the
   package stays out of the way everywhere else.

There's nothing to allow: Pi has no per-command permission list, and the extension only runs `git`
and `mutastic`.

## How the gate works

1. **You type a prompt.** The extension runs `mutastic gate open`, which keeps the commit the task
   starts from. In a directory mutastic reads no build in, nothing happens and nothing is gated.
2. **The agent works.** Its system prompt gets the gate's note (the commit to `--since`) and the
   mutastic skill, so it can check its own lines as it goes rather than wait for the gate.
3. **The agent settles.** The extension runs `mutastic gate check` (the footer says so; it runs the
   tests and the mutants on the changed lines, which takes a moment). Then:
   - **done**: a notification says the gate passed;
   - **not done**: the cards come back as the next prompt, and the agent carries on. mutastic counts
     those send-backs and, after `--tries` (3 unless set), or once the agent changed nothing since
     it was sent back, lets it stop and tells you what's left.
4. **At the next prompt** the gate opens again from the new commit, taking in any ignores you accepted
   since.

A run you aborted (Escape) isn't checked. Print mode (`pi -p`), JSON mode and subagents aren't gated:
only interactive sessions and RPC are.

What holds the gate: a mutant on a changed line that's missed, an ignore the agent made itself, a
test taken away. A mutant the agent **proposed** to ignore doesn't hold it. The agent proposes
ignores; it never makes them. Each goes in `.mutastic/proposals.yaml` with its reason, and its mutant
still counts as missed until you accept it:

```sh
mutastic ignore --accept m90db0c4e     # it's an ignore now, as proposed
mutastic ignore --remove m90db0c4e     # or withdraw it
```

Commit the proposals with the change, and a pull request's reviewer decides them.

## Reviewing proposals

```
/mutastic-review
```

lists what's waiting in `.mutastic/proposals.yaml`, each mutant's change beside the agent's reason:

```
 Ignore proposals · 2 waiting
› m5cd2f1c6  unreachable    clamp, line 6   `v < lo` is always true
     code     if v < lo {
     reason   Differs only when v is 100. That can't happen because prices end in 9.
  me735c17b  accepted-risk  clamp, line 6   `v < lo` is always false
 ↑↓ move · y accept · n withdraw · esc close
```

`y` accepts the one under the cursor (`mutastic ignore --accept`) and `n` withdraws it, so it needs a test
(`--remove`). Neither runs the tests, and the screen says how to undo each. When the agent stops with
proposals waiting, a notification says so. It takes the terminal: over RPC, the command names the commands.

## The backlog

```
/mutastic-backlog 10
/mutastic-backlog 30m
/mutastic-backlog 10 :app
```

An item is one line's mutants. With no budget, the agent uses 10 and says so. It changes tests only,
ends with what it fixed, what it declined and why, and what's left, and never decides an ignore. The
same instructions are available as a skill, `/skill:mutastic-backlog 10`.

## Configuration

- `$MUTASTIC`: the mutastic to run, when it isn't on Pi's PATH under that name (a mise shim with a
  version, say). Pi must see the variable: start it from a shell that has it.
- `mutastic.yaml` in the project: mutastic's own configuration, which the gate reads too. To hold
  the agent's tasks to more operators than everyday runs (mutastic 1.2.0 or later):

  ```yaml
  gate:
    operators:
      - stronger
  ```

- `MUTASTIC_GATE_BUDGET`: seconds a gate check may take, when your build is slow. The
  [gate docs](https://docs.mutastic.io/agents/gate/) say more.

## Troubleshooting

- **"mutastic isn't installed, so this task isn't gated"**: Pi can't find the `mutastic` command.
  Install it, or point `$MUTASTIC` at it. With mise, a shim isn't enough until a version is set:
  `mise use -g cargo:cargo-mutastic@1.5.4`, or
  `MUTASTIC=~/.local/share/mise/installs/cargo-cargo-mutastic/1.5.4/bin/mutastic pi`.
- **"This mutastic can't open the gate here"**: an older mutastic without `gate`, or one that failed;
  `mutastic gate open` in the project says which.
- **Nothing happens** in a project: it isn't in git with a commit, or mutastic reads no build there
  (`mutastic run` says which it is).
- **The gate passed but nothing ran**: the task changed no lines mutastic mutates (tests only, say).
- **No cards, no notification, the agent just stopped**: the run was aborted, or it's a subagent or
  print mode, none of which are gated.

## Development

```sh
git clone https://github.com/Odonno/pi-mutastic && cd pi-mutastic
npm install 
pi -e .
npm run check
npm test
```

`extensions/index.ts` is the whole extension; `gate open` on a prompt, `gate check` on settle, the
system-prompt section, and `/mutastic-backlog` and `/mutastic-review`. `skills/` holds the two skills Pi discovers. Nothing
is built: Pi loads TypeScript itself.

## License

Apache License 2.0, as the plugins it's adapted from. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
