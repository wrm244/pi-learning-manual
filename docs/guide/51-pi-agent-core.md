---
title: "第 51 章 pi-agent-core：Agent 运行时"
description: "把“模型接口”提升为“有状态 Agent”：`Agent` 保存哪些状态；run、turn、message、tool execution 的边界；`prepareRequest`、`transformContext`、…"
---

# 第 51 章 pi-agent-core：Agent 运行时

## 本章目标

把“模型接口”提升为“有状态 Agent”：

- `Agent` 保存哪些状态。
- run、turn、message、tool execution 的边界。
- `prepareRequest`、`transformContext`、`convertToLlm`、`finishTurn` 的位置。
- 队列、取消、错误和 `waitForIdle()` 的关系。
- 为什么上层 Pi 还要在 `agent_end` 之后等待 `agent_settled`。

如果你只想先掌握原理，可以只读第 40 到 49 章；如果你要读 Pi 源码，这一章必须和第 43、44、46 章一起读。

## 前置知识

- 读完第 40 到 49 章。
- 能读类、事件监听器和可辨识联合。
- 知道工具执行和 Session 不是同一层。

## 关键术语

| 术语 | 含义 |
|---|---|
| `Agent` | 保存状态、串行化运行并暴露订阅接口的有状态封装 |
| `AgentLoop` | 真正调度模型请求和工具执行的低层循环 |
| run / turn | 一次完整执行 / 其中一轮模型与工具推进 |
| 事件订阅 | 通过 `subscribe()` 接收运行状态变化的接口 |
| `waitForIdle()` | 等待当前 Agent 工作稳定的方法 |
| `agent_end` | 低层 run 结束，不包含上层重试与压缩 |

### core 与 Session 的分工像发动机与整车

| 层 | 类比 | 负责 |
|---|---|---|
| `pi-agent-core` | 发动机 | 一次 run 的消息流、工具执行、队列、事件 |
| `pi-agent`（AgentSession） | 整车 | 自动重试、Compaction、settled、持久化 |
| `coding-agent` | 装好的车 + 仪表盘 | TUI、RPC、CLI 启动、用户交互 |

读源码时先认准是哪一层：看到 `agent_end` 通常是 core 的低层事件；看到 `agent_settled` 则是 Session 层的高层信号。

## pi-agent-core 的定位

`@earendil-works/pi-agent-core` 提供：

- `Agent` 类。
- 低层 `agentLoop()` / `agentLoopContinue()`。
- Agent 消息、工具、事件类型。
- 工具执行、并行调度、取消和队列。
- 与 `pi-ai` 的适配。

它不提供：

- JSONL Session 文件。
- Compaction 的默认摘要策略。
- 扩展系统。
- TUI。
- RPC。

这些是 `coding-agent` 层的职责。`agent` 包保持相对通用，其他应用也可以直接使用。

源码：

```text
packages/agent/src/agent.ts
packages/agent/src/agent-loop.ts
packages/agent/src/types.ts
packages/agent/README.md
```

## Agent 的状态

`Agent` 至少有这些状态：

```ts
{
  model,
  thinkingLevel,
  tools,
  messages,
  isStreaming,
  streamingMessage?,
  pendingToolCalls,
  errorMessage?
}
```

### `messages`

存放 `AgentMessage[]`。它可以包含标准 LLM 消息，也可以包含应用自定义角色。

LLM 不认识自定义角色，所以请求前必须经过 `convertToLlm()`。

### `tools`

当前可执行工具集合。工具声明会进入模型上下文，但声明和可执行对象不是同一件事：

- 声明告诉模型“有哪些工具、参数是什么”。
- `AgentTool` 提供真正的 `execute()`。
- 工具变化最终要反映到 transcript 的 system 消息中。

### `model` 和 `thinkingLevel`

决定下一次请求使用哪个模型和推理级别。切换模型后，旧消息仍可保留，但不同模型的能力和上下文窗口可能不同。

### `isStreaming`

表示是否仍在处理一次 run。它不只是在等 Provider；工具执行、事件订阅者、自动后续工作都可能在继续。

