---
title: "第 43 章 逐步追踪 Agent Loop"
description: "把前几章的消息、工具和流式事件组合成一个完整执行过程。读完后，你应该能沿着真实源码解释：`agent_start` 到 `agent_end` 之间发生了什么；一次 turn 包含哪些步骤；工具结果如何触发下一轮模型请求；…"
---

# 第 43 章 逐步追踪 Agent Loop

## 本章目标

把前几章的消息、工具和流式事件组合成一个完整执行过程。读完后，你应该能沿着真实源码解释：

- `agent_start` 到 `agent_end` 之间发生了什么。
- 一次 turn 包含哪些步骤。
- 工具结果如何触发下一轮模型请求。
- `prepareRequest`、`prepareNextTurn`、`finishTurn` 分别插在哪里。
- 为什么 `agent_end` 不等于整个会话已经空闲。

## 前置知识

- 读完第 40、41、42 章。
- 能区分完整消息和流式增量。
- 知道工具结果必须回填给下一次模型请求。

## 关键术语

| 术语 | 含义 |
|---|---|
| run | 从 `agent_start` 到 `agent_end` 的一次低层执行 |
| turn | run 中一轮“模型回复 + 工具结果”的推进 |
| hook | 在固定位置插入的上下文转换或调度函数 |
| preflight | 工具执行前的查找、参数校验和拦截 |
| finish | 根据本轮结果决定结束、继续还是保持默认调度 |
| settled | Pi 层确认重试、压缩和队列都处理完的最终空闲边界 |

### 把一次 run 想成一场戏

| 概念 | 戏剧类比 | 代码里 |
|---|---|---|
| run | 整场演出 | 一次 `agent.run()` |
| turn | 一幕 | 一次请求 + 工具执行 + 收尾 |
| 事件 | 台词与动作记录 | `agent_start`、`turn_start`、`tool_execution_end` 等 |
| 消息 | 剧本里写下的内容 | user / assistant / toolResult |

一次 run 可以有多幕（turn）：模型请求工具、工具执行、结果送回，幕就继续；`finishTurn` 决定落幕还是再来一幕。

## 三个层次

先区分三个容易混在一起的对象：

| 层次 | 作用 | 关键入口 |
|---|---|---|
| 低层循环 | 发请求、执行工具、发事件 | `agentLoop()`、`agentLoopContinue()` |
| 有状态 Agent | 保存状态、串行处理订阅者、队列控制 | `Agent` 类 |
| Pi 会话编排 | Session、压缩、重试、扩展、UI | `AgentSession` |

本章以 `packages/agent/src/agent-loop.ts` 的 `agentLoop()` 为主，最后说明 Pi 为什么还需要 `agent_settled`。

## 起点

用户输入：

```text
读取 package.json，并告诉我 name 字段。
```

宿主已经有一个 `AgentContext`：

```ts
{
  messages: [
    { role: "system", content: "你是代码助手。", timestamp: ... }
  ],
  tools: [readTool]
}
```

调用 `agent.prompt("读取 package.json，并告诉我 name 字段。")` 后，低层循环大致执行：

```mermaid
flowchart TD
    Start["agent_start"] --> Turn1["turn_start<br/>用户消息进入上下文"]
    Turn1 --> Request["Provider 请求"]
    Request --> HasTool{"assistant 产生 toolCall?"}
    HasTool -->|否| End["turn_end<br/>agent_end"]
    HasTool -->|是| Execute["工具 preflight 与执行"]
    Execute --> Result["toolResult 写回上下文"]
    Result --> Continue{"需要下一 turn?"}
    Continue -->|是| Turn2["下一 turn_start"]
    Turn2 --> Request
    Continue -->|否| End
```

这张图强调“循环如何继续”，不在一条竖线上堆叠每个事件。`message_start`、`message_end`、`tool_execution_end` 等精确顺序由后面的步骤逐个展开。

## 第 1 步：声明工具变化

循环开始时先比较 transcript 中已声明的工具和当前 `context.tools`。如果有差异，会追加一条 system 消息，记录 `toolsAdded` 和 `toolsRemoved`。

为什么要这样做？

因为 Session 是追加式的，工具并不单独保存成“当前状态”变量。模型上下文通过重放 system 消息得到当前工具集。工具增加或移除时，必须留下可重放的变化记录。

如果工具没有变化，不会产生多余消息。

## 第 2 步：`agent_start`

