---
title: "第 44 章 工具执行、并发与拦截"
description: "深入 Agent 的工具执行阶段：默认并行模式实际并行哪一部分；单个工具如何强制整批顺序执行；`tool_execution_start`、`update`、`end` 的真实顺序；`beforeToolCall` 如何阻止调用；…"
---

# 第 44 章 工具执行、并发与拦截

## 本章目标

深入 Agent 的工具执行阶段：

- 默认并行模式实际并行哪一部分。
- 单个工具如何强制整批顺序执行。
- `tool_execution_start`、`update`、`end` 的真实顺序。
- `beforeToolCall` 如何阻止调用。
- `afterToolCall` 如何替换结果。
- 工具异常、截断和 `terminate` 如何处理。

这一章讨论的是低层 Agent 运行时，不涉及 Pi 具体是否启用某个工具。

## 前置知识

- 读完第 41、43 章。
- 理解 Promise 并发和 `AbortSignal`。
- 知道工具参数是外部输入。

## 关键术语

| 术语 | 含义 |
|---|---|
| preflight | 执行前串行完成的查找、校验和拦截 |
| 并发执行 | 多个工具同时工作，完成顺序不固定 |
| 拦截器 | `beforeToolCall` / `afterToolCall` 这类可修改流程的钩子 |
| `sequential` | 一个工具要求整批按顺序执行的策略 |
| `terminate` | 本批工具全部要求提前结束时跳过下一轮模型调用 |
| 清理 | 取消子进程、移除监听器、关闭流等执行后收尾 |

### 把工具批次想成厨房出餐

模型一次请求多个工具，像一张订单上有多道菜：

| 阶段 | 厨房类比 | 代码里 |
|---|---|---|
| preflight | 配菜与检查，按单顺序做 | 参数校验、权限检查（串行） |
| 执行 | 多个灶同时炒 | 默认并行执行工具 |
| 结果 | 按订单顺序摆盘 | 持久化 toolResult 按源顺序 |

事件里的 `tool_execution_end` 是“哪道菜先炒好”，历史里的结果顺序是“订单上的先后顺序”。两者不同是正常的，不是 bug。

## 默认是并行，但不是“所有阶段都乱序”

`Agent` 默认 `toolExecution: "parallel"`。它的完整语义是：

```mermaid
flowchart TD
    Preflight["顺序执行 preflight"] --> Allowed["允许的工具并发执行"]
    Allowed --> End["每个工具完成时发 end"]
    End --> Results["所有工具结束后<br/>按 assistant 源顺序生成 toolResult"]
```

preflight 指查找工具、校验参数、运行 `beforeToolCall` 等准备工作。它必须一条一条做，因为钩子可能依赖上下文，且结果需要确定。

因此“并行”不等于“工具调用一开始就同时校验并执行”。顺序可简化为：

```mermaid
flowchart TD
    Calls["toolCall 数组: A, B, C"] --> PA["preflight A: 通过"]
    PA --> PB["preflight B: 阻止"]
    PB --> PC["preflight C: 通过"]
    PC --> EA["execute A"]
    PC --> EC["execute C"]
    EA --> EndA["tool_execution_end A"]
    EC --> EndC["tool_execution_end C"]
    EndA --> Results["按源顺序生成结果 A, B, C"]
    EndC --> Results
```

## `sequential` 的两种来源

顺序执行可以由两层设置触发：

1. 全局 `toolExecution: "sequential"`。
2. 批次中任意一个被调用工具声明 `executionMode: "sequential"`。

第二种是“整批降级”。例如 A 和 B 都可并行，但 C 声明顺序，则 A、B、C 全部逐个执行。

```ts
const destructiveTool: AgentTool = {
  name: "rewrite_all",
  label: "Rewrite All",
  description: "批量重写文件",
  parameters: { type: "object", properties: {} },
  executionMode: "sequential",
  async execute() {
    // ...
  }
};
```

为什么一个工具要让整批顺序？因为它可能修改共享状态，和同批其他工具并发会产生不可预测结果。仅让 C 自己等待不够，A/B 也可能与它冲突。

