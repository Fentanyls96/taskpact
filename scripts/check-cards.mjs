#!/usr/bin/env node
// Checks the tool cards under skills/taskpact/references/tools/.
// Usage: node scripts/check-cards.mjs [--static] [--json] [--path <dir>]...
//   --static      skip running the tools; only check the cards against the registry
//   --path <dir>  extra directory to look for tool binaries in (repeatable), e.g. a scratch node_modules/.bin
// Errors (exit 1): a card is malformed, the registry and the card disagree, or an installed
// tool's help output no longer contains a subcommand the card uses.
// Warnings (exit 0): the tool is not installed here, or the card was verified at an older version.

import { execFile } from "node:child_process";
import { access, constants, readFile, readdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const skillDir = join(root, "skills", "taskpact");
const cardsDir = join(skillDir, "references", "tools");

const argv = process.argv.slice(2);
const isStatic = argv.includes("--static");
const asJson = argv.includes("--json");
const extraPaths = argv.flatMap((arg, i) => (arg === "--path" && argv[i + 1] ? [argv[i + 1]] : []));
const searchPath = [...extraPaths, ...(process.env.PATH ?? "").split(delimiter)];

const requiredKeys = ["tool", "route", "repo", "verifiedVersion", "verifiedOn", "verification", "bin", "install", "help", "subcommands"];

export function parseCard(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split("\n")) {
    const at = line.indexOf(":");
    if (at === -1) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    meta[key] = /^\[.*\]$/.test(value)
      ? value.slice(1, -1).split(",").map((item) => item.trim()).filter(Boolean)
      : value;
  }
  return meta;
}

async function findBin(bin) {
  for (const dir of searchPath) {
    if (!dir) continue;
    const candidate = join(dir, bin);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

const normalize = (version) => String(version ?? "").replace(/^v/, "");

async function checkCard(file, registryTools) {
  const result = { card: file, errors: [], warnings: [] };
  const meta = parseCard(await readFile(join(cardsDir, file), "utf8"));
  if (!meta) {
    result.errors.push("no frontmatter block");
    return result;
  }
  for (const key of requiredKeys) {
    if (meta[key] === undefined || meta[key] === "") result.errors.push(`missing "${key}"`);
  }
  if (result.errors.length) return result;
  result.tool = meta.tool;
  if (!["end-to-end", "help-only"].includes(meta.verification)) result.errors.push(`verification must be end-to-end or help-only`);
  if (!Array.isArray(meta.subcommands) || meta.subcommands.length === 0) result.errors.push("subcommands must be a non-empty list");

  const entry = registryTools.find((tool) => tool.card === `references/tools/${file}`);
  if (!entry) {
    result.errors.push("no registry tool points at this card");
  } else {
    if (entry.repo.toLowerCase() !== meta.repo.toLowerCase()) result.errors.push(`repo differs from registry (${entry.repo})`);
    if (entry.verification !== meta.verification) result.errors.push(`verification differs from registry (${entry.verification})`);
    if (entry.bin !== meta.bin) result.errors.push(`bin differs from registry (${entry.bin})`);
    if (entry.pinned && normalize(entry.pinned) !== normalize(meta.verifiedVersion)) {
      result.warnings.push(`card verified at ${meta.verifiedVersion}, registry pins ${entry.pinned}`);
    }
  }

  if (isStatic || result.errors.length) return result;
  const binPath = await findBin(meta.bin);
  if (!binPath) {
    result.warnings.push(`${meta.bin} is not installed here; subcommands not checked`);
    return result;
  }
  const [, ...helpArgs] = meta.help.split(/\s+/);
  let help = "";
  try {
    const { stdout, stderr } = await run(binPath, helpArgs, { timeout: 20_000 });
    help = `${stdout}\n${stderr}`;
  } catch (err) {
    help = `${err.stdout ?? ""}\n${err.stderr ?? ""}`;
    if (!help.trim()) {
      result.errors.push(`could not run "${meta.help}": ${err.message}`);
      return result;
    }
  }
  for (const sub of meta.subcommands) {
    if (!new RegExp(`(^|[^A-Za-z0-9-])${sub.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9-]|$)`, "m").test(help)) {
      result.errors.push(`"${sub}" not found in help output`);
    }
  }
  result.checkedAgainst = binPath;
  return result;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const registry = JSON.parse(await readFile(join(skillDir, "registry.json"), "utf8"));
  const registryTools = registry.routes.flatMap((route) => route.tools);
  const files = (await readdir(cardsDir)).filter((name) => name.endsWith(".md")).sort();
  const results = await Promise.all(files.map((file) => checkCard(file, registryTools)));

  for (const tool of registryTools) {
    if (tool.card && !files.includes(tool.card.replace("references/tools/", ""))) {
      results.push({ card: tool.card, errors: ["registry points at a card that does not exist"], warnings: [] });
    }
    if (tool.default && !tool.card) {
      results.push({ card: `(${tool.name})`, errors: ["default tool has no card"], warnings: [] });
    }
  }

  const failed = results.filter((r) => r.errors.length > 0);
  if (asJson) {
    console.log(JSON.stringify({ results }, null, 2));
  } else {
    for (const r of results) {
      const mark = r.errors.length ? "x" : r.warnings.length ? "!" : " ";
      console.log(`${mark} ${r.card}`);
      for (const e of r.errors) console.log(`    error: ${e}`);
      for (const w of r.warnings) console.log(`    warning: ${w}`);
    }
    console.log(`\n${results.length - failed.length} of ${results.length} cards pass.`);
  }
  if (failed.length) process.exit(1);
}
