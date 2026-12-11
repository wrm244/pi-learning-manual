---
title: "第 45 章 上下文组装与 Token 预算"
description: "理解一次模型请求前，Pi 如何把不同来源组合成有限大小的上下文：System Prompt 和工具声明；当前分支的历史消息；Session 投影、`context_edit` 和 Compaction 的结果；…"
---

# 第 45 章 上下文组装与 Token 预算

## 本章目标

理解一次模型请求前，Pi 如何把不同来源组合成有限大小的上下文：

- System Prompt 和工具声明。
- 当前分支的历史消息。
- Session 投影、`context_edit` 和 Compaction 的结果。
- `transformContext` 与 `convertToLlm` 的职责。
- 为什么不能只按“消息条数”裁剪。

## 前置知识

- 读完第 40、43 章。
- 知道 session 历史最终会变成消息数组。
- 理解 token 预算和上下文窗口。

## 关键术语

| 术语 | 含义 |
|---|---|
| 上下文 | 本次请求实际发送给模型的 system、消息、工具声明和预算结果 |
| 投影 | 从完整 Session 树中选出当前分支并生成可见内容 |
| `context_edit` | 用新内容替换或省略旧 entry 的模型上下文，但不删原始记录 |
| 裁剪 | 在 token 预算内移除或替换旧内容 |
| reserve | 为输出和错误余量预留的 token |
| `convertToLlm` | 把 Agent 内部消息转换成模型能理解的四种角色消息 |

### 把上下文想成从树里剪出的当前枝条

Session 是一棵会分叉的树（可以回到旧消息重新提问），而模型请求只能吃一条直线：

| 概念 | 类比 | 作用 |
|---|---|---|
| Session 全树 | 整棵果树 | 保存所有尝试与分支，不删除 |
| 当前分支 | 从根到 leaf 的一条枝 | 确定“现在走的是哪条线” |
| 投影 projection | 剪掉旁枝、按 Compaction 摘要替换后的枝条 | 得到可发送的历史 |
| 请求快照 | 装进箱子的最终材料 | system + 工具声明 + 历史 + 当前输入 |

这个分层解释了一个常见疑问：为什么改了 system prompt，旧消息里的内容不会变？因为 system 是投影时重新附加的，不去改写历史 entry。

## 上下文不是一个字符串

初学者常把上下文想成：

```text
把聊天记录拼成一个巨大字符串
```

真实请求有明确结构：

```text
system 消息（可多次更新）
user / assistant / toolResult 消息序列
工具声明（由 system transcript 重放得出）
本轮模型参数
```

Pi 的系统消息还会声明工具集合。模型不是只看“有哪些函数写在代码里”，而是看宿主这次允许它调用什么。

## 组装链路

在 Pi 中，一次请求大致经过：

```mermaid
flowchart TD
    Branch["SessionManager 当前分支"] --> ContextEntries["buildContextEntries()<br/>选择 leaf 到 root，应用最新 compaction"]
    ContextEntries --> Projection["buildSessionProjection()<br/>应用 context_edit"]
    Projection --> SessionContext["buildSessionContext()<br/>提取 thinking level 和 model"]
    SessionContext --> Session["AgentSession / Agent<br/>加入 prompt 和 system patch"]
    Session --> Transform["transformContext()<br/>可选裁剪或注入"]
    Transform --> Convert["convertToLlm()<br/>过滤自定义消息，转换角色"]
    Convert --> Stream["Provider stream"]
```

每一步解决不同问题。把它们混在一起，会导致状态难以重放。

## 分支选择

Session 是树。模型不应该看到整棵树，只应看到当前 leaf 到根的一条路径：

```mermaid
flowchart TD
    Root["root"] --> UserA["user A"]
    UserA --> AssistantA["assistant A"]
    AssistantA --> UserB1["user B1"]
    UserB1 --> AssistantB1["assistant B1<br/>旧 leaf"]
    AssistantA --> UserB2["user B2"]
    UserB2 --> AssistantB2["assistant B2<br/>当前 leaf"]
```

当前 leaf 在 B2 时，B1 分支不参与模型上下文。它仍在文件中，可被切回，但这一请求不看它。

`buildContextEntries()` 做三件事：

1. 从 leaf 回溯到 root。
2. 找到路径上最新 Compaction。
3. 用摘要替代更早的消息，保留 `firstKeptEntryId` 起的内容和压缩后的新内容。

## `buildSessionProjection()` 与 `context_edit`

`context_edit` 是追加式编辑。它不会改原 entry，而是在投影阶段替换或省略目标内容。

例如原历史中有一条失败的 assistant 回复：

