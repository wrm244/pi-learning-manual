---
title: "第 69 章 事件驱动服务设计"
description: "Agent 服务不是普通 CRUD API。一次请求会在几秒到几分钟内持续产生文本、thinking、工具调用、工具结果、错误和状态变化。本章讲怎样把这些变化设计成事件：命令和事件为什么要分开；JSONL 事件流为什么适合 Node；…"
---

# 第 69 章 事件驱动服务设计

## 本章目标

Agent 服务不是普通 CRUD API。一次请求会在几秒到几分钟内持续产生文本、thinking、工具调用、工具结果、错误和状态变化。本章讲怎样把这些变化设计成事件：

- 命令和事件为什么要分开。
- JSONL 事件流为什么适合 Node。
- 事件命名怎样保持稳定。
- 前端、RPC、SDK 怎样消费同一组事件。
- 重放、去重和顺序怎样处理。

## 前置知识

先读第 25、27、42、61、72 章。需要理解 JSONL、SSE、流式响应和 Pi RPC。

## 关键术语

| 术语 | 含义 |
|---|---|
| command | 调用方发出的动作，例如 `prompt` |
| event | 系统发生的事实，例如 `tool_execution_start` |
| event stream | 按时间顺序排列的事件序列 |
| idempotency key | 避免重复执行同一命令的标识 |
| sequence | 单调事件序号 |
| replay | 重新发送历史事件 |
| projection | 根据事件构建的当前视图 |

## 命令不是事件

把两者分开是事件驱动设计的第一步：

```text
命令：请开始回答        -> 可以被拒绝、排队、取消
事件：回答已经开始      -> 已经发生的事实
事件：工具执行失败      -> 已经发生的事实
```

HTTP 请求体里发送 `prompt` 是命令。服务端返回的 `agent_start`、`message_update`、`tool_execution_end` 是事件。

不要让命令响应假装代表工作完成。Pi RPC 中 `prompt` 的 response 只表示命令被接受或排队；真正完成要看 `agent_settled`。第 61 章已经强调过这一点。

### 命令像点单，事件像后厨小票

| 类型 | 例子 | 能否拒绝 | 是否代表事实 |
|---|---|---|---|
| 命令 | `prompt`、取消、创建 run | 可以拒绝或排队 | 否，只是意图 |
| 事件 | `message_update`、`tool_execution_end` | 不能“拒绝” | 是，已经发生 |

HTTP 请求体里的 prompt 是命令；服务端返回的 `agent_start`、文本增量、工具结果是事件。命令响应只说“我收到了”，真正完成要看 `agent_settled`。把两者混在一起，就会出现“响应 200 但工作没做完”的错觉。

## 为什么用 JSONL

JSONL 是每行一个 JSON 对象：

```json
{"type":"agent_start"}
{"type":"turn_start"}
{"type":"message_start","messageId":"m1"}
{"type":"message_update","delta":"你好"}
{"type":"message_end","message":{"role":"assistant"}}
{"type":"agent_settled"}
```

它适合 Node 和 Agent 事件流，因为：

- 可以逐行写出，不必等待完整数组。
- 消费者可以用 `readline` 逐行读取。
- 日志和协议格式一致，便于调试。
- 追加写入简单。
- 断线后可以按序号恢复。

```mermaid
flowchart LR
    Agent["Agent runtime"] --> Emitter["事件发射器"]
    Emitter --> Jsonl["JSONL 编码"]
    Jsonl --> SSE["HTTP SSE"]
    Jsonl --> RPC["stdin/stdout"]
    Jsonl --> Store["持久化日志"]
```

同一组事件可以被不同出口复用。不要让 TUI、RPC 和 Web 各自维护完全不同的事件模型。

## 事件结构的最小约定

一个事件至少包含 `type`。生产系统通常还要包含：

```ts
interface StreamEvent {
  type: string;
  sequence?: number;
  timestamp?: string;
  runId?: string;
  sessionId?: string;
  data?: unknown;
}
```

Pi 核心事件有更具体的类型，例如 `agent_start`、`tool_execution_start`、`message_update`、`agent_end` 和 Pi 层的 `agent_settled`。字段以 `packages/agent/src/types.ts` 和 `packages/coding-agent` 的事件类型为准。

设计原则：

1. `type` 使用稳定的字面量字符串。
2. 新增字段可以，改变已有字段含义不可以。
3. 携带完整对象还是只携带增量，要在命名中体现。
4. 错误事件包含 code，不只包含 message。

## 事件粒度：不要太小，也不要太大

太小的事件：

