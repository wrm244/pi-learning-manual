---
title: "第 25 章 Stream、readline 与 JSONL"
description: "理解可读流、可写流、背压、行解析和 JSONL。Pi 的 RPC、JSON 输出和 Session 文件都以 JSONL 为基础，模型流式输出也以事件流形式传回。"
---

# 第 25 章 Stream、readline 与 JSONL

## 本章目标

理解可读流、可写流、背压、行解析和 JSONL。Pi 的 RPC、JSON 输出和 Session 文件都以 JSONL 为基础，模型流式输出也以事件流形式传回。

## 前置知识

- 会使用 `async/await` 和 `for await...of`。
- 理解 Buffer 与 UTF-8 分块可能切断多字节字符。
- 知道 JSON 对象如何序列化和解析。

## 关键术语

| 术语 | 含义 |
|---|---|
| 流 | 按块产生或消费数据的抽象，不要求一次拿到全部内容 |
| chunk | 流的一次数据块，边界与业务记录边界无关 |
| 背压 | 下游消费不过来时，向上游施加的减速信号 |
| `pipeline` | 把多个流串联并统一传播错误和关闭事件的 API |
| JSONL | 每行一个独立 JSON 值的文本格式 |
| 帧 | 协议中的一个完整记录，例如一行 RPC 命令或事件 |

### 把流想成一条传送带

一次性 `readFile` 像把整箱货搬进仓库再拆；流（Stream）像传送带：货一件件经过，内存里永远只留一小段。

| 概念 | 传送带类比 | 代码里的表现 |
|---|---|---|
| chunk | 传送带上这一小段货 | `data` 事件拿到的是 Buffer/字符串片段 |
| 边界 | 货箱之间的接缝 | chunk 边界与 JSONL 的换行**没有任何关系** |
| 背压 | 下游堆满了，上游该慢点 | `write()` 返回 `false` → 暂停读取，等 `drain` |
| `pipeline` | 一条封好的流水线 | 自动转发错误、关闭各段、返回 Promise |
| JSONL | 每件货是一整行 | 一行一个 JSON 事件，靠 LF 分隔 |

推断“一个 chunk 就是一条消息”是流处理最常见的错误：chunk 可能把一条消息切成两半，也可能一次装下三条半。

## 为什么不能一次读完整文件

```js
const text = await readFile("huge.log", "utf8");
```

如果文件有数 GB，这会同时占用巨大内存。流式处理把数据分成块：

```mermaid
flowchart LR
    File["文件"] --> Read["读取一块"]
    Read --> Process["处理这一块"]
    Process --> More{"还有数据?"}
    More -->|是| Read
    More -->|否| Done["结束"]
    Memory["任意时刻只保留当前块"] -.-> Read
```

内存占用不随文件总大小线性增长。

## 可读流

```js
import { createReadStream } from "node:fs";

const stream = createReadStream("package.json", {
  encoding: "utf8",
});

for await (const chunk of stream) {
  console.log("chunk:", chunk.length);
}
```

异步迭代在流关闭时结束。若中途 `break`，应确保流被销毁，避免资源悬挂。

事件方式：

```js
stream.on("data", (chunk) => {
  console.log(chunk);
});

stream.on("error", (error) => {
  console.error(error);
});

stream.on("end", () => {
  console.log("done");
});
```

必须处理 `error`。未处理的流错误可能导致进程异常退出。

## 可写流与背压

```js
import { createWriteStream } from "node:fs";

const output = createWriteStream("/tmp/out.txt", { encoding: "utf8" });

const ok = output.write("line 1\n");
if (!ok) {
  await new Promise((resolve) => output.once("drain", resolve));
}

output.end("line 2\n");
```

`write()` 返回 `false` 表示内部缓冲区满了，生产者应该等待 `drain`。这叫背压。继续无视返回值写入，会把内存撑大。

## `pipeline`

```js
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

await pipeline(
  createReadStream("input.txt"),
  createWriteStream("/tmp/output.txt"),
);
```

`pipeline` 会把错误和关闭传播到整条链。涉及多个流时优先使用它，而不是手动串联每个 `pipe()` 和错误处理。

## `readline`

逐行读取：

```js
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const input = createReadStream("notes.txt", { encoding: "utf8" });
const lines = createInterface({ input, crlfDelay: Infinity });

for await (const line of lines) {
  if (line.trim()) {
    console.log(line);
  }
}
```

`readline` 适合人与终端交互，以及普通文本行读取。处理严格协议时要小心：Node 的 `readline` 还会识别 `U+2028`、`U+2029` 等 Unicode 行分隔符，而 JSONL 协议只应把 LF 当记录边界。

Pi 的 RPC 文档明确要求按字节流或 UTF-8 流读取 stdout，再只按 LF 拆分记录。不要把通用 `readline` 当成严格 JSONL 协议的完整实现。

## 手动按 LF 拆 JSONL

