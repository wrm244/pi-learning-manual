---
title: "第 40 章 LLM、Token 与消息"
description: "建立调用大语言模型（Large Language Model，LLM）的正确心智模型。读完后，你应该能回答：为什么模型“不记得”上一轮对话？一条请求到底由哪些部分组成？Token 和上下文窗口是什么关系？`system`、`user`、…"
---

# 第 40 章 LLM、Token 与消息

## 本章目标

建立调用大语言模型（Large Language Model，LLM）的正确心智模型。读完后，你应该能回答：

- 为什么模型“不记得”上一轮对话？
- 一条请求到底由哪些部分组成？
- Token 和上下文窗口是什么关系？
- `system`、`user`、`assistant`、`toolResult` 分别表示什么？
- `stopReason` 和 `usage` 为什么必须保存？

这一章不要求模型账号。所有例子都可以用类型、JSON 和本地计算来理解。

## 前置知识

- 完成第 5 章，知道 Agent 由模型、宿主和工具组成。
- 能读对象、数组和可辨识联合。
- 知道 Token 是文本被切分后的计量单位，而不是字符数。

## 关键术语

| 术语 | 含义 |
|---|---|
| LLM | 接收上下文并预测后续内容的语言模型 |
| 无状态 | 服务端不自动保留你的上一轮对话，历史必须由调用方重发 |
| Token | 模型处理文本时的离散单位，不等同于字符或汉字 |
| 上下文窗口 | 一次请求中模型能看到的输入与输出 token 总量上限 |
| StopReason | 模型这一轮为什么停止的稳定枚举 |
| Usage | 本次请求消耗的输入、输出和缓存 token 统计 |

### 把模型想成每次都要重新看卷的阅卷老师

模型服务是**无状态**的：它不会记得上一轮对话。所谓“连续聊天”，其实是你的程序每次把完整历史重新交上去，像每次都把整叠卷子重新递给阅卷老师。

| 谁 | 记住什么 | 类比 |
|---|---|---|
| 模型服务 | 什么都不记 | 阅卷老师每次只看眼前的卷子 |
| 宿主程序 | 全部消息历史、usage、stopReason | 教务处的档案柜 |
| Provider | 本次请求内的流式状态 | 阅卷过程中的草稿纸 |

由此得到两个直接结论：**历史漏发，模型就“失忆”**；**历史发多了，会超出上下文窗口或被裁剪**。

## 模型是一个无状态函数

从程序角度看，聊天模型近似于：

```mermaid
flowchart LR
    ModelName["模型名"] --> Model["LLM"]
    System["系统提示"] --> Model
    Messages["消息数组"] --> Model
    Tools["工具声明"] --> Model
    Params["采样参数"] --> Model
    Model --> Output["输出消息"]
```

它不会自动读取你上一次请求的变量，也不会在服务端替你维护一段永远有效的对话。所谓“连续聊天”，是客户端每次都把历史消息重新发送给模型。

```mermaid
flowchart TD
    R1["第 1 次请求<br/>[用户: 我叫小林]"] --> A1["模型回答<br/>你好，小林"]
    A1 --> Build["客户端重新组装历史"]
    Build --> R2["第 2 次请求<br/>[用户: 我叫小林, 助手: 你好，小林, 用户: 我叫什么？]"]
    R2 --> A2["模型可以回答<br/>你叫小林"]
```

第二次请求包含第一次的内容，模型才可能回答“小林”。Pi 的 Session 文件正是保存这条历史，之后的 Agent Loop 再把它组装成下一次请求。

## Token 不是字符

模型把输入切成 Token。一个 Token 通常是一个词的一部分、一个常见词、一个标点，也可能是一个汉字或一段字节。不同模型的切分方式不同，所以不能简单地用“一个汉字等于几个 Token”做跨模型承诺。

可以先用字符数做粗略预算，但真正限制必须看模型的 tokenizer 或 Provider 返回的 `usage`。不要把估算值当精确值。

```js
function roughTokenBudget(text) {
  return Math.ceil(text.length / 3);
}

console.log(roughTokenBudget("读取 package.json 并解释依赖"));
```

