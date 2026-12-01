---
tool: agent-browser
route: browser
repo: vercel-labs/agent-browser
verifiedVersion: 0.45.0
verifiedOn: 2026-12-01
verification: end-to-end
bin: agent-browser
install: npm install -g agent-browser
help: agent-browser --help
subcommands: [install, open, snapshot, click, wait, get, read, close, fill, check, uncheck, select, press, hover, drag, scroll, upload, dialog, tab, frame, is, eval, screenshot, pdf, back, forward, reload]
---
# agent-browser

A Rust CLI that drives Chrome one shell command at a time; use this card for the `browser` route.

## Install
Run `npm install -g agent-browser`. Ask before the first install; `node scripts/doctor.mjs --route browser` gives the steps for this machine (see `setup.md`).
Then run `agent-browser install` once to download Chrome for Testing (`ask` tier, a large download).
To skip the download, point it at an installed Chrome: `--executable-path "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` (or `AGENT_BROWSER_EXECUTABLE_PATH`). The flag is needed only on the `open` that launches the browser.

## Core loop
Pass `--session <name>` on every command. The default session is shared with other agents on the machine.

| Command | Purpose |
|---|---|
| `agent-browser --session t1 open <url>` | Launch the browser if needed and load the page |
| `agent-browser --session t1 snapshot -i` | List interactive elements, each with a ref such as `[ref=e1]` |
| `agent-browser --session t1 click @e1` | Act on a ref from the latest snapshot |
| `agent-browser --session t1 wait --load load` | Wait for the page load event after a navigating action |
| `agent-browser --session t1 get url` | Print the current URL (`get title` prints the title) |
| `agent-browser --session t1 read` | Print the visible text of the current page |
| `agent-browser --session t1 close` | Close the browser for this session |

Add `-c` to `snapshot` to drop empty structural nodes. Commands also accept a CSS selector in place of a ref.

Other operations, each run here on practice pages:

| Need | Command |
|---|---|
| Text field | `fill <sel> <text>`; `press <key>` for a key such as `Tab` or `Enter` |
| Checkbox, dropdown | `check <sel>`, `uncheck <sel>`; `select <sel> "<label>" --by label` |
| Pointer | `hover <sel>`; `drag <src> <dst>`; `scroll down <px>` |
| File | `upload <sel> <path>`; `screenshot <path>`; `pdf <path>` |
| Dialogs | `dialog accept [text]` or `dialog dismiss` after the click that opens a confirm or prompt |
| Tabs and frames | `tab list`, `tab t2`; `frame <sel>`, `frame main` |
| History | `back`, `forward`, `reload` |
| State | `is checked|visible|enabled <sel>`; `get value|text|count <sel>`; `eval <js>` |

## Read back
After an action, run `get url` and `get title`, then `snapshot -i` or `read` to confirm the expected page or text is there.
Refs belong to one document. After a navigation, an old ref fails with "is from a document that is no longer loaded" and exit code 1. Take a new snapshot.
A command that fails exits non-zero and prints a line starting with `✗`. Treat that as a failed step. A missing selector and a ref from an earlier page both fail this way; neither acts on the wrong element.
Read state back with a different command than the one that acted: `is` or `get` after `check` or `fill`, `eval` on the DOM when it matters.
After a form submit, `get url` can still print the old URL right after `wait --load load`. Wait for an element of the new page, or read the URL again.
`open` exits 0 on an HTTP error page. When the status matters, read it: `eval "performance.getEntriesByType('navigation')[0].responseStatus"`.

## Limits
- Without `--executable-path`, the first launch needs `agent-browser install`; that download was not exercised here.
- The browser runs headless in a fresh temporary profile that `close` deletes. Flags such as `--profile`, `--auto-connect` and `--restore` reuse login state; do not use them unless the user asks.
- Clicks fail on hidden, disabled or covered elements, such as an element under a consent banner. Dismiss the cover, snapshot again, retry.
- An idle daemon closes its headless browser after one hour by default (`--idle-timeout` changes it).
- It writes small session files under `~/.agent-browser/`.
- A plain `alert()` is accepted automatically; `dialog accept` then reports that no dialog is open. `confirm()` and `prompt()` wait for `dialog accept` or `dialog dismiss`.
