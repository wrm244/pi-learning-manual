---
title: "第 52 章 coding-agent 启动流程"
description: "沿着 `packages/coding-agent/src/main.ts` 理解 Pi CLI 的启动路径：参数和环境如何决定运行模式；认证、迁移、Session、trust 和资源加载的顺序；…"
---

# 第 52 章 coding-agent 启动流程

## 本章目标

沿着 `packages/coding-agent/src/main.ts` 理解 Pi CLI 的启动路径：

- 参数和环境如何决定运行模式。
- 认证、迁移、Session、trust 和资源加载的顺序。
- `createAgentSessionRuntime()` 做了什么。
- 为什么 RPC 模式对 stdin/stdout 有特殊限制。
- 启动失败时应该从哪一层排查。

这一章讲“进程启动”，不展开每个子系统的内部实现。后续章节会分别进入 Session、AgentSession、工具和扩展。

## 前置知识

- 读完第 20、21、25、27、34 章。
- 理解 TTY、stdin/stdout 和 JSONL。
- 知道 CLI 参数、环境变量和项目 trust 的区别。

## 关键术语

| 术语 | 含义 |
|---|---|
| 启动模式 | interactive、print、json、rpc 四种输入输出形态 |
| runtime | 把 Session、设置、工具和扩展组装起来的运行时对象 |
| TTY | 终端设备，决定是否支持交互式界面 |
| piped stdin | 通过管道传入的标准输入，不是键盘输入 |
| trust | 允许加载项目级 settings、扩展和资源 |
| 启动失败边界 | 参数、认证、迁移、资源加载等阶段的错误归属 |

## 入口文件

源码：

```text
packages/coding-agent/src/main.ts
packages/coding-agent/src/config.ts
packages/coding-agent/src/core/sdk.ts
packages/coding-agent/src/core/agent-session-services.ts
packages/coding-agent/src/core/resource-loader.ts
```

`main.ts` 是 CLI 的组合层。它把用户输入、文件系统、凭据、Session、工具、扩展和界面连接起来。

### 启动像开机自检

启动流程按顺序做八件事：

1. 解析命令行参数（含模式）。
2. 根据 `--mode` 与 TTY 状态确定 interactive / print / json / rpc。
3. 读取并迁移认证配置。
4. 选择或新建 Session，检查项目 trust。
5. 创建运行时（runtime）并加载扩展、Skill、MCP 等资源。
6. 收集初始输入（命令行 prompt、`@file`、stdin）。
7. 启动对应模式的运行循环。
8. 进入等待输入 / 处理请求状态。

排查启动问题时按这个顺序问“卡在第几步”，比到处翻日志快得多。

## 先解析参数

启动第一步是解析命令行参数，例如：

```bash
pi
pi "Explain this file"
pi --print "Summarize README.md"
pi --mode json "List files"
pi --mode rpc --no-session
pi --model anthropic/claude-sonnet-4-5
pi @src/index.ts
```

参数会决定：

- 使用哪个模型和 thinking level。
- 启用哪些工具。
- 是否使用持久化 Session。
- 加载哪些扩展和资源。
- 使用哪种输出模式。
- 初始 prompt 是什么。

CLI 选项会随版本变化。手册中的示例用于解释结构；实际使用时以 `pi --help` 为准。

## 模式选择

源码中有一个明确的模式决策函数：

```ts
function resolveAppMode(parsed, stdinIsTTY, stdoutIsTTY): AppMode {
	if (parsed.mode === "rpc") return "rpc";
	if (parsed.mode === "json") return "json";
	if (parsed.print || !stdinIsTTY || !stdoutIsTTY) return "print";
	return "interactive";
}
```

优先级：

1. 显式 `--mode rpc`。
2. 显式 `--mode json`。
3. `--print`，或 stdin/stdout 不是 TTY。
4. 默认 interactive。

### interactive

人直接在终端里使用，渲染 TUI，等待键盘输入，支持 slash command、扩展 UI、流式显示。

### print

运行一次 prompt，输出最终文本后退出。适合脚本和管道：

```bash
pi --print "List TypeScript files" > answer.txt
```

### json

运行一次，输出 JSONL 事件流。适合程序消费完整过程，而不是只要最后文本：

```bash
pi --mode json "Review this repository"
```

### rpc

长期运行，通过 stdin 接收 JSONL 命令，通过 stdout 发出响应和事件。适合 IDE 和其他语言的宿主。

### 非 TTY 自动 print

