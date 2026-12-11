# 第 25 章 Stream、readline 与 JSONL

## 本章目标

理解可读流、可写流、背压、行解析和 JSONL。Pi 的 RPC、JSON 输出和 Session 文件都以 JSONL 为基础，模型流式输出也以事件流形式传回。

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

## 自测

1. 流为什么不能假设一次 `data` 就是一整条消息？
2. 背压是什么？`write()` 返回 `false` 时应该做什么？
3. `readline` 为什么不适合严格 JSONL 协议？
4. JSONL 的坏行应该如何处理？
5. 流式 delta 与最终 message 有什么不同？

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/core/session-manager.ts` 的 `loadEntriesFromFile()`。
- `packages/coding-agent/src/modes/rpc/rpc-mode.ts` 的 stdin/stdout 处理。
- `packages/coding-agent/docs/rpc.md` 的 Framing 一节。

下一章：[第 26 章 child_process 子进程](26-node-child-process.md)。
