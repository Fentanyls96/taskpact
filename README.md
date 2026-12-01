# Taskpact

[中文说明](README.zh-CN.md)

One skill that gives an AI agent an execution contract for tasks that change things outside the conversation: operating an app or a web page, publishing, sending, deploying, long multi-step jobs.

Models and tools keep getting better at seeing screens and taking actions. What does not improve on its own is what happens between the steps: whether the task could ever succeed, who must approve what, how success is proven, and how the work survives a new session. taskpact covers those joints. It has no automation engine of its own.

## What the agent gets

| Joint | Rule |
|---|---|
| Preflight | Say what could stop the task before the first action |
| Route | Reach the software by the cheapest reliable route, fall back one step at a time |
| Risk and handoff | Four tiers (`do`, `tell`, `ask`, `never`); hand over to the human cleanly and resume cleanly |
| Verification | Prove the outcome through a different channel than the one that acted |
| Checkpoint | A task file another session or agent can continue from |
| Budget | Stop at the step, time or cost limit and report |

Every task ends in one of five states: `verified`, `unverified`, `pending_external`, `blocked_on_human`, `failed`.

## Install

Installing the skill gives the agent the contract. It does not give the agent new abilities: operating software still needs a tool for that route, either one the harness already has or one installed on demand.

| Part | Also needs | Who sets it up |
|---|---|---|
| The contract: tiers, verification, end states, task file, run log | Node 18+ | Done when the skill is installed |
| Web pages | The harness's own browser tool, or agent-browser (about 20 MB) with a Chrome | The agent, after asking |
| Native desktop apps | agent-desktop (about 32 MB); on macOS the Accessibility permission | The agent installs; only you can grant the permission |
| Open-source desktop software by CLI | Python, cli-hub, and the target software | The agent installs the tool |
| Harness-level enforcement | The setup under `enforce/` | You |

The agent does not guess. `node skills/taskpact/scripts/doctor.mjs --route <id>` checks this machine and prints the steps in order, each marked as done, for the agent, or for you. The agent asks before the first install of any tool and hands over the steps only you can do.

```bash
npx skills add <owner>/taskpact --skill taskpact
```

Or copy `skills/taskpact/` into your harness's skills directory, for example `~/.claude/skills/taskpact/`. Requires Node 18 or later; no dependencies.

See what is available on your machine:

```bash
node skills/taskpact/scripts/doctor.mjs
```

## Layout

| Path | Purpose |
|---|---|
| `skills/taskpact/SKILL.md` | The contract, one page |
| `skills/taskpact/references/` | One card per joint, loaded when the agent reaches it |
| `skills/taskpact/references/tools/` | One card per default tool: install command and the few commands for look, act, read back |
| `skills/taskpact/scripts/task.mjs` | Task file CLI: refuses `verified` without evidence, refuses a repeated idempotency key, stops at the budget |
| `skills/taskpact/registry.json` | Routes and upstream tools with pinned versions |
| `enforce/` | Per-harness setup that makes the harness itself enforce what it can: Claude Code, Codex, Hermes |
| `spec/` | JSON Schemas for the task file and the run log |
| `scripts/` | Maintainer checks: upstream changes, card validity |

## What is and is not verified

| Part | Status |
|---|---|
| Task CLI, upstream check, card check, Claude Code guard | Covered by `npm test` |
| agent-browser card | 26 operations run on public practice pages, each read back |
| agent-desktop card | Full loop run on a native app |
| cli-hub, OpenCLI cards | Checked against help output only |
| Claude Code guard | Tested by piping hook input to the script; not yet run inside a live session |
| Codex and Hermes configuration | Written from official docs and local help output; not yet run |

## Rules are advice; enforcement is the harness's job

A `SKILL.md` tells the model what to do. It cannot stop the model. `enforce/` holds the setup that makes each harness block or prompt on its own. No harness can enforce everything: clicking "Send" in a GUI, typing a password by hand, and treating page text as data all remain advice. Each guide lists what stays unenforced.

## Scope

No anti-detection browsers, CAPTCHA solvers or multi-account tooling. The `session-reuse` route (unofficial site commands through your own logged-in browser) is off by default.

## Maintaining

```bash
npm test
```

```bash
node scripts/check-upstream.mjs
```

```bash
node scripts/check-cards.mjs
```

A weekly workflow runs these and opens an issue when an upstream tool has a new release, stalls, is archived or changes license. After reading the upstream changelog, re-verify the affected card, then run `node scripts/check-upstream.mjs --write` to move the pins.

To propose a tool, add it to `registry.json` with its license and the install command copied from its own README. A tool becomes a route's default only with a card whose commands were actually run.
