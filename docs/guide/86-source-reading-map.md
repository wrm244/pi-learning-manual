---
title: "第 86 章 源码阅读地图"
description: "Pi 的包很多，目录也大。按字母或目录顺序读，很容易在 TUI 渲染、Chord、Durable 这些局部实现里迷路。本章给出一条以“一次请求”为主线的阅读路径：先读入口和类型，再读实现；先跟调用链，再看分支细节；…"
---

# 第 86 章 源码阅读地图

## 本章目标

Pi 的包很多，目录也大。按字母或目录顺序读，很容易在 TUI 渲染、Chord、Durable 这些局部实现里迷路。本章给出一条以“一次请求”为主线的阅读路径：

- 先读入口和类型，再读实现。
- 先跟调用链，再看分支细节。
- 先读低层 Agent Loop，再读产品编排层。
- 用符号名定位，不依赖会变化的行号。

读完后你应当能自己回答：

1. 用户输入从哪里进入？
2. 谁组装 system prompt 和工具声明？
3. 谁调用 Provider？
4. 工具结果如何回填？
5. Session 在哪里写入？
6. UI、RPC、SDK 分别从哪里订阅事件？

### 先画地图，再走路线

按目录顺序读，会先撞上 TUI 渲染、Chord、Durable 这些局部实现。正确顺序是：先读类型定义拿到字段形状，再跟一次请求的调用链，最后才看分支细节。

用符号名搜索，不依赖会变化的行号；实验性模块（`apps/p2`、`apps/p4` 等）不是理解主链路的前置条件。

## 阅读原则

### 先类型，后实现

TypeScript 项目里，类型定义通常比实现更稳定。先读：

```text
packages/agent/src/types.ts
packages/ai/src/types.ts
packages/coding-agent/src/core/extensions/types.ts
packages/coding-agent/src/core/session-manager.ts 中的 entry 类型
```

看清字段和 tagged union，再读函数如何填充这些字段。

### 先调用链，后分支

不要一上来读完整个 `agent-session.ts`。先找：

```text
prompt()
_startRun()
agent.prompt()
agentLoop()
```

跟一遍正常路径，再回来看 retry、compaction、abort、queue 等分支。

### 用符号搜索

```bash
rg -n "class AgentSession" packages/coding-agent/src
rg -n "function agentLoop" packages/agent/src
rg -n "createAgentSession" packages/coding-agent/src
rg -n "agent_settled" packages/coding-agent/src
```

行号会随代码变化，符号名更可靠。找到定义后，再用编辑器跳转“查找引用”。

### 不先读实验性模块

第一次阅读时跳过：

```text
packages/durable
packages/chord
apps/p2
apps/p4
packages/env
```

它们是高级案例，不是理解主链路的前置条件。

### 一次请求的跨包路径

`main.ts` → `agent-session.ts`（编排：输入、扩展、skill、steering、retry、compaction）→ `agent-loop.ts`（turn：上下文转换、Provider 请求、工具执行）→ `session-manager.ts`（追加与投影）→ UI / RPC / SDK 订阅事件。

“请求没发出去”查编排层，“一轮为什么不结束”查循环层，“恢复后分支不对”查 `leafId`。按问题定位，比通读整个仓库有效。

## 全局分层

```mermaid
flowchart TD
    Main["coding-agent/main.ts<br/>CLI 入口"] --> Runtime["agent-session-runtime.ts<br/>运行时装配"]
    Runtime --> Session["agent-session.ts<br/>产品编排"]
    Session --> Agent["agent/agent.ts<br/>Agent 状态"]
    Agent --> Loop["agent/agent-loop.ts<br/>循环与事件"]
    Loop --> AI["ai/models.ts<br/>Provider 流式请求"]
    Session --> Store["session-manager.ts<br/>JSONL 持久化"]
    Session --> Tools["core/tools/<br/>内置工具"]
    Session --> Ext["core/extensions/<br/>扩展"]
    Session --> Modes["modes/<br/>TUI / print / json / rpc"]
    Modes --> TUI["tui/<br/>终端渲染"]
```

这张图是阅读顺序，不是运行时依赖的全部。`coding-agent` 依赖 `agent`、`ai`、`tui`、`mcp` 等包，但阅读时可以从产品入口向下跟。

## 第一站：CLI 入口

文件：

```text
packages/coding-agent/src/main.ts
```

重点找：

- 参数解析。
- `resolveAppMode()`。
- `@file` 参数处理。
- auth 子命令。
- project trust。
- session 创建、打开、fork。
- `createAgentSessionRuntime()`。
- `InteractiveMode`、`runPrintMode`、`runRpcMode`。

阅读问题：

1. 什么情况下进入 print，而不是 TUI？
2. stdin 不是 TTY 时发生什么？
3. `--resume`、`--continue`、`--session` 有什么区别？
4. 项目扩展在什么条件下加载？

