---
title: "第 81 章 给 Pi 写一个自定义工具"
description: "第 80 章用教学代码演示了“模型请求工具，宿主执行工具，再把结果交回模型”。本章把同一件事落到 Pi 的真实扩展 API：用 `defineTool()` 定义参数 schema、描述和执行函数；理解 `content`、…"
---

# 第 81 章 给 Pi 写一个自定义工具

## 本章目标

第 80 章用教学代码演示了“模型请求工具，宿主执行工具，再把结果交回模型”。本章把同一件事落到 Pi 的真实扩展 API：

- 用 `defineTool()` 定义参数 schema、描述和执行函数。
- 理解 `content`、`details`、`isError`、`structuredContent` 各自给谁看。
- 让工具接收 `AbortSignal`，并把进度报告给 UI。
- 设计一个只读、输出有上限、失败可解释的工具。
- 用 `pi -e` 加载扩展并验证工具是否被模型调用。

本章实现 `count_lines`：统计一个 UTF-8 文本文件的行数。它没有写文件、启动进程或访问网络等副作用，适合第一次练习。

## 前置知识

建议先读第 11、16、17、22、28、41、44、57 章。至少要知道：

- JSON 对象和 TypeScript 参数类型不是同一件事。
- `async` 函数抛出的异常会变成 rejected Promise。
- 文件和网络操作应该接受并传递 `AbortSignal`。
- 工具抛错和工具正常返回“失败结果”是两种不同的控制流。

### 工具是模型的手，不是模型的大脑

模型只输出“想调用哪个工具、参数是什么”的 JSON；真正读文件、发请求、执行计算的是宿主注册的 `execute()`。

`defineTool()` 只是保留参数类型推断的辅助函数，返回值仍是普通 `ToolDefinition`；注册由 `pi.registerTool()` 完成，运行时校验由 schema 负责。把工具写得再漂亮，也不会替模型做决策。

## 工具在系统中的位置

工具不是模型内部的一段代码。模型只生成“工具名 + JSON 参数”，真正执行的是 Pi 进程里的 JavaScript 函数。

```mermaid
flowchart LR
    Ext["Extension factory"] --> Reg["pi.registerTool()"]
    Reg --> Loadout["工具注册表 / loadout"]
    Loadout --> Prompt["system prompt 与工具 schema"]
    Prompt --> Model["模型"]
    Model --> Call["toolCall<br/>name + JSON 参数"]
    Call --> Validate["schema 校验与权限钩子"]
    Validate --> Exec["execute()"]
    Exec --> Result["content + details"]
    Result --> History["toolResult 消息"]
    History --> Model
```

这张图有三个边界：

1. `registerTool()` 只负责把工具放进注册表，不会替模型执行。
2. schema 校验发生在 `execute()` 之前。参数不合格时，工具函数根本不会运行。
3. `content` 会进入模型上下文，`details` 主要留给 UI、渲染和宿主状态。

## 最小工具

在临时目录创建 `count-lines-extension.ts`：

```ts
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

function countLines(text: string): number {
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

const countLinesTool = defineTool({
  name: "count_lines",
  label: "Count lines",
  description:
    "Count the lines in a UTF-8 text file. Use this for text files, not binary files.",
  promptSnippet: "count_lines: count the lines in a UTF-8 text file",
  parameters: Type.Object({
    path: Type.String({
      description: "Path to a UTF-8 text file, relative to the current workspace",
    }),
  }),

  async execute(_toolCallId, params, signal, _onUpdate, ctx) {
    const absolutePath = resolve(ctx.cwd, params.path);
    const text = await readFile(absolutePath, { encoding: "utf8", signal });
    const lines = countLines(text);

    return {
      content: [
        {
          type: "text",
          text: `${params.path} has ${lines} lines`,
        },
      ],
      details: {
        path: params.path,
        lines,
      },
    };
  },
});

export default function (pi: ExtensionAPI) {
  pi.registerTool(countLinesTool);
}
```

运行：

```bash
pi -e ./count-lines-extension.ts
```

然后输入：

```text
Use count_lines to count package.json.
```

是否真的调用工具由模型决定。如果模型没有调用，先用更明确的提示，或在交互界面中检查工具是否出现。工具已注册不等于模型一定会选择它。

## 逐段解释

### `defineTool()` 解决什么问题

`defineTool()` 是一个保留参数类型推断的辅助函数。它返回的对象仍然是普通 `ToolDefinition`，但当你把工具赋给变量、放进数组或传给其他函数时，TypeScript 仍能从 `parameters` 推导出 `execute()` 的 `params` 类型。

