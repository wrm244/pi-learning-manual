---
title: "第 53 章 SessionManager 持久化"
description: "理解 Pi 如何把一段 Agent 会话保存成可恢复、可分支的 JSONL 树：Session header 与 entry 的字段；active branch 和 `leafId` 的含义；追加式树结构为什么不删除旧历史；…"
---

# 第 53 章 SessionManager 持久化

## 本章目标

理解 Pi 如何把一段 Agent 会话保存成可恢复、可分支的 JSONL 树：

- Session header 与 entry 的字段。
- active branch 和 `leafId` 的含义。
- 追加式树结构为什么不删除旧历史。
- `buildSessionProjection()` 与 `buildSessionContext()` 的区别。
- branching、fork、compaction、custom entry 如何写入。
- 为什么多个进程不能安全地同时写同一个 Session。

## 前置知识

- 读完第 22、25、47 章。
- 熟悉 JSONL、树结构和追加写入。
- 知道模型上下文不是文件的全部内容。

## 关键术语

| 术语 | 含义 |
|---|---|
| `SessionManager` | 负责创建、读取、追加、分支和投影 Session 的类 |
| header | Session 文件第一行的元数据，不是树节点 |
| `leafId` | 当前活动分支的末端 entry |
| projection | 从树和 leaf 计算出的模型可见内容 |
| fork | 从已有路径创建新的 Session 文件 |
| custom entry | 扩展保存的任意状态，默认不进入模型上下文 |

## 源码与文档

```text
packages/coding-agent/src/core/session-manager.ts
packages/coding-agent/docs/session-format.md
packages/coding-agent/docs/sessions.md
```

当前 Session 格式版本：

```ts
export const CURRENT_SESSION_VERSION = 3;
```

版本号不是装饰。读取旧文件时要根据 version 迁移；写入新文件时使用当前版本。

## Session 文件长什么样

JSONL 是一行一个 JSON 对象。第一行是 header：

```json
{"type":"session","version":3,"id":"uuid","timestamp":"2026-01-01T10:00:00.000Z","cwd":"/workspace/project"}
```

之后每行是一个 entry。示意：

```json
{"type":"message","id":"a1","parentId":null,"timestamp":"...","message":{"role":"user","content":"Read package.json","timestamp":1}}
{"type":"message","id":"b2","parentId":"a1","timestamp":"...","message":{"role":"assistant","content":[],"stopReason":"toolUse","..."}
{"type":"message","id":"c3","parentId":"b2","timestamp":"...","message":{"role":"toolResult","toolCallId":"call-1","toolName":"read","content":[],"isError":false,"timestamp":2}}
```

每个 entry 都有：

```ts
{
  type: string,
  id: string,
  parentId: string | null,
  timestamp: string
}
```

`parentId` 是树边。文件是追加的，但逻辑结构是树。

## Header

Header 记录：

- `type: "session"`。
- `version`。
- `id`。
- `timestamp`。
- `cwd`。
- 可选 `parentSession`。

`parentSession` 表示这个 Session 来自另一个 Session 的分支或 fork，便于追踪来源。

`id` 使用 UUIDv7。它包含时间排序特性，适合按创建时间列出 Session。

## Entry 类型

常见类型：

| 类型 | 作用 |
|---|---|
| `message` | 用户、Assistant、工具结果等消息 |
| `thinking_level_change` | 推理级别改变 |
| `model_change` | 模型改变 |
| `usage` | 用量记录 |
| `compaction` | 压缩摘要和保留边界 |
| `branch_summary` | 分支摘要 |
| `custom` | 扩展保存的状态，不进入模型上下文 |
| `custom_message` | 扩展消息，会进入模型上下文 |
| `context_edit` | 修改旧 entry 的模型上下文 |
| `label` | 用户或扩展给节点加标签 |
| `session_info` | 会话显示名称等元数据 |

不同类型读取时必须按 tagged union 处理，不能靠“有没有某个字段”猜类型。

### 存储账与投影账是两本账

| 视角 | 内容 | 谁在读 |
|---|---|---|
| 磁盘账 | Session 文件里全部 entry，包括旧分支与被压缩的历史 | `SessionManager`、调试工具 |
| 投影账 | 从当前 `leafId` 回溯到根得到的可见历史 | `buildSessionProjection()` |
| 请求账 | 投影再经 `context_edit`、compaction 等处理后发给模型 | `buildSessionContext()` |
| 内存账 | 一次 run 中不断追加的 `AgentMessage` | Agent Loop |

