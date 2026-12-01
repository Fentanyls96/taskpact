---
tool: agent-desktop
route: desktop-ax
repo: vercel-labs/agent-desktop
verifiedVersion: 1.4.0
verifiedOn: 2026-12-01
verification: end-to-end
bin: agent-desktop
install: npm install -g agent-desktop
help: agent-desktop --help
subcommands: [status, permissions, snapshot, find, click, set-value, get, is, wait]
---
# agent-desktop

A CLI that reads a native app's accessibility tree as JSON with a ref per element and acts on those refs; use this card for the `desktop-ax` route.

## Install
Run `npm install -g agent-desktop` (Homebrew: `brew install agent-desktop`). Ask before the first install; `node scripts/doctor.mjs --route desktop-ax` gives the steps for this machine (see `setup.md`).
Then run `agent-desktop status`. On macOS, `permissions.accessibility.state` must be `granted`, and `screen_recording` must be `granted` for screenshots. The grant goes to the app that launches the CLI (Terminal, iTerm, your agent app). Only the human can grant it: hand off, and ask before running `agent-desktop permissions --guide`, because it opens System Settings. After the grant, confirm with `agent-desktop permissions`.

## Core loop
| Command | Purpose |
|---|---|
| `agent-desktop status` | Check platform, permissions and supported surfaces |
| `agent-desktop snapshot --app "<app>" -i --compact` | Look: interactive elements with refs such as `@s8f3k2p9:e5` |
| `agent-desktop snapshot --app "<app>" --skeleton -i --compact` then `--root <ref>` | Look at a large window: overview first, then drill one container |
| `agent-desktop find --app "<app>" --role button --name "<label>"` | Find matching elements with refs, without the full tree |
| `agent-desktop click <ref> --wait-for "<role>:<text>"` | Act, then return the snapshot that shows the result |
| `agent-desktop set-value <ref> "<text>"` | Replace a field's whole value |
| `agent-desktop get <ref> --property value` | Read one property: text, value, title, bounds, role, states |
| `agent-desktop wait --element <ref> --predicate actionable --timeout 5000` | Wait on a condition instead of sleeping |

Pass refs exactly as printed. Every response is one JSON envelope with `ok` and `data` or `error`.

## Read back
Take a fresh `snapshot` of the affected region, or use a condition `wait` (`--text`, `--element ... --predicate value --value <v>`, `--event window-opened`). `is <ref> --property checked` reports a state. Upstream warns that `get` and `is` can fall back to saved values, so use a fresh snapshot as proof. A field value alone does not prove the app committed or saved a change; for files, check the file on disk.
Before any retry, read `disposition.retry`: repeat only when it is `safe`. `delivered_unverified` and `delivery_uncertain` do not prove nothing happened.

## Limits
- Headless by default. Do not add `--headed` unless the user asked for a visible or physical action; some actions return `POLICY_DENIED` without it. Stop and report instead.
- `STALE_REF` or `AMBIGUOUS_TARGET`: snapshot again and pick a fresh ref. A bare `@eN` is rejected.
- `close-app --force` discards unsaved work; it is `ask`-tier.
- `complete: false` or `truncated` in a snapshot means missing evidence, not absence.
- The target window must be on the current desktop Space. A window on another Space, or behind a full-screen app, fails with `WINDOW_NOT_FOUND` or `ACTION_NOT_SUPPORTED` even though the app is running. Moving it is a step for the human: hand off.
- Observed here: without the Accessibility grant, `snapshot` fails with `PERM_DENIED`. With it, a full loop ran on Calculator: `snapshot -i --compact`, seven `click` calls by ref, and a fresh snapshot that showed the result. `find`, `set-value`, `get`, `is` and `wait` were not exercised.
