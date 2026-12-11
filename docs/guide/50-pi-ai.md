---
title: "第 50 章 pi-ai：模型与 Provider"
description: "理解 `packages/ai` 在 Pi 中的位置，并分清几个经常被混用的词：Provider、Model、API 分别是什么；`Context`、`Message`、`Tool` 为什么是跨 Provider 的公共数据结构；…"
---

# 第 50 章 pi-ai：模型与 Provider

## 本章目标

理解 `packages/ai` 在 Pi 中的位置，并分清几个经常被混用的词：

- Provider、Model、API 分别是什么。
- `Context`、`Message`、`Tool` 为什么是跨 Provider 的公共数据结构。
- `stream()` 与 `complete()` 的结果有什么不同。
- 怎样从模型目录里选择模型、查询可用模型和处理认证。
- 怎样安全地消费流式事件，尤其是部分 JSON 参数。

这一章不要求你调用付费模型。你可以先理解数据结构和调用关系，再用仓库中的 faux provider 或本地兼容服务做实验。

## 前置知识

- 第 11 章：对象、数组与 JSON。
- 第 15、16 章：Promise 和 `async/await`。
- 第 17 章：错误与类型边界。
- 第 19 章：TypeScript 的接口、联合类型与泛型。
- 第 41、42 章：Tool Calling 和流式事件的概念。

## 关键术语

| 术语 | 含义 |
|---|---|
| Provider | 某个模型服务及它的认证、请求格式和流协议实现 |
| Model | 一个具体模型 ID 及其能力、上下文窗口和 API 类型 |
| API | Pi 统一的调用接口，例如聊天、图片或分类 |
| `Context` | 跨 Provider 的公共请求结构，包含消息、工具和配置 |
| `complete()` | 等待完整结果 |
| `stream()` | 逐事件产生增量，最后仍要取完整结果 |

### pi-ai 像一个翻译局

| 概念 | 类比 | 在 pi-ai 里 |
|---|---|---|
| Provider | 说不同语言的供应商 | OpenAI、Anthropic、Google 等 |
| API | 供应商提供的接口方言 | responses、messages、generateContent 等 |
| Model | 具体产品线 | `gpt-5`、`claude-sonnet-4` 等 |
| Models collection | 翻译局的地址簿 | 按模型 ID 查到 provider + api + 能力参数 |

同一个 Provider 可能有多种 API，同一个模型 ID 也可能由不同 Provider 提供。地址簿（collection）负责把请求路由到正确组合。

## pi-ai 负责什么

`@earendil-works/pi-ai` 是模型访问层。它负责：

- 描述模型和 Provider。
- 解析 API Key、OAuth 和环境变量。
- 把统一的 `Context` 转成各 Provider 的请求。
- 把不同 Provider 的流式响应统一成 `AssistantMessageEvent`。
- 统计 token 和成本。
- 提供聊天、图片生成、分类器等不同类型的模型入口。

它不负责：

- 执行 Agent 的工具循环。
- 管理 Pi 的 Session 文件。
- 渲染终端 UI。
- 决定什么时候压缩上下文。

这些职责在 `agent`、`coding-agent` 等更高层包里。分层的意义是：模型协议变化被隔离在 Provider 内部，上层 Agent 不需要为每个模型厂商写一套循环。

源码入口：

```text
packages/ai/src/types.ts
packages/ai/src/models.ts
packages/ai/src/providers/all.ts
packages/ai/src/auth/
```

## Provider、Model、API

三个词的关系可以写成：

```mermaid
flowchart TD
    Provider["Provider"] --> Auth["认证信息"]
    Provider --> Catalog["模型目录"]
    Provider --> Impl["调用实现"]
    Impl --> Model["Model"]
    Model --> API["api: 实际线协议"]
```

### Provider

Provider 是运行时单位。它拥有：

- 一个名称，例如 `openai`、`anthropic`、`openrouter`。
- 一个或多个模型。
- 解析凭据的方法。
- 发起请求、生成图片或分类的实现。

同一个公司可以有多个 Provider。例如某个兼容 OpenAI 协议的服务可以有独立名称、独立 Base URL 和独立凭据。

### Model

Model 是目录中的一项，描述：

- `provider` 和 `id`。
- 显示名称。
- 支持哪些输入，例如文本、图片。
- 上下文窗口和最大输出 token。
- 是否支持 reasoning/thinking。
- 价格和缓存策略。
- 使用哪个 `api` 实现。

模型 ID 只在同一个 Provider、同一种模型类型内唯一。不要只拿 `id` 当全局主键。

