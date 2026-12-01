#!/usr/bin/env node
// Compares every tool in registry.json with its upstream GitHub repository.
// Usage: node scripts/check-upstream.mjs [--json] [--markdown] [--strict] [--write]
//   --strict  exit 1 when any tool has flags (for CI)
//   --write   after you have reviewed the changes, set pinned versions to the latest release
// Set GITHUB_TOKEN to raise the API rate limit. No dependencies; needs Node 18+.

import { randomUUID } from "node:crypto";
import { readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const root = join(dirname(scriptPath), "..");
const registryPath = join(root, "skills", "taskpact", "registry.json");

async function gh(path, headers) {
  const res = await fetch(`https://api.github.com/${path}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
  return res.json();
}

// Match a single pipe followed by a shell name or path, including shell arguments.
const shellPipe = /(?:^|[^|\\])\|(?!\|)&?\s*(?:[\w./-]+\/)?(?:sh|bash|zsh|iex)(?=$|[\s;&|<>])/i;

export function evaluateTool(route, tool, { repo, release, error, now, staleAfterDays }) {
  const row = {
    route: route.id,
    name: tool.name,
    repo: tool.repo,
    pinned: tool.pinned,
    flags: [],
    warnings: [],
  };
  if (shellPipe.test(tool.install)) {
    row.warnings.push("install pipes a remote script to a shell");
  }

  if (repo === null) row.flags.push("repo not found");
  if (repo) {
    row.pushedDaysAgo = Math.floor((now - Date.parse(repo.pushed_at)) / 86_400_000);
    row.license = repo.license?.spdx_id ?? null;
    if (typeof repo.full_name !== "string") {
      row.flags.push("check failed: repository response has no full_name");
      return row;
    }
    if (repo.full_name.toLowerCase() !== tool.repo.toLowerCase()) {
      row.flags.push(`moved to ${repo.full_name}`);
    }
    if (repo.archived) row.flags.push("archived");
    if (row.pushedDaysAgo > staleAfterDays) row.flags.push(`no push for ${row.pushedDaysAgo} days`);
    if (tool.license && row.license && tool.license !== row.license) {
      row.flags.push(`license changed: ${tool.license} -> ${row.license}`);
    }
    if (tool.pinned !== null && release !== undefined) {
      row.latest = release?.tag_name ?? null;
      if (row.latest && row.latest !== tool.pinned) row.flags.push(`new release ${row.latest}`);
    }
  }
  if (error) row.flags.push(`check failed: ${error.message}`);
  return row;
}

async function checkTool(route, tool, staleAfterDays, headers) {
  const data = { staleAfterDays };
  try {
    data.repo = await gh(`repos/${tool.repo}`, headers);
    if (data.repo && tool.pinned !== null) {
      data.release = await gh(`repos/${tool.repo}/releases/latest`, headers);
    }
  } catch (err) {
    data.error = err;
  }
  return evaluateTool(route, tool, { ...data, now: Date.now() });
}

async function updatePins(registry, rows) {
  for (const route of registry.routes) {
    for (const tool of route.tools) {
      const row = rows.find((r) => r.repo === tool.repo && r.name === tool.name);
      if (tool.pinned !== null && row?.latest) tool.pinned = row.latest;
    }
  }
  registry.checked = new Date().toISOString().slice(0, 10);
  const temporaryPath = `${registryPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(registry, null, 2)}\n`);
    await rename(temporaryPath, registryPath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "taskpact-upstream-check",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const registry = JSON.parse(await readFile(registryPath, "utf8"));
  const jobs = registry.routes.flatMap((route) =>
    route.tools.map((tool) => checkTool(route, tool, registry.staleAfterDays ?? 90, headers)),
  );
  const rows = await Promise.all(jobs);
  const attention = rows.filter((r) => r.flags.length > 0);

  if (args.has("--write")) await updatePins(registry, rows);

  if (args.has("--json")) {
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), rows }, null, 2));
  } else if (args.has("--markdown")) {
    console.log("| Route | Tool | Pinned | Latest | Last push | Needs attention | Warnings |");
    console.log("|---|---|---|---|---|---|---|");
    for (const r of rows) {
      const push = r.pushedDaysAgo === undefined ? "?" : `${r.pushedDaysAgo}d ago`;
      console.log(
        `| ${r.route} | [${r.name}](https://github.com/${r.repo}) | ${r.pinned ?? "-"} | ${r.latest ?? "-"} | ${push} | ${r.flags.join("; ") || "-"} | ${r.warnings.join("; ") || "-"} |`,
      );
    }
  } else {
    for (const r of rows) {
      const push = r.pushedDaysAgo === undefined ? "?" : `${r.pushedDaysAgo}d`;
      const mark = r.flags.length ? "!" : " ";
      const warnings = r.warnings.length ? `  Warning: ${r.warnings.join("; ")}` : "";
      const pinned = String(r.pinned ?? "-").padEnd(10);
      console.log(
        `${mark} ${r.route.padEnd(14)} ${r.name.padEnd(16)} pinned ${pinned} push ${push.padEnd(5)} ${r.flags.join("; ")}${warnings}`,
      );
    }
    console.log(`\n${attention.length} of ${rows.length} tools need attention.`);
  }

  if (args.has("--strict") && attention.length > 0) process.exitCode = 1;
}

const entryPath = process.argv[1] && await realpath(process.argv[1]).catch(() => null);
if (entryPath === scriptPath) await main();
