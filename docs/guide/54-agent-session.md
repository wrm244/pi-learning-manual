---
title: "第 54 章 AgentSession 会话编排"
description: "前面几章分别看了低层 Agent Loop、工具执行和 Session 存储。本章把三者接起来，理解 `AgentSession` 为什么存在：它拥有哪些状态，和 `Agent`、`SessionManager` 分别是什么关系；…"
---

# 第 54 章 AgentSession 会话编排

## 本章目标

前面几章分别看了低层 Agent Loop、工具执行和 Session 存储。本章把三者接起来，理解 `AgentSession` 为什么存在：

- 它拥有哪些状态，和 `Agent`、`SessionManager` 分别是什么关系。
- `prompt()`、`steer()`、`followUp()`、`abort()`、`dispose()` 的真实语义。
- 为什么一次 `prompt()` 可能启动多个低层 run。
- 为什么宿主必须等待 `agent_settled`，而不是 `agent_end`。
- 重试、Compaction 和队列消息如何插入主流程。

## 前置知识

- 读完第 43、46、48、51、53 章。
- 理解 Agent、SessionManager 和工具执行各自的职责。
- 知道 `agent_end` 不是最终空闲信号。

## 关键术语

| 术语 | 含义 |
|---|---|
| `AgentSession` | 把 Agent、Session、工具、扩展、压缩和重试编排在一起的长期对象 |
| `prompt()` | 提交一条新输入并决定是否启动或插入 run |
| follow-up / steering | 运行末尾追加 / 运行中修正 |
| 后处理 | run 结束后处理重试、压缩和队列的阶段 |
| `agent_settled` | 所有自动后续结束后的稳定点 |
| `dispose()` | 失效扩展上下文、解绑监听并释放资源 |

## 源码位置

```text
packages/coding-agent/src/core/agent-session.ts
packages/coding-agent/src/core/agent-session-services.ts
packages/coding-agent/src/core/sdk.ts
packages/coding-agent/docs/sdk.md
```

关键导出包括 `AgentSession`、`AgentSessionEvent`、`PromptOptions`、`PromptDisposition` 和 `AgentSessionConfig`。

## 它在系统中的位置

```mermaid
flowchart TD
    UI["TUI / RPC / SDK / print"] --> Session["AgentSession"]
    Session --> Agent["Agent runtime"]
    Session --> Manager["SessionManager"]
    Session --> Settings["SettingsManager"]
    Session --> Tools["tool registry / loadout"]
    Session --> Ext["extension runner"]
    Agent --> Loop["agent loop"]
    Loop --> Provider["Provider stream"]
    Loop --> ToolExec["tool execution"]
    Session --> Manager
```

`AgentSession` 不是“模型客户端”，也不是简单的消息数组。它是 Pi 的一次会话编排层，负责把用户输入、持久化历史、模型选择、工具、扩展和恢复策略组合在一起。

分工可以概括为：

| 对象 | 负责 |
|---|---|
| `Agent` | 发请求、执行工具、产生低层事件 |
| `SessionManager` | 保存追加式消息树，重建当前上下文 |
| `AgentSession` | 处理输入、排队、压缩、重试、扩展和 run 生命周期 |
| `AgentSessionRuntime` | 在不退出进程的情况下替换当前 `AgentSession` |

## 一个 Session 拥有什么

从源码结构看，`AgentSession` 持有或协调：

- 一个 `Agent`。
- 一个 `SessionManager`。
- 一个 `SettingsManager`。
- 当前模型和 thinking level。
- 工具注册表、工具集合或 loadout。
- 扩展运行器和扩展上下文。
- steering 与 follow-up 队列。
- Compaction、自动重试、branch summary 的状态。
- system prompt 生成所需的信息。

这些状态不应该由 UI 自己复制一份。UI 通过方法和事件读取权威状态，否则模型已经切换、历史已经压缩，界面却还显示旧值。

