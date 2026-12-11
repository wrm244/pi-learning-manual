---
title: "第 47 章 Session 树与分支"
description: "理解 Pi 的 Session 不是“聊天记录数组”，而是一棵可追加、可分支的树：JSONL 文件和 header 的结构；`id` / `parentId` 如何形成树；`leafId` 如何决定当前分支；消息、模型切换、压缩、…"
---

# 第 47 章 Session 树与分支

## 本章目标

理解 Pi 的 Session 不是“聊天记录数组”，而是一棵可追加、可分支的树：

- JSONL 文件和 header 的结构。
- `id` / `parentId` 如何形成树。
- `leafId` 如何决定当前分支。
- 消息、模型切换、压缩、扩展状态分别是什么 entry。
- 为什么 `branch()` 不删除历史。
- 如何从树重建模型上下文。

## 前置知识

- 读完第 13、22、25、40 章。
- 理解 JSONL 的行边界和追加写入。
- 知道当前分支决定模型看到的历史。

## 关键术语

| 术语 | 含义 |
|---|---|
| Session | 一次可恢复对话的完整文件和元数据 |
| entry | Session 中的一条追加记录，可以是消息、模型切换、压缩或扩展状态 |
| root | 没有 `parentId` 的起始 entry |
| leaf | 当前活动分支的末端 entry |
| branch | 从根到某个 leaf 的一条路径，或切换到另一条路径的动作 |
| projection | 从完整树和当前 leaf 计算出的模型可见上下文 |

### 把 Session 想成带书签的族谱

| 概念 | 类比 | 作用 |
|---|---|---|
| Header | 族谱封面的姓氏 | 版本、创建信息等元数据，不是节点 |
| Entry | 族谱里的一页记录 | 消息、用量、模型切换、压缩等事件 |
| `id` / `parentId` | 这一页的编号与上一页编号 | 把散落的记录连成树 |
| `leafId` | 书签夹在树上当前这一页 | 决定“现在走的是哪条分支” |
| `branch()` | 把书签移到旧页 | 不撕掉任何页，只换当前路径 |

这个模型解释了很多行为：回到旧消息重新提问时，旧分支仍完整保留；新消息会挂在那条旧路径上，长出新枝条。

## 文件在什么位置

默认目录类似：

```text
~/.pi/agent/sessions/--<path>--/<timestamp>_<session-id>.jsonl
```

