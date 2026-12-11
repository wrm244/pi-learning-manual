---
title: "第 46 章 Steering、Follow-up 与 settled"
description: "理解 Agent 运行期间“用户又说话了”会发生什么：`steer` 和 `followUp` 的差别；为什么 streaming 时的 `prompt()` 必须指定行为；消息何时真正进入模型上下文；`agent_end`、…"
---

# 第 46 章 Steering、Follow-up 与 settled

## 本章目标

理解 Agent 运行期间“用户又说话了”会发生什么：

- `steer` 和 `followUp` 的差别。
- 为什么 streaming 时的 `prompt()` 必须指定行为。
- 消息何时真正进入模型上下文。
- `agent_end`、`agent_before_settle`、`agent_settled` 的层次。
- `abort()`、队列清理和资源释放的关系。

这是把“聊天界面”与“Agent 运行时”连接起来的一章。

## 前置知识

- 读完第 16、28、43 章。
- 理解队列和 `AbortController`。
- 知道一次 run 结束不等于所有后台工作结束。

## 关键术语

| 术语 | 含义 |
|---|---|
| steering | 在 Agent 运行中插入方向修正，影响下一步决策 |
| follow-up | 在 Agent 本要结束时追加的后续任务 |
| 队列 | 暂时保存输入、等待合适注入点的结构 |
| `handled` | 输入已被当前流程消费或处理 |
| `queued` | 输入已接收，等待下一轮或下一次运行 |
| settled | 当前 run、重试、压缩和队列都处理完后的稳定状态 |

### 三种输入像三种打断方式

| 时机 | API | 生活类比 |
|---|---|---|
| Agent 空闲 | `prompt()` | 发一封新邮件，开始新对话 |
| Agent 正在运行 | `steer()` | 开会中途插话，要求改变方向 |
| Agent 本来要结束 | `followUp()` | 散会前说“还有一件事”，追加后续 |

这三种输入不是“同一个函数的三种参数”，而是三种**调度语义**。streaming 时必须显式选择，否则系统会猜测你的意图，行为随版本变化。

## 三种输入时机

用户消息可能出现在三个时刻：

```text
1. Agent 空闲：开始新的 run
2. Agent 正在运行：steering，中途改变方向
3. Agent 本来要结束：follow-up，追加后续任务
```

不同时机不能使用同一个简单队列，因为注入点会影响模型看到什么。

## idle 时的 `prompt()`

当 `session.isIdle` 为真：

```ts
await session.prompt("检查当前测试失败原因");
```

这会开始新的 run。`prompt()` 对被接受的 run 通常会等到运行结束，包括自动重试和后处理；它不是只把字符串放进一个内存数组就返回。

真正发起请求前，`AgentSession` 还会：

```mermaid
flowchart TD
    Slash["扩展 slash command 处理"] --> Input["input 扩展钩子"]
    Input --> Skill["skill command 展开"]
    Skill --> Template["prompt template 展开"]
    Template --> Auth["校验 model / auth"]
    Auth --> Guard["防止同一 tick 启动两个 run"]
    Guard --> Start["_startRun()"]
```

## streaming 时必须显式选择

如果 Agent 正在 streaming，直接：

```ts
await session.prompt("改用另一个方案");
```

会失败。你需要指定行为：

```ts
await session.prompt("改用另一个方案", {
  streamingBehavior: "steer"
});
```

或：

```ts
await session.prompt("完成后顺便写测试", {
  streamingBehavior: "followUp"
});
```

为什么必须显式？因为两者语义完全不同：

- `steer`：尽量在当前工作告一段落后改变方向。
- `followUp`：等当前工作自然停下后再处理。

运行时不应该猜测用户想“打断”还是“追加”。

## `steer()` 与 `followUp()` 的返回值

也可以直接调用：

```ts
const disposition = session.steer("停止当前方案，改读配置");
const next = session.followUp("然后补一条测试");
```

返回值可能是：