### `streamingMessage`

流式期间当前的部分 Assistant 消息。适合渲染，不应作为已完成的持久化记录。

## AgentMessage 与 LLM Message

Agent 的内部消息比 LLM 协议更宽：

```mermaid
flowchart TD
    AgentMessage["AgentMessage"] --> System["system"]
    AgentMessage --> User["user"]
    AgentMessage --> Assistant["assistant"]
    AgentMessage --> ToolResult["toolResult"]
    AgentMessage --> Custom["应用自定义角色"]
```

请求前：

```mermaid
flowchart LR
    AM["AgentMessage[]"] --> Transform["transformContext()<br/>可选，裁剪或注入"]
    Transform --> Convert["convertToLlm()<br/>必需，过滤和转换"]
    Convert --> Message["Message[]<br/>发给 Provider"]
```

两个函数的共同要求：不能抛错或拒绝。低层循环依赖它们产生完整事件序列；如果在这里崩溃，调用方可能只看到半截 run。

### `transformContext`

接收 `AgentMessage[]` 和 `AbortSignal`，返回新的数组。典型用途：

- 只保留最近 N 条消息。
- 插入检索到的上下文。
- 把旧工具结果替换成摘要。
- 根据模型上下文窗口裁剪。

它不应该修改原数组内容后偷偷返回同一引用；创建新数组更可预测。

### `convertToLlm`

负责：

- 丢弃 UI-only 消息。
- 把自定义角色转换成 `system`、`user`、`assistant` 或 `toolResult`。
- 保证工具调用和工具结果仍然能配对。

示例：

```ts
const agent = new Agent({
  // ...
  convertToLlm(messages) {
    return messages.flatMap((message) => {
      if (message.role === "ui-note") return [];
      if (message.role === "app-event") {
        return [{
          role: "user",
          content: `[app event] ${message.text}`,
          timestamp: message.timestamp
        }];
      }
      return [message];
    });
  }
});
```

这里的 `app-event` 是为了说明转换思路。真实项目必须先声明该自定义消息类型，不能让 TypeScript 和运行时结构漂移。

## 一次 run 的生命周期

`prompt()` 触发一次 run。基本顺序：

```mermaid
flowchart TD
    AgentStart["agent_start"] --> TurnStart["turn_start"]
    TurnStart --> UserStart["message_start(user)"]
    UserStart --> UserEnd["message_end(user)"]
    UserEnd --> Prepare["prepareRequest"]
    Prepare --> Transform["transformContext"]
    Transform --> Convert["convertToLlm"]
    Convert --> Request["Provider 请求"]
    Request --> AssistantStart["assistant message_start"]
    AssistantStart --> Updates["assistant message_update*"]
    Updates --> AssistantEnd["assistant message_end"]
    AssistantEnd --> Tools["工具执行"]
    Tools --> ToolResult["toolResult message_start / message_end"]
    ToolResult --> Finish["finishTurn"]
    Finish --> TurnEnd["turn_end"]
    TurnEnd --> More{"需要继续?"}
    More -->|是| TurnStart
    More -->|否| AgentEnd["agent_end"]
```

`agent_start` 和 `agent_end` 是一次低层 run 的边界。一个 run 可以有多个 turn。一个 turn 对应一次 Assistant 回复及其工具结果。

不要把 `agent_end` 当成“所有自动工作结束”。上层可能还会：

- 自动重试失败请求。
- 执行 overflow compaction。
- 消费排队的 steering/follow-up。
- 运行扩展的 settle 阶段。

Pi 因此再提供 `agent_settled`。低层 Agent 只负责自己的 run；会话层负责判断还有没有后续工作。

## prepareRequest

每个 Provider 请求前运行，包括第一次：

```ts
agent.prepareRequest = async ({ context }, signal) => {
  return {
    context: {
      ...context,
      messages: await loadCanonicalContext(signal)
    }
  };
};
```

用途：