## 事件时序

### `tool_execution_start`

```ts
{
  type: "tool_execution_start",
  toolCallId,
  toolName,
  args
}
```

它在参数校验和 `beforeToolCall` 之前发出。因此有两种情况：

```mermaid
flowchart TD
    Start["tool_execution_start"] --> Block{"beforeToolCall 阻止?"}
    Block -->|是| Error1["tool_execution_end<br/>isError = true"]
    Start --> Validate{"参数校验失败?"}
    Validate -->|是| Error2["tool_execution_end<br/>isError = true"]
```

UI 不应把 `start` 理解为“工具已经获得执行许可”。

### `tool_execution_update`

工具可以用 `onUpdate` 报告部分结果：

```ts
onUpdate?.({
  content: [{ type: "text", text: "已读取 30%" }],
  details: { progress: 0.3 }
});
```

它被转换成 `tool_execution_update`。回调只在当前 `execute()` 调用期间有效；工具 Promise 结束后再调用会被忽略，避免迟到更新污染已完成结果。

### `tool_execution_end`

完成事件包含：

```ts
{
  type: "tool_execution_end",
  toolCallId,
  toolName,
  result,
  isError,
  durationMs?
}
```

并行模式下，它按实际完成顺序发出。慢的 A 后完成，快的 B 先发 end。不要用 end 顺序推断 assistant 中调用的顺序。

最终持久化结果在 `Promise.all` 后按 assistant 源顺序生成。这样下一轮模型看到的调用与结果配对稳定，UI 重放也更可预测。

## `beforeToolCall`：执行前拦截

钩子在 `tool_execution_start` 和参数校验之后运行：

```ts
agent.beforeToolCall = async ({ toolCall, args, context }) => {
  if (toolCall.name === "bash" && String(args.command).includes("rm -rf")) {
    return {
      block: true,
      reason: "该命令被安全策略阻止",
      terminate: true
    };
  }
  return undefined;
};
```

参数：

```ts
interface BeforeToolCallContext {
  assistantMessage: AssistantMessage;
  toolCall: AgentToolCall;
  args: unknown;
  context: AgentContext;
}
```

返回：

```ts
{
  block?: boolean;
  reason?: string;
  terminate?: boolean;
}
```

行为：

- `block: true`：不执行工具，生成错误结果。
- `reason`：错误结果中给模型看的文本。
- `terminate`：建议批次结束后提前停止自动模型请求。
- 返回 `undefined`：正常执行。

阻止不是“取消整个 run”。它产生一条 `isError: true` 的工具结果，让模型知道工具被拒绝，并可能换一种方式。

## `afterToolCall`：执行后修正

工具执行完成，但 `tool_execution_end` 和最终结果消息发出之前运行：

```ts
agent.afterToolCall = async ({ toolCall, result, isError }) => {
  if (isError) return undefined;
  return {
    details: { ...result.details, audited: true }
  };
};
```

可替换字段：

- `content`
- `details`
- `structuredContent`
- `isError`
- `usage`
- `terminate`

字段替换是整体替换，不做深合并。

```ts
// result.details 原来是 { path, size }
return { details: { audited: true } };
// 最终 details 只剩 { audited: true }
```

如果需要保留旧字段，自己展开：

```ts
return {
  details: { ...result.details, audited: true }
};
```

### 替换 content 的陷阱

如果工具本来有 `structuredContent`，你在 `afterToolCall` 中只替换 `content`，不返回新的 `structuredContent`，原结构化内容会被丢弃。因为新文本可能已经与旧结构不匹配。

需要保留时显式返回二者。

## 工具抛错

工具抛出的异常由运行时捕获，转为：

```ts
{
  role: "toolResult",
  toolCallId,
  toolName,
  content: [{ type: "text", text: errorMessage }],
  isError: true,
  timestamp
}
```

原则：

```text
失败就 throw，或返回 isError: true
不要返回 isError: false + “执行失败”
```

错误信息应该让模型能够采取下一步。例如：

