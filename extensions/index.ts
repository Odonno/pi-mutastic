// The mutastic gate for Pi, after the Claude Code and opencode plugins (tasticlabs/plugins):
// `mutastic gate open` when a prompt arrives, `mutastic gate check` when the agent settles. A check
// that isn't done sends the cards back as the next prompt; mutastic counts those, and after --tries
// lets the agent stop and says what's left. It stays out of the way where the gate doesn't apply
// (not a git repository, not a project mutastic reads, no mutastic) and never holds the agent when
// mutastic can't run: a gate that can't check holds nothing. Only interactive sessions (TUI and RPC)
// are gated: print and JSON mode, subagents included, are left alone.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { parse } from "yaml";

// Where a missing mutastic is worth a word: a project it plainly reads. Elsewhere, nothing.
const BUILDS = ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "Cargo.toml", "Package.swift"];
const XCODE = /\.(xcodeproj|xcworkspace)$/;
const INSTALL = "curl -fsSL https://mutastic.io/install.sh | sh";

/** What a command printed and how it exited; code -1 when it couldn't start. */
export type Answer = { code: number; out: string; err: string };

/** Run a command with `input` on its stdin, and collect what it prints. */
export function run(command: string, args: string[], options: { cwd: string; input?: string; signal?: AbortSignal }): Promise<Answer> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    const child = spawn(command, args, { cwd: options.cwd, stdio: ["pipe", "pipe", "pipe"], signal: options.signal });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", () => resolve({ code: -1, out: "", err: "" }));
    child.on("close", (code) => resolve({ code: code ?? -1, out: out.trim(), err }));
    child.stdin.end(options.input);
  });
}

/** Whether mutastic said this isn't a project it reads: a mutastic from before the gate passed
 *  quietly there exits 2 and says the directory "isn't a ... build". */
export const isNotOurs = (answer: Answer) => answer.code === 2 && /isn't a .* build/.test(answer.err);

export type Open =
  | { kind: "gated"; note: string }
  | { kind: "notOurs" }
  | { kind: "missing" }
  | { kind: "failed"; code: number };

/** What `gate open` said: gated, with its note for the agent; not a project mutastic reads (it
 *  prints nothing then); no mutastic; or a mutastic that couldn't open the gate. */
export function classifyOpen(answer: Answer): Open {
  if (answer.code === -1) return { kind: "missing" };
  if (isNotOurs(answer)) return { kind: "notOurs" };
  if (answer.code === 0) return answer.out ? { kind: "gated", note: answer.out } : { kind: "notOurs" };
  return { kind: "failed", code: answer.code };
}

export type Check =
  | { kind: "none" }
  | { kind: "block"; text: string }
  | { kind: "passed" | "notice" | "failed"; text: string };

/** What `gate check --hook=claude` answered: nothing open, a block with the cards, passed, or
 *  over to the person once the agent changed nothing since it was sent back. */
export function parseCheck(out: string): Check {
  if (!out) return { kind: "none" };
  try {
    const answer = JSON.parse(out);
    if (answer.decision === "block") return { kind: "block", text: String(answer.reason) };
    if (answer.systemMessage) {
      const text = String(answer.systemMessage);
      return { kind: text.includes("gate: passed") ? "passed" : "notice", text };
    }
  } catch {
    // Not the hook's JSON: failed, with what it printed.
  }
  return { kind: "failed", text: out };
}

/** What a settled check tells the person: the footer keeps `footer` until the next prompt, `said` goes into the
 *  transcript (on one line with the proposals' count), and `cards` go back to the agent as the next prompt. */
export type Verdict = { footer: string; said?: { text: string; type: "info" | "warning" }; cards?: string };

/** A mark for the footer, then mutastic's own sentence. Nothing open is said too: a silent end is what left
 *  the person unsure whether a check had passed. */
