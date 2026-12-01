import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("../skills/taskpact/scripts/doctor.mjs", import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "taskpact-doctor-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  const home = join(dir, "home");
  spawnSync("mkdir", ["-p", bin, home]);
  const run = (args, { path = bin, code = 0 } = {}) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { PATH: path, TASKPACT_HOME: home, HOME: home },
    });
    assert.equal(result.status, code, result.stdout + result.stderr);
    return result.stdout;
  };
  const fake = (name) => {
    const file = join(bin, name);
    writeFileSync(file, "#!/bin/sh\nexit 0\n");
    chmodSync(file, 0o755);
  };
  return { run, fake, home };
}

test("overview lists every route in order and points at the setup steps", (t) => {
  const { run } = fixture(t);
  const report = JSON.parse(run(["--json"]));
  assert.deepEqual(report.routes.map((route) => route.order), [1, 2, 3, 4, 5, 6, 7]);
  assert.match(run([]), /setup steps: node scripts\/doctor\.mjs --route browser/);
});

test("a route plan asks for the installer first when it is missing", (t) => {
  const { run } = fixture(t);
  const plan = JSON.parse(run(["--route", "browser", "--json"]));
  assert.equal(plan.tool, "agent-browser");
  assert.equal(plan.ready, false);
  assert.equal(plan.steps[0].who, "you");
  assert.match(plan.steps[0].title, /npm/);
  assert.equal(plan.next.n, 1);
  const install = plan.steps.find((step) => step.command === "npm install -g agent-browser");
  assert.equal(install.who, "agent");
  assert.equal(install.needsApproval, true);
  assert.deepEqual(plan.steps.map((step) => step.n), plan.steps.map((_, index) => index + 1));
});

test("an installed tool is marked done and approval is remembered", (t) => {
  const { run, fake, home } = fixture(t);
  fake("npm");
  let plan = JSON.parse(run(["--route", "browser", "--json"]));
  assert.equal(plan.steps[0].who, "done");
  assert.equal(plan.steps.find((step) => step.command === "npm install -g agent-browser").needsApproval, true);

  assert.match(run(["--approve", "agent-browser"]), /Recorded approval for agent-browser/);
  assert.ok(JSON.parse(readFileSync(join(home, "approved-tools.json"), "utf8"))["agent-browser"].at);
  plan = JSON.parse(run(["--route", "browser", "--json"]));
  assert.equal(plan.steps.find((step) => step.command === "npm install -g agent-browser").needsApproval, false);

  fake("agent-browser");
  plan = JSON.parse(run(["--route", "browser", "--json"]));
  assert.ok(plan.steps.some((step) => step.who === "done" && /agent-browser is installed/.test(step.title)));
  assert.ok(!plan.steps.some((step) => step.command === "npm install -g agent-browser"));
});

test("unknown routes and tools exit 2; routes without a default tool explain why", (t) => {
  const { run } = fixture(t);
  run(["--route", "telepathy"], { code: 2 });
  run(["--approve", "nope"], { code: 2 });
  assert.match(run(["--route", "official"]), /Nothing to set up here/);
  assert.match(run(["--route", "vision"]), /No default tool/);
});
