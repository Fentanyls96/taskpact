#!/usr/bin/env node

import { randomInt, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const home = process.env.TASKPACT_HOME || join(homedir(), ".taskpact");
const tasksDir = join(home, "tasks");
const runLogPath = join(home, "runs.jsonl");
const idPattern = /^\d{8}-[a-z0-9]{6}$/;
const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
const closed = ["verified", "unverified", "failed"];
const statuses = ["in_progress", "blocked_on_human", "pending_external", ...closed];
const routes = ["official", "cli-harness", "browser", "desktop-ax", "mobile", "vision", "session-reuse", "none"];
const tiers = ["do", "tell", "ask"];
const results = ["ok", "failed", "skipped"];
const waitingFields = new Map([["blocked_on_human", "handoff"], ["pending_external", "pending"]]);

const usage = `Usage: node task.mjs <command>

  init --goal <text> [--app <name>] [--harness <text>]
       [--max-steps N] [--max-minutes N] [--max-cost N]
       [--needs-human <text>]... [--risk <text>]... [--note <text>]...
  step <id> --action <text> --tier do|tell|ask --result ok|failed|skipped
       [--route <route>] [--tool <text>] [--evidence <text>] [--key <text>]
       [--cost N] [--next <text>]
  handoff <id> --need <text> --resume <text>
  pending <id> --what <text> --check-after <ISO date-time> --how <text>
  close <id> --status verified|unverified|failed [--evidence <text>] [--note <text>]
  log --goal <text> --status verified|unverified|failed [--app <name>]
      [--route <route>]... [--fell-back-from <route>]... [--evidence <text>]
      [--note <text>] [--steps N] [--asked N]
      One call for a small task: writes a run-log line and no task file.
  resume <id>
  show <id>
  status [--json]
  due [--json]

Routes: ${routes.join(", ")} (default: none).
State directory: TASKPACT_HOME (default: ~/.taskpact).
Testing aid: TASKPACT_NOW overrides the current time with an ISO date-time.`;

class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function parseTimestamp(value) {
  if (typeof value !== "string") return NaN;
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.exec(value);
  if (!match || match[0] !== value) return NaN;
  const [, year, month, day] = match.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > days[month - 1]) return NaN;
  const at = Date.parse(value);
  const utcYear = new Date(at).getUTCFullYear();
  return utcYear >= 0 && utcYear <= 9999 ? at : NaN;
}

function now() {
  const override = process.env.TASKPACT_NOW;
  if (override === undefined) return new Date();
  const at = parseTimestamp(override);
  if (!Number.isFinite(at)) throw new CliError(2, "TASKPACT_NOW must be an ISO date-time");
  return new Date(at);
}

// These checks mirror the schemas so the installed skill can run on its own.
const string = (value) => typeof value === "string";
const nonEmpty = (value) => string(value) && value.length > 0;
const integer = (value) => Number.isInteger(value) && value >= 0;
const positiveInteger = (value) => integer(value) && value >= 1;
const money = (value) => Number.isFinite(value) && value >= 0;
const timestamp = (value) => Number.isFinite(parseTimestamp(value));
const taskId = (value) => string(value) && value.length === 15 && idPattern.test(value);
const nullable = (check) => (value) => value === null || check(value);
const oneOf = (values) => (value) => values.includes(value);
const array = (check) => (value) => Array.isArray(value) && value.every(check);

function shape(required, optional = {}) {
  return (value) => value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(required).every(([key, check]) => Object.hasOwn(value, key) && check(value[key])) &&
    Object.keys(value).every((key) => Object.hasOwn(required, key) ||
      (Object.hasOwn(optional, key) && optional[key](value[key])));
}

const nullableString = nullable(string);
const closedStatus = oneOf(closed);
const validStep = shape({
  n: positiveInteger,
  at: timestamp,
  action: nonEmpty,
  route: oneOf(routes),
  tool: nullableString,
  tier: oneOf(tiers),
  result: oneOf(results),
  evidence: nullableString,
  key: nullableString,
});

