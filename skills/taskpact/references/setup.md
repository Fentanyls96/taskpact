# Setup

Purpose: get a route working on this machine with the user's consent, one step at a time.

Read this when a route's tool is missing, or when a tool reports a missing permission.

## 1. Get the plan for this machine

```bash
node scripts/doctor.mjs --route browser
```

Add `--json` for a machine-readable plan: `ready` says whether anything is left, `next` is the first step that still needs someone to act, and each step carries `who`, `needsApproval` and, when you can run it, `command`.

The plan lists the steps in order. Each step is marked:

| Mark | Meaning | What you do |
|---|---|---|
| `done` | Already in place | Nothing |
| `agent` | You can run it | Run it, after asking when the step says so |
| `you` | Only the human can do it | Hand it over with the exact text of the step |
| `note` | Worth knowing | Tell the user if it affects the task |

Do the steps in order. A later step often depends on an earlier one.

## 2. Ask once, with everything in it

The first install of a tool is `ask` tier. Put every `agent` step that needs approval into one question. Say for each:

- What will be installed and where it comes from (the repository)
- The exact command
- The size, when the plan gives one
- That it is installed for the whole machine, and how to remove it

Example:

> To operate the web page I need a browser tool that is not installed. With your OK I will run `npm install -g agent-browser` (from vercel-labs/agent-browser, about 20 MB, Apache-2.0). It will use the Chrome already on this machine, so nothing else is downloaded. Remove it later with `npm uninstall -g agent-browser`. Go ahead?

After a yes, record it so the user is not asked again for the same tool:

```bash
node scripts/doctor.mjs --approve agent-browser
```

Installing or upgrading a tool that is already approved is `tell` tier: do it, then say so.

If the user says no, do not install. Fall back to the next route that needs nothing installed, or end in `blocked_on_human`.

## 3. Hand over the steps only the human can do

For a `you` step, give the user the step's text as written: it names the settings page and the app to enable. Then stop.

- In a task file: `handoff --need "<the step>" --resume "<what you do next>"`.
- Never open system settings, click permission dialogs, or type an administrator password yourself.

When the user says it is done, run the plan again. Continue only when the step shows `done`.

## 4. Confirm

Run the plan once more at the end. It prints `Ready` when nothing is left. Then load the tool's card and start the task.

If a step fails twice, stop and report what the command printed. Do not try other install methods on your own.
