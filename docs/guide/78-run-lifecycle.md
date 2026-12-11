---
title: "第 78 章 Run 生命周期与状态机"
description: "Agent 服务最怕“看起来结束了，其实还在跑”。本章把一次 run 的生命周期拆成明确状态：queued、running、settled、failed、cancelled 分别代表什么；自动重试、Steering、…"
---

# 第 78 章 Run 生命周期与状态机

## 本章目标

Agent 服务最怕“看起来结束了，其实还在跑”。本章把一次 run 的生命周期拆成明确状态：

- queued、running、settled、failed、cancelled 分别代表什么。
- 自动重试、Steering、Follow-up 和 compaction 期间状态怎样变化。
- 为什么不能用 `agent_end` 作为最终完成。
- HTTP API 和 UI 怎样显示这些状态。

这是第 46 章 settled 概念的工程化落地，也是第 84 章全栈 Agent 的必备基础。

## 前置知识

先读第 43、46、47、48、49、61、69 章。需要理解 Agent Loop、settled、Session 和事件流。

## 关键术语

| 术语 | 含义 |
|---|---|
| run | 一次由用户命令触发的完整 Agent 执行 |
| turn | run 中一次模型请求及其工具处理 |
| queued | 已接受但尚未开始 |
| running | 正在执行模型、工具或自动恢复逻辑 |
| settled | 没有自动后续工作 |
| cancelled | 被显式取消 |
| failed | 不可恢复失败 |

### 一个布尔值装不下一次 run

| 状态 | 含义 | 能否再收 prompt |
|---|---|---|
| `queued` | 已接受，还没开始 | 可以合并或排队 |
| `running` | 正在执行，含自动重试与压缩 | 可 steering/follow-up |
| `settled` | 全部后续工作结束 | 可以开新一轮 |
| `failed` | 不可恢复错误 | 需用户介入 |
| `cancelled` | 取消流程完成 | 可以重新开始 |

`isRunning` 无法区分“排队中”和“真的在跑”，也无法表达“`agent_end` 了但还要 compaction”。明确状态机让 UI 和 API 都能回答同一个问题。

## 为什么需要状态机

如果服务只有一个 `isRunning` 布尔值，很快会遇到这些问题：

- 请求刚提交但还没开始，显示成什么？
- 模型请求失败后正在自动重试，显示成什么？
- `agent_end` 后又发生 compaction，界面要不要显示“运行中”？
- 用户取消后，工具还在退出中，是否允许再次提交？

布尔值表达不了这些状态。使用明确状态机：

```mermaid
stateDiagram-v2
    [*] --> queued: 接受命令
    queued --> running: 开始执行
    running --> running: 重试 / Steering / Follow-up / Compaction
    running --> settled: agent_settled
    running --> failed: 不可恢复错误
    running --> cancelled: abort 完成
    queued --> cancelled: 入队时取消
    settled --> queued: 新命令
```

## queued 不是 running

命令被接受只是服务端记录了意图。此时可能还在：

- 等待前一个 run 结束。
- 等待模型并发额度。
- 等待 compaction 完成。
- 等待 worker 启动。

把 queued 显示成 running 会导致两个错误：

1. UI 打开取消按钮，但还没有真正可取消的执行。
2. 客户端认为模型已经开始产生结果，却收不到事件。

正确做法是返回 `runId` 和状态 `queued`，再通过事件流观察 `agent_start`。

## running 包含自动后续工作

`running` 不等于“模型正在请求”。它可能包含：

```text
transformContext
convertToLlm
provider stream
tool execution
auto retry
compaction
branch summary
follow-up
steering
queue drain
```

Pi 的 `agent_end` 表示一次 Agent run 的某个结束点，但不保证产品层没有后续工作。自动重试、compaction 和队列消息可能继续。Pi 层应以 `agent_settled` 作为最终空闲边界。

## 一个最小状态机

```js
const transitions = {
  queued: ["running", "cancelled"],
  running: ["settled", "failed", "cancelled"],
  settled: ["queued"],
  failed: ["queued"],
  cancelled: ["queued"]
};

function transition(current, next) {
  if (!transitions[current]?.includes(next)) {
    throw new Error(`invalid transition: ${current} -> ${next}`);
  }
  return next;
}
```

