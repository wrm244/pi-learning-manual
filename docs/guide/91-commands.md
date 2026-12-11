---
title: "第 91 章 命令速查"
description: "第 91 章 命令速查 —— Pi Agent 学习手册章节"
---

# 第 91 章 命令速查

## 使用说明

本章按场景分组列出常用命令。命令可能随版本变化，安装版本的 `pi --help` 是最终依据。

```bash
pi --help
pi <subcommand> --help
```

先确认 Node 版本：

```bash
node --version
npm --version
```

仓库要求 Node `>=22.19.0`。

## 安装与构建

```bash
npm install --ignore-scripts
npm run build
npm run build:offline
```

| 命令 | 作用 |
|---|---|
| `npm install --ignore-scripts` | 安装依赖，不执行生命周期脚本 |
| `npm ci --ignore-scripts` | 按 lockfile 干净安装 |
| `npm run build` | 按依赖顺序构建全部 workspace 包 |
| `npm run build:offline` | 离线数据构建 |
| `npm run clean` | 清理各包构建输出 |

根构建顺序：

```mermaid
flowchart LR
    Telemetry["telemetry"] --> Schema["schema"] --> Chord["chord"] --> TUI["tui"]
    TUI --> Codemode["codemode"] --> MCP["mcp"] --> AI["ai"]
    AI --> Durable["durable"] --> Env["env"] --> Agent["agent"] --> CodingAgent["coding-agent"]
```

需要构建产物（`dist/`）的测试或基准测试，先运行 `npm run build`。不要用 build 代替类型检查。

## 检查与测试

```bash
npm run check
./test.sh
```

| 命令 | 作用 |
|---|---|
| `npm run check` | Biome、依赖检查、TypeScript 类型检查等 |
| `./test.sh` | 运行 `packages/*` 的非 e2e 测试 |
| `node --test test/specific.test.ts` | 运行单个 `node:test` 文件 |
| `node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts` | 运行单个 Vitest 文件 |

注意：

- 纯文档改动通常不需要 `npm run check`。
- 不要主动运行完整 `npm test`，它包含 e2e 测试，可能访问真实端点。
- 不要直接运行完整 vitest suite。
- `apps/p2` 在根检查之外，需要单独运行 `cd apps/p2 && npm run check`。

## Pi 运行模式

```bash
pi
pi --print "Summarize this repository"
pi --mode json "Inspect this repository"
pi --mode rpc --no-session
```

| 命令 | 行为 |
|---|---|
| `pi` | 默认交互 TUI |
| `pi --print "..."` | 运行一次，输出最终文本后退出 |
| `pi --mode json "..."` | 输出 JSONL 事件流后退出 |
| `pi --mode rpc` | 长期子进程，stdin 命令、stdout 事件 |
| `pi --mode text` | 文本输出；终端下仍可进入 TUI |

管道输入：

```bash
git diff | pi --print "Review this change"
```

`@file` 参数：

```bash
pi --print "Explain this file" @src/main.ts
```

RPC 模式不接受 `@file` 参数，必须通过 `prompt` 命令发送。

## 模型与认证

```bash
pi auth login <provider>
pi auth logout <provider>
pi auth check
pi auth print-api-key <provider>
```

| 命令 | 作用 |
|---|---|
| `pi auth login <provider>` | 登录 Provider |
| `pi auth logout <provider>` | 删除凭据 |
| `pi auth check` | 检查认证状态 |
| `pi auth print-api-key <provider>` | 打印 API key，谨慎使用 |

选择模型：

```bash
pi --model sonnet:high
pi --provider anthropic --model claude-sonnet-4-6
pi --list-models
```

不要把 API key 写进命令历史、日志或仓库。排查时只检查是否存在。

## Session

```bash
pi --continue
pi --resume
pi --session <path|id>
pi --session-id <id>
pi --fork <path|id>
pi --no-session
pi --name "my-session"
```

| 命令 | 作用 |
|---|---|
| `--continue` | 继续当前目录最近的 Session |
| `--resume` | 打开选择器恢复 Session |
| `--session` | 按路径或 ID 打开 |
| `--session-id` | 打开或创建指定 ID |
| `--fork` | 复制到当前目录的新 Session |
| `--no-session` | 不持久化 |
| `--session-dir` | 自定义 Session 目录 |

默认存储位置：

```text
~/.pi/agent/sessions/
```

