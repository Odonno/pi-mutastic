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
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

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
    ctx.ui.setStatus("mutastic", undefined);
    if (controller.signal.aborted) return;
    const answer = parseCheck(checked.out);
    if (checked.code !== 0 || answer.kind === "failed") {
      ctx.ui.notify(
        `mutastic couldn't check the gate here (exit ${checked.code}), so nothing was checked. Run mutastic gate check to see why.`,
        "warning",
      );
    } else if (answer.kind === "block") {
      // Sent from agent_settled, the run starts once every settled handler has finished; queued
      // after the current one if the person already typed.
      if (ctx.isIdle()) pi.sendUserMessage(answer.text);
      else pi.sendUserMessage(answer.text, { deliverAs: "followUp" });
    } else if (answer.kind !== "none") {
      ctx.ui.notify(answer.text, answer.kind === "passed" ? "info" : "warning");
    }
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
}