const validTask = shape({
  schemaVersion: (value) => value === 1,
  id: taskId,
  goal: nonEmpty,
  app: nullableString,
  status: oneOf(statuses),
  createdAt: timestamp,
  updatedAt: timestamp,
  budget: shape({
    maxSteps: nullable(positiveInteger),
    maxMinutes: nullable(positiveInteger),
    maxCostUsd: nullable((value) => money(value) && value > 0),
  }),
  spent: shape({ steps: integer, minutes: integer, waitedMinutes: integer, costUsd: money }),
  preflight: shape({ needsHuman: array(string), risks: array(string), notes: array(string) }),
  steps: array(validStep),
  handoff: nullable(shape({ need: nonEmpty, resume: nonEmpty, at: timestamp })),
  handoffs: integer,
  pending: nullable(shape({ what: nonEmpty, checkAfter: timestamp, how: nonEmpty, at: timestamp })),
  next: nullableString,
  outcome: nullable(shape({ status: closedStatus, evidence: nullableString, note: nullableString, at: timestamp })),
}, { harness: nullableString });

const validRun = shape({
  ts: timestamp,
  id: string,
  goal: string,
  app: nullableString,
  status: closedStatus,
  routes: array(string),
  fellBackFrom: array(string),
  steps: integer,
  minutes: integer,
  costUsd: money,
  askedHuman: integer,
  note: nullableString,
}, {
  // Optional so that lines written before this field existed still load.
  evidence: nullableString,
});

function checkTask(task, id) {
  if (!validTask(task) || task.id !== id) throw new Error("Task data does not match the task schema");
}

function checkRun(run) {
  if (!validRun(run)) throw new Error("Run data does not match the run-log schema");
}

function parseFlags(args, { values = [], repeatable = [], switches = [] } = {}) {
  const flags = Object.create(null);
  for (let index = 0; index < args.length; index++) {
    const [option, ...inline] = args[index].split("=");
    const name = option.slice(2);
    if (!option.startsWith("--") || ![...values, ...repeatable, ...switches].includes(name)) {
      throw new CliError(2, `Unexpected argument ${args[index]}`);
    }
    if (Object.hasOwn(flags, name) && !repeatable.includes(name)) {
      throw new CliError(2, `--${name} can only be supplied once`);
    }
    if (switches.includes(name) && inline.length === 0) {
      flags[name] = true;
      continue;
    }
    if (switches.includes(name)) throw new CliError(2, `--${name} does not take a value`);
    const value = inline.length ? inline.join("=") : args[++index];
    if (value === undefined || (!inline.length && value.startsWith("--"))) {
      throw new CliError(2, `--${name} requires a value`);
    }
    if (repeatable.includes(name)) (flags[name] ??= []).push(value);
    else flags[name] = value;
  }
  return flags;
}

function requiredText(flags, name) {
  const text = flags[name];
  if (!text?.trim()) throw new CliError(2, `--${name} requires non-empty text`);
  return text;
}

function enumFlag(flags, name, allowed, fallback) {
  const value = flags[name] ?? fallback;
  if (!allowed.includes(value)) throw new CliError(2, `--${name} must be one of ${allowed.join(", ")}`);
  return value;
}

function numberFlag(flags, name, { minimum, safeInteger = false, exclusive = false }) {
  const text = flags[name];
  if (text === undefined) return null;
  const value = Number(text);
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  if (!decimal.test(text) || !Number.isFinite(value) ||
      (safeInteger && !Number.isSafeInteger(value)) ||
      value < minimum || (exclusive && value === minimum)) {
    const type = safeInteger ? "a safe integer" : "a number";
    throw new CliError(2, `--${name} must be ${type} ${exclusive ? "greater than" : "at least"} ${minimum}`);
  }
  return value;
}

function taskPath(id) {
  if (!taskId(id)) throw new CliError(2, "A valid task id is required");
  return join(tasksDir, `${id}.json`);
}

async function readTask(id) {
  const path = taskPath(id);
  let contents;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw new CliError(2, `Unknown task id ${id}`);
    throw error;
  }
  const task = JSON.parse(contents);
  checkTask(task, id);
  return { task, contents };
}

async function openTask(id) {
  const loaded = await readTask(id);
  if (closed.includes(loaded.task.status)) throw new CliError(2, `Task ${id} is already closed`);
  return loaded;
}

