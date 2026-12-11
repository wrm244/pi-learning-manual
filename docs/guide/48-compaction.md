---
title: "第 48 章 Compaction 上下文压缩"
description: "理解 Compaction 解决什么问题，以及它不做什么：为什么会超过上下文窗口；什么时候触发自动或手动压缩；切点为什么不能落在 tool result 上；摘要如何替代旧消息；`overflow`、`threshold`、…"
---

# 第 48 章 Compaction 上下文压缩

## 本章目标

理解 Compaction 解决什么问题，以及它不做什么：

- 为什么会超过上下文窗口。
- 什么时候触发自动或手动压缩。
- 切点为什么不能落在 tool result 上。
- 摘要如何替代旧消息。
- `overflow`、`threshold`、`manual` 三种原因的区别。
- 失败、取消和 `context_edit` 的关系。

## 前置知识

- 读完第 45、47 章。
- 理解 token 预算和当前分支投影。
- 知道工具调用后必须保留对应的 toolResult。

## 关键术语

| 术语 | 含义 |
|---|---|
| 切点 | 旧历史与新保留历史的边界 |
| `firstKeptEntryId` | 压缩后第一条继续保留原文的 entry |
| 摘要 | 用一段新文本代表更早历史，供后续请求使用 |
| `threshold` | 达到上下文比例阈值后主动压缩 |
| `overflow` | Provider 报告超出上下文后被动恢复 |
| `manual` | 用户、RPC 或扩展显式请求的压缩 |

### 压缩像做读书笔记，不是销毁原书

| 概念 | 类比 | 在代码里 |
|---|---|---|
| 原始 entry | 原书 | Session 文件里一条不动 |
| 摘要 | 读书笔记 | `compaction` entry，概括更早历史 |
| 切点 | 笔记写到第几页 | `firstKeptEntryId` 之前的消息被概括 |
| 保留窗口 | 最近仍摊开的几页 | `keepRecentTokens` 控制 |

压缩解决的是**预算**问题，不是**记忆删除**问题：原始历史仍在，必要时仍可从文件里读到。摘要只是放进下一次请求的简化版本。

## 问题

Agent 的一次长任务可能有：

- 很多轮用户对话。
- 大量文件读取结果。
- 多次失败和重试。
- 工具输出和思考内容。

上下文窗口固定，历史不断增长。达到上限后，Provider 可能返回 overflow 错误，或者输出被提前截断。

最简单的“删掉最老消息”会丢关键目标、约束和未完成工作。Compaction 的做法是：

```mermaid
flowchart LR
    Old["旧历史"] --> Summary["结构化摘要"]
    Recent["最近一段原始消息"] --> Request["下一次模型请求"]
    Summary --> Request
```

## 原始历史仍然存在

这是全章最重要的句子：

```text
Compaction 不删除 Session 文件里的原始记录
它只改变下一次模型请求看到什么
```

因此压缩后：

- 原始 JSONL 仍可审计。
- UI 仍可展示完整历史。
- 计费统计仍保留。
- 扩展仍可搜索被摘要的旧内容。
- 模型请求使用较短的投影。

## 三种触发原因

Pi 的事件类型：

```ts
reason: "manual" | "threshold" | "overflow"
```

### `manual`

用户运行 `/compact`，或 RPC/扩展主动请求。可以附带聚焦指令，例如：

```text
/compact 重点保留数据库迁移和安全约束
```

### `threshold`

投影上下文的估算 Token 超过阈值：

```text
contextTokens > contextWindow - reserveTokens
```

默认 `reserveTokens = 16384`，可在全局或项目设置中调整。

它只决定什么时候开始，不表示请求已经一定失败。阈值压缩通常发生在：

- 工具完成并追加结果后、下一次 assistant 请求前。
- 新用户 prompt 前。
- 低层 run 结束后做最终检查。

### `overflow`

Provider 返回上下文溢出错误，或出现可恢复的提前 `stopReason: "length"`。这时最多尝试一次 compact-and-retry。

区别：

