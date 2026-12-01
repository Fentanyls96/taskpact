# Preflight

Purpose: before the first action, find out whether the task can succeed and what will stop it.

Run this once, after you understand the goal and before you touch the target software. It is joint 1 of the execution contract in `SKILL.md`.

## Checklist

| Check | What to find out |
|---|---|
| Reachable | Is the target installed or the site up? Is the network available? |
| Signed in | Is the user already signed in to every account the task needs? |
| OS permissions | Does the harness have the permissions the route needs, such as accessibility or screen recording? |
| Human-only steps | Which steps only the human can do: sign-in, 2FA codes, payment, CAPTCHA, anything that needs their legal identity |
| Irreversible steps | Which planned actions are `ask` tier, and which, if any, are `never` |
| Window | For a desktop app: is its window on the current desktop Space and not minimized? A window on another Space or behind a full-screen app cannot be read. Only the human can move it |
| Budget | Steps, minutes and cost the user allows; if none was given, start with 30 steps and 20 minutes and say so |
| Proof | What will count as evidence at the end, and through which channel you will read it |

Check what you can by reading, not by acting: list installed apps, read the current page, run a read-only command. A check is `do` tier.

## Stop before starting

Do not take the first action when any of these is true. Tell the user why in one or two lines and end there.

- A required human-only step has no human available to do it (for example, an unattended run that needs a 2FA code, or an `ask` action nobody has approved and no reversible alternative).
- There is no way to verify the outcome and the task has `ask`-tier actions. Ask the user whether an unverified result is acceptable.
- The task cannot be done without a `never` action. Say which action and that it is not yours to do.
- The target cannot be reached and no route in `routes.md` can reach it.

## Report to the user

Before starting, give a short report, at most five lines:

```
Plan: export Q3 sheet to PDF through the vendor CLI, then check the file.
You will need to: approve the 2FA prompt when the portal asks.
Needs your yes later: emailing the PDF to the finance list.
Limits: 30 steps, 20 minutes.
Proof: PDF opens, 3 pages, totals match the sheet.
```

Leave out lines that do not apply. Do not wait for a reply unless the report contains a question or the plan has an `ask` action the user has not already approved. The user's own request approves an action it names; see `SKILL.md`. In an unattended run, write the report into the task file with `init --note` instead.

## Record it

When the task needs a task file (see `SKILL.md`), put the preflight result into `init`:

```bash
node scripts/task.mjs init --goal "Export the Q3 sheet to PDF and email it to finance" \
  --needs-human "Approve 2FA on the vendor portal" \
  --risk "Email to finance list cannot be recalled" \
  --note "CLI installed; portal session expired" \
  --max-steps 30 --max-minutes 20 --max-cost 0.50
```

- `--needs-human`: one per human-only step known now. Repeat the flag for each.
- `--risk`: one per irreversible or outward-facing action.
- `--note`: facts that affect the route or timing, such as a missing permission.
- `--max-steps`, `--max-minutes`, `--max-cost`: the budget. Cost is in US dollars.

Write steps and risks in general terms. Do not put account names, addresses, passwords or message text in any flag.

## After preflight

Pick the route with `routes.md`. If preflight found a human-only step that comes first, hand off now with `risk-and-handoff.md` instead of starting.
