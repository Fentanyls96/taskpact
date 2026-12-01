# Routes

Purpose: choose how to reach the target software, and how to fall back when that way fails.

This is joint 2 of the execution contract in `SKILL.md`. The route id goes into `--route` on every `step`.

## The ladder

Go down in this order. Stop at the first route that can do the task.

| # | Route id | Reach the software through | Use when |
|---|---|---|---|
| 1 | `official` | Official API, MCP server or vendor CLI | The vendor provides one that covers the task |
| 2 | `cli-harness` | A generated CLI for open-source desktop software | The app is open source and the task is repeated or batched |
| 3 | `browser` | DOM and accessibility snapshot of a web page | The task happens on a web page |
| 4 | `desktop-ax` | The OS accessibility tree of a native app | The app exposes its controls to the accessibility API |
| 5 | `mobile` | A phone or tablet, real or simulated | The task exists only in a mobile app |
| 6 | `vision` | Screenshots and pixel coordinates | Nothing above can see the control |
| 7 | `session-reuse` | Unofficial site commands through the user's own logged-in browser | Only when the user names this route and the account is their own |

A plain HTTP request to a public URL or API counts as `official`.

Route 7 is opt-in. Never choose it on your own, and never use it on an account that is not the user's.

## Choosing

1. Check the run log (`~/.taskpact/runs.jsonl`) for an earlier `verified` run whose `app` field matches this task's target (set it with `init --app`). Start from the first route in its `routes` list. Skip routes in its `fellBackFrom` list unless something has changed.
2. Prefer a tool the harness already provides over installing one. The first install of a tool is `ask` tier; see `setup.md`.
3. If the harness provides nothing for the route, use the route's default tool below. Load its card only when you need it: the card has the install command and the few commands for the look, act, read-back loop. Run `node scripts/doctor.mjs` from this skill's directory to see what is installed, and `node scripts/doctor.mjs --route <id>` for the setup steps on this machine. Do not install a tool that is not in `registry.json` without asking.

| Route | Default tool | Card | Card verified |
|---|---|---|---|
| `cli-harness` | cli-hub (CLI-Anything) | `references/tools/cli-hub.md` | help output only |
| `browser` | agent-browser | `references/tools/agent-browser.md` | full loop |
| `desktop-ax` | agent-desktop | `references/tools/agent-desktop.md` | full loop |
| `session-reuse` | OpenCLI | `references/tools/opencli.md` | help output only |

`official` depends on the target software. `mobile` and `vision` have no card yet: use what the harness provides, or ask.

## What counts as failure

A route has failed for this task when any of these happens:

- The tool is not installed and cannot be installed within the rules above.
- The control you need is absent from the snapshot or accessibility tree.
- The command exits non-zero.
- Verification of the step failed twice (see `verification.md`).

A slow page or a dialog you have not dismissed yet is not a route failure. Handle it and continue.

## Falling back

1. On the first failure, retry once with a corrected call: fix the selector, argument or wait. Never resend the identical call.
2. If the retry fails, drop exactly one rung. Say so in one line, for example: "browser route could not find the Export button; switching to desktop-ax."
3. Record the failure and the switch:

```bash
node scripts/task.mjs step <id> --action "click Export in web app" --route browser --tier do --result failed --next "Open the desktop app and export via its File menu"
node scripts/task.mjs step <id> --action "export via File menu" --route desktop-ax --tier do --result ok --evidence "report.pdf, 212 KB" --next "Verify page count"
```

4. Skip a rung only when it plainly cannot apply (no mobile app exists, the app is not open source). Say which rungs you skipped and why.
5. If every applicable route has failed, close as `failed` with the reason and what state was left behind.

## Do not

- Loop on the same failing call. Two identical failures end that call.
- Jump straight to `vision` because it seems universal. It is the most fragile route and the hardest to verify.
- Switch routes in the middle of an `ask`-tier action without first checking whether the action already happened.