```text
text_delta 每个字符一条
tool_delta 每个参数字符一条
```

问题是事件风暴，网络和 UI 都吃不消。

太大的事件：

```text
agent_finished 一次性返回所有文本、工具和错误
```

问题是失去流式体验，也无法观察中间状态。

合理粒度：

- 文本按 token 或小块 delta。
- thinking 单独成流，不混进普通文本。
- 工具调用开始、参数完成、执行完成分开。
- 一个 turn 有明确开始和结束。
- 整个 run 有明确 settled 边界。

## 顺序、序号和去重

本地 EventEmitter 的顺序通常可靠，但跨 HTTP、Worker 和重连后就不一定。

为事件加序号：

```js
let sequence = 0;

function emit(type, data) {
  const event = {
    type,
    sequence: sequence++,
    timestamp: new Date().toISOString(),
    data
  };

  subscribers.forEach((subscriber) => subscriber(event));
}
```

客户端保存最后收到的 `sequence`，重连时请求之后的事项。注意两点：

1. 序号按 run 还是 session 分配，要提前设计。
2. 重复事件要按 `runId + sequence` 去重。

## 命令响应与事件流分离

最小 HTTP 设计：

```text
POST /api/runs
返回 { runId, status: "queued" }

GET /api/runs/:id/events
返回该 run 的 SSE 事件流
```

好处：

- 命令响应快速。
- 客户端可以先保存 `runId`。
- 断线后可以重新订阅。
- 服务端能区分“接受命令”和“完成工作”。

不要这样设计：

```text
POST /prompt 一直挂着，直到 Agent 完全结束才返回
```

这不是一定错误，但一旦连接断开，客户端很难知道工作是否继续、从哪里恢复。

## 事件是事实，视图是投影

不要把“显示状态”和“发生事件”混为一谈。

事件：

```text
tool_execution_start
tool_execution_end
message_update
agent_settled
```

UI 投影：

```text
正在运行：是/否
当前工具：read
助手文本：已累积的文本
是否可输入：否
```

投影函数根据事件序列计算当前状态：

```js
function reduceView(state, event) {
  switch (event.type) {
    case "agent_start":
      return { ...state, running: true };
    case "message_update":
      return {
        ...state,
        text: state.text + event.data.delta
      };
    case "agent_settled":
      return { ...state, running: false };
    default:
      return state;
  }
}
```

这种模式也方便测试：给定事件序列，断言最终视图。

### 事件是事实，序号是坐标

一个可重放的事件至少要有 `type`；生产系统再加上 `sequence`、`timestamp`、`runId`、`sessionId` 与 `data`。

视图是事件的投影：同一串事件既可以是终端日志，也可以是浏览器消息列表。不要把 UI 状态当成事实源，否则重连、重放和多客户端都会出错。

慢消费者要有界队列和丢弃/降级策略；错误也应作为事件发出，让 UI 能显示失败，而不是让整个进程崩溃。

## 重放与恢复

重放事件时有三种策略：

1. 只重放最终快照：省流量，但看不到过程。
2. 只重放增量：完整，但恢复慢。
3. 快照 + 后续增量：折中方案。

Agent UI 通常适合第三种：

```mermaid
flowchart LR
    Snapshot["已保存快照"] --> View["恢复当前视图"]
    Since["sequence > lastSeen"] --> View
    View --> Live["继续接收实时事件"]
```

Pi 的 Session 是追加式树，但事件流不等同于 Session 文件。Session 保存的是可重建上下文的 entry；事件流服务于界面和协议消费者。两者职责不同。

## 背压与慢消费者

事件发送速度可能快于客户端处理速度。处理不当会内存膨胀。

Node 流中要注意 `write()` 返回 `false`：

```js
if (!response.write(`${JSON.stringify(event)}\n`)) {
  await once(response, "drain");
}
```

对 WebSocket 或浏览器 SSE 也一样：不能无限期缓存事件。必要时可以：

- 合并相邻文本 delta。
- 丢弃只用于动画的旧事件。
- 限制事件队列长度。
- 断开长期不消费的客户端。

第 72 章会具体讲 SSE 和 WebSocket。

## 错误事件不是进程崩溃

工具失败通常应作为事件继续流动：

```json
{
  "type": "tool_execution_end",
  "data": {
    "toolCallId": "call_1",
    "isError": true,
    "content": "参数校验失败"
  }
}
```

服务端崩溃事件只在无法继续时发出。把每个工具错误都变成进程级 error，会让 Agent 失去自我修正机会。

## 实验：事件流转视图

写一个脚本，读取下面事件并输出最终文本：

