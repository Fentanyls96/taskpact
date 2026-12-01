# Budget

Purpose: stop at the limit, report cleanly, and stop earlier when the task is going in circles.

This is joint 6 of the execution contract in `SKILL.md`. Question 4 of the four questions decides whether you continue.

## The three limits

| Limit | Flag on `init` | Counts |
|---|---|---|
| Steps | `--max-steps` | Each recorded `step` |
| Minutes | `--max-minutes` | Active minutes since `init`. Time spent in `blocked_on_human` or `pending_external` is not counted |
| Cost | `--max-cost` | US dollars of paid calls reported with steps |

## Defaults when the user gave none

Choose limits, state them in the preflight report, and say they are starting points, not measured values. For example:

| Task size | Steps | Minutes | Cost |
|---|---|---|---|
| Small, one app | 30 | 20 | Leave `--max-cost` out; ask the user before any paid call |
| Medium, a few apps or a batch | 50 | 45 | Ask the user if any paid call is involved |
| Long or multi-session | 100 | 120 per session | Ask the user |

Adjust to the task. A batch of 500 items needs a step limit above 500 or one step per chunk.

## At the limit

`task.mjs step` records the step, then exits with code 3 when a limit is reached. When that happens:

1. Stop. Do not start another action, not even a quick one.
2. Report to the user in four parts:
   - Done: what is finished and verified.
   - Left: what remains, from the task file's `next`.
   - Why: which limit ran out and what used it up.
   - Recommendation: one, such as a larger limit, a different route, or a smaller goal.
3. Leave the task open so it can be resumed, or close it as `failed` if the goal is no longer worth pursuing.

## Loop detection

Stop or change route when any of these happens, whatever budget is left:

| Signal | Meaning |
|---|---|
| The same call failed twice | The call is wrong; retrying will not fix it |
| The same screen or state seen three times | You are going in circles |
| No new evidence in five steps | Steps are not moving the task forward |

Then follow the fallback in `routes.md`, or stop and report as above.

## Do not

- Spend budget on retries of the same thing. One corrected retry, then change something.
- Hide a near-miss by squeezing in extra actions before the limit.
- Raise your own limit.

## More budget

Asking for more budget is a normal `ask`. Say how much more, what it will be spent on, and what the evidence so far suggests about the chance of success. Approval covers that one increase.
