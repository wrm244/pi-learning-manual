---
title: "第 2 章 开发环境与第一次运行"
description: "把仓库安装好、构建好、运行起来，并建立一套不会误触发付费请求或破坏工作区的开发习惯。"
---

# 第 2 章 开发环境与第一次运行

## 本章目标

把仓库安装好、构建好、运行起来，并建立一套不会误触发付费请求或破坏工作区的开发习惯。

## 前置要求

- Node.js `>=22.19.0`。仓库根 `package.json` 的 `engines` 字段有明确要求。
- npm。仓库使用 npm workspaces；根目录有 `package-lock.json`。
- Git。
- 一个可用的终端。macOS 默认 zsh 即可。
- 可选：Rust 工具链，仅在构建 `packages/env` 的 daemon 时需要。

检查版本：

```bash
node -v
npm -v
git --version
```

如果 Node 版本过低，先升级。不要用“先跑跑看”的方式绕过引擎要求，后续代码可能使用较新的 API。

这里要区分两个仓库的工具链：

- 学习 Pi 源码时，按 Pi 仓库的规则使用 `npm` 和根目录的 `package-lock.json`。
- 构建本学习手册的 VitePress 站点时，手册仓库使用 `pnpm`。

不要把两个锁文件或安装命令混用。第 2 到 34 章的命令默认都是针对 Pi 源码仓库。

## 获取代码

如果你已经有工作区，直接进入目录：

```bash
cd /Users/river/Projects/person/opensource/pi
```

不要在没有确认的情况下执行 `git reset --hard`、`git clean -fd` 或 `git stash`。这个仓库可能同时有其他会话在修改文件。

## 安装依赖

仓库的开发规则要求用 `--ignore-scripts` 安装，避免依赖的生命周期脚本自动执行：

```bash
npm install --ignore-scripts
```

如果已有完整 `node_modules`，不必每次重装。依赖变化时再执行。

为什么不用 `npm install` 直接跑脚本？因为第三方包的 `postinstall` 可以执行任意命令。学习阶段不需要自动执行这些脚本，显式安装更安全。

## 构建

根构建：

```bash
npm run build
```

它会按固定顺序构建多个包：

```mermaid
flowchart LR
    Telemetry["telemetry"] --> Schema["schema"] --> Chord["chord"] --> TUI["tui"]
    TUI --> Codemode["codemode"] --> MCP["mcp"] --> AI["ai"]
    AI --> Durable["durable"] --> Env["env"] --> Agent["agent"] --> CodingAgent["coding-agent"]
```

只在需要 `dist/` 产物时构建，例如：

- 测试会导入构建后的 workspace 包。
- 运行某些示例或 RPC client。
- 验证发布产物。

类型检查和 lint 不要用构建代替。构建成功不代表类型检查通过，反过来也一样。

## 类型检查

```bash
npm run check
```

这个命令会运行 Biome、依赖检查、导入检查、安装锁检查、TypeScript 检查和浏览器 smoke 检查。输出可能很长，要完整看完，不要只看最后一行。

纯文档改动通常不需要运行 `npm run check`。本手册只修改 `docs/` 下的 Markdown，不涉及代码。

## 测试

仓库规则明确：

- 不要运行 `npm test`，除非用户明确要求。
- 不要直接运行完整 vitest 套件，因为它可能包含依赖环境变量的 e2e 测试。
- 非 e2e 测试用根目录的 `./test.sh`。
- 单个测试在包根目录运行，例如：

```bash
node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts
```

- `packages/tui` 使用 `node:test`，例如：

```bash
node --test test/specific.test.ts
```

学习阶段先跑与当前章节相关的最小测试，不要一上来跑全仓库。

## 第一次运行 CLI

构建后可以运行本地 CLI。具体入口以包配置为准，常见方式：

```bash
node packages/coding-agent/dist/cli.js --help
```

或者使用仓库提供的脚本/链接。无论哪种方式，先看帮助：

```bash
pi --help
```

帮助信息是安装版本的权威接口。文档可能描述未来行为，`--help` 反映当前可执行文件。

## 运行模式
### 先弄懂 TTY：为什么重定向会改变行为

下面这件事对新手最反直觉：`pi` 直接敲是交互界面，加上 `> answer.txt` 就变成一次性输出。原因不在 Pi 的业务逻辑，而在一个叫“TTY”的概念。

TTY 是“电传打字机”（Teletype）的历史缩写，现在指“一个真正的交互式终端”。程序启动时可以问操作系统：我的标准输入和标准输出是不是连在终端上？

- 是终端（TTY）：用户在看着屏幕、能敲键盘，可以画界面、读按键。
- 不是终端（管道或文件）：输出被写入文件或传给别的程序。此时画界面只会把一堆控制字符写进文件，读键盘也读不到东西。

Node 里用 `process.stdin.isTTY` 和 `process.stdout.isTTY` 判断。`resolveAppMode()` 里的 `!stdinIsTTY || !stdoutIsTTY` 就是这个判断。于是：

