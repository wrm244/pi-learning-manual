---
title: "第 49 章 重试、恢复与幂等"
description: "分清 Agent 系统里的几种失败和恢复方式：哪些 Provider 错误可以自动重试；为什么上下文溢出不走普通重试；指数退避和取消如何配合；工具副作用为什么需要幂等；进程重启、Session 恢复和 Durable 执行的区别。"
---

# 第 49 章 重试、恢复与幂等

## 本章目标

分清 Agent 系统里的几种失败和恢复方式：

- 哪些 Provider 错误可以自动重试。
- 为什么上下文溢出不走普通重试。
- 指数退避和取消如何配合。
- 工具副作用为什么需要幂等。
- 进程重启、Session 恢复和 Durable 执行的区别。

本章不承诺网络请求“一定成功”。它解释如何让失败可观察、可停止、可恢复。

## 前置知识

- 读完第 15、17、28、46 章。
- 理解错误分类和 `AbortSignal`。
- 知道工具可能有真实副作用。

## 关键术语

| 术语 | 含义 |
|---|---|
| 重试 | 在失败后重新发起同一个逻辑请求 |
| 退避 | 每次重试前逐渐增加等待时间，避免持续冲击服务 |
| 幂等 | 同一个操作执行多次与执行一次得到相同的外部效果 |
| 副作用 | 写文件、发请求、扣费、修改数据库等外部改变 |
| 恢复 | 从已持久化状态继续，而不是重新开始全部工作 |
| 崩溃恢复 | 进程或服务器消失后，从 durable 记录恢复未完成状态 |

### 重试像重新点外卖，先确认钱没白花

| 失败类型 | 例子 | 策略 |
|---|---|---|
| 暂时性 | 网络抖动、503、限流 429 | 指数退避 + 抖动，可重试 |
| 永久性 | 401 认证失败、400 参数错、配额耗尽 | 不重试，改配置或参数 |
| 需要人工 | 工具副作用未知、付款类操作 | 标记 unknown，走补偿流程 |

重试的第一步不是写循环，而是**分类**：把“再试一次可能成功”和“再试一万次也没用”分开。默认 3 次重试指的是额外尝试 3 次，首次正常调用不算在内。

## 失败分类

先分类，再决定动作：

| 失败 | 例子 | 常见处理 |
|---|---|---|
| 瞬时网络错误 | 连接重置、超时 | 有限重试 |
| Provider 过载 | 429、503、overloaded | 退避后重试 |
| 认证错误 | 401、无 API Key | 立即失败，要求用户处理 |
| 配额/账单耗尽 | quota exceeded | 不重试，提示账户问题 |
| 上下文溢出 | context window exceeded | Compaction 后重试 |
| 参数/模型不存在 | 400、未知模型 | 修正配置，不重试 |
| 用户取消 | abort | 停止并清理 |
| 工具业务错误 | 文件不存在 | 作为工具结果回给模型 |

把所有 `error` 都重试会导致付费浪费、重复副作用和更长故障时间。

## Pi 的 Agent 级重试默认值

`SETTINGS_DEFAULTS.retry`：

```ts
{
  enabled: true,
  maxRetries: 3,
  baseDelayMs: 2000,
  maxAgentDelayMs: 60000,
  provider: {
    maxRetryDelayMs: 60000
  }
}
```

- `maxRetries` 不包含第一次调用。最多 3 次重试，意味着最多 4 次尝试。
- 延迟公式：`baseDelayMs * 2^(attempt - 1)`。
- 单次延迟受 `maxAgentDelayMs` 限制。
- 默认尝试间隔：2 秒、4 秒、8 秒。
- 源码当前使用上限截断，不额外声称随机 jitter。

Provider SDK 自身可能还有重试设置，二者不要重复叠加到不可控。Pi 的设置中 `provider.maxRetryDelayMs` 控制 Provider 要求的过长等待。

## 为什么用指数退避

服务过载时，所有客户端在 1 秒后同时重试会继续压垮服务。指数退避让每次等待增长：

```mermaid
flowchart TD
    Fail1["尝试 1 失败"] --> Wait1["等待 2s"]
    Wait1 --> Fail2["尝试 2 失败"]
    Fail2 --> Wait2["等待 4s"]
    Wait2 --> Fail3["尝试 3 失败"]
    Fail3 --> Wait3["等待 8s"]
    Wait3 --> Fail4["尝试 4 失败"]
    Fail4 --> GiveUp["放弃"]
```

生产中还会加入随机抖动（jitter），避免同一批客户端同步。当前 `retryDelayMs()` 只做指数和上限；不要在解释 Pi 时虚构它包含 jitter。