### API

API 是线协议，例如：

- `openai-responses`
- `openai-completions`
- `anthropic-messages`
- `google-generative-ai`
- `pi-messages`

不同 Provider 可以共享同一个 API 实现。一个混合 Provider 也可以按模型选择不同 API。初学时只需记住：`provider` 不是协议，`api` 才是协议。

## 模型类型

`pi-ai` 不只处理聊天模型。当前类型包括：

| 类型 | 用途 | 主要方法 |
|---|---|---|
| `chat` | 对话与工具调用 | `stream()`、`complete()` |
| `image` | 图片生成或编辑 | `generateImages()` |
| `classifier` | 对结构化状态做分类、打分或布尔判断 | `classify()` |

聊天模型可以省略 `type`，因此“没有 type”通常表示 chat。混合列表不要靠手写字符串比较来收窄，应该使用导出守卫，例如 `isModelType()`；判断 API 时使用 `hasApi()`。

为什么要区分？

- 图片模型没有工具调用循环。
- 分类器返回结构化答案，不是自由文本。
- 它们的认证、能力和成本字段不同。

把三类模型硬塞进同一种 `stream()` 调用，会让类型和运行时都变得不可靠。

## 核心消息类型

`Message` 是发给 Provider 的标准消息联合：

```ts
type Message =
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ToolResultMessage;
```

### SystemMessage

承载系统指令。Pi 还允许 system message 通过 `sections` 和工具声明形成“可重放的提示词补丁”。这是为了 Session 追加式存储：后面追加一条 system message，就能更新当前提示词或工具集，不必修改旧记录。

### UserMessage

用户输入。内容可以是文本，也可以是文本和图片块组成的数组。

### AssistantMessage

模型的一次完整回复，主要字段有：

```ts
{
  role: "assistant",
  content: AssistantContentBlock[],
  api: string,
  provider: string,
  model: string,
  usage: Usage,
  stopReason: StopReason,
  errorMessage?: string,
  timestamp: number
}
```

`content` 中可以同时有：

- `text`：普通文本。
- `thinking`：模型的推理内容；是否暴露取决于 Provider 和设置。
- `toolCall`：工具调用请求。

`AssistantMessage` 是“已经完成”的消息。流式过程中的 `partial` 对象是实时更新的中间状态，不是最终记录。

### ToolResultMessage

工具结果必须带：

- `toolCallId`：对应哪个调用。
- `toolName`：对应的工具名。
- `content`：文本或图片结果。
- `isError`：这是工具业务错误，还是正常结果。
- `timestamp`。

Provider 根据 `toolCallId` 把结果与调用配对。缺少结果、重复 ID 或顺序错乱，都会让下一次请求不合法。

## Context

一次请求的最小上下文是：

```ts
interface Context {
  systemPrompt?: string;
  messages: Message[];
  tools?: Tool[];
}
```

但 Agent 的 transcript 可能已经是“system prompt 在消息里”的形式。Pi 使用 `normalizeContext()` 做规范化：

- 如果传入了 `systemPrompt`，把它放进 transcript 的 system message。
- 如果传入了 `tools`，把工具声明合并到同一个 system message。
- 得到 Provider 可以直接理解的上下文。

这解释了一个常见问题：为什么调用 `agent.state.messages = [...]` 不能替代 Session 恢复？

因为 Session 管理器保存的是完整消息树和压缩规则；直接赋值只改变内存中的顶层数组，不会重建 system prompt、工具声明或已压缩上下文。

## Tool 定义

`Tool` 的参数是 JSON Schema：

```ts
interface Tool {
  name: string;
  description: string;
  parameters: object;
}
```

示例：

```ts
const weatherTool = {
  name: "get_weather",
  description: "Get the weather for a city.",
  parameters: {
    type: "object",
    properties: {
      city: { type: "string", description: "City name" }
    },
    required: ["city"]
  }
};
```

注意：

- `parameters` 描述参数，不是函数的 TypeScript 类型本身。
- 工具调用参数在运行时仍可能不合法，必须验证。
- Provider 对 schema 的支持不完全一致，复杂特性不能假设所有模型都支持。

Pi 的 schema 包可以同时生成 JSON Schema 和 TypeScript 类型，降低两套定义漂移的风险。

## StopReason

`StopReason` 描述 Assistant 响应为什么结束：

```text
pending | stop | length | toolUse | error | aborted | deferred
```

