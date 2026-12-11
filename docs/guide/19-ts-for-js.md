---
title: "第 19 章 给 JavaScript 开发者的 TypeScript"
description: "掌握阅读 Pi 所需的最小 TypeScript：类型标注、推断、接口、联合、泛型、收窄、`unknown`、结构化类型和类型擦除。重点不是背语法，而是看懂函数签名和类型关系。"
---

# 第 19 章 给 JavaScript 开发者的 TypeScript

## 本章目标

掌握阅读 Pi 所需的最小 TypeScript：类型标注、推断、接口、联合、泛型、收窄、`unknown`、结构化类型和类型擦除。重点不是背语法，而是看懂函数签名和类型关系。

## 前置知识

- 能读懂 JavaScript 对象、数组、函数和类。
- 知道模块导入导出。
- 知道运行时错误和语法错误的区别。

## 关键术语

| 术语 | 含义 |
|---|---|
| 类型标注 | 写在变量、参数或返回值上的静态约束 |
| 类型推断 | TypeScript 根据值自动推导类型 |
| 类型擦除 | 运行前删除类型语法，只留下 JavaScript |
| 类型收窄 | 在条件分支中把宽类型缩小为具体类型 |
| 泛型 | 用类型参数表达“对多种类型都成立”的关系 |
| 结构化类型 | 只看对象是否具有所需字段，不要求来自同一个类 |

### 把类型想成设计图纸

TypeScript 是**设计图纸**，JavaScript 是**按图纸造出来的实物**。图纸上标注“这里必须是字符串”，但造出来的实物上并没有印这行标注——`tsc` 编译时会把类型标注全部擦除。

```ts
function greet(name: string): string { return "你好 " + name; }
// 编译后：function greet(name) { return "你好 " + name; }
```

这解释了两件事：**类型错误不会在运行时出现**（运行的是擦除后的 JS），所以 HTTP/JSON 进来的数据仍需运行时校验（第 36 章）；**类型信息只在编辑器和 `tsc` 检查时有用**，把它当“自动测试”会失望，但当作“编写时的护栏”非常有效。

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

以 `StreamFn` 为例，可以按这个顺序拆：

```text
函数名: stream
输入 1: model，类型是 Model<Api>
输入 2: context，类型是 TranscriptContext
输入 3: options?，可选的 SimpleStreamOptions
输出: AssistantMessageEventStream 或它的 Promise
隐藏契约: 返回的是事件流，调用者要按流协议消费
```

`options?` 的问号只表示参数可以省略，不表示函数内部一定安全处理了缺失。要读实现或文档确认默认行为。类型签名告诉你“允许传什么”，注释和实现告诉你“传了之后发生什么”。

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

### 类型正确不等于数据正确

类型检查发生在代码运行前，外部数据到达时已经无法阻止错误形状：

| 场景 | TypeScript 能保证什么 | 仍然需要什么 |
|---|---|---|
| 调用内部函数 | 参数和返回值的形状大致正确 | 处理业务失败、异常和取消 |
| 解析 JSON | 只能声明“我希望它是什么” | 运行时检查字段、类型和范围 |
| 读取 CLI 参数 | 只能约束解析后的变量 | 检查空值、数字格式和未知参数 |
| 接收模型输出 | 只能声明协议形状 | 校验工具名、参数和流式帧 |

所以看到 `as SomeType` 时要特别小心：它只是让编译器相信你，不会在运行时真的把值变成那个类型。来自文件、网络和模型的数据，必须在信任边界校验。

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

### 看到类型报错先问三件事

1. **这个值的真实来源是什么？** 来自 JSON / HTTP 的往往是 `unknown` 或 `any`，不是你定义的类型。
2. **编译器在这个位置期望什么类型？** 把鼠标悬停在变量上读一读推断结果，很多报错靠这一步就解决。
3. **我是在收窄，还是在断言？** `if (typeof x === "string")` 是收窄（安全）；`as string` 是断言（你替编译器背书，错了也不报错）。优先收窄，只在已校验的边界使用断言。

记住这个顺序，能避免最常见的坏习惯——一报错就加 `as any`。那相当于把警报器拆了，而不是修好火警。

## 自测

1. 类型标注会在运行时保留吗？
2. `unknown` 和 `any` 有什么区别？
3. 可辨识联合如何安全地访问不同分支字段？
4. 为什么 `Static<typeof schema>` 能减少类型漂移？
5. 为什么来自 HTTP 或 JSON 的数据仍然需要运行时校验？
6. 为什么 `unknown` 比 `any` 更安全？
7. `as` 类型断言与类型收窄有什么本质区别？


### 参考答案