## 重试必须可取消

退避等待本身也要响应 `AbortSignal`。否则用户按取消后还要等 8 秒。

伪代码：

```js
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    }

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
```

注意清理事件监听器和定时器。只清定时器不移除监听器会让长期 signal 泄漏回调。

## 重试时保留失败尝试

Pi 不会假装失败没发生。它会：

```mermaid
flowchart TD
    Keep["保留失败的 assistant 消息"] --> Edit["context_edit 从下一次投影中省略"]
    Edit --> Retry["再发起重试"]
    Keep -.-> Audit["UI / 审计仍可见"]
    Edit -.-> Billing["计费与原始历史一致"]
```

这样可以：

- UI 和审计看到真实尝试。
- 模型不被失败回复干扰。
- 计费和事件与原始历史一致。

这再次体现了 Session 与模型上下文的分离。

## 上下文溢出不是普通重试

如果请求超过上下文窗口，原样重试会再次失败。正确动作是：

```mermaid
flowchart TD
    Overflow["识别 overflow"] --> Compact["Compaction 缩短投影"]
    Compact --> Success{"压缩成功?"}
    Success -->|是| Retry["再次请求"]
    Success -->|否| Stop["不原样重试"]
```

Pi 在普通重试分类中明确排除 context overflow。否则会浪费多次调用，最后仍失败。

可恢复的提前 `length` 也可能触发 overflow compaction，但最多一次内部恢复尝试，且有特定工具调用处理规则。

## 重试事件

Pi 发出：

```text
auto_retry_start
auto_retry_end
summarization_retry_scheduled
summarization_retry_attempt_start
summarization_retry_finished
```

`auto_retry_start` 包含尝试数、最大尝试数、延迟和错误信息。界面应显示“正在重试（1/3），2 秒后”，而不是继续转圈不语。

`auto_retry_end` 包含成功与否和最终错误。它帮助 UI 清除重试状态。

摘要调用也有自己的重试事件，因为 Compaction 可能在压缩时遇到瞬时网络错误。

## 重试与队列

重试期间仍可能有用户输入和取消。要确定：

```text
steering 是否在重试前注入？
follow-up 是否等重试完成？
abort 是否清空重试状态？
```

Pi 在 post-run 处理中先决定重试，再处理压缩；队列在低层 continue 时按正常规则注入。abort 会结束等待并发出取消后的 `auto_retry_end`。

不要自己另写一套无上限重试循环包住 `session.prompt()`，否则会和内部重试叠加。

## 工具副作用与幂等

重试模型请求通常安全，因为它只是生成内容。重试工具执行可能危险：

```mermaid
sequenceDiagram
    participant H as 宿主
    participant S as 外部系统
    H->>S: 第一次转账
    S-->>H: 成功，但响应丢失
    H->>H: 误判为失败
    H->>S: 重试转账
    S-->>H: 重复执行
```

即使这里不是金融场景，也可能是：

- 重复创建 issue。
- 重复发邮件。
- 重复写日志。
- 重复运行数据库迁移。
- 重复启动进程。

幂等（idempotent）意味着同一个请求执行多次，效果与执行一次相同。

### 幂等键为什么在第一次请求前生成

幂等键是这次操作的“唯一身份证”。必须在**第一次请求发出前**生成并随每次重试一起发送，这样下游才能识别“这是同一个操作”，返回已有结果而不是再执行一次。

如果重试时才生成，新键会被当成全新操作；如果每次重试换一个键，去重彻底失效。

常见做法：数据库唯一约束、业务唯一键、状态机（只允许一次状态迁移）、可重复覆盖的写入路径。

## 幂等的常见做法

### 唯一请求 ID

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: requestId + 请求
    S->>S: 记录 requestId -> 结果
    C->>S: 相同 requestId 重试
    S-->>C: 直接返回已有结果
```

ID 必须在第一次尝试前生成，不能每次重试重新生成。

### 数据库唯一约束

```sql
CREATE TABLE jobs (
  request_id TEXT PRIMARY KEY,
  status TEXT NOT NULL
);
```

并发重复请求由唯一约束挡住，而不是先查再插的竞态逻辑。

### 状态机

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Running
    Running --> Succeeded
    Running --> Failed
    Failed --> Running: 明确允许的重试
    Succeeded --> [*]
```

重试只允许从明确的失败状态进入，不允许已完成任务再次执行。

### 可重复写入

覆盖同一 key 的值，而不是每次都追加：

```text
set(key, value)  幂等
increment(key)   非幂等
append(line)     非幂等
```

## 工具层如何处理“未知结果”