按工作目录分组。`--agent-dir` 可以改变整个配置目录。

## 工具选择

```bash
pi --tools read,grep,find,ls --print "Review this project"
pi --exclude-tools bash --print "Read only"
pi --no-builtin-tools
pi --no-tools
```

| 命令 | 作用 |
|---|---|
| `--tools` | 用允许列表替换默认工具 |
| `--exclude-tools` | 排除工具 |
| `--no-builtin-tools` | 禁用内置工具，保留扩展和自定义工具 |
| `--no-tools` | 禁用所有工具 |

工具名支持模式匹配。MCP 工具通常以 `mcp__` 开头。

## MCP

```bash
pi mcp add <server> -- <command> [args...]
pi mcp add <server> --url <url>
pi mcp list
pi mcp list --json
pi mcp remove <server>
pi mcp login <server>
pi mcp logout <server>
```

| 命令 | 作用 |
|---|---|
| `mcp add ... -- command` | 添加或替换 stdio Server |
| `mcp add ... --url` | 添加或替换 Streamable HTTP Server |
| `mcp list` | 连接所有启用的 Server，打印状态、工具和错误 |
| `mcp remove` | 删除配置，保留 OAuth 凭据 |
| `mcp login` | OAuth 登录 |
| `mcp logout` | 删除 OAuth 凭据 |

常用选项：

```bash
pi mcp add fs --env KEY=VALUE --cwd /path -- npx -y @modelcontextprotocol/server-filesystem .
pi mcp add remote --header "X-Key: value" --url https://example.com/mcp
pi mcp add remote --bearer-token-env-var MY_TOKEN --url https://example.com/mcp
pi mcp add fs --exposure direct -- npx -y server-filesystem .
```

`--local` / `-l` 写入当前项目的 `.pi/mcp.json`。项目配置只在 project trust 后读取。

暴露模式：

```text
codemode | deferred | direct | hidden
```

## 扩展

```bash
pi -e ./my-extension.ts
```

自动发现位置：

```text
~/.pi/agent/extensions/
.pi/extensions/
```

项目扩展需要 project trust。加载失败时先看 stderr。

## RPC 与 SDK

RPC 启动：

```bash
pi --mode rpc --no-session
```

命令示例：

```json
{"id":"1","type":"get_state"}
{"id":"2","type":"prompt","message":"hello"}
```

响应：

```json
{"id":"1","type":"response","command":"get_state","success":true,"data":{}}
```

SDK：

```ts
import { createAgentSession } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession();
try {
  await session.prompt("hello");
  console.log(session.getLastAssistantText());
} finally {
  session.dispose();
}
```

SDK 与 RPC 的共同点：都要等 `agent_settled`，而不是只看一次 prompt 响应。

## 进程与诊断

```bash
ps -ef | rg "pi|node"
lsof -i :3000
node --inspect ./server.mjs
```

常用环境变量：

```text
PI_CODING_AGENT_DIR
PI_CODING_AGENT_SESSION_DIR
PORT
```

不要把凭据写进环境变量示例并提交到仓库。

### 命令参数分三层，别混着记

| 层级 | 例子 | 作用范围 |
|---|---|---|
| 全局选项 | `--mode rpc`、`--tools read,grep` | 影响整个 Pi 进程 |
| 子命令选项 | `session --help` 里的选项 | 只影响该子命令 |
| `--` 之后的参数 | `pi -- <prompt>` | 原样传给提示词，避免被当成选项 |

`pi -e path/to/extension.ts` 是加载扩展，`pi --mode json` 是改输出协议；两者解决不同问题，不要因为都在命令行里就当成一类。

### 查命令先看帮助，再看缓存的笔记

命令与选项随版本变化，本章是速查而不是规范。遇到不确定的选项，先运行 `pi --help` 或 `pi <subcommand> --help`，再对照本章的组合。

构建命令同理：`npm run build` 按 workspace 依赖顺序构建，改动某个包后若只想验证它，可以直接进该包运行自己的测试脚本。

## 快速组合

只读审查：

```bash
pi --tools read,grep,find,ls --print "Review this change"
```

机器读取事件：

```bash
pi --mode json "Inspect this repository" > events.jsonl
```

本地 RPC 调试：

```bash
pi --mode rpc --no-session
```

检查 MCP：

```bash
pi mcp list
```

## 下一章

下一章回答学习过程中最常见的问题。