## `prompt()` 先做决策

`prompt(text, options?)` 接收文本和可选的 `PromptOptions`。实际先做的不是“立刻请求模型”，而是一串输入决策：

```mermaid
flowchart TD
    A["prompt(text)"] --> B{"扩展 slash command?"}
    B -->|是| H["执行扩展命令"]
    B -->|否| C{"正在 compaction / branch summary?"}
    C -->|是| X["抛出错误"]
    C -->|否| D["运行 input 扩展钩子"]
    D --> E["展开 /skill:name"]
    E --> F["展开 prompt template"]
    F --> G{"当前在 streaming?"}
    G -->|是| S{"指定 steer 或 followUp?"}
    S -->|否| X2["拒绝，不能猜测"]
    S -->|是| Q["加入对应队列"]
    G -->|否| M["校验 model 与 auth"]
    M --> N["再次检查 streaming"]
    N --> R["_startRun()"]
```

几个容易忽略的边界：

- 扩展命令优先于普通 prompt，也优先于同名模板。
- 正在压缩或生成 branch summary 时，普通输入会失败，而不是悄悄并发修改上下文。
- 空闲状态下的 `prompt()` 也可能在异步校验期间遇到另一个 prompt 启动。源码会在校验后再次检查 streaming，避免同一 tick 启动两个 run。
- streaming 期间再次 `prompt()` 必须传入 `streamingBehavior: "steer"` 或 `"followUp"`。

```ts
await session.prompt("先检查现有实现", {
  streamingBehavior: "steer",
});
```

如果省略这个选择，Pi 不会猜测用户想“插话”还是“排队等结束”，而是拒绝请求。

## `PromptDisposition`

某些输入不会真的启动 Agent run。`preflightResult` 可以看到输入的处理结果：

```ts
type PromptDisposition = "handled" | "queued" | "started";
```

| 值 | 含义 |
|---|---|
| `handled` | 扩展命令或 input handler 消费了输入，没有因它启动 run |
| `queued` | 输入被放进 steering 或 follow-up 队列 |
| `started` | 输入被接受并启动一次运行 |

注意，`started` 只表示 run 开始，不表示模型已经完成。`prompt()` 的 Promise 通常要等这次运行及其自动重试结束才 resolve。

### AgentSession 像总调度室

| 角色 | 类比 | 负责 |
|---|---|---|
| `Agent` | 发动机 | 一次 run 的消息流、工具调用与事件 |
| `SessionManager` | 账本 | 会话的追加、分支、投影与持久化 |
| `AgentSession` | 调度室 | 决定何时启动 run、注入输入、重试与压缩 |
| 扩展 | 外挂设备 | 在特定边界拦截、修改或记录事件 |

读源码时先问“这是谁的职责”：工具权限属于 Agent/Session 层，事件订阅属于 Extension 层，而“这一轮结束之后要不要自动再跑一次”属于 AgentSession 的后处理层。

## `_startRun()` 主链路

源码把内部启动逻辑集中在 `_startRun()`。可以按下面的顺序读：

```mermaid
sequenceDiagram
    participant S as AgentSession
    participant E as Extensions
    participant A as Agent
    participant P as Provider
    S->>S: _prepareRun()
    S->>S: 必要时 compaction
    S->>E: before_agent_start
    E-->>S: 可修改 system prompt / 注入消息
    S->>A: agent.prompt(...)
    loop 每个 turn
        A->>P: 请求
        P-->>A: 文本 / thinking / tool calls
        A->>A: 执行工具并回填结果
    end
    A-->>S: agent_end
    S->>S: 重试 / overflow 恢复 / 压缩 / 处理队列
    alt 还有工作
        S->>A: agent.continue()
    end
    S->>E: agent_before_settle
    S-->>S: agent_settled
```

源码中的顺序包含更多细节：