最危险的状态不是“明确失败”，而是“请求发出后进程崩溃，不知道是否成功”。

这时不能盲目重试有副作用的工具。需要：

1. 查询外部系统确认结果。
2. 用业务唯一键去重。
3. 把操作标记为 `unknown`，要求人工或补偿流程。

Pi 的 `AgentTool.replay` 类型包含 `"never" | "safe"`，用于描述持久化运行时对未知结果的恢复策略。一般工具不自动获得这种保证，Durable 的执行模型更关心这一点。

## Session 恢复不等于 Durable 恢复

基础 Pi Session：

```text
保存消息和 entry
重启后可以打开并继续对话
```

它不自动保证：

```text
崩溃时正在运行的工具一定完成
外部副作用只发生一次
进程恢复后自动接续同一 run
```

`packages/durable` 是 Experimental 的持久化执行层，提供 task、submission、turn、run、原子 commit、恢复被中断运行和 `requestId` 等概念。它解决的范围更大，但仍在演进。

不要把“有 JSONL Session”误解为“任何工具调用都具备事务恢复”。

## `abort` 与重试

取消时要处理：

- 正在退避的 timer。
- 正在等待的 Provider 请求。
- 正在执行的工具。
- 待发的队列消息。
- UI 的重试指示器。

`AgentSession.abort()` 会停止 Agent run、重试、Compaction 和 branch summary，并等待空闲。`dispose()` 进一步解除订阅和资源。

如果 abort 发生在重试状态，后续 `agent_settled` 的 `aborted` 应为真。不要把它显示成最终失败或最终回答。

## 一个可取消退避练习

```js
async function retry(operation, {
  maxRetries = 2,
  baseDelayMs = 10,
  signal
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= maxRetries || signal?.aborted) throw error;
      const delayMs = baseDelayMs * 2 ** attempt;
      console.log(`等待 ${delayMs}ms 后重试`);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("Aborted"));
        }, { once: true });
      });
    }
  }
}

const controller = new AbortController();
setTimeout(() => controller.abort(), 15);

try {
  await retry(async () => {
    throw new Error("temporary");
  }, { signal: controller.signal, baseDelayMs: 20 });
} catch (error) {
  console.log(error.message);
}
```

这个示例省略了错误分类和监听器清理，仅用于观察退避与取消。真实实现必须先判断错误是否可重试。

## 重试设计检查表

```text
[ ] 只重试明确的瞬时错误
[ ] 有最大尝试次数
[ ] 有上限退避
[ ] 可取消
[ ] 失败尝试可观察
[ ] overflow 走压缩而不是原样重试
[ ] 有副作用的工具使用幂等键
[ ] 重启恢复与运行中恢复分开设计
[ ] 重试不会叠加多层无界循环
```

## 源码定位

```text
packages/ai/src/utils/retry.ts
  RetryPolicy
  retryDelayMs
  retryAssistantCall
  isRetryableAssistantError
packages/coding-agent/src/core/settings-defaults.ts
  retry 默认值
packages/coding-agent/src/core/agent-session.ts
  _isRetryableError
  _prepareRetry
  _finishCancelledRetry
  auto_retry 事件
packages/coding-agent/src/core/compaction/
  overflow recovery
```

```bash
rg -n "maxRetries|retryDelayMs|auto_retry|_prepareRetry|isContextOverflow" packages/ai/src packages/coding-agent/src
```

## 自测

1. 为什么认证错误和配额耗尽不应自动重试？
2. 默认最多 3 次重试，第一次正常调用算不算一次？
3. 为什么上下文溢出要走 Compaction？
4. 重试时如何避免模型看到上一次失败回复？
5. 幂等键为什么必须在第一次请求前生成？
6. Session 持久化为什么不等于工具副作用只执行一次？
7. abort 时退避等待还需要处理什么？
8. 指数退避为什么要加抖动（jitter）？
9. 工具副作用已发生但请求失败时，为什么不能盲目重试？



### 参考答案

::: details 第 1 题 · 不可重试的错误
认证错误（401、没有 API Key）和配额/账单耗尽（quota exceeded）都不是瞬时故障，重试不会改变结果：缺少凭据仍然缺少，账户欠费仍然欠费。

它们的正确处置是立即失败并让用户处理——补 Key、换凭据、充值或换模型。自动重试只会消耗付费调用、延长故障时间，还可能触发更多限流。可重试的是连接重置、超时、429/503/overloaded 这类可能自行恢复的错误。
:::

::: details 第 2 题 · 首次调用不计入重试
不算。`maxRetries` 只统计**失败之后的重试次数**，默认 `maxRetries: 3` 意味着最多 4 次尝试：1 次正常调用 + 3 次重试。