真实系统还应记录原因：

```js
{
  status: "failed",
  reason: "PROVIDER_AUTH_INVALID",
  settledAt: "2026-12-11T10:00:00.000Z"
}
```

## 事件到状态的映射

| 事件 | 状态变化 |
|---|---|
| 命令被接受 | 无 -> queued |
| `agent_start` | queued -> running |
| `auto_retry_start` | running 保持 |
| `compaction_start` | running 保持 |
| `agent_end` | running 保持，等待产品层判断 |
| `agent_settled` | running -> settled |
| 不可恢复错误 | running -> failed |
| abort 完成 | running/queued -> cancelled |

关键点是 `agent_end` 不改变最终状态。只有一个明确的 settled 边界能让 UI 和 API 得出一致结论。

## Steering 与 Follow-up 对状态的影响

第 46 章说过：

- Steering 插入当前运行。
- Follow-up 在当前运行结束后处理。

两者都不意味着开启一个完全独立的用户 run。它们属于当前忙状态的延续。API 设计上有两种选择：

1. 把它们建模成当前 run 的内部输入。
2. 把它们建模成排队的新 run，但复用同一 session。

Pi 的 `steer()` 和 `followUp()` 返回 `queued` 或 `handled`。无论选择哪种 API 表达，都要在 UI 上说清：用户消息会不会改变当前回答，还是等当前回答结束后才生效。

## 取消不是立刻结束

取消流程通常是：

```mermaid
sequenceDiagram
    participant Client
    participant Server
    participant Agent
    participant Tool

    Client->>Server: cancel(runId)
    Server->>Agent: abort()
    Agent->>Tool: AbortSignal abort
    Tool-->>Agent: 清理并退出
    Agent-->>Server: run stopped
    Server-->>Client: status=cancelled
```

取消期间状态仍是 `running`，直到资源和事件都收尾。否则客户端会认为可以安全地启动新 run，旧工具却还在后台写文件。

## 失败与取消的区别

| 情况 | 状态 |
|---|---|
| 用户主动停止 | cancelled |
| Provider 认证失败且无法恢复 | failed |
| 工具失败但结果已回填给模型 | running 继续 |
| 自动重试全部失败 | failed |
| compaction 失败但可继续原上下文 | 视实现保持 running 或 failed |

不要把 `isError: true` 的 tool result 直接映射成 run failed。工具失败是 Agent 可以处理的输入。

## API 设计示例

```text
POST /api/runs
{
  "sessionId": "s_1",
  "prompt": "检查测试为什么失败"
}

response:
{
  "runId": "r_1",
  "status": "queued"
}

GET /api/runs/r_1
{
  "runId": "r_1",
  "status": "running",
  "startedAt": "...",
  "lastEventSequence": 42
}

POST /api/runs/r_1/cancel
response: { "accepted": true }
```

客户端最终通过 `agent_settled` 事件或查询 API 看到 `settled`。

### 取消是过程，不是瞬间

客户端发出 cancel 后，服务端只是设置取消标志；正在执行的工具可能还要退出、清理资源。`abort 完成` 事件才把状态推进到 `cancelled`。在此期间再次提交可能导致两个 run 同时操作同一会话。

持久化状态至少包含 `runId`、`sessionId`、`status`、`requestId`、`createdAt`、`settledAt`。`requestId` 让重复提交返回同一个结果，而不是跑两次。

`agent_end` 之后仍可能有自动重试、压缩或 follow-up；只有 `agent_settled` 才代表真正结束。

## 持久化状态

run 状态应写入持久存储，至少包含：

| 字段 | 用途 |
|---|---|
| runId | 标识一次执行 |
| sessionId | 关联会话 |
| status | 当前状态 |
| requestId | 幂等与追踪 |
| createdAt | 排队时间 |
| settledAt | 完成时间 |
| lastEventSequence | 恢复事件流 |
| failureCode | 失败原因 |

服务重启后，状态为 running 的 run 不一定还能继续。它可能被标记为 failed 或 cancelled，并明确告知客户端。不要静默丢弃。

## 实验：用状态机改造假 Agent