四本账可以同时不同：磁盘上有十条消息，投影只走当前分支的六条，请求里更早的三条被摘要替代，内存里正流式生成第十一条。混淆它们，就会误以为“压缩删了历史”或“分支丢了消息”。

## 追加式树

Session 不使用“删除中间消息再重写文件”的方式。所有变化都是追加：

```mermaid
flowchart TD
    User["user"] --> Assistant["assistant"]
    Assistant --> ResultA["toolResult A"]
    ResultA --> AssistantA["assistant"]
    Assistant --> ResultB["toolResult B"]
    ResultB --> AssistantB["assistant"]
```

当前 `leafId` 指向活动分支的最后节点。`branch(fromId)` 只移动 leaf，不删除另一个分支。

为什么这样做？

- 崩溃恢复更简单：已写入的行不会因为后续失败而被破坏。
- 分支成本低：只追加新路径。
- 审计能力更好：可以看到用户曾经从哪个节点重试。
- 压缩可以保留原始历史，只改变“模型下一次看到什么”。

代价：

- 文件会增长。
- 需要区分“存储历史”和“模型上下文”。
- 多进程并发追加不安全。

## 活动分支

`getBranch(fromId?)` 从 leaf 开始沿 `parentId` 回溯到 root，再反转，得到从早到晚的路径。

示意：

```mermaid
flowchart LR
    Root["root"] --> User["user"]
    User --> Assistant["assistant"]
    Assistant --> Result["toolResult"]
    Result --> Leaf["assistant<br/>current leaf"]
```

不在该路径上的节点不会进入当前上下文。

`resetLeaf()` 把 leaf 回到第一条消息之前，相当于在同一个 Session 文件中开始一条新分支，而不是创建新文件。

## Projection 与 Context

两个容易混淆的方法：

### `buildSessionProjection()`

生成“存储树到当前分支”的投影，处理：

- active branch。
- `context_edit`。
- compaction 的保留边界。
- 后续 entry 对模型上下文的影响。

它更接近 Session 的完整视图。

### `buildSessionContext()`

返回模型实际需要的 context：

```ts
{
  messages,
  thinkingLevel,
  model
}
```

它把 entry 转成标准消息，并应用压缩和上下文编辑。

不要把 projection 当成“界面历史”。UI 可能需要显示所有分支、原始工具事件和自定义状态；模型只应该看到当前分支中允许它看到的内容。

## custom 与 custom_message

扩展经常需要保存状态，例如：

- todo 列表。
- 缓存的外部 ID。
- 上次同步时间。

`custom` entry：

- 保存在 Session 中。
- 不转换成 LLM 消息。
- 适合机器状态。

`custom_message`：

- 也保存在 Session 中。
- 会转换成 user message 进入模型上下文。
- 适合“让模型知道的扩展注记”。

选择哪一个，取决于你希望模型看到它，还是只希望宿主恢复它。

## context_edit

`context_edit` 允许在不删除原始 entry 的前提下，改变旧 entry 在模型上下文中的内容：

- 替换文本。
- 省略某条消息。
- 调整工具结果的可读内容。

原始记录仍保留。这样既能审计真实历史，又能控制模型请求。

但 context_edit 不能伪造“工具真的执行成功”。它是上下文呈现层，不是事实层。

## compaction

Compaction entry 保存：

- 摘要。
- 从哪个 entry 开始保留。
- 压缩前的 token 估算。
- 压缩后的估算。
- 可选的 usage、details。

后续请求会：

- 使用摘要替代更早的消息。
- 保留 `firstKeptEntryId` 之后的消息。

原始消息不删除。这样用户可以查看详细历史，模型只接收摘要。

注意：compaction 不是“重新开始”。它必须保留足够近期上下文、工具状态和用户约束，否则模型可能忘记正在做的任务。

### custom 与 custom_message 怎么选

| Entry | 会不会进模型上下文 | 适合放什么 |
|---|---|---|
| `custom` | 不会，默认只对扩展和调试可见 | 游标、UI 状态、外部系统 ID |
| `custom_message` | 会，作为一条消息参与投影 | 需要让模型看见的注释或补充 |
| `context_edit` | 不增加消息，只把已有输出标记为省略 | 巨大的工具输出 |
| `compaction` | 用摘要替代更早历史 | 旧上下文的概括 |

经验法则：给机器看的状态用 `custom`，给模型看的文字用 `custom_message`。把状态塞进 `custom_message` 会无谓占用上下文；把模型需要的信息放进 `custom` 会导致它在下一次请求里“失忆”。

## 写入