export function verdict(code: number, answer: Check): Verdict {
  if (code !== 0 || answer.kind === "failed") {
    const text = `mutastic couldn't check the gate here (exit ${code}), so nothing was checked. Run mutastic gate check to see why.`;
    return { footer: `⚠ ${text}`, said: { text, type: "warning" } };
  }
  switch (answer.kind) {
    case "block":
      return { footer: `✗ ${answer.text}`, cards: answer.text };
    case "notice":
      return { footer: `⚠ ${answer.text}`, said: { text: answer.text, type: "warning" } };
    case "passed":
      return { footer: `✓ ${answer.text}`, said: { text: answer.text, type: "info" } };
    default:
      return { footer: "– mutastic gate: nothing open" };
  }
}

export function plainlyABuild(dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => BUILDS.includes(name) || XCODE.test(name));
  } catch {
    return false;
  }
}

/** How long a check has run, for the footer: 12s, then 1m 05s. */
export const elapsed = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};

export type Proposal = { id: string; at: string; change: string; code: string; reason: string; kind: string };

/** The ignore proposals waiting for a person in `.mutastic/proposals.yaml`; none when there's no file or none left. */
export function proposals(file: string): Proposal[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const list: unknown = parse(text)?.proposals;
  return Array.isArray(list) ? list.filter((proposal) => typeof proposal?.id === "string") : [];
}

/** "2 ignore proposals waiting", with the plural right. */
const waitingWord = (count: number) => `${count} ignore proposal${count === 1 ? "" : "s"} waiting`;

/** How many proposals the review screen shows at once: Pi's own selector shows ten, and one of ours expands. */
const WINDOW = 8;

/** The first of them to show: the window stays where it was, except to keep the chosen one in view. */
export function windowFrom(first: number, chosen: number, count: number): number {
  const start = Math.max(0, Math.min(first, count - WINDOW));
  return chosen < start ? chosen : chosen >= start + WINDOW ? chosen - WINDOW + 1 : start;
}

/** The review screen: a line per proposal, the chosen one's code and reason under it. `y` accepts the chosen one
 *  and `n` withdraws it, each saying how to undo it, until none is left or Esc. Returns how many of each. */
async function review(ctx: ExtensionContext, mutastic: string, initial: Proposal[]): Promise<{ accepted: number; withdrawn: number }> {
  const counts = { accepted: 0, withdrawn: 0 };
  await ctx.ui.custom<void>(
    (tui, theme, keybindings, done) => {
      let rows = initial;
      let chosen = 0;
      let first = 0;
      let busy = false;
      /** What mutastic last said of a decision, and whether it refused. */
      let said: { lines: string[]; refused: boolean } | undefined;
      let cachedWidth: number | undefined;
      let cachedLines: string[] | undefined;
      const invalidate = () => {
        cachedWidth = undefined;
        cachedLines = undefined;
      };

      const decide = async (action: "accept" | "remove") => {
        const proposal = rows[chosen];
        busy = true;
        const answer = await run(mutastic, ["ignore", `--${action}`, proposal.id, ctx.cwd], { cwd: ctx.cwd });
        busy = false;
        // Its prose, not the JSON event it prints beside an error: what became of the mutant, and how to undo it.
        const prose = (answer.err || answer.out)
          .split("\n")
          .map((line) => line.trim().replace(/^mutastic: /, ""))
          .filter((line) => line && !line.startsWith("{"));
        if (answer.code === 0) {
          rows = rows.filter((other) => other !== proposal);
          if (action === "accept") counts.accepted++;
          else counts.withdrawn++;
          said = { lines: prose.filter((line, i) => i === 0 || line.startsWith("to undo")), refused: false };
          if (!rows.length) return done();
        } else {
          // Refused, as when the agent withdrew it since: mutastic's word on it, and the file as it is now.
          rows = proposals(join(ctx.cwd, ".mutastic", "proposals.yaml"));
          said = { lines: prose, refused: true };
        }
        chosen = Math.min(chosen, Math.max(0, rows.length - 1));
        invalidate();
        tui.requestRender();
      };

      // A tab's width is the terminal's to decide, so none goes to the screen.
      const flat = (text: string) => text.replace(/\t/g, "  ");

      const render = (width: number) => {
        if (cachedLines && cachedWidth === width) return cachedLines;
        cachedWidth = width;
        const start = windowFrom(first, chosen, rows.length);
        first = start;
        const shown = Math.min(WINDOW, rows.length - start);
        const blocks = rows.flatMap((p, i) => {
          if (i < start || i >= start + WINDOW) return [];
          const head = `${i === chosen ? "› " : "  "}${p.id}  ${p.kind}  ${p.at}  ${flat(p.change)}`;
          if (i !== chosen) return [head];
          return [
            theme.fg("accent", head),
            `     code     ${flat(p.code)}`,
            ...wrapTextWithAnsi(flat(p.reason), Math.max(1, width - 14)).map((line, n) => `     ${n ? "        " : "reason   "}${line}`),
          ];
        });
        const verdict = said;
        const notes = verdict
          ? verdict.lines.flatMap((line) => wrapTextWithAnsi(line, width).map((l) => theme.fg(verdict.refused ? "warning" : "muted", l)))
          : [];
        cachedLines = [
          theme.fg(
            "accent",
            theme.bold(` Ignore proposals · ${rows.length} waiting${shown < rows.length ? ` · ${start + 1}–${start + shown} on screen` : ""}`),
          ),
          ...blocks,
          theme.fg("dim", " ↑↓ move · y accept · n withdraw · esc close"),
          ...notes,
        ].map((line) => truncateToWidth(line, width));
        return cachedLines;
      };

      return {
        render,
        handleInput(data: string) {
          if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return done();
          if (busy || !rows.length) return;
          const letter = (key: "y" | "n") => matchesKey(data, key) || matchesKey(data, `shift+${key}`);
          if (keybindings.matches(data, "tui.select.up")) chosen = (chosen - 1 + rows.length) % rows.length;
          else if (keybindings.matches(data, "tui.select.down")) chosen = (chosen + 1) % rows.length;
          else if (letter("y")) return void decide("accept");
          else if (letter("n")) return void decide("remove");
          else return;
          invalidate();
          tui.requestRender();
        },
        invalidate,
      };
    },
    { blocked: { kind: "question", message: "Decide the ignore proposals" } },
  );
  return counts;
}