```bash
pi                       # 看得到、能交互 → interactive
pi > out.txt             # stdout 不是 TTY → print
echo "hi" | pi           # stdin 不是 TTY → print
pi --mode json "..."     # 显式指定 → 机器可读事件流
```

记住一条规则：**管道和重定向会让 Pi 自动退出交互模式**。想交互就别重定向，想批处理就显式用 `--print` 或 `--mode json`。这条规则也解释了为什么在脚本里调用 Pi 时，一定要显式写模式参数，不能指望它“看起来像在终端里”。


Pi 有四种主要接口：

| 模式 | 命令 | 用途 |
|---|---|---|
| interactive | `pi` | 默认终端 UI |
| print | `pi --print "..."` | 运行一次，输出最终文本 |
| json | `pi --mode json "..."` | 输出 JSONL 事件流 |
| rpc | `pi --mode rpc` | stdin/stdout JSONL 长期子进程 |

当 stdin 或 stdout 不是 TTY，且没有指定 JSON/RPC 时，Pi 自动进入 print 模式。这个行为来自 `packages/coding-agent/src/main.ts` 的 `resolveAppMode()`：

```ts
if (parsed.mode === "rpc") return "rpc";
if (parsed.mode === "json") return "json";
if (parsed.print || !stdinIsTTY || !stdoutIsTTY) return "print";
return "interactive";
```

这意味着把输出重定向到文件时，不要在交互模式上等待：

```bash
pi --print "Summarize this repository" > answer.txt
```

## 模型与凭证

Pi 需要模型凭证才能进行真实对话。常见方式：

```bash
pi auth login <provider>
pi auth check
```

也可以使用环境变量或兼容的本地服务。不要：

- 把 API Key 写入仓库文件。
- 把 Key 贴到 Issue、聊天记录或截图。
- 在示例代码里硬编码凭证。
- 用付费模型反复测试本可本地 mock 的逻辑。

没有凭证时，仍然可以：

- 阅读源码。
- 运行单元测试。
- 使用假 Provider 或构造事件。
- 学习 Session、工具和扩展机制。

## 项目信任

Pi 会询问是否信任项目。信任决定：

- 是否加载项目 `.pi/settings.json`。
- 是否加载项目扩展和资源。

信任不等于沙箱。项目扩展和内置工具都以 Pi 进程的操作系统权限运行。只在你理解来源时信任项目。

## 常用开发命令
## 第一天完整清单（照着做一遍）

把前面的命令串成一次真实操作。按顺序执行，每步都看输出，不要只复制粘贴：

```bash
# 1. 确认工具链
node -v && npm -v && git --version

# 2. 进入仓库
cd /path/to/pi

# 3. 安装依赖（跳过生命周期脚本）
npm install --ignore-scripts

# 4. 按拓扑顺序构建
npm run build

# 5. 检查类型和 lint（输出很长，完整看完）
npm run check

# 6. 看 CLI 帮助，确认入口可用
node packages/coding-agent/dist/cli.js --help

# 7. 一次最小源码定位练习
rg -n "agent_settled" packages/coding-agent/src
```

完成后你应该能回答：构建产物在哪里（`dist/`）、`check` 有没有报错、`agent_settled` 在哪个文件发出。此时不要登录任何模型账号，也不需要 API Key——这些操作都不碰真实模型。

常见卡点：第 4 步报“找不到 workspace 包”时，先确认第 3 步安装完整；第 6 步找不到入口文件时，确认第 4 步构建成功，并对照 `packages/coding-agent/package.json` 的 `bin` 字段确认真实路径。卡住时把终端输出原文抄下来搜索，比凭印象猜快得多。


```bash
# 类型、lint、依赖和导入检查
npm run check

# 构建全部包
npm run build

# 非 e2e 测试
./test.sh

# 查看某个包的脚本
cat packages/agent/package.json

# 搜索符号
rg -n "agentLoop|finishTurn" packages/agent packages/coding-agent

# 查看当前改动
git status --short
git diff --stat
```

## 编辑器建议

- 使用支持 TypeScript 的编辑器。
- 打开“显示类型定义”和“转到定义”。
- 把 `node_modules` 排除在全文搜索之外，但需要查外部 API 时可以单独打开。
- 阅读 `.ts` 源码时优先看导出的类型和函数签名。
- 调试时用真实调用栈，不要只靠 `console.log` 猜。

## 常见安装问题

### `node: command not found`

Node 没安装或 PATH 没配置。先解决版本管理器或安装路径。

### `Unsupported engine`

Node 版本低于要求。升级到 `22.19.0` 或更高。

### 构建时报找不到 workspace 包

先按根构建顺序构建依赖包，或直接运行 `npm run build`。不要手动改 `node_modules`。

### 测试意外访问网络

检查是否运行了 e2e 或依赖真实 Provider 的测试。学习时使用指定测试文件，不要跑全量套件。

### `EACCES` 权限错误

不要用 `sudo npm install` 污染仓库。修复 npm 全局目录权限，或在用户目录安装。

## 第一次源码阅读任务

完成下面任务，不需要调用模型：

