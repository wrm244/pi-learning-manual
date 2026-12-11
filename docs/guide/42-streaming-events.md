---
title: "第 42 章 流式响应与事件"
description: "理解流式模型响应的三个层次：网络上的增量数据；统一化的助手消息事件；UI 或业务层使用的 Agent 事件。"
---

# 第 42 章 流式响应与事件

## 本章目标

理解流式模型响应的三个层次：

1. 网络上的增量数据。
2. 统一化的助手消息事件。
3. UI 或业务层使用的 Agent 事件。

还要掌握一个关键区别：增量事件是“正在形成的内容”，最终消息才是可以持久化和再次发送的权威结果。

## 前置知识

- 理解 Promise、异步迭代和事件监听。
- 读完第 40、41 章。
- 知道 JSONL 或 SSE 中的帧边界不代表完整业务消息。

## 关键术语

| 术语 | 含义 |
|---|---|
| 流事件 | 模型生成过程中逐个到达的增量记录 |
| delta | 相对上一状态新增的一小段文本、思考或参数 |
| partial | 正在构建、尚未完成的助手消息 |
| 最终消息 | 生成结束后可持久化、可再次发送的完整消息 |
| 内容块索引 | 标识 delta 属于第几个文本或工具调用块 |
| `done` | 流正常结束并给出停止原因的事件 |

## 为什么需要流式

非流式请求要等模型生成完整回复后才返回。用户会长时间没有反馈，工具调用也无法尽早展示。

流式响应把生成过程拆成事件：

```mermaid
flowchart TD
    Start["start"] --> TextStart["text_start"]
    TextStart --> TextDelta["text_delta"]
    TextDelta --> TextDelta
    TextDelta --> TextEnd["text_end"]
    TextEnd --> ToolStart["toolcall_start"]
    ToolStart --> ToolDelta["toolcall_delta"]
    ToolDelta --> ToolDelta
    ToolDelta --> ToolEnd["toolcall_end"]
    ToolEnd --> Done["done"]
    TextEnd --> Done
    Done --> Final["完整 AssistantMessage"]
```

界面可以在文字到达时更新，而不是等整段回复结束。

### 三层事件像快递的三个阶段

同一个“字”会从底层一路走到界面，途中换了三次包装：

| 层 | 事件举例 | 类比 |
|---|---|---|
| Provider 归一化层 | `text_delta`、`toolcall_delta` | 干线运输：只管把增量搬过来 |
| 消息事件层 | `message_start`、`message_update`、`message_end` | 分拣：按消息和内容块索引归位 |
| Agent 业务事件层 | `turn_start`、`tool_execution_start`、`agent_end` | 派送：告诉业务“现在到了哪一步” |

新手最常见的 bug 是把第一层的 delta 直接写进 Session，或把第三层的事件当成文本流。分层之后，问题就变成“哪一层没做自己的事”。

## 两种事件不要混淆

Pi 中有两层常用事件。

### Provider 归一化事件

`AssistantMessageEvent` 描述“一条模型回复如何形成”：

```ts
type AssistantMessageEvent =
  | { type: "start"; partial: AssistantMessage }
  | { type: "text_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "text_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: "text_end"; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: "thinking_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "thinking_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: "thinking_end"; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: "toolcall_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "toolcall_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: "toolcall_end"; contentIndex: number; toolCall: ToolCall; partial: AssistantMessage }
  | { type: "done"; reason: "stop" | "length" | "toolUse" | "deferred"; message: AssistantMessage }
  | { type: "error"; reason: "error" | "aborted"; error: AssistantMessage };
```

这一层由 `packages/ai/src/types.ts` 定义，Provider 适配器把不同厂商的 SSE、WebSocket 或 SDK 事件转换成它。

### Agent 事件

`AgentEvent` 描述整个运行过程：

```ts
{ type: "agent_start" }
{ type: "turn_start" }
{ type: "message_start"; message }
{ type: "message_update"; message; assistantMessageEvent }
{ type: "message_end"; message }
{ type: "tool_execution_start"; ... }
{ type: "tool_execution_update"; ... }
{ type: "tool_execution_end"; ... }
{ type: "turn_end"; ... }
{ type: "agent_end"; messages }
```

`message_update` 里再携带 `assistantMessageEvent`。如果把两层混为一谈，就会误以为 `toolcall_end` 是工具执行结束。它只是“模型写完了一个工具调用”。

## EventStream 的运行方式

Pi 的 `AssistantMessageEventStream` 是一个异步可迭代对象：

