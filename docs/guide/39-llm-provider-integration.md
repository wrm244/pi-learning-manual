---
title: "第 39 章 接入 Provider：从请求到 SDK 边界"
description: "第 40 章开始讲消息和 Token。本章先补上很多 Node 全栈读者最容易卡住的实践层问题：Provider SDK 到底封装了什么；流式响应和非流式响应怎样统一；为什么需要模型目录，而不是把模型 ID 散落在代码里；…"
---

# 第 39 章 接入 Provider：从请求到 SDK 边界

## 本章目标

第 40 章开始讲消息和 Token。本章先补上很多 Node 全栈读者最容易卡住的实践层问题：

- Provider SDK 到底封装了什么。
- 流式响应和非流式响应怎样统一。
- 为什么需要模型目录，而不是把模型 ID 散落在代码里。
- API key 和认证状态应该放在哪里。
- 超时、重试、取消和错误怎样进入 Agent Loop。

本章不要求申请真实 API key。示例使用假 Provider 的函数形状，目的是让你读懂 Pi 的 `packages/ai` 边界。

## 前置知识

先读第 6、15、16、28、36、37 章。需要理解 Promise、`AbortSignal`、边界校验和结构化日志。

## 关键术语

| 术语 | 含义 |
|---|---|
| Provider | 提供模型 HTTP API 的服务或适配器 |
| API | 请求响应协议风格，例如 responses、messages、completions |
| Model | 某个 API 下的具体模型和能力描述 |
| Model catalog | 模型元数据的集中目录 |
| Credential | 访问 Provider 的凭据 |
| Stream | 逐块返回文本、thinking 或工具调用事件 |
| Adapter | 把 Provider 差异转换成统一消息结构的代码 |

### 三层分工：SDK、Adapter、Agent Loop

把模型接入想成电器与插座的关系：

| 层 | 类比 | 职责 |
|---|---|---|
| Provider SDK | 厂商电器（说方言） | 发 HTTP、处理流式协议、认证格式 |
| Provider Adapter | 统一插座 | 把不同 SDK 的输出归一成同一种事件与消息 |
| Agent Loop | 只认插座的用电器 | 只处理统一消息与工具调用，不关心厂商是谁 |

这条分界线非常实用：新接一家模型厂商时，只改 Adapter，不动 Agent Loop；否则每加一家都要改核心循环，bug 会成倍增长。

## Provider SDK 放在哪一层

一个常见误解是把 Provider SDK 直接写进 Agent Loop。这样会导致 Agent Loop 被各家 API 的形状绑死。

更稳的分层是：

```mermaid
flowchart LR
    Agent["Agent Loop"] --> Unified["统一 Message / StreamEvent"]
    Unified --> Adapter["Provider Adapter"]
    Adapter --> SDK["Provider SDK 或 HTTP"]
    SDK --> Service["模型服务"]
```

Agent Loop 只认识统一消息。不同 Provider 的差异在 Adapter 内消化：

- 消息角色字段不同。
- tool call JSON 结构不同。
- 流式事件名称不同。
- 错误格式不同。
- usage 字段不同。

Pi 中这层主要属于 `packages/ai`。第 50 章会按源码展开。

## 模型目录为什么重要

模型不只是一个字符串 ID。调用方还需要知道：

- 它属于哪个 Provider。
- 使用哪个 API 协议。
- 支持哪些输入：文本、图片、thinking。
- 最大输入和最大输出。
- 是否支持 tool calling。
- 定价和上下文窗口信息。

把这些散落在业务代码里，会出现同一模型在不同地方被当成不同能力使用。模型目录提供统一查询：

```ts
const model = getModel("openai", "gpt-5");

if (!model) {
  throw new Error("unknown model");
}
```

这里的字段名只用于说明概念。真实字段要以 `packages/ai/src/types.ts` 和 catalog 为准。

## 统一请求形状

一个简化请求可以写成：

```ts
interface ProviderRequest {
  model: Model;
  messages: Message[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
}
```

注意 `signal` 是请求的一部分，不是事后设置。取消必须在创建 HTTP 请求时就接进去。

非流式调用：

```js
const message = await complete(request);
```

流式调用：

```js
const stream = streamModel(request);

for await (const event of stream) {
  if (event.type === "text_delta") {
    process.stdout.write(event.delta);
  }
}
```

两种 API 最终都应该产出同一种 `AssistantMessage`，否则调用方要写两套逻辑。

## 流式事件怎样变成最终消息

流式响应不是一串孤立字符串，而是逐步构建一个完整 assistant message。

```mermaid
sequenceDiagram
    participant Client as Agent
    participant P as Provider stream
    participant Builder as Message Builder

    Client->>P: stream(messages, tools)
    P-->>Client: text_start
    P-->>Client: text_delta "你"
    Builder->>Builder: 追加到当前 text block
    P-->>Client: text_delta "好"
    P-->>Client: text_end
    P-->>Client: toolcall_start
    P-->>Client: toolcall_delta 参数片段
    P-->>Client: toolcall_end
    P-->>Client: done(usage, stopReason)
    Builder-->>Client: AssistantMessage
```