当 stdin 或 stdout 被重定向时，Pi 默认进入 print 模式，避免在无法交互的环境里启动全屏 TUI。

这意味着：

```bash
echo "Explain this" | pi
```

和终端里直接运行 `pi` 的行为不同。前者没有可交互的编辑器，不能指望 TUI 输入。

## RPC 的特殊处理

RPC 模式中，stdin 和 stdout 属于协议，不能同时当作普通 prompt 输入或日志输出。

因此：

- RPC 跳过 piped stdin 的自动 prompt。
- RPC 拒绝 `@file` prompt 参数。
- stdout 只能写协议 JSONL。
- 诊断信息写 stderr。

如果 RPC 客户端看到 stdout 里有普通日志，协议解析就会失败。启动代码必须在进入模式前完成需要打印的普通输出，或者把日志改到 stderr。

## 认证与迁移

启动阶段会处理：

- `pi auth login` / `logout` / `check` 等认证命令。
- 旧配置或凭据迁移。
- 读取设置。
- 建立模型运行时。

认证错误的处理原则：

- 缺凭据时给出可操作提示，而不是反复重试。
- 不把密钥写进日志。
- OAuth token 过期时通过认证层刷新。
- 认证失败不应悄悄切换到另一个付费模型。

启动时就应该失败的错误，不要拖到第一次用户 prompt 后才暴露。

## Session 选择

Pi 可能：

- 创建新 Session。
- 继续最近 Session。
- 打开指定 Session 文件。
- fork 一个已有 Session。
- 使用内存 Session。

Session 选择会影响 `cwd`、Session 目录、项目资源发现和后续工具文件路径。启动时必须把“工作目录”和“Session 文件目录”区分开。

例如：

```text
process.cwd()           当前进程工作目录
session header.cwd      创建 Session 时记录的目录
session 文件所在目录    持久化位置
```

三者可能不同。工具路径通常相对执行时的 `cwd` 解析，而 Session 恢复要尊重它记录的目录。

## 项目 trust

项目资源包括：

- `.pi/settings.json`
- `.pi/extensions/`
- 项目 Skill
- 项目 prompt template
- 项目 context 文件

这些内容可能执行代码或改变模型行为。Pi 在加载项目资源前先做 trust 决策。

关键边界：

- trust 决定是否加载项目设置、扩展和资源。
- trust 不是文件系统沙箱。
- 工具和扩展运行时使用 Pi 进程的操作系统权限。

不要把用户“信任此项目”理解成“Pi 能安全执行任意代码”。

## 创建运行时

启动流程会调用 `createAgentSessionRuntime()`。它负责把工作目录、Session、模型运行时、设置、资源加载器和工具组合成一个可运行的会话环境。

概念上：

```mermaid
flowchart TD
    Create["createAgentSessionRuntime(options)"] --> CWD["解析 cwd 和资源"]
    Create --> SessionManager["创建 SessionManager"]
    Create --> Models["创建 ModelRuntime / Models"]
    Create --> Settings["创建 SettingsManager"]
    Create --> Loader["创建 ResourceLoader"]
    Create --> Tools["创建工具注册表"]
    Create --> Session["创建 AgentSession"]
```

实际工厂会处理更多边界，例如内置扩展、工具过滤、默认模型、初始 Session 事件和模型回退提示。

运行时的意义是把“创建一次会话”和“切换/新建/ fork 会话”分开。TUI 需要在不退出进程的情况下替换当前 Session，这就是 runtime 层存在的原因。

## 资源加载

资源加载器负责发现：

- 扩展。
- Skill。
- Prompt template。
- Theme。
- Context 文件。
- 项目设置。

加载顺序很重要：

```mermaid
flowchart TD
    Trust["trust"] --> Resources["项目资源"]
    Resources --> Context["context 文件"]
    Context --> Session["创建 AgentSession"]
    Session --> Extensions["加载扩展并绑定"]
```

项目扩展不能在 trust 之前执行。扩展如果注册工具或 Provider，工厂完成前 Pi 不应开始发送模型请求。

## 初始输入

启动后可能有三类输入：

1. 命令行中的 prompt。
2. `@file` 参数转换出的文件内容。
3. 通过 stdin 管道传入的文本。

不同模式的支持不同：

- interactive 可以把初始 prompt 放进编辑器或直接发送。
- print/json 通常执行一次初始输入。
- rpc 的 prompt 必须通过协议命令发送。

`@file` 的解析不是简单字符串拼接。它要把文件内容作为消息内容的一部分，并处理路径、大小、二进制和图片。不能假设任意文件都能直接塞进上下文。