| 值 | 含义 |
|---|---|
| `pending` | 还在生成，只应出现在中间消息中 |
| `stop` | 正常结束 |
| `length` | 达到输出上限被截断 |
| `toolUse` | 响应包含需要执行的工具调用 |
| `error` | Provider 或网络错误 |
| `aborted` | 请求被取消 |
| `deferred` | Provider 延迟了响应，后续可继续获取 |

不要只看“有没有文本”判断成功。一个响应可能没有文本、只有工具调用；也可能 `stopReason === "length"`，文本看似完整但被截断。

## 流式事件

`models.stream(model, context)` 返回一个异步事件流，事件类型是：

```text
start
text_start / text_delta / text_end
thinking_start / thinking_delta / thinking_end
toolcall_start / toolcall_delta / toolcall_end
done
error
```

### 文本

```ts
for await (const event of stream) {
  if (event.type === "text_delta") {
    process.stdout.write(event.delta);
  }
}
```

`text_delta` 是增量，只追加。最终的 `text_end` 带有该内容块的权威文本，适合在结束时校正显示。

### Thinking

`thinking_*` 与文本事件形状类似，但内容属于推理块。不要把它当作普通回答直接展示给最终用户；是否显示应遵循产品策略和模型能力。

### 工具调用

`toolcall_start` 表示一个工具调用块开始。`toolcall_delta` 中的参数字符串可能只是部分 JSON：

```json
{"ci
```

这不是合法 JSON，不能每个 delta 都 `JSON.parse()`。正确做法：

- 流式期间只展示“正在生成参数”。
- 在 `toolcall_end` 使用完整的 `toolCall.arguments`。
- 或使用 `ToolCallArgumentsStream` 之类的增量解析工具。

`event.contentIndex` 用来区分同一回复中的多个内容块。不要假设所有 delta 都属于同一个工具。

### Partial 共享对象

`event.partial` 是当前 Assistant 消息的实时对象。后续事件可能改变它。不要把多个 `partial` 引用存进数组，然后期待它们保留各自时刻的快照。

如果需要历史快照，应复制你真正需要的字段，或只保存标量增量。

### 结束与错误

`done.reason` 是成功结束的原因：

```text
stop | length | toolUse | deferred
```

`error.reason` 是：

```text
aborted | error
```

流结束后还要调用 `stream.result()` 取得最终 Assistant 消息。异步迭代结束不等于你已经保存了完整结果。

## stream、complete 与 simple

常用方法：

```ts
const models = createModels();
models.setProvider(provider);

const model = models.getModel("provider-id", "model-id");
if (!model) throw new Error("Model not found");

const stream = models.stream(model, context);
const message = await models.complete(model, context);
```

区别：

- `stream()`：逐事件返回，适合实时 UI。
- `complete()`：等待完整 Assistant 消息。
- `streamSimple()` / `completeSimple()`：使用简化的通用选项，适合 Agent 核心这类不关心 Provider 专属参数的调用方。

Provider 专属选项可以通过泛型收窄获得类型提示：

```ts
import { hasApi } from "@earendil-works/pi-ai";

const model = models.getModel("anthropic", "claude-sonnet-4-5");
if (model && hasApi(model, "anthropic-messages")) {
  models.stream(model, context, {
    thinkingEnabled: true,
    thinkingBudgetTokens: 2048
  });
}
```

不要在通用层硬编码某个 Provider 的选项。

### 选模型时先看这四个数

1. **上下文窗口**：能放多少 token（输入 + 输出），决定历史能留多少。
2. **最大输出**：一次最多生成多少 token，决定复杂回答会不会被 `length` 截断。
3. **能力**：是否支持工具调用、流式、思考（thinking）；不支持的模型无法承载 Agent Loop。
4. **成本与认证**：输入输出单价不同，认证方式可能是 API key、OAuth 或本地免密。

自定义 Provider 接入时，还要确认 Base URL 是否需要 `/v1`、请求头有无特殊要求——这些细节通常藏在厂商文档里，不查会报 404。

## Models collection

`Models` 是一个容器，路由请求并管理 Provider：

```ts
const models = createModels();
models.setProvider(anthropicProvider());
models.setProvider(openrouterProvider());
```

如果应用需要全部内置 Provider：

```ts
import { builtinModels } from "@earendil-works/pi-ai/providers/all";

const models = builtinModels();
```

`builtinModels()` 会引入所有 Provider 和目录，包更大。生产应用通常只注册需要的 Provider，减少启动成本和打包体积。

常见查询：

```ts
models.getProviders();
models.getProvider("anthropic");
models.getModels();
models.getModels("anthropic");
models.getModel("anthropic", "claude-sonnet-4-5");
models.getAllModels();
```