```js
async function* jsonLines(stream) {
  let pending = "";

  for await (const chunk of stream) {
    pending += typeof chunk === "string" ? chunk : chunk.toString("utf8");

    let newline = pending.indexOf("\n");
    while (newline !== -1) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      if (line.trim()) {
        yield JSON.parse(line);
      }
      newline = pending.indexOf("\n");
    }
  }

  if (pending.trim()) {
    yield JSON.parse(pending);
  }
}
```

这个简化版本仍有两个问题：

- 字符串切分可能破坏跨 chunk 的 UTF-8 多字节字符。
- 没有限制单行最大长度，恶意输入可以让 `pending` 无限增长。

生产实现应使用 `StringDecoder` 或 `TextDecoder`，并设置上限。

## JSONL 格式

JSONL 是“每行一个完整 JSON 对象”：

```jsonl
{"type":"start","id":"1"}
{"type":"text","delta":"hello"}
{"type":"done","id":"1"}
```

优点：

- 可以边写边读。
- 每行相对独立。
- 便于追加和恢复。
- 日志工具容易按行筛选。

缺点：

- 单行可能很大。
- 坏行要单独处理。
- 不适合一次性随机访问整个文档结构。
- 如果字符串里包含真实换行，必须由 JSON 转义，不能裸写。

### chunk 边界不是行边界

最关键的直觉是：网络或文件给你的 chunk 可能在任何位置断开。

```text
chunk 1: {"type":"te
chunk 2: xt","delta":"hel
chunk 3: lo"}\n{"type":"done"}\n
```

只有把 chunk 拼起来并找到 `\n`，才能得到两条完整记录：

```text
{"type":"text","delta":"hello"}
{"type":"done"}
```

如果每收到一个 chunk 就 `JSON.parse`，前两次都会失败。正确处理是维护 `pending` 缓冲，循环取出所有完整行，最后一行留到下一次。

```mermaid
flowchart LR
    C1["chunk 1"] --> B["pending 缓冲区"]
    C2["chunk 2"] --> B
    C3["chunk 3"] --> B
    B --> Find{"找到 LF?"}
    Find -->|是| Emit["取出一整行并解析"]
    Emit --> Find
    Find -->|否| Keep["保留剩余部分"]
```

还要区分“流结束”和“最后一行结束”。文件末尾可以没有换行，所以流结束后要检查 `pending` 是否还有内容。

## 解析坏行

```js
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch (error) {
    return {
      type: "parse_error",
      line,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
```

是否跳过、修复还是终止，取决于场景：

- 日志：跳过并记录。
- RPC 协议：返回解析错误。
- Session：必须谨慎，不能静默丢失关键历史。
- 测试：直接失败。

Pi 的 Session 读取器会跳过格式错误的行，并在文件末尾缺少换行时补上换行后继续追加。具体行为见 `loadEntriesFromFile()`。

## 异步行序列

把 JSONL 包装成异步生成器后，可以自然消费：

```js
for await (const record of jsonLines(process.stdin)) {
  console.log(record.type);
}
```

这正适合长连接和子进程协议。生成器可以在每一行之间暂停，调用者处理不过来时自然形成背压。

## 流式与“最终结果”

流事件是增量：

```mermaid
flowchart LR
    Start["开始流"] --> D1["text_delta"]
    D1 --> D2["text_delta"]
    D2 --> D3["text_delta"]
    D3 --> End["最终 message / done"]
    D1 -.-> UI["UI 增量显示"]
    End -.-> Store["Session 保存完整消息"]
```

最终消息是一个完整对象。二者用途不同：

- UI 用 delta 实时显示。
- Session 保存最终消息。
- 业务判断等待 `done` 或最终 message。

不要把每个 delta 都当成完整回复，也不要把最终消息当成实时输出。第 42 章会详细讲模型流事件。

## 实验：写一个 JSONL 文件

```js
import { appendFile } from "node:fs/promises";

const events = [
  { type: "start", id: "run-1" },
  { type: "text", delta: "hello" },
  { type: "end", id: "run-1" },
];

for (const event of events) {
  await appendFile("/tmp/events.jsonl", `${JSON.stringify(event)}\n`, "utf8");
}
```

再读取：

```js
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const lines = createInterface({
  input: createReadStream("/tmp/events.jsonl", "utf8"),
  crlfDelay: Infinity,
});

for await (const line of lines) {
  console.log(JSON.parse(line));
}
```

### 流处理排错清单

1. **半行**：保留上次没遇到 LF 的残余字符串，拼到下一个 chunk 前面。
2. **坏行**：逐行 `try/catch`，记录原始行后跳过；不要让一条坏数据终止整条流。
3. **背压**：`readable.pipe(writable)` 或 `pipeline` 会处理；手写时务必监听 `drain`。
4. **错误**：`pipeline` 里任何一段出错都会销毁整条链；手写的 `pipe` 不会自动传播错误。
5. **结束**：等 `close`/`end` 再认定完成，别看到第一个 chunk 就宣布成功。

## 自测

