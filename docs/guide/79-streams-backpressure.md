---
title: "第 79 章 流、背压与事件缓冲"
description: "Node 服务里很多问题不是“不会写流”，而是“没有尊重背压”。本章把第 25 章的 Stream 基础推进到真实服务设计：为什么 `write()` 会返回 `false`；`drain`、…"
---

# 第 79 章 流、背压与事件缓冲

## 本章目标

Node 服务里很多问题不是“不会写流”，而是“没有尊重背压”。本章把第 25 章的 Stream 基础推进到真实服务设计：

- 为什么 `write()` 会返回 `false`。
- `drain`、`pipe` 和 `for await` 分别解决什么问题。
- SSE 和日志流中怎样限制缓冲。
- Agent 事件风暴怎样合并、丢弃或限流。
- 怎样避免慢消费者拖垮整个进程。

## 前置知识

先读第 25、27、28、69 章。需要理解 Readable、Writable、`readline` 和 SSE。

## 关键术语

| 术语 | 含义 |
|---|---|
| 背压 | 消费者处理不过来时，生产者应减速 |
| highWaterMark | 流内部缓冲区的软上限 |
| drain | 缓冲区排空后可继续写入的事件 |
| backpressure | Node 中背压机制的英文术语 |
| buffer | 临时保存尚未处理的数据 |
| drop | 主动丢弃低价值数据 |
| coalesce | 合并多个相邻更新 |

### 背压像水管里的水锤

| 信号 | 含义 | 正确反应 |
|---|---|---|
| `write()` 返回 `true` | 缓冲区还能收 | 继续写 |
| `write()` 返回 `false` | 缓冲区快满 | 暂停，等 `drain` |
| `drain` | 缓冲区排空 | 恢复写入 |
| `pipe()` / `pipeline()` | 自动传递背压 | 优先使用 |

忽略返回值会让事件持续堆在 Node 内存里。另一个常见错误是把“数据块”当“一行”：网络分块与 JSONL 行边界毫无关系。

## 一个常见错误

```js
for await (const event of agentEvents) {
  response.write(`${JSON.stringify(event)}\n`);
}
```

这段代码在事件少时正常。事件密集、客户端慢时，`response.write()` 会把数据堆在 Node 内部缓冲区。缓冲区不断增长，最终内存上升。

`write()` 的返回值很重要：

```js
const canContinue = response.write(line);

if (!canContinue) {
  await once(response, "drain");
}
```

`false` 不是说写入失败，而是说“缓冲区已经到水位线，请先暂停”。

## 背压时序

```mermaid
sequenceDiagram
    participant Producer as 事件生产者
    participant Stream as Writable
    participant Consumer as 慢客户端

    Producer->>Stream: write() -> true
    Producer->>Stream: write() -> true
    Producer->>Stream: write() -> false
    Note over Producer: 暂停生产
    Stream->>Consumer: 逐步发送
    Stream-->>Producer: drain
    Note over Producer: 恢复生产
```

这就是背压的核心。它不会自动暂停你的业务循环，除非你检查返回值或正确使用 `pipe`。

## `pipe` 为什么更安全

```js
readable.pipe(writable);
```

`pipe` 会帮你在内部处理 `drain` 和暂停读取。手写转发时，需要自己处理。

Node 18+ 也可以使用：

```js
import { pipeline } from "node:stream/promises";

await pipeline(readable, transform, writable);
```

`pipeline` 还会传递错误并清理资源，适合文件复制、日志转发和协议转换。

## JSONL 逐行读取

事件流经常以 JSONL 形式传输。不要等到全部收到后再 `split("\n")`。

```js
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of lines) {
  if (!line.trim()) continue;
  const event = JSON.parse(line);
  handle(event);
}
```

`readline` 会处理跨 chunk 的不完整行。这比手动按 chunk 拼接简单得多。

## 分块不等于一行

TCP 和文件流只保证字节顺序，不保证每次 `data` 事件正好是一行：