```json
{"type":"context_edit","targetId":"assistant-123","replacement":null}
```

这条编辑只让未来模型请求看不到 `assistant-123`，原始 JSONL、UI 历史和计费仍然保留。

投影结果包含：

```ts
interface SessionProjection {
  messages: AgentMessage[];
  entries: SessionEntry[];
}
```

`messages` 给模型，`entries` 给需要追踪来源的调用者。不要只保存投影消息而丢掉来源，否则后续压缩、调试和 UI 很难定位到原始记录。

## 系统提示如何更新

Pi 不会每次请求都重写过去那条 system 消息。它采用可重放的方式：

```mermaid
flowchart TD
    First["首次请求"] --> Full["system: 完整 sections + toolsAdded"]
    Full --> ToolChange["工具变化"]
    ToolChange --> ToolPatch["system: toolsAdded / toolsRemoved"]
    Full --> PromptChange["提示词变化"]
    PromptChange --> SectionReplace["system: sections 替换命名段"]
    PromptChange --> SectionDelete["sections 中该名字设为 null"]
```

重放所有 system 消息，得到当前系统提示和工具集。这样历史一旦写入就不需要修改。

新增工具时，system 消息记录完整工具定义；移除时记录工具引用。模型上下文因此能解释“为什么上一轮可以调用 grep，这一轮不可以”。

## Token 预算不是单一数字

一次请求需要容纳：

```mermaid
flowchart TD
    System["系统提示"] --> Request["一次请求的 Token 预算"]
    Schemas["所有工具 Schema"] --> Request
    History["历史 user / assistant / toolResult"] --> Request
    Current["本轮用户输入或工具结果"] --> Request
    Output["模型输出预留"] --> Request
    Reserve["安全余量"] --> Request
```

因此不能只看历史条数，也不能只看最后一条用户消息长度。

一个保守的本地估算器：

```js
function estimateMessages(messages) {
  return messages.reduce((sum, message) => {
    if (typeof message.content === "string") {
      return sum + Math.ceil(message.content.length / 3);
    }

    const content = Array.isArray(message.content) ? message.content : [];
    return sum + content.reduce((inner, block) => {
      if (block.type === "text") {
        return inner + Math.ceil(block.text.length / 3);
      }
      if (block.type === "thinking") {
        return inner + Math.ceil(block.thinking.length / 3);
      }
      if (block.type === "toolCall") {
        return inner + Math.ceil(JSON.stringify(block.arguments).length / 3);
      }
      if (block.type === "image") {
        return inner + 1000;
      }
      return inner;
    }, 0);
  }, 0);
}

const budget = Math.max(0, model.contextWindow - model.maxTokens - 2048);
console.log({ estimatedInput: estimateMessages(messages), budget });
```

这仍然只是粗略估算。图片按多少 Token 计、不同字符如何切分、Provider 是否计算隐藏指令，都不是这个函数能精确表达的。

## 为什么先留输出和余量

如果输入正好占满 `contextWindow`，模型没有空间生成回复。即使 `maxTokens` 设得很大，请求也可能失败或被迫截断。

常用策略：

```text
可用输入 ≈ contextWindow - 期望输出 - 安全余量 - 工具/系统开销
```

Pi 的 Compaction 有一个 `reserveTokens`（默认 16384）作为触发保护区，但具体请求的摘要生成还会根据模型输出限制调整，不能简单理解成“永远固定留 16k 就一定安全”。

## 裁剪顺序

当预算不足时，优先减少什么？

一般顺序：

1. 大工具输出只保留必要摘要，完整内容放 `details` 或外部存储。
2. 删除重复或已经解决的历史。
3. 对较早完整段落做摘要。
4. 保留最近用户目标、关键决定、失败原因和下一步。

不能简单删除工具结果而保留工具调用，因为模型会看到“调用了但不知道结果”。也不能随意从中间切断 assistant + toolResult 对。

Pi 的 Compaction 对 cut point 有明确规则，例如不在 tool result 上切。手工裁剪时也应遵循同样的不变量。

## `transformContext` 放什么

适合：

- 按 AgentMessage 结构裁剪旧 UI-only 消息。
- 注入外部检索结果。
- 在低层运行前替换历史快照。
- 根据预算移除较早、已完成的消息。

不适合：

- 执行需要用户确认的工具。
- 在这里启动另一个 Agent run。
- 抛出异常作为正常控制流。

它必须在失败时返回安全上下文。抛出会打断低层循环，导致事件序列不完整。

## `convertToLlm` 放什么

适合：

- 过滤 `ui-note` 等自定义消息。
- 把自定义消息映射成标准 user 消息。
- 去掉只供界面展示的字段。
- 把内部 `custom_message` 转换成 Provider 认识的格式。