- 从持久化 Session 重建权威上下文。
- 在请求前安装最新 system prompt 和工具声明。
- 根据模型切换修正消息格式。

它不是队列轮询点。在 `prepareRequest` 运行期间排队的 steering 消息会等到下一个正常轮询点，而不是在这里被偷偷插入。

## Provider 请求

Agent 通过 `streamFn` 调用模型。`streamFn` 接收 transcript context，返回 Assistant 消息事件流。

在 Pi 中通常绑定为：

```ts
streamFn: models.streamSimple.bind(models)
```

Agent 不直接依赖具体 Provider SDK。它只依赖统一的流接口，因此测试可以注入 faux stream。

## Assistant 消息事件

一次 Assistant 回复会经历：

```text
message_start
message_update(start)
message_update(text_start)
message_update(text_delta)*
message_update(text_end)
message_update(toolcall_start)
message_update(toolcall_delta)*
message_update(toolcall_end)
message_update(done)
message_end
```

`message_update` 只属于 Assistant。用户消息和工具结果没有增量，直接 `message_start` 后 `message_end`。

事件订阅者按注册顺序串行等待。一个慢订阅者会拖慢后续事件和 Agent 的 settled 时间。UI 订阅者应该快速处理事件，把昂贵工作交给队列。

## 工具执行

完整机制见第 44 章。这里强调 Agent 核心的边界：

1. Assistant 消息完成后才开始工具 preflight。
2. preflight 串行进行：查找工具、解析参数、发 `tool_execution_start`、运行 `beforeToolCall`。
3. 默认并行执行允许的工具。
4. 每个工具完成就发 `tool_execution_end`。
5. 最终 toolResult 消息仍按 Assistant 源顺序排列。
6. 只要批次中任一工具声明 `executionMode: "sequential"`，整批顺序执行。

如果 Assistant 因为 `stopReason === "length"` 被截断，工具调用参数可能不完整，所有调用都不执行，而是生成错误结果。

## beforeToolCall 与 afterToolCall

`beforeToolCall`：

- 在 `tool_execution_start` 和参数校验之后运行。
- 可返回 `{ block: true, reason?, terminate? }`。
- 适合权限控制、危险命令确认、路径保护。

`afterToolCall`：

- 在工具执行完成之后、最终工具事件之前运行。
- 可替换 `content`、`details`、`isError`、`usage`、`structuredContent`、`terminate`。
- 适合审计、脱敏、结果重写。

不要让钩子静默修改关键语义而不记录。尤其是把错误改成成功，会导致模型看不到真实失败。

## 终止提示

工具结果可以带 `terminate: true`，提示不需要自动 follow-up 模型请求。规则很严格：

```mermaid
flowchart TD
    Results["一批最终工具结果"] --> All{"全部 terminate: true?"}
    All -->|是| Skip["跳过自动 follow-up"]
    All -->|否| Continue["继续正常请求"]
```

混合批次继续正常请求。例如一个工具报告“完成”，另一个工具报告“还有数据”，不能提前结束。

`finishTurn` 也能控制 run：

- `{ action: "end" }`：在当前 turn 结束后结束 run，不再轮询队列。
- `{ action: "continue" }`：确保至少再请求一次。
- `undefined`：保持正常调度。

`continue` 很危险：无条件返回会让每次回复后再请求一次，形成无限循环。只在确实需要额外一次模型判断时使用。

## 队列

Agent 支持 steering 和 follow-up：

- `steer()`：当前 Assistant turn 和工具执行完成后、下一次请求前插入。
- `followUp()`：当前 run 没有工具和 steering 后再处理。

队列有两种模式：

```text
one-at-a-time   默认，一次取一条
all             一次取一批
```

`peekQueuedMessages()` 可以查看但不消费。`reset()` 会清理状态和队列，使用前要确认是否还需要取消正在进行的操作。

### Agent 状态快照速查

