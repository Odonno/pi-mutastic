import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  classifyOpen,
  elapsed,
  isNotOurs,
  parseCheck,
  plainlyABuild,
  proposals,
  run,
  verdict,
  windowFrom,
} from "../extensions/index.ts";

// What mutastic 1.5.4 printed when asked by hand, with --hook=claude.
const OPEN_NOTE =
  "mutastic gate: this task is gated from 36cb9b1 (operators: defaults): before you finish, check the lines it changes with `mutastic run --since=36cb9b1794607d4017c685cf94e091b8c97bf03c --format=agent`; the gate checks them when you finish, so you needn't run `mutastic gate check` yourself. Never change production code to make a mutant go away: tell the person.";
const BLOCKED = "mutastic gate: 3 mutants on the lines the task changed hold it, so it isn't done (no test reaches: mf71837dc, m4561e106, mef422ea2; operators: defaults).";
const PASSED = "mutastic gate: passed: the task changed no lines mutastic mutates";
const OVER_TO_YOU = "mutastic gate: nothing changed since the agent was sent back, so it's over to you. " + BLOCKED;

test("gate open: gated, not ours, missing or failed", () => {
  assert.deepEqual(classifyOpen({ code: 0, out: OPEN_NOTE, err: "" }), { kind: "gated", note: OPEN_NOTE });
  // Says nothing in a git directory it reads no build in.
  assert.deepEqual(classifyOpen({ code: 0, out: "", err: "" }), { kind: "notOurs" });
  // A mutastic from before the gate says so and exits 2.
  assert.equal(isNotOurs({ code: 2, out: "", err: "error: this directory isn't a Cargo package build" }), true);
  assert.deepEqual(classifyOpen({ code: 2, out: "", err: "error: this directory isn't a Cargo package build" }), { kind: "notOurs" });
  assert.deepEqual(classifyOpen({ code: -1, out: "", err: "" }), { kind: "missing" });
  assert.deepEqual(classifyOpen({ code: 2, out: "", err: "error: something else" }), { kind: "failed", code: 2 });
});

test("gate check: the hook's answers", () => {
  assert.deepEqual(parseCheck(""), { kind: "none" });
  assert.deepEqual(parseCheck(JSON.stringify({ decision: "block", reason: BLOCKED })), { kind: "block", text: BLOCKED });
  assert.deepEqual(parseCheck(JSON.stringify({ systemMessage: PASSED })), { kind: "passed", text: PASSED });
  assert.deepEqual(parseCheck(JSON.stringify({ systemMessage: OVER_TO_YOU })), { kind: "notice", text: OVER_TO_YOU });
  assert.deepEqual(parseCheck("mutastic: error: unexpected argument '--hook'"), {
    kind: "failed",
    text: "mutastic: error: unexpected argument '--hook'",
  });
});

test("verdict: the footer's mark and the transcript's line, for each way a check ends", () => {
  const couldnCheck = (code: number) =>
    `mutastic couldn't check the gate here (exit ${code}), so nothing was checked. Run mutastic gate check to see why.`;
  const failed = verdict(1, parseCheck("mutastic: error: unexpected argument '--hook'"));
  assert.deepEqual(failed, { footer: `⚠ ${couldnCheck(1)}`, said: { text: couldnCheck(1), type: "warning" } });
  // A non-zero exit is the same word, whatever it printed.
  assert.deepEqual(verdict(3, { kind: "none" }), { footer: `⚠ ${couldnCheck(3)}`, said: { text: couldnCheck(3), type: "warning" } });
  assert.deepEqual(verdict(0, { kind: "block", text: BLOCKED }), { footer: `✗ ${BLOCKED}`, cards: BLOCKED });
  assert.deepEqual(verdict(0, { kind: "passed", text: PASSED }), { footer: `✓ ${PASSED}`, said: { text: PASSED, type: "info" } });
  assert.deepEqual(verdict(0, { kind: "notice", text: OVER_TO_YOU }), { footer: `⚠ ${OVER_TO_YOU}`, said: { text: OVER_TO_YOU, type: "warning" } });
  // Silence once left the person unsure a check had passed, so nothing open is said too.
  assert.deepEqual(verdict(0, { kind: "none" }), { footer: "– mutastic gate: nothing open" });
});

test("elapsed: the footer's clock while a check runs", () => {
  assert.equal(elapsed(0), "0s");
  assert.equal(elapsed(12_345), "12s");
  assert.equal(elapsed(65_000), "1m 05s");
  assert.equal(elapsed(600_000), "10m 00s");
});

