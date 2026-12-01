import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../skills/taskpact/scripts/task.mjs", import.meta.url));
const now = "2026-12-01T12:00:00.000Z";

function fixture(t) {
  const stateDir = mkdtempSync(join(tmpdir(), "taskpact-task-test-"));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));

  function run(args, { at = now, code = 0 } = {}) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { ...process.env, TASKPACT_HOME: stateDir, TASKPACT_NOW: at },
      timeout: 15_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, code, `${args.join(" ")}\n${result.stdout}${result.stderr}`);
    if (code === 0) {
      assert.equal(result.stderr, "");
    } else {
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /^[^\r\n]+\r?\n?$/);
    }
    return result.stdout;
  }

  function init(goal, flags = [], options) {
    const output = run(["init", "--goal", goal, ...flags], options);
    assert.match(output, /^\d{8}-[a-z0-9]{6}\r?\n?$/);
    return output.trim();
  }

  function readTaskText(id) {
    return readFileSync(join(stateDir, "tasks", `${id}.json`), "utf8");
  }

  function readTask(id) {
    return JSON.parse(readTaskText(id));
  }

  function readRuns() {
    const lines = readFileSync(join(stateDir, "runs.jsonl"), "utf8").trimEnd().split(/\r?\n/);
    return lines.map((line) => JSON.parse(line));
  }

  return { init, run, readTask, readTaskText, readRuns };
}

function step(id, { action = "Check output", tier = "do", result = "ok" } = {}, ...flags) {
  return ["step", id, "--action", action, "--tier", tier, "--result", result, ...flags];
}

test("init prints only the UTC-dated id and writes the task shape under TASKPACT_HOME", (t) => {
  const { init, run, readTask } = fixture(t);
  const goal = "Export the quarterly sheet";
  const id = init(goal, [
    "--app", "LibreOffice Calc", "--harness", "Test harness",
    "--max-steps", "7", "--max-minutes", "30", "--max-cost", "0.25",
    "--needs-human", "Sign in", "--needs-human", "Approve the export",
    "--risk", "The source sheet may be locked", "--risk", "Sheet names may change",
    "--note", "Quarterly sheet", "--note", "PDF required",
  ], { at: "2026-11-30T21:15:10.125-05:00" });
  assert.match(id, /^20261201-[a-z0-9]{6}$/);
  const expected = {
    schemaVersion: 1,
    id,
    goal,
    app: "LibreOffice Calc",
    harness: "Test harness",
    status: "in_progress",
    createdAt: "2026-12-01T02:15:10.125Z",
    updatedAt: "2026-12-01T02:15:10.125Z",
    budget: { maxSteps: 7, maxMinutes: 30, maxCostUsd: 0.25 },
    spent: { steps: 0, minutes: 0, waitedMinutes: 0, costUsd: 0 },
    preflight: {
      needsHuman: ["Sign in", "Approve the export"],
      risks: ["The source sheet may be locked", "Sheet names may change"],
      notes: ["Quarterly sheet", "PDF required"],
    },
    steps: [],
    handoff: null,
    handoffs: 0,
    pending: null,
    next: null,
    outcome: null,
  };
  assert.deepEqual(readTask(id), expected);
  assert.deepEqual(JSON.parse(run(["show", id])), expected);
  fixture(t).run(["show", id], { code: 2 });
});

test("help describes usage and the test clock, while an unknown command exits 2", (t) => {
  const { run } = fixture(t);
  const help = run(["--help"]);
  assert.match(help, /usage/i);
  assert.match(help, /TASKPACT_NOW/);
  assert.equal(run([]), help);
  run(["unknown-command"], { code: 2 });
});

test("invalid enum values exit 2 without changing the task", (t) => {
  const { init, run, readTaskText } = fixture(t);
  const id = init("Check command validation");
  const before = readTaskText(id);
  const cases = [
    step(id, { tier: "never" }),
    step(id, { result: "verified" }),
    step(id, {}, "--route", "other"),
    ["close", id, "--status", "in_progress"],
  ];
  for (const args of cases) {
    run(args, { code: 2 });
    assert.equal(readTaskText(id), before);
  }
});

test("duplicate keys from ok and skipped steps exit 4 without changing the task", (t) => {
  const { init, run, readTaskText } = fixture(t);
  const id = init("Avoid repeating completed work");
  for (const result of ["ok", "skipped"]) {
    const key = `key-${result}`;
    run(step(id, { result }, "--key", key));
    const before = readTaskText(id);
    run(step(id, {}, "--key", key), { at: "2026-12-01T12:10:00Z", code: 4 });
    assert.equal(readTaskText(id), before);
  }
});

test("a failed step can be retried with the same key", (t) => {
  const { init, run, readTask } = fixture(t);
  const id = init("Retry an export");
  run(step(id, { result: "failed" }, "--key", "export"));
  run(step(id, {}, "--key", "export"));
  assert.deepEqual(readTask(id).steps, [
    { n: 1, at: now, action: "Check output", route: "none", tool: null, tier: "do", result: "failed", evidence: null, key: "export" },
    { n: 2, at: now, action: "Check output", route: "none", tool: null, tier: "do", result: "ok", evidence: null, key: "export" },
  ]);
});