1. 流为什么不能假设一次 `data` 就是一整条消息？
2. 背压是什么？`write()` 返回 `false` 时应该做什么？
3. `readline` 为什么不适合严格 JSONL 协议？
4. JSONL 的坏行应该如何处理？
5. 流式 delta 与最终 message 有什么不同？
6. 为什么 `for await (const chunk of stream)` 仍要自己处理跨 chunk 的半行？
7. 为什么 `pipeline` 比手动 `pipe` 更安全？


### 参考答案

::: details 第 1 题 · chunk 边界不是消息边界
chunk 的切分由底层 I/O 决定，和业务记录边界无关：一条消息可能跨多个 chunk 到达，一个 chunk 也可能包含好几条消息。比如 `{"type":"te`、`xt","delta":"hel`、`lo"}\n{"type":"done"}\n`。

每收到一块就 `JSON.parse` 会让前两次都失败。正确做法是维护 `pending` 缓冲，循环用 `indexOf("\n")` 取出所有完整行，剩下的留到下一次；流结束后还要检查 `pending`，因为文件末尾可能没有换行。
:::

::: details 第 2 题 · 背压
背压是下游消费不过来时向上游发出的减速信号。`write()` 返回 `false` 表示可写流内部缓冲区已经满了，生产者应停下等 `drain` 事件，再继续写。

```js
if (!output.write(chunk)) {
  await new Promise((resolve) => output.once("drain", resolve));
}
```

无视返回值继续写，数据会全部堆在内存里，最后把进程撑爆。这个机制让快生产者和慢消费者能够配对，而不是靠缓冲掩盖速度差。
:::

::: details 第 3 题 · readline 为什么不够严格
`readline` 面向终端交互和普通文本行读取，它除了 `\n` 还会识别 `U+2028`、`U+2029` 等 Unicode 行分隔符；而 JSONL 协议只应把 LF 当作记录边界。

如果一条 JSON 字符串里合法地包含 `U+2028`（JSON 允许它不被转义），`readline` 会把它切成两行，两半都无法解析。Pi 的 RPC 文档因此要求按字节流或 UTF-8 流读取 stdout，只按 LF 拆分；真正的严格实现要自己维护缓冲和单行长度上限。
:::

::: details 第 4 题 · 坏行的处理策略
先 `try { JSON.parse(line) } catch`，把它包装成一条解析错误记录（保留原始行和 `error.message`），而不是让一个异常中断整个流。是否继续取决于场景：

- 日志：跳过并记录。
- RPC 协议：返回解析错误给对端。
- Session：必须谨慎，不能静默丢掉关键历史；Pi 会跳过格式错误的行，并在文件末尾缺少换行时补上后继续追加。
- 测试：直接失败。

另外要区分“解析失败”和“协议未知”，前者是坏数据，后者可能是版本差异。
:::

::: details 第 5 题 · delta 与最终 message
delta 是流事件里的增量片段，它的用途是让 UI 边生成边显示；它不是完整回复，可能被任意切断，也不保证单独可读。最终 message 是一个完整对象，用于写入 Session、重放和业务判断。

两者不能互相替代：把每个 delta 当成完整回复会得到一堆碎片；只等最终消息又会失去实时反馈。判断“这一轮结束了”应等 `done` 事件或最终 message，而不是数最后一个 delta。
:::

::: details 第 6 题 · chunk 边界由 I/O 决定

流的 chunk 按底层读取的大小切分（常见 64KB），它不知道你在传 JSONL、CSV 还是图片。一条很长的 JSON 消息完全可能跨两个 chunk。

正确做法是维护一个 `buffer` 字符串：拼上 chunk，循环查找换行符，只解析换行之前的完整行，剩下的留到下一轮。`readline` 做了类似的事，但它对严格 JSONL 协议不够可控。

:::

::: details 第 7 题 · pipeline 包办了生命周期

手动 `pipe()` 只负责搬运数据：某一段报错时，其他段可能继续开着，错误也不会自动变成 Promise 的拒绝。`pipeline` 会级联销毁所有段、转发错误、等待清理完成，并支持 `await`。

凡是“可读 → 转换 → 可写”的链路，优先 `pipeline`；只有在需要精细控制背压信号时才手写。

:::
## 练习

1. 写一个 `splitLines(stream)`，只按 LF 拆分，并记录每行长度。
2. 构造一个 JSON 字符串跨两个 chunk 的读取场景，先复现解析失败，再修复。
3. 用 `pipeline` 把一个可读流写入文件，故意让中间转换器抛错，观察错误如何传播。
4. 给 JSONL 解析器加单行最大长度限制，超过时返回稳定的错误事件。
5. 比较 `readline` 和手动按 LF 拆分对 `U+2028` 的处理差异。

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/core/session-manager.ts` 的 `loadEntriesFromFile()`。
- `packages/coding-agent/src/modes/rpc/rpc-mode.ts` 的 stdin/stdout 处理。
- `packages/coding-agent/docs/rpc.md` 的 Framing 一节。

下一章：[第 26 章 child_process 子进程](26-node-child-process.md)。