## 启动 interactive

interactive 模式会：

- 创建 `InteractiveMode`。
- 订阅 `AgentSession` 事件。
- 初始化 TUI 组件。
- 处理键盘、鼠标、paste、图片等输入。
- 把 slash command 和扩展 UI 接入。
- 在退出时 dispose Session。

启动完成后，UI 不直接调用模型 API，也不直接执行工具。它通过 `AgentSession` 的方法和事件工作。

## 启动 print

print 模式会：

- 创建 Session。
- 订阅必要事件。
- 发送初始 prompt。
- 等待 run 完成。
- 输出最终文本。
- dispose Session。

它不应该无限等待事件队列；如果没有任何输入，应明确退出。

## 启动 JSON

JSON 模式会：

- 先写 Session header。
- 发送 prompt。
- 把 Session 事件转换成 `JsonAgentSessionEvent`。
- 逐行写 stdout。
- 在 prompt 结束后退出。

注意：wire 上的 `message_update` 省略累计 `partial`，客户端要用 delta 重建。这不是“输出格式稍微不同”，而是两条不同的展示契约。

## 启动 RPC

RPC 模式会：

- 建立命令循环。
- 读取 stdin 的 JSONL。
- 执行命令并写 `response`。
- 同时转发 Session 事件和扩展 UI 记录。
- 支持 `agent_settled` 作为最终空闲信号。
- 在 stdin 关闭或信号到来时有序退出。

`prompt` 的 response 只表示命令被接受、排队或处理，不表示模型已经回答完。客户端必须继续读事件。

### 四种模式一眼分清

| 模式 | stdout 用途 | stdin 用途 | 典型场景 |
|---|---|---|---|
| interactive | 给人看的 TUI | 人的键盘 | 日常开发 |
| print | 最终结果文本 | 可管道输入 | 脚本、CI |
| json | JSON 结果（一行一个对象） | 普通文本 | 程序读取结果 |
| rpc | **纯 JSON-RPC 协议帧** | **协议输入** | 编辑器 / GUI 集成 |

RPC 模式下 stdout 是协议通道，任何调试 `console.log` 都会污染帧，导致客户端解析失败；日志必须走 stderr。

## 启动失败的排查顺序

启动失败时按层排查：

1. Node 版本是否满足 `>=22.19.0`。
2. 当前目录是否正确。
3. `pi --help` 是否能运行。
4. 模型与 Provider 配置是否存在。
5. 凭据是否可用。
6. Session 文件是否损坏。
7. 项目是否已 trust。
8. 扩展是否在加载时抛错。
9. 输出模式是否被管道或 TTY 判断改变。
10. RPC 模式下 stdout 是否被污染。

不要一上来就怀疑 Agent Loop。很多“没有输出”实际是模式选择、认证失败或 TUI 没有启动。

## 启动流程总览

```mermaid
flowchart TD
    Argv["CLI argv"] --> Parse["解析选项"]
    Parse --> Auth["auth / migration"]
    Auth --> Select["选择 cwd 和 Session"]
    Select --> Trust["trust 决策"]
    Trust --> Runtime["创建 runtime"]
    Runtime --> Load["加载资源与工具"]
    Load --> Extensions["绑定扩展"]
    Extensions --> Input["处理初始输入"]
    Input --> Mode{"选择模式"}
    Mode --> Interactive["interactive"]
    Mode --> Print["print"]
    Mode --> JSON["json"]
    Mode --> RPC["rpc"]
    Interactive --> Run["运行 AgentSession"]
    Print --> Run
    JSON --> Run
    RPC --> Run
    Run --> Exit["dispose / 退出"]
```

读源码时沿着这条线走，不要从某个 UI 组件开始试图理解整个项目。

## 自测

1. 什么情况下不指定 `--print` 也会进入 print 模式？
2. RPC 模式为什么不能自动读取 piped stdin 作为 prompt？
3. trust 能防止工具删除文件吗？
4. `createAgentSessionRuntime()` 和 `createAgentSession()` 的职责差别是什么？
5. JSON 模式为什么先写 Session header？
6. RPC 的 prompt response 为什么不能当作完成通知？
7. 启动时的 `@file` 参数做了什么？
8. 为什么非 TTY 环境默认进入 print 模式？


### 参考答案

::: details 第 1 题 · 非 TTY 自动 print
`resolveAppMode()` 的第三条规则是 `parsed.print || !stdinIsTTY || !stdoutIsTTY`，所以只要 stdin 或 stdout 被重定向，即使没写 `--print` 也会进入 print 模式。典型例子是 `echo "Explain this" | pi`，或把输出接进文件、管道。