这个函数只表达“文本越长，预算越大”。真实请求还包含系统提示、工具 JSON Schema、图片、历史消息和输出预留。

## 上下文窗口

模型有一个最大上下文窗口（context window），通常同时约束输入和输出。Pi 的模型定义中有两个字段：

```ts
interface Model {
  contextWindow: number;
  maxTokens: number;
}
```

- `contextWindow`：这个模型一次请求大致能容纳的总 Token 上限。
- `maxTokens`：本次生成最多允许输出多少 Token。

输入已经很长时，必须给输出留空间，还要给工具定义和历史消息留空间。只比较“最后一次用户输入”没有意义。

当请求超过窗口时，Provider 一般返回错误。Pi 把这类错误交给上层识别，并可能触发 Compaction，而不是简单地把历史删掉。

## 四种 LLM 消息

`packages/ai/src/types.ts` 的核心定义是：

```ts
type Message =
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ToolResultMessage;
```

### `system`

系统消息放相对稳定的指令、工作目录、工具说明和技能索引。它不是用户这一轮说的话，但对模型行为影响很大。

```ts
{
  role: "system",
  content: "你是一个代码助手。修改文件后运行检查。",
  timestamp: Date.now()
}
```

Pi 的系统消息还支持按名称组织 `sections`，以及通过 `toolsAdded` 和 `toolsRemoved` 描述工具变化。这样长会话中修改提示词或工具集时，不需要改写已保存的历史。

### `user`

用户输入。内容可以是字符串，也可以是文本和图片块：

```ts
{
  role: "user",
  content: [
    { type: "text", text: "这张图里有什么？" },
    { type: "image", data: base64Data, mimeType: "image/png" }
  ],
  timestamp: Date.now()
}
```

图片数据通常是 base64。它也会占用请求体积和模型上下文。

### `assistant`

模型生成的回复，不只有一段字符串。Pi 的 `AssistantMessage` 可以包含多个有序内容块：

```ts
{
  role: "assistant",
  content: [
    { type: "thinking", thinking: "先查看项目结构。" },
    { type: "text", text: "我来读取文件。" },
    {
      type: "toolCall",
      id: "call_01",
      name: "read",
      arguments: { path: "package.json" }
    }
  ],
  api: "anthropic-messages",
  provider: "anthropic",
  model: "claude-sonnet-4-5",
  usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 1280, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: "toolUse",
  timestamp: Date.now()
}
```

字段很多，但各有用途：

- `content`：模型实际产出的文本、思考或工具调用。
- `api`、`provider`、`model`：知道是哪条协议和哪个模型生成的。
- `usage`：Token 和成本核算。
- `stopReason`：这一轮为什么结束。
- `errorMessage`：失败时的人类可读原因。
- `timestamp`：消息开始时间，单位是毫秒。
- `durationMs`：流式响应完整结束后记录的耗时，可能不存在。

### `toolResult`

工具执行结果必须作为一条新消息回填给模型：

```ts
{
  role: "toolResult",
  toolCallId: "call_01",
  toolName: "read",
  content: [{ type: "text", text: "{\"name\":\"pi\"}" }],
  isError: false,
  timestamp: Date.now()
}
```

`toolCallId` 必须和模型发起的调用对应。模型可能一次给出多个工具调用，结果顺序可以被打乱，但标识不能混。

### StopReason 决定宿主下一步做什么

拿到一次回复后，不要只看文本内容，先看 `stopReason`：

| stopReason | 含义 | 宿主通常怎么做 |
|---|---|---|
| `stop` | 模型自然说完 | 结束本轮，展示结果 |
| `toolUse` | 模型要求调用工具 | 执行工具，追加 toolResult，再请求一次 |
| `length` | 触发输出上限 | 不要直接重试，先压缩上下文或提高预算 |
| `error` / 其他 | 请求失败 | 记录原因，按类型决定是否重试 |

把 stopReason 当作**控制流信号**，把文本当作**给用户看的内容**，两者不要混为一谈。

## 一轮回复的七种常见 StopReason

`packages/ai/src/types.ts` 定义：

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