延迟公式是 `baseDelayMs * 2^(attempt - 1)`，默认 `baseDelayMs: 2000`，所以三次重试前分别等待 2 秒、4 秒、8 秒，单次延迟受 `maxAgentDelayMs: 60000` 截断。当前 `retryDelayMs()` 只做指数和上限，不含随机 jitter，解释时不要虚构。
:::

::: details 第 3 题 · 溢出必须缩短上下文
上下文溢出说明这次请求的消息总量已经超过模型窗口。原样重试会带着同样的超长上下文再次发送，结果仍然是溢出，只是多花了几次调用。

正确顺序是：识别 overflow → 用 Compaction 缩短投影 → 压缩成功后重新发起请求；压缩失败就停止，不原样重试。Pi 因此在普通重试分类中明确排除 context overflow，并对可恢复的 `length` 最多做一次内部恢复。
:::

::: details 第 4 题 · 用投影省略失败回复
Pi 不假装失败没发生：失败的 assistant 消息**保留在原始历史中**，UI、审计和计费都能看到真实尝试；然后追加一条 `context_edit`，在下一次投影中省略这条消息，再发起重试。

这样模型不会被半截回复或错误文本干扰，而原始记录仍然完整。这依赖 Session 与模型上下文分离：文件保存发生过的事，投影只保留这次请求该看的内容。
:::

::: details 第 5 题 · 幂等键的生成时机
幂等键必须在**第一次尝试前**生成，并在所有重试中复用同一个值。服务端用 `requestId → 结果` 记录第一次执行；重试带相同 ID 时直接返回已有结果。

如果每次重试都重新生成，服务端会认为这是新请求，去重完全失效，转账、创建 issue、发邮件等副作用会重复发生。数据库唯一约束也是同理：靠 `request_id` 主键挡住并发重复插入，而不是“先查再插”的竞态逻辑。
:::

::: details 第 6 题 · Session 恢复的边界
基础 Session 只保存消息和 entry，重启后能打开文件并继续对话。它**不保证**：崩溃时正在运行的工具一定完成、外部副作用只发生一次、进程恢复后自动接续同一个 run。

这些属于持久化执行（`packages/durable`，Experimental）的范围：task、run、原子 commit、`requestId` 和恢复被中断运行。一般工具不会自动获得事务语义，`AgentTool.replay` 的 `"never" | "safe"` 只是描述未知结果的恢复策略。不要把“有 JSONL”误解为“工具有事务”。
:::

::: details 第 7 题 · 退避等待也要可取消
退避的 `sleep` 必须接收并响应 `AbortSignal`：abort 时 `clearTimeout`、移除 `abort` 监听器，并以 “Aborted” reject。否则用户按下取消后，还要无意义地等完 8 秒才退出。

除了 timer，还要处理正在等待的 Provider 请求、正在执行的工具、待发的队列消息和 UI 的重试指示器。`AgentSession.abort()` 会停止 run、重试、Compaction 和分支摘要并等待空闲；若在重试状态取消，最终 `agent_settled` 的 `aborted` 应为真，不能显示成最终失败或最终回答。
:::

::: details 第 8 题 · 避免所有客户端同时醒来

如果很多客户端用同样的退避间隔（1s、2s、4s），它们会在同一时刻一起重试，形成“惊群”，把刚恢复的下游再次打垮。

抖动是在退避时间上加一点随机偏移，让重试时刻分散开。配合 `AbortSignal` 还能在用户取消时立刻停止等待。

:::

::: details 第 9 题 · 重试可能把副作用做两遍

请求失败只说明“没收到成功响应”，不代表操作没执行：文件可能已写、消息可能已发、订单可能已建。盲目重试会造成重复副作用。

正确路径是：先查询外部系统确认结果，或用幂等键让下游去重；实在无法确定就标记 `unknown`，交给人工或补偿流程，让重试循环止步。

:::
## 练习

1. 给四类错误分别设计“重试 / 不重试 / 人工处理”的策略。
2. 写一个带抖动和 `AbortSignal` 的指数退避函数。
3. 模拟第一次请求成功写入文件、第二次重试再次写入，观察副作用重复。
4. 用 `requestId` 或幂等键设计一个只执行一次的写操作。
5. 区分“重新加载 Session”和“恢复一个被中断的工具执行”，说明两者各自缺什么。

## 下一阶段

Agent 原理主线已完成。接下来进入 [第 50 章 pi-ai：模型与 Provider](50-pi-ai.md)，把消息、模型目录、认证、流式 API 与真实包结构对应起来。