不要在这里陷入每个 CLI 选项。先抓住“解析参数 -> 创建 runtime -> 选择模式”三步。

## 第二站：运行时装配

文件：

```text
packages/coding-agent/src/core/agent-session-runtime.ts
packages/coding-agent/src/core/agent-session-services.ts
packages/coding-agent/src/core/sdk.ts
```

重点：

- Session、Settings、模型、工具、扩展、资源如何组合。
- `createAgentSessionRuntime()` 返回什么。
- SDK 的 `createAgentSession()` 与 CLI 共用哪些服务。
- 默认工具、默认模型、资源发现从哪里来。

阅读时可以画一张依赖表：

| 服务 | 作用 |
|---|---|
| `SessionManager` | 读写 Session |
| `SettingsManager` | 用户/项目设置 |
| `ModelRegistry` | 模型与认证 |
| tool registry | 工具注册与激活 |
| extension runner | 扩展生命周期 |
| resource loader | Skill、prompt、theme |

## 第三站：产品编排层

文件：

```text
packages/coding-agent/src/core/agent-session.ts
```

这是最值得精读的文件之一。重点方法：

```text
prompt()
steer()
followUp()
abort()
dispose()
_startRun()
_prepareRun()
```

`prompt()` 的大致顺序：

```mermaid
flowchart TD
    Input["用户输入"] --> ExtCmd{"扩展命令?"}
    ExtCmd -->|是| Handler["command handler"]
    ExtCmd -->|否| Hooks["input 扩展钩子"]
    Hooks --> Skill["Skill 命令展开"]
    Skill --> Template["Prompt Template 展开"]
    Template --> Idle{"空闲?"}
    Idle -->|是| Auth["校验 model / auth"]
    Idle -->|否| Stream["要求 steer / followUp"]
    Auth --> Start["_startRun()"]
    Stream --> Start
    Start --> Before["before_agent_start"]
    Before --> Messages["组装 user / custom 消息"]
    Messages --> Prompt["agent.prompt()"]
    Prompt --> Post["retry / compaction / queue"]
    Post --> Settle["agent_settled"]
```

阅读问题：

1. 同一 tick 内两个 `prompt()` 为什么不能同时启动？
2. streaming 时为什么必须指定 `steer` 或 `followUp`？
3. `agent_end` 之后的 retry、compaction 在哪里调度？
4. `dispose()` 释放了哪些资源？

## 第四站：低层 Agent

文件：

```text
packages/agent/src/agent.ts
packages/agent/src/agent-loop.ts
packages/agent/src/types.ts
```

先读 `Agent` 的状态：

- `messages`
- `tools`
- `systemPrompt`
- `model`
- `streamFn`

再读 `agentLoop()`：

```mermaid
flowchart TD
    Start["agent_start"] --> Turn["turn_start"]
    Turn --> Transform["transformContext"]
    Transform --> Convert["convertToLlm"]
    Convert --> Stream["provider stream"]
    Stream --> Assistant["assistant message"]
    Assistant --> Tools["tool execution"]
    Tools --> Result["tool result"]
    Result --> TurnEnd["turn_end"]
    TurnEnd --> More{"下一 turn?"}
    More -->|是| Turn
    More -->|否| End["agent_end"]
```

重点理解：

- `AgentMessage` 与 LLM `Message` 不是同一类型。
- `convertToLlm()` 过滤 UI-only 消息。
- `transformContext()` 可选，用于裁剪或注入。
- `prepareRequest()` 每次 Provider 请求前运行。
- `finishTurn()` 决定是否结束、继续或保持正常调度。

## 第五站：Provider

文件：

```text
packages/ai/src/types.ts
packages/ai/src/models.ts
packages/ai/src/providers/
```

重点：

- `Message` 的四种角色。
- `AssistantMessage` 的 `content`、`stopReason`、`usage`。
- `stream()` 返回什么事件。
- `Models` 如何选择 Provider、解析认证。
- `streamSimple()` 与 `stream()` 的区别。

阅读时不要一开始读所有 Provider 适配器。先选一个你熟悉的 API，例如 Anthropic 或 OpenAI，跟一条请求和一条流式响应。

## 第六站：Session 持久化

文件：

```text
packages/coding-agent/src/core/session-manager.ts
```

重点：

- `CURRENT_SESSION_VERSION`
- header 与 entry 类型
- `appendEntry()` / `appendMessage()`
- `getBranch()`
- `branch()` / `resetLeaf()`
- `buildSessionProjection()`
- `createBranchedSession()`

阅读顺序：

1. 先读类型定义。
2. 再读 `getBranch()` 如何从 leaf 回溯。
3. 再读 projection 如何过滤和转换 entry。
4. 最后读写文件和加载文件。

