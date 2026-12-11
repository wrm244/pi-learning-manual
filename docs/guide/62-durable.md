---
title: "第 62 章 Durable 持久化执行"
description: "普通 Agent 进程一旦崩溃，正在进行的模型请求、工具调用和队列消息可能全部丢失。Durable 要解决的是更严格的问题：先把要写入的事实持久化，再让外部观察到它；进程在任意一步退出后，重新打开存储还能继续未完成工作；…"
---

# 第 62 章 Durable 持久化执行

## 本章目标

普通 Agent 进程一旦崩溃，正在进行的模型请求、工具调用和队列消息可能全部丢失。Durable 要解决的是更严格的问题：

- 先把要写入的事实持久化，再让外部观察到它。
- 进程在任意一步退出后，重新打开存储还能继续未完成工作。
- 重试不会把同一次用户提交执行两遍。
- 长任务可以睡眠、等待信号，而不是一直占用内存和进程。

本章基于 `packages/durable/README.md` 和 `packages/durable/docs/spec.md`。先强调：该包标注 **Experimental**，API 会在版本之间无通知变化。学习它的设计很有价值，但不要把它写成稳定长期承诺。

## 前置知识

先读第 15、16、28、43、44、47、48、49 章。需要理解 Promise、AbortSignal、Agent Loop、工具结果、Session 和重试。

## 为什么需要 Durable

假设一个进程已经调用模型，工具也执行了一半，然后机器断电。内存里的状态没有了。如果没有持久化记录，重启后至少有三种错误做法：

1. 当作什么都没发生：用户提交永久丢失。
2. 整个请求从头再来：工具可能执行两次，产生重复写文件、重复发邮件等副作用。
3. 只记录最终回答：崩溃发生在中途时没有可恢复的检查点。

Durable 的核心规则是：**提交先落盘，再对外可见**。模型输出、工具结果、队列状态和自定义任务状态都通过原子提交改变。提交之前，其他观察者看不到这次变化。

```mermaid
flowchart LR
    A["内存中准备变化"] --> B["构造 commit"]
    B --> C{"存储事务成功?"}
    C -->|否| D["不对外可见<br/>继续报错或重试"]
    C -->|是| E["存储已包含新事实"]
    E --> F["对外发出事件 / 返回结果"]
```

这不是“定期保存快照”。它要求每个会产生外部影响的步骤都有明确的检查点，并区分可重放与不可重放操作。

### Durable 像先记账再发货

| 概念 | 类比 | 为什么重要 |
|---|---|---|
| submission | 客户下的订单 | 工作意图先落盘，崩溃后能恢复 |
| generation | 一次出餐 | 模型返回的文本或工具调用要记录 |
| tool call | 具体做菜动作 | 副作用前先确认身份与状态 |
| phase | 当前工序 | 一次只推进一小步，便于重试 |
| checkpoint | 工序完成章 | 记录“做到哪”，重启后接着走 |

核心原则是**先持久化事实，再让外部观察到它**。如果先把结果发给 UI、再写数据库，进程在两步之间崩溃，UI 看到了结果但存储里没有，重放时就会重复执行。

## 核心对象

### Harness

`Harness` 把一份存储和运行任务所需的机制组合起来。打开方式：

```ts
const harness = await Harness.open(
  new MemoryStorage(),
  { models, registry },
  context,
);
```

`Harness.open()` 打开一个 Session。`harness.root()` 取得根 Conversation；第一次使用时创建。所有异步调用都带一个 Chord `Context`，其中包含取消信号和 telemetry span。

### Conversation 与 Entry

Conversation 是不可变 `Entry` 的 transcript。内置 entry 例如：

- `pi.user`
- `pi.assistant`
- `pi.tool-result`
- `pi.system`
- `pi.reset`

模型只看到最近一次 reset 之后的 entry。Entry 一旦提交就不修改；后续状态通过追加新 entry 表达。

### Commit

`conversation.commit(() => ...)` 是原子写入。一次 commit 可以同时：

- 追加 transcript entry。
- 修改 document。
- 创建 task。

它们要么全部成功，要么全部不落盘。

### Document

Document 是和 transcript 放在一起的 typed JSON state。内置 document 保存：