```ts
class AssistantMessageEventStream {
  push(event: AssistantMessageEvent): void;
  end(result?: AssistantMessage): void;
  result(): Promise<AssistantMessage>;
  [Symbol.asyncIterator](): AsyncIterator<AssistantMessageEvent>;
}
```

生产端不断 `push`，消费端可以：

```ts
for await (const event of stream) {
  if (event.type === "text_delta") {
    process.stdout.write(event.delta);
  }
}

const finalMessage = await stream.result();
```

`done` 或 `error` 会结束异步迭代，并把最终消息解析出来。即使流已经结束，`result()` 仍然可以取得最终值。

这个实现还记录 `durationMs`：从流创建到最终消息结束，使用单调时钟测量。它不会因为系统时间被调整而得到负耗时。

## 一个不依赖网络的模拟流

```js
class SimpleStream {
  #queue = [];
  #waiters = [];
  #done = false;
  #resultPromise;
  #resolveResult;

  constructor() {
    this.#resultPromise = new Promise((resolve) => {
      this.#resolveResult = resolve;
    });
  }

  push(event) {
    if (event.type === "done") {
      this.#done = true;
      this.#resolveResult(event.message);
    }

    const waiter = this.#waiters.shift();
    if (waiter) waiter({ value: event, done: false });
    else this.#queue.push(event);
  }

  result() {
    return this.#resultPromise;
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      if (this.#queue.length > 0) {
        yield this.#queue.shift();
      } else if (this.#done) {
        return;
      } else {
        const item = await new Promise((resolve) => this.#waiters.push(resolve));
        if (item.done) return;
        yield item.value;
      }
    }
  }
}

const stream = new SimpleStream();

stream.push({ type: "text_delta", delta: "你" });
stream.push({ type: "text_delta", delta: "好" });
stream.push({
  type: "done",
  message: { role: "assistant", content: [{ type: "text", text: "你好" }] }
});

for await (const event of stream) {
  console.log(event.type, event.delta ?? "");
}
console.log(await stream.result());
```

这展示了队列、等待者和完成信号的配合。真实实现还会处理多个内容块、错误和背压。

## 内容块为什么有索引

一条 assistant 消息的内容是有序数组：

```json
[
  { "type": "thinking", "thinking": "先检查文件。" },
  { "type": "text", "text": "我来读取配置。" },
  { "type": "toolCall", "id": "call_1", "name": "read", "arguments": { "path": "package.json" } }
]
```

流式事件使用 `contentIndex` 指向正在增长的那一块：

```text
thinking_start  { contentIndex: 0 }
thinking_delta  { contentIndex: 0, delta: "先检查" }
thinking_end    { contentIndex: 0 }
text_start      { contentIndex: 1 }
text_delta      { contentIndex: 1, delta: "我来" }
text_end        { contentIndex: 1 }
toolcall_start  { contentIndex: 2 }
toolcall_delta  { contentIndex: 2, delta: "{\"path\":" }
toolcall_delta  { contentIndex: 2, delta: "\"package.json\"}" }
toolcall_end    { contentIndex: 2, toolCall: {...} }
```

不要用“这是第几次 `text_delta`”当作块身份。记录索引和块类型。

## `partial` 是共享的进行中消息

事件中的 `partial` 表示当前已经形成的助手消息。文档特别说明：它是共享的实时对象，不是事件时刻的深拷贝。

这带来两个后果：

- 不要把它存起来当作历史快照；后面的事件可能继续修改同一对象。
- UI 应在每个事件到来时重新渲染当前值，或在 `message_end` 时保存最终消息。

如果你需要每个时刻的独立快照，必须自己复制，但这不是常规做法，也会增加分配。

## 工具参数增量不能提前执行

`toolcall_delta` 到达时，参数文本可能长这样：

```mermaid
stateDiagram-v2
    [*] --> Streaming: toolcall_delta
    Streaming --> Streaming: 追加参数文本
    Streaming --> Incomplete: 当前文本不是合法 JSON
    Incomplete --> ToolCallReady: toolcall_end / done
    ToolCallReady --> Validated: 参数校验
    Validated --> [*]: 才允许执行
```

这不是合法 JSON。只有 `toolcall_end` 或 `done` 后，工具调用才被视为完整。

正确策略：

```mermaid
flowchart TD
    Streaming["流式阶段<br/>展示正在调用 read"] --> Complete["toolcall_end<br/>获得完整 ToolCall"]
    Complete --> Validate["Agent Loop<br/>校验并决定是否执行"]
```