```mermaid
flowchart TD
    Trigger{"触发原因"} --> Threshold["threshold<br/>提前预防"]
    Trigger --> Overflow["overflow<br/>请求失败或被截断"]
    Threshold --> Keep["当前回复已完成<br/>不重试该回复"]
    Overflow --> Retry["压缩成功后重新发起"]
```

不是所有 `length` 都自动压缩。若截断响应带工具调用，Pi 会保留这些调用的 synthetic failed tool results，走普通工具/队列调度。

## 默认设置

源码默认：

```ts
reserveTokens: 16384
keepRecentTokens: 20000
```

含义：

- `reserveTokens`：给输出和波动留出的保护带。
- `keepRecentTokens`：压缩时尽量保留最近多少 Token 的原文。

设置可以在：

```text
~/.pi/agent/settings.json
<project-dir>/.pi/settings.json
```

调整。不要把它们理解为精确的模型限制，它们只是 Pi 的策略参数。

## 找切点

压缩从最新消息向前走，累计估算 Token，直到至少保留 `keepRecentTokens`。切点必须合法：

```text
可以切在 user
可以切在 assistant
可以切在 bash execution
可以切在 custom_message / branch_summary
不能切在 toolResult
```

为什么不能切在 toolResult？因为结果要跟发起它的工具调用成组。只保留结果会失去调用上下文，只保留调用会导致模型追问一个已有答案的工具。

在 assistant 消息上切时，如果它有工具调用，其后续 toolResult 应随保留区一起留下。实现会向前/向后调整边界，保证结构完整。

## 一个切点例子

```mermaid
flowchart LR
    E1["1 user"] --> E2["2 assistant"]
    E2 --> E3["3 toolResult"]
    E3 --> E4["4 user"]
    E4 --> E5["5 assistant"]
    E5 --> E6["6 toolResult"]
    E1 -.-> Summarize["摘要 1, 2, 3"]
    E2 -.-> Summarize
    E3 -.-> Summarize
    E4 -.-> Keep["firstKeptEntryId = entry 4<br/>保留 4, 5, 6"]
```

摘要 entry 追加在文件末尾，但它逻辑上代表旧范围。`firstKeptEntryId` 指向开始保留的第一条 entry。

构建上下文：

```mermaid
flowchart TD
    System["system"] --> Summary["compaction summary"]
    Summary --> Kept["entry 4, 5, 6 ..."]
```

## 连续压缩

第二次压缩不能只看“上一次 compaction 之后新增的内容”。上一次保留的原文也可能需要再次被压缩。

Pi 的规则大致是：

```mermaid
flowchart TD
    Previous["上一次 compaction"] --> Kept["firstKeptEntryId"]
    Kept --> Collect["收集保留原文与新增内容"]
    Collect --> Next["生成下一次 compaction"]
    Wrong["不能从 compaction entry 之后直接开始"] -.-> Collect
```

这样先前保留下来的消息会被纳入下一次摘要，不会在第二次压缩时无故跳过。

如果该 kept entry 在当前路径找不到，回退到上一个 compaction 后的下一条可用 entry。

retain-none 压缩会把自身 ID 写入 `firstKeptEntryId`，表示没有旧原文保留；下一次压缩从它之后开始。

### 摘要模板速记：五个必填区

一份可用的压缩摘要至少包含：

1. **Goal**：用户到底想做什么。
2. **Constraints & Preferences**：不能破的规则与偏好。
3. **Progress**：Done / In Progress / Blocked 三段，说明做到哪、卡在哪。
4. **Key Decisions**：已定的技术选择与理由，避免模型反复推翻。
5. **Next Steps**：下一步具体动作，让新上下文能无缝接手。

再加 **Critical Context**：文件路径、标识符、错误原文等必须逐字保留的细节。摘要是有损的，精确信息要靠原始文件或工具重新读取。

## 摘要包含什么

默认结构：