test("run: how a command exited and what it printed; plainlyABuild", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-mutastic-"));
  try {
    assert.deepEqual(await run("cat", [], { cwd: dir, input: "in" }), { code: 0, out: "in", err: "" });
    assert.deepEqual(await run("sh", ["-c", "echo out; echo err >&2; exit 3"], { cwd: dir }), { code: 3, out: "out", err: "err\n" });
    assert.deepEqual(await run("no-such-command-xyz", [], { cwd: dir }), { code: -1, out: "", err: "" });
    assert.equal(plainlyABuild(dir), false);
    writeFileSync(join(dir, "Cargo.toml"), "[package]\n");
    assert.equal(plainlyABuild(dir), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("proposals: what mutastic wrote, and none with no file or none left; windowFrom", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-mutastic-"));
  const file = join(dir, "proposals.yaml");
  try {
    assert.deepEqual(proposals(file), []);
    // What mutastic 1.5.4 wrote for two proposals: single-quoted, '' for a quote, a tab kept as is.
    writeFileSync(file, PROPOSALS);
    assert.deepEqual(proposals(file), [
      {
        id: "mb9ff1d96",
        at: "add, line 2",
        change: "returns `0` instead",
        code: "a + b",
        reason: 'has "double" quotes, a: colon, a backslash \\\\ and a tab\there',
        kind: "accepted-risk",
      },
      {
        id: "m252cab97",
        at: "add, line 2",
        change: "`+` becomes `-`",
        code: "a + b",
        reason: "lifetimes 'a and ''b'' and unicode ‑ é and → arrow",
        kind: "deprecated",
      },
    ]);
    writeFileSync(file, "proposals:\n");
    assert.deepEqual(proposals(file), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The window stays put, except to keep the chosen one in view: eight at most.
  assert.equal(windowFrom(0, 0, 3), 0);
  assert.equal(windowFrom(0, 9, 30), 2);
  assert.equal(windowFrom(2, 10, 30), 3);
  assert.equal(windowFrom(2, 1, 30), 1);
  assert.equal(windowFrom(10, 3, 30), 3);
});

// What mutastic 1.5.4 wrote to .mutastic/proposals.yaml for two proposals.
const PROPOSALS = [
  "# Ignores proposed and waiting for a person, written by `mutastic ignore --propose`: until",
  "# one is accepted (`mutastic ignore --accept ID`), its mutant still counts as missed.",
  "proposals:",
  "  - id: mb9ff1d96",
  "    at: 'add, line 2'",
  "    change: 'returns `0` instead'",
  "    code: 'a + b'",
  "    reason: 'has \"double\" quotes, a: colon, a backslash \\\\ and a tab\there'",
  "    kind: accepted-risk",
  "  - id: m252cab97",
  "    at: 'add, line 2'",
  "    change: '`+` becomes `-`'",
  "    code: 'a + b'",
  "    reason: 'lifetimes ''a and ''''b'''' and unicode ‑ é and → arrow'",
  "    kind: deprecated",
].join("\n");

const LIB = `pub fn add(a: i32, b: i32) -> i32 {
    a + b
}

pub fn clamp(v: i32, lo: i32, hi: i32) -> i32 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}
`;
const LIB_CHANGED = LIB.replace("        hi\n    } else {", "        hi\n    } else if v == 7 {\n        8\n    } else {");
const TEST = `use demo::add;

#[test]
fn adds() {
    assert_eq!(add(1, 2), 3);
}
`;

// The real gate, with the real mutastic: MUTASTIC points at its binary, and cargo and git are around.
const mutastic = process.env.MUTASTIC;
test(
  "the gate, with the real mutastic",
  { skip: mutastic ? false : "set MUTASTIC to the mutastic binary" },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-mutastic-"));
    const gate = (action: string, session: string) =>
      run(mutastic!, ["gate", action, dir, "--hook=claude"], { cwd: dir, input: JSON.stringify({ session_id: session }) });
    const git = (...args: string[]) => run("git", args, { cwd: dir });
    try {
      // A crate whose tests never reach clamp(), as the first commit.
      await run("cargo", ["init", "--lib", "-q", "--vcs", "none", "--name", "demo"], { cwd: dir });
      writeFileSync(join(dir, "src/lib.rs"), LIB);
      mkdirSync(join(dir, "tests"));
      writeFileSync(join(dir, "tests/it.rs"), TEST);
      await git("init", "-q");
      await git("config", "user.email", "test@example.com");
      await git("config", "user.name", "test");
      await git("add", "-A");
      await git("commit", "-q", "-m", "init");

      const opened = classifyOpen(await gate("open", "t1"));
      assert.equal(opened.kind, "gated");
      assert.match((opened as { note: string }).note, /gated from [0-9a-f]+/);
      // mutastic words the pass differently when the tests ran; the kind is what the gate goes by.
      const passed = parseCheck((await gate("check", "t1")).out);
      assert.equal(passed.kind, "passed");
      assert.match((passed as { text: string }).text, /^mutastic gate: passed/);

      // A line no test reaches: the gate holds, then hands over once nothing changed since.
      writeFileSync(join(dir, "src/lib.rs"), LIB_CHANGED);
      const held = parseCheck((await gate("check", "t1")).out);
      assert.equal(held.kind, "block");
      assert.match((held as { text: string }).text, /mutants on the lines the task changed/);
      // (The "over to you" answer depends on mutastic's own count of send-backs: see the fixture above.)

      await gate("close", "t1");
      assert.deepEqual(parseCheck((await gate("check", "t1")).out), { kind: "none" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