`agent_start` 表示一次 run 开始。它不是每个 turn 都发，而是一次 `prompt()` 或 `continue()` 产生的运行只发一次。

注意“run”和“turn”：

```mermaid
flowchart TD
    Run["一次 run"] --> T1["turn 1<br/>模型请求 + 工具执行"]
    Run --> T2["turn 2<br/>模型请求 + 工具执行"]
    Run --> T3["turn 3<br/>模型最终回答"]
```

有工具调用时通常有多个 turn。没有工具调用时，一次 run 只有一个 turn。

## 第 3 步：`turn_start` 与用户消息

每个 turn 先发 `turn_start`。初始用户消息也走正常消息生命周期：

```text
message_start { message: userMessage }
message_end   { message: userMessage }
```

用户消息没有流式增量，所以 `message_update` 只属于 assistant。

消息一旦加入上下文，后续请求都能看到它。

## 第 4 步：`prepareRequest`

每次 Provider 请求前都会运行 `prepareRequest`，包括第一次。它可以替换本次请求的 context、model 或 thinking level。

Pi 用这个钩子把“规范化后的持久化上下文”装入请求。示意：

```ts
agent.prepareRequest = async ({ context }) => ({
  context: {
    ...context,
    messages: await loadCanonicalMessages()
  }
});
```

关键点：

- 此时 pending 消息已经追加并发过事件。
- 它不轮询 steering 队列。
- 它适合修正“模型应该看到什么”，不适合在内部偷偷启动新的 run。

## 第 5 步：上下文转换

请求前还会经过两个重要函数。

### `transformContext`

可选。接收 `AgentMessage[]`，返回 `AgentMessage[]`，用于裁剪、注入或做 AgentMessage 层的压缩。

```ts
transformContext: async (messages) => {
  return messages.slice(-20);
}
```

它不能抛错或拒绝。失败时应返回原数组或安全替代值，否则低层循环会产生不完整的正常事件序列。

### `convertToLlm`

必需。把内部消息转成 Provider 认识的 LLM 消息：

```ts
convertToLlm: (messages) => messages.flatMap((message) => {
  if (message.role === "ui-note") return [];
  if (message.role === "custom") {
    return [{ role: "user", content: message.text, timestamp: message.timestamp }];
  }
  return [message];
});
```

同样不能抛错。它负责过滤 UI-only 消息，并把自定义角色映射到 `system`、`user`、`assistant` 或 `toolResult`。

最后会规范化上下文，保证发给 Provider 的结构合法。

## 第 6 步：Provider 流

`streamFn` 接收 `TranscriptContext`，返回 `AssistantMessageEventStream`。这里的系统提示和工具声明在 transcript 的 system 消息里，而不是散落在 context 的额外字段。

事件大致是：

```mermaid
flowchart TD
    MS["message_start(assistant)"] --> Start["message_update(start)"]
    Start --> TS["text_start"]
    TS --> TD["text_delta..."]
    TD --> TE["text_end"]
    TE --> CS["toolcall_start"]
    CS --> CD["toolcall_delta..."]
    CD --> CE["toolcall_end"]
    CE --> Done["message_update(done)"]
    Done --> ME["message_end(assistant)"]
```

最终 assistant 消息包含完整工具调用，`stopReason` 通常是 `toolUse`。

## 第 7 步：工具 preflight

assistant `message_end` 处理完成后，才开始工具 preflight。使用 `Agent` 类时，assistant `message_end` 订阅者完成是一个屏障，因此 `beforeToolCall` 能看到已经加入状态的 assistant 消息。

每个调用依次做：

```mermaid
flowchart TD
    Start["tool_execution_start"] --> Find["查找工具"]
    Find --> Validate["解析 / 校验参数"]
    Validate --> Before["beforeToolCall"]
    Before --> Decision{"阻止?"}
    Decision -->|是| Blocked["生成阻止结果"]
    Decision -->|否| Execute["执行工具"]
```

注意事件顺序：`tool_execution_start` 在参数校验和 `beforeToolCall` 之前发出。也就是说，UI 可能先看到“工具开始”，随后才看到被阻止。

## 第 8 步：执行与结果

允许执行时进入工具函数：

```ts
execute(toolCallId, params, signal, onUpdate)
```

工具可以通过 `onUpdate` 发进度，产生 `tool_execution_update`，最终返回 `AgentToolResult`。随后 `afterToolCall` 可以修改结果，最后发 `tool_execution_end`。