`getModels()` 默认返回聊天模型；图片和分类器使用带类型的方法或 `getAllModels()`。

## 认证

`Models` 负责解析凭据。常见来源包括：

- 环境变量，例如 `OPENAI_API_KEY`。
- Pi 的 credential store。
- OAuth 登录后的 token。
- Provider 自己定义的认证方式。

`getAvailable()` 会检查哪些模型的认证可用。这个操作可能需要异步刷新或交互，所以返回 Promise。

凭据应该在 Provider 层解析，不要把它写进 `Context`，也不要打印到日志、事件或 Session。Provider 请求头中可能包含密钥，`before_provider_headers` 这类钩子必须谨慎使用。

## 自定义 Provider

`createProvider()` 把模型目录和 API 实现组合起来。适合：

- 连接本地 OpenAI 兼容服务。
- 接入公司网关。
- 在测试中使用 faux provider。

选择 Provider 前先确认：

1. 它说哪种 API。
2. 它的 Base URL 是否需要 `/v1`。
3. 它是否真的支持工具调用和流式响应。
4. 它的上下文窗口和最大输出是多少。
5. 它是否需要额外请求头。

不要因为“接口兼容 OpenAI”就假设所有能力完全一致。模型目录中的能力声明必须按实际服务配置。

## 错误处理

Provider 错误可能出现在：

- 建立流之前，例如认证失败。
- 流已经开始之后，例如连接中断。
- 工具参数生成到一半。
- 用户取消。

调用方应该：

```ts
try {
  const stream = models.stream(model, context, { signal });
  for await (const event of stream) {
    if (event.type === "error") {
      // 记录结构化错误；不要吞掉
    }
  }
  const finalMessage = await stream.result();
  // 检查 finalMessage.stopReason 和 errorMessage
} catch (error) {
  // 处理请求建立失败、编程错误或取消
}
```

错误处理与重试策略分开。`pi-ai` 负责把错误表达出来；是否重试由 Agent 或应用决定。

## 取消

请求应接收 `AbortSignal`。取消后：

- 网络请求会终止。
- 流可能产生 `aborted` 结束原因。
- 已经产生的文本仍然是历史的一部分，是否保留由上层决定。
- 未完成的工具调用不应该被执行。

取消不是异常清理的替代品。`finally` 中仍要关闭资源。

## 成本与用量

Assistant 消息的 `usage` 包括输入、输出、缓存读取、缓存写入和成本。成本可能是：

- Provider 直接报告的总价。
- 根据目录价格估算。

`cost.totalFromProvider` 表示总价是否来自 Provider。不要把估算值宣传成账单精确值。

Agent 应用还要注意：同一次用户请求可能有多次模型调用（工具循环、压缩、重试），所以成本不能只看最后一条 Assistant 消息。

## 源码阅读顺序

建议按以下顺序读：

1. `packages/ai/src/types.ts`：先看消息、工具、模型、事件的类型。
2. `packages/ai/src/models.ts`：看 collection 如何路由。
3. `packages/ai/src/providers/`：选一个简单 Provider 看请求和流转换。
4. `packages/ai/src/auth/`：看凭据如何解析。
5. `packages/ai/src/utils/event-stream.ts`：看异步事件流如何把结果和迭代器连接起来。

阅读时不要从最大的 Provider 开始。先找一个结构简单、使用标准 JSON 的 Provider，再对照事件表。

## 自测

1. Provider 和 API 的区别是什么？
2. 为什么 `toolcall_delta` 不能直接当成完整 JSON？
3. `stream()` 异步迭代结束后，为什么还要取 `result()`？
4. `agent.state.messages = [...]` 为什么不能恢复 Session 上下文？
5. `stopReason === "length"` 时，为什么不能继续执行工具调用？
6. 一个请求的成本应该只统计最后一条 Assistant 消息吗？
7. `Context` 为什么不只是 messages 数组？
8. 接入自定义 Provider 时，哪四件事必须先确认？



### 参考答案

::: details 第 1 题 · Provider 与 API
Provider 是运行时单位：一个名称、一组模型、凭据解析方式和调用实现，例如 `openai`、`anthropic`、`openrouter`。API 是**线协议**，即请求和流式响应的实际格式，例如 `openai-responses`、`openai-completions`、`anthropic-messages`、`google-generative-ai`。

同一个 Provider 的不同模型可以使用不同 API；不同 Provider 也可以共享同一个 API 实现（例如兼容 OpenAI 协议的自建网关）。所以判断协议要看 `api` 字段，而不是 Provider 名字；用 `hasApi(model, "anthropic-messages")` 这类守卫来收窄类型。
:::

