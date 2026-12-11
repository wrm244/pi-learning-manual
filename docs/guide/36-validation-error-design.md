---
title: "第 36 章 边界校验与错误设计"
description: "Node 服务端和 Agent 工具都在处理不可信输入：HTTP body、查询字符串、文件、环境变量、工具参数、模型输出。本章把这些场景统一成一种方法：在边界处校验；把校验结果转换成内部类型；内部函数只接收已经校验的数据；…"
---

# 第 36 章 边界校验与错误设计

## 本章目标

Node 服务端和 Agent 工具都在处理不可信输入：HTTP body、查询字符串、文件、环境变量、工具参数、模型输出。本章把这些场景统一成一种方法：

1. 在边界处校验。
2. 把校验结果转换成内部类型。
3. 内部函数只接收已经校验的数据。
4. 错误信息对调用者有用，但不泄露内部秘密。

学完你应能解释“为什么 TypeScript 类型不能替代运行时校验”，并能为一个工具写出清晰的错误结构。

## 前置知识

先读第 17 章错误与类型、第 19 章 TypeScript 和第 34 章安全边界。第 67 章会介绍 Pi 的 `schema` 包；本章先用最小手写代码建立概念。

## 关键术语

| 术语 | 含义 |
|---|---|
| 信任边界 | 数据从外部进入系统的位置 |
| 校验 | 检查外部数据是否符合预期 |
| 解析 | 把未知结构转换成明确的内部结构 |
| coercion | 自动类型转换，例如把 `"1"` 转为 `1` |
| 失败封闭 | 校验或权限不确定时拒绝执行 |
| 错误码 | 稳定、可程序化判断的错误标识 |

### 校验像海关：只在边界检查一次

外部数据（JSON、HTTP、工具参数、环境变量）像入境旅客：在关口查清身份和携带物，放行后内部就按“已合规”处理。

| 层次 | 做什么 | 例子 |
|---|---|---|
| 边界 | 校验形状与取值范围 | `typeof x === "string"`、长度限制 |
| 转换 | 变成内部类型 | 去掉多余字段、补齐默认值 |
| 内部 | 只接收已校验数据 | 函数签名不再写 `unknown` |

TypeScript 类型编译后消失，挡不住运行时数据；`as SomeType` 只是你替编译器背书。真正的安全来自边界处的运行时检查。

错误消息也要面向调用者：说明**哪里错、期望什么、怎么改**，不泄露内部路径和密钥。

## TypeScript 类型为什么不够

TypeScript 类型在运行时被擦除：

```ts
interface CreateSessionInput {
  title: string;
  maxTurns: number;
}

function createSession(input: CreateSessionInput) {
  return input.title.toUpperCase();
}
```

编译时这段代码很安全。但如果数据来自 HTTP：

```json
{
  "title": 123,
  "maxTurns": "10"
}
```

运行时 `input.title.toUpperCase()` 会抛出错误。类型系统只在开发时检查已知类型；边界处的数据是 `unknown`，必须主动验证。

正确心智模型：

```text
外部数据 unknown
    ↓ 校验和解析
内部数据 CreateSessionInput
```

## 手写第一个校验器

先从最小例子开始：

```js
function parseCreateSessionInput(value) {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("body 必须是对象");
  }

  if (typeof value.title !== "string" || value.title.length === 0) {
    throw new TypeError("title 必须是非空字符串");
  }

  if (!Number.isInteger(value.maxTurns) || value.maxTurns < 1) {
    throw new TypeError("maxTurns 必须是大于等于 1 的整数");
  }

  return {
    title: value.title,
    maxTurns: value.maxTurns
  };
}
```

注意最后显式构造返回对象。这有两个好处：

1. 丢弃多余字段，避免调用方误以为它们被接受。
2. 明确内部对象的形状，不被外部额外属性污染。

## 错误与结果：两种方式

校验可以通过抛错表达失败：

```js
const input = parseCreateSessionInput(body);
```

也可以返回结果对象：

```js
const result = parseCreateSessionInput(body);

if (!result.ok) {
  console.log(result.error);
} else {
  console.log(result.value);
}
```

两者的取舍：

| 方式 | 优点 | 缺点 |
|---|---|---|
| 抛错 | 调用链简单，失败自动中断 | 调用方容易忘记捕获 |
| 返回结果 | 失败是类型的一部分 | 每个调用点都要判断 |

在工具边界、HTTP 入口和 provider 适配器中，Pi 更常见的是让校验失败变成明确的错误或错误结果，再转成 tool result / API 响应。具体以当前源码类型为准。

## 错误结构不要只靠 message

字符串适合人读，不适合程序判断。一个可操作的错误至少包含：

