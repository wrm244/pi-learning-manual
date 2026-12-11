---
title: "第 24 章 Buffer、编码与二进制"
description: "理解 `Buffer`、UTF-8 编码、字节和字符串的区别，学会安全处理分块数据。Agent 需要读取图片、子进程输出、HTTP 响应和 Session 文件，这些底层都可能以字节形式出现。"
---

# 第 24 章 Buffer、编码与二进制

## 本章目标

理解 `Buffer`、UTF-8 编码、字节和字符串的区别，学会安全处理分块数据。Agent 需要读取图片、子进程输出、HTTP 响应和 Session 文件，这些底层都可能以字节形式出现。

## 前置知识

- 知道字符串有长度，数组可以按下标访问。
- 理解流式数据会分成多个 chunk 到达。
- 会使用 `Buffer.from` 和 `toString` 的基本写法。

## 关键术语

| 术语 | 含义 |
|---|---|
| 字节 | 0 到 255 的 8 位单位，文件和网络传输的基本单位 |
| 编码 | 字符与字节之间的映射规则，例如 UTF-8 |
| chunk | 流或网络读取到的一块数据，边界不一定是字符边界 |
| 替换字符 | 解码失败时出现的 `�`，表示字节序列不完整或非法 |
| 视图 | 不复制底层内存，只改变读取范围或角度 |
| 内存池 | Node 为小 Buffer 分配预留的内部内存区域 |

### 把字符串想成菜单，Buffer 想成食材重量

`"你好"` 在菜单上写的是 **2 个字符**，但厨房真正要用的是 **6 个字节**（UTF-8 下每个汉字 3 字节）；emoji 看起来 1 个符号，`length` 却是 2（代理对），占 4 字节。

| 值 | `str.length` | `Buffer.byteLength(str)` |
|---|---|---|
| `"hello"` | 5 | 5 |
| `"你好"` | 2 | 6 |
| `"😀"` | 2 | 4 |

所以网络传输、文件大小、HTTP `Content-Length` 都以**字节**计。用 `str.length` 去设置长度或切块，是中文和 emoji 场景最经典的 bug 来源。

## 字符串与字节

JavaScript 字符串由文本单元组成；文件、网络和进程管道传输的是字节。

```js
const text = "你好";
const bytes = Buffer.from(text, "utf8");

console.log(bytes);
console.log(bytes.length);       // 6，UTF-8 中每个汉字通常 3 字节
console.log(bytes.toString("utf8")); // 你好
```

```mermaid
flowchart LR
    Text["JavaScript 字符串"] --> Encode["Buffer.from(text, 'utf8')"]
    Encode --> Bytes["UTF-8 字节<br/>E4 BD A0 E5 A5 BD"]
    Bytes --> Decode["bytes.toString('utf8')"]
    Decode --> Text2["JavaScript 字符串"]
```

`"你好".length` 是 2，而 UTF-8 字节长度是 6。显示字符数、字节数和 token 数不是同一个概念。

## 创建 Buffer

```js
const fromText = Buffer.from("hello", "utf8");
const fromArray = Buffer.from([104, 101, 108, 108, 111]);
const empty = Buffer.alloc(8);
const unsafe = Buffer.allocUnsafe(8);
```

- `Buffer.from` 从已有数据创建。
- `Buffer.alloc` 创建并清零。
- `Buffer.allocUnsafe` 只分配内存，不保证初始内容为零。

`allocUnsafe` 更快，但使用前必须完全覆盖。不要把它当成已初始化数据。

## 常用编码

```js
const text = "hello";

console.log(Buffer.from(text, "utf8").toString("hex"));
console.log(Buffer.from(text, "utf8").toString("base64"));
console.log(Buffer.from("68656c6c6f", "hex").toString("utf8"));
```

常见编码：

- `utf8`：文本、JSON、Markdown。
- `base64`：二进制嵌入文本协议。
- `hex`：调试字节。
- `ascii`、`latin1`：特定协议或旧格式。

不是所有内存都能无损转成 `utf8`。图片、压缩包和随机二进制应使用 `base64` 或直接传字节。

## `subarray` 与拷贝

```js
const source = Buffer.from("abcdef");
const part = source.subarray(1, 4);
console.log(part.toString()); // bcd

part[0] = "B".charCodeAt(0);
console.log(source.toString()); // aBcdef
```

`subarray` 共享底层内存，修改视图会影响原 Buffer。需要独立副本时用 `Buffer.from(part)`。

## `StringDecoder` 处理分块 UTF-8

一个 UTF-8 汉字可能跨两个数据块。直接对每块调用 `toString("utf8")` 可能产生替换字符。

先构造一个完整字符串，再故意从第一个汉字的中间切开：

```js
const full = Buffer.from("你好", "utf8");
const chunk1 = full.subarray(0, 1);
const chunk2 = full.subarray(1);

console.log(JSON.stringify(chunk1.toString("utf8")));
console.log(JSON.stringify(chunk2.toString("utf8")));
```

