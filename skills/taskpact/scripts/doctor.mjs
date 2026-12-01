#!/usr/bin/env node
// Shows what each route needs on this machine, and a step-by-step setup plan for one route.
// Usage (from the skill directory):
//   node scripts/doctor.mjs [--json] [--all]       overview of every route
//   node scripts/doctor.mjs --route <id> [--json]  ordered setup steps for one route
//   node scripts/doctor.mjs --approve <tool>       record that the user approved installing a tool
// A tool counts as installed when its `bin` is on PATH. Nothing here installs or changes anything
// except --approve, which writes ~/.taskpact/approved-tools.json (TASKPACT_HOME overrides the directory).

import { execFile } from "node:child_process";
import { access, constants, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(await readFile(join(root, "registry.json"), "utf8"));
const home = process.env.TASKPACT_HOME || join(homedir(), ".taskpact");
const approvedPath = join(home, "approved-tools.json");

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const showAll = argv.includes("--all");
const valueOf = (flag) => {
  const at = argv.indexOf(flag);
  return at !== -1 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : null;
};

async function onPath(bin) {
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const ext of exts) {
      const candidate = join(dir, bin + ext);
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // not in this directory
      }
    }
  }
  return null;
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readApproved() {
  try {
    const data = JSON.parse(await readFile(approvedPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

async function findChrome() {
  if (process.env.AGENT_BROWSER_EXECUTABLE_PATH && (await exists(process.env.AGENT_BROWSER_EXECUTABLE_PATH))) {
    return process.env.AGENT_BROWSER_EXECUTABLE_PATH;
  }
  const candidates = {
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    win32: [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ],
    linux: [],
  }[process.platform] ?? [];
  for (const path of candidates) if (await exists(path)) return path;
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const found = await onPath(bin);
    if (found) return found;
  }
  return null;
}

// The command an install string starts with, mapped to what must already be on the machine.
const installers = {
  npm: { bin: "npm", get: "Install Node.js 18 or later from https://nodejs.org (it includes npm)." },
  npx: { bin: "npx", get: "Install Node.js 18 or later from https://nodejs.org (it includes npx)." },
  pip: { bin: "pip", alt: "pip3", get: "Install Python 3 from https://www.python.org (it includes pip)." },
  uv: { bin: "uv", get: "Install uv: see https://docs.astral.sh/uv/getting-started/installation/." },
  uvx: { bin: "uvx", get: "Install uv: see https://docs.astral.sh/uv/getting-started/installation/." },
  brew: { bin: "brew", get: "Install Homebrew: see https://brew.sh." },
};

const hostApp = () => process.env.TERM_PROGRAM
  ? `${process.env.TERM_PROGRAM} (the app this command is running in)`
  : "the app that launches your agent (for example Terminal, iTerm, or the agent's desktop app)";

async function planFor(route, tool, approved) {
  const steps = [];
  const add = (who, title, detail, extra = {}) => steps.push({ n: steps.length + 1, who, title, detail, ...extra });

  const binPath = tool.bin ? await onPath(tool.bin) : null;
  const installer = installers[tool.install.trim().split(/\s+/)[0]];

  if (!binPath && installer) {
    const have = (await onPath(installer.bin)) || (installer.alt && (await onPath(installer.alt)));
    if (have) add("done", `${installer.bin} is available`, have);
    else add("you", `Install ${installer.bin} first`, installer.get);
  }

  if (!tool.bin) {
    add("agent", `Set up ${tool.name}`, tool.install, { needsApproval: !approved[tool.name], command: tool.install });
  } else if (binPath) {
    add("done", `${tool.name} is installed`, binPath);
  } else {
    const size = tool.sizeMb ? `, about ${tool.sizeMb} MB` : "";
    add("agent", `Install ${tool.name}`, `${tool.install}  (from ${tool.repo}${size}, license ${tool.license})`, {
      needsApproval: !approved[tool.name],
      command: tool.install,
    });
  }

  if (tool.name === "agent-browser") {
    const chrome = await findChrome();
    if (chrome) {
      add("done", "A Chrome browser is already installed", `Use it without a download: add --executable-path "${chrome}" to the first open command.`);
    } else {
      add("agent", "Download a browser for the tool", "agent-browser install  (downloads Chrome for Testing, a large download)", {
        needsApproval: true,
        command: "agent-browser install",
      });
    }
  }

  if (tool.name === "agent-desktop") {
    if (process.platform !== "darwin") {
      add("note", "Permissions on this platform were not checked", "Run `agent-desktop status` after installing and follow what it reports.");
    } else if (!binPath) {
      add("you", "Grant Accessibility permission after the install",
        `System Settings > Privacy & Security > Accessibility: turn on ${hostApp()}. Then run this command again to confirm.`);
    } else {
      let state = null;
      try {
        const { stdout } = await run(binPath, ["status"], { timeout: 15_000 });
        state = JSON.parse(stdout).data?.permissions ?? null;
      } catch {
        state = null;
      }
      const ax = state?.accessibility?.state;
      if (ax === "granted") add("done", "Accessibility permission is granted", "The tool can read and act on app windows.");
      else add("you", "Grant Accessibility permission",
        `System Settings > Privacy & Security > Accessibility: turn on ${hostApp()}. Current state: ${ax ?? "unknown"}. Run this command again afterwards.`);
      const sr = state?.screen_recording?.state;
      if (sr === "granted") add("done", "Screen Recording permission is granted", "Screenshots are available.");
      else add("note", "Screen Recording permission is off (optional)",
        "Only needed for screenshots. System Settings > Privacy & Security > Screen Recording, same app as above.");
    }
    add("note", "Keep the target window on the current desktop Space",
      "A window on another Space or behind a full-screen app cannot be read. Switch to a regular desktop before the task.");
  }

  if (route.optIn) {
    add("note", "This route is opt-in", "Use it only when the user names it and the account is their own.");
  }
  if (tool.notes) add("note", "From the registry", tool.notes);

  const ready = steps.every((step) => step.who === "done" || step.who === "note");
  // The first step that still needs someone to act, so an agent does not have to scan the list.
  const next = steps.find((step) => step.who === "agent" || step.who === "you") ?? null;
  return { route: route.id, tool: tool.name, card: tool.card ?? null, ready, next, steps };
}

const approveName = valueOf("--approve");
const routeId = valueOf("--route");
const allTools = registry.routes.flatMap((route) => route.tools.map((tool) => ({ route, tool })));

if (argv.includes("--approve")) {
  const match = allTools.find(({ tool }) => tool.name.toLowerCase() === String(approveName).toLowerCase());
  if (!match) {
    console.error(`Unknown tool. Known tools: ${allTools.map(({ tool }) => tool.name).join(", ")}.`);
    process.exit(2);
  }
  const approved = await readApproved();
  approved[match.tool.name] = { at: new Date().toISOString(), install: match.tool.install };
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeFile(approvedPath, `${JSON.stringify(approved, null, 2)}\n`);
  console.log(`Recorded approval for ${match.tool.name}.`);
} else if (argv.includes("--route")) {
  const route = registry.routes.find((entry) => entry.id === routeId);
  if (!route) {
    console.error(`Unknown route. Routes: ${registry.routes.map((entry) => entry.id).join(", ")}.`);
    process.exit(2);
  }
  const tool = route.tools.find((entry) => entry.default && entry.platforms.includes(process.platform));
  if (!tool) {
    const message = route.id === "official"
      ? "This route uses the target software's own API, MCP server or CLI. Nothing to set up here."
      : "No default tool for this route on this platform. Use what the harness provides, or ask the user.";
    console.log(asJson ? JSON.stringify({ route: route.id, tool: null, ready: false, steps: [], message }, null, 2) : message);
  } else {
    const plan = await planFor(route, tool, await readApproved());
    if (asJson) {
      console.log(JSON.stringify({ platform: process.platform, ...plan }, null, 2));
    } else {
      const label = { done: "done ", agent: "agent", you: "you  ", note: "note " };
      console.log(`Setup for route "${plan.route}" with ${plan.tool} on ${process.platform}\n`);
      for (const step of plan.steps) {
        const ask = step.needsApproval ? "  [ask the user before running]" : "";
        console.log(`${step.n}. [${label[step.who]}] ${step.title}${ask}`);
        console.log(`           ${step.detail}`);
      }
      console.log(`\n${plan.ready ? "Ready: nothing left to set up." : "Not ready: do the [agent] and [you] steps in order, then run this again."}`);
      if (plan.card) console.log(`Commands for the tool: ${plan.card}`);
    }
  }
} else {
  const approved = await readApproved();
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
        approved: Boolean(approved[tool.name]),
        card: tool.card ?? null,
        verification: tool.verification ?? "none",
        install: tool.install,
      });
    }
    report.push({ order: route.order, id: route.id, optIn: Boolean(route.optIn), tools });
  }

  if (asJson) {
    console.log(JSON.stringify({ platform: process.platform, node: process.version, routes: report }, null, 2));
  } else {
    console.log(`Platform: ${process.platform}, Node ${process.version}\n`);
    for (const route of report) {
      console.log(`${route.order}. ${route.id}${route.optIn ? " (opt-in)" : ""}`);
      if (route.tools.length === 0) {
        console.log(route.id === "official" ? "   depends on the target software" : "   no default tool yet: use what the harness provides");
      }
      for (const t of route.tools) {
        const label = t.default ? "" : " (alternative)";
        console.log(`   ${t.installed.padEnd(15)} ${t.name}${label}`);
        if (t.card) console.log(`${" ".repeat(19)}card: ${t.card} (${t.verification})`);
        if (t.installed === "missing") console.log(`${" ".repeat(19)}setup steps: node scripts/doctor.mjs --route ${route.id}`);
      }
    }
  }
}