| 状态 | 是什么 | 用途 |
|---|---|---|
| `messages` | AgentMessage 数组 | 当前会话的可观察历史 |
| `tools` | 已注册工具 | 决定模型能申请哪些动作 |
| `model` / `thinkingLevel` | 当前模型与思考档位 | 请求路由与生成参数 |
| `isStreaming` | 是否正在流式生成 | UI 状态 |
| `streamingMessage` | 共享的进行中消息 | 增量渲染，不能当最终历史 |

这些状态由 Agent 自己维护；外部代码通过事件和公开方法观察与修改，不要直接改写内部数组。

## 取消与空闲

`abort()`：

- 通知当前 Provider 请求取消。
- 触发工具 kill/取消路径。
- 使当前 run 走向 aborted 结束。

`waitForIdle()`：

- 不取消工作。
- 等到 Agent 不再流式、队列和事件处理都结束。
- 更适合测试和有序关闭。

如果进程收到 SIGINT，应用通常先调用 `abort()`，再等待 `waitForIdle()`，最后释放资源。只调用 `abort()` 就退出，可能丢失尚未写完的 Session 或临时文件。

## 错误状态

Provider 错误会反映在 Assistant 消息的 `stopReason` 和 `errorMessage` 中。Agent 也可能在 `state.errorMessage` 暴露错误。

错误和 aborted 是硬退出：`finishTurn` 的决定会被忽略。不要用 `finishTurn` 试图把失败变成继续，否则会产生不可预测的循环。

重试由上层策略处理。低层 Agent 不应该偷偷重试，因为它不知道幂等性、用户预算和会话恢复规则。

## 与 coding-agent 的关系

```mermaid
flowchart TD
    Session["AgentSession"] --> Storage["管理 Session 文件和压缩"]
    Session --> Extensions["管理扩展 / 工具注册 / 设置"]
    Session --> Agent["调用 Agent"]
    Agent --> Request["发模型请求"]
    Agent --> Tools["执行工具"]
    Session --> Events["把事件转发给 TUI / RPC / SDK"]
```

读取 Agent 事件时，记住两个边界：

1. Assistant 消息和工具执行属于 Agent 核心。
2. 自动重试、Compaction、`agent_settled` 属于 AgentSession。

## 源码阅读顺序

1. `packages/agent/src/types.ts`：AgentMessage、AgentTool、AgentEvent。
2. `packages/agent/src/agent.ts`：状态、队列和公开方法。
3. `packages/agent/src/agent-loop.ts`：turn 调度和工具执行。
4. `packages/agent/README.md`：事件序列和选项。
5. `packages/coding-agent/src/core/agent-session.ts`：看上层如何补上重试、压缩和 settled。

## 自测

1. `agent_start` 和 `agent_settled` 的职责有什么不同？
2. `transformContext` 与 `convertToLlm` 各在哪一步运行？
3. 为什么 `beforeToolCall` 能看到工具已经“开始”，但工具还没执行？
4. 什么情况下批次会强制顺序执行？
5. 为什么 `terminate: true` 必须整个批次一致？
6. `waitForIdle()` 和 `abort()` 分别做什么？
7. AgentMessage 与 LLM Message 为什么要分开？
8. `streamingMessage` 为什么是共享的可变对象？



### 参考答案

::: details 第 1 题 · 低层 run 与会话稳定
`agent_start` / `agent_end` 是 `Agent` 低层 run 的边界，只覆盖模型请求、工具执行和 turn 调度。`agent_start` 表示这次 run 开始，`agent_end` 表示本次 run 不再发 Agent Loop 事件，但**不代表所有自动工作结束**。

`agent_settled` 属于会话层，表示 Pi 不会自动继续当前工作：自动重试、overflow Compaction、steering / follow-up 队列和扩展的 settle 阶段都处理完了。低层 Agent 不知道这些后续工作，判断“可以恢复输入”必须等 `agent_settled`。
:::

::: details 第 2 题 · 两个转换的位置
两者都在每个 Provider 请求前运行，顺序是 `prepareRequest` → `transformContext` → `convertToLlm` → 发请求：