不适合：

- 在这里做大量网络请求。
- 悄悄改变用户原始输入的意思。
- 对已经规范化的标准消息再做有损转换。

它是每次 Provider 请求前的最后一道结构转换，必须确定、快速且可预测。

## 工具结果的上下文成本

一个 `rg` 搜索返回 2 万行，如果全部进入 `content`，会迅速占满上下文。更好的做法：

```ts
return {
  content: [{
    type: "text",
    text: "找到 238 个文件，以下是最相关的前 30 条：\n..."
  }],
  details: {
    total: 238,
    allResultsPath: "/tmp/search-results.txt"
  }
};
```

模型只看摘要，需要时再通过工具读取完整文件。`details` 可以给 UI 或程序化调用者，不默认发给模型。

注意：不要把敏感信息放进 `details` 就以为安全。它仍可能被 UI、日志或扩展看到。

## 图片的预算

图片以 base64 存放在消息中，Base64 本身增大约 4/3。模型还会按图像分辨率、Provider 规则计算视觉 Token。

因此：

- 上传前缩放。
- 不要把同一张图在多个消息里重复。
- 不要为了“更清楚”发送原始 8K 截图。
- 大图可以存为文件，让工具按需处理。

图片读取和缩放策略由宿主决定，不是模型自己压缩。

### 预算分配的先后顺序

上下文窗口不是“能塞多少塞多少”，要先给输出和余量留位：

| 顺序 | 预留 / 放入 | 原因 |
|---|---|---|
| 1 | 输出上限 `maxTokens` + 安全余量 | 模型必须有余地生成回答 |
| 2 | system prompt + 工具声明 | 规则与能力，少了会行为异常 |
| 3 | 最近的用户目标与关键决定 | 保证任务不跑偏 |
| 4 | 更早的历史（先摘要，再裁剪） | 性价比最低，最先压缩 |

图片会按图像 token 计费，一张截图可能顶掉几千字历史；工具的大输出应把完整内容放 `details`，上下文里只留摘要。

## 上下文不变量

一个合法上下文至少应满足：

```text
每个 toolResult 都有对应 toolCall
toolResult 不早于发起它的 assistant
当前消息不包含被截断的工具调用
system 工具声明与即将执行的工具集一致
至少有一条非 system 消息才能继续对话
末尾是 assistant 时，不能直接再请求助手
```

`Agent.continue()` 对空 transcript、仅 system transcript 和 assistant 尾部有专门处理。理解这些不变量可以解释很多“为什么不能继续”的错误。

## 上下文与 Session 的区别

```text
Session 文件：完整历史，可能包含被省略、被压缩、被编辑的记录
模型上下文：从当前分支投影出的、这一次实际发送的消息
```

一个常见错误是认为 Compaction 后历史消失了。实际上原始记录仍在文件中，只是投影改变。

同理，`context_edit` 不会删除原消息。它只是给未来请求加了一层视图。

## 调试上下文

排查“模型为什么不知道某事”时，按以下顺序：

1. 这个信息是否写进 Session？
2. 当前 leaf 是否在那条消息的分支上？
3. 是否被 `context_edit` 省略或替换？
4. 是否在最近 Compaction 的摘要范围内？
5. `buildSessionProjection()` 是否产出了它？
6. `convertToLlm()` 是否过滤了它？
7. 它是否因预算或截断没有发出？

不要只看 TUI 显示，因为界面可能展示完整历史，而模型只看到投影后的子集。

## 源码定位

```text
packages/coding-agent/src/core/session-manager.ts
  buildContextEntries
  buildSessionProjection
  buildSessionContext
packages/agent/src/agent-loop.ts
  transformContext
  convertToLlm
  normalizeContext
packages/coding-agent/src/core/agent-session.ts
  _refreshFinalizedContext
  _preparePromptAndToolLoadout
packages/coding-agent/docs/session-format.md
  Context Building
```

```bash
rg -n "buildContextEntries|buildSessionProjection|buildSessionContext|convertToLlm" packages/coding-agent/src packages/agent/src
```

## 自测

1. 为什么请求不能直接发送整棵 Session 树？
2. `context_edit` 与“删除历史”有什么区别？
3. 系统提示和工具声明如何在不改写旧记录的情况下更新？
4. 为什么裁剪不能只留下 assistant 的工具调用而丢掉 toolResult？
5. `transformContext` 和 `convertToLlm` 的职责边界是什么？
6. 调试“模型看不到某条消息”时，应检查哪几层？
7. Token 预算为什么要先留输出和余量？
8. 投影（projection）与请求快照（request snapshot）有什么不同？