```json
{"type":"agent_start"}
{"type":"message_update","data":{"delta":"你好"}}
{"type":"message_update","data":{"delta":"世界"}}
{"type":"tool_execution_start","data":{"name":"read"}}
{"type":"tool_execution_end","data":{"isError":false}}
{"type":"agent_settled"}
```

完成标准：

1. 用 `reduceView()` 得到文本 `你好世界`。
2. `agent_settled` 后 `running` 为 false。
3. 重复输入一次 `message_update` 后，能按 sequence 去重。

## 自测

1. 为什么命令响应不能代表 Agent 工作完成？
2. JSONL 为什么适合 Agent 事件流？
3. `agent_settled` 和事件流中的其他结束事件是什么关系？
4. 为什么重连需要 sequence？
5. 事件和 UI 视图为什么要分开？

6. 为什么命令响应不能代表工作完成？
7. 为什么错误要作为事件发出，而不是直接让进程退出？

### 参考答案

::: details 第 1 题 · 命令与完成的边界
命令是“请求做某事”，可以被拒绝、排队或取消；事件是“已经发生的事实”。HTTP 请求体里的 `prompt` 是命令，`agent_start`、`message_update`、`agent_settled` 才是事件。

Pi RPC 中 `prompt` 的 response 只表示命令被接受或已排队，真正完成要看 `agent_settled`。如果 `POST /prompt` 一直挂到 Agent 结束才返回，连接一断客户端就不知道工作是否继续、该从哪里恢复。所以命令响应要快速返回 `runId`，进度另走事件流。
:::

::: details 第 2 题 · JSONL 的流式优势
JSONL 每行一个完整 JSON 对象，可以逐行写出，不必等整个数组构造完；消费者用 `readline` 逐行读取，边到边处理。日志和协议使用同一种格式，调试时可以直接看文件，追加写入也简单。

它还能按 `sequence` 断点恢复。同一组事件可以复用于 HTTP SSE、RPC 的 stdin/stdout 和持久化日志，避免 TUI、Web、SDK 各自维护不同的事件模型。代价是每行必须自包含，不能依赖跨行状态。
:::

::: details 第 3 题 · settled 与各类结束事件的关系
`turn_end` 只结算一轮模型请求及其工具调用，`agent_end` 只表示低层循环这次 run 结束；它们之后仍可能有自动重试、Compaction、steering/follow-up 队列、扩展任务或 `agent_end` 的异步订阅者。

`agent_settled` 是 Pi 层更最终的边界，含义是“不会自动继续当前工作”。因此事件流用它作为 run 的完成信号；只等 `agent_end` 就显示“已完成”，可能在重试开始前错误闪现完成状态，随后又出现新输出。
:::

::: details 第 4 题 · 序号与重连恢复
本地 EventEmitter 的顺序通常可靠，但跨 HTTP、Worker 和重连后不保证。每个事件带单调 `sequence` 后，客户端保存最后收到的序号，重连时请求“之后”的事件，就能补齐缺口而不用全量重放。

还要提前决定序号按 run 还是按 session 分配，并用 `runId + sequence` 去重，因为重连时边界事件可能重复投递。没有序号，客户端无法判断丢失，也无法区分重复事件和新事件。
:::

::: details 第 5 题 · 事件与视图投影
事件记录“发生了什么”，例如 `tool_execution_start`、`message_update`、`agent_settled`；视图是“现在长什么样”，例如 `running`、当前工具、已累积文本、是否可输入。把两者混在一起，协议就会被 UI 细节污染。

用 `reduceView(state, event)` 从事件序列计算投影，逻辑集中、可重放，测试也简单：给定事件序列，断言最终视图。多个前端（TUI、Web、SDK）可以共享同一组事件，只替换投影和渲染。视图是派生值，不应写回事件流。
:::


::: details 第 6 题 · 它是收据，不是成品

命令响应发生在工作开始之前，最多说明“已接受/已排队”。真正的完成信号是独立的事件，例如 `agent_settled`。

客户端应把“请求成功”和“任务完成”当作两个不同的等待条件。

:::

::: details 第 7 题 · 一个会话失败不等于整个服务失败

模型超时或工具失败属于某次 run 的事实，应该以事件形式通知订阅者并让状态机进入 failed；进程退出会中断其他会话，也丢掉未推送的事件。

把错误事件化还能让重放复现当时的用户可见状态。

:::


## 下一章

第 70 章从 `node:http` 开始写 HTTP 服务。第 69 章的命令/事件模型会成为第 84 章全栈 Agent 的骨架。