`<path>` 是工作目录的一种安全编码：去掉开头分隔符，把 `/`、`\`、`:` 等替换为 `-`。不同平台都不能让路径字符破坏文件名。

每个 Session 一个文件。SDK 也可以使用内存 Session 或自定义路径。

## JSONL 是什么

JSON Lines：每行是一个完整 JSON 对象，以换行分隔。

```text
{"type":"session","version":3,...}
{"type":"message","id":"a1b2c3d4",...}
{"type":"message","id":"e5f6g7h8",...}
```

优点：

- 追加一条记录不需要重写整个文件。
- 流式读取方便。
- 单行损坏不会影响其他行，但加载器仍需明确错误策略。
- 兼容 `tail`、日志工具和简单脚本。

缺点：

- 不能随机更新一条记录。
- 文件会增长。
- 必须维护 schema 版本和迁移。

Pi 用“追加”换取可审计和可恢复，而不是频繁原地修改 JSON。

## Header

第一行是 Session Header：

```ts
{
  type: "session",
  version: 3,
  id: string,
  timestamp: string,
  cwd: string,
  parentSession?: string
}
```

- `version`：当前源码常量 `CURRENT_SESSION_VERSION = 3`。
- `id`：Session 标识，使用 UUIDv7。
- `timestamp`：ISO 8601 字符串。
- `cwd`：创建时的工作目录。
- `parentSession`：fork 或 clone 时指向原 Session 文件。

Header 不是树节点，没有 `id`/`parentId` 的 entry 语义。

## Entry 基础字段

除 Header 外，每条记录都有：

```ts
{
  type: string;
  id: string;
  parentId: string | null;
  timestamp: string;
}
```

`parentId: null` 表示根。通常第一个对话 entry 是根，但导航 API 也可以产生多个根。

Entry ID 通常是 8 位随机十六进制片段，并做碰撞检查；必要时可能退回完整 UUID。不要假设 ID 一定恰好 8 位，应以“唯一字符串”对待。

## Entry 类型

当前主要类型：

```text
message
thinking_level_change
model_change
usage
compaction
branch_summary
custom
custom_message
context_edit
label
session_info
```

### `message`

保存一条 `AgentMessage`。可以是：

```text
system
user
assistant
toolResult
custom
```

注意 entry 时间戳是 ISO 字符串，消息内部 `timestamp` 通常是 Unix 毫秒。这是两个不同层次的时间。

### `model_change`

记录用户切换模型：

```json
{
  "type": "model_change",
  "provider": "openai",
  "modelId": "gpt-4o"
}
```

它不直接改变之前的 assistant 消息。每条 assistant 消息仍记录生成它的模型。

### `thinking_level_change`

记录推理等级变化。后续请求使用当前等级，但历史消息保留原等级。

### `usage`

保存不属于普通 message 的用量，例如扩展的操作。unknown `kind` 应视为普通 usage，而不是拒绝加载。

### `compaction`

保存摘要和 `firstKeptEntryId`。它不删除旧 entry，而是在后续上下文构建时替代旧范围。

### `branch_summary`

切换分支时，对被放弃路径做摘要，并挂在新分支的导航点。`fromId` 指向离开的旧 leaf。

### `custom`

扩展持久化状态。**不参与 LLM 上下文**。适合保存扩展自己的计数器、配置或 UI 状态。

### `custom_message`

扩展注入的消息。**参与 LLM 上下文**，在构建时转换为 user 语义。`display` 决定是否在 TUI 中显示。

两者容易混：

```text
custom         扩展数据，模型看不到
custom_message 注入上下文，模型看得到
```

### `context_edit`

追加式修改某条较早 entry 在模型上下文中的表现。`replacement: null` 表示省略；非空表示替换内容。原始 entry 不变。

### `label`

给某个 entry 加人类可读书签，例如 `checkpoint-1`。清除时把 `label` 设为 `undefined`/删除对应记录语义。

### `session_info`

Session 级元数据，例如名称。它不改变模型输入。

## 树结构示例

```mermaid
flowchart TD
    Root["user: 开始"] --> Assistant["assistant: 好的"]
    Assistant --> UserA["user: 方案 A"]
    UserA --> ResultA["assistant: A 的结果<br/>旧 leaf"]
    Assistant --> UserB["user: 方案 B"]
    UserB --> ResultB["assistant: B 的结果<br/>当前 leaf"]
```

JSONL 中的写入顺序可能是：

```text
user 开始
assistant 好的
user 方案 A
assistant A 的结果
user 方案 B
assistant B 的结果
```

当前 `leafId` 指向 B 的结果。虽然 A 分支在文件中间，它不属于当前路径。

## `branch()` 为什么不是删除

假设当前在 B，想回到“方案 A”之后继续问：

```ts
sessionManager.branch("assistant-A-id");
```

这只把 leaf 指针移动到 A 结果。之后新增的 entry 的 `parentId` 指向 A 结果。B 分支仍然在文件中。

```mermaid
flowchart TD
    Root["旧 root"] --> A["A"]
    Root --> B["B<br/>仍保留在文件中"]
    A --> New["new question"]
