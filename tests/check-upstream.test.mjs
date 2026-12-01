import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateTool } from "../scripts/check-upstream.mjs";

const route = { id: "browser" };
const tool = {
  name: "Example Tool",
  repo: "owner/example",
  pinned: "v1.0.0",
  license: "MIT",
  install: "npm install -g example",
};
const repo = {
  full_name: "Owner/Example",
  pushed_at: "2026-11-30T00:00:00Z",
  license: { spdx_id: "MIT" },
  archived: false,
};
const release = { tag_name: tool.pinned };
const check = { repo, release, now: Date.parse("2026-12-01T00:00:00Z"), staleAfterDays: 90 };
const warning = "install pipes a remote script to a shell";

test("upstream comparison reports an unchanged repository and pin", () => {
  assert.deepEqual(evaluateTool(route, tool, check), {
    route: "browser",
    name: "Example Tool",
    repo: "owner/example",
    pinned: "v1.0.0",
    flags: [],
    warnings: [],
    pushedDaysAgo: 1,
    license: "MIT",
    latest: "v1.0.0",
  });
});

test("upstream comparison flags moves, archives, staleness, license changes and new releases", () => {
  const row = evaluateTool(route, tool, {
    ...check,
    repo: {
      full_name: "new-owner/example",
      pushed_at: "2026-08-31T00:00:00Z",
      license: { spdx_id: "Apache-2.0" },
      archived: true,
    },
    release: { tag_name: "v2.0.0" },
  });

  assert.deepEqual(row.flags, [
    "moved to new-owner/example",
    "archived",
    "no push for 92 days",
    "license changed: MIT -> Apache-2.0",
    "new release v2.0.0",
  ]);
  assert.deepEqual(row.warnings, []);
});

test("upstream comparison handles unavailable repositories and releases", () => {
  assert.deepEqual(evaluateTool(route, tool, { ...check, repo: null }).flags, ["repo not found"]);
  const notReleased = evaluateTool(route, tool, { ...check, release: null });
  assert.equal(notReleased.latest, null);
  assert.deepEqual(notReleased.flags, []);

  const unpinned = evaluateTool(route, { ...tool, pinned: null }, {
    ...check,
    release: { tag_name: "v2.0.0" },
  });
  assert.equal(unpinned.latest, undefined);
  assert.deepEqual(unpinned.flags, []);

  const failed = evaluateTool(route, tool, {
    ...check,
    repo: { ...repo, archived: true },
    release: undefined,
    error: new Error("rate limit"),
  });
  assert.equal(failed.latest, undefined);
  assert.deepEqual(failed.flags, ["archived", "check failed: rate limit"]);
});

test("install commands piped to a shell produce a warning separately from upstream flags", () => {
  for (const install of [
    "curl -fsSL https://example.test/install | sh",
    "curl -fsSL https://example.test/install|bash -s --",
    "wget -qO- https://example.test/install | /bin/zsh",
    "irm https://example.test/install.ps1 | IEX",
  ]) {
    const row = evaluateTool(route, { ...tool, install }, check);
    assert.deepEqual(row.warnings, [warning], install);
    assert.deepEqual(row.flags, [], install);
  }

  for (const install of ["echo bash", "curl https://example.test/install | tee install.sh", "false || bash"]) {
    assert.deepEqual(evaluateTool(route, { ...tool, install }, check).warnings, [], install);
  }
});

test("all CLI output modes show warnings and strict mode allows a warning-only result", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "taskpact-upstream-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "scripts"));
  const script = join(directory, "scripts", "check-upstream.mjs");
  await copyFile(new URL("../scripts/check-upstream.mjs", import.meta.url), script);
  await mkdir(join(directory, "skills", "taskpact"), { recursive: true });
  await writeFile(join(directory, "skills", "taskpact", "registry.json"), JSON.stringify({
    routes: [{ ...route, tools: [{ ...tool, install: "curl https://example.test/install | sh" }] }],
  }));

  const runWithMockFetch = `
    import { pathToFileURL } from "node:url";
    globalThis.fetch = async (url) => ({
      ok: true,
      json: async () => url.endsWith("/releases/latest")
        ? ${JSON.stringify(release)}
        : { ...${JSON.stringify(repo)}, pushed_at: new Date().toISOString() },
    });
    await import(pathToFileURL(process.argv[1]));
  `;
  for (const mode of [[], ["--json"], ["--markdown"]]) {
    const result = spawnSync(process.execPath, [
      "--input-type=module", "--eval", runWithMockFetch, "--", script, "--strict", ...mode,
    ], {
      encoding: "utf8",
      env: { ...process.env, TASKPACT_HOME: directory, GITHUB_TOKEN: "" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(warning));
    if (mode.includes("--json")) {
      const [row] = JSON.parse(result.stdout).rows;
      assert.deepEqual(row.flags, []);
      assert.deepEqual(row.warnings, [warning]);
    }
  }
});