1. `_prepareRun()` 准备本次运行所需状态。
2. 必要时先做 Compaction。
3. 触发 `before_agent_start`，扩展可以修改 system prompt 或提供消息。
4. 构造用户消息或自定义消息。
5. 加入 pending 的 next-turn 消息和扩展注入消息。
6. 生成 system prompt 补丁。
7. 调用 `agent.prompt()`。
8. 运行结束后执行 `_handlePostAgentRun()`，处理重试、压缩和队列。
9. 如果还有后续工作，调用 `agent.continue()`。
10. 经过 `agent_before_settle` 扩展边界。
11. 发出 `agent_settled`。

这解释了一个核心事实：`AgentSession` 的“一次 prompt”可以包含多个低层 `agent_start` / `agent_end`。

## steering 与 follow-up

两者都是“运行中继续输入”，但插入时机不同。

### steering

steering 消息在当前 assistant turn 及它触发的工具调用完成后、下一次模型请求前进入。适合：

- 发现模型方向不对，立即纠正。
- 补充一个正在执行的任务约束。
- 在下一轮请求前加入新证据。

```ts
const result = await session.steer("不要修改生成文件，只改 src");
```

### follow-up

follow-up 等当前 run 的 pending work 完成后才进入。适合：

- 当前任务完成后再做下一件事。
- 不希望打断当前工具链的追加请求。

```ts
const result = await session.followUp("完成后总结修改了哪些文件");
```

两者的返回值都是：

```ts
"queued" | "handled"
```

`handled` 表示扩展消费了输入；`queued` 表示它进入了队列。它不保证消息一定保持排队，因为后续可能被清空、取消或分支切换影响。

## `agent_end` 与 `agent_settled`

这是 Pi 学习中最重要的一组区别之一。

`agent_end` 只表示一个低层 agent run 结束。之后仍可能发生：

- 自动重试。
- Context overflow 恢复。
- Compaction 后再次请求。
- steering 消息。
- follow-up 消息。
- 宿主排队的新工作。

`agent_settled` 才表示 Pi 已经处理完这些自动后续工作，不会在没有新的外部输入时继续。

```mermaid
stateDiagram-v2
    [*] --> Running
    Running --> AgentEnd: 低层 run 结束
    AgentEnd --> Running: 重试 / 恢复 / 队列
    AgentEnd --> Settling: 没有自动后续
    Settling --> Running: agent_before_settle 要求继续
    Settling --> Settled: 不再自动继续
    Settled --> [*]
```

因此，RPC 客户端和 SDK 宿主都应该以 `agent_settled` 作为“这轮工作彻底完成”的信号。

## `abort()` 与 `dispose()`

`abort()`：

- 中止当前 Agent run。
- 停止自动重试、Compaction 和 branch summary 等正在进行的工作。
- 等待 Session 回到 idle。

它不负责销毁 Session。用户仍可以继续发下一条 prompt。

`dispose()`：

- 中止或清理当前工作。
- 让扩展上下文失效。
- 解绑 agent 事件。
- 移除监听器并释放会话资源。

调用 `dispose()` 后不应继续使用这个 `AgentSession`。SDK 示例通常把 `dispose()` 放在 `finally` 中。

## 主要事件

`AgentSessionEvent` 包含低层 `AgentEvent`，并增加了会话级事件。

| 事件 | 作用 |
|---|---|
| `agent_start` | 一个低层 run 开始 |
| `agent_end` | 一个低层 run 结束，但不是最终 idle |
| `agent_settled` | 不会自动继续 |
| `turn_start` / `turn_end` | 一轮模型回复及其工具结果 |
| `message_start` / `message_update` / `message_end` | 消息生命周期 |
| `tool_execution_*` | 工具执行过程 |
| `queue_update` | steering / follow-up 队列变化 |
| `compaction_start` / `compaction_end` | 压缩开始和结束 |
| `entry_appended` | 扩展追加了 Session entry |
| `session_info_changed` | 会话显示信息变化 |
| `thinking_level_changed` | thinking level 改变 |
| `auto_retry_start` / `auto_retry_end` | 自动重试 |
| summarization retry 事件 | 压缩或摘要重试 |
| `bash_execution_update` | RPC 等接口的 bash 流式输出 |