```text
chunk 1: {"type":"agent_st
chunk 2: art"}\n{"type":"message_update"
```

如果直接 JSON.parse 每个 chunk，会失败。解决方式：

1. 用 `readline`。
2. 或维护一个字符串缓冲区，遇到 `\n` 再处理。

## SSE 的背压

SSE 响应本质上是一个长连接的 Writable。发送前检查返回值：

```js
import { once } from "node:events";

async function writeSse(response, event) {
  const frame = `data: ${JSON.stringify(event)}\n\n`;

  if (!response.write(frame)) {
    await once(response, "drain");
  }
}
```

还要处理客户端断开：

```js
response.on("close", () => {
  unsubscribe();
});
```

否则 Agent 继续给不存在的客户端生成事件，浪费资源。

## Agent 事件风暴

模型流式输出可能每个 token 一个 delta。工具输出又可能一次产生几 MB 文本。直接转发会产生事件风暴。

常见策略：

| 策略 | 适用场景 | 代价 |
|---|---|---|
| 原样转发 | 调试、小流量 | 网络和 UI 压力大 |
| 时间窗口合并 | 文本 delta | 略微延迟 |
| 按大小截断 | 工具输出 | 信息丢失，需要提示 |
| 只发摘要 | 大文件、长日志 | 不能看到细节 |
| 丢弃旧状态更新 | 光标、动画类事件 | 只适合可丢失事件 |

文本 delta 的时间窗口合并示例：

```js
let pending = "";
let timer;

function queueDelta(delta) {
  pending += delta;

  if (!timer) {
    timer = setTimeout(() => {
      emitTextDelta(pending);
      pending = "";
      timer = undefined;
    }, 16);
  }
}
```

这不是 Pi 内部实现，只是说明“合并”如何工作。真实项目还要处理 flush、结束事件和错误。

## 有界队列

如果必须异步转发事件，就用有上限的队列：

```text
生产者 -> bounded queue -> 发送 worker -> 客户端
```

队列满时可以选择：

1. 等待空位，施加背压。
2. 丢弃低优先级事件。
3. 合并同类事件。
4. 断开慢消费者。

不要选择无限增长。无限队列只是把问题推迟到内存耗尽。

## 竞态：关闭时还有事件

客户端断开、Agent 结束和队列 flush 可能同时发生。关闭顺序要显式：

```mermaid
flowchart TD
    Close["收到 close / abort"] --> Unsub["停止订阅新事件"]
    Unsub --> Flush["flush 必要尾事件"]
    Flush --> End["end response / 释放资源"]
```

Pi 层等待 `agent_settled` 后再关闭 run，能减少尾部事件丢失。第 78 章的状态机在这里发挥作用。

## 大工具输出

工具输出很容易成为最大流量源：

- `read` 大文件。
- `bash` 产生长日志。
- MCP server 返回大 JSON。

服务端应限制：

```text
单次 tool result 最大字符数
单层数组最大元素数
单行最大长度
总事件数
```

超出时返回截断提示，并告诉模型可以使用更窄的查询。Pi 的工具和 Codemode 都有“控制进入模型上下文的数据量”的设计思想，第 44、59 章已经讲过。

## 实验：观察 `write()` 返回 false

写一个大循环向 stdout 写入，记录第一次 `false` 出现前写了多少行：

```js
let count = 0;

while (count < 100000) {
  const ok = process.stdout.write(`${count}\n`);
  count += 1;

  if (!ok) {
    console.error(`backpressure at ${count}`);
    break;
  }
}
```

把输出重定向到慢消费者或文件，观察阈值变化。结论不是记住具体数字，而是确认背压由消费者速度和水位线共同决定。

### 事件风暴要有闸门

Agent 事件在工具返回大结果时会突然密集。为队列设上限：满了要么等待空位（施加背压），要么丢弃低优先级事件并告知客户端。