```mermaid
flowchart LR
    File["Session JSONL"] --> Load["loadEntriesFromFile"]
    Load --> Map["byId / leafId"]
    Map --> Branch["getBranch(leaf)"]
    Branch --> Projection["buildSessionProjection"]
    Projection --> Context["AgentSession 上下文"]
```

## 第七站：工具

目录：

```text
packages/coding-agent/src/core/tools/
```

先读：

```text
read
bash
edit
write
```

再看可选工具：

```text
grep
find
ls
powershell
```

每个工具都关注：

- `parameters` schema。
- `execute()` 的输入和 `AbortSignal`。
- 返回的 `content` / `details` / `isError`。
- 路径解析和输出限制。
- 渲染函数是否与执行逻辑分离。

工具执行管线在：

```text
packages/agent/src/agent-loop.ts
```

重点看并行 preflight、`tool_execution_start`、`tool_execution_end`、`beforeToolCall`、`afterToolCall`。

## 第八站：扩展

目录：

```text
packages/coding-agent/src/core/extensions/
```

重点：

- `types.ts`：API 和事件类型。
- `loader.ts`：如何加载 TypeScript。
- `runner.ts`：事件如何分发给扩展。
- `index.ts`：导出边界。

先读类型，再看 runner。不要从 loader 的 jiti 细节开始。

## 第九站：MCP 与 Codemode

MCP：

```text
packages/mcp/src/
packages/coding-agent/src/extensions/mcp/
```

先读 `client.ts` 的 `connect()`、`listTools()`、`callTool()`，再读 `naming.ts`、`input-schema.ts`、`output-limit.ts`。

Codemode：

```text
packages/codemode/src/
packages/coding-agent/src/extensions/codemode/
```

先理解沙箱边界，再看工具如何暴露给脚本。

## 第十站：界面与协议

TUI：

```text
packages/tui/src/tui.ts
packages/tui/src/components/
```

先理解：

```text
Component.render(width) -> string[]
```

以及差分渲染。不要一开始读所有终端转义序列。

RPC：

```text
packages/coding-agent/src/modes/rpc/rpc-mode.ts
packages/coding-agent/src/modes/rpc/rpc-client.ts
```

重点：

- stdin 命令。
- stdout response / event。
- `id` 关联。
- `agent_settled`。
- stdout 只写协议。

## 一次请求的跨包调用链

```mermaid
sequenceDiagram
    participant U as User
    participant M as main.ts
    participant S as AgentSession
    participant A as Agent
    participant L as agentLoop
    participant P as Provider
    participant T as Tool
    participant D as SessionManager
    U->>M: 输入 / CLI 参数
    M->>S: create runtime + prompt
    S->>D: 读取 branch / 追加 entry
    S->>A: agent.prompt(messages)
    A->>L: agentLoop()
    L->>P: stream(request)
    P-->>L: text / toolCall
    L->>T: execute(toolCall)
    T-->>L: toolResult
    L->>D: 保存消息
    L-->>A: agent_end
    A-->>S: events
    S-->>M: events / settled
    M-->>U: TUI / JSON / RPC
```

这张图是阅读主线的骨架。每读到一个新模块，先问它在图中的位置。

## 按问题定位

```mermaid
flowchart TD
    Q["我有一个问题"] --> Kind{"哪类?"}
    Kind -->|启动/模式| Main["main.ts"]
    Kind -->|模型/认证| AI["ai/models.ts + providers"]
    Kind -->|循环/工具| Loop["agent/agent-loop.ts"]
    Kind -->|Session/恢复| Store["session-manager.ts"]
    Kind -->|产品行为/队列| Session["agent-session.ts"]
    Kind -->|扩展| Ext["core/extensions/"]
    Kind -->|MCP| MCP["mcp/ + extensions/mcp/"]
    Kind -->|终端渲染| TUI["tui/"]
    Kind -->|RPC/SDK| Mode["modes/rpc/ + core/sdk.ts"]
```

## 建议阅读节奏

第一遍：

```mermaid
flowchart LR
    Main["main.ts"] --> Session["agent-session.ts<br/>prompt / _startRun"]
    Session --> Loop["agent-loop.ts"]
    Loop --> Manager["session-manager.ts<br/>getBranch / projection"]
```

第二遍：

```mermaid
flowchart LR
    Tools["tools/"] --> Extensions["extensions/"]
    Extensions --> MCP["mcp/"]
    MCP --> Codemode["codemode/"]
```

第三遍：

```mermaid
flowchart LR
    TUI["tui/"] --> RPC["rpc/"]
    RPC --> Advanced["durable / chord / p4（选读）"]
```

每遍只回答一个问题，不要试图一次读完全部。

## 练习

### 练习一：画自己的调用链