关键点：

- `*_delta` 是增量，不是完整内容。
- `*_end` 标志当前 block 收尾。
- `done` 提供停止原因和 usage。
- 最终消息通常在流结束后才完整。

Pi 的 stream 事件名见第 42 章；这里先理解事件到消息的归并方式。

## 工具声明是 Provider 请求的一部分

工具不是 Agent 进程内部告诉自己的备注。它必须转换成模型能理解的声明，随请求一起发送。

简化结构：

```js
const tools = [
  {
    name: "read",
    description: "读取一个 UTF-8 文本文件",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" }
      },
      required: ["path"],
      additionalProperties: false
    }
  }
];
```

模型返回的 tool call 只是“建议”。真正执行还是宿主决定。第 41、44 章会展开。

## 认证状态不是普通配置

认证通常有三种形态：

1. API key：适合服务器和 CI。
2. OAuth：适合用户交互式登录。
3. 本地 Provider：例如本机模型服务，可能不需要 key。

不要把所有认证都写成一个环境变量。更清晰的结构是：

```text
credential store
  ├─ provider
  ├─ credential type
  ├─ 获取凭据的方法
  └─ 过期与刷新策略
```

Pi 的 `packages/ai` 包含 auth 解析、credential store 和 OAuth 支持。扩展和 SDK 应通过公开 API 获取认证状态，不要自己读取用户配置文件。

### 认证方式怎么选

| 方式 | 典型场景 | 注意点 |
|---|---|---|
| API key | 服务器、CI、后台任务 | 放进环境变量或密钥管理，不进代码库 |
| OAuth | 用户交互式登录 | 要处理刷新、过期与用户授权界面 |
| 本地 Provider | 本机模型服务 | 可能不需要 key，但要限制监听地址 |

三条硬规则：**凭据不打印到日志、不写进 Session、不发给浏览器**。日志里只记 Provider 名称和“认证成功/失败”，不记 key 本身；`Authorization` 请求头在记录请求时必须先脱敏。

## 凭据不要进入日志

Provider adapter 是最容易泄露凭据的位置。常见泄露路径：

- 记录完整 HTTP request。
- 记录 Authorization header。
- 把异常中的请求对象序列化。
- 把配置文件内容写入 tool result。

最小规则：

```text
可以记录：provider、model、requestId、status、durationMs、errorCode
不可以记录：apiKey、token、authorization、cookie、完整 request body
```

第 37 章的脱敏方法在这里直接使用。

## 超时、重试与取消

三个概念不要混在一起：

| 概念 | 解决的问题 |
|---|---|
| timeout | 请求太久没有结果 |
| retry | 临时失败后重新尝试 |
| cancel | 用户或上层不再需要结果 |

一个简化组合：

```js
async function requestWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await callProvider({
      ...request,
      signal: request.signal
        ? AbortSignal.any([request.signal, controller.signal])
        : controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}
```

这里保留上层 `request.signal`，同时加入超时信号。不能只使用内部 controller，否则用户取消不会传到 Provider。

## 错误要转换成可判断类型

Provider 错误至少分成：

- 认证失败：key 缺失、过期、权限不足。
- 输入错误：消息格式、模型不支持工具。
- 限流：429 或 provider 自定义错误。
- 服务错误：5xx。
- 网络错误：连接失败、DNS、超时。
- 内容过滤或 stop reason 异常。

简化映射：

```js
function normalizeProviderError(error) {
  if (error.status === 401) {
    return { code: "AUTH_INVALID", retryable: false };
  }
  if (error.status === 429) {
    return { code: "RATE_LIMITED", retryable: true };
  }
  if (error.name === "AbortError") {
    return { code: "ABORTED", retryable: false };
  }
  return { code: "PROVIDER_ERROR", retryable: true };
}
```

真实实现还要结合 Provider 的错误体和 Pi 自身的错误类型。

## 为什么模型目录不等于 Provider

一个 Provider 可以提供多个模型，一个模型 ID 也可能在多个 Provider 上有不同协议。模型目录回答“这个模型是什么”，Provider 回答“怎样调用它”。

把两者混在一起会造成：

- 同一个模型名在不同 Provider 下能力判断错误。
- 工具调用支持判断错误。
- 上下文窗口估计错误。
- 图片输入被发送给不支持图片的模型。

Pi 的 `createModels()`、`models.setProvider()`、`getModel()` 等 API 就是把模型目录和 Provider 注册组合起来。具体签名以当前源码为准。

## 实验：写一个假 Provider

不接真实服务，先写一个固定输出的 fake provider：

```js
async function* fakeStream(request) {
  yield { type: "text_start" };
  yield { type: "text_delta", delta: "已收到 " };
  yield { type: "text_delta", delta: `${request.messages.length} 条消息` };
  yield { type: "text_end" };
  yield {
    type: "done",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "已收到消息" }],
      stopReason: "stop"
    }
  };
}
```