```text
"queued"   已进入队列，稍后注入
"handled"  已经被某个处理器立即处理
```

扩展的 `input` 钩子可以返回 `handled`，表示消息被扩展消费，不再进入 Agent 队列。因此不要假设调用后一定会在历史里看到一条普通 user 消息。

## Steering 的注入点

低层循环在 turn 之间检查 steering。重要事实：

```mermaid
flowchart TD
    Tools["当前 assistant 请求的工具调用全部执行完"] --> Inject["注入 steering"]
    Inject --> Next["下一次模型请求看到新指令"]
    Tools --> Batch["assistant turn 与工具结果保持成组"]
```

它不会把一条新用户消息插进正在执行的工具批次中间。一个已经交给模型的 assistant turn 和它的工具结果必须保持成组。

如果工具执行很久，用户输入“停止”，工具不会因为文本到达立即消失。真正的取消需要 `abort()`。Steering 改变的是下一步方向，不是强行终止当前函数。

## Follow-up 的注入点

Follow-up 只在没有更多工具调用、没有 steering 时检查：

```mermaid
flowchart TD
    NoTool["assistant 没有工具调用"] --> NoSteer{"没有 steering?"}
    NoSteer -->|是| HasFollow{"有 follow-up?"}
    HasFollow -->|是| Inject["注入并开始下一 turn"]
    HasFollow -->|否| End["结束"]
    NoSteer -->|否| Wait["等待 steering 注入"]
```

它适合：

- 当前任务完成后再做下一步。
- 用户连续发送多条补充要求。
- Agent 本来要结束，但队列里还有任务。

如果把紧急停止写成 follow-up，模型可能先完成当前长工具，再看到“停止”。

## 队列模式

`Agent` 有：

```ts
agent.steeringMode = "one-at-a-time" | "all";
agent.followUpMode = "one-at-a-time" | "all";
```

默认都是 `one-at-a-time`：

```text
队列: [消息 A, 消息 B]
一次注入: A
下次注入点: B
```

`all` 会一次取完。选择取决于业务：逐步响应适合一条一条，批量补充适合全部注入。

Pi 的设置默认也是 `one-at-a-time`。

## 队列事件

Pi 会发 `queue_update`：

```ts
{
  type: "queue_update",
  steering: ["停止当前方案"],
  followUp: ["完成后写测试"]
}
```

界面用它显示等待中的消息数量。不要通过轮询内部数组获取状态，事件更稳定。

清空队列：

```ts
agent.clearSteeringQueue();
agent.clearFollowUpQueue();
agent.clearAllQueues();
```

清空队列不等于取消当前正在运行的请求或工具。

## `abort()` 做什么

`Agent.abort()` 取消当前操作。`AgentSession.abort()` 的范围更大，会停止或等待：

- 当前 Agent run。
- 自动重试和退避等待。
- 正在进行的 Compaction。
- 分支摘要。
- 后续工作所需的内部状态。

典型流程：

```mermaid
sequenceDiagram
    participant U as 用户
    participant S as AgentSession
    participant P as Provider
    participant T as Tool
    U->>S: Ctrl+C
    S->>S: abort()
    S->>P: AbortSignal
    S->>T: AbortSignal
    P-->>S: 半截回复标记 aborted
    T-->>S: 停止或返回
    S-->>U: 等待清理完成后发出 settled
```

只发出 cancel UI 事件而不等待清理，会留下仍在写的文件、未关闭的连接或迟到事件。

`dispose()` 更进一步：解绑事件监听器、终止工作、清理扩展上下文。它适合应用关闭或不再使用该 session 时。

### abort 与 agent_end 不是一回事

| 概念 | 含义 | UI 能做什么 |
|---|---|---|
| `agent_end` | 消息循环退出 | 可以展示结果，但后台可能还在收尾 |
| `abort()` | 请求停止，取消正在进行的请求与工具 | 进入“正在停止”状态 |
| `agent_before_settle` | 收尾前的最后一道钩子 | 还能决定是否继续（如重试、压缩后重跑） |
| `agent_settled` | 真正稳定下来 | 此时才能安全恢复输入框 |