绝不能在第一个增量时就 `JSON.parse` 并执行。也不要把每个增量字符串拼进 shell。

## `done` 与 `error` 的区别

成功流的最后事件：

```ts
{ type: "done", reason: "stop", message }
```

失败流：

```ts
{ type: "error", reason: "aborted", error }
```

`error` 事件携带的仍是一条 `AssistantMessage`，只是 `stopReason` 是 `error` 或 `aborted`。这样历史里仍然有明确的失败记录和错误文本。

有些错误可能直接抛在建立请求之前，例如没有凭证。Pi 的流函数契约要求把请求/模型/运行时失败编码成流中的 `error`，但直接调用 `streamSimple()` 时，缺少认证可能在同步阶段抛出。理解这两条路径有助于排查“为什么没收到 error 事件”。

## 取消

流式请求必须支持 `AbortSignal`：

```ts
const controller = new AbortController();

const stream = await models.streamSimple(model, context, {
  signal: controller.signal
});

controller.abort();
```

取消后应产生 `aborted`，而不是把半截文本当成功结果。上层还需要等待资源真正释放，不能只在按钮上变成“已取消”。

流式响应和工具执行都可能持有网络连接、文件句柄或子进程。取消信号应当一路传下去。

## 背压

`EventStream` 在内存中排队事件。如果生产端产生事件的速度远高于消费端，队列会增长。模型流通常受网络速度限制，但在高频工具更新或大量并发请求下仍要注意。

原则：

- 不要让一个无限事件流永远无人消费。
- 不要在消费者里做无界阻塞。
- 对大文本和图片设置上限。
- 断开 UI 后取消不再需要的请求。

## UI 累加示例

```js
let text = "";

for await (const event of stream) {
  if (event.type === "text_delta") {
    text += event.delta;
    render(text);
  }

  if (event.type === "toolcall_start") {
    showStatus("模型正在准备工具调用…");
  }

  if (event.type === "toolcall_end") {
    showToolCall(event.toolCall);
  }
}

renderFinal(await stream.result());
```

这里的 `text` 只是显示缓存，不应作为最终历史来源。最终以 `message_end` 或 `result()` 返回的完整消息为准。

### 事件顺序的四条不变量

流式处理依赖几条不能破坏的顺序规则：

1. `message_start` 一定在该消息的任何 delta 之前。
2. 同一内容块的 delta 按索引归位；交错到达也不能串位。
3. `toolcall_delta` 阶段参数还不完整，**不能执行工具**；要等 `toolcall_end`。
4. `message_end` / `done` 之后才用最终消息做持久化，`partial` 只是共享的进行中对象。

取消也要遵守这四条：abort 只是“不再产生新内容”，已有的结束事件仍要被消费，否则 UI 会永远停在“生成中”。

## 事件顺序不变量

对于一条回复：

```mermaid
flowchart TD
    Start["start"] --> Delta["任意 delta"]
    BlockStart["块 start"] --> SameIndex["同索引的 delta / end"]
    SameIndex --> Terminal{"done 或 error"}
    Terminal --> Stop["停止等待同一流的增量"]
    Stop --> Persist["持久化最终消息"]
```

不要在收到 `done` 后继续等待同一流的增量。也不要让迟到事件修改已持久化的最终消息。

对于 Agent 层，`message_update` 只用于 assistant 消息，用户消息和工具结果只有开始/结束，没有文本增量。

## 源码定位

```text
packages/ai/src/types.ts
  AssistantMessageEvent
  AssistantMessage
packages/ai/src/utils/event-stream.ts
  EventStream
  AssistantMessageEventStream
packages/agent/src/types.ts
  AgentEvent
packages/agent/src/agent-loop.ts
  message_update 的发出位置
```

```bash
rg -n "text_delta|toolcall_delta|message_update|AssistantMessageEventStream" packages/ai/src packages/agent/src
```

## 自测

1. `text_delta` 和 `message_update` 是同一层事件吗？
2. 为什么不能在 `toolcall_delta` 阶段执行工具？
3. `partial` 可以直接存成历史快照吗？为什么？
4. `done.reason` 可能是哪些值？
5. 取消流后为什么仍然要等待清理？
6. 最终持久化应以哪个对象为准？
7. UI 为什么不能在收到 delta 时就写入 Session？
8. 取消流后为什么仍要读完剩余事件？


### 参考答案