```ts
interface AppError {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
}
```

示例：

```js
const error = {
  code: "INVALID_TOOL_ARGUMENTS",
  message: "path 必须是非空字符串",
  retryable: false,
  details: {
    field: "path"
  }
};
```

调用方可以：

- 用 `code` 决定分支。
- 用 `retryable` 决定是否重试。
- 用 `message` 展示给人。
- 用 `details` 做调试，但要过滤敏感字段。

## 不要把所有错误都变成 500

HTTP 场景中，不同错误有不同语义：

| 场景 | 合适状态 | 原因 |
|---|---|---|
| JSON 格式错误 | 400 | 客户端数据语法错误 |
| 字段缺失或类型错误 | 400 | 客户端结构错误 |
| 未登录 | 401 | 缺少身份 |
| 已登录但权限不足 | 403 | 身份已知，权限不足 |
| 资源不存在 | 404 | 路径或 ID 无效 |
| 请求冲突 | 409 | 状态不允许，例如重复提交 |
| 限流 | 429 | 客户端请求过多 |
| 内部故障 | 500 | 服务端未预期错误 |

不要把 `Error` 对象直接序列化返回：

```js
res.end(JSON.stringify(error));
```

错误对象可能包含 stack、文件路径、内部请求头或凭据。应该显式选择可公开字段。

## 工具参数校验的特殊性

模型输出的工具参数是不可信输入。即使模型“看起来理解”工具说明，也可能产生：

- 缺失字段。
- 错误类型。
- 超出范围的数字。
- 非法路径。
- 未知枚举值。

工具执行前必须校验失败封闭：

```mermaid
flowchart TD
    Call["模型输出 toolCall"] --> Parse["解析 arguments JSON"]
    Parse --> Validate{"符合 schema?"}
    Validate -->|否| ToolError["返回 isError toolResult<br/>不执行真实副作用"]
    Validate -->|是| Policy{"权限和路径检查通过?"}
    Policy -->|否| ToolError
    Policy -->|是| Execute["执行工具"]
```

关键原则：**校验失败也是一次有效的工具结果**，应该把错误回填给模型，而不是让整个 Agent 进程崩溃。

一个简化结果：

```js
{
  toolCallId: call.id,
  content: [{ type: "text", text: "path 参数不合法" }],
  isError: true
}
```

这样模型有机会修正下一次工具调用。

## 区分可重试与不可重试

自动重试前先分类：

| 错误 | 通常处理 |
|---|---|
| 网络超时 | 可重试，但要幂等 |
| HTTP 429 | 按重试间隔重试 |
| HTTP 401 | 刷新或要求重新登录 |
| HTTP 400 | 修正输入，不重试原请求 |
| 参数校验失败 | 不重试原参数 |
| 权限不足 | 不重试，要求授权 |
| 文件已存在且不允许覆盖 | 不重试，要求用户决策 |

第 49 章的 Durable 和幂等等概念建立在这些分类之上。把 `retryable` 写在错误对象上，可以避免每个调用点重新猜测。

## 环境变量也要校验

环境变量经常被当成“部署时自然正确”，实际它们是外部输入：

```js
const port = Number(process.env.PORT ?? 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT 必须是 1 到 65535 的整数");
}
```

对 API key、数据库地址、模型名称等配置同理。启动时失败比请求到一半失败更容易定位。

### 状态码与重试速查

| 状态 | 含义 | 是否自动重试 |
|---|---|---|
| 400 | 参数格式/取值错 | 否，改参数才行 |
| 401 | 没认证 | 否，先补凭据 |
| 403 | 认证了但没权限 | 否，重试也不会变 |
| 404 | 资源不存在 | 否 |
| 429 | 限流 | 是，但要看 `Retry-After` 并退避 |
| 500 / 502 / 503 | 服务端或上游故障 | 通常是，配合指数退避 |

对工具错误同样要标记 `retryable`：用户输入错误重试一万次也不会变好，只会在重试循环里烧掉 token；网络抖动才值得重试。

幂等性同样关键：重试前确认操作重复执行不会造成重复副作用（如重复扣款、重复写文件）。

## 错误信息分层

同一错误在不同位置展示不同详细程度：

```text
内部日志：
  Invalid body at /api/sessions: title expected string, got number, requestId=...

API 响应：
  { "code": "INVALID_REQUEST", "message": "title 必须是非空字符串" }

工具结果：
  title 必须是非空字符串。请检查工具参数后重试。
```

原则是：

- 内部保留上下文，便于定位。
- 外部给明确修正方向。
- 永远不暴露密钥、令牌、完整请求头和本地绝对路径。

## 实验：让错误可操作

把下面粗糙校验改成带 `code` 和 `field` 的结果：