把“停止按钮”理解成发出取消请求，而不是瞬间断电：工具清理、会话落盘、监听器移除都需要时间。

## 为什么需要 settled

低层 `agent_end` 表示本次 run 不再发 Agent Loop 事件。但 Pi 可能在之后继续：

```mermaid
flowchart TD
    AgentEnd["agent_end"] --> Retry["检查可重试错误"]
    Retry --> Backoff["等待退避"]
    Backoff --> Again["再次 agent.prompt()"]
    Again --> Compact["检查 Compaction"]
    Compact --> Queues["处理队列"]
    Queues --> BeforeSettle["agent_before_settle 扩展边界"]
    BeforeSettle --> Settled["agent_settled"]
```

因此：

```text
agent_end     一次低层 run 结束
agent_settled Pi 不会自动继续当前工作
```

如果 RPC 客户端收到 `prompt` 的 response 就显示“完成”，它甚至还没等到模型回复。正确做法是继续读事件，直到 `agent_settled`。

## `agent_before_settle`

这是扩展的最后一个边界。它可以在真正 settled 前：

- 检查最终上下文。
- 追加仍可继续的上下文。
- 请求再执行一次。
- 参与收尾决策。

但它不能无条件请求继续，否则永远不 settled。Pi 会检查最终上下文是否真的可继续：至少要有非 system 消息，且末尾不能是 assistant。无效的继续请求会报告扩展错误。

被 abort 的 run 会跳过这个边界，因为取消意味着不应再自动发起工作。

## `agent_settled` 的 `aborted`

事件带：

```ts
{ type: "agent_settled", aborted: boolean }
```

`aborted: true` 表示本次收尾来自取消。消费者应区别：

```mermaid
flowchart TD
    Settled["agent_settled"] --> Aborted{"aborted?"}
    Aborted -->|false| Final["正常结束<br/>展示最终结果"]
    Aborted -->|true| Cancelled["展示已取消<br/>不要当成模型最终回答"]
```

即便如此，取消前的消息仍可能已经写入 Session。它们是真实发生的历史，只是被标记为 aborted。

## `_startRun` 的后处理循环

Pi 的 `_startRun()` 大致执行：

```mermaid
flowchart TD
    Prepare["_prepareRun()"] --> Prompt["agent.prompt()"]
    Prompt --> Loop{"未取消?"}
    Loop -->|是| Post["_handlePostAgentRun()<br/>重试 / 压缩 / 队列"]
    Post --> Continue1["agent.continue()"]
    Continue1 --> Boundary["_runBeforeSettleBoundary()"]
    Boundary --> Continue2["agent.continue()"]
    Continue2 --> Loop
    Loop -->|否| Finally["finally: 清理状态并发出 agent_settled"]
```

它说明了为什么“`prompt()` 返回”是一个有意义的完成点。实现内部可能经历多个低层 run，而不是只调用一次 Provider。

## 重试期间的用户输入

自动重试有退避等待。此时用户输入可能进入 steering 或 follow-up 队列，也可能触发 abort。

要区分：

- 重试等待：尚未开始新的 Provider 请求。
- 重试请求：再次调用模型。
- 重试成功：后续消息正常继续。
- 重试放弃：发出失败状态，最终 settled。

Pi 使用 `auto_retry_start` 和 `auto_retry_end` 让 UI 展示尝试次数、延迟和最终错误。重试不是隐藏行为，应该让用户看得见。

## 常见竞态

### 同一 tick 调用两次 `prompt()`

两个调用都看到“空闲”，可能同时尝试启动 run。Pi 有保护，避免同一 tick 启动两个 run。应用层仍应串行管理用户提交，不要依赖偶然时序。

### `prompt()` 尚未真正开始就 abort