```ts
const tool = defineTool({
  parameters: Type.Object({
    path: Type.String(),
  }),
  async execute(_id, params) {
    params.path;
    //     ^ string
  },
});
```

没有它时，工具对象经过某些变量赋值后，参数可能被宽化成 `unknown`，编辑器和编译器就无法帮你检查。

### `parameters` 是 JSON Schema

TypeBox 的 `Type.Object()` 生成的是 JSON Schema。Pi 用 schema 校验模型给出的参数。下面这些限制不要只写在描述里：

```ts
parameters: Type.Object({
  path: Type.String({ minLength: 1 }),
  maxLines: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 100_000 }),
  ),
})
```

描述是给模型看的，schema 是给运行时校验用的。两者都要写清楚。

注意一个容易忽略的区别：TypeBox 的 `Type.Refine()` 等非 JSON Schema 能力不会自动成为 Pi 的参数校验规则。复杂约束要在 `execute()` 里再检查。

### `name`、`label`、`description`

- `name` 是模型工具调用中的标识符。应稳定、短、只使用可移植字符。
- `label` 是 UI 显示名，不等于模型调用的工具名。
- `description` 告诉模型“什么时候使用”和“不要用它做什么”。
- `promptSnippet` 是系统提示工具区的一行摘要。
- `promptGuidelines` 可以追加工具使用规则。

描述要具体。例如：

```ts
description:
  "Read a UTF-8 text file and count its lines. " +
  "Do not use for directories, binary files, PDFs, or images.",
```

比“统计文件”更不容易被误用。

### `execute()` 的五个参数

```ts
async execute(toolCallId, params, signal, onUpdate, ctx) {
  // ...
}
```

| 参数 | 用途 |
|---|---|
| `toolCallId` | 关联模型发起的那次调用，调试和日志使用 |
| `params` | 已通过 schema 校验的参数 |
| `signal` | 取消信号，应传给文件、网络和子进程操作 |
| `onUpdate` | 可选，报告长时间操作的进度 |
| `ctx` | 扩展上下文，包括 `cwd`、UI 和工具调用能力 |

`ctx.cwd` 是当前工作目录。不要假设 `process.cwd()` 永远等于用户以为的项目根目录，尤其是在 Session 切换和 SDK 宿主中。

### `content` 与 `details`

```ts
return {
  content: [{ type: "text", text: "README.md has 42 lines" }],
  details: { path: "README.md", lines: 42 },
};
```

- `content` 是模型能看到的内容。它可以包含文本和图片。
- `details` 是给宿主和 UI 的结构化数据，不自动进入模型上下文。

不要把只有 UI 需要的完整对象塞进 `content`。也不要假设模型能读到 `details`。

如果工具的结果需要被 Code Mode 或其他程序消费，可以声明 `outputSchema`，并在成功时返回 `structuredContent`：

```ts
outputSchema: Type.Object({
  path: Type.String(),
  lines: Type.Integer(),
}),
```

```ts
return {
  content: [{ type: "text", text: `${params.path} has ${lines} lines` }],
  details: { path: params.path, lines },
  structuredContent: { path: params.path, lines },
};
```

### 抛错还是返回 `isError`

两种方式都可以表达失败，但语义不同：

```ts
// 方式一：抛错。Pi 会转换成 isError: true 的 tool result。
if (!text) {
  throw new Error("File is empty");
}

// 方式二：正常返回一个失败结果。
return {
  content: [{ type: "text", text: "File is empty" }],
  details: {},
  isError: true,
};
```

抛错适合“执行过程中出了异常”。返回 `isError: true` 适合“工具成功运行，但业务结果是失败”。

不要返回 `isError: false` 再在文本里写“执行失败”。上层会把这次调用当成成功，渲染、重试和终止策略都可能判断错误。

```mermaid
flowchart TD
    Call["execute()"] --> Throw{"抛异常?"}
    Throw -->|是| ErrorResult["toolResult<br/>isError = true"]
    Throw -->|否| Return{"返回 isError?"}
    Return -->|true| ErrorResult
    Return -->|false / 省略| Success["toolResult<br/>isError = false"]
    ErrorResult --> Model["模型看到失败原因"]
    Success --> Model
```

### `AbortSignal` 不能忽略

`readFile()`、`fetch()` 和 `spawn()` 等操作都可能持续很久。用户按取消后，工具仍继续运行会浪费资源，还可能产生副作用。

```ts
const response = await fetch(url, { signal });
const text = await response.text();
```