客户端断开后要停止写入并取消订阅，否则事件还在产生却没有消费者。大工具输出要在服务端截断或写入文件，只把摘要与 `full_output_path` 放进流。

## 自测

1. `write()` 返回 `false` 的含义是什么？
2. 为什么不能把每个 TCP chunk 当完整 JSONL 行？
3. `pipeline()` 比手写 `pipe` 多解决了什么问题？
4. SSE 慢客户端为什么可能造成内存增长？
5. 哪些 Agent 事件适合合并或丢弃，哪些不能？

6. 为什么按 chunk 读取不等于按行读取？
7. 客户端断开后继续写 SSE 事件为什么危险？

### 参考答案

::: details 第 1 题 · 返回值 false 的语义
`false` 不是写入失败，而是内部缓冲区已达到 `highWaterMark`，生产者应当暂停，等 `drain` 事件后再继续。它是 Node 把消费者速度反馈给生产者的机制。

忽略返回值会让数据持续堆在内存里，慢客户端最终拖垮进程。正确写法：

```js
if (!response.write(frame)) {
  await once(response, "drain");
}
```
:::

::: details 第 2 题 · TCP 分块与行边界
TCP 只保证字节顺序，不保证一次 `data` 事件正好是一行：一个 JSON 可能被拆到两个 chunk，也可能一个 chunk 里有多行。对每个 chunk 直接 `JSON.parse` 会抛错。

解决办法是用 `readline`（`crlfDelay: Infinity`）按行读取，它内部会处理跨 chunk 的不完整行；或者自己维护一个字符串缓冲区，遇到 `\n` 才切出一条完整消息，剩余部分留在缓冲区等下一次数据。
:::

::: details 第 3 题 · 错误传递与资源清理
`pipe` 已经会处理 `drain` 与暂停读取，但错误传播和资源清理要自己写。`pipeline` 在此基础上：任一环节出错时销毁其余流、释放句柄，并把错误作为 rejected Promise 抛出，可以直接 `await`。

```js
await pipeline(readable, transform, writable);
```

所以文件复制、日志转发、协议转换应优先用 `pipeline`；手写转发则必须自己处理 `drain`、`error` 和清理。
:::

::: details 第 4 题 · 慢客户端与内存增长
SSE 响应是一个长连接 Writable。客户端读得慢时 `write()` 返回 `false`，若继续无条件写入，数据就堆在进程缓冲区，内存随事件数量增长，最终可能耗尽。

解法：检查返回值并等待 `drain`；限制队列长度；合并高频 delta；对持续跟不上的客户端直接断开。客户端断开后还要 `unsubscribe()`，否则 Agent 会继续为不存在的连接生产事件。
:::

::: details 第 5 题 · 事件合并与丢弃边界
适合合并：文本 delta（16ms 时间窗口合并，代价是略微延迟）、光标和动画类可丢失的状态更新。适合截断：大工具输出，保留摘要和截断提示。

不能丢：tool call 与 tool result 的对应关系（丢了模型无法继续）、`done` / `error` 和 `agent_settled` 这类终态事件（丢了客户端会卡在“运行中”）。原则是按“丢失后能否恢复语义”分类，而不是按事件大小。
:::


::: details 第 6 题 · 分块边界由传输决定

TCP/流按任意大小分块，一条 JSONL 可能跨两个 chunk，一个 chunk 也可能包含三行。

要维护一个缓冲区，按换行符切分，只处理完整行；残留部分留到下一次数据到达。

:::

::: details 第 7 题 · 没有消费者，只有堆积

客户端断开后 socket 不再消费数据，继续写只会把事件堆在服务端内存和内核缓冲区，直到资源耗尽。

应在 `close`/`aborted` 事件里清理订阅、定时器和待写队列，让 run 知道没有订阅者。

:::


## 下一章

第 80 章开始实战：从零实现一个迷你 Agent。前面所有基础会在这里第一次完整合流。