Session 使用追加方式写入：

```ts
appendFileSync(...)
```

优点：

- 写入路径短。
- 单行追加通常原子性较好。
- 不需要维护完整文件结构。

缺点：

- 同步写入会阻塞事件循环。
- 多进程同时写可能交错。
- 文件损坏时需要逐行容错。

因此一个 Session 文件同一时间只应由一个 Pi 进程写入。桌面端用锁文件或单实例来避免共享写入。

## 读取

读取使用 `fs/promises` 和 `readline` 流式解析：

- 不把整个大文件一次性读进内存。
- 跳过损坏行并报告。
- 检查 header。
- 恢复 entry 树。
- 找到 leaf。

如果某一行损坏，不能静默当作正常数据。至少要给出 Session 路径和行号，让用户知道历史可能不完整。

## Entry ID

Entry ID 使用 8 位 `randomUUID()` 片段，并做碰撞检查。它不等于完整 UUID，因此：

- 足够短，便于显示。
- 在同一 Session 中检查唯一性。
- 不能当作全局数据库主键。

在代码和工具输出中引用 entry 时，使用 Session 内的 ID。

## 分支与 fork

### branch

`branch(fromId)` 把当前 leaf 移到某个旧节点。下一条消息会以它为 parent，形成新路径。

### createBranchedSession

`createBranchedSession(leafId)` 把指定路径复制到新 Session 文件，并建立父 Session 关系。它适合：

- 想把分支分享出去。
- 想创建独立的历史。
- 想避免在同一个文件中不断累积分支。

### fork

Pi 的高层 fork 操作会结合 Session 管理器、运行时和当前会话状态。概念上仍是“复制选定路径到新会话”，但还要重建模型、工具和扩展上下文。

## 并发边界

需要明确：

- `appendFileSync` 不等于跨进程事务。
- 两个进程同时写同一文件可能产生交错行。
- 读取时的 leaf 可能已过期。
- 分支操作应该由当前拥有 Session 的进程执行。

如果多个客户端需要共享会话，应该通过一个服务端串行化写入，而不是让每个客户端直接打开同一个 JSONL。

## 错误恢复

打开 Session 时可能遇到：

- 文件不存在。
- header 版本未知。
- 中间行 JSON 语法错误。
- parentId 指向不存在的 entry。
- leaf 丢失。

稳健策略：

- 版本高于当前程序：拒绝写入，提示升级。
- 单行损坏：跳过并记录。
- 树断裂：以可见方式修复或拒绝继续。
- 不要悄悄新建一个空 Session 覆盖原文件。

## 实验：读一个 Session

可以写一个小脚本，只读第一行和 entry 类型：

```js
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const path = process.argv[2];
if (!path) throw new Error("Usage: node inspect-session.js <session.jsonl>");

const lines = createInterface({
  input: createReadStream(path, "utf8"),
  crlfDelay: Infinity
});

let lineNumber = 0;
for await (const line of lines) {
  lineNumber++;
  if (!line.trim()) continue;
  try {
    const record = JSON.parse(line);
    console.log(lineNumber, record.type, record.id ?? record.version ?? "");
  } catch (error) {
    console.error(lineNumber, "invalid JSON", error.message);
  }
}
```

这个脚本只用于观察格式，不是 Session 解析器。真实解析还要验证字段、构建树和应用上下文规则。

## 源码阅读顺序

1. `CURRENT_SESSION_VERSION` 和 entry 接口。
2. `SessionManager.create/open/continueRecent/inMemory`。
3. `appendMessage/appendCustomEntry/appendCompaction`。
4. `getBranch/buildSessionProjection/buildSessionContext`。
5. `branch/resetLeaf/createBranchedSession`。
6. 读取和损坏行处理。

## 自测

1. Session 文件和模型上下文为什么不是同一个东西？
2. `custom` 和 `custom_message` 的区别是什么？
3. Compaction 会不会删除原始消息？
4. `branch()` 会不会创建新的 Session 文件？
5. 为什么两个 Pi 进程不能安全地同时写同一个 Session？
6. `buildSessionProjection()` 和 `buildSessionContext()` 的职责有什么不同？

7. 为什么 `fork` 会创建新文件，而 `branch()` 不会？
8. 一行 JSONL 损坏后，为什么通常只影响那一条 entry？

### 参考答案

::: details 第 1 题 · 存储历史与模型上下文
Session 文件是追加式存储树：header 加所有 entry，包含多个分支、`custom` 状态、被 `context_edit` 修改前的原文、被压缩的原始消息。它保存完整历史，会持续增长。