test("reaching the step budget exits 3 after recording the step", (t) => {
  const { init, run, readTask } = fixture(t);
  const id = init("Check the step budget", ["--max-steps", "1"]);
  run(step(id, {}, "--next", "Inspect row totals"), { code: 3 });
  const task = readTask(id);
  assert.equal(task.status, "in_progress");
  assert.equal(task.spent.steps, 1);
  assert.equal(task.steps.length, 1);
  assert.equal(task.next, "Inspect row totals");
});

test("reaching the cost budget exits 3 after recording the reported costs", (t) => {
  const { init, run, readTask } = fixture(t);
  const id = init("Check the cost budget", ["--max-cost", "0.25"]);
  run(step(id, {}, "--cost", "0.125"));
  run(step(id, {}, "--cost", "0.125"), { code: 3 });
  assert.equal(readTask(id).spent.costUsd, 0.25);
  assert.equal(readTask(id).steps.length, 2);
});

test("closed tasks reject step, handoff, pending, and repeated close with exit 2", (t) => {
  const { init, run, readTaskText, readRuns } = fixture(t);
  const id = init("Finish a task");
  const close = ["close", id, "--status", "unverified"];
  run(close);
  const before = readTaskText(id);
  const commands = [
    step(id),
    ["handoff", id, "--need", "Sign in", "--resume", "Open reports"],
    ["pending", id, "--what", "Review", "--check-after", now, "--how", "Check its status"],
    close,
  ];
  for (const command of commands) run(command, { code: 2 });
  assert.equal(readTaskText(id), before);
  assert.equal(readRuns().length, 1);
});

test("step clears the handoff and checks maxMinutes against active whole minutes", (t) => {
  const { init, run, readTask } = fixture(t);
  const id = init("Check time while waiting", ["--max-minutes", "1"]);
  const handoffAt = "2026-12-01T12:00:30.000Z";
  run(["handoff", id, "--need", "Sign in", "--resume", "Open reports"], { at: handoffAt });
  assert.equal(readTask(id).status, "blocked_on_human");
  assert.deepEqual(readTask(id).handoff, { need: "Sign in", resume: "Open reports", at: handoffAt });

  run(step(id), { at: "2026-12-01T12:02:45.250Z" });
  const resumed = readTask(id);
  assert.equal(resumed.status, "in_progress");
  assert.equal(resumed.handoff, null);
  assert.equal(resumed.pending, null);
  assert.equal(resumed.handoffs, 1);
  assert.deepEqual(resumed.spent, { steps: 1, minutes: 0, waitedMinutes: 2, costUsd: 0 });

  run(step(id), { at: "2026-12-01T12:03:30.000Z", code: 3 });
  assert.deepEqual(readTask(id).spent, { steps: 2, minutes: 1, waitedMinutes: 2, costUsd: 0 });
});

test("pending rejects invalid dates and due includes past and current checks", (t) => {
  const { init, run, readTask, readTaskText } = fixture(t);
  const past = init("Past check");
  const current = init("Current check");
  const future = init("Future check");
  const pending = (id, date) => ["pending", id, "--what", "Store review", "--check-after", date, "--how", "Read status"];
  const before = readTaskText(future);
  run(pending(future, "tomorrow"), { code: 2 });
  assert.equal(readTaskText(future), before);
  run(pending(past, "2026-12-01T06:30:00-05:00"));
  run(pending(current, now));
  run(pending(future, "2026-12-01T12:30:00Z"));
  const task = readTask(past);
  assert.equal(task.status, "pending_external");
  assert.deepEqual(task.pending, {
    what: "Store review", checkAfter: "2026-12-01T11:30:00.000Z", how: "Read status", at: now,
  });
  const due = JSON.parse(run(["due", "--json"]));
  assert.deepEqual(new Set(due.map((entry) => entry.id)), new Set([past, current]));
  const plain = run(["due"]);
  assert.ok(plain.includes(past));
  assert.ok(plain.includes(current));
  assert.ok(!plain.includes(future));
});

test("close charges no whole minutes for the completed pending wait", (t) => {
  const { init, run, readTask, readRuns } = fixture(t);
  const id = init("Review a queued result");
  run(["pending", id, "--what", "Store review", "--check-after", "2026-12-01T12:01:30Z", "--how", "Check status"], {
    at: "2026-12-01T12:01:20Z",
  });
  run(["close", id, "--status", "failed", "--note", "Review rejected"], { at: "2026-12-01T12:04:25Z" });
  const task = readTask(id);
  assert.equal(task.status, "failed");
  assert.equal(task.pending, null);
  assert.equal(task.handoff, null);
  assert.deepEqual(task.spent, { steps: 0, minutes: 1, waitedMinutes: 3, costUsd: 0 });
  assert.equal(readRuns()[0].minutes, 1);
});