工具结束后，会生成 `ToolResultMessage`：

```text
message_start(toolResult)
message_end(toolResult)
```

这些结果与 assistant 的工具调用一起进入上下文。

## 第 9 步：`finishTurn`

assistant 和所有工具结果都完成，但在 `turn_end` 之前，运行：

```ts
finishTurn({ message, toolResults, context, newMessages }, signal)
```

返回值决定调度：

| 返回 | 含义 |
|---|---|
| `undefined` | 保持正常调度 |
| `{ action: "end" }` | 本次 run 在 `turn_end` 后立即结束，不再轮询队列 |
| `{ action: "continue" }` | 确保至少再发一次 Provider 请求 |

如果工具结果、steering 或 follow-up 本来就会触发下一次请求，`continue` 不会额外制造重复请求。否则循环会以当前上下文再请求一次。

错误和 aborted 响应是硬退出，`finishTurn` 的决定会被忽略。

不要无条件返回 `continue`，否则每次回复后都会再请求，形成无限循环。

## 第 10 步：`turn_end`

`turn_end` 携带：

```ts
{
  type: "turn_end",
  message: assistantMessage,
  toolResults: ToolResultMessage[]
}
```

事件中的 `message` 是 assistant 消息，不是任意消息。一个 turn 对应一次 assistant 回复及它引发的工具结果。

如果这一轮工具结果全部 `terminate: true`，可以跳过自动 follow-up 模型请求。但只有整个批次都终止才生效，混合批次仍会继续。

## 第 11 步：下一轮还是结束

循环按顺序检查：

1. 有工具结果吗？有则自然需要再请求。
2. 有 steering 消息吗？有则注入并继续。
3. 没有工具和 steering，有 follow-up 吗？有则注入并继续。
4. `finishTurn` 要求 `continue` 吗？要求则继续一次。
5. 否则结束。

steering 和 follow-up 的队列模式决定一次取一条还是全部。默认是 `one-at-a-time`。

## 第 12 步：`agent_end`

`agent_end` 是低层循环本次 run 的最后一个事件，携带本次 run 产生的消息列表。

它不表示“整个 Pi 会话永远空闲”。原因是：

- 自动重试可能在更高层启动新 run。
- Compaction 可能继续工作。
- 队列、扩展和 UI 任务仍可能处理。
- `agent_end` 的异步订阅者本身也算 run settlement 的一部分。

Pi 层因此定义了 `agent_settled`。它表示 Pi 不会自动继续当前工作，重试、压缩和队列都已完成。前端如果只等待 `agent_end`，可能在重试开始前错误地显示“完成”。

## 一次带两个工具的 trace

模型同时请求读取 `a.txt` 和 `b.txt`，默认并行执行：

```mermaid
sequenceDiagram
    participant H as Agent Loop
    participant M as Provider
    participant A as Tool a
    participant B as Tool b
    H->>H: turn_start
    M-->>H: assistant message_end
    H->>A: tool_execution_start
    H->>B: tool_execution_start
    B-->>H: tool_execution_end（先完成）
    A-->>H: tool_execution_end
    H->>H: result a / result b（按源顺序持久化）
    H->>H: finishTurn → turn_end
    H->>H: turn_start
    H->>M: 再次请求
```

这解释了为什么“完成顺序”和“历史顺序”可以不同，也解释了为什么要用 `toolCallId` 关联。

## 低层 API 的观察性质

直接迭代 `agentLoop()` 的事件流是观察性的：你的事件处理不会自动成为生产端的屏障。也就是说，即使你的 `for await` 处理很慢，循环后续阶段仍可能继续推进。

需要“订阅者处理完再工具 preflight”的语义时，使用 `Agent` 类。它按注册顺序等待异步监听器。

这个区别对 UI 持久化很重要：低层流适合观察，不适合依赖处理顺序来保证状态提交。

## 状态与消息

`Agent` 状态中有：

```ts
interface AgentState {
  model;
  thinkingLevel;
  tools;
  messages;
  readonly isStreaming;
  readonly streamingMessage?;
  readonly pendingToolCalls;
  readonly errorMessage?;
}
```

直接赋值 `agent.state.messages = nextMessages` 会复制顶层数组，但数组里的对象仍共享。`agent.reset()` 可以清空运行状态。不要把“替换数组”误认为“更新 Session 文件”；Pi 的持久化由 `SessionManager` 负责。