- `transformContext(messages, signal)` 可选，返回新的 `AgentMessage[]`，用于只保留最近 N 条、插入检索上下文、把旧工具结果换摘要、按窗口裁剪。
- `convertToLlm(messages)` 必需，丢弃 UI-only 消息，把自定义角色转成 `system` / `user` / `assistant` / `toolResult`，并保证 tool call 与 tool result 仍能配对，产出 `Message[]`。

两者都不能抛错或拒绝，否则调用方可能只看到半截 run。
:::

::: details 第 3 题 · 已开始但尚未执行
工具 preflight 是串行的：查找工具、解析并校验参数、发 `tool_execution_start`、运行 `beforeToolCall`，之后才真正调用 `execute()`。`beforeToolCall` 正好位于这个缝隙里，所以它能看到“工具已经宣布开始”，但副作用还没有发生。

它返回 `{ block: true, reason?, terminate? }` 就能阻止执行，因此适合权限控制、危险命令确认和路径保护。放到 `afterToolCall` 就晚了，文件可能已经被写。
:::

::: details 第 4 题 · 何时强制顺序
默认是并行执行允许的工具；但只要批次中**任一工具声明 `executionMode: "sequential"`**，整批就改为顺序执行。这是批次级属性，不是只影响那一个工具：因为后续工具可能依赖前一个的结果或共享状态。

另外，preflight 本身总是串行的，并行只发生在实际执行阶段。最终 toolResult 消息仍按 assistant 源顺序排列，与完成顺序无关。
:::

::: details 第 5 题 · 终止必须是整批共识
`terminate: true` 的语义是“不需要再自动发一次 follow-up 模型请求”。只有一批最终工具结果**全部**带 `terminate: true` 时才能跳过请求；只要有一个不是，就必须继续。

混合批次强行终止会漏掉未完成工作：例如一个工具报告“完成”，另一个报告“还有数据”，此时结束 run，模型就再也没机会处理剩余结果。只有所有结果都明确表示无需模型继续时，跳过才是安全的。
:::

::: details 第 6 题 · 取消与等待空闲
`abort()` 是**主动取消**：通知当前 Provider 请求中止，触发工具的 kill/取消路径，使当前 run 走向 `aborted` 结束。它不负责等待所有收尾完成。

`waitForIdle()` 不取消任何工作，只等到 Agent 不再流式、队列和事件处理都结束，更适合测试和有序关闭。收到 SIGINT 的常见顺序是：先 `abort()`，再 `waitForIdle()`，最后释放资源；只 abort 就退出可能丢失尚未写完的 Session 或临时文件。
:::

::: details 第 7 题 · 内部事件比外部协议更丰富

LLM Message 是发给 Provider 的协议格式，只有 system/user/assistant/toolResult。AgentMessage 还要承载自定义事件、上下文编辑、压缩标记等 Session 层信息。

两层之间靠 `transformContext` 和 `convertToLlm` 转换。分开的好处是：新增内部能力不必改 Provider 协议，换 Provider 也不必改 Session 存储。

:::

::: details 第 8 题 · 流式对象要被多处实时更新

事件流不断把 delta 累加到同一个 `streamingMessage` 上，UI 读它、事件监听器也读它。如果每次 delta 都复制一份，订阅者拿到的会是旧对象，界面看不到变化。

代价是这个对象在 `message_end` 前并不稳定：不能写进 Session、不能当最终快照。稳定下来的是转换后的最终 `AssistantMessage`。

:::
## 练习

1. 列出 `Agent` 实例保存的状态，区分消息、工具、队列和订阅者。
2. 从 `Agent.subscribe()` 出发，追踪一个事件如何到达 Pi 的会话层。
3. 比较 `agent_end` 和 `agent_settled` 的出现位置，画出一条完整时间线。
4. 给 `beforeToolCall` 增加一个只允许读取的拦截器，并解释它拿到的参数。
5. 阅读 `agent.ts`，找出防止两个 run 同时改写消息数组的串行机制。

## 下一章

第 52 章从 CLI 入口开始，观察 Pi 如何创建 Session、加载资源并选择 interactive、print、JSON 或 RPC 模式。