- `pi.agent`：模型、thinking level、扩展和工具选择。
- `pi.provider`：Provider 侧的 session identity。
- `pi.live`：正在运行的 generation 和 tool。
- `pi.inbox`：排队中的 submission。
- `pi.usage`：消耗与费用。

Document 也通过 commit 改变，不是任意直接改对象。

### Task

Task 是持久化状态机。每个 phase 结束前保存 checkpoint。内置任务：

- `pi.generation`：请求模型，拥有该次响应产生的 `pi.tool` 子任务。
- `pi.tool`：执行工具。

崩溃恢复时，Harness 从最后保存的 checkpoint 继续，而不是猜测之前的执行到了哪里。

### Submission

`submit()` 把用户输入或 entry 持久化地加入 Conversation，返回一个 `Submission`。可以用 `wait()` 等它完成或失败。等待只影响等待者；取消 `wait()` 不会取消已经提交的工作。

## 一次回答如何推进

```mermaid
sequenceDiagram
    participant Caller
    participant H as Harness
    participant C as Conversation
    participant G as pi.generation
    participant T as pi.tool

    Caller->>H: submit(input)
    H->>C: commit pi.user + pi.inbox
    H-->>Caller: Submission
    H->>G: 启动 generation task
    G->>C: 保存 phase checkpoint
    G->>G: 调用模型
    alt 模型返回文本
        G->>C: commit pi.assistant
        G-->>H: submission done
    else 模型返回工具调用
        G->>C: commit assistant + 创建 tool task
        G->>T: 执行工具
        T->>C: commit pi.tool-result
        T-->>G: 完成
        G->>G: 再启动下一次 generation
    end
    H-->>Caller: wait() 得到 done
```

README 用更短的记录形式表达同一过程：

```mermaid
flowchart TD
    Submit["submit(input)"] --> User["pi.user"]
    User --> Generation1["pi.generation"]
    Generation1 --> System["pi.system<br/>仅变化时"]
    Generation1 --> ToolCalls["pi.assistant<br/>tool calls"]
    ToolCalls --> Tools["pi.tool x n"]
    Tools --> Results["pi.tool-result x n"]
    Results --> Generation2["pi.generation"]
    Generation2 --> Answer["pi.assistant<br/>answer"]
    Answer --> Done["submission done"]
```

注意 `pi.generation` 拥有工具 task，并等待它们。工具结果回到 transcript 后，下一次 generation 才能根据新上下文继续。

## 崩溃恢复

持久化存储使用 `openNodeSqliteStorage()` 或 `openNodeJsonlStorage()`。重新打开后：

```ts
const harness = await Harness.open(storage, options, context);
const root = await harness.root(context);
harness.resume();
```

`resume()` 继续上次进程留下的未完成工作。提交新输入或等待 submission 也可能启动调度器。

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Running: 调度
    Running --> Checkpoint: phase 完成
    Checkpoint --> Running: 进入下一 phase
    Running --> Crashed: 进程退出
    Crashed --> Reopened: 重新打开存储
    Reopened --> Running: resume()
    Running --> Done: 最终回答已提交
    Done --> [*]
```

模型请求中途崩溃时，这次请求被视为一次失败尝试并重试。若同一个请求持续导致进程崩溃，任务会终止，而不是无限重启。

一个 phase 被重启后会从顶部重新运行。因此“等待一分钟”不能在 phase 中间直接 `await sleep()` 后接着做下一步；应该提交一个 sleeping checkpoint，让下一 phase 从等待结束后的位置开始。

## 幂等 submission

网络重试或客户端重启可能重复发送同一请求。`requestId` 用来去重：

```ts
const first = await root.submit(
  { type: "input", content: "Hello", requestId: "greeting-1" },
  context,
);
const again = await root.submit(
  { type: "input", content: "Hello", requestId: "greeting-1" },
  context,
);
// again.id === first.id
```

第一次提交保存的是一个持久身份。重试找到同一个 submission，而不是再执行一遍。HTTP API 的幂等键、Webhook 重试和客户端断线重连都应使用这种思路。

```mermaid
flowchart TD
    A["收到 requestId"] --> B{"存储中已有?"}
    B -->|是| C["返回原 Submission"]
    B -->|否| D["原子提交新 Submission"]
    D --> E["返回新 Submission"]