### 读 trace 的三条线索

面对一长串事件，按三条线索拆：

1. **消息边界**：`message_start` → 若干 update → `message_end`，看哪条消息正在进行。
2. **请求快照**：`prepareRequest` 前后看上下文，确认模型实际收到了什么。
3. **调度决策**：`finishTurn` 返回什么，决定本轮结束还是继续；`agent_end` 只是循环退出，不等于所有后台工作都结束。

初学者最容易把“工具调用事件”当成“工具执行完成事件”。记住：`toolcall_end` 只是模型说完了申请，执行发生在宿主侧，对应的是 `tool_execution_end`。

## 用伪事件记录器学习

不调用真实模型，也可以写一个记录器：

```js
function formatEvent(event) {
  switch (event.type) {
    case "agent_start":
      return "RUN 开始";
    case "turn_start":
      return "  TURN 开始";
    case "message_start":
      return `    消息开始: ${event.message.role}`;
    case "message_end":
      return `    消息结束: ${event.message.role}`;
    case "tool_execution_start":
      return `    工具开始: ${event.toolName}`;
    case "tool_execution_end":
      return `    工具结束: ${event.toolName}, error=${event.isError}`;
    case "turn_end":
      return `  TURN 结束: ${event.toolResults.length} 个结果`;
    case "agent_end":
      return `RUN 结束: ${event.messages.length} 条新消息`;
    default:
      return `    ${event.type}`;
  }
}
```

把第 41 章模拟的两个工具结果插进去，检查自己的 trace 是否符合事件顺序。这个练习比只记术语更有效。

## 常见误解

1. **一个 `turn` 就是一条消息。**  
   不是。一个 turn 包含一次 assistant 回复和它引发的全部工具结果。

2. **`message_end` 后一定立刻结束。**  
   不是。assistant `message_end` 后还要 preflight 和执行工具。

3. **`toolcall_end` 表示工具执行结束。**  
   不是。它只表示模型写完了调用参数。

4. **`agent_end` 就是最终空闲。**  
   不是。Pi 层还要看 `agent_settled`。

5. **`finishTurn` 是“清理函数”。**  
   不是。它决定这一轮之后是否继续请求，清理应由明确的资源边界处理。

6. **低层事件流会等待异步监听器。**  
   只有 `Agent` 类的订阅者语义提供该屏障。

## 源码定位

```text
packages/agent/src/agent-loop.ts
  agentLoop
  agentLoopContinue
  runLoop / provider 请求 / 工具执行
packages/agent/src/agent.ts
  Agent
  prompt
  continue
  subscribe
  waitForIdle
packages/agent/src/types.ts
  AgentLoopConfig
  AgentEvent
  FinishTurn
  PrepareRequest
  PrepareNextTurnContext
packages/agent/README.md
  事件序列和钩子语义
```

```bash
rg -n "prepareNextTurn|prepareRequest|finishTurn|agent_end|tool_execution_start" packages/agent/src/agent-loop.ts
```

## 自测

1. 一次 run 和一次 turn 的区别是什么？
2. 为什么用户消息只有 `message_start` 和 `message_end`？
3. `toolcall_end` 后发生了什么？
4. `finishTurn` 的三个返回路径分别如何影响调度？
5. 工具完成顺序和历史结果顺序为什么可能不同？
6. 为什么 Pi 不能只依赖 `agent_end` 判断任务完成？
7. `turn_end` 与 `agent_end` 在含义上有什么不同？
8. steering 和 follow-up 为什么能让同一轮继续？


### 参考答案

::: details 第 1 题 · run 与 turn 的边界
**run** 是一次 `prompt()` 或 `continue()` 触发的完整运行，从 `agent_start` 到 `agent_end`，内部可以包含多个 turn；**turn** 是一次模型请求及其产生的 assistant 回复、工具调用和工具结果，从 `turn_start` 到 `turn_end`。

没有工具调用时，一次 run 只有一个 turn；模型连续调用工具时，一次 run 会有多个 turn。判断边界看事件：`turn_end` 只结算一轮，`agent_end` 才结算这次 run。
:::

::: details 第 2 题 · 用户消息为什么没有流式事件
用户消息由宿主一次性构造完成，内容是完整的字符串或内容块，不存在“边生成边到达”的过程，因此没有 `message_update` 增量，只发 `message_start` 和 `message_end` 标记它进入 transcript。

