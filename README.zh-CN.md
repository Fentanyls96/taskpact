# Taskpact

一个技能，给 AI 代理一份"执行契约"，用在会改变对话之外事物的任务上：操作应用或网页、发布、发送、部署、步骤很多的长任务。

模型和工具在"看屏幕、做动作"上一直在进步。不会自己变好的是步骤之间的事：任务到底能不能成、哪一步要人批准、怎么证明成功、换一个会话后怎么接着做。taskpact 只管这些衔接处，自己不带自动化引擎。

## 代理得到什么

| 衔接点 | 规则 |
|---|---|
| 开工前检查 | 第一步之前先说清什么会让任务卡住 |
| 路线 | 用最便宜可靠的方式接触软件，失败时每次只降一级 |
| 风险与交接 | 四档（`do` 直接做、`tell` 做完告知、`ask` 先问、`never` 不做）；交给人和接回来都有固定做法 |
| 验证 | 用和执行不同的渠道证明结果 |
| 断点 | 一份任务文件，别的会话或代理可以接着做 |
| 预算 | 到了步数、时间或费用上限就停下报告 |

每个任务以五种状态之一结束：`verified` 已完成并验证、`unverified` 已完成未验证、`pending_external` 等待外部结果、`blocked_on_human` 等待人、`failed` 失败。

## 安装

装上技能，代理得到的是契约，不是新的能力。操作软件仍然需要对应路线的工具：框架自带的，或者按需安装的。

| 部分 | 还需要 | 谁来准备 |
|---|---|---|
| 契约本身：风险分档、验证、结束状态、任务文件、运行日志 | Node 18 以上 | 装技能时就齐了 |
| 网页 | 框架自带的浏览器工具，或 agent-browser（约 20 MB）加一个 Chrome | 代理，先问后装 |
| 原生桌面应用 | agent-desktop（约 32 MB）；macOS 上还要辅助功能权限 | 工具由代理装；权限只能你自己授予 |
| 用命令行操作开源桌面软件 | Python、cli-hub，以及目标软件本身 | 工具由代理装 |
| 框架层面的强制 | `enforce/` 下的配置 | 你 |

代理不靠猜。`node skills/taskpact/scripts/doctor.mjs --route <id>` 会检查本机，按顺序列出每一步，并标明是已就绪、代理来做，还是你来做。任何工具第一次安装前代理都会先问，只有你能做的步骤会交到你手上。

```bash
npx skills add <owner>/taskpact --skill taskpact
```

也可以把 `skills/taskpact/` 复制到所用框架的技能目录，例如 `~/.claude/skills/taskpact/`。需要 Node 18 或以上，无其他依赖。

查看本机可用的路线：

```bash
node skills/taskpact/scripts/doctor.mjs
```

## 目录

| 路径 | 作用 |
|---|---|
| `skills/taskpact/SKILL.md` | 契约本身，一页 |
| `skills/taskpact/references/` | 每个衔接点一张卡，走到那一步才加载 |
| `skills/taskpact/references/tools/` | 每个默认工具一张卡：安装命令，以及"看、做、读回"需要的几条命令 |
| `skills/taskpact/scripts/task.mjs` | 任务文件命令行：没有证据不能标记为已验证，同一个防重复键不能执行第二次，到预算就停 |
| `skills/taskpact/registry.json` | 路线和上游工具，含固定版本 |
| `enforce/` | 让框架自身去强制执行的配置：Claude Code、Codex、Hermes |
| `spec/` | 任务文件和运行日志的 JSON Schema |
| `scripts/` | 维护用的检查：上游变化、卡片是否有效 |

## 哪些验证过，哪些没有

| 部分 | 状态 |
|---|---|
| 任务命令行、上游检查、卡片检查、Claude Code 钩子 | 由 `npm test` 覆盖 |
| agent-browser 卡片 | 在公开练习站上跑过 26 项操作，每项都读回核对 |
| agent-desktop 卡片 | 在原生应用上完整跑通 |
| cli-hub、OpenCLI 卡片 | 只对照过帮助输出 |
| Claude Code 钩子 | 用管道输入测试过，还没在真实会话里运行 |
| Codex 和 Hermes 的配置 | 依据官方文档和本机帮助输出写成，还没实际运行 |

## 规则只是建议，强制要靠框架

`SKILL.md` 告诉模型该怎么做，但拦不住模型。`enforce/` 里是让各个框架自己去拦截或弹确认的配置。没有哪个框架能强制全部规则：在界面里点"发送"、手动输入密码、把网页文字当数据看待，这些都只能停留在建议层。每份说明里都列出了哪些无法强制。

## 范围

不收录反检测浏览器、验证码破解和多账号批量运营工具。`session-reuse` 路线（通过自己已登录的浏览器调用网站的非官方接口）默认关闭。

## 维护

```bash
npm test
```

```bash
node scripts/check-upstream.mjs
```

```bash
node scripts/check-cards.mjs
```

每周的工作流会运行这些检查，上游工具出新版本、停更、归档或换许可证时自动开一个 issue。看完上游的更新日志后，重新验证受影响的卡片，再运行 `node scripts/check-upstream.mjs --write` 更新固定版本。

想加入新工具，请在 `registry.json` 里添加，写明许可证，安装命令从该工具自己的 README 照抄。只有配了卡片、且卡片里的命令实际运行过的工具，才能成为某条路线的默认工具。