```

幂等键必须由业务语义决定。上面的 `greeting-1` 在“每个用户每轮只问候一次”的语义下有效；如果每次问候都应独立执行，就不能共用一个固定键。

## 睡眠与信号

Task 可以结束当前 phase 并进入 sleeping 状态。睡眠是存储中的状态，不占住进程。

```ts
wait: (task, runtime, context) =>
  runtime.sleepUntil(task.input.at, { phase: "deliver" }, context)
```

重启后，Harness 检查时钟，到达截止时间就进入 `deliver`。如果宿主环境会被驱逐（例如 Cloudflare Durable Object），`onWake` 把下一次需要醒来的时间交给宿主设置 alarm。

Signal 是从外部送入 live task 的 typed JSON 值，例如：

- Webhook 结果。
- 人工审批。
- CI 完成通知。

结果可能是 `delivered`、`duplicate`、`invalid`、`closed` 或 `not_found`。Signal 本身不负责认证；发送者身份必须由宿主检查。

## 存储选择

| 存储 | 特点 | 适用 |
|---|---|---|
| `MemoryStorage` | 进程内，重启即丢失 | 测试、示例 |
| `openNodeSqliteStorage()` | 单文件、事务、适合本地持久化 | 单机服务、桌面应用 |
| `openNodeJsonlStorage()` | 追加式文本日志，易观察 | 调试、导入导出、轻量场景 |

只读观察者应使用 `{ readOnly: true }`，避免两个进程同时修改。JSONL 的可写打开可能修复文件，因此只读进程也要给底层 storage 传只读选项；SQLite 依靠文件锁协调。

### phase 里为什么不能长时间 sleep

phase 是恢复的最小单位：长时间 sleep 会让一次 phase 跨越很久，崩溃后难以判断该重跑还是跳过。需要等待时，用“睡眠直到某个时间”的持久化记录，让恢复逻辑能计算剩余时间。

幂等 submission 靠稳定的 `requestId`：同一 ID 重复提交应返回已有结果，而不是再跑一遍。只靠内存 Map 不够，因为进程重启后 Map 消失；必须把映射写进 SQLite 或其他持久存储。

JSONL 适合顺序追加、便于人工查看的场景；SQLite 适合需要事务、查询与并发控制的场景。

## 与 coding-agent Session 的区别

两者都保存历史，但目标不同：

| 维度 | coding-agent Session | Durable |
|---|---|---|
| 主要记录 | Entry 树、branch、compaction | Conversation、Document、Task、Submission |
| 执行恢复 | CLI 重新打开后继续会话 | Task checkpoint，自动 resume |
| 并发模型 | 单 AgentSession 编排 | 持久任务调度器与子任务 |
| 稳定性 | 产品主路径 | Experimental |

学习时不要把它们混成一个抽象。coding-agent 的 `SessionManager` 是 Pi CLI 的上下文权威；Durable 是更通用的持久执行框架，p4 等应用会基于它构建。

## 常见误解

- **“commit 成功就等于回答已经展示给用户。”** 不是。commit 保证事实已存储，展示是提交之后的另一个动作。
- **“重试就是再调用一次模型。”** Durable 重试的是持久 task phase；已经提交的输入和结果不会重复创建。
- **“sleep 会保留一个 Node timer 在后台。”** 睡眠首先是一个存储状态；Node timer 只是当前进程负责唤醒时的实现细节。
- **“readOnly 只限制 UI。”** 它会拒绝写入、`resume()` 和任何会运行 task 的调用。
- **“任务恢复一定从崩溃那一行继续。”** 是从事务边界处的 phase 顶部重新执行，phase 内的中间变量必须放进 checkpoint。

## 源码阅读路线

1. `packages/durable/README.md` 的 Concepts、Persist and Resume、Storage。
2. `packages/durable/docs/spec.md` 的 Terms、Core records、Tasks、Submissions。
3. `packages/durable/src/` 中搜索 `Harness`、`Submission`、`defineTask`、`resume`、`sleepUntil`。
4. 存储适配器搜索 `MemoryStorage`、`openNodeSqliteStorage`、`openNodeJsonlStorage`。
5. 追踪一个 `submit()` 到 generation/tool task，再观察 commit 和 checkpoint 的位置。

## 自测

1. 为什么“先把结果发给 UI，再写数据库”会破坏可恢复性？
2. 一次 generation 返回两个工具调用时，哪些记录先提交，谁等待谁？
3. 同一 `requestId` 重复提交会发生什么？为什么只靠内存 Map 不够？
4. 为什么 phase 内不能随意使用长时间 sleep？
5. SQLite 和 JSONL 两种存储分别适合什么场景？

6. 一个 generation 返回两个工具调用时，为什么要分别提交记录？
7. Durable 与 coding-agent Session 各自解决什么问题？

### 参考答案

::: details 第 1 题 · 先展示后落盘为什么危险
“先发 UI 再写库”会让观察者看到一份尚未持久化的事实。如果进程在两步之间崩溃，用户已经看到回答或工具结果，存储里却什么都没有；重启后这段内容消失，重试还可能把工具再执行一遍。

Durable 的规则是**提交先落盘，再对外可见**：commit 成功才发事件、才返回结果；commit 失败就继续报错或重试，外界看不到半成品。这样“看到过”就一定“存得住”，重放也不会出现两种历史。
:::

::: details 第 2 题 · 两个工具调用的提交顺序
generation 先在 phase 结束前保存 checkpoint，然后用**一次原子 commit** 同时追加 `pi.assistant`（含两个 tool call）并创建两个 `pi.tool` 子任务；这保证“模型要求了工具”和“工具有待执行”不会只落一半。

之后 generation 等待两个 tool 任务，每个工具完成时提交各自的 `pi.tool-result`。两个结果都进入 transcript 后，generation 才启动下一次模型请求。等待关系是：submission 等 generation，generation 等 tool。
:::

::: details 第 3 题 · requestId 去重
同一个 `requestId` 再次 `submit()` 时，存储命中已有记录，返回原来的 Submission（`again.id === first.id`），不会重建用户消息、不会重新调用模型。

只靠内存 Map 不够：进程崩溃、重启、多进程或多 host 都会丢 Map，客户端断线重连时正好是最需要去重的时刻。幂等键必须和 submission 一起原子落盘，且键的语义由业务决定——固定 `greeting-1` 只在“每轮只问候一次”时成立。
:::

::: details 第 4 题 · phase 内不能长 sleep
一个 phase 被重启后会从顶部重新执行。如果在中间 `await sleep(60000)`，崩溃恢复后这一分钟要重新等，等待前后的副作用也会重复。

正确做法是把“何时醒来”提交成存储状态：`runtime.sleepUntil(task.input.at, { phase: "deliver" })`，当前 phase 结束，进程不被占用；重启后 Harness 检查时钟，到点直接进入 `deliver`。phase 内的中间变量必须放进 checkpoint，否则同样会丢。
:::

::: details 第 5 题 · SQLite 与 JSONL 的取舍
`openNodeSqliteStorage()` 是单文件数据库，有事务和文件锁，适合单机服务、桌面应用这类需要并发协调和原子提交的场景。

`openNodeJsonlStorage()` 是追加式文本日志，易读、易导入导出、便于排查，适合调试和轻量场景，但可写打开可能修复文件。只读观察者应传 `{ readOnly: true }`，它会拒绝写入、`resume()` 和任何会运行 task 的调用；JSONL 的只读进程也要给底层 storage 传只读选项。
:::


::: details 第 6 题 · 每个工具调用都是独立的恢复点

两个工具调用可能一个成功、一个失败。分别提交后，恢复时只需重跑未完成的那一个；如果把它们塞进同一条记录，失败后只能整批重来，可能重复已完成副作用。

配合稳定的工具调用 ID 与幂等设计，才能做到“失败可重试、成功不重做”。

:::

::: details 第 7 题 · 一个管任务可恢复，一个管会话可浏览

coding-agent Session 面向对话历史：追加消息、分支、投影、压缩，重点是“人能看到并接着聊”。

Durable 面向执行状态：提交、阶段、检查点、幂等，重点是“进程崩了还能接着做”。两者可以共存，但不要指望 Session 文件单独提供事务级恢复。

:::


## 练习

画出一个包含“模型请求失败一次、重试成功、工具执行、最终回答”的 Durable 时序图。在每个 commit 点标注：此刻崩溃后，重启能恢复什么。

## 下一章

第 63 章看 Chord 如何在多个进程和浏览器标签之间组织对象、引用、权限和热重载。
