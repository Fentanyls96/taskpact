# Checkpoint

Purpose: keep the task file current so another session or agent can continue without you.

This is joint 5 of the execution contract in `SKILL.md`, which also says when a task file is needed: an `ask`-tier action, more than about ten steps, or any chance of continuing in another session.

For a small task that needs no task file, record it at the end with one `log` call (see `SKILL.md`).

## When to record

| Moment | Command |
|---|---|
| Before the first action | `init` (see `preflight.md`) |
| After every side-effect action | `step` with `--result`, `--evidence` where available, and `--next` |
| After every route change | `step` with `--result failed` for the old route, then the new route's step |
| Waiting on the human | `handoff` |
| Waiting on an external result | `pending` |
| End | `close` |

Read-only actions do not need a step each. Record them when they produced evidence the next step depends on.

Every `step` gets `--next`. A step without `--next` leaves the next agent guessing.

## Writing `--next`

Write it for an agent that has never seen this task. One sentence: the action, the place, and any value it needs that is not secret.

| Good | Not good |
|---|---|
| `Open Reports > Q3 in the vendor web app and click Export PDF` | `continue` |
| `Run npm test in apps/web; fix failures in src/billing only` | `fix tests` |
| `Rename files 101-200 in ~/Photos/2026 using mapping.csv` | `do the rest` |
| `Ask the user to approve sending the PDF to the finance list` | `send it` |

## Resuming

1. Run `node scripts/task.mjs status` to list open tasks.
2. Run `node scripts/task.mjs resume <id>` and read the whole file.
3. Trust the file over your memory or the conversation summary.
4. Re-verify the last recorded step through a read. The world may have changed since: a session expired, a file was moved, the human acted.
5. Do not redo steps recorded `ok`. Start from `next`.
6. If the task was `blocked_on_human`, confirm the human step is actually done before continuing (see `risk-and-handoff.md`).

## Stopping midway

When you stop before the goal, record what you left behind so it can be finished or cleaned up:

- Half-written or temporary files, with paths.
- Drafts created but not sent.
- Open sessions, running processes, locks.
- Which items in a batch are done and which are not.

Put this in the last step's `--evidence` and `--next`, or in the `close` evidence if you close as `failed`.

## Never record

Passwords, tokens, API keys, one-time codes, account names, email addresses, message bodies, or any personal data. Describe instead: "signed-in account", "the finance list", "the draft". The task file and run log are plain text on disk.

## More than one agent

One writer per task file at a time. A second agent picking up a task must:

1. Make sure the first agent has stopped (the user says so, or `next` is a handoff to it).
2. Run `resume <id>`, re-verify the last step, then record its own work with `step`.

Two agents that need to work in parallel should each have their own task file.