::: details 第 2 题 · 增量不是完整 JSON
`toolcall_delta` 携带的是参数字符串的**片段**，可能只是 `{"ci` 这样的半截内容。对每个 delta 调用 `JSON.parse()` 会立刻抛错，因为此时 JSON 尚不合法。

正确做法是：流式期间只展示“正在生成参数”；在 `toolcall_end` 使用完整的 `toolCall.arguments`；需要提前解析时用 `ToolCallArgumentsStream` 这类增量解析工具。`event.contentIndex` 用于区分同一回复中的多个内容块，不能假设所有 delta 都属于同一个工具。
:::

::: details 第 3 题 · 迭代结束不等于拿到结果
`for await` 结束只表示事件流没有更多事件了，最终 Assistant 消息仍要通过 `await stream.result()` 获取。这条消息包含权威的 `content`、`usage`、`stopReason` 和 `errorMessage`，是持久化和判断成败的依据。

不取结果会有两个问题：没有完整消息可保存，也无法区分正常 `stop`、被截断的 `length`、`toolUse` 或错误。流式事件适合实时渲染，`result()` 才是这次请求的最终记录。
:::

::: details 第 4 题 · 直接赋值只改内存数组
`agent.state.messages = [...]` 只替换内存中的顶层消息数组，不会重建 system prompt、合并工具声明，也不会应用 Session 中的 compaction 投影和 `context_edit`。

Session 管理器保存的是完整消息树和压缩规则；恢复上下文要走它的构建流程（沿 leaf 回溯、应用最新 compaction、再经 `normalizeContext()` 把 `systemPrompt` 和 `tools` 放进 transcript）。直接把数组塞给 Agent，模型看到的历史可能缺少系统指令、工具或压缩后的正确范围。
:::

::: details 第 5 题 · 截断时参数不完整
`stopReason === "length"` 表示输出达到上限被截断，文本可能“看起来完整”，但工具调用的参数字符串很可能停在半截，JSON 不合法或缺少必需字段。此时执行工具，轻则参数校验失败，重则用错误参数产生真实副作用。

所以截断响应中的工具调用不能执行，应生成错误结果（Pi 会保留 synthetic failed tool results），再按普通工具/队列调度或最多一次 overflow compaction 恢复。判断成功不能只看“有没有文本”，必须看 `stopReason`。
:::

::: details 第 6 题 · 一次请求可能多次调用模型
不能。一次用户请求在 Agent 里往往包含多次模型调用：工具循环的每一轮、Compaction 的摘要调用、失败后的重试，都会产生各自的 `usage`。只看最后一条 Assistant 消息会漏掉工具轮次和压缩成本。

统计时应累加本次请求涉及的所有调用，包括 `CompactionEntry.usage`。同时区分成本来源：`cost.totalFromProvider` 表示总价由 Provider 报告，否则是按目录价格估算，不能当成账单精确值。
:::

::: details 第 7 题 · 请求还需要工具与模型信息

`Context` 是一次请求的完整输入：system、消息历史、工具声明、模型与生成参数。只传 messages 数组会丢掉工具定义，模型就不会返回 ToolCall；丢掉模型信息则无法路由到正确的 Provider。

这也是为什么直接给 `agent.state.messages` 赋值不能恢复会话上下文——它只是内存里的数组，不是完整请求快照。

:::

::: details 第 8 题 · 先把协议问清楚

（1）它说哪种 API（responses / messages / 其他）；（2）Base URL 是否需要 `/v1` 后缀；（3）是否真的支持工具调用和流式；（4）上下文窗口、最大输出、认证头分别是什么。

这四点确认后，再写 Adapter 的请求构造与流转换；否则调试时会把协议问题误判成模型能力问题。

:::
## 练习

1. 从 `packages/ai/src/types.ts` 抄出四种消息和 `StopReason`，标注每个字段属于谁。
2. 选一个 Provider，追踪一次 `stream()` 从请求到文本 delta 的路径。
3. 用 faux provider 构造一段包含 Tool Call 的流，确认参数增量不能提前执行。
4. 查询模型目录中一个模型的上下文窗口和最大输出，解释两者如何影响预算。
5. 追踪认证解析：环境变量、凭据存储和 OAuth 分别在哪个阶段生效。

## 下一章

第 51 章会把 `pi-ai` 的消息和流接到 `pi-agent-core` 的 Agent 循环中，观察一次 run 如何产生 turn、工具执行和 settled 边界。