- `pending`：仍在生成，通常只出现在流式中间态。
- `stop`：模型自然结束。
- `length`：达到输出上限，回复可能被截断。
- `toolUse`：模型请求调用工具。它不代表工具已经执行。
- `error`：请求或解析失败。
- `aborted`：被取消。
- `deferred`：Provider 返回了稍后可获取的延迟结果。

初学者最容易混淆 `toolUse`。它的意思是“模型要求宿主执行工具”，不是“工具成功返回”。真正执行发生在 Agent Loop 里。

## Usage 和成本

`Usage` 记录：

```ts
interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}
```

并不是每个 Provider 都报告完全相同的细分项。`cacheRead`、`cacheWrite` 可能为零；`reasoning` 是 `output` 的子集，不是额外 Token。

预算时至少要记住：

```text
账单 ≈ 输入 Token 价格 + 输出 Token 价格 + 缓存读写价格
```

具体价格由模型目录和 Provider 决定。不要把某个模型的单价写死在业务逻辑里。

## 请求是“完整快照”

假设用户先说“列出文件”，模型调用 `ls`，得到结果，再回答。下一次请求中的消息不是只有最后一条：

```mermaid
flowchart TD
    System["system: 工作规则"] --> User["user: 列出文件"]
    User --> Call["assistant: toolCall ls"]
    Call --> Result["toolResult: src / test / package.json"]
    Result --> Final["assistant: 当前目录有这些文件……"]
    Final --> Next["下一次请求仍携带完整快照"]
```

这就是为什么：

- 删除历史会影响模型记忆。
- 工具结果必须保存，否则下一轮模型不知道自己拿到了什么。
- Compaction 不能删除原始 Session 记录，只能改变“这次发给模型的内容”。

## 一个最小的本地消息检查器

不需要调用模型，也能练习消息结构：

```js
function validateTranscript(messages) {
  const callIds = new Set();

  for (const message of messages) {
    if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type === "toolCall") {
          if (callIds.has(block.id)) {
            throw new Error(`重复的 toolCallId: ${block.id}`);
          }
          callIds.add(block.id);
        }
      }
    }

    if (message.role === "toolResult" && !callIds.has(message.toolCallId)) {
      throw new Error(`没有对应调用的 toolResult: ${message.toolCallId}`);
    }
  }

  return true;
}
```

把消息数组改成缺少结果、重复调用、错误 ID 的情况，观察报错。这个小检查器不依赖 Pi，但揭示了真实运行时的关键不变量。

## 常见误解

1. **“模型记得聊天内容。”**  
   不对。每次请求由客户端重新发送上下文。

2. **“Token 就是字数。”**  
   不对。Token 是模型使用的切分单位，不同模型不同。

3. **“`toolUse` 说明工具成功了。”**  
   不对。它只说明模型请求使用工具。

4. **“上下文窗口只限制用户输入。”**  
   不对。系统提示、历史、工具定义和输出都占预算。

5. **“成本只按输出计算。”**  
   不对。输入、输出和缓存策略都可能计费。

## 源码定位

```text
packages/ai/src/types.ts
  Message
  SystemMessage
  UserMessage
  AssistantMessage
  ToolResultMessage
  Usage
  StopReason
  Model
```

在项目中搜索符号比记行号可靠：

```bash
rg -n "export type Message|export type StopReason|interface Usage" packages/ai/src/types.ts
```

## 自测

1. 为什么“连续聊天”仍然每次都要发送历史？
2. `contextWindow` 和 `maxTokens` 分别约束什么？
3. `assistant.content` 中可能同时有文本和工具调用吗？
4. `toolUse` 与工具执行成功有什么区别？
5. 为什么保存 `usage` 和 `stopReason` 对调试很重要？
6. 发生 `length` 时，直接重试可能有什么风险？
7. token 数与字符数、字节数为什么不一定相等？
8. 为什么说请求是一份“完整快照”，而不是增量更新？


### 参考答案

::: details 第 1 题 · 无状态服务端与历史重发
模型是无状态函数：服务端不保留你上一轮请求的变量，也不替你维护一段永远有效的对话。“连续聊天”是客户端每次把历史消息重新组装后完整发送。第二次请求里是 `[用户: 我叫小林, 助手: 你好，小林, 用户: 我叫什么？]`，模型才可能答出“小林”。Pi 的 Session 文件正是保存这条历史的记录，Agent Loop 之后再把它组装成下一次请求。只发最后一条用户输入，模型就没有可依赖的“记忆”。
:::