模型上下文是从当前 `leafId` 沿 `parentId` 回溯出的那条活动分支，再应用 `context_edit`、compaction 保留边界和 `custom_message` 后得到的消息。不在分支上的节点、`custom` entry 和压缩掉的原文都不进入请求，所以两者不能互相替代。
:::

::: details 第 2 题 · custom 与 custom_message
`custom` entry 保存在 Session 中，但不会转换成 LLM 消息，适合 todo 列表、外部 ID、上次同步时间这类机器状态。`custom_message` 也保存在 Session 中，但会转换成 user message 进入模型上下文，适合“让模型知道的扩展注记”。

选择标准就是：你希望模型看到它，还是只希望宿主在恢复时读回来。把该隐藏的状态写成 `custom_message` 会污染上下文；把需要模型遵守的注记写成 `custom`，模型根本看不到。
:::

::: details 第 3 题 · compaction 不删除原文
不会。Compaction 是一个新的 entry，保存摘要、从哪个 entry 开始保留（`firstKeptEntryId`）、压缩前后的 token 估算等。原始消息仍然留在文件里。

后续请求才用摘要替代更早的消息，并保留 `firstKeptEntryId` 之后的消息。所以用户仍能查看详细历史，模型只接收摘要。也正因如此，compaction 不是“重新开始”，摘要必须保留足够的近期上下文、工具状态和用户约束，否则模型会忘记正在做的任务。
:::

::: details 第 4 题 · branch 只移动 leaf
不会。`branch(fromId)` 只把当前 `leafId` 移到某个旧节点，下一条消息以它为 `parentId` 追加，从而在同一个文件里长出新路径；另一个分支的 entry 一条都不删。

真正创建新文件的是 `createBranchedSession(leafId)`：它把指定路径复制到新 Session，并通过 header 的 `parentSession` 建立来源关系，适合分享分支或避免单文件不断累积分支。高层 fork 还会重建模型、工具和扩展上下文。
:::

::: details 第 5 题 · 单文件单写者
因为 `appendFileSync` 只是单行追加，不是跨进程事务。两个进程同时写同一文件可能产生交错的行；读取方拿到的 `leafId` 也可能已经过期；分支操作更要求由当前拥有 Session 的进程执行。

一旦行交错，树结构和 JSON 解析都会损坏。因此一个 Session 文件同一时间只应由一个 Pi 进程写入：桌面端用锁文件或单实例避免共享写入，多客户端需要共享时应通过一个服务端串行化写入。
:::

::: details 第 6 题 · projection 与 context 的边界
`buildSessionProjection()` 从存储树和当前 leaf 生成“这个 Session 的投影”，处理 active branch、`context_edit`、compaction 保留边界，以及后续 entry 对模型上下文的影响，更接近完整视图。

`buildSessionContext()` 只返回模型实际需要的 `{ messages, thinkingLevel, model }`，把 entry 转成标准消息并应用压缩和上下文编辑。UI 可能需要所有分支、原始工具事件和 `custom` 状态；模型只应看到当前分支中允许它看到的内容，所以不能把 projection 直接当成请求上下文。
:::


::: details 第 7 题 · 一个是复制会话，一个是切换分支

`branch()` 只是在同一个 Session 文件里把 `leafId` 移到旧 entry，不写新文件；历史仍在原来的树上。

`fork` 则是把某条路径复制到一个全新的 Session 文件，适合“从这段对话派生一个独立会话”的场景：新会话可以独立演化，不干扰原文件。

:::

::: details 第 8 题 · 行与行没有语法依赖

JSONL 每行都是独立的 JSON 对象。解析器逐行处理：遇到坏行跳过或报错，其他行的边界仍然清晰。

这就是为什么追加式格式比“一个大 JSON 数组”更健壮：数组里一个逗号错误会让整份文件失效。代价是加载方必须自己决定如何处理坏行。

:::


## 练习

1. 用 `SessionManager` 创建内存 Session，追加用户和 assistant 消息，再打印 branch。
2. 读取一个磁盘 Session，找出 header 和第一条 entry 的字段差异。
3. 调用 `branch()` 后重新构建投影，确认旧分支没有被删除。
4. 写一个 `custom` entry，再写一个 `custom_message`，比较二者是否进入模型上下文。
5. 制造一条损坏 JSONL 行，观察加载逻辑是跳过、报错还是恢复。

## 下一章

第 54 章进入 `AgentSession`，看它如何把 SessionManager、Agent、工具、扩展、压缩和重试编排成一个长期会话。