```

这给 Agent 开发带来重要能力：

- 从同一检查点尝试不同工具策略。
- 比较两个模型回复。
- 不丢失失败实验。
- 之后仍能切回任一分支。

它也意味着“Session 文件长度”不等于“当前上下文长度”。

## `resetLeaf()` 与多个根

`resetLeaf()` 可以回到第一条消息之前。之后追加的 entry 可能以 `parentId: null` 成为另一个根。

所以 Session 文件不保证只有一棵单根树。加载器必须能处理多个根和孤立分支。UI 需要显示 root 选择或树结构，而不是假设一条线。

## `createBranchedSession()`

把指定路径复制到一个新 Session 文件，适合 fork：

```text
原文件：完整树
新文件：某条分支路径 + parentSession 指向原文件
```

它不是简单复制整个文件，而是选取目标分支，写入新 header 和路径上的 entry。这样新 Session 可以独立增长，又保留来源关系。

## 从叶到根构建上下文

上下文构建步骤：

```mermaid
flowchart TD
    Leaf["从 leaf 开始"] --> Up["沿 parentId 向上走到 root"]
    Up --> Reverse["反转成从旧到新的顺序"]
    Reverse --> Compact["找路径上最新 compaction"]
    Compact --> Keep["保留摘要 + firstKeptEntryId 之后的内容"]
    Keep --> Edit["应用 context_edit"]
    Edit --> Messages["得到模型消息"]
```

为什么先向上再反转？因为存储中每个节点只知道父节点，没有子节点数组。从 leaf 回溯是自然方向；模型需要时间正序。

## 处理 Compaction

路径上可能不止一个 compaction。构建时以最新的为准：

```text
compaction 1：摘要旧范围 A
compaction 2：在后续对话中再次压缩
```

第二次压缩的输入应考虑前一次保留过的内容，不能简单从第二次的位置开始丢掉本该保留的段落。Pi 的实现会从上一个 kept boundary 继续，避免重复压缩导致信息突然丢失。

如果 `firstKeptEntryId` 在路径中找不到，实现有回退策略，但加载/编辑工具应尽量保持引用有效。

## 处理 `context_edit`

选择路径后，对每个 target 找最新有效 edit：

```mermaid
flowchart LR
    Original["原 assistant 内容"] --> Edit["context_edit<br/>replacement: 只保留决定"]
    Edit --> Projection["投影消息内容变成决定<br/>角色和 metadata 按规则保留"]
```

如果多个 edit 指向同一 target，当前分支上最新的一条生效。切换回 edit 之前的分支，原内容重新出现。

字符串替换 assistant/toolResult 时，会规范化为一个 text block，因为这些角色的 `content` 必须是数组。

## 读取为什么用流

Session 可能很大。加载器使用 `fs/promises` 和 `readline` 逐行读取，而不是一次 `readFile` 成巨型字符串。

Header 读取还有自己的缓冲区与最大扫描限制，防止首行异常巨大导致内存问题。读取时要区分：

- Header 格式错误。
- 某行 JSON 损坏。
- version 过旧需要迁移。
- 引用的 parent 不存在。

好的加载器会给出带行号或 entry ID 的错误，而不是只说“JSON 解析失败”。

## 写入为什么是同步追加

Pi 在 SessionManager 中使用 `appendFileSync` 一类同步追加。原因是写入顺序和事件顺序必须稳定：一条消息完成后，应该在下一条写入前尽快落盘。

同步并不等于每次 fsync。它保证进程内写入调用按顺序完成，但操作系统缓存、断电和文件系统仍可能影响极端持久性。需要更强持久保证时，要明确 fsync 和事务边界。

这也是为什么不要多个进程同时写同一个 Session 文件。追加本身不是跨进程锁。

### JSONL 为什么适合追加式 Session

JSONL 是一行一个 JSON 对象。追加一条记录只需在文件末尾写一行，不需要重写整个文件，也不需要解析旧内容——这对频繁写入的会话日志非常合适。

读的时候用流逐行解析，即使某一行损坏，也只丢那一条 entry，其他行仍可读；这就是“追加式格式”的容错优势。

但追加不等于跨进程安全：两个进程同时打开文件追加，可能写出交错、重复的行。Session 写入必须由单个进程串行化，或用文件锁/独立服务来保证顺序。

## 版本迁移

当前 version 3 把旧的 `hookMessage` 角色统一为 `custom`。加载旧 Session 时可能自动迁移。

迁移原则：

- 保留原始可恢复信息。
- 不把未知 entry 当不存在而静默丢弃。
- 使用明确版本号。
- 写入新结构前验证。
- 让旧版本具备清楚错误，而不是产生半解析状态。

## 安全与隐私

Session 可能包含：

- 用户输入。
- 文件内容。
- 命令输出。
- 工具参数。
- 模型思考。
- 成本和模型信息。

因此 Session 目录应按敏感数据保护。不要上传到不受控的日志系统，不要把完整 Session 贴进 issue。分享前应删除密钥、绝对路径和私有代码。

`custom` 也不等于安全保险箱，它仍然是可读文件。

## 一个本地树遍历练习

```js
const entries = [
  { id: "u1", parentId: null, text: "开始" },
  { id: "a1", parentId: "u1", text: "好的" },
  { id: "u2", parentId: "a1", text: "方案 A" },
  { id: "a2", parentId: "u2", text: "A 结果" },
  { id: "u3", parentId: "a1", text: "方案 B" },
  { id: "a3", parentId: "u3", text: "B 结果" }
];