```text
好：ENOENT: 文件不存在 path=src/config.ts
差：undefined
```

如果错误来自用户输入或外部系统，应清理控制字符并限制长度。不要将未处理的对象直接 `String()`，以免输出 `[object Object]`。

## `length` 截断后的工具调用

如果 assistant 的 `stopReason === "length"`，说明生成达到输出上限。此时工具参数可能只写了一半。

Pi 的策略：

```mermaid
flowchart TD
    Length["stopReason = length"] --> Skip["不执行该消息里的任何工具调用"]
    Skip --> Fail["为每个调用生成失败结果"]
    Fail --> Continue["继续正常工具结果和 turn 调度"]
```

为什么不是只执行“看起来完整”的那个？因为响应被截断说明整体结构可能不可靠，选择性执行会带来难以审计的半状态。

## `terminate` 的真实规则

`terminate` 是提前结束当前 run 的提示，不是立刻中断正在运行的工具。

规则：

```mermaid
flowchart TD
    Batch["一个工具批次的所有最终结果"] --> All{"全部 terminate: true?"}
    All -->|是| Skip["跳过自动 follow-up 模型请求"]
    All -->|否| Continue["正常继续"]
```

来源可以是：

- 工具 `execute` 返回值。
- 被阻止的 `beforeToolCall` 返回。
- `afterToolCall` 覆盖。

如果一批有两个工具，一个终止、一个正常，整批不会提前结束。只有全部终止才跳过下一轮。

这与 `abort()` 不同。`terminate` 让当前结果完成后有序收尾；`abort` 取消当前操作。

## 工具执行中的取消

`execute` 接收 `AbortSignal`：

```ts
async execute(toolCallId, params, signal) {
  const response = await fetch(params.url, { signal });
  return {
    content: [{ type: "text", text: await response.text() }],
    details: {}
  };
}
```

工具应把 signal 传给所有支持取消的 API。只在函数开头检查一次 `signal.aborted` 不够，因为等待可能持续很久。

子进程需要显式终止；文件流需要关闭；定时器需要清除。否则上层显示“已取消”，后台仍持有资源。

### 并发安全三招

并行执行带来速度，也带来共享状态竞争。按优先级选：

1. **声明顺序**：给冲突工具 `executionMode: "sequential"`，整批会退化为顺序执行（代价是整批变慢）。
2. **内部同步**：工具内部用锁、队列或原子操作保护共享文件/资源。
3. **消灭共享**：让工具无状态，或通过参数传递全部所需信息，从源头避免竞争。

取消也要覆盖到工具内部：abort 后只取消外层 Promise，子进程或网络请求可能仍在跑。要在工具里监听 signal 并清理资源。

## 并发安全

并行执行适合：

- 多个独立文件读取。
- 多个只读网络请求。
- 互不影响的查询。

不适合并行的情况：

- 一个工具写文件，另一个读同一文件并假设写入已完成。
- 多个工具共同修改一个全局计数器。
- 两个工具争用同一个端口或临时文件。

有两种解决方式：

1. 给冲突工具声明 `executionMode: "sequential"`。
2. 在工具内部使用锁、队列或原子操作。

但“整批降级”是粗粒度策略。不要为了一个偶发冲突让所有工具都永久串行，先明确共享资源边界。

## 一个并发 trace

工具 A 耗时 80ms，工具 B 耗时 20ms：

```mermaid
sequenceDiagram
    participant H as Agent Loop
    participant A as Tool A
    participant B as Tool B
    Note over H: 0-1ms preflight A, B
    H->>A: 2ms execute
    H->>B: 2ms execute
    B-->>H: 22ms end
    A-->>H: 82ms end
    H->>H: 82ms result A, B 按源顺序加入历史
    H->>H: turn_end
```

结果消息按 A、B 源顺序，而不是 B、A 完成顺序。下一次模型请求看到的工具结果顺序稳定。

如果 C 声明 `sequential`：