从 `main.ts` 开始，找到一次 interactive prompt 经过的 8 个关键函数，画成时序图。不要抄本章，自己从源码找。

### 练习二：跟一个工具

选 `read` 工具，回答：

1. 参数如何校验？
2. 路径如何解析？
3. `AbortSignal` 传到哪里？
4. 结果如何进入 Session？
5. 渲染函数在哪里？

### 练习三：跟一次 compaction

从 `agent_end` 后的自动 compaction 开始，找到：

1. 触发条件。
2. 摘要如何生成。
3. `compaction` entry 如何写入。
4. 下一次请求如何跳过旧消息。

## 自测

1. 为什么先读类型定义？
2. `agent-session.ts` 和 `agent-loop.ts` 的职责边界是什么？
3. Session 的 `leafId` 在恢复中起什么作用？
4. 为什么不要从 TUI 或 Chord 开始读？
5. RPC 与 SDK 共用哪些核心对象？

6. 为什么用符号搜索而不是行号？
7. 为什么按问题定位比按目录顺序读有效？


### 参考答案

::: details 第 1 题 · 类型比实现更稳定
TypeScript 项目里类型定义变动的频率远低于实现细节，先读 `packages/agent/src/types.ts`、`packages/ai/src/types.ts` 这类文件，可以先拿到字段名和 tagged union 的形状，知道“数据长什么样”。

有了字段表，再去读函数时就只需判断“这里怎么填这些字段”，不必在几百行实现里反推数据结构。反过来先读实现，容易把某个分支的临时写法当成协议，读完仍然说不清一条消息的完整形态。
:::

::: details 第 2 题 · 编排层与循环层的分工
`agent-session.ts` 是产品编排层：它处理用户输入、扩展命令与钩子、Skill 与 Prompt Template 展开、model 与 auth 校验、steering / followUp 队列、retry、compaction，最后才调用 `agent.prompt()`，并在 `agent_settled` 时收尾。

`agent-loop.ts` 是低层循环：只管一个 turn 的 `transformContext` → `convertToLlm` → Provider 流式请求 → 工具执行 → `finishTurn` 这一段，不关心产品语义。所以“为什么这次请求没发出去”通常查前者，“为什么这一轮没有结束”查后者。
:::

::: details 第 3 题 · `leafId` 决定恢复出哪条分支
Session 是追加式树，`leafId` 指向当前活跃分支的末端。加载时先建 `byId` 索引与 `leafId`，再由 `getBranch(leaf)` 从 leaf 沿 parent 回溯出消息序列，交给 `buildSessionProjection()` 转成上下文。

因此恢复后看到的是 leaf 的回溯路径，而不是文件里的全部 entry；`branch()` 只移动 leaf 指针。恢复了错误的分支，几乎总是 leaf 不对，而不是消息丢了。
:::

::: details 第 4 题 · 先跟主链路，别从局部开始
TUI、Chord、Durable、`apps/p2`、`apps/p4` 这些都是主链路之外的局部实现或高级案例：TUI 关心 `Component.render(width)` 与差分渲染，Chord 关心按键绑定，都不是理解“一次请求如何走完”的前置条件。

从它们开始读，会在终端转义序列和渲染细节里迷路，还容易误以为它们是运行时依赖。正确顺序是 `main.ts` → `agent-session.ts` → `agent-loop.ts` → `session-manager.ts`，先把调用链打通，再按问题回到局部。
:::

::: details 第 5 题 · RPC 与 SDK 共用的核心对象
两者都建立在同一套 core 服务上：`createAgentSession()` / `createAgentSessionRuntime()` 装配出的 `AgentSession`，以及它背后的 `SessionManager`（读写 JSONL）、`SettingsManager`（用户与项目设置）、`ModelRegistry`（模型与认证）、tool registry（工具注册与激活）和 extension runner（扩展生命周期）。

差别只在最外层：SDK 由宿主代码直接调用这些对象并订阅事件；RPC 把它们包成 stdin 命令与 stdout 的 response / event，用 `id` 关联请求，并用 `agent_settled` 表示真正空闲。所以调试 RPC 的问题，常常要回到 `AgentSession` 这一层看。
:::


::: details 第 6 题 · 行号会随提交漂移

源码改动会让行号失效，复制的行号很快指向别处；函数名、类型名和事件名才是稳定锚点。

仓库里还有大量同名模式（不同包都有 `index.ts`），符号搜索配合包名更精确。

:::

::: details 第 7 题 · 主链路只占很小一部分

目录顺序把渲染、协议、实验应用和核心循环混在一起，读完仍说不清“一次请求怎么走完”。

带着具体问题（请求、循环、工具、Session、扩展）进入对应站点，能立刻建立因果链，再按兴趣支线扩展。

:::

## 下一章

下一章是分级练习册，把全书概念变成可验收的任务。