原因在于这种环境没有可交互的 TUI 和键盘输入，继续启动 interactive 只会卡在一个无法操作的界面上。显式的 `--mode rpc`、`--mode json` 排在这条规则之前，不会被非 TTY 判断改成 print。
:::

::: details 第 2 题 · RPC 的 stdin 属于协议
RPC 把 stdin 当命令通道、stdout 当协议通道，不是普通 prompt 输入和日志输出。因此启动代码跳过 piped stdin 的自动 prompt，拒绝 `@file` prompt 参数，stdout 只写协议 JSONL，诊断信息改走 stderr。

如果 stdin 被自动当 prompt 读走，后续命令就错位；如果普通日志混进 stdout，客户端按行解析 JSON 会立刻失败。RPC 的 prompt 必须由客户端通过协议命令发送。
:::

::: details 第 3 题 · trust 不是文件系统沙箱
不能。trust 只决定是否加载项目级 `.pi/settings.json`、`.pi/extensions/`、项目 Skill、prompt template 和 context 文件，因为这些内容可能执行代码或改变模型行为；它不是文件系统沙箱。

加载之后，工具和扩展都使用 Pi 进程的操作系统权限，`bash` 能否删除文件取决于当前用户权限。“信任此项目”不等于“Pi 能安全执行任意代码”，需要真正隔离时应使用容器、受限用户或只读挂载。
:::

::: details 第 4 题 · runtime 与单个 Session 的分工
`createAgentSessionRuntime()` 是启动组合层：解析 cwd 与资源，创建 `SessionManager`、`ModelRuntime`/`Models`、`SettingsManager`、`ResourceLoader` 和工具注册表，再创建 `AgentSession`，并处理内置扩展、工具过滤、默认模型、初始 Session 事件等边界。

`createAgentSession()` 只构造单个会话实例。分层的意义是把“创建一次会话”和“切换 / 新建 / fork 会话”分开：TUI 需要在不退出进程的情况下替换当前 Session，这正是 runtime 层存在的原因。
:::

::: details 第 5 题 · 为什么先写 Session header
JSON 模式的输出被设计成可被程序消费的会话事件流，Session header 是这条流的元数据：`type`、`version`、`id`、`timestamp`、`cwd`。先写它，客户端在收到任何 entry 之前就知道这是哪个 Session、按哪个格式版本解释后续行。

header 本身不是树节点，也不对应模型消息，而是对应磁盘 Session 文件的第一行。这样 JSON 输出与 Session 文件格式保持一致，消费者可以用同一套版本规则处理。
:::

::: details 第 6 题 · prompt response 只是命令确认
RPC 的 prompt response 只表示命令被接受、排队或开始处理，不表示模型已经回答完。一次 `prompt` 在内部可能包含多个低层 run、自动重试、overflow 恢复和压缩后的再次请求。

客户端必须继续读事件，并以 `agent_settled` 作为“不会自动继续”的信号；在 response 到达时就结束等待，会在重试或压缩发生前误报完成。
:::

::: details 第 7 题 · 把文件变成prompt的一部分

`@file` 会让启动器读取指定文件内容，作为初始输入的一部分交给 Agent，而不是让模型自己去读文件。

好处是用户能明确指定上下文来源；注意敏感文件不要随手 @ 进去，因为内容会进入请求历史并被保存。

:::

::: details 第 8 题 · 没有人能看交互界面

当 stdin/stdout 不是 TTY（被管道或重定向）时，交互式 TUI 没有人能操作，也无法通过键盘确认。print 模式只输出最终结果，最适合脚本与 CI。

这也是为什么在管道里传 prompt 不会自动进入 interactive；想强制交互需显式指定模式并在真实终端运行。

:::
## 练习

1. 用 `pi --print`、`--mode json` 和 `--mode rpc` 各启动一次，记录 stdout 与 stderr 的用途。
2. 把 stdin 接入一个管道，观察为什么没有 TTY 时默认进入 print。
3. 在未信任项目里放置 `.pi/settings.json`，确认它是否加载。
4. 从 `main.ts` 画出“解析参数 → 认证 → 创建 runtime → 选择模式”的顺序。
5. 故意让启动阶段失败，判断错误属于参数、认证、Session 还是资源加载。

## 下一章

第 53 章进入 `SessionManager`，看启动时打开的 JSONL 文件如何表示消息树、活动分支和压缩记录。