```js
function parsePort(value) {
  const port = Number(value ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("bad port");
  }
  return port;
}
```

完成标准：

1. 调用方能根据 `code` 判断是否为参数错误。
2. 消息指出合法范围。
3. 日志中包含原始值和来源，但不包含无关敏感信息。
4. 校验失败不会进入后续副作用代码。

## 自测

1. 为什么 TypeScript 类型不能替代运行时校验？
2. 工具参数校验失败时为什么要返回 tool result，而不是让进程崩溃？
3. `retryable: false` 的错误为什么不应该自动重试？
4. 401 和 403 的区别是什么？
5. 为什么不能直接把 `Error` 对象返回给客户端？
6. 校验时为什么要丢弃多余字段，而不是原样透传？
7. 标记 `retryable: true` 之前，除了错误类型还要考虑什么？



### 参考答案

::: details 第 1 题 · 为什么类型不能替代校验
TypeScript 的类型在运行时被**完整擦除**，编译后不残留任何检查。像 `function createSession(input: CreateSessionInput)` 这样写，编译期看着安全，但 HTTP body 里传 `{ "title": 123 }` 时，`input.title.toUpperCase()` 会在运行时抛错。

边界的本质是数据来自外部，编译期只能看到 `unknown`。所以心智模型必须是“外部 unknown → 校验和解析 → 内部 `CreateSessionInput`”，内部函数才敢假定字段存在且类型正确。类型只是给已校验数据做文档和编辑器提示。
:::

::: details 第 2 题 · 为什么失败也返回 tool result
工具参数由模型生成，属于不可信输入：可能缺字段、类型错、数字越界、路径非法或枚举未知。执行前必须校验并**失败封闭**，但失败本身不是崩溃理由。

把错误包装成 `{ toolCallId, content: [{ type: "text", text: "path 参数不合法" }], isError: true }` 回填给模型，模型才有机会在下一轮修正参数。若直接让进程崩溃，一次可恢复的参数笔误就会终止整个会话，而且丢失了已经积累的上下文。
:::

::: details 第 3 题 · 为什么 retryable:false 不该重试
`retryable` 是错误对象上的**分类结论**，写在这里是为了让每个调用点不必重新猜测。参数校验失败、权限不足、HTTP 400、文件已存在且不允许覆盖，都属于“原样重发只会再失败一次”的情况。

重试的价值只在失败可能自行消解时存在：网络超时要配幂等，429 要按重试间隔退避，401 要刷新凭据。对不可重试错误自动重试，会放大副作用、浪费配额，并掩盖真正需要人修正的输入问题。
:::

::: details 第 4 题 · 401 与 403 的语义差别
**401 Unauthorized** 表示缺少有效身份：没有登录、token 缺失或已过期，服务端不知道你是谁。**403 Forbidden** 表示身份已经确认，但这个身份没有执行该操作的权限。

这个区分决定客户端行为：401 应引导重新登录或刷新凭据；403 重试无用，需要申请授权或换账号。混用会让前端无法判断该弹登录框还是提示无权限，日志里也难以区分“认证故障”和“授权故障”。
:::

::: details 第 5 题 · 为什么不直接返回 Error 对象
`Error` 对象带有 `stack`、文件绝对路径、内部请求头和可能的凭据片段。直接写 `res.end(JSON.stringify(error))` 会把这些一并暴露；而且 `JSON.stringify` 对 `Error` 通常只序列化出 `{}`，调用方什么也读不到。

正确做法是显式挑选可公开字段，例如 `{ "code": "INVALID_REQUEST", "message": "title 必须是非空字符串" }`。分层的原则是：内部日志保留 requestId 与原始值便于定位，API 响应给明确修正方向，任何一层都不暴露密钥、令牌和本地路径。
:::

::: details 第 6 题 · 避免“我以为它被接受了”的错觉

如果把多余字段透传进内部对象，调用方会以为这些字段是被认可的，后续基于它们做决策，实际逻辑却根本没读——造成难以追查的行为偏差。

丢弃多余字段等于明确接口契约：只有列出的字段才是有效输入。同时防止外部借额外属性污染内部对象（如原型相关的特殊键）。

:::

::: details 第 7 题 · 幂等与退避

错误类型只是第一层：还要确认**重试是否安全**。非幂等操作（下单、扣款、发送消息）重复执行会造成真实副作用，必须配合幂等键或人工确认。

还要看限流信号（`Retry-After`）、重试预算（最多几次、总耗时多久）和退避策略（指数退避加抖动），否则重试本身会把下游打垮。

:::
## 下一章

第 37 章讲日志与可观测性。错误对象只有被正确记录、关联和检索，才能在多进程 Agent 系统中真正可用。