test("close requires evidence for verified and a note for failed", (t) => {
  const { init, run, readTaskText } = fixture(t);
  const id = init("Require a close record");
  const before = readTaskText(id);
  run(["close", id, "--status", "verified"], { code: 5 });
  run(["close", id, "--status", "failed"], { code: 5 });
  assert.equal(readTaskText(id), before);
});

test("close writes run-log routes, fallback, app, cost, and human asks", (t) => {
  const { init, run, readTask, readRuns } = fixture(t);
  const goal = "Confirm product inventory";
  const id = init(goal, ["--app", "Inventory"]);
  run(step(id, { result: "failed" }, "--route", "browser"));
  run(step(id, { tier: "ask" }, "--route", "vision", "--cost", "0.125"));
  run(step(id, {}, "--route", "official"));
  run(step(id, {}, "--route", "vision"));
  run(step(id, { result: "skipped" }, "--route", "mobile"));
  run(["handoff", id, "--need", "Confirm quantities", "--resume", "Read totals"]);
  run(["handoff", id, "--need", "Approve totals", "--resume", "Confirm quantities"]);
  run(["close", id, "--status", "verified", "--evidence", "Four quantities match", "--note", "Count confirmed"]);
  assert.deepEqual(readTask(id).outcome, {
    status: "verified", evidence: "Four quantities match", note: "Count confirmed", at: now,
  });
  assert.deepEqual(readRuns(), [{
    ts: now,
    id,
    goal,
    app: "Inventory",
    status: "verified",
    routes: ["vision", "official"],
    fellBackFrom: ["browser"],
    steps: 5,
    minutes: 0,
    costUsd: 0.125,
    askedHuman: 3,
    evidence: "Four quantities match",
    note: "Count confirmed",
  }]);
});

test("resume summarizes the app, preflight, latest five steps, handoff, and next action", (t) => {
  const { init, run } = fixture(t);
  const id = init("Check quarter totals", ["--app", "Calc", "--max-steps", "10", "--needs-human", "Approve totals"]);
  run(step(id, { action: "Choose export location" }));
  for (let n = 2; n <= 6; n += 1) {
    run(step(id, { action: `Read total ${n}` }, "--route", "official", "--next", "Check formula results"));
  }
  run(["handoff", id, "--need", "Sign in to reports", "--resume", "Open the totals page"]);
  const summary = run(["resume", id]);
  for (const text of [
    "Check quarter totals", "Calc", "blocked_on_human", "Approve totals", "Sign in to reports",
    "Open the totals page", "Check formula results", "official", "ok",
  ]) assert.ok(summary.includes(text), `resume should show ${text}`);
  assert.match(summary, /budget/i);
  assert.match(summary, /\b4\b/);
  assert.doesNotMatch(summary, /Choose export location/);
  for (let n = 2; n <= 6; n += 1) assert.ok(summary.includes(`Read total ${n}`));
});

test("status lists open tasks newest first", (t) => {
  const { init, run } = fixture(t);
  const earlier = init("Earlier task");
  const later = init("Later task", [], { at: "2026-12-01T12:00:01Z" });
  const closed = init("Closed task", [], { at: "2026-12-01T12:00:02Z" });
  run(["close", closed, "--status", "unverified"], { at: "2026-12-01T12:00:03Z" });
  const active = JSON.parse(run(["status", "--json"]));
  assert.deepEqual(active.map((entry) => entry.id), [later, earlier]);
});

test("log writes one run line without a task file and applies the same evidence rules", (t) => {
  const { run, readRuns } = fixture(t);
  run(["log", "--goal", "Read a page title", "--status", "verified"], { code: 5 });
  run(["log", "--goal", "Read a page title", "--status", "failed"], { code: 5 });
  run(["log", "--goal", "Read a page title", "--status", "verified", "--evidence", "x", "--route", "telepathy"], { code: 2 });
  run(["log", "--goal", "Read a page title", "--status", "verified", "--evidence", "x", "--route", "none"], { code: 2 });
  const id = run([
    "log", "--goal", "Read a page title", "--app", "example.com", "--status", "verified",
    "--route", "browser", "--fell-back-from", "official", "--evidence", "title matches curl", "--steps", "6", "--asked", "0",
  ]).trim();
  assert.match(id, /^20261201-[a-z0-9]{6}$/);
  assert.deepEqual(readRuns(), [{
    ts: now, id, goal: "Read a page title", app: "example.com", status: "verified",
    routes: ["browser"], fellBackFrom: ["official"], steps: 6, minutes: 0, costUsd: 0,
    askedHuman: 0, evidence: "title matches curl", note: null,
  }]);
  run(["status"]);
  assert.equal(run(["status"]).trim(), "No open tasks.");
});

test("log appends to a run log whose older lines have no evidence field", (t) => {
  const { run, readRuns } = fixture(t);
  const id = run(["init", "--goal", "Old style"]).trim();
  run(["close", id, "--status", "unverified"]);
  const dir = process.env.TASKPACT_TEST_DIR;
  const [first] = readRuns();
  assert.equal(first.evidence, null);
  run(["log", "--goal", "New style", "--status", "unverified"]);
  assert.equal(readRuns().length, 2);
});
