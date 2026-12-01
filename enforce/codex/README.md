# taskpact on OpenAI Codex CLI

Checked on 2026-12-01 against the local binary `codex-cli 0.171.0-alpha.13.2` (`--help` output), the latest release `rust-v0.172.0` (2026-11-24), the official docs as published that day, and `main` of openai/codex. The repo's `docs/*.md` files now only link to the docs site; the doc URLs below redirect to `learn.chatgpt.com/docs/...`.

## 1. Install the skill

Codex reads `SKILL.md` skills (open agent skills format; `name` and `description` required) [C1].

```bash
# from the root of this repository
mkdir -p ~/.agents/skills
cp -R skills/taskpact ~/.agents/skills/taskpact
```

- User scope is `$HOME/.agents/skills`. Repo scope is `.agents/skills` in every directory from the working directory up to the repo root. Admin scope is `/etc/codex/skills` [C1].
- `$CODEX_HOME/skills` (default `~/.codex/skills`) is still scanned but marked "Deprecated user skills location ... kept for backward compatibility" in `codex-rs/ext/skills/src/host_roots.rs`. Prefer `~/.agents/skills`.
- Confirm: in the TUI run `/skills`, or type `$taskpact` to invoke it explicitly. Codex picks up changes automatically; restart if it does not appear [C1].
- `AGENTS.md` is the older, always-loaded mechanism: `~/.codex/AGENTS.md` (global) plus files from the project root down to the working directory, capped by `project_doc_max_bytes` (32 KiB default) [C2]. A one-line pointer there ("For tasks that change things outside the repo, use the taskpact skill") keeps the skill in view without pasting it in.

The skill's task file lives in `~/.taskpact/`, which is outside the workspace. Under `workspace-write`, add it to `writable_roots` (section 3) or each `node scripts/task.mjs` call will need approval.

## 2. What Codex can enforce

| Mechanism | What it controls | Exact setting | Source |
|---|---|---|---|
| Sandbox mode | OS-enforced (Seatbelt on macOS, bwrap+seccomp on Linux) file and network limits for model-run commands | `sandbox_mode = "read-only" \| "workspace-write" \| "danger-full-access"`; flag `-s` | [C3], [C5], local `--help` |
| Network | Outbound network for sandboxed commands; off by default in `workspace-write` | `[sandbox_workspace_write] network_access = false` | [C3] |
| Domain policy | Allow/deny hosts once network is on; `deny` wins | `[features.network_proxy] enabled = true`, `domains = { "host" = "allow" }` | [C3] |
| Writable roots | Extra writable dirs; `.git`, `.agents`, `.codex` inside roots stay read-only | `sandbox_workspace_write.writable_roots = [...]` | [C3], [C5] |
| Approval policy | When Codex stops and asks | `approval_policy = "on-request" \| "never" \| { granular = {...} }`; flag `-a`. `untrusted` is retired, `on-failure` deprecated | [C3], [C5], local `--help` |
| Approval reviewer | Who answers prompts: you or a reviewer model | `approvals_reviewer = "user" \| "auto_review"` | [C3], [C5] |
| Rules (execpolicy) | Per-command-prefix `allow`, `prompt`, `forbidden`; most restrictive match wins; simple `&&`/`;`/`\|` chains are split and checked per command | `~/.codex/rules/*.rules` with `prefix_rule(...)`; test with `codex execpolicy check` | [C4], local `execpolicy check --help` |
| MCP tool approval | Approval per MCP server or tool | `mcp_servers.<id>.default_tools_approval_mode` / `.tools.<tool>.approval_mode` = `auto \| prompt \| writes \| approve` | [C5] |
| MCP tool filter | Which tools a server exposes | `mcp_servers.<id>.enabled_tools` / `disabled_tools` | [C5] |
| Hooks | `PreToolUse` can deny or rewrite Bash, `apply_patch`, MCP and local function tools; on by default | `hooks.json` in `~/.codex/` or `.codex/`, or `[hooks]` in `config.toml`; `[features] hooks` | [C6] |
| Web search | Cached index, live, or off | `web_search = "cached" \| "live" \| "disabled"` | [C3] |

## 3. Recommended configuration

`~/.codex/config.toml` (keep your existing model and provider keys):

```toml
approval_policy = "on-request"
sandbox_mode    = "workspace-write"
allow_login_shell = false
web_search = "cached"

[sandbox_workspace_write]
network_access = false
writable_roots = ["/Users/<you>/.taskpact"]

# for each MCP server that can send, post or buy:
# [mcp_servers.<id>]
# default_tools_approval_mode = "prompt"
```

