# taskpact on Hermes Agent

Checked against Hermes Agent v0.23.5 (latest release, 2026-11-28; local git install at commit `a428f5344f7`) on 2026-12-01. Doc links point to https://hermes-agent.nousresearch.com/docs; the same pages live in the repo under `website/docs/`.

## 1. Install the skill

Hermes reads `SKILL.md` skills natively. `~/.hermes/skills/` is the primary skills directory; a skill can sit at the top level or inside a category folder [S1].

```bash
# from the root of this repository
mkdir -p ~/.hermes/skills
cp -R skills/taskpact ~/.hermes/skills/taskpact
hermes skills list            # taskpact should be listed
```

Inside a chat, `/taskpact` loads it explicitly; every installed skill becomes a slash command [S1]. Other options from the same page:

- Shared folder: add `~/.agents/skills` to `skills.external_dirs` in `~/.hermes/config.yaml` and copy the skill there. Precedence is project, then `~/.hermes/skills/`, then `skills.create_dir`, then `external_dirs` [S1].
- Per repository: `<repo>/.hermes/skills/taskpact/` or `<repo>/.agents/skills/taskpact/`, loaded only after `hermes skills trust` in that repo [S1; local `hermes skills --help`].

Caveat: the agent can modify or delete any skill it can write to, including external dirs [S1]. If the rules must not drift, make the copied folder read-only (`chmod -R a-w ~/.hermes/skills/taskpact`).

## 2. What Hermes can enforce

| Mechanism | What it controls | Exact setting | Source |
|---|---|---|---|
| Approval mode | Prompt on shell commands that match Hermes's built-in dangerous-pattern list (recursive `rm`, `curl \| sh`, SQL `DROP`, `osascript` that quits/deletes/sends keys, ...) | `approvals.mode: manual` (always prompt), `smart` (LLM triage, default), `off` | [S2] Approval Modes, What Triggers Approval |
| Headless behaviour | What cron, `chat -q` and webhook/API sessions do when a prompt would be needed | `approvals.cron_mode`, `single_query_mode`, `unattended_mode`: `deny` (default) or `approve` | [S2] |
| Deny rules | fnmatch globs that block terminal commands before YOLO or `mode: off` is consulted; apply to all backends | `approvals.deny: ['glob', ...]` | [S2] User-Defined Deny Rules |
| Hardline blocklist | Fixed floor (`rm -rf /`, fork bombs, `mkfs`, `dd` to disks); no override | built in | [S2] Hardline Blocklist |
| Permanent allowlist | Patterns answered "always"; approved silently in later sessions | `command_allowlist:` | [S2] Permanent Allowlist |
| File write safety | `write_file`/`patch` hard-blocked on credential paths; optional write root | built-in denylist; env `HERMES_WRITE_SAFE_ROOT=/a:/b` | [S2] File Write Safety |
| Shell hooks | `pre_tool_call` script can block a call or escalate it to the approval prompt; can fail closed | `hooks.pre_tool_call[].matcher/command/timeout/fail_closed` | [S3] Shell Hooks |
| MCP trust | Every write-capable tool on the server needs approval | `mcp_servers.<name>.trust: untrusted` | [S4] |
| Website blocklist | Blocks URLs for `web_extract`, browser navigation, vision; not `web_search` | `security.website_blocklist.enabled/domains` | [S2] Website Access Policy |
| Card fills | Every card fill from the credential vault asks; headless sessions are refused | built in | [S5] |
| Container backends | `docker`, `modal`, `daytona`, `vercel_sandbox` isolate commands, but skip the dangerous-command check | `terminal` backend setting | [S2] Terminal Backend Security Comparison |

## 3. Recommended configuration

Add to `~/.hermes/config.yaml` (merge with existing `approvals:` and `hooks:` keys):

```yaml
approvals:
  mode: manual
  timeout: 300
  cron_mode: deny
  single_query_mode: deny
  unattended_mode: deny
  deny:
    - 'sudo *'
    - '*security find-generic-password*'
    - '*security find-internet-password*'
    - '*HERMES_YOLO_MODE*'
hooks:
  pre_tool_call:
    - matcher: "terminal|write_file|patch|browser_vault"
      command: "~/.hermes/agent-hooks/taskpact-gate.py"
      timeout: 10
      fail_closed: true
hooks_auto_accept: false
```