```markdown
## Goal
用户目标

## Constraints & Preferences
- 约束与偏好

## Progress
### Done
- [x] 已完成

### In Progress
- [ ] 进行中

### Blocked
- 阻塞

## Key Decisions
- 决策和理由

## Next Steps
1. 下一步

## Critical Context
- 继续工作所需信息

<read-files>
...
</read-files>

<modified-files>
...
</modified-files>
```

这套格式不是让摘要“看起来整齐”，而是保证模型能继续执行：目标、约束、进度、决定、下一步和关键上下文都不能少。

摘要由 LLM 生成，因此会消耗模型调用和 Token，并记录 `usage`。

## `CompactionEntry`

```ts
interface CompactionEntry {
  type: "compaction";
  id: string;
  parentId: string | null;
  timestamp: string;
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  usage?: Usage;
  fromHook?: boolean;
  details?: unknown;
}
```

- `tokensBefore` 是压缩前实际/估算上下文大小。
- `firstKeptEntryId` 决定哪些原文继续保留。
- `usage` 让会话成本包含摘要调用。
- `details` 供默认实现或扩展保存结构化数据。
- `fromHook` 表示摘要来自扩展，扩展自己负责 `details` 格式。

## 拆分超长 user span

通常切点落在用户消息边界：一个 user 消息及它引发的 assistant/toolResult 过程是一段完整工作。

但如果单个 user span 本身就超过 `keepRecentTokens`，切点可能落在该 span 中间的 assistant 消息：

```text
user A
assistant
toolResult
assistant     ← 切点
toolResult
assistant
```

这不是简单把前半段丢掉。Pi 会生成两份摘要再合并：

1. 更早历史的摘要（如果有）。
2. 当前 user span 前缀的摘要。

这样用户最初目标仍然保留，最近后半段仍可原文看到。

## 摘要序列化

发送给摘要模型的不是原始二进制或完整工具数据，而是序列化后的对话。默认会限制工具结果长度（文档说明单条可截断到约 2000 字符），避免摘要请求再次溢出。

这与“原始 Session 不删”不矛盾：摘要输入可以截断，原始记录仍然完整。

## 扩展拦截

`session_before_compact` 事件可以让扩展：

- 取消本次压缩。
- 提供自己的压缩结果。

如果扩展提供摘要，要自己保证结构能支持后续工作，并正确设置 `firstKeptEntryId`、usage 和 details。

不要在没有明确策略时取消自动压缩。取消 overflow 恢复可能导致下一次请求继续失败。

## Overflow 恢复顺序

关键顺序：

```mermaid
sequenceDiagram
    participant L as Agent Loop
    participant S as Session
    participant E as Extension
    participant C as Compaction
    L->>S: 保存失败的 assistant 消息
    L->>L: turn_end
    L->>L: agent_end
    L->>S: 追加 context_edit，省略失败尝试
    L->>E: session_before_compact
    E-->>C: 允许或提供结果
    C->>S: 成功后追加 compaction
    C->>L: 作为新的 run 重试
```

为什么保留失败 assistant 再省略投影？

- 原始历史可审计。
- `turn_end` 和 `agent_end` 观察者看到真实发生的事。
- 下一次模型请求不被失败尝试污染。

如果恢复压缩失败或被取消：

```mermaid
flowchart TD
    Fail["恢复压缩失败或被取消"] --> Omission["保留 context_edit 的 omission"]
    Omission --> NoCompact["不追加 compaction"]
    NoCompact --> NoRetry["不自动内部重试"]
    NoRetry --> User["由 steering / follow-up / 用户操作决定后续"]
```

之后是否继续由普通 steering、follow-up 和用户操作决定。

## 失败与取消

可能失败的地方：

- 摘要模型请求失败。
- 摘要输出格式不完整。
- 预算不足。
- 扩展取消。
- 用户 abort。

UI 应该明确显示：

```text
正在压缩
压缩成功 / 失败 / 取消
当前上下文是否已修复
```

不要静默把压缩失败当作“模型没有回答”。

## 压缩的边界

Compaction 不适合：

- 代替业务数据库。
- 代替精确搜索。
- 修复有 bug 的工具。
- 保证所有旧细节永不丢失。