给第 5 章的假 Agent 加一个 `status` 字段：

1. 收到 prompt 后设为 `queued`。
2. 循环开始前设为 `running`。
3. 每次工具失败保持 `running`。
4. 最终文本生成后设为 `settled`。
5. 达到最大轮数设为 `failed`。

完成标准：打印每一步状态，且不存在从 `running` 直接回到 `queued` 的非法转换。

## 自测

1. 为什么 `agent_end` 不能作为最终完成状态？
2. queued 和 running 的区别是什么？
3. 工具失败为什么通常不等于 run failed？
4. 取消期间为什么仍可能是 running？
5. run 状态为什么要持久化？

6. 为什么 `agent_end` 之后状态机仍可能保持 `running`？
7. 为什么取消后不能立刻允许下一次提交？

### 参考答案

::: details 第 1 题 · 为什么需要 settled 边界
`agent_end` 只是低层 Agent 循环这一次 run 的结束点，不保证产品层没有后续工作：自动重试、compaction、branch summary、steering / follow-up 队列和队列 drain 都可能继续。事件到状态的映射里，`agent_end` 之后状态仍保持 `running`。

如果 UI 把它当完成，会出现“先显示完成、随后又冒出输出”的状态闪烁。产品层应以 `agent_settled` 为边界，它表示没有自动后续工作，这时才把状态置为 `settled`。
:::

::: details 第 2 题 · 排队与执行中的状态区别
queued 表示命令已被接受、服务端记录了意图，但可能还在等前一个 run 结束，或在等模型并发额度、compaction 完成、worker 启动。running 表示真正开始执行，以 `agent_start` 为标志。

混淆会带来两个错误：UI 打开取消按钮，但还没有真正可取消的执行；客户端以为模型已经开始产出，却收不到任何事件。正确做法是先返回 `runId` 和 `queued`，再通过事件流观察 `agent_start`。
:::

::: details 第 3 题 · 工具失败不等于运行失败
工具失败以 `isError: true` 的 tool result 回填给模型，模型能看到原因，从而换参数、换工具或向用户解释。这是 Agent 可以处理的输入，run 应保持 `running` 继续下一轮。

只有不可恢复的错误才转 `failed`，例如 Provider 认证失败且自动重试全部耗尽。把工具失败直接映射成 run failed，会丢掉模型本可恢复的机会，也让 API 的状态和错误语义失真。
:::

::: details 第 4 题 · 取消后的收尾阶段
取消是异步过程：`abort()` 发出后，工具要响应 `AbortSignal`、清理并退出，事件和资源都收尾后状态才置为 `cancelled`。在此之前状态仍是 `running`。

如果立刻标记结束，客户端会认为可以安全提交新 run，而旧工具可能还在后台写文件或占用连接，两个 run 对同一 session 的写入就会竞争。保留 running 才能区分“取消中”和“已取消”。
:::

::: details 第 5 题 · 状态持久化的理由
至少持久化 runId、sessionId、status、requestId、createdAt、settledAt、lastEventSequence、failureCode。服务重启或客户端断线后，才能回答“这个 run 到底是什么结局”，并把处于 running 却无法继续的 run 明确标为 failed 或 cancelled，而不是静默丢弃。

`lastEventSequence` 支持事件流恢复，`requestId` 支持幂等重试与追踪。没有这些字段，重启后只能靠猜，UI 显示和审计都会失真。
:::


::: details 第 6 题 · 本轮结束不等于产品层结束

`agent_end` 只表示这一轮 Agent 执行退出，之后还可能自动重试、压缩上下文、处理 follow-up。

UI 若据此显示“已完成”，用户可能在后台工作仍在进行时再次提交，造成状态竞争。

:::

::: details 第 7 题 · 工具还在退出中

取消只是发出信号，工具可能仍在写文件或等待子进程结束。此时新 run 可能读到半写状态，或与旧 run 争用同一资源。

应等取消完成事件把状态推进到 `cancelled`，再开放下一次提交。

:::


## 下一章

第 79 章讲流处理与背压。它会解释为什么事件生产者和消费者速度不同，以及怎样避免慢客户端拖垮 Agent 服务。
