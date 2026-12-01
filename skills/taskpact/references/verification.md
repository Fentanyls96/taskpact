# Verification

Purpose: prove the outcome before you report success, and track outcomes that arrive later.

This is joint 4 of the execution contract in `SKILL.md`. Proof must come through a different channel than the one that acted.

## Patterns by outcome

| Outcome | How to prove it |
|---|---|
| File produced | It exists, is not empty, has the right type by magic bytes or by opening it, and a content spot-check matches intent |
| State changed in an app or service | Read the state back (reload, query, open the settings page) and compare with what you meant to set |
| Message or post sent | Read back the sent item or its record: sent folder, post URL, API record |
| Code change | Run the tests, or a run that exercises the changed path |
| Batch operation | Count the results against the input count, then check a sample in detail |

A different channel means: act through the UI, check through the file system or API; act through the CLI, check by opening the result. A read-only HTTP request to a public URL or API is a valid second channel and needs no route.

## What does not count

- Exit code 0.
- A click that returned without error.
- The absence of an error message.
- Your own memory of having done it.
- The tool's own success message, read through the same channel that acted.

## Evidence text

`--evidence` must be specific enough that someone else could check it, and contain no personal content.

| Good | Not good |
|---|---|
| `out.pdf, 84 KB, starts with %PDF-, 3 pages` | `exported successfully` |
| `settings page reloaded: dark mode = on` | `setting changed` |
| `sent folder shows 1 new item at 14:02 UTC, 1 attachment` | `email sent to <name>` |
| `npm test: 48 passed, 0 failed` | `tests ok` |
| `412 of 412 rows imported; rows 1, 200, 412 match source` | `import done` |

## Results that arrive later

When the outcome depends on a review queue, an async job or a delivery:

```bash
node scripts/task.mjs pending <id> --what "Store review" --check-after 2026-12-03T09:00:00Z --how "Open the submissions page and read the status"
```

The task is then `pending_external`. End the turn. Any later session runs `node scripts/task.mjs due` to list tasks whose check time has passed, then `resume <id>`, checks as `--how` says, and closes the task.

## When you cannot verify

Close as `unverified` and tell the user what you did not check and why:

```bash
node scripts/task.mjs close <id> --status unverified --evidence "upload returned 200; no read access to confirm the file is listed"
```

Do not close as `verified` on a guess. The script refuses `verified` without evidence, but it cannot judge whether the evidence is real.

## Idempotency

Before any write that must not happen twice (send, order, publish, charge):

1. Look for a prior occurrence: the sent folder, order history, the post list, the task file's earlier steps.
2. Pass a stable `--key` built from the task and the item, not from time:

```bash
node scripts/task.mjs step <id> --action "send Q3 PDF to finance" --route official --tier ask --result ok --key q3-pdf-finance --evidence "sent folder: 1 item, 1 attachment" --next "Close the task"
```

`task.mjs` refuses a second step with the same key unless the first one failed. If it refuses, do not retry the action: check whether it already happened.