async function atomicWrite(path, content) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, content, { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function writeTask(task) {
  checkTask(task, task.id);
  await atomicWrite(taskPath(task.id), `${JSON.stringify(task, null, 2)}\n`);
}

// Each task has one writer. Closing different tasks can overlap, so lock the shared log
// while replacing it to preserve every line.
async function withRunLogLock(operation) {
  const lock = `${runLogPath}.lock`;
  const deadline = Date.now() + 2_000;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error("Could not acquire the run-log lock");
      await delay(25);
    }
  }
  try {
    await operation();
  } finally {
    await rmdir(lock);
  }
}

async function readRunLog() {
  let contents;
  try {
    contents = await readFile(runLogPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
  if (contents === "") return "";
  const lines = contents.endsWith("\n") ? contents.slice(0, -1) : contents;
  for (const line of lines.split("\n")) checkRun(JSON.parse(line));
  return `${lines}\n`;
}

function waiting(task) {
  return task[waitingFields.get(task.status)] ?? null;
}

function wholeMinutes(start, end) {
  return Math.max(0, Math.floor((end - Date.parse(start)) / 60_000));
}

function activeMinutes(task, at, waitedMinutes = task.spent.waitedMinutes) {
  return Math.max(0, wholeMinutes(task.createdAt, at) - waitedMinutes);
}

function finishWait(task, at) {
  const wait = waiting(task);
  if (wait) task.spent.waitedMinutes += wholeMinutes(wait.at, at);
  task.spent.minutes = activeMinutes(task, at);
  task.handoff = null;
  task.pending = null;
}

const budgetLimits = [
  ["maxSteps", "steps", "--max-steps"],
  ["maxMinutes", "minutes", "--max-minutes"],
  ["maxCostUsd", "costUsd", "--max-cost"],
];

async function init(args) {
  const flags = parseFlags(args, {
    values: ["goal", "app", "harness", "max-steps", "max-minutes", "max-cost"],
    repeatable: ["needs-human", "risk", "note"],
  });
  const at = now().toISOString();
  const task = {
    schemaVersion: 1,
    id: null,
    goal: requiredText(flags, "goal"),
    app: flags.app ?? null,
    harness: flags.harness ?? null,
    status: "in_progress",
    createdAt: at,
    updatedAt: at,
    budget: {
      maxSteps: numberFlag(flags, "max-steps", { minimum: 1, safeInteger: true }),
      maxMinutes: numberFlag(flags, "max-minutes", { minimum: 1, safeInteger: true }),
      maxCostUsd: numberFlag(flags, "max-cost", { minimum: 0, exclusive: true }),
    },
    spent: { steps: 0, minutes: 0, waitedMinutes: 0, costUsd: 0 },
    preflight: { needsHuman: flags["needs-human"] ?? [], risks: flags.risk ?? [], notes: flags.note ?? [] },
    steps: [],
    handoff: null,
    handoffs: 0,
    pending: null,
    next: null,
    outcome: null,
  };
  await mkdir(tasksDir, { recursive: true, mode: 0o700 });
  const date = at.slice(0, 10).replaceAll("-", "");
  const usedIds = new Set(await readdir(tasksDir));
  do {
    const suffix = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    task.id = `${date}-${suffix}`;
  } while (usedIds.has(`${task.id}.json`));
  await writeTask(task);
  console.log(task.id);
}

async function step([id, ...args]) {
  const flags = parseFlags(args, {
    values: ["action", "tier", "result", "route", "tool", "evidence", "key", "cost", "next"],
  });
  const action = requiredText(flags, "action");
  const tier = enumFlag(flags, "tier", tiers);
  const result = enumFlag(flags, "result", results);
  const route = enumFlag(flags, "route", routes, "none");
  const cost = numberFlag(flags, "cost", { minimum: 0 }) ?? 0;
  const { task } = await openTask(id);
  const key = flags.key ?? null;
  if (key !== null && task.steps.some((earlier) => earlier.key === key && earlier.result !== "failed")) {
    throw new CliError(4, "A step with that idempotency key already succeeded or was skipped");
  }
  const at = now();
  finishWait(task, at);
  task.status = "in_progress";
  task.updatedAt = at.toISOString();
  task.spent.steps++;
  task.spent.costUsd += cost;
  task.steps.push({
    n: task.spent.steps, at: task.updatedAt, action, route, tool: flags.tool ?? null,
    tier, result, evidence: flags.evidence ?? null, key,
  });
  if (flags.next !== undefined) task.next = flags.next;
  await writeTask(task);

  const reached = budgetLimits
    .filter(([limit, spent]) => task.budget[limit] !== null && task.spent[spent] >= task.budget[limit])
    .map(([, , flag]) => flag);
  if (reached.length) throw new CliError(3, `Budget reached for ${reached.join(", ")}`);
}

async function wait([id, ...args], status) {
  const field = waitingFields.get(status);
  const values = field === "handoff" ? ["need", "resume"] : ["what", "check-after", "how"];
  const flags = parseFlags(args, { values });
  for (const name of values) requiredText(flags, name);
  const at = now();
  let details;
  if (field === "handoff") {
    details = { need: flags.need, resume: flags.resume, at: at.toISOString() };
  } else {
    const checkAfter = parseTimestamp(flags["check-after"]);
    if (!Number.isFinite(checkAfter)) throw new CliError(2, "--check-after must be an ISO date-time");
    details = { what: flags.what, checkAfter: new Date(checkAfter).toISOString(), how: flags.how, at: at.toISOString() };
  }
  const { task } = await openTask(id);
  if (task.status === status) {
    // Updating the instructions for an existing wait keeps that interval running.
    details.at = task[field].at;
  } else {
    finishWait(task, at);
  }
  task.status = status;
  task.updatedAt = at.toISOString();
  task[field] = details;
  if (field === "handoff") task.handoffs++;
  await writeTask(task);
}

function buildRun(task) {
  const successfulRoutes = new Set();
  const fellBackFrom = new Set();
  let askedHuman = task.handoffs;
  for (const [index, step] of task.steps.entries()) {
    if (step.result === "ok" && step.route !== "none") successfulRoutes.add(step.route);
    if (step.tier === "ask") askedHuman++;
    const following = task.steps[index + 1];
    if (step.result === "failed" && following && following.route !== step.route) fellBackFrom.add(step.route);
  }
  return {
    ts: task.outcome.at,
    id: task.id,
    goal: task.goal,
    app: task.app,
    status: task.status,
    routes: [...successfulRoutes],
    fellBackFrom: [...fellBackFrom],
    steps: task.spent.steps,
    minutes: task.spent.minutes,
    costUsd: task.spent.costUsd,
    askedHuman,
    evidence: task.outcome.evidence,
    note: task.outcome.note,
  };
}

async function close([id, ...args]) {
  const flags = parseFlags(args, { values: ["status", "evidence", "note"] });
  const status = enumFlag(flags, "status", closed);
  const path = taskPath(id);
  await openTask(id);
  await withRunLogLock(async () => {
    const { task, contents } = await openTask(id);
    if (status === "verified" && !flags.evidence?.trim()) {
      throw new CliError(5, "Closing as verified requires --evidence");
    }
    if (status === "failed" && !flags.note?.trim()) throw new CliError(5, "Closing as failed requires --note");

    const at = now();
    finishWait(task, at);
    task.status = status;
    task.updatedAt = at.toISOString();
    task.outcome = { status, evidence: flags.evidence ?? null, note: flags.note ?? null, at: task.updatedAt };
    const run = buildRun(task);
    checkRun(run);
    const log = await readRunLog();
    await writeTask(task);
    try {
      await atomicWrite(runLogPath, `${log}${JSON.stringify(run)}\n`);
    } catch (error) {
      // Restore the validated open task if publishing its log entry fails.
      await atomicWrite(path, contents);
      throw error;
    }
  });
}

async function log(args) {
  const flags = parseFlags(args, {
    values: ["goal", "status", "app", "evidence", "note", "steps", "asked"],
    repeatable: ["route", "fell-back-from"],
  });
  const goal = requiredText(flags, "goal");
  const status = enumFlag(flags, "status", closed);
  const usedRoutes = flags.route ?? [];
  const abandoned = flags["fell-back-from"] ?? [];
  for (const [name, list] of [["route", usedRoutes], ["fell-back-from", abandoned]]) {
    for (const value of list) {
      if (!routes.includes(value) || value === "none") {
        throw new CliError(2, `--${name} must be one of ${routes.filter((route) => route !== "none").join(", ")}`);
      }
    }
  }
  if (status === "verified" && !flags.evidence?.trim()) throw new CliError(5, "Logging as verified requires --evidence");
  if (status === "failed" && !flags.note?.trim()) throw new CliError(5, "Logging as failed requires --note");
  const at = now().toISOString();
  const suffix = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
  const run = {
    ts: at,
    id: `${at.slice(0, 10).replaceAll("-", "")}-${suffix}`,
    goal,
    app: flags.app ?? null,
    status,
    routes: [...new Set(usedRoutes)],
    fellBackFrom: [...new Set(abandoned)],
    steps: numberFlag(flags, "steps", { minimum: 0, safeInteger: true }) ?? 0,
    minutes: 0,
    costUsd: 0,
    askedHuman: numberFlag(flags, "asked", { minimum: 0, safeInteger: true }) ?? 0,
    evidence: flags.evidence ?? null,
    note: flags.note ?? null,
  };
  checkRun(run);
  await mkdir(home, { recursive: true, mode: 0o700 });
  await withRunLogLock(async () => {
    const existing = await readRunLog();
    await atomicWrite(runLogPath, `${existing}${JSON.stringify(run)}\n`);
  });
  console.log(run.id);
}

async function show([id, ...args]) {
  parseFlags(args);
  const { contents } = await readTask(id);
  process.stdout.write(contents);
}

async function resume([id, ...args]) {
  parseFlags(args);
  const { task } = await readTask(id);
  const wait = waiting(task);
  const at = wait ? new Date(wait.at) : now();
  const minutes = closed.includes(task.status) ? task.spent.minutes : activeMinutes(task, at);
  const spent = { ...task.spent, minutes };
  const budget = budgetLimits.map(([limit, name]) => {
    const max = task.budget[limit];
    return `${name}: ${max === null ? "unlimited" : Math.max(0, max - spent[name])}`;
  });
  const lines = [
    `Goal: ${task.goal}`,
    `App: ${task.app ?? "-"}`,
    `Status: ${task.status}`,
    `Budget left: ${budget.join(", ")}`,
    "Preflight needs human:",
    ...task.preflight.needsHuman.map((need) => `  - ${need}`),
    "Last 5 steps:",
    ...task.steps.slice(-5).map((step) => `  ${step.n}. ${step.action} (${step.route}, ${step.result})`),
  ];
  if (task.handoff) lines.push(`Handoff: ${task.handoff.need}`, `Resume: ${task.handoff.resume}`);
  if (task.pending) {
    lines.push(`Pending: ${task.pending.what}`, `Check after: ${task.pending.checkAfter}`, `How: ${task.pending.how}`);
  }
  lines.push(`Next: ${task.next ?? "-"}`);
  console.log(lines.join("\n"));
}

async function list(args, dueOnly) {
  const flags = parseFlags(args, { switches: ["json"] });
  const at = dueOnly ? now() : null;
  let entries;
  try {
    entries = await readdir(tasksDir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    entries = [];
  }
  const ids = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && taskId(entry.name.slice(0, -5)))
    .map((entry) => entry.name.slice(0, -5));
  const tasks = (await Promise.all(ids.map(readTask)))
    .map(({ task }) => task)
    .filter((task) => dueOnly
      ? task.status === "pending_external" && task.pending && Date.parse(task.pending.checkAfter) <= at
      : !closed.includes(task.status))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (flags.json) {
    console.log(JSON.stringify(tasks, null, 2));
    return;
  }
  const lines = tasks.map((task) => {
    const check = dueOnly ? `  check after ${task.pending.checkAfter}  ${task.pending.what}` : "";
    return `${task.id}  ${task.status}  ${task.goal}${check}`;
  });
  console.log(lines.length ? lines.join("\n") : dueOnly ? "No due tasks." : "No open tasks.");
}

async function main([command, ...args]) {
  if (!command || command === "--help") {
    console.log(usage);
    return;
  }
  switch (command) {
    case "init": return init(args);
    case "step": return step(args);
    case "handoff": return wait(args, "blocked_on_human");
    case "pending": return wait(args, "pending_external");
    case "close": return close(args);
    case "log": return log(args);
    case "show": return show(args);
    case "resume": return resume(args);
    case "status": return list(args, false);
    case "due": return list(args, true);
    default: throw new CliError(2, `Unknown command ${command}`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const message = error.message.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  console.error(`${message}.`);
  process.exitCode = error instanceof CliError ? error.code : 1;
}
