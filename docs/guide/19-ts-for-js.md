# 第 19 章 给 JavaScript 开发者的 TypeScript

## 本章目标

掌握阅读 Pi 所需的最小 TypeScript：类型标注、推断、接口、联合、泛型、收窄、`unknown`、结构化类型和类型擦除。重点不是背语法，而是看懂函数签名和类型关系。

## TypeScript 不改变运行时

```ts
function add(a: number, b: number): number {
  return a + b;
}
```

类型标注在运行前被擦除。Node 实际执行的内容接近：

```js
function add(a, b) {
  return a + b;
}
```

```mermaid
flowchart LR
    TS["TypeScript 源码"] --> Check["类型检查"]
    Check --> Strip["擦除类型标注"]
    Strip --> JS["JavaScript"]
    JS --> Node["Node.js 运行"]
    Check -.->|错误| Fail["构建失败"]
```

因此：

- 类型不能替代运行时校验。
- 错误类型不会阻止错误的 JSON 数据进入内存。
- 使用可擦除语法，Node 才能直接剥离类型运行。

Pi 要求源码使用“strip-only”可擦除语法。禁止 `enum`、参数属性、`namespace`、`import =`、`export =` 等需要生成 JavaScript 的写法。

## 类型推断

```ts
const count = 1;            // number
const name = "pi";          // string
const enabled = true;       // boolean
const values = [1, 2, 3];   // number[]
const pair = ["pi", 1] as const; // readonly ["pi", 1]
```

大多数局部变量不需要手写类型。返回值类型在公共 API 上更有价值，因为它定义了调用者能依赖的契约。

## 基本类型

```ts
type Id = string;
type Count = number;
type Callback = (event: AgentEvent) => void;
type MaybeName = string | undefined;

let id: Id = "abc";
let retries: number = 0;
let done: boolean = false;
```

对象类型：

```ts
interface SessionHeader {
  type: "session";
  version: number;
  id: string;
  cwd: string;
}
```

`interface` 和 `type` 在很多场景可以互换。Pi 中常见：

- 对外对象形状用 `interface`。
- 联合、映射、组合类型用 `type`。

## 函数类型

```ts
type StreamFn = (
  model: Model<Api>,
  context: TranscriptContext,
  options?: SimpleStreamOptions,
) => AssistantMessageEventStream | Promise<AssistantMessageEventStream>;
```

这表示：

- 前两个参数必需。
- 第三个参数可选。
- 返回值可能直接是流，也可能是 Promise of 流。

读函数签名时，先看输入，再看输出，最后看可选参数和错误约定。Pi 的一些核心回调在注释中明确写了“不能 throw/reject”，这也是 API 契约的一部分。

## 可选属性与 `exactOptionalPropertyTypes`

```ts
interface Options {
  signal?: AbortSignal;
}
```

表示字段可能不存在。`undefined` 和“缺少字段”在严格配置下可能被视为不同状态。不要为了消除类型错误随意把字段改成非可选，先看调用方是否真的保证存在。

## 联合类型

```ts
type StopReason =
  | "pending"
  | "stop"
  | "length"
  | "toolUse"
  | "error"
  | "aborted"
  | "deferred";
```

字符串字面量联合比普通 `string` 更精确。赋值：

```ts
let reason: StopReason = "stop";
reason = "toolUse";
// reason = "finished"; // 类型错误
```

## 可辨识联合

```ts
interface TextBlock {
  type: "text";
  text: string;
}

interface ToolCallBlock {
  type: "toolCall";
  id: string;
  name: string;
  arguments: unknown;
}

type ContentBlock = TextBlock | ToolCallBlock;

function render(block: ContentBlock): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "toolCall":
      return block.name;
  }
}
```

先判断 `type`，再访问对应字段。不要用 `"text" in block` 这类方式区分已经由类型系统建模的联合。Pi 的消息、事件和 Session entry 大量使用这种模式。

## 类型收窄

```ts
function format(error: unknown): string {
  if (error instanceof Error) {
    return error.message; // 这里 error 被收窄为 Error
  }
  return String(error);
}
```

常见收窄方式：

- `typeof value === "string"`
- `value === null`
- `instanceof Error`
- `Array.isArray(value)`
- `"field" in value`（只用于未知值边界或特性检测）
- 自定义类型守卫

```ts
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
```

类型守卫必须真的检查运行时结构，不能只返回 `true` 欺骗编译器。

## `unknown` 与 `any`

`unknown` 表示“我不知道类型，使用前必须检查”：

```ts
function parse(input: unknown) {
  if (typeof input === "string") {
    return input.trim();
  }
  throw new Error("需要字符串");
}
```