输出类似：

```text
"�"
"��好"
```

第一块只有 `你` 的一个字节，第二块从 `你` 的中间开始。分别解码时，两个块都无法独立组成合法字符。`StringDecoder` 会保留不完整的字节，等下一块到达后再一起解码：

```js
import { StringDecoder } from "node:string_decoder";

const decoder = new StringDecoder("utf8");
const pieces = [];

pieces.push(decoder.write(chunk1));
pieces.push(decoder.write(chunk2));
pieces.push(decoder.end());

const text = pieces.join("");
console.log(text); // 你好
```

`chunk1`、`chunk2` 来自上面的完整例子。单独运行第二段时，需要保留这两个变量。`StringDecoder` 会把不完整的多字节序列留到下一次，而不是立刻替换成 `�`。

Pi 的 `loadEntriesFromFile()` 使用 `openSync` 读取大块字节，再用 `StringDecoder` 和换行符拆分 JSONL。这样既避免一次性读完整文件，也不会在 Buffer 边界破坏 UTF-8 字符。

## Node Stream 中的编码

设置编码后，`data` 事件得到字符串：

```js
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  console.log(typeof chunk); // string
});
```

不设置时通常得到 Buffer。两种模式不要混用；一旦调用了 `setEncoding`，之后的 chunk 都按该编码处理。

## 二进制与 JSON

JSON 不能直接表示任意字节：

```js
const data = Buffer.from([0, 255, 1, 2]);
const json = JSON.stringify(data);
console.log(json); // {"type":"Buffer","data":[...]}
```

这依赖 Node 的 `Buffer.toJSON()` 表示，不是通用协议。跨语言传输时显式使用 base64：

```js
const encoded = data.toString("base64");
const decoded = Buffer.from(encoded, "base64");
```

Pi 的图片内容在消息中通常使用明确的 base64 字段和 MIME 类型，而不是直接把 Buffer 塞进 JSON。

## 大 Buffer 与内存

```js
const buffer = Buffer.alloc(100 * 1024 * 1024);
```

这会分配约 100 MB 内存。大文件不要一次性读入，优先使用流式处理。工具输出也应有截断和大小限制，避免把巨大结果送进模型上下文。

## `Buffer.byteLength`

```js
const text = "你好";
console.log(text.length);                 // 2
console.log(Buffer.byteLength(text, "utf8")); // 6
```

HTTP `Content-Length`、流控和文件大小通常按字节计算。

## 实验：观察截断风险

```js
const bytes = Buffer.from("你好", "utf8");

for (let index = 0; index < bytes.length; index += 1) {
  console.log(index, bytes.subarray(0, index + 1).toString("utf8"));
}
```

观察在某些位置会出现替换字符，因为多字节字符被截断了。这就是流式文本处理需要 `StringDecoder` 或 `TextDecoder` 的原因。

浏览器和现代 Node 也可以使用：

```js
const decoder = new TextDecoder("utf-8");
const text = decoder.decode(bytes, { stream: true });
```

选择一种方式并在整个数据流中保持一致。

### 三种解码方式怎么选

| 场景 | 推荐方式 | 原因 |
|---|---|---|
| 一次性拿到完整 Buffer | `buffer.toString("utf8")` | 没有跨 chunk 边界 |
| 逐块读取 UTF-8 文本 | `StringDecoder` | 会暂存不完整的多字节字符 |
| Web Streams 或浏览器兼容代码 | `TextDecoder({ stream: true })` | 遵循标准文本解码接口 |
| 图片、压缩包、任意二进制 | 不做文本解码 | 保持字节原样，交给对应解析器 |

最后一条很重要。图片和可执行文件不是“解码失败”，而是根本不应该按文本理解。Agent 读取图片时通常转成 base64 或直接传字节，不会把它塞进 UTF-8 字符串。

### 内存安全三条

1. **`alloc` 清零，`allocUnsafe` 不清零**：后者更快，但新 Buffer 里可能有上次内存残留的敏感数据；除非马上写满并确认不外泄，否则用 `alloc`。
2. **`subarray` 共享内存**：它只是同一块内存的一个窗口，改动子视图会影响母 Buffer；母 Buffer 被小片段引用时，整块内存都无法回收。
3. **长期保存要复制**：`Buffer.from(sub)` 会拷贝出独立副本；把网络 chunk 的片段存进数组前先复制，避免后续复用缓冲池时数据被覆盖。

## 自测

1. 字符串长度与 UTF-8 字节长度一定相同吗？
2. `Buffer.allocUnsafe` 与 `Buffer.alloc` 的区别是什么？
3. `subarray` 创建的 Buffer 会共享内存吗？
4. 为什么按任意字节块直接 `toString("utf8")` 可能出错？
5. 任意二进制数据如何安全放进 JSON？
6. `Buffer.from`、`Buffer.alloc`、`Buffer.allocUnsafe` 分别适合什么场景？
7. 为什么 `subarray` 的片段长期保存前要拷贝一份？