::: details 第 1 题 · 类型擦除
不会。类型标注在运行前被擦除，Node 执行的是去掉类型语法的 JavaScript：`function add(a: number, b: number): number` 运行时就是 `function add(a, b)`。

因此类型不能替代运行时校验，错误的 JSON 数据仍能进入内存。Pi 还要求 strip-only 可擦除语法，禁止 `enum`、参数属性、`namespace`、`import =`、`export =` 这类需要生成 JavaScript 的写法。
:::

::: details 第 2 题 · unknown 与 any
`unknown` 表示“类型未知，使用前必须收窄”：要先 `typeof`、`instanceof`、`Array.isArray` 等检查，才能访问字段或调用方法。`any` 则关闭类型检查，`input.anything.works()` 也能通过编译，错误被推迟到运行时。

Pi 的规则是除非绝对必要不用 `any`；来自工具结果、扩展元数据、模型输出的数据用 `unknown` 加校验或显式泛型处理。
:::

::: details 第 3 题 · 可辨识联合收窄
每个分支都有一个字面量 `type` 字段（`"text"`、`"toolCall"`）。先 `switch (block.type)` 或 `if` 判断判别字段，TypeScript 会把类型收窄到对应接口，之后访问该分支的 `text` 或 `name` 才是类型安全的。

不要用 `"text" in block` 绕过已经由类型系统建模的联合，也不要用 `as` 强行断言。Pi 的消息、事件和 Session entry 都使用这个模式。
:::

::: details 第 4 题 · schema 到类型
`Type.Object({...})` 是运行时校验用的 schema，`Static<typeof readSchema>` 从同一份 schema 推导静态类型。参数校验和 TypeScript 类型因此只有一个来源，不会出现“schema 改了、类型没改”的两套定义漂移。

实际代码在 `packages/coding-agent/src/core/tools/read.ts` 和 `packages/schema/src/index.ts`。改 schema 时类型自动同步，编译器也会提示受影响的调用方。
:::

::: details 第 5 题 · 外部数据校验
类型检查发生在代码运行前，HTTP 响应、JSON 文件、CLI 参数和模型输出到达时，TypeScript 已经不在场，只能声明“我希望它是什么”。

`as SomeType` 只是让编译器相信你，不会在运行时转换值；字段缺失、类型不符仍会在用户现场炸出 `Cannot read properties of undefined`。所以要在信任边界检查字段、类型和范围，再进入内部逻辑。
:::

::: details 第 6 题 · unknown 强制你先验证

`any` 关闭类型检查：任何操作都合法，错误被静默放过。`unknown` 则是“类型未知”的安全占位：在收窄之前，不能读它的属性、不能调用它、不能赋给具体类型。

```ts
function f(x: any)  { x.foo.bar() }          // 编译通过，运行时可能炸
function g(x: unknown) { if (x && typeof x === "object") { /* 收窄后再用 */ } }
```

所以从外部数据、第三方库或 `catch` 拿到的值优先标 `unknown`，逼自己在边界做校验。

:::

::: details 第 7 题 · 断言是你说话，收窄是代码证明

`as string` 只是告诉编译器“相信我，这是字符串”，不生成任何运行时代码；如果你判断错了，程序会在运行时出错而编译器沉默。`typeof x === "string"` 这类收窄则会生成真正的运行时判断，条件成立才按字符串处理。

两者都能让编译通过，但安全性完全不同：收窄是程序自己证明了类型，断言是人替程序背书。优先收窄；只在数据已经过校验、且类型系统表达不了的场景（如已知的 schema 推导）使用断言。

:::
## 练习

1. 为 `Message` 写一个 `user | assistant` 的可辨识联合，并实现 `renderMessage`。
2. 故意把一个字符串赋给 `StopReason`，记录编译器和编辑器的提示。
3. 写一个函数接收 `unknown`，分别处理 `Error`、字符串和普通对象。
4. 把 `StreamFn` 的输入、输出和可选参数抄成中文契约，再找出实现中对应的 Promise 返回路径。
5. 找一个使用 `as` 的 Pi 代码，判断它是在做已决定的类型断言，还是在掩盖未校验的外部数据。

## 在 Pi 中继续观察

从 `packages/ai/src/types.ts` 的 `Message`、`AssistantMessage` 和 `AssistantMessageEvent` 开始，再读 `packages/agent/src/types.ts` 的 `AgentMessage`、`AgentTool`、`AgentEvent`。把每个联合类型的 `type` 字段列出来，这是理解 Agent 事件系统的入口。

下一章：[第 20 章 Node 进程与事件循环](20-node-process-event-loop.md)。