运行可能在 `before_agent_start` 期间被取消。Pi 在 `agent_start` 事件处检查取消请求，并 abort 刚建立的运行。

### 收到 `agent_end` 就关闭连接

自动重试还没发生，后续事件会写入已关闭的连接。应等 `agent_settled`。

### 队列清空后仍在运行

清空只移除尚未注入的消息。当前请求和工具仍需要 abort 或自然完成。

### 扩展返回 `handled` 但界面仍显示排队

扩展消费了输入，没有进入 Agent 队列。应跟随 `input` 事件结果更新 UI。

## 对照表

| 操作 | 当前工具是否立即停止 | 何时生效 | 用途 |
|---|---|---|---|
| `steer` | 否 | 当前工具批次后 | 改方向 |
| `followUp` | 否 | 当前工作自然结束 | 追加任务 |
| `abort` | 请求传递取消 | 尽快、不保证瞬间 | 停止 |
| `dispose` | 终止并清理 | 立即边界 | 不再使用 session |
| `terminate` 工具提示 | 否 | 全批结果后 | 跳过自动下一轮 |

## 源码定位

```text
packages/agent/src/types.ts
  QueueMode
  agent.steer / followUp 相关类型
packages/agent/src/agent-loop.ts
  steering / followUp drain 点
packages/coding-agent/src/core/agent-session.ts
  prompt
  steer
  followUp
  abort
  dispose
  _startRun
  _handlePostAgentRun
  _runBeforeSettleBoundary
  _emitAgentSettled
```

```bash
rg -n "agent_settled|agent_before_settle|streamingBehavior|one-at-a-time" packages/agent/src packages/coding-agent/src
```

## 自测

1. `steer` 和 `followUp` 的最关键区别是什么？
2. 为什么 streaming 时不能无参数调用 `prompt()`？
3. `steer()` 返回 `queued` 和 `handled` 分别意味着什么？
4. 当前工具执行中按“停止”，为什么要 `abort()` 而不是只 steer？
5. `agent_end` 与 `agent_settled` 各代表什么？
6. `abort()` 后还需要等待什么？
7. 为什么 `agent_before_settle` 不能无条件继续？
8. 为什么 UI 收到 `agent_end` 不能直接恢复输入框？
9. 同一 tick 连续调用两次 `prompt()` 有什么风险？



### 参考答案

::: details 第 1 题 · 注入时机决定语义
最关键的区别是**注入点**，而不是消息内容。`steer` 在当前 assistant turn 的工具批次全部执行完之后、下一次模型请求之前注入，用来改变下一步方向；`followUp` 则要等到没有更多工具调用、也没有 steering 时，也就是当前工作眼看要自然结束时才处理。

因此“停止当前方案”适合 `steer`，“完成后顺便写测试”适合 `followUp`。两者的共同点是都不会立即终止正在执行的工具；如果工具正在写文件，方向修正改变不了它当下的行为。
:::

::: details 第 2 题 · 为什么必须显式声明行为
因为 `steer` 和 `followUp` 的语义完全不同，运行时不应该替用户猜“这是打断还是追加”。streaming 时无参调用 `prompt()` 会失败，必须写成：

```ts
await session.prompt("改用另一个方案", { streamingBehavior: "steer" });
await session.prompt("完成后顺便写测试", { streamingBehavior: "followUp" });
```

如果默认选 `steer`，用户想追加的任务会插进当前决策；如果默认选 `followUp`，紧急改向又会等太久。让调用方显式选择，才能把意图留在 API 表面。
:::

::: details 第 3 题 · `queued` 与 `handled`
- `queued`：消息已进入 steering 或 follow-up 队列，等待合适的注入点，之后通常会以 user 消息出现在历史中。
- `handled`：消息被某个处理器（典型是扩展的 `input` 钩子）立即消费，不再进入 Agent 队列，因此不能假设历史里一定出现一条普通 user 消息。

调用方应根据返回值更新界面：`handled` 不应继续显示“排队中”，否则用户会以为消息还会被发送。
:::