如果工具自己轮询：

```ts
for (const item of items) {
  signal?.throwIfAborted();
  await processOne(item);
}
```

`throwIfAborted()` 会在 signal 已取消时抛出 `AbortError`。不要吞掉这个错误再返回成功。

### 输出上限要在工具里做，不在 UI 里做

一个只读工具仍可能读取几 GB 的文件。若等文本进入模型上下文再截断，token 费用与延迟已经产生。要在 `execute()` 中限制读取字节数、行列数和返回字符数，并用 `content` 返回简短摘要、用 `details` 返回结构化字段。

错误信息要明确说明“被截断”与“如何取全量”，而不是悄悄少给；否则模型会以为文件就那么短。

## 控制输出大小

工具输出会进入上下文，最终消耗 token。一个日志文件可能有几十 MB。工具作者应在进入模型前截断：

```ts
const MAX_CHARS = 12_000;

function preview(text: string): string {
  if (text.length <= MAX_CHARS) return text;
  const half = Math.floor(MAX_CHARS / 2);
  return (
    text.slice(0, half) +
    "\n... output truncated ...\n" +
    text.slice(-half)
  );
}
```

更完整的做法是：

1. 把完整结果写到临时文件。
2. 在 `content` 中放首尾预览。
3. 在 `details` 中记录完整文件路径。
4. 告诉模型可以用 `read` 工具继续读取。

截断不是装饰。它决定了工具是否会把上下文窗口一次耗尽。

## 路径与安全

`resolve(ctx.cwd, params.path)` 可以处理相对路径，但它不会自动阻止 `../secret.txt` 逃出工作目录。只读工具的风险较低，写文件、删除文件和执行命令的工具必须在设计上限制范围。

```mermaid
flowchart TD
    Param["模型给出的 path"] --> Resolve["resolve(ctx.cwd, path)"]
    Resolve --> Check{"仍在允许目录?"}
    Check -->|否| Reject["返回失败结果"]
    Check -->|是| Read["readFile()"]
    Read --> Ok["返回有界预览"]
    Reject --> Model["模型看到拒绝原因"]
```

只读工具也可能泄露不应发送给模型的内容，例如凭证文件、SSH key、浏览器 cookie 数据库。安全策略不能只靠工具名。

最小原则：

- 默认只读。
- 明确允许的目录。
- 不跟随不可信符号链接到敏感位置。
- 对敏感文件名做拒绝或确认。
- 输出截断并避免记录秘密。

## 进度与用户反馈

`onUpdate` 适合报告阶段性进度：

```ts
async execute(_toolCallId, params, signal, onUpdate, ctx) {
  onUpdate?.({
    content: [{ type: "text", text: "Reading file..." }],
    details: { phase: "read" },
  });

  const text = await readFile(resolve(ctx.cwd, params.path), {
    encoding: "utf8",
    signal,
  });

  onUpdate?.({
    content: [{ type: "text", text: "Counting lines..." }],
    details: { phase: "count" },
  });

  // ...
}
```

进度更新不是最终结果。最终仍要返回一次完整的 `content` 和 `details`。不要把每次更新都当成新的 tool result 塞进长期历史。

## 执行模式

默认执行模式是并行。一个批次中可能有多个工具同时运行。只读、无共享状态的工具通常可以并行：

```ts
const countLinesTool = defineTool({
  // ...
  executionMode: "parallel",
});
```

如果工具必须独占资源，例如修改同一个文件、使用固定临时文件名、操作共享设备，可以声明：

```ts
executionMode: "sequential",
```

Pi 会先串行 preflight，再根据批次约束执行。只要批次中任一工具要求 `sequential`，整批都会按顺序执行。

不要为了解决一个局部竞态就把所有工具都改成 sequential。先问：共享状态是什么，能否为每次调用生成独立资源。

## 测试扩展

最小加载测试：

```bash
pi -e ./count-lines-extension.ts
```

然后检查三类行为：

1. 参数合法：统计一个存在的文本文件。
2. 文件不存在：确认错误作为 tool result 回到模型，而不是让 Pi 进程崩溃。
3. 取消：在长文件读取或自定义循环中触发取消，确认没有继续执行。

不要求真实付费模型才能检查注册和参数校验。可以先用本地脚本、单元测试或项目已有的 faux provider 测试控制流。

### 一个不依赖模型的参数检查

如果工具函数被抽成普通函数，先单独测试它：

