#!/usr/bin/env node
// Shows, for each route, the default tool, whether it is installed here, and its card.
// Usage (from the skill directory): node scripts/doctor.mjs [--json] [--all]
//   --all  also list the non-default tools in the registry
// A tool counts as installed when its `bin` is on PATH. Tools without a `bin`
// (MCP servers, libraries) are listed as "check manually".

import { access, constants, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { delimiter, dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(await readFile(join(root, "registry.json"), "utf8"));
const asJson = process.argv.includes("--json");
const showAll = process.argv.includes("--all");

async function onPath(bin) {
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const ext of exts) {
      try {
        await access(join(dir, bin + ext), constants.X_OK);
        return true;
      } catch {
        // not in this directory
      }
    }
  }
  return false;
}

const report = [];
for (const route of [...registry.routes].sort((a, b) => a.order - b.order)) {
  const tools = [];
  for (const tool of route.tools) {
    if (!tool.platforms.includes(process.platform)) continue;
    if (!tool.default && !showAll) continue;
    let installed = "check manually";
    if (tool.bin) installed = (await onPath(tool.bin)) ? "installed" : "missing";
    tools.push({
      name: tool.name,
      default: Boolean(tool.default),
      installed,
      card: tool.card ?? null,
      verification: tool.verification ?? "none",
      install: tool.install,
    });
  }
  report.push({ order: route.order, id: route.id, optIn: Boolean(route.optIn), tools });
}

if (asJson) {
  console.log(JSON.stringify({ platform: process.platform, routes: report }, null, 2));
} else {
  console.log(`Platform: ${process.platform}\n`);
  for (const route of report) {
    console.log(`${route.order}. ${route.id}${route.optIn ? " (opt-in)" : ""}`);
    if (route.tools.length === 0) {
      console.log(route.id === "official" ? "   depends on the target software" : "   no default tool yet: use what the harness provides");
    }
    for (const t of route.tools) {
      const label = t.default ? "" : " (alternative)";
      console.log(`   ${t.installed.padEnd(15)} ${t.name}${label}`);
      if (t.card) console.log(`${" ".repeat(19)}card: ${t.card} (${t.verification})`);
      if (t.installed === "missing") console.log(`${" ".repeat(19)}install: ${t.install}`);
    }
  }
}