::: details 第 4 题 · 为什么必须 `abort()`
Steering 的注入点固定在工具批次之后，它改变的是“下一步做什么”，不会打断正在运行的函数。用户按“停止”时，如果只 `steer("停止")`，模型仍要先跑完当前长工具，才可能看到这条指令。

真正的取消要把 `AbortSignal` 传给 Provider 请求和工具执行，由 `Agent.abort()` / `AgentSession.abort()` 完成，并等待清理结束。中止后 Provider 的半截回复会被标记为 `aborted`，工具走 kill/取消路径；这些都不是队列或 steering 能做到的。
:::

::: details 第 5 题 · `agent_end` 与 `agent_settled`
`agent_end` 只是低层 Agent Loop 这一次 run 不再发事件。此后 Pi 仍可能自动重试可重试错误、等待退避、执行 overflow Compaction、消费 steering / follow-up 队列，并运行 `agent_before_settle` 扩展边界。

`agent_settled` 才表示“Pi 不会自动继续当前工作”。所以 RPC 客户端不能收到 `prompt` 的 response 或 `agent_end` 就显示“完成”，那甚至可能还没等到模型回复；应继续读事件直到 `agent_settled`。
:::

::: details 第 6 题 · `abort()` 之后等什么
要等清理完成后的 `agent_settled`，并检查它的 `aborted` 字段。`AgentSession.abort()` 的范围包括当前 run、自动重试和退避等待、正在进行的 Compaction、分支摘要以及后续工作所需的内部状态，所以“发出取消”与“已经稳定”是两个时刻。

清空队列（`clearSteeringQueue()` 等）只移除尚未注入的消息，不等于取消当前请求或工具。应用还应等待 `agent_settled` 再恢复输入框，否则迟到事件可能写入已关闭的连接。
:::

::: details 第 7 题 · 为什么不能无条件继续
`agent_before_settle` 是扩展在真正 settled 前的最后一个边界，可以检查上下文、追加内容或请求再执行一次。如果无条件返回“继续”，就永远到不了 settled，形成停不下来的循环。

Pi 会校验最终上下文是否真的可继续：至少要有非 system 消息，且末尾不能是 assistant。无效的继续请求会报告扩展错误。另外，被 abort 的 run 会跳过这个边界，因为取消意味着不应再自动发起工作。
:::

::: details 第 8 题 · 循环结束不等于会话稳定

`agent_end` 只表示这一轮消息循环退出。之后 Pi 仍可能做自动重试、Compaction，或因为 follow-up 再启动一轮。此时恢复输入框，用户可能发出第三条消息，与后台工作交错。

应该等 `agent_settled`，并在 `agent_before_settle` 里确认没有待处理工作；`aborted` 字段还能区分“自然结束”和“被取消”。

:::

::: details 第 9 题 · 两个 run 会抢同一份消息数组

Agent 同一时刻只应有一个 run 在写消息历史。同一 tick 的两次 `prompt()` 可能都通过“当前空闲”检查，启动两个并行 run，造成消息交错、工具重复执行和事件顺序错乱。

正确做法是把“检查空闲 → 设置运行标志”绑成一个原子步骤，或把第二个输入排进队列，等第一个 run 结束再处理。

:::
## 练习

1. 在 Agent streaming 时分别调用 `steer()` 和 `followUp()`，记录两者注入的 turn。
2. 模拟同一 tick 两次 `prompt()`，验证第二次为什么不能启动并行 run。
3. 在工具执行中发送中止，比较 `abort()`、steering 和队列清理的效果。
4. 画出 `agent_end → 重试/压缩 → agent_before_settle → agent_settled` 的边界。
5. 为 UI 设计“正在停止”状态，说明为什么不能收到 `agent_end` 就恢复输入框。

## 下一章

[第 47 章 Session 树与分支](47-session-tree.md) 会打开 JSONL 文件，解释追加式树、分支、投影和恢复。