```ts
import test from "node:test";
import assert from "node:assert/strict";

function countLines(text: string): number {
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

test("countLines", () => {
  assert.equal(countLines(""), 0);
  assert.equal(countLines("a"), 1);
  assert.equal(countLines("a\nb"), 2);
  assert.equal(countLines("a\nb\n"), 2);
});
```

参数 schema 的拒绝、权限钩子和扩展加载仍然需要集成测试。纯函数测试只能证明计数逻辑正确。

## 什么时候该扩展工具，什么时候不该

适合：

- 项目特有的查询。
- 受控的本地文件操作。
- 包装内部 API。
- 需要结构化 `details` 的 UI 操作。

不适合：

- 用工具绕过认证或权限。
- 把大型二进制内容直接放进 `content`。
- 在工具里启动无人管理的长期进程。
- 依赖模型“总是会正确传参数”的隐式约定。
- 在工具内部再写一个无上限的 Agent 循环。

## 常见错误

| 现象 | 原因 | 修正 |
|---|---|---|
| 模型看不到工具 | 扩展没加载，或工具被排除 | 检查 `pi -e`、工具列表和 project trust |
| 工具永远不执行 | 描述含糊，模型不知道何时用 | 写清用途、输入和禁用场景 |
| 参数总是校验失败 | schema 与实际 JSON 类型不符 | 检查 `Type.Object` 和模型给出的参数 |
| UI 有结果，模型没有 | 只写了 `details` | 把模型需要的信息放进 `content` |
| 取消后还在跑 | 未传递 `signal` | 把 signal 传到所有异步操作 |
| 上下文突然爆满 | 工具输出没有上限 | 首尾截断、写临时文件、提供读取路径 |
| 一个工具拖慢整批 | 共享资源或声明了 sequential | 隔离资源，缩小串行范围 |

## 实验

1. 给 `count_lines` 增加可选参数 `maxBytes`，读取时最多读取指定字节数。
2. 增加 `includeBlank` 参数，决定空行是否计数。
3. 把完整文件写入临时文件，只在 `content` 返回统计摘要。
4. 故意传入 `path: 123`，观察 schema 校验发生在 `execute()` 之前。
5. 让 `readFile()` 读取不存在的文件，观察错误如何变成 `isError: true`。
6. 在读取前后调用 `onUpdate`，观察 TUI 与 JSON 模式下的差异。
7. 把工具改成写文件工具，先设计路径限制和确认策略，再实现。

## 自测

1. `defineTool()` 与直接写一个普通对象有什么区别？
2. `parameters`、`description` 和 `execute()` 里的手写检查分别约束什么？
3. 为什么 `details` 不应该被当成模型可见结果？
4. 工具抛错和返回 `isError: true` 分别适合什么情况？
5. 为什么 `count_lines("a\nb\n")` 应该得到 2，而不是 3？
6. 只读工具为什么仍需要路径和输出限制？
7. `executionMode: "sequential"` 会怎样影响同一批次中的其他工具？
8. 取消信号没有传递时，用户看到“已取消”是否代表工作真的停止？

9. 为什么路径校验要用 `path.resolve()` / `relative()`，而不是 `startsWith()`？
10. 为什么有了 `structuredContent` 仍要写 `content`？

### 参考答案

::: details 第 1 题 · defineTool 的类型价值
`defineTool()` 是一个保留参数类型推断的辅助函数，返回值仍是普通 `ToolDefinition` 对象，注册与执行行为没有任何差别。区别只在 TypeScript：直接写对象字面量时，`execute()` 的 `params` 能从 `parameters` 推出字段类型；若手写普通对象再赋给变量或放进数组，参数可能被宽化成 `unknown`，编辑器和编译器就无法帮你检查 `params.path`。

它解决的是“工具对象在传递过程中丢失参数类型”，不是校验、注册或安全性——那些由 `pi.registerTool()` 和运行时 schema 校验负责。
:::

::: details 第 2 题 · schema、描述与手写校验
三者分层，各管一段：

- `parameters` 是 JSON Schema，由 Pi 在 `execute()` 之前做运行时校验；参数不合格时工具函数根本不会运行。描述写在字符串里的限制不算数。
- `description` 是给模型看的，说明“什么时候该用、不要用它做什么”，影响模型是否选择这个工具、怎么填参数。
- `execute()` 里的手写检查补前两者覆盖不到的部分：TypeBox 的 `Type.Refine()` 等非 JSON Schema 能力不会自动成为 Pi 的校验规则；还有语义与 IO 检查，例如路径是否仍在工作目录内、文件是否为空、输出是否要截断。
:::