/** The mutastic skill's text, from the copy packed with the package. */
function readSkill(): string {
  const file = join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "mutastic", "SKILL.md");
  return readFileSync(file, "utf8").replace(/^---[\s\S]*?---\s*/, "");
}

export default function (pi: ExtensionAPI) {
  const mutastic = process.env.MUTASTIC || "mutastic";
  // For a session with no id (pi --no-session): one of our own, so gates don't share a count of tries.
  const ownId = randomUUID();
  /** What `gate open` said the first time this session: the task's start commit. Undefined: nothing's gated. */
  let gateNote: string | undefined;
  let skill = "";
  let checking: AbortController | undefined;
  /** The last check's word for the transcript, until the proposals handler has said it. */
  let told: Verdict["said"] | undefined;

  const gate = (action: "open" | "check", ctx: ExtensionContext, signal?: AbortSignal) =>
    run(mutastic, ["gate", action, ctx.cwd, "--hook=claude"], {
      cwd: ctx.cwd,
      input: JSON.stringify({ session_id: ctx.sessionManager.getSessionId() ?? ownId }),
      signal,
    });

  pi.on("session_shutdown", () => checking?.abort());

  // Where the task starts, once a session and again at every later prompt, which takes in the
  // ignores made since the agent stopped. Our own prompts (the cards, /mutastic-backlog) don't.
  pi.on("input", async (event, ctx) => {
    if (!ctx.hasUI || event.source === "extension") return;
    // The next prompt: the last check's verdict has been read. (The cards sent back aren't a prompt.)
    ctx.ui.setStatus("mutastic", undefined);
    const head = await run("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: ctx.cwd });
    if (head.code !== 0) return;
    const opened = classifyOpen(await gate("open", ctx));
    if (opened.kind === "gated") gateNote ??= opened.note;
    else if (opened.kind === "missing") {
      if (plainlyABuild(ctx.cwd)) {
        ctx.ui.notify(`mutastic isn't installed, so this task isn't gated. To install it: ${INSTALL}`, "warning");
      }
    } else if (opened.kind === "failed") {
      ctx.ui.notify(
        `This mutastic can't open the gate here (exit ${opened.code}), so this task isn't gated. Run mutastic gate open to see why; an older mutastic gets the gate with ${INSTALL}.`,
        "warning",
      );
    }
  });

  // The gate's note and the skill, as a section Pi patches into the system prompt, only where gated.
  pi.on("before_agent_start", async (event, ctx) => {
    if (!ctx.hasUI || !gateNote) return;
    skill ||= readSkill();
    if (skill) event.systemPromptOptions.sections.mutastic = `${gateNote}\n\n${skill}`;
  });

  pi.on("agent_settled", async (event, ctx) => {
    if (!ctx.hasUI || event.aborted || !gateNote) return;
    checking?.abort();
    const controller = new AbortController();
    checking = controller;
    // gate check prints no progress (see BACKLOG.md), so the footer counts the seconds instead.
    const started = Date.now();
    const line = () => `gate: checking the lines you changed… ${elapsed(Date.now() - started)}`;
    ctx.ui.setStatus("mutastic", line());
    const tick = setInterval(() => ctx.ui.setStatus("mutastic", line()), 1000);
    const checked = await gate("check", ctx, controller.signal);
    clearInterval(tick);
    checking = undefined;
    if (controller.signal.aborted) {
      ctx.ui.setStatus("mutastic", undefined);
      return;
    }
    const { footer, said, cards } = verdict(checked.code, parseCheck(checked.out));
    // Where the person watched the seconds go by: the verdict stays there until the next prompt.
    ctx.ui.setStatus("mutastic", footer);
    told = said;
    if (cards) {
      // Sent from agent_settled, the run starts once every settled handler has finished; queued
      // after the current one if the person already typed.
      if (ctx.isIdle()) pi.sendUserMessage(cards);
      else pi.sendUserMessage(cards, { deliverAs: "followUp" });
    }
  });

  // A proposal doesn't hold the gate, so when the agent stops with some waiting, say where to decide them, on
  // the gate's own line: Pi's TUI folds a status line into the one just before it, so two in a row would
  // leave only the second. This runs once the gate's handler has said its word.
  pi.on("agent_settled", (event, ctx) => {
    if (!ctx.hasUI || event.aborted) return;
    const waiting = proposals(join(ctx.cwd, ".mutastic", "proposals.yaml")).length;
    const line = [told?.text, waiting ? `${waitingWord(waiting)} for you: /mutastic-review` : undefined].filter(Boolean).join(" · ");
    if (line) ctx.ui.notify(line, told?.type ?? "info");
    told = undefined;
  });

  // /mutastic-backlog 10 | 30m [:module]: the backlog skill, with the budget as its arguments.
  pi.registerCommand("mutastic-backlog", {
    description: "Work through the project's missed mutants one mutastic next at a time, tests only, until the budget runs out",
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("The agent is busy: try /mutastic-backlog once it's idle.", "warning");
        return;
      }
      pi.sendUserMessage(`/skill:mutastic-backlog ${args}`.trim(), { expandPromptTemplates: true });
    },
  });

  // /mutastic-review: the proposals in .mutastic/proposals.yaml, a y or an n for each. The agent proposes
  // ignores and never decides them; this is where the person does.
  pi.registerCommand("mutastic-review", {
    description: "Decide the ignore proposals waiting in .mutastic/proposals.yaml: y accepts one, n withdraws it",
    handler: async (_args, ctx) => {
      const waiting = proposals(join(ctx.cwd, ".mutastic", "proposals.yaml"));
      if (!waiting.length) ctx.ui.notify("No ignore proposals waiting.", "info");
      else if (ctx.mode !== "tui") {
        ctx.ui.notify(
          `${waitingWord(waiting.length)}: ${waiting.map((proposal) => proposal.id).join(", ")}. Decide each with mutastic ignore --accept <id>, or --remove <id> to say it needs a test.`,
          "info",
        );
      } else {
        const { accepted, withdrawn } = await review(ctx, mutastic, waiting);
        if (accepted + withdrawn) ctx.ui.notify(`${accepted} accepted, ${withdrawn} withdrawn`, "info");
      }
    },
  });
}