然后验证：

1. 多次调用输出稳定。
2. 传入 `AbortSignal` 后能提前退出循环。
3. 流结束后能拿到完整 `AssistantMessage`。
4. 工具声明出现在 request 中，但不改变输出。

这个 fake provider 可以继续服务第 43、80 章的 Agent Loop 实验。

## 自测

1. Provider Adapter 为什么不应该写进 Agent Loop？
2. 模型目录记录哪些能力信息？
3. 为什么 `AbortSignal` 必须在创建 Provider 请求时传入？
4. 流式事件中的 `text_delta` 和最终 `AssistantMessage` 是什么关系？
5. 哪些 Provider 信息可以记录到日志，哪些不能？
6. 假 Provider 为什么要固定输出，而不是调用真实模型？
7. Provider 的错误为什么要转换成应用自己的错误类型？



### 参考答案

::: details 第 1 题 · Adapter 为什么不写进 Agent Loop
因为各家 Provider 的形状差异是**局部知识**：消息角色字段不同、tool call 的 JSON 结构不同、流式事件名称不同、错误格式不同、usage 字段不同。把这些写进 Agent Loop，等于让循环逻辑被每一家 API 绑死，新增一个 Provider 就要改核心代码。

正确的分层是 `Agent Loop → 统一 Message / StreamEvent → Provider Adapter → SDK 或 HTTP → 模型服务`。循环只认识统一消息，差异全部在 Adapter 内消化；在 Pi 中这层主要属于 `packages/ai`。
:::

::: details 第 2 题 · 模型目录记录哪些能力
模型目录记录的是“这个模型是什么”，至少包括：属于哪个 Provider、使用哪个 API 协议（responses / messages / completions）、支持的输入类型（文本、图片、thinking）、最大输入与最大输出、是否支持 tool calling，以及定价和上下文窗口信息。

它的价值在于**统一查询**：`getModel("openai", "gpt-5")` 拿到元数据，找不到就报 unknown model。若把这些能力散落在业务代码里，同一模型会在不同位置被当成不同能力使用——图片被发给不支持图片的模型、上下文窗口估算错误、工具调用支持判断错误。
:::

::: details 第 3 题 · AbortSignal 为什么创建时就传
取消必须在**构造 HTTP 请求的那一刻**接进去，而不是请求发出后再想办法。Provider SDK 把 `signal` 作为请求参数，正是为了让底层 socket 与流有机会被中断；事后再设置只能等流自己结束。

超时也要用同一套机制：`AbortController` + `setTimeout` 触发 `abort()`，并用 `AbortSignal.any([request.signal, controller.signal])` 同时保留上层信号。只传内部 controller 的常见 bug 是：超时能生效，但用户点“取消”传不到 Provider，请求继续跑完并计费。
:::

::: details 第 4 题 · text_delta 与最终消息的关系
`text_delta` 是**增量片段**，不是完整内容；`text_start` / `text_delta` / `text_end` 描述一个 text block 的构建过程，工具调用同理有 `toolcall_start` / `toolcall_delta` / `toolcall_end`。

流结束时 `done` 事件带来 `stopReason` 和 usage，此时 builder 才拼出完整的 `AssistantMessage`。所以调用方不应在 delta 阶段假定消息已成型；流式与非流式两条路径最终必须产出同一种 `AssistantMessage`，否则上层要写两套逻辑。
:::

::: details 第 5 题 · 哪些 Provider 信息能进日志
可以记录的是**结构化、非秘密**的字段：`provider`、`model`、`requestId`、HTTP `status`、`durationMs`、`errorCode`。

不能记录：`apiKey`、`token`、`authorization`、`cookie`，以及完整 request body——它可能含用户隐私或注入内容。特别要提防间接泄露：记录整个 HTTP request 对象、把异常里的请求对象序列化、或把配置文件内容写进 tool result。`packages/ai` 的 adapter 是最容易踩这个坑的位置，第 37 章的 `redactHeaders` 等脱敏方法应直接复用。
:::

::: details 第 6 题 · 测试需要确定性

真实模型每次输出不同、要花钱、要联网，还受限流影响。假 Provider 用固定输出把“循环是否正确”“事件是否按顺序到达”变成可重复验证的问题。

它的价值不在于像真模型，而在于**把外部不确定性挡在测试之外**。本章实验里验证的稳定性、取消、流结束后合并消息，都是靠这一点才可测。

:::

::: details 第 7 题 · 上层不该认识每家厂商的错误

不同 SDK 的错误类型、字段和重试信号各不相同。如果 Agent Loop 直接读它们，就要为每家厂商写分支。Adapter 把错误归一成应用类型（含 `retryable`、可展示消息、是否可恢复），上层只需处理一种。

好处还包括：日志格式统一、重试策略统一、面向用户的错误信息不会被厂商内部细节泄露。

:::
## 下一章

第 40 章从 LLM、Token 和消息角色开始讲模型 API 的基本单位。第 39 章的 Adapter 会把这些基本单位送到真实或假的 Provider。