`~/.codex/rules/taskpact.rules` (Starlark; union lists match alternatives at one position [C4]):

```python
prefix_rule(pattern = ["git", "push"], decision = "prompt",
            justification = "taskpact ask tier: reaches other people")
prefix_rule(pattern = ["gh", ["pr", "release", "issue"], ["create", "merge", "close", "delete", "edit"]],
            decision = "prompt", justification = "taskpact ask tier")
prefix_rule(pattern = [["npm", "pnpm"], "publish"], decision = "prompt",
            justification = "taskpact ask tier: publish")
prefix_rule(pattern = ["docker", "push"], decision = "prompt", justification = "taskpact ask tier")
prefix_rule(pattern = ["rm"], decision = "prompt", justification = "taskpact ask tier: delete")
prefix_rule(pattern = ["security", ["find-generic-password", "find-internet-password", "dump-keychain"]],
            decision = "forbidden", justification = "taskpact never tier: credentials")
prefix_rule(pattern = ["sudo"], decision = "forbidden", justification = "taskpact never tier")
```

Restart Codex, then check a rule: `codex execpolicy check --pretty --rules ~/.codex/rules/taskpact.rules -- git push origin main` [C4].

Enforced by the above: network-reaching commands and writes outside the workspace need approval; the listed push, publish and delete commands prompt; keychain reads and `sudo` are refused; MCP servers set to `prompt` ask before each call.

Advice-only on Codex (nothing above can enforce them):

- Typing passwords or payment details into a browser or app, and solving CAPTCHAs. Browser and Computer Use activity is not filtered by the network proxy [C3], and no setting inspects what is typed.
- `ask` actions done through a GUI or browser plugin (clicking "Send" or "Publish").
- Commands that the rule splitter cannot parse (redirection, `$(...)`, variables, globs) are matched as one `bash -lc "<script>"` string, so prefix rules on the inner command do not fire [C4].
- Treating page or file text as data, verification, checkpoints, budget and end states.

## 4. Gaps and caveats

- Rules are documented as experimental [C4]. In `main`'s `codex-rs/core/src/exec_policy.rs`, a matching `prompt` rule becomes an approval request and, if the policy forbids prompting (`approval_policy = "never"`), a refusal. Whether 0.171 behaves identically: not tested here.
- `PreToolUse` hooks can only deny, add context, or rewrite. `permissionDecision: "ask"` is "parsed but not supported yet" and the call continues [C6]. The docs call hooks "a useful guardrail, not a complete enforcement boundary"; hosted tools such as web search bypass them [C6].
- Non-managed hooks run only after you trust them in `/hooks`; `--dangerously-bypass-hook-trust` skips that [C6], local `--help`.
- `--dangerously-bypass-approvals-and-sandbox` and `-a never` remove prompts [C3]. The docs give `--yolo` as an alias; the local 0.171 `--help` does not list it. `--approve-for-me` routes approvals to automatic review (local `--help`). An admin `requirements.toml` can restrict these choices via `allowed_approval_policies` and `allowed_sandbox_modes` [C5].
- With network on, `on-request` lets sandboxed commands use it without asking [C3]; keep `network_access = false` unless the task needs it.
- The meaning of each MCP `approval_mode` value beyond its name (`auto`, `prompt`, `writes`, `approve`) is not described in the reference: unconfirmed.
- `writable_roots` with `~` expansion is not documented; use an absolute path.

## 5. Sources

- [C1] https://developers.openai.com/codex/skills (redirects to https://learn.chatgpt.com/docs/build-skills); repo `docs/skills.md`; `codex-rs/ext/skills/src/host_roots.rs`
- [C2] https://developers.openai.com/codex/guides/agents-md (redirects to https://learn.chatgpt.com/docs/agent-configuration/agents-md); repo `docs/agents_md.md`
- [C3] https://developers.openai.com/codex/agent-approvals-security (redirects to https://learn.chatgpt.com/docs/agent-approvals-security); repo `docs/sandbox.md`
- [C4] https://developers.openai.com/codex/exec-policy (redirects to https://learn.chatgpt.com/docs/agent-configuration/rules); repo `docs/execpolicy.md`; `codex-rs/core/src/exec_policy.rs`
- [C5] https://developers.openai.com/codex/config-reference (redirects to https://learn.chatgpt.com/docs/config-file/config-reference); repo `docs/config.md`
- [C6] https://developers.openai.com/codex/hooks (redirects to https://learn.chatgpt.com/docs/hooks)
- Local: `codex --help`, `codex exec --help`, `codex execpolicy check --help`, `codex sandbox --help` (0.171.0-alpha.13.2)