::: details 第 1 题 · 两层事件的分层
不是。`text_delta` 属于 Provider 归一化层 `AssistantMessageEvent`，描述“一条模型回复如何形成”，定义在 `packages/ai/src/types.ts`，由 Provider 适配器把各家 SSE、WebSocket 或 SDK 事件转换而来。`message_update` 属于 Agent 层 `AgentEvent`，描述整个运行过程，内部再携带 `assistantMessageEvent`。混为一谈就会误以为 `toolcall_end` 是工具执行结束，其实它只表示“模型写完了一个工具调用”。
:::

::: details 第 2 题 · 参数未完整不可执行
`toolcall_delta` 到达时参数文本可能只是 `{"path":` 这样的片段，不是合法 JSON。只有 `toolcall_end` 或 `done` 之后，工具调用才被视为完整，随后才由 Agent Loop 校验并决定是否执行。提前 `JSON.parse` 会抛错，或拼出半个路径去执行，把增量拼进 shell 更危险。正确策略是流式阶段只展示“正在调用 read”，等完整 `ToolCall` 到手再校验执行。
:::

::: details 第 3 题 · partial 是共享实时对象
不能。事件里的 `partial` 是正在构建的助手消息，是共享的实时对象，不是事件时刻的深拷贝，后面的事件会继续修改同一个对象。若把它当历史快照保存，读到的内容会随后续 delta 一起变化，历史就不稳定。常规做法是每个事件到来时重新渲染当前值，在 `message_end` 或 `result()` 时保存最终消息；确实需要逐时刻快照才自己复制，但那会增加分配。
:::

::: details 第 4 题 · done.reason 的取值
成功流的 `done` 事件中，`reason` 是 `"stop" | "length" | "toolUse" | "deferred"`，分别是自然结束、达到输出上限、请求工具、Provider 返回稍后可取的延迟结果。失败不走 `done`，而是 `error` 事件，带 `reason: "error" | "aborted"` 和一条 `stopReason` 为 error 或 aborted 的 `AssistantMessage`。所以判断是否正常完成要看事件类型，不能只看有没有内容。
:::

::: details 第 5 题 · 取消后仍需释放资源
`abort()` 只发出取消信号，流式请求和工具执行可能仍持有网络连接、文件句柄或子进程。界面若立刻显示“已取消”就返回，后台资源还在，可能继续写文件、占用端口，让上层误判状态。正确做法是把 `AbortSignal` 一路传给 fetch、文件流和子进程，等它们真正结束、事件以 `aborted` 收尾后再算完成；半截文本不能当成功结果。
:::

::: details 第 6 题 · 以最终消息为准
以 `done` 或 `error` 事件里的 `message`，或 `stream.result()` 返回的完整 `AssistantMessage` 为准；Agent 层则是 `message_end` 的 `message`。UI 里累加的 `text` 只是显示缓存，可能缺少 thinking 和 toolCall 块，也不含 usage、stopReason 等字段。持久化必须用完整消息，且不要在收到 `done` 后继续等同一流的增量，也不要让迟到事件修改已保存的消息。
:::

::: details 第 7 题 · delta 不是完整消息

delta 只是片段：内容块可能还没结束，工具参数可能还没拼完，最终 stopReason 也还没出现。写进 Session 的应该是 `message_end` 之后的完整 `AssistantMessage`。

UI 可以拿 `partial` 做增量渲染，但那是临时视图；历史快照必须是最终对象。否则撤销、重放和上下文组装都会读到半截消息。

:::

::: details 第 8 题 · 清理也要走完协议

abort 之后底层可能还会发出 `message_end`、`done` 或 `error` 事件，用来关闭流、释放连接和子进程。消费者提前停止读取，常导致悬挂的 Promise、未清理的监听器和永远不结束的 UI 状态。

正确模式是：收到取消后停止累加内容，但继续消费直到 `done`/`error`，并在 `finally` 里做清理。

:::
## 练习

1. 用 `EventStream` 模拟 text、toolcall、done 三类事件，逐个打印。
2. 把两个文本块的 delta 交错发送，验证索引能正确归位。
3. 在流中途触发 abort，确认事件消费者收到取消并停止累加。
4. 比较“每个 delta 都写入 Session”和“只在最终消息写入”两种策略。
5. 为一个 UI 设计增量渲染状态机：等待、生成中、工具调用中、完成、失败。

## 下一章

[第 43 章 逐步追踪 Agent Loop](43-agent-loop-trace.md) 会把消息、流式事件和工具执行串成一条完整时间线。