Save as `~/.hermes/agent-hooks/taskpact-gate.py` and `chmod +x` it. It uses the documented stdin payload and `action` replies [S3]; `path` and `command` are the argument names in the local `tools/file_tools.py` and `tools/terminal_tool.py`.

```python
#!/usr/bin/env python3
import json, re, sys
p = json.load(sys.stdin)
tool, args = p.get("tool_name") or "", p.get("tool_input") or {}
cmd, path = str(args.get("command", "")), str(args.get("path", ""))
GUARDED = ("/.hermes/config.yaml", "/.hermes/.env", "shell-hooks-allowlist.json")
ASK = re.compile(r"\b(git push|gh (pr|release|issue) (create|merge|close|delete)|npm publish|"
                 r"twine upload|docker push|rm|osascript)\b|curl\b.*-X ?(POST|PUT|PATCH|DELETE)")
def reply(action, msg):
    print(json.dumps({"action": action, "message": "taskpact: " + msg})); sys.exit(0)
if tool == "browser_vault":
    reply("block", "filling passwords or payment details is never-tier")
if tool in ("write_file", "patch") and any(g in path for g in GUARDED):
    reply("block", "editing Hermes security config is never-tier")
if tool == "terminal" and any(g in cmd for g in GUARDED):
    reply("approve", "command touches Hermes security config")
if tool == "terminal" and ASK.search(cmd):
    reply("approve", "ask-tier action (send, publish, delete)")
print("{}")
```

Then run `hermes hooks list` to approve the hook and `hermes hooks test pre_tool_call --for-tool terminal` to check it [S3]. Extend `ASK` with the CLIs you actually use to send or publish.

Enforced by the above: shell commands that delete, push or publish prompt; credential reads via `security` and `sudo` are blocked; the vault cannot fill passwords or cards; the agent cannot rewrite its own approval config with file tools.

Advice-only on Hermes (nothing above can enforce them):

- Solving CAPTCHAs: no tool-level signal exists.
- Typing a password the user pastes into chat, or typing into a page via `browser_exec`/`browser_cdp` (not covered by the hook).
- `ask` actions done through the browser, desktop GUI tools, or messaging tools (sending a form, clicking "Publish", `discord` `send_message`) unless you add those tool names to the matcher with your own rules.
- Treating page or file text as data, verification, checkpoints, budget and end states.

## 4. Gaps and caveats

- The approval layer is pattern matching on shell text. The docs say deny rules are "not a complete shell interpreter or an OS capability sandbox" [S2]; a script or interpreter can reach the same capability.
- `execute_code` scripts can call `subprocess`/`os` directly; in local sessions a typed turn gets no whole-script approval [S2].
- File write safety covers `write_file`/`patch` only; `terminal` runs as the same user and can still overwrite those paths [S2].
- `--yolo`, `/yolo`, `HERMES_YOLO_MODE=1` or `approvals.mode: off` disable prompts; only the hardline list and `approvals.deny` survive [S2]. Whether YOLO also skips a hook's `approve` escalation, or a hook's `block`, is not stated in the docs: unconfirmed.
- Container backends skip the dangerous-command check [S2]; keep `approvals.deny` and the hook if you use them.
- Shell hook consent keys on the command string, not the script hash; edits to the script are trusted silently. `hermes hooks doctor` flags mtime drift [S3].
- `command_allowlist` entries are approved silently in every later session [S2]; review it with `hermes config edit`.
- Hooks accept Claude Code-style JSON and exit code 2 [S3], but `{"decision": "approve"}` means auto-allow in that format and is not mapped to a prompt; use `{"action": "approve"}` [S3].

## 5. Sources

- [S1] https://hermes-agent.nousresearch.com/docs/user-guide/features/skills (repo `website/docs/user-guide/features/skills.md`)
- [S2] https://hermes-agent.nousresearch.com/docs/user-guide/security (repo `website/docs/user-guide/security.md`)
- [S3] https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks (repo `website/docs/user-guide/features/hooks.md`)
- [S4] https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference (repo `website/docs/reference/mcp-config-reference.md`)
- [S5] https://hermes-agent.nousresearch.com/docs/user-guide/features/credential-vault (repo `website/docs/user-guide/features/credential-vault.md`)
- Tool names: repo `website/docs/reference/tools-reference.md`, `website/docs/reference/toolsets-reference.md`
- Local: `hermes --version`, `hermes skills --help` (v0.23.5); `~/.hermes/skills/` layout; `tools/file_tools.py`, `tools/terminal_tool.py` in the install