### 参考答案

::: details 第 1 题 · 只投影当前分支
Session 是树，模型只应看到当前 leaf 到根的一条路径，而不是整棵树。别的分支仍保存在文件里、可以被切回，但这次请求不看它；全发过去既浪费 token，也会让模型引用用户已经放弃的对话。所以 `buildContextEntries()` 从 leaf 回溯到 root，再找路径上最新的 Compaction，用摘要替代更早的消息，只保留 `firstKeptEntryId` 起的内容。
:::

::: details 第 2 题 · 追加式编辑与真删除
`context_edit` 是追加式编辑：它不改原 entry，只在 `buildSessionProjection()` 阶段替换或省略目标内容。例如 `{"type":"context_edit","targetId":"assistant-123","replacement":null}` 只让未来请求看不到这条回复，原始 JSONL、UI 历史和计费记录仍然保留。真删除会丢历史，无法重放、无法解释账单，调试时也无法确认模型究竟看到过什么。
:::

::: details 第 3 题 · 可重放的 system 补丁
不改写旧的 system 消息，而是追加可重放的补丁：首次请求写完整的 `sections` 和 `toolsAdded`；工具变化时追加只含 `toolsAdded` / `toolsRemoved` 的 system 消息；提示词变化时用 `sections` 替换命名段，把某段设为 `null` 表示删除。重放所有 system 消息就得到当前的系统提示和工具集。这样历史写入后不用修改，也能解释“为什么上一轮可以调用 grep，这一轮不可以”。
:::

::: details 第 4 题 · 调用与结果的配对不变量
因为模型会看到“调用了某个工具，却不知道结果”，只能猜测或重复调用，上下文因此不合法。合法上下文要求每个 `toolResult` 都有对应 `toolCall`、`toolResult` 不早于发起它的 assistant、末尾不能是被截断的工具调用。所以裁剪不能从中间切断 assistant 与 toolResult 的配对；Pi 的 Compaction 对 cut point 有明确规则，例如不在 tool result 上切。
:::

::: details 第 5 题 · transformContext 与 convertToLlm
`transformContext` 在低层运行前处理 `AgentMessage`：按预算裁剪旧消息、注入外部检索结果、替换历史快照，失败时必须返回安全上下文，不能抛异常打断循环。`convertToLlm` 是每次 Provider 请求前的最后一道结构转换：过滤 `ui-note` 等自定义消息、把 `custom_message` 映射成标准 user 消息、去掉只供界面展示的字段。前者管“发什么”，后者管“怎么变成模型认识的四种角色”，都不该做网络请求或改变用户原意。
:::

::: details 第 6 题 · 七层排查顺序
按链路逐层查：1）信息是否写进 Session；2）当前 leaf 是否在那条消息的分支上；3）是否被 `context_edit` 省略或替换；4）是否落在最近 Compaction 的摘要范围内；5）`buildSessionProjection()` 是否产出了它；6）`convertToLlm()` 是否把它过滤掉；7）是否因 token 预算或截断没有发出。不要只看 TUI，界面可能显示完整历史，而模型只看到投影后的子集。
:::

::: details 第 7 题 · 输入和输出共享同一个窗口

上下文窗口限制的是“输入 + 输出”的总 token。如果把窗口全塞满历史，模型还没有空间生成回答，就会立刻触发 `length` 截断。

余量还用于缓冲 token 计数误差。因此裁剪时先减去 `maxTokens` 和安全边界，剩下的才是历史可用预算。

:::

::: details 第 8 题 · 中间产物 vs 最终载荷

投影是从 Session 树派生出来的一条线性历史：处理分支、Compaction 摘要、context_edit，但还没考虑这一次请求的具体预算。请求快照则是在投影基础上，加上 system、工具声明、当前输入，并按 token 预算裁剪后的最终对象。

调试“模型为什么没看到某条消息”时，要分两步查：投影里有没有它（分支/编辑/压缩层的问题），快照里有没有它（预算裁剪/convertToLlm 的问题）。

:::
## 练习

1. 给定 system、工具声明和 10 条历史，估算各自占用的 token。
2. 构造一个分支 Session，分别列出全树、当前分支和最终投影。
3. 用 `context_edit` 省略一条旧消息，确认原始 entry 仍然存在。
4. 写一个 `transformContext`，把旧工具结果替换成摘要，再比较请求大小。
5. 故意裁掉一个 assistant Tool Call 但保留 Tool Result，观察模型上下文为什么非法。

## 下一章

[第 46 章 Steering、Follow-up 与 settled](46-steering-followup-settle.md) 会解释运行中的消息如何排队、何时注入，以及为什么需要单独的 settled 边界。
