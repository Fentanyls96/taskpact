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
subcommands: [install, open, snapshot, click, wait, get, read, close]
---
# agent-browser

A Rust CLI that drives Chrome one shell command at a time; use this card for the `browser` route.

## Install
Run `npm install -g agent-browser`. This is a `tell`-tier action.
Then run `agent-browser install` once to download Chrome for Testing (`tell` tier, a large download).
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

Add `-c` to `snapshot` to drop empty structural nodes.

## Read back
After an action, run `get url` and `get title`, then `snapshot -i` or `read` to confirm the expected page or text is there.
Refs belong to one document. After a navigation, an old ref fails with "is from a document that is no longer loaded" and exit code 1. Take a new snapshot.
A command that fails exits non-zero and prints a line starting with `✗`. Treat that as a failed step.

## Limits
- Without `--executable-path`, the first launch needs `agent-browser install`; that download was not exercised here.
- The browser runs headless in a fresh temporary profile that `close` deletes. Flags such as `--profile`, `--auto-connect` and `--restore` reuse login state; do not use them unless the user asks.
- Clicks fail on hidden, disabled or covered elements, such as an element under a consent banner. Dismiss the cover, snapshot again, retry.
- An idle daemon closes its headless browser after one hour by default (`--idle-timeout` changes it).
- It writes small session files under `~/.agent-browser/`.