摘要是有损的。需要精确信息时，应让工具重新读取源文件或查询数据库，而不是依赖模型“记得摘要里写过”。

## 一个本地摘要器

不调用 LLM，也可以练习“摘要 + 保留窗口”的结构：

```js
function compact(messages, keep = 3) {
  if (messages.length <= keep) return { summary: "", kept: messages };

  const cut = messages.length - keep;
  const old = messages.slice(0, cut);
  const kept = messages.slice(cut);
  const summary = old.map((message) => {
    const content = typeof message.content === "string"
      ? message.content
      : JSON.stringify(message.content);
    return `${message.role}: ${content.slice(0, 80)}`;
  }).join("\n");

  return { summary, kept };
}

const messages = [
  { role: "user", content: "目标：修复登录" },
  { role: "assistant", content: "先读 auth.ts" },
  { role: "toolResult", content: "文件内容……" },
  { role: "assistant", content: "发现问题在 token 校验" },
  { role: "user", content: "继续修" }
];

console.log(compact(messages));
```

真实实现不会只截前 80 字符，也不会把 toolResult 与调用拆开。这个练习只帮助你理解“摘要旧段 + 原文保留最近段”。

## 源码定位

```text
packages/coding-agent/src/core/compaction/compaction.ts
  DEFAULT_COMPACTION_SETTINGS
  shouldCompact
  findCutPoint
  prepareCompaction
  compact
  generateSummary
packages/coding-agent/src/core/compaction/branch-summarization.ts
packages/coding-agent/src/core/compaction/utils.ts
packages/coding-agent/src/core/session-manager.ts
  CompactionEntry
packages/coding-agent/docs/compaction.md
```

```bash
rg -n "DEFAULT_COMPACTION_SETTINGS|keepRecentTokens|findCutPoint|firstKeptEntryId" packages/coding-agent/src/core/compaction
```

## 自测

1. Compaction 会不会删除原始 Session entry？
2. `threshold` 和 `overflow` 压缩的关键区别是什么？
3. 为什么不能把切点放在 toolResult？
4. 连续压缩为什么从上一次 kept boundary 开始？
5. `reserveTokens` 和 `keepRecentTokens` 各控制什么？
6. overflow 恢复失败后，`context_edit` omission 会怎样？
7. 为什么摘要不能代替精确文件读取？
8. overflow 恢复失败后，为什么不能简单重试同一请求？
9. 摘要里为什么要保留 Blocked 和 Key Decisions？



### 参考答案

::: details 第 1 题 · 原始记录不会被删除
不会。Compaction 只往 Session 文件末尾追加一条 `compaction` entry（含 `summary`、`firstKeptEntryId`、`tokensBefore` 等），改变的是**下一次模型请求看到的投影**，不是文件本身。

因此压缩后原始 JSONL 仍可审计，UI 仍能展示完整历史，计费统计仍保留，扩展仍可搜索被摘要的旧内容；只有发给 Provider 的上下文变短。这也是“Session 与模型上下文分离”的直接体现。
:::

::: details 第 2 题 · 预防与恢复
- `threshold`：投影上下文的估算 Token 超过 `contextWindow - reserveTokens` 时主动压缩，属于**提前预防**。通常发生在工具结果追加后、下一次请求前，当前回复已经完成，不需要重试该回复。
- `overflow`：Provider 已经返回上下文溢出错误，或出现可恢复的 `stopReason: "length"`，属于**请求失败后的恢复**。压缩成功后会重新发起请求，最多尝试一次 compact-and-retry。

前者避免失败，后者补救失败；把 overflow 当普通重试去原样重发，只会再次溢出。
:::

::: details 第 3 题 · 不能切在 toolResult
工具结果必须和发起它的 tool call 成组出现。切在 toolResult 上会产生两种坏结构：只保留结果，模型不知道它对应哪个调用；只保留调用，模型会以为工具还没执行，转而追问一个其实已有答案的工具。