### 参考答案

::: details 第 1 题 · 字符串长度与字节长度
不一定相同。JavaScript 字符串按 UTF-16 代码单元计数，字节数取决于编码：`"你好".length` 是 2，而 UTF-8 下是 6 字节，因为每个汉字通常占 3 字节。emoji 更明显，一个字符在字符串里可能占 2 个代码单元、4 个字节。

凡是按字节计算的场景——HTTP 的 `Content-Length`、流控、文件大小、Buffer 分配——都要用 `Buffer.byteLength(text, "utf8")`，不能拿 `text.length` 代替。
:::

::: details 第 2 题 · allocUnsafe 与 alloc
`Buffer.alloc(8)` 分配 8 字节并把内容清零；`Buffer.allocUnsafe(8)` 只分配内存，不保证初始内容为零，里面可能残留之前用过的数据。

`allocUnsafe` 更快，因为它跳过了清零，Node 的小 Buffer 内存池也依赖这一点。代价是使用前必须把每个字节都写满，否则会把残留内容当成数据读出去。不确定时就用 `alloc`。
:::

::: details 第 3 题 · subarray 是否共享内存
会共享。`subarray` 返回的是视图，不复制底层内存，`part[0] = ...` 会直接改到 `source` 身上。

这带来零拷贝的好处，也带来别名风险：把 subarray 传给别的模块后，对方修改会影响原始 Buffer，而原始 Buffer 又可能被别处持有。需要独立的快照时用 `Buffer.from(part)` 显式复制。
:::

::: details 第 4 题 · 按块解码为什么会出错
流的 chunk 边界由底层 I/O 决定，可能正好落在多字节字符中间。一个 UTF-8 汉字被切成两半后，单独解码两块都得不到合法字符，`toString("utf8")` 只能输出替换字符 `�`，而且信息已经丢失。

解决办法是让解码器跨块保存状态：`StringDecoder` 会把不完整的多字节序列留到下一块，`end()` 时再冲刷；Web Streams 场景用 `TextDecoder` 的 `{ stream: true }`。同一路数据流里只选一种，不要混用。
:::

::: details 第 5 题 · 二进制如何放进 JSON
显式转成 base64 字符串，接收端用 `Buffer.from(encoded, "base64")` 还原。base64 是纯文本，任何 JSON 实现都能无损传输。

`JSON.stringify(buffer)` 得到的 `{"type":"Buffer","data":[...]}` 只是 Node 的 `Buffer.toJSON()` 表示，不是通用协议，别的语言不会自动还原。Pi 的图片内容因此使用明确的 base64 字段加 MIME 类型，而不是把 Buffer 直接塞进 JSON。
:::

::: details 第 6 题 · 三种创建方式的分工

`Buffer.from(data)` 从字符串、数组或已有 Buffer 创建，内容来自你给的数据（多数情况会复制）；`Buffer.alloc(n)` 创建 n 字节且全部清零，适合先建空容器再写入；`Buffer.allocUnsafe(n)` 不初始化，速度最快，但必须自己写满每一个字节。

默认选 `from` / `alloc`；只有在性能剖析证明确实是瓶颈，且能保证写满全部字节时才用 `allocUnsafe`。

:::

::: details 第 7 题 · 共享内存的两个风险

一是数据风险：Node 的网络读取常复用内部缓冲池，你以为保存下来的片段可能在下一次读取时被改写。二是内存风险：只要保留一个 1 字节的 `subarray`，背后整块（可能 64KB）Buffer 都不能被 GC 回收。

`Buffer.from(slice)` 复制出独立的小块，两个问题一起解决。

:::
## 练习

1. 把 `"你好"`、emoji 和普通英文分别编码为 Buffer，比较字符串长度与字节长度。
2. 把 `"你好"` 的 Buffer 按 1、2、3 字节切块，使用和不使用 `StringDecoder` 各解码一次。
3. 读取一张图片的前 16 个字节，用十六进制打印，不尝试 `toString("utf8")`。
4. 解释 `alloc`、`allocUnsafe` 和 `from` 三者分别适合什么场景。
5. 找出 Pi 中把图片或工具输出转换为文本/字节的代码，记录转换边界。

## 在 Pi 中继续观察

阅读：

- `packages/coding-agent/src/core/session-manager.ts` 的 `loadEntriesFromFile()`。
- `packages/coding-agent/src/core/tools/read.ts` 对图片和大文件内容的处理。
- `packages/ai/src/types.ts` 中 `ImageContent` 的字段。

下一章：[第 25 章 Stream、readline 与 JSONL](25-node-streams-jsonl.md)。
