---
tool: cli-hub
route: cli-harness
repo: HKUDS/CLI-Anything
verifiedVersion: 0.4.1
verifiedOn: 2026-12-01
verification: help-only
bin: cli-hub
install: pip install cli-anything-hub
help: cli-hub --help
subcommands: [list, search, info, install]
---
# cli-hub

The package manager for CLI-Anything harnesses (agent-friendly CLIs for desktop apps such as GIMP or Blender); use this card for the `cli-harness` route.

## Install
Run `pip install cli-anything-hub`. Ask before the first install; `node scripts/doctor.mjs --route cli-harness` gives the steps for this machine (see `setup.md`). Prefer a virtual environment.
It fetches its registry from hkuds.github.io and caches it in `~/.cli-hub/` for one hour.
It sends anonymous usage events by default. Set `CLI_HUB_NO_ANALYTICS=1` to opt out.

## Core loop
| Command | Purpose |
|---|---|
| `cli-hub list -c <category>` | List harnesses in one category; plain `list` shows all |
| `cli-hub list --json` | Full registry as JSON, including `install_cmd` and `entry_point` |
| `cli-hub search <keyword> --json` | Find harnesses by name, description or category |
| `cli-hub info <name>` | Show source, requirements, entry point, skill path and install status |
| `cli-hub install <name>` | Install one harness; read `info` first |

`install` runs the registry's install command for that entry: a `pip install git+...` for harnesses, `npm install -g` or a `curl ... | bash` script for public CLIs. Read `info <name>` (and `install_cmd` in `list --json`) before installing, and treat a script install as `ask` tier.
After install, the tool runs as `cli-anything-<name>`; upstream documents `--json` on every harness.
Most harnesses also need the real app installed; `info` shows it under `Requires`.

## Read back
`cli-hub info <name>` prints `Status: installed` or `not installed`. `list` prints a count of installed CLIs.
An unknown name prints `CLI '<name>' not found.` and exits 1.
For the result of a harness action, use the harness's own `--json` output and check the file it produced.

## Limits
- Verified with read-only commands only (`list`, `search`, `info`, `--help`). `install`, `update`, `uninstall` and the harnesses themselves were not run.
- The registry is remote and changes; 103 entries (79 harness, 24 public) on the verification date.
- Public entries can install from third-party scripts or packages outside the CLI-Anything repository.
- `info` text does not show `Install cmd` for harness entries; use `list --json` or `search --json` to see it.