`any` 会关闭类型检查：

```ts
function bad(input: any) {
  input.anything.works(); // 编译器不报错，运行时可能崩溃
}
```

Pi 的规则是除非绝对必要，不使用 `any`。在工具结果、扩展元数据等确实无法预先确定的地方，使用 `unknown` 并通过校验或显式泛型处理。

## 泛型

```ts
interface Result<T> {
  ok: boolean;
  value?: T;
  error?: Error;
}

type StringResult = Result<string>;
type NumberResult = Result<number>;
```

泛型让同一个结构适配不同类型，同时保留类型关系。阅读复杂签名时，把 `T` 替换成实际类型：

```ts
function first<T>(items: T[]): T | undefined {
  return items[0];
}

const value = first([1, 2, 3]); // number | undefined
```

`AgentLoopConfig`、`AgentTool<T>`、`ToolDefinition<TParameters, TDetails>` 都使用泛型表达参数、结果和细节类型。

## 结构化类型

TypeScript 主要按“形状”判断兼容，而不是类名：

```ts
interface User {
  id: string;
}

const object = { id: "u1", name: "Ada" };
const user: User = object; // 有 id 即可
```

这称为结构化类型。它让测试替换和接口适配更灵活，但也意味着类型名相同不代表运行时来自同一个模块。

## 泛型与 `Static`

Pi 使用 schema 生成 TypeScript 类型：

```ts
const readSchema = Type.Object({
  path: Type.String(),
  offset: Type.Optional(Type.Number()),
});

export type ReadToolInput = Static<typeof readSchema>;
```

`Static` 从运行时 schema 推导静态类型。这样参数校验和 TypeScript 类型来自同一份定义，减少两套定义漂移。

实际源码位于：

- `packages/coding-agent/src/core/tools/read.ts`
- `packages/schema/src/index.ts`

## 类型导入

```ts
import type { AgentEvent } from "./types.ts";
```

`import type` 只影响类型检查，运行时被移除。混合导入可以写：

```ts
import { agentLoop, type AgentLoopConfig } from "./agent-loop.ts";
```

仓库要求顶层静态导入，不使用函数内 `await import()` 或动态类型导入。

## `tsconfig` 中的关键选项

根目录配置：

- `"module": "NodeNext"`：按 Node 的 ESM 规则解析模块。
- `"moduleResolution": "NodeNext"`：导入要符合 Node 扩展名和包导出规则。
- `"noEmit": true`：根配置只做类型检查，不生成输出。
- 路径别名把 workspace 包指向源码：例如 `@earendil-works/pi-agent-core` 指向 `packages/agent/src/index.ts`。

构建时各包可能使用不同的 `tsconfig` 生成 `dist/`。类型检查与构建是两个阶段。

## 读类型的三步法

1. 找到公开入口，例如 `packages/coding-agent/src/index.ts`。
2. 找到相关类型定义，例如 `AgentSessionEvent` 或 `AgentTool`。
3. 沿字段类型继续追踪，直到看到实际实现。

不要从几十个文件里随机关联。先固定一条数据流：`prompt()` 的参数是什么，事件是什么，结果写回哪里。

## 实验：从类型到运行

创建 `/tmp/types.mjs` 不需要 TypeScript；在仓库中创建临时 `.ts` 文件并运行：

```ts
type Message = { role: "user" | "assistant"; text: string };

function print(message: Message) {
  console.log(`${message.role}: ${message.text}`);
}

print({ role: "user", text: "hello" });
```

> 这段 `.ts` 示例依赖当前 Node 的类型剥离能力。仓库根要求 Node `>=22.19.0`；若你的 Node 版本不支持直接运行 TypeScript，使用 `npx tsx` 或仅做类型阅读。

## 自测

1. 类型标注会在运行时保留吗？
2. `unknown` 和 `any` 有什么区别？
3. 可辨识联合如何安全地访问不同分支字段？
4. 为什么 `Static<typeof schema>` 能减少类型漂移？
5. 为什么来自 HTTP 或 JSON 的数据仍然需要运行时校验？

## 在 Pi 中继续观察

从 `packages/ai/src/types.ts` 的 `Message`、`AssistantMessage` 和 `AssistantMessageEvent` 开始，再读 `packages/agent/src/types.ts` 的 `AgentMessage`、`AgentTool`、`AgentEvent`。把每个联合类型的 `type` 字段列出来，这是理解 Agent 事件系统的入口。

下一章：[第 20 章 Node 进程与事件循环](20-node-process-event-loop.md)。