```mermaid
flowchart TD
    PA["preflight A"] --> PB["preflight B"]
    PB --> PC["preflight C"]
    PC --> EA["A execute 完成"]
    EA --> EB["B execute 完成"]
    EB --> EC["C execute 完成"]
    EC --> Result["结果仍按 A, B, C"]
```

## 处理未知工具

模型可能编造不存在的工具名。正确行为是生成错误结果：

```ts
{
  isError: true,
  content: [{ type: "text", text: `未知工具: ${toolName}` }]
}
```

不要：

- 静默忽略。
- 猜测相近名字并执行。
- 把工具名拼进动态 `import()` 或 shell。

工具名必须来自宿主注册表，不能来自模型输入的任意字符串。

## 事件监听器与状态屏障

使用 `Agent` 类时，订阅者按注册顺序被等待。assistant `message_end` 是一个屏障，工具 preflight 在它处理完后才启动。

这对审计很重要：如果你在 `message_end` 中记录“模型请求了哪些工具”，`beforeToolCall` 看到的状态已经把 assistant 消息加入上下文。

低层 `agentLoop()` 的事件流是观察性的，不自动等待你的异步处理。不要把两种语义混用。

## 一个最小拦截器练习

```js
function makeBeforeToolCall(denyNames) {
  return async ({ toolCall }) => {
    if (denyNames.has(toolCall.name)) {
      return {
        block: true,
        reason: `工具 ${toolCall.name} 在当前模式不可用`
      };
    }
  };
}

const beforeToolCall = makeBeforeToolCall(new Set(["bash"]));

console.log(await beforeToolCall({
  toolCall: { type: "toolCall", id: "1", name: "bash", arguments: {} }
}));
```

真实钩子还会拿到上下文。这里只练习“拒绝”路径。尝试加入按参数拒绝、加入审计日志，并思考日志中哪些信息不能记录。

## 源码定位

```text
packages/agent/src/agent-loop.ts
  preflight
  executeToolCalls
  parallel / sequential 分支
  beforeToolCall / afterToolCall
  tool_execution_* 事件
packages/agent/src/types.ts
  ToolExecutionMode
  BeforeToolCallResult
  AfterToolCallResult
  AgentToolResult
```

```bash
rg -n "beforeToolCall|afterToolCall|executionMode|terminate|tool_execution_end" packages/agent/src
```

## 自测

1. 并行模式中哪一部分仍然串行？
2. 为什么一个工具声明顺序会拖慢整批？
3. `tool_execution_end` 的顺序和最终结果消息顺序为什么不同？
4. `beforeToolCall` 在参数校验前还是后？
5. `afterToolCall` 覆盖 `content` 时怎样保留结构化内容？
6. 什么条件下 `terminate` 才会跳过下一轮请求？
7. 工具抛错后模型还能看到什么？
8. `beforeToolCall` 能拦截执行，`afterToolCall` 为什么不能阻止执行？
9. `terminate` 为什么要求整批工具都同意才跳过下一轮？



### 参考答案

::: details 第 1 题 · preflight 仍然串行
串行的是 preflight：查找工具、校验参数、运行 `beforeToolCall`。它必须一条一条做，因为钩子可能依赖上下文，结果也需要确定；并发校验会让“A 被拦截、B 照常执行”的顺序无法复现。所以默认 `toolExecution: "parallel"` 的完整语义是：顺序 preflight → 通过的工具并发 `execute` → 每个工具完成时发 `tool_execution_end` → 全部结束后按 assistant 源顺序生成 `toolResult`。
:::

::: details 第 2 题 · 整批降级的代价
因为 `executionMode: "sequential"` 是整批降级：批次中任意一个工具声明顺序，A、B、C 就全部逐个执行。原因是该工具可能修改共享状态，只让它自己等待不够，其他工具仍可能与它并发冲突。代价是本来能并行的独立读取也被串行化。所以不要为一个偶发冲突让所有工具永久串行，应先明确共享资源边界，或在工具内部用锁、队列处理。
:::