1. 打开 `packages/agent/src/types.ts`，找到 `AgentEvent`。
2. 数一数有哪些事件类型，写下 `agent_start`、`tool_execution_end`、`agent_end` 的字段。
3. 打开 `packages/coding-agent/src/main.ts`，找到 `resolveAppMode()`。
4. 用 `rg -n "agent_settled" packages/coding-agent/src` 找到它在哪里发出。
5. 打开 `packages/coding-agent/docs/session-format.md`，对照一个真实 Session 文件的字段。

如果这些任务能完成，你已经具备继续读源码的最低工具能力。

## 自测

1. 为什么安装依赖要加 `--ignore-scripts`？
2. `npm run build` 和 `npm run check` 分别做什么？
3. 为什么不能随便运行 `npm test`？
4. stdin 不是 TTY 时，Pi 默认进入什么模式？
5. 项目 trust 能保证扩展安全吗？
6. 为什么 `pi > out.txt` 不会进入交互界面？想让它按机器可读格式输出该怎么写？
7. 学习阶段为什么先不登录模型账号也能推进？

### 参考答案

::: details 第 1 题 · 安装为何要跳过生命周期脚本
因为第三方依赖的 `postinstall` 等生命周期脚本会以你的用户身份执行任意命令。仓库规则因此要求 `npm install --ignore-scripts`，把“装包”和“执行脚本”分开。

显式安装更安全：真的需要某个脚本时，先读它做什么，再单独运行。已有完整 `node_modules` 时不必每次重装，依赖变化时再执行即可。
:::

::: details 第 2 题 · 构建与检查各自产出什么
`npm run build` 按固定拓扑顺序构建各包，产出 `dist/*.js` 与 `dist/*.d.ts`，供测试、示例、RPC client 和发布使用。

`npm run check` 运行 Biome、依赖检查、导入检查、安装锁检查、TypeScript 检查和浏览器 smoke 检查，只做分析，不生成 `dist`。

两者不能互相替代：构建成功不代表类型检查通过，类型检查通过也不代表运行正确。纯文档改动通常不需要跑 `check`。
:::

::: details 第 3 题 · 为何不能直接跑 npm test
因为仓库可能包含依赖环境变量的 e2e 测试，甚至访问网络或真实 Provider，随意运行会触发付费请求、污染工作区。规则是：除非明确要求，不跑 `npm test`，也不直接跑完整 vitest 套件。

替代做法：非 e2e 用根目录的 `./test.sh`；单个测试在包根目录用 `node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts`；`packages/tui` 用 `node --test test/specific.test.ts`。先跑与当前章节相关的最小测试。
:::

::: details 第 4 题 · 非 TTY 时的默认模式
进入 print 模式。`packages/coding-agent/src/main.ts` 的 `resolveAppMode()` 先判断 `--mode rpc` 和 `--mode json`，然后 `parsed.print || !stdinIsTTY || !stdoutIsTTY` 为真就返回 `"print"`，否则返回 `"interactive"`。

所以把输出重定向到文件时不要在交互界面上等待，直接写 `pi --print "Summarize this repository" > answer.txt`；需要机器可读事件流时显式使用 `--mode json`。
:::

::: details 第 5 题 · trust 与沙箱的区别
不能。信任只决定是否加载项目 `.pi/settings.json`、项目扩展和资源，不改变进程权限。

信任之后，项目扩展和内置工具都以 Pi 进程的操作系统权限运行，能读写文件、启动子进程、访问网络。信任回答的是“你是否接受这段代码以你的身份执行”，不是“代码被限制在沙箱里”。只在你理解来源时信任项目；不确定时先读扩展代码，或在隔离环境中运行。
:::

::: details 第 6 题 · 重定向与模式选择

`>` 把 stdout 重定向到文件，stdout 就不再是 TTY。`resolveAppMode()` 检测到 `!stdoutIsTTY`，自动返回 `"print"`，所以你看到的是一次性最终文本，而不是交互界面——这是设计行为，不是故障。

想要机器可读的事件流，显式用 `pi --mode json "..."`，它输出的是一行一行的 JSONL 事件（包含 `message_update`、`tool_execution_end` 等），适合脚本解析。只想要最终答案文本就用 `--print`。规则：脚本里永远显式写模式，别依赖终端检测。

:::

::: details 第 7 题 · 没有凭证也能学什么

Pi 的很多机制与真实模型无关，可以用假 Provider、构造事件或单元测试来验证：Session 的树结构与分支、工具的参数校验与执行流程、扩展加载、事件顺序、`agent_end` 与 `agent_settled` 的区别。读源码更不需要凭证——类型定义和控制流都在代码里。

真实模型只在“我想看它真的怎么回答”时才需要。学习阶段先用 mock，既省钱又能把机制看得更清楚；等机制懂了，再接真实 Provider 验证端到端行为。切忌为了做练习反复调用付费模型。

:::

## 下一章
先读 [第 3 章 终端、命令与读代码的起步方法](03-terminal-and-reading-code.md)，把命令、工作目录、stdout/stderr、退出码和报错阅读方式练熟。之后进入 [第 10 章 JavaScript 运行模型](10-js-runtime.md)。