::: details 第 3 题 · details 的可见范围
`details` 是给宿主和 UI 的结构化数据，不自动进入模型上下文；模型只读 `content`。它适合放路径、行数、阶段等渲染和状态需要的信息。

如果只写 `details`，模型看不到任何结果：表现为工具“执行了但模型不知道”，于是重复调用、改用别的工具，或凭猜测编造结论。正确分工是 `content` 放一段简短可读文本，`details` 放结构化字段；两边都写，而不是二选一。
:::

::: details 第 4 题 · 抛错与 isError 的选择
抛错表示“执行过程中出了异常”，例如文件不存在、权限不足、网络中断；Pi 会把它转换成 `isError: true` 的 toolResult。返回 `isError: true` 表示“工具成功运行，但业务结果是失败”，例如查询没有匹配项、输入未通过业务校验。两者都不会让 Pi 进程崩溃。

不要让工具返回 `isError: false` 再在文本里写“执行失败”：上层会把这次调用当成成功，渲染、重试和终止策略都会判断错误。选哪种取决于失败发生在执行链条还是业务判断上。
:::

::: details 第 5 题 · 末尾换行与行数
`split("\n")` 会把 `"a\nb\n"` 切成 `["a", "b", ""]` 三段，按段数算就是 3；但末尾那个换行符是最后一行的终止符，不产生新的一行。`countLines()` 先用 `text.length === 0` 返回 0，再在 `text.endsWith("\n")` 时把段数减 1，于是得到 2。

少了这一步，所有以换行结尾的文件都会多算一行（`"a\n"` 会被算成 2 行）。反过来，若用 `trim()` 再切分，会连带改变中间空行的语义。
:::

::: details 第 6 题 · 只读工具的路径与输出限制
`resolve(ctx.cwd, params.path)` 只做路径拼接，不会阻止 `../secret.txt` 逃出工作目录；只读工具也可能泄露凭证文件、SSH key、浏览器 cookie 数据库，安全策略不能靠工具名判断。

输出侧同样要限制：`content` 会进入模型上下文，一个几十 MB 的日志会一次把窗口耗尽。做法是在工具内截断成首尾预览、把完整结果写到临时文件、在 `details` 记录文件路径，并告诉模型可以用 `read` 继续读取。正文的最小原则是：默认只读、明确允许目录、不跟随不可信符号链接、敏感文件名拒绝或确认、输出有上限。
:::

::: details 第 7 题 · sequential 的批次影响
Pi 先串行 preflight，再按批次约束执行。只要批次中任一工具声明了 `executionMode: "sequential"`，整批都按顺序执行——同批次里本来可以并行的只读工具也被拖慢，一个慢工具会阻塞其他工具。

所以不要为解决一处局部竞态就把所有工具改成 sequential。先问共享状态到底是什么：是同一个文件、固定临时文件名，还是共享设备？能通过每次调用生成独立资源（唯一临时文件名、按文件加锁）隔离的，就保持 parallel，把串行范围压到最小。
:::

::: details 第 8 题 · 取消信号是否真的生效
不代表。`signal` 只中止那些收到它的操作；如果 `readFile()`、`fetch()`、`spawn()` 没拿到 `signal`，或自定义循环没有检查取消，界面显示“已取消”只是因为宿主不再等待结果，后台工作仍在跑：继续消耗 IO，可能写完文件或留下子进程。

正确做法是把 `signal` 传到所有异步操作，在循环里每轮调用 `signal?.throwIfAborted()`，捕获 `AbortError` 后按取消处理；不要吞掉这个错误再返回成功结果。验证方法是在长读取或自定义循环中触发取消，确认没有后续写入。
:::


::: details 第 9 题 · 字符串前缀会被路径花招绕过

`/tmp/safe` 与 `/tmp/safe-evil` 共享前缀，但后者不在目录内；`..`、`./`、符号链接也会让纯字符串判断失效。

`resolve()` 把路径规范化成绝对路径，`relative()` 算出相对工作目录的关系：不以 `..` 开头且不是绝对路径，才真正在范围内。

:::

::: details 第 10 题 · 两者给不同读者

`content` 是给模型读的文本，`structuredContent` 是给宿主/UI 用的结构化数据；模型不会自动读出结构化字段的工具结果。

只写 `structuredContent` 时，模型看到的是空结果，可能重复调用或凭猜测作答。两边都写，摘要与结构各司其职。

:::


## 下一章

[第 82 章 写一个 Pi Extension](82-pi-extension.md) 会把工具注册放回完整的扩展生命周期，重点讲 `tool_call` 拦截、交互式确认和非交互模式下的安全降级。