::: details 第 2 题 · 上下文窗口与输出上限
`contextWindow` 是一次请求大致能容纳的输入与输出 token 总上限；`maxTokens` 是本次生成最多允许多少输出 token。输入很长时必须给输出留空间，还要给系统提示、工具 JSON Schema、历史消息留预算，所以只比较“最后一次用户输入”没有意义。请求超过窗口时 Provider 一般返回错误，Pi 交给上层识别并可能触发 Compaction，而不是简单地把历史删掉。
:::

::: details 第 3 题 · 文本与工具调用的混合
可以。`AssistantMessage.content` 是多个有序内容块，`thinking`、`text`、`toolCall` 能同时出现，典型顺序是“先说一句，再调用工具”。文本与工具调用并不互斥，不能假设“有 toolCall 就没有文本”。持久化时要保留完整块顺序，UI 才能正确展示模型先说了什么、再调用了什么。
:::

::: details 第 4 题 · toolUse 只是请求
`toolUse` 是 `stopReason` 的取值，意思是“模型要求宿主执行工具”，不是“工具已经成功返回”。真正执行发生在 Agent Loop：查找工具、校验参数、运行 `beforeToolCall`、调用 `execute`，结果再作为 `toolResult` 消息回填。工具可能失败、被拦截或根本不存在，这些都以 `isError` 结果体现，而模型那一轮的 `stopReason` 依然是 `toolUse`。
:::

::: details 第 5 题 · usage 与 stopReason 的审计价值
`usage` 记录 input、output、cacheRead、cacheWrite、totalTokens 与 cost，能回答“这次花了多少、缓存有没有命中、预算为什么突然变大”；`stopReason` 记录这一轮为什么结束。两者合起来才能给异常回答归因：是自然结束、被输出上限截断、请求工具但还没执行，还是请求失败被取消。缺了它们，只能看到“回复看起来不对”，无法复核成本与失败原因。
:::

::: details 第 6 题 · length 截断后重试的风险
`length` 表示达到输出上限，回复可能被截断，工具调用的参数 JSON 也可能只写了一半。直接原样重试往往再次撞上限，形成反复失败与重复计费；如果重试逻辑把半截工具调用当成合法内容，还可能执行参数不完整的调用。更稳的做法是先缩小请求（裁剪历史、压缩工具输出）或调整输出预算、分段生成，并把截断消息里的工具调用标记为失败。
:::

::: details 第 7 题 · 分词器按子词切

模型看的是 token，不是字符或字节。英文中 `unhappy` 可能切成 `un` + `happy`；中文一个汉字可能是一个或几个 token；标点、空格、换行也会参与切分。所以“100 个汉字 ≈ 多少 token”无法精确换算。

估算只能靠同模型的 tokenizer 实际计数。上下文窗口、成本和裁剪预算都以 token 为单位，字符数只是粗略直觉。

:::

::: details 第 8 题 · 服务端没有你的会话

Provider 每次请求都是独立的；即便底层做了缓存，也不承诺记住你上次发过什么。因此请求必须自包含：system、工具声明、完整历史、当前输入一次给齐。

这也是为什么第 5 章把消息数组当作 Agent 的“记忆载体”——它既是历史记录，也是下一次请求的输入。少发一条，模型就少看到一件事。

:::
## 练习

1. 用 JSON 写出一次包含 system、user、assistant 和 toolResult 的请求快照。
2. 把一段中英文混合文本按 token 粗略切分，比较字符数、字节数和 token 数为什么不同。
3. 给定 `contextWindow` 和 `maxTokens`，计算一次请求最多还能放多少历史 token。
4. 为 `stopReason` 的每个值写一个真实场景，并说明宿主下一步该做什么。
5. 找出 Pi 中保存 `usage` 的 Session entry，说明它为什么属于审计信息。

## 下一章

[第 41 章 Tool Calling](41-tool-calling.md) 会把 `toolCall` 展开成完整协议：模型如何描述调用、宿主如何校验参数、结果如何回填。