合法切点是 user、assistant、bash execution、`custom_message` / `branch_summary`。在带工具调用的 assistant 上切时，其后续 toolResult 要随保留区一起留下，实现会向前或向后调整边界来保证结构完整。
:::

::: details 第 4 题 · 从上次 kept boundary 继续
第二次压缩不能只看“上一次 compaction entry 之后新增的内容”，因为上一次保留下来的原文本身也可能再次超预算。若直接从 compaction entry 之后开始，先前保留的那段消息会在第二次压缩时被无故跳过，信息突然丢失。

Pi 的做法是从上一次的 `firstKeptEntryId` 开始收集“保留原文 + 新增内容”再生成摘要。若该 kept entry 在当前路径找不到，回退到上一个 compaction 后的下一条可用 entry；retain-none 压缩则把自身 ID 写入 `firstKeptEntryId`，表示没有旧原文可保留。
:::

::: details 第 5 题 · 两个预算参数
- `reserveTokens`（默认 16384）：给模型输出和 token 估算波动留出的保护带。阈值判断用的是 `contextTokens > contextWindow - reserveTokens`，所以它决定**什么时候开始压缩**。
- `keepRecentTokens`（默认 20000）：压缩时从最新消息向前累计，尽量保留多少 Token 的原文，它决定**切点落在哪里**。

两者都是 Pi 的策略参数，不是模型的精确限制；可在 `~/.pi/agent/settings.json` 或项目 `.pi/settings.json` 调整。
:::

::: details 第 6 题 · 失败后的 omission
overflow 恢复的顺序是：先保存失败的 assistant 消息，走完 `turn_end` 和 `agent_end`，再追加一条 `context_edit` 从投影中省略这次失败尝试，然后才请求 `session_before_compact`。如果压缩失败或被取消：

- `context_edit` 的 omission **保留**，失败回复仍然不会污染下一次请求；
- 不追加 `compaction`；
- 不做自动内部重试，后续由 steering、follow-up 或用户操作决定。

原始失败消息仍在文件里，审计和事件观察者能看到真实发生的事。
:::

::: details 第 7 题 · 摘要是有损的
摘要由 LLM 生成，只保留目标、约束、进度、决策、下一步等结构，细节会被压缩甚至丢失。需要精确内容时，正确做法是让工具重新读取源文件或查询数据库，而不是依赖模型“记得摘要里写过”。

Compaction 也不能代替业务数据库、精确搜索，或掩盖有 bug 的工具。把它当成“让上下文继续够用”的手段，而不是“永久保存所有旧细节”的机制；需要可检索的原始信息，Session 文件和外部存储才是来源。
:::

::: details 第 8 题 · 失败的根源是上下文太大

overflow 的根因是当前上下文超出窗口。原样重试会发送同样大的请求，再次失败，只会浪费时间和 token。

必须先缩小上下文：用压缩摘要替换更早历史、用 `context_edit` 省略大工具输出，必要时降低 `maxTokens`。只有改变了请求大小，重试才有意义。

:::

::: details 第 9 题 · 这两段最容易被“重新发明”丢掉

Blocked 记录了之前的失败原因，不保留的话模型会重复踩同一个坑；Key Decisions 记录了已经拍板的选择，不保留的话模型可能重新讨论、推翻先前结论。

摘要的目标不是“把话说短”，而是“让接手者继续往前走”。进度类字段正是为了实现这个目标。

:::
## 练习

1. 用 20 条消息构造一次压缩，标出保留消息和摘要覆盖范围。
2. 把切点放在 toolResult 前后各试一次，解释为什么其中一个非法。
3. 给 `threshold` 压缩和 `overflow` 压缩分别写一个触发场景。
4. 模拟压缩失败和取消，检查原始 entry 是否仍然可读。
5. 设计一个摘要模板，必须包含目标、约束、进度、决策和下一步。

## 下一章

[第 49 章 重试、恢复与幂等](49-retry-recovery.md) 会解释哪些错误可以重试、重试时如何避免重复副作用，以及“恢复”与“重新开始”的边界。