事件不是日志装饰。UI 必须根据这些事件更新状态，而不是自己推断模型是否结束。

## 一个安全的宿主写法

```ts
const unsubscribe = session.subscribe((event) => {
  if (event.type === "agent_settled") {
    console.log("当前工作已完全结束");
  }
});

try {
  await session.prompt("检查这个仓库");
} finally {
  unsubscribe();
  session.dispose();
}
```

这里不要把 `agent_end` 当成完成回调。`prompt()` 可能在内部多次等待重试和压缩，宿主不需要手动重发原 prompt。

### 一次输入的生命周期：四道门

1. **`prompt()` 决策门**：校验模型、凭据、当前是否 streaming，决定这输入是启动新 run、steer 还是 follow-up。
2. **run 门**：`agent_start → turn → tool → message_end → agent_end`，扩展在各边界观察或修改。
3. **后处理门**：`agent_end` 之后仍可能自动重试、压缩上下文、处理排队输入，并再次 `agent_start`。
4. **settled 门**：`agent_before_settle` 是最后的机会，`agent_settled` 才是真正稳定。

取消走另一条路：`abort()` 停止当前 run 与自动后续；`dispose()` 则销毁会话，连扩展上下文与监听器一起释放。把“停止”和“销毁”混用，是宿主代码最常见的资源泄漏来源。

## 常见误解

### 误解一：`AgentSession` 就是聊天记录

聊天记录由 `SessionManager` 持久化。`AgentSession` 是运行编排层，二者不是同一个对象。

### 误解二：`prompt()` 返回就代表模型完成

正常情况下它会等待本次运行完成，但事件消费者仍应以 `agent_settled` 判断是否还有自动后续。RPC 的 `prompt` response 则更早，只表示命令被接受。

### 误解三：`abort()` 会删除消息

不会。它停止正在运行的工作；已经写入 Session 的历史仍然存在。

### 误解四：可以在 streaming 时随便再次 prompt

不行。必须明确使用 `steer` 或 `followUp`，否则宿主是在让 Pi 猜测意图。

## 自测

1. `AgentSession` 与 `Agent`、`SessionManager` 的职责分别是什么？
2. 为什么 `prompt()` 校验模型和凭据后还要再检查一次 streaming？
3. steering 和 follow-up 分别在哪一个边界进入？
4. `agent_end` 后为什么可能继续出现 `agent_start`？
5. `abort()` 和 `dispose()` 有什么不同？
6. 一个 RPC 客户端应在什么事件后结束等待？

7. steering 与 follow-up 同时存在时，谁先被消费？
8. 为什么 `dispose()` 之后不能再使用扩展上下文？

### 参考答案

::: details 第 1 题 · 三个对象的职责
`Agent` 负责发 Provider 请求、执行工具、产生低层事件；`SessionManager` 负责保存追加式消息树并重建当前上下文；`AgentSession` 是编排层，处理输入、steering / follow-up 排队、Compaction、自动重试、扩展和 run 生命周期。

`AgentSession` 持有 Agent、SessionManager、SettingsManager、当前模型与 thinking level、工具集合、扩展运行器、消息队列和压缩/重试状态。它不是聊天记录：历史由 SessionManager 持久化，UI 应通过方法和事件读权威状态，而不是自己复制一份。
:::

::: details 第 2 题 · 校验后为何再查 streaming
`prompt()` 是异步的：从“当前不在 streaming”的判断，到校验 model 和 auth，中间可能已经让另一个 prompt 启动了 run。如果校验后直接 `_startRun()`，同一个 tick 里就可能出现两个 run。