function pathToLeaf(entries, leafId) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path = [];
  let current = byId.get(leafId);

  while (current) {
    path.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }

  return path.reverse();
}

console.log(pathToLeaf(entries, "a3").map((entry) => entry.text));
```

输出是 B 分支路径。改成 `a2` 得到 A 分支。这个练习说明 leaf 决定可见历史，而文件仍保留两者。

## 源码定位

```text
packages/coding-agent/src/core/session-manager.ts
  CURRENT_SESSION_VERSION
  SessionHeader
  SessionEntryBase
  SessionEntry
  SessionManager
  buildContextEntries
  buildSessionProjection
  buildSessionContext
packages/coding-agent/docs/session-format.md
packages/coding-agent/docs/sessions.md
```

```bash
rg -n "CURRENT_SESSION_VERSION|interface SessionHeader|type SessionEntry|buildSessionProjection" packages/coding-agent/src/core/session-manager.ts
```

## 自测

1. 为什么 JSONL 适合追加式 Session，而不适合频繁原地修改？
2. Header 为什么不是树节点？
3. `custom` 和 `custom_message` 分别是否参与模型上下文？
4. `branch()` 为什么不会删除旧分支？
5. 为什么当前 leaf 决定模型看到的历史？
6. Compaction 和 `context_edit` 都不修改原始记录，它们的区别是什么？
7. 为什么多个进程不能安全地同时追加同一个 Session？
8. JSONL 里某一行损坏时，为什么其他消息通常还能读？
9. Session 为什么要记录 `model_change` 和 `usage` 这类非消息 entry？



### 参考答案

::: details 第 1 题 · 追加写与随机更新
Session 的写入模式是“只追加”：一条消息、一次模型切换或一次压缩完成后，就在文件末尾加一行，不需要读回并重写整个文件。JSONL 每行是完整 JSON，天然支持这种写法和流式逐行读取，单行损坏也不会波及其他行，还能直接用 `tail` 等工具检查。

代价是不能随机更新某一条记录、文件会持续增长，并且必须维护 schema 版本与迁移。Pi 用这个代价换取可审计、可恢复和稳定的写入顺序，而不是频繁原地修改 JSON。
:::

::: details 第 2 题 · Header 不在树里
Header 是第一行 `{"type":"session",...}`，只包含 Session 级元数据：`version`、`id`、`timestamp`、`cwd` 和可选的 `parentSession`。它没有 entry 的 `id` / `parentId` 字段，也不作为某个节点的父或子参与遍历。

树结构完全由 Header 之后的 entry 通过 `parentId` 建立，`parentId: null` 才是根。若把 Header 当节点，上下文构建和 leaf 回溯都会多出一个无法对应消息的假节点。
:::

::: details 第 3 题 · 两种 custom 的可见性
- `custom`：扩展的持久化状态，例如计数器、配置或 UI 状态。**不参与 LLM 上下文**，构建请求时会被丢弃。
- `custom_message`：扩展注入的消息。**参与 LLM 上下文**，构建时转换为 user 语义；它的 `display` 字段只决定是否在 TUI 中显示。

区分方法看用途：需要模型“知道”的内容写 `custom_message`，只是扩展自己“记住”的内容写 `custom`。把前者写成后者，模型就看不到；把后者写成前者，会白白占用上下文。
:::

::: details 第 4 题 · `branch()` 只移动指针
`branch("assistant-A-id")` 不删除任何 entry，它只把当前 `leafId` 指向 A 结果。此后新增 entry 的 `parentId` 指向 A，B 分支的记录仍原样留在文件里，只是不在当前路径上。

这样做保留了从同一检查点尝试不同工具策略、比较两个模型回复、不丢失失败实验的能力，之后还能切回任一分支。它也意味着 Session 文件长度不等于当前上下文长度：文件里有整棵树，模型只看到 leaf 回溯出的那条路径。
:::

::: details 第 5 题 · leaf 决定可见历史
上下文构建从当前 leaf 开始，沿 `parentId` 一路向上走到 root，再反转成从旧到新的顺序，然后应用路径上最新的 compaction 和 `context_edit`。存储中每个节点只知道父节点，没有子节点数组，所以从 leaf 回溯是唯一自然的方向。

不在该路径上的兄弟分支从 leaf 不可达，因此不会进入模型消息。UI 若想展示整棵树，需要额外遍历所有 entry；但模型请求只认当前 leaf。
:::

::: details 第 6 题 · 压缩整段与改写单条
两者都只改变投影，不改原始记录，但作用单位不同：

- `compaction`：追加一条摘要 entry 和 `firstKeptEntryId`，用摘要替代路径上一整段旧历史，旧 entry 仍在文件中。
- `context_edit`：针对某一条较早 entry 在模型上下文中的表现，`replacement: null` 表示省略，非空表示替换内容；原 entry 不变。

同一 target 有多个 edit 时，当前分支上最新的一条生效；切回 edit 之前的分支，原内容会重新出现。前者解决“历史太长”，后者解决“某条消息不该按原样给模型看”。
:::

::: details 第 7 题 · 追加不是跨进程锁
`appendFileSync` 只保证**进程内**的写入调用按顺序完成，它不是文件锁，也不保证跨进程互斥。两个进程同时追加同一文件时，写入可能交错，破坏“一行一个完整 JSON”的边界，`parentId` 链也会指向彼此的记录，加载器无法得到一致的树。

因此同一个 Session 文件应只有一个写者；需要并发时，让各进程写不同 Session，或由单一进程串行落盘。同步追加也不等于每次 `fsync`，断电和文件系统缓存仍影响极端持久性。
:::

::: details 第 8 题 · 行与行彼此独立

JSONL 的每行都是自包含的 JSON 对象，行之间没有语法依赖。解析器可以逐行处理：跳过坏行、记录行号、继续读下一行。

相比之下，如果整个 Session 是一个大 JSON 数组，任意一个逗号或括号错误都会让整份文件解析失败——这是追加式日志选择 JSONL 的核心原因。

:::

::: details 第 9 题 · 会话不只是文本

`model_change` 记录当时用的是哪个模型，`usage` 记录 token 与成本。它们是审计与重放信息：事后能回答“这条回复是哪个模型生成的、花了多少 token”，也能在恢复会话时还原正确配置。

如果只保存消息文本，调试成本异常、对比模型效果、复现旧会话都会失去依据。

:::
## 练习

1. 用 5 条 entry 手画一棵有两条分支的 Session 树，标出 `id`、`parentId` 和 `leafId`。
2. 调用 `branch()` 后指出哪些 entry 仍然存在，当前路径如何变化。
3. 写一个从 leaf 回溯到 root 的函数，把结果反转成路径顺序。
4. 分别加入 `custom` 和 `custom_message`，判断哪个进入模型上下文。
5. 用 `context_edit` 和 `compaction` 各改一次投影，比较原始文件是否变化。

## 下一章

[第 48 章 Compaction 上下文压缩](48-compaction.md) 会展开压缩的触发条件、切点、摘要和失败恢复。
