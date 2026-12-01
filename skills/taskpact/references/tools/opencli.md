---
tool: opencli
route: session-reuse
repo: jackwener/OpenCLI
verifiedVersion: 2.0.2
verifiedOn: 2026-12-01
verification: help-only
bin: opencli
install: npm install -g @jackwener/opencli
help: opencli --help
subcommands: [list, skills, doctor, auth]
---
# OpenCLI

This route is opt-in: use it only when the user names it and the account is their own. OpenCLI runs site commands through the user's logged-in Chrome using unofficial site interfaces that the site can change or restrict without notice. Every command that writes (post, send, like, follow, buy) is `ask`-tier.

## Install
Run `npm install -g @jackwener/opencli` (Node.js >= 20.18.1). Ask before the first install; `node scripts/doctor.mjs --route session-reuse` gives the steps for this machine (see `setup.md`).
OpenCLI also needs its Browser Bridge extension in Chrome (Chrome Web Store, or "Load unpacked" from a release zip). Installing an extension and logging in to the site are handoffs: only the human does them. Then run `opencli doctor` to check the bridge.

## Core loop
| Command | Purpose |
|---|---|
| `opencli list <query>` | Find commands by name or description; each result has `access: read` or `write` |
| `opencli list --site <site> --limit 20` | List one site's commands; continue with `--offset <nextOffset>` |
| `opencli <site> --help` | Show a site's commands, each tagged `[read]` or `[write]` |
| `opencli <site> <command> --help` | Show args, then `Access`, `Browser` and `Domain` for that command |
| `opencli <site> <command> [args]` | Run it; output defaults to JSON `{ok,data}` |
| `opencli doctor` | Diagnose the browser bridge when a command exits 69 |
| `opencli skills read opencli-usage -f plain` | Read the bundled usage guide when this card is not enough |

Read command pattern: `opencli list --site <site>`, pick a command whose `access` is `read`, run `opencli <site> <command> --help`, then run it with `-f json`.
Before any command, read its `Access:` line. Treat `write` as `ask`-tier, whatever its name suggests.

## Read back
After a write, run a separate `read` command for the same site that shows the changed item, and compare. Upstream says an unknown write outcome requires inspecting state before repeating the action. Never rerun a write to check it.

## Limits
- Failures exit non-zero with `{ok:false,error:{code,message,hint?}}`. Exit codes: 66 empty result, 69 bridge down, 75 timeout, 77 auth required, 78 config error.
- Exit 77 or an "Unauthorized" result means the session expired: hand off so the human logs in, then resume.
- `opencli auth status` reads login state for many sites; it touches account data, so scope it with `--site <site>`. `auth refresh` touches live sessions.
- `adapter test` runs real commands and can write. Do not use it on this route.
- Not exercised here: no site command, `doctor`, `auth` or browser command was run. Only help, `--version`, `list` and `skills` were run; the CLI also checked npm for updates (2.0.3 available).