因此源码在校验后再次检查 streaming；如果此时已经在运行，就必须带上 `streamingBehavior: "steer"` 或 `"followUp"`，否则拒绝请求，而不是替用户猜是插话还是排队。
:::

::: details 第 3 题 · steering 与 follow-up 的边界
steering 在当前 assistant turn 及其触发的工具调用完成之后、下一次模型请求之前进入，适合立即纠正方向、补充任务约束或在下一轮前加入新证据。

follow-up 要等当前 run 的 pending work 完成之后才进入，适合“当前任务做完再做下一件事”，不打断正在执行的工具链。两者返回值都是 `"queued" | "handled"`：`handled` 表示被扩展消费，`queued` 表示进入队列。
:::

::: details 第 4 题 · agent_end 之后的新 run
`agent_end` 只表示一个低层 run 结束。之后 `_handlePostAgentRun()` 仍可能处理自动重试、context overflow 恢复、Compaction 后再次请求、steering、follow-up 以及宿主排队的新工作。

只要还有后续，`AgentSession` 会调用 `agent.continue()`，这是新的低层 run，自然再发一次 `agent_start`。所以“`agent_end` 之后又 `agent_start`”是正常编排；只有 `agent_settled` 才表示这些自动后续都处理完，没有新的外部输入时不会继续。
:::

::: details 第 5 题 · abort 与 dispose
`abort()` 中止当前 Agent run，同时停止自动重试、Compaction 和 branch summary 等正在进行的工作，并等待 Session 回到 idle。它不销毁 Session，用户还能继续发下一条 prompt，已写入的历史也不会被删除。

`dispose()` 更进一步：中止或清理当前工作，让扩展上下文失效，解绑 agent 事件，移除监听器并释放会话资源。调用后这个 `AgentSession` 不应再使用，SDK 示例通常把 `dispose()` 放在 `finally` 里。
:::

::: details 第 6 题 · 为什么等 agent_settled
RPC 客户端应在收到 `agent_settled` 后结束等待。它表示 Pi 已经处理完重试、overflow 恢复、压缩后的再次请求和队列消息，不会在没有新的外部输入时继续工作。

不能用 RPC 的 `prompt` response：它只表示命令被接受或排队，比实际完成早得多。也不能只用 `agent_end`：它只结束一个低层 run，随后还可能因自动后续再次 `agent_start`。提前结束等待会让客户端漏掉后续输出。
:::


::: details 第 7 题 · steering 优先，follow-up 排后

steering 的注入点在当前工具批次结束、下一次模型请求之前；follow-up 要等到没有工具调用、也没有 steering 时才处理。

所以用户中途“换个方向”会先生效，而“写完之后顺便……”要等主线结束。这也解释了为什么 follow-up 不会打断正在写文件的工具。

:::

::: details 第 8 题 · 销毁会解绑监听器并失效上下文

`dispose()` 会把扩展上下文标记为失效、移除监听器、释放相关资源。之后即使还留着某个回调引用，它也不应再访问会话状态。

`abort()` 只停止当前工作，会话仍可继续 `prompt()`；`dispose()` 是会话生命周期的终点，两者不能互换。

:::


## 练习

1. 从 `prompt()` 开始，列出启动一次 run 前的所有校验。
2. 画出 `agent_end → auto retry / compaction → agent_before_settle → agent_settled` 的路径。
3. 在 streaming 中同时调用 `steer()` 和 `followUp()`，记录它们的返回值。
4. 调用 `abort()`，列出它停止的 Agent、重试、压缩和队列工作。
5. 比较 `abort()` 与 `dispose()`，说明为什么销毁后不能继续使用扩展上下文。

## 下一章

下一章拆开 `AgentSession` 发送给模型的第一层内容：系统提示词如何由 section 组成，Skill 如何按需加载，Prompt Template 如何在消息进入 Agent 前展开。