这两个事件的价值在于让订阅者（UI、持久化、扩展）看到消息的生命周期，而不是为了传输文本。只有 assistant 消息会经历 `text_start` / `text_delta` / `text_end` 等流式阶段；工具结果同样只有开始和结束。
:::

::: details 第 3 题 · `toolcall_end` 之后发生什么
`toolcall_end` 表示某个工具调用的参数已经流式接收完整；随后 assistant 消息以 `message_update(done)` 收尾并发出 `message_end`，此时 `stopReason` 通常是 `toolUse`。

接着进入工具 preflight：按调用顺序先发 `tool_execution_start`，再查找工具、解析并校验参数、执行 `beforeToolCall`；被允许的调用真正执行，可能产生 `tool_execution_update`，最后经 `afterToolCall` 修改并发出 `tool_execution_end`。每个结果再以 `message_start` / `message_end` 写成 `ToolResultMessage`，全部完成后才运行 `finishTurn`、发 `turn_end`。
:::

::: details 第 4 题 · `finishTurn` 的三个返回路径
- `undefined`：保持正常调度，由循环继续判断“有工具结果 / steering / follow-up 就再请求，否则结束”。
- `{ action: "end" }`：本轮 `turn_end` 后立即结束这次 run，不再轮询 steering、follow-up 队列。
- `{ action: "continue" }`：确保至少再发一次 Provider 请求；如果工具结果或队列本来就会触发下一轮，不会重复制造请求。

`continue` 不能无条件返回，否则每次普通回答后都会再请求一次，形成停不下来的循环；错误和 aborted 响应属于硬退出，`finishTurn` 的返回值会被忽略。
:::

::: details 第 5 题 · 完成顺序与历史顺序
并行的工具同时启动，结束时间取决于各自的 I/O 和计算，所以 `tool_execution_end` 的到达顺序可能和声明顺序不同；但 transcript 必须可重放、可比较，工具结果要按 assistant 原始 `toolCall` 的顺序写入，并用 `toolCallId` 关联。

因此“谁先执行完”只影响 UI 的实时反馈，“结果在历史中的位置”由源顺序决定。若按完成顺序落盘，同一段对话在重放时结构会变化，缓存、压缩和测试都会不稳定。
:::

::: details 第 6 题 · 为什么不能只看 `agent_end`
`agent_end` 只是低层循环这次 run 的结束，不代表 Pi 会话已经空闲：自动重试可能马上开启新 run，Compaction 可能仍在工作，steering / follow-up 队列、扩展任务和 `agent_end` 的异步订阅者也可能是 settlement 的一部分。

Pi 因此在更高层提供 `agent_settled`，表示“不会自动继续当前工作”。前端如果只等 `agent_end` 就显示完成，可能在重试开始前错误地闪现“已完成”，随后又出现新的输出。
:::

::: details 第 7 题 · 一幕结束 vs 整场结束

`turn_end` 表示一次请求—执行—收尾的周期结束，后面可能还有下一幕（工具结果回来后再请求）。`agent_end` 表示整个 run 的消息循环退出。

而且 `agent_end` 之后仍可能有 Pi 层的后续工作，所以判断“任务真的完成了”要看更高层的状态，而不是只看这个事件。

:::

::: details 第 8 题 · 新输入改变了“该不该继续”

steering 是运行途中插入的用户指令，follow-up 是系统在特定条件下安排的下一条输入。它们都让本轮结束后还有事要做，因此调度器不会直接退出。

区别在于来源：steering 来自用户（可用于中途纠偏），follow-up 来自系统安排；两者都要先进入消息历史，再触发下一次请求。

:::
## 练习

1. 用伪事件记录器手写一次包含文本、两个 Tool Call 和两个 Tool Result 的事件序列。
2. 在序列中标注每条用户消息、assistant 消息和 toolResult 的 `message_start` / `message_end`。
3. 给 `finishTurn` 设计三种返回值，分别预测下一轮是否继续。
4. 把“工具完成顺序”和“工具结果消息顺序”画成两条不同的时间线。
5. 阅读 `agentLoop()`，找出 `agent_end` 之后仍可能继续工作的 Pi 层逻辑。

## 下一章

[第 44 章 工具执行、并发与拦截](44-tool-execution.md) 会深入并行执行、`beforeToolCall`、`afterToolCall`、错误转换和提前终止。