::: details 第 3 题 · 完成顺序与源顺序
`tool_execution_end` 按实际完成顺序发出：慢的 A 后完成、快的 B 先发 end。最终持久化结果则在 `Promise.all` 之后按 assistant 源顺序生成 A、B。这样下一轮模型看到的调用与结果配对稳定，缓存、压缩、UI 重放和测试都可预测；若按完成顺序落盘，同一段对话重放时结构会变。UI 可以按 end 顺序做实时反馈，历史位置仍由源顺序决定。
:::

::: details 第 4 题 · beforeToolCall 的时机
在参数校验之后。钩子在 `tool_execution_start` 和参数校验通过之后运行，拿到 `{ assistantMessage, toolCall, args, context }`，因此可以信任 `args` 的形状。它返回 `{ block: true, reason, terminate }` 时工具不执行，而是生成 `isError: true` 的结果。而 `tool_execution_start` 本身在校验之前发出，所以 UI 不能把 start 理解成“工具已经获得执行许可”。
:::

::: details 第 5 题 · content 与 structuredContent 同步
需要显式把二者一起返回。`afterToolCall` 的字段替换是整体替换、不做深合并：只返回新的 `content` 而不返回 `structuredContent`，旧的结构化内容会被丢弃，因为新文本可能已与旧结构不匹配。保留时写成 `return { content: [...], structuredContent: result.structuredContent }`；`details` 同理，要么整体重写，要么用 `{ ...result.details, audited: true }` 展开保留旧字段。
:::

::: details 第 6 题 · terminate 的全批条件
只有当这一批的所有最终结果都带 `terminate: true` 时，才会跳过下一轮自动模型请求。一个工具终止、另一个正常，整批仍按正常流程继续。`terminate` 来源可以是工具 `execute` 的返回值、被阻止的 `beforeToolCall` 返回，或 `afterToolCall` 的覆盖。它也不是立刻中断正在运行的工具，而是让当前批次完成后有序收尾；要立刻停止当前操作应该用 `abort()`。
:::

::: details 第 7 题 · 异常转为错误结果
工具抛出的异常由运行时捕获，转成一条 `toolResult`：`toolCallId` 与 `toolName` 保持不变，`content` 是错误文本，`isError: true`，并带 `timestamp`。模型因此能看到“ENOENT: 文件不存在 path=src/config.ts”这类可操作信息，据此换路径或请用户介入。错误文本要清理控制字符并限制长度，不要把未处理对象直接 `String()` 成 `[object Object]`，也不要回填 API Key 或敏感绝对路径。
:::

::: details 第 8 题 · 钩子处在不同的时间点

`beforeToolCall` 在 preflight 阶段运行，此时工具尚未执行，返回 `{ block: true }` 可以直接拦下来。`afterToolCall` 在工具已经跑完、副作用已经发生后调用，只能修正结果内容，不可能撤销已经发生的事。

所以“要不要执行”的决策必须在 before 阶段做；after 适合补充、脱敏或替换展示内容。

:::

::: details 第 9 题 · 一批结果里只要有一条需要模型继续

如果批次中某个工具的结果还需要模型判断下一步（例如返回了需要解释的数据），跳过下一轮就会丢失这次推理机会。只有整批都标记 `terminate`，才说明没有任何结果需要继续处理。

这是一条保守规则：宁可多请求一次，也不要在仍有待处理信息时提前结束循环。

:::
## 练习

1. 构造两个工具：一个立即完成，一个延迟完成，记录 `tool_execution_end` 顺序和最终结果顺序。
2. 让其中一个工具声明 `executionMode: "sequential"`，确认整批行为改变。
3. 用 `beforeToolCall` 拦截危险路径，返回 `{ block: true }` 并观察事件。
4. 用 `afterToolCall` 替换内容，同时保留 `details` 和 `structuredContent`。
5. 让一个工具在收到 abort 后清理子进程，验证取消不会只停止外层 Promise。

## 下一章

[第 45 章 上下文组装与 Token 预算](45-context-assembly.md) 会解释在真正发请求之前，系统提示、工具声明、历史和压缩结果如何共同形成有限大小的上下文。
