import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { parseCard } from "../scripts/check-cards.mjs";

const script = fileURLToPath(new URL("../scripts/check-cards.mjs", import.meta.url));

test("parseCard reads scalar values and inline lists", () => {
  const meta = parseCard("---\ntool: demo\nhelp: demo --help\nsubcommands: [open, close]\n---\n# demo\n");
  assert.equal(meta.tool, "demo");
  assert.equal(meta.help, "demo --help");
  assert.deepEqual(meta.subcommands, ["open", "close"]);
});

test("parseCard returns null without a frontmatter block", () => {
  assert.equal(parseCard("# demo\n"), null);
});

test("every shipped card agrees with the registry", () => {
  const result = spawnSync(process.execPath, [script, "--static", "--json"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { results } = JSON.parse(result.stdout);
  assert.ok(results.length >= 4);
  for (const card of results) assert.deepEqual(card.errors, [], card.card);
});
